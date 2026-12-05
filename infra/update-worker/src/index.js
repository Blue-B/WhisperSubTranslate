// Update check and anonymous install count for WhisperSubTranslate.
// GET /v1/update?v=&os=&arch=&lang=&id=  -> latest release fields the app needs (GitHub-shaped subset)
// GET /v1/stats?from=YYYY-MM-DD&to=YYYY-MM-DD with "Authorization: Bearer <STATS_TOKEN>"
// POST /v1/report with {id, version, os, payload}: an error report the user chose to send (see handleReport).
// The request IP is never stored. When the REPORT_SALT secret is set, it is read only to rate-limit and is kept as
// an HMAC-SHA256 under that secret, never raw.

const RELEASE_CACHE_SECONDS = 600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const FIELD = {
  v: /^\d{1,4}\.\d{1,4}\.\d{1,4}$/,
  os: /^[a-z0-9]{1,16}$/,
  arch: /^[a-z0-9_]{1,16}$/,
  lang: /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/,
};
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Optional anonymous usage fields of the daily ping. A field that is missing or does not match is stored as NULL; the
// row itself never depends on them. No file name, path, text, API key or cloud model name can match these patterns.
const USAGE = {
  gpu: /^(nvidia|amd|intel|none)$/,
  sm: /^[a-z0-9][a-z0-9.-]{0,39}$/, // speech model id
  te: /^(local|deepl|openai|gemini|claude|custom|mymemory|none)$/, // translation engine
  lm: /^[a-z0-9][a-z0-9.-]{0,39}$/, // local translation model id
  ok: /^\d{1,6}$/,
  fail: /^\d{1,6}$/,
  t: /^\d{1,6}:\d{1,6}:\d{1,6}:\d{1,6}$/, // jobs by time: under 1 min : 1-5 : 5-20 : over 20
};
const FAILURE_LIST = /^[A-Za-z0-9_]{1,24}:\d{1,6}(,[A-Za-z0-9_]{1,24}:\d{1,6}){0,7}$/; // friendly error code : count

function usageFields(params) {
  const field = (key) => (USAGE[key].test(params[key] || '') ? params[key] : null);
  const [lt1, m1to5, m5to20, gt20] = (field('t') || ':::').split(':').map((n) => (n === '' ? null : Number(n)));
  return [
    field('gpu'),
    field('sm'),
    field('te'),
    field('lm'),
    field('ok') === null ? null : Number(params.ok),
    field('fail') === null ? null : Number(params.fail),
    FAILURE_LIST.test(params.cat || '') ? params.cat : null,
    lt1,
    m1to5,
    m5to20,
    gt20,
  ];
}
const REPORT_MAX_BYTES = 32 * 1024; // the whole request body
const REPORT_LIMITS = {
  installPerDay: 10, // per random install id
  ipPerHour: 5, // per client IP (stored only as a salted HMAC)
  ipPerDay: 20,
  globalPerDay: 2000, // all reports of one UTC day; later ones get 429 until the next day
  dedupeHours: 24, // the same normalized report again within this time is answered 200 'duplicate', not stored
  keepDays: 90, // reports older than this are deleted (daily cron, and while writing)
};
const PING_PER_IP_PER_DAY = 50; // light limit on counted pings per client IP (the release answer is never withheld)
const REPORT_VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const REPORT_OS = /^[a-z0-9]{1,16}$/;
// payload fields: every one optional, every one a bounded string; unknown fields are rejected.
const PAYLOAD_STRINGS = {
  appVersion: 24,
  os: 80,
  cpu: 120,
  ram: 24,
  gpu: 120,
  errorCode: 40,
  error: 600,
  reason: 600,
};
const ENGINE_STRINGS = { speechModel: 60, translation: 60, device: 60 };
const LOG_LINES = 200;
const LOG_LINE_LENGTH = 500;

const encoder = new TextEncoder();
const hex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
const sha256Hex = async (text) => hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
async function hmacHex(secret, value) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

async function latestRelease(env) {
  const repo = env.GITHUB_REPO || 'Blue-B/WhisperSubTranslate';
  const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'whispersubtranslate-update-worker' },
    cf: { cacheTtl: RELEASE_CACHE_SECONDS, cacheEverything: true },
  });
  if (!response.ok) throw new Error(`GitHub API ${response.status}`);
  const release = await response.json();
  const version = String(release.tag_name || '').replace(/^v/, '');
  const zipName = `WhisperSubTranslate-v${version}-win-x64.zip`;
  return {
    tag_name: release.tag_name,
    name: release.name,
    html_url: release.html_url,
    assets: (release.assets || [])
      .filter((asset) => asset.name === zipName || asset.name === `${zipName}.sha256`)
      .map(({ name, browser_download_url, size }) => ({ name, browser_download_url, size })),
  };
}

