// Update check and anonymous install count for WhisperSubTranslate.
// GET /v1/update?v=&lang=&id=  -> latest release fields the app needs (GitHub-shaped subset)
// GET /v1/stats?from=YYYY-MM-DD&to=YYYY-MM-DD with "Authorization: Bearer <STATS_TOKEN>"
// POST /v1/report with {id, version, os, payload}: an error report the user chose to send (see handleReport).
// The request IP is never stored raw. When the REPORT_SALT secret is set, it is read only to rate-limit (IPv6 by its /64)
// and kept as an HMAC-SHA256 under that secret in the limit counters, which are deleted after two days.

const RELEASE_CACHE_SECONDS = 600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const FIELD = {
  v: /^\d{1,4}\.\d{1,4}\.\d{1,4}$/,
  lang: /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/,
};
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Optional anonymous usage fields of the daily ping. A field that is missing or does not match is stored as NULL; the
// row itself never depends on them. No file name, path, text, API key or cloud model name can match these patterns.
const USAGE = {
  gpu: /^(nvidia|amd|intel|none)$/,
  vram: /^(2|4|6|8|10|12|16|20|24|32|48)$/, // NVIDIA graphics memory step in GB
  sm: /^[a-z0-9][a-z0-9.-]{0,39}$/, // speech model id
  te: /^(local|deepl|openai|gemini|claude|custom|mymemory|none)$/, // translation engine
  lm: /^[a-z0-9][a-z0-9.-]{0,39}$/, // local translation model id
  ok: /^\d{1,6}$/,
};
const FAILURE_LIST = /^[A-Za-z0-9_]{1,24}:\d{1,6}(,[A-Za-z0-9_]{1,24}:\d{1,6}){0,7}$/; // friendly error code : count

function usageFields(params) {
  const field = (key) => (USAGE[key].test(params[key] || '') ? params[key] : null);
  const number = (key) => (field(key) === null ? null : Number(params[key]));
  return [
    field('gpu'),
    field('gpu') === 'nvidia' ? number('vram') : null,
    field('sm'),
    field('te'),
    field('lm'),
    number('ok'),
    FAILURE_LIST.test(params.cat || '') ? params.cat : null,
  ];
}
const REPORT_MAX_BYTES = 32 * 1024; // the whole request body
const REPORT_LIMITS = {
  ipPerHour: 5, // per client IP (IPv6: per /64), per UTC clock hour; the IP is stored only as a salted HMAC
  ipPerDay: 20,
  installPerDay: 10, // per random install id
  globalPerDay: 300, // all reports of one UTC day; later ones get 429 until the next day
  globalBytesPerDay: 8 * 1024 * 1024, // stored payload bytes of one UTC day, same effect
  dedupeHours: 24, // the same normalized report again within this time is answered 200 'duplicate', not stored
  keepDays: 30, // reports older than this are deleted (daily cron, and while writing)
};
const PING_PER_IP_PER_DAY = 50; // light limit on counted pings per client IP (the release answer is never withheld)
const REPORT_VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.-]{1,32})?$/;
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

// The per-IP limits key on the full IPv4 address, and on the /64 prefix of an IPv6 address: one subscriber usually gets
// a whole /64, so moving to another address inside it must not reset the limits.
function ipLimitKey(raw) {
  const ip = String(raw || '')
    .trim()
    .toLowerCase();
  if (!ip) return 'unknown';
  if (!ip.includes(':')) return ip;
  const mappedV4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (mappedV4) return mappedV4[1];
  const [head, tail] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups =
    tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((group) => (parseInt(group, 16) || 0).toString(16))
    .join(':')}::/64`;
}
const ipHashOf = (request, env) => hmacHex(env.REPORT_SALT, ipLimitKey(request.headers.get('cf-connecting-ip')));

// Counts one ping for this client IP today in one statement. false once the IP is over PING_PER_IP_PER_DAY; from then on
// the counter is no longer written either. Without REPORT_SALT, or if the counter fails, pings are counted as before:
// then there is no per-IP limit, so random install ids could add rows to daily_installs without bound (README: Deploy).
async function pingAllowed(request, env, day) {
  if (!env.REPORT_SALT) return true;
  try {
    const used = await env.DB.prepare(
      `INSERT INTO ping_ip_days (ip_hash, day, n) VALUES (?, ?, 1) ON CONFLICT (ip_hash, day) DO UPDATE SET n = n + 1 WHERE n <= ${PING_PER_IP_PER_DAY} RETURNING n`
    )
      .bind(await ipHashOf(request, env), day)
      .all();
    const n = used.results?.[0]?.n;
    return n !== undefined && n <= PING_PER_IP_PER_DAY;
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
      'INSERT OR IGNORE INTO daily_installs (install_id, day, version, lang, gpu, vram_gb, speech_model, translation, local_model, jobs_ok, failures) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
      .bind(params.id, day, params.v, params.lang, ...usageFields(params))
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
  // Each install counts once per breakdown, with the value of its latest day in the range.
  const latest = `FROM daily_installs d WHERE day BETWEEN ? AND ? AND day = (SELECT MAX(day) FROM daily_installs e WHERE e.install_id = d.install_id AND e.day BETWEEN ? AND ?)`;
  const latestBreakdown = (column) =>
    env.DB.prepare(
      `SELECT ${column} AS value, COUNT(*) AS installs ${latest} GROUP BY ${column} ORDER BY installs DESC`
    )
      .bind(from, to, from, to)
      .all()
      .then((result) => result.results);
  const [daily, total, versions, lang, gpu, translation, speechModel, localModel, jobs, failureRows] =
    await Promise.all([
      query(`SELECT day, COUNT(*) AS installs ${range} GROUP BY day ORDER BY day`),
      query(`SELECT COUNT(DISTINCT install_id) AS installs ${range}`),
      breakdown('version'),
      latestBreakdown('lang'),
      latestBreakdown("gpu || COALESCE('-' || vram_gb, '')"),
      latestBreakdown('translation'),
      latestBreakdown('speech_model'),
      latestBreakdown('local_model'),
      query(`SELECT SUM(jobs_ok) AS ok ${range}`),
      query(`SELECT failures ${range} AND failures IS NOT NULL`),
    ]);
  const failures = {};
  for (const row of failureRows) {
    for (const part of String(row.failures).split(',')) {
      const [code, count] = part.split(':');
      failures[code] = (failures[code] || 0) + (Number(count) || 0);
    }
  }
  const failed = Object.values(failures).reduce((sum, n) => sum + n, 0);
  return json({
    from,
    to,
    activeInstalls: total[0]?.installs || 0,
    daily,
    versions,
    lang,
    gpu,
    translation,
    speechModel,
    localModel,
    jobs: { ok: jobs[0]?.ok || 0, failed, failures },
  });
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

// IP-hash counters live two days from the start of the hour or day they count: a period P (YYYY-MM-DD or
// YYYY-MM-DDTHH) goes once P is at or before the same prefix of now minus 48 hours. The hourly cron runs this, so no
// row outlives two days by more than an hour.
async function purgeOld(env, now) {
  const reports = new Date(now.getTime() - REPORT_LIMITS.keepDays * 86400000).toISOString();
  const twoDaysAgo = new Date(now.getTime() - 2 * 86400000).toISOString();
  const day = twoDaysAgo.slice(0, 10);
  const hour = twoDaysAgo.slice(0, 13);
  await env.DB.prepare('DELETE FROM reports WHERE created_at < ?').bind(reports).run();
  await env.DB.prepare('DELETE FROM ping_ip_days WHERE day <= ?').bind(day).run();
  await env.DB.prepare(
    'DELETE FROM report_counters WHERE (length(period) = 10 AND period <= ?) OR (length(period) = 13 AND period <= ?)'
  )
    .bind(day, hour)
    .run();
}

// The limit counters and the report row are written in one D1 batch, which runs as a single transaction: parallel
// requests cannot all pass the checks before any of them is counted. Each counter is only raised when the cheaper
// counters before it (IP hour, IP day, install id, then everything of the day) are still within their limits, and stops
// being written once over its own; the report row is inserted only when all of them are within. 201 or 429 then
// follows from whether that last INSERT changed a row.
function reportLimitBatch(env, { ipHash, installId, now, bytes, row }) {
  const day = now.toISOString().slice(0, 10);
  const hour = now.toISOString().slice(0, 13);
  const L = REPORT_LIMITS;
  const counterKey = {
    ip_hour: [ipHash, hour],
    ip_day: [ipHash, day],
    install_day: [installId, day],
    all_day: ['', day],
  };
  const within = (scope, column, max) => ({
    sql: `IFNULL((SELECT ${column} FROM report_counters WHERE scope = '${scope}' AND key = ? AND period = ?), 0) <= ${max}`,
    values: counterKey[scope],
  });
  const checks = [
    [within('ip_hour', 'n', L.ipPerHour)],
    [within('ip_day', 'n', L.ipPerDay)],
    [within('install_day', 'n', L.installPerDay)],
    [within('all_day', 'n', L.globalPerDay), within('all_day', 'bytes', L.globalBytesPerDay)],
  ];
  const allOf = (list) => ({
    sql: list.length ? list.map((check) => check.sql).join(' AND ') : '1',
    values: list.flatMap((check) => check.values),
  });
  const raise = (scope, index, max) => {
    const gate = allOf(checks.slice(0, index).flat());
    return env.DB.prepare(
      `INSERT INTO report_counters (scope, key, period, n, bytes) SELECT ?, ?, ?, 1, ? WHERE ${gate.sql} ON CONFLICT (scope, key, period) DO UPDATE SET n = n + 1, bytes = bytes + excluded.bytes WHERE n <= ${max} AND bytes <= ${L.globalBytesPerDay}`
    ).bind(scope, ...counterKey[scope], scope === 'all_day' ? bytes : 0, ...gate.values);
  };
  const gate = allOf(checks.flat());
  return [
    raise('ip_hour', 0, L.ipPerHour),
    raise('ip_day', 1, L.ipPerDay),
    raise('install_day', 2, L.installPerDay),
    raise('all_day', 3, L.globalPerDay),
    env.DB.prepare(
      `INSERT INTO reports (created_at, install_id, app_version, os, payload, payload_hash) SELECT ?, ?, ?, ?, ?, ? WHERE ${gate.sql}`
    ).bind(...row, ...gate.values),
  ];
}

// An error report: only sent when the user presses the button in the app. The app already redacted file names, paths
// and subtitle text; the worker checks the exact shape and size, answers a repeat of the same report with 'duplicate',
// applies the limits of REPORT_LIMITS (see reportLimitBatch) and stores the normalized JSON. The client IP is kept only
// as an HMAC under REPORT_SALT in the limit counters, not with the report; without that secret the endpoint is switched
// off (503) instead of limiting on the client-chosen id alone.
async function handleReport(request, env, ctx) {
  if (!env.REPORT_SALT) return json({ error: 'reports are not enabled' }, 503);
  // JSON only: a web page can send a text/plain POST without asking first, but not an application/json one (that needs
  // a CORS preflight, which this worker never answers), so other sites cannot use up the day's report quota.
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return json({ error: 'unsupported media type' }, 415);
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
  const now = new Date(Date.now());
  const dedupeSince = new Date(now.getTime() - REPORT_LIMITS.dedupeHours * 3600000).toISOString();
  const stored = JSON.stringify(report.payload);
  const payloadHash = await sha256Hex(JSON.stringify([report.version, report.os, report.payload]));
  const seen = await env.DB.prepare('SELECT 1 AS hit FROM reports WHERE payload_hash = ? AND created_at >= ? LIMIT 1')
    .bind(payloadHash, dedupeSince)
    .all();
  if (seen.results?.length) return json({ ok: true, duplicate: true });
  const ipHash = await ipHashOf(request, env);
  const results = await env.DB.batch(
    reportLimitBatch(env, {
      ipHash,
      installId: report.id,
      now,
      bytes: encoder.encode(stored).length,
      row: [now.toISOString(), report.id, report.version, report.os, stored, payloadHash],
    })
  );
  if (!results[results.length - 1]?.meta?.changes) return json({ error: 'too many reports' }, 429);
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
  // Hourly cron (wrangler.toml): reports older than REPORT_LIMITS.keepDays and limit counters older than two days go.
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      purgeOld(env, new Date(Date.now())).catch((error) => console.error('daily cleanup failed:', error?.message))
    );
  },
};