// Counts one ping for this client IP today. false once the IP is over PING_PER_IP_PER_DAY. Without REPORT_SALT, or if the
// counter cannot be read, pings are counted as before.
async function pingAllowed(request, env, day) {
  if (!env.REPORT_SALT) return true;
  try {
    const ip = await hmacHex(env.REPORT_SALT, request.headers.get('cf-connecting-ip') || 'unknown');
    await env.DB.prepare(
      'INSERT INTO ping_ip_days (ip_hash, day, n) VALUES (?, ?, 1) ON CONFLICT (ip_hash, day) DO UPDATE SET n = n + 1'
    )
      .bind(ip, day)
      .run();
    const used = await env.DB.prepare('SELECT n FROM ping_ip_days WHERE ip_hash = ? AND day = ?').bind(ip, day).all();
    return (used.results?.[0]?.n || 0) <= PING_PER_IP_PER_DAY;
  } catch (_error) {
    return true;
  }
}

async function handleUpdate(request, url, env, ctx) {
  const params = Object.fromEntries(url.searchParams);
  const valid = UUID.test(params.id || '') && Object.entries(FIELD).every(([key, re]) => re.test(params[key] || ''));
  const day = new Date().toISOString().slice(0, 10);
  if (valid && (await pingAllowed(request, env, day))) {
    const insert = env.DB.prepare(
      'INSERT OR IGNORE INTO daily_installs (install_id, day, version, os, arch, lang, gpu, speech_model, translation, local_model, jobs_ok, jobs_failed, failures, t_lt1, t_1_5, t_5_20, t_gt20) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
      .bind(params.id, day, params.v, params.os, params.arch, params.lang, ...usageFields(params))
      .run();
    ctx.waitUntil(insert.catch(() => {}));
  }
  try {
    return json(await latestRelease(env));
  } catch (_error) {
    // The app then asks the GitHub API itself.
    return json({ error: 'release unavailable' }, 502);
  }
}

function sameToken(given, expected) {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  if (!b.length || a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index++) diff |= a[index] ^ b[index];
  return diff === 0;
}

async function handleStats(request, url, env) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!env.STATS_TOKEN || !sameToken(token, env.STATS_TOKEN)) return json({ error: 'unauthorized' }, 401);
  const today = new Date().toISOString().slice(0, 10);
  const from = url.searchParams.get('from') || new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
  const to = url.searchParams.get('to') || today;
  if (!DAY.test(from) || !DAY.test(to) || from > to) return json({ error: 'from/to must be YYYY-MM-DD' }, 400);
  const range = 'FROM daily_installs WHERE day BETWEEN ? AND ?';
  const query = (sql) =>
    env.DB.prepare(sql)
      .bind(from, to)
      .all()
      .then((result) => result.results);
  const breakdown = (column) =>
    query(
      `SELECT ${column} AS value, COUNT(DISTINCT install_id) AS installs ${range} GROUP BY ${column} ORDER BY installs DESC`
    );
  const [daily, monthly, total, versions, os, lang] = await Promise.all([
    query(`SELECT day, COUNT(*) AS installs ${range} GROUP BY day ORDER BY day`),
    query(
      `SELECT substr(day, 1, 7) AS month, COUNT(DISTINCT install_id) AS installs ${range} GROUP BY month ORDER BY month`
    ),
    query(`SELECT COUNT(DISTINCT install_id) AS installs ${range}`),
    breakdown('version'),
    breakdown('os'),
    breakdown('lang'),
  ]);
  return json({ from, to, activeInstalls: total[0]?.installs || 0, daily, monthly, versions, os, lang });
}

// Reads the body but stops once it is over `max` bytes (the declared length is only a first, early check).
async function readLimited(request, max) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > max) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(bytes);
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const onlyKeys = (value, allowed) => Object.keys(value).every((key) => allowed.includes(key));
const boundedString = (value, max) => typeof value === 'string' && value.length <= max;

// Checks the exact shape of a report and returns the normalized copy (known fields only, always in the same order), or
// null. Unknown fields anywhere make the report invalid.
function normalizeReport(body) {
  if (!isPlainObject(body) || !onlyKeys(body, ['id', 'version', 'os', 'payload'])) return null;
  const { id, version, os, payload } = body;
  if (!UUID.test(id || '') || !REPORT_VERSION.test(version || '') || !REPORT_OS.test(os || '')) return null;
  if (!isPlainObject(payload) || !onlyKeys(payload, [...Object.keys(PAYLOAD_STRINGS), 'engine', 'log'])) return null;
  const clean = {};
  for (const [key, max] of Object.entries(PAYLOAD_STRINGS)) {
    if (payload[key] === undefined) continue;
    if (!boundedString(payload[key], max)) return null;
    clean[key] = payload[key];
  }
  if (payload.engine !== undefined) {
    if (!isPlainObject(payload.engine) || !onlyKeys(payload.engine, Object.keys(ENGINE_STRINGS))) return null;
    clean.engine = {};
    for (const [key, max] of Object.entries(ENGINE_STRINGS)) {
      if (payload.engine[key] === undefined) continue;
      if (!boundedString(payload.engine[key], max)) return null;
      clean.engine[key] = payload.engine[key];
    }
  }
  if (payload.log !== undefined) {
    if (!Array.isArray(payload.log) || payload.log.length > LOG_LINES) return null;
    if (!payload.log.every((line) => boundedString(line, LOG_LINE_LENGTH))) return null;
    clean.log = payload.log;
  }
  return { id, version, os, payload: clean };
}

async function purgeOld(env, now) {
  const reports = new Date(now.getTime() - REPORT_LIMITS.keepDays * 86400000).toISOString();
  const pings = new Date(now.getTime() - 2 * 86400000).toISOString().slice(0, 10);
  await env.DB.prepare('DELETE FROM reports WHERE created_at < ?').bind(reports).run();
  await env.DB.prepare('DELETE FROM ping_ip_days WHERE day < ?').bind(pings).run();
}

// An error report: only sent when the user presses the button in the app. The app already redacted file names, paths
// and subtitle text; the worker checks the exact shape and size, answers a repeat of the same report with 'duplicate',
// applies four limits (client IP per hour and per day, install id per day, everything per UTC day) and stores the
// normalized JSON. The client IP is kept only as an HMAC under REPORT_SALT, never raw; without that secret the endpoint
// is switched off (503) instead of limiting on the client-chosen id alone.
async function handleReport(request, env, ctx) {
  if (!env.REPORT_SALT) return json({ error: 'reports are not enabled' }, 503);
  const text = await readLimited(request, REPORT_MAX_BYTES);
  if (text === null) return json({ error: 'payload too large' }, 413);
  let body;
  try {
    body = JSON.parse(text);
  } catch (_error) {
    return json({ error: 'invalid json' }, 400);
  }
  const report = normalizeReport(body);
  if (!report) return json({ error: 'invalid report' }, 400);
  const now = new Date();
  const dayStart = `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
  const hourAgo = new Date(now.getTime() - 3600000).toISOString();
  const dedupeSince = new Date(now.getTime() - REPORT_LIMITS.dedupeHours * 3600000).toISOString();
  const count = async (sql, ...values) =>
    (
      await env.DB.prepare(sql)
        .bind(...values)
        .all()
    ).results?.[0]?.n || 0;
  const stored = JSON.stringify(report.payload);
  const payloadHash = await sha256Hex(JSON.stringify([report.version, report.os, report.payload]));
  if (
    await count(
      'SELECT COUNT(*) AS n FROM reports WHERE payload_hash = ? AND created_at >= ?',
      payloadHash,
      dedupeSince
    )
  )
    return json({ ok: true, duplicate: true });
  const ipHash = await hmacHex(env.REPORT_SALT, request.headers.get('cf-connecting-ip') || 'unknown');
  const byIp = 'SELECT COUNT(*) AS n FROM reports WHERE ip_hash = ? AND created_at >= ?';
  if (
    (await count('SELECT COUNT(*) AS n FROM reports WHERE created_at >= ?', dayStart)) >= REPORT_LIMITS.globalPerDay ||
    (await count(byIp, ipHash, hourAgo)) >= REPORT_LIMITS.ipPerHour ||
    (await count(byIp, ipHash, dayStart)) >= REPORT_LIMITS.ipPerDay ||
    (await count('SELECT COUNT(*) AS n FROM reports WHERE install_id = ? AND created_at >= ?', report.id, dayStart)) >=
      REPORT_LIMITS.installPerDay
  )
    return json({ error: 'too many reports' }, 429);
  await env.DB.prepare(
    'INSERT INTO reports (created_at, install_id, app_version, os, payload, ip_hash, payload_hash) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(now.toISOString(), report.id, report.version, report.os, stored, ipHash, payloadHash)
    .run();
  ctx?.waitUntil?.(purgeOld(env, now).catch(() => {}));
  return json({ ok: true }, 201);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/v1/report') {
      return request.method === 'POST' ? handleReport(request, env, ctx) : json({ error: 'method not allowed' }, 405);
    }
    if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
    if (url.pathname === '/v1/update') return handleUpdate(request, url, env, ctx);
    if (url.pathname === '/v1/stats') return handleStats(request, url, env);
    return json({ error: 'not found' }, 404);
  },
  // Daily cron (wrangler.toml): reports older than REPORT_LIMITS.keepDays and old ping counters are deleted.
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(purgeOld(env, new Date()));
  },
};
