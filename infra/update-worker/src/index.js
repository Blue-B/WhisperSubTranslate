// Update check and anonymous install count for WhisperSubTranslate.
// GET /v1/update?v=&os=&arch=&lang=&id=  -> latest release fields the app needs (GitHub-shaped subset)
// GET /v1/stats?from=YYYY-MM-DD&to=YYYY-MM-DD with "Authorization: Bearer <STATS_TOKEN>"
// The request IP is never read or stored.

const RELEASE_CACHE_SECONDS = 600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const FIELD = {
  v: /^\d{1,4}\.\d{1,4}\.\d{1,4}$/,
  os: /^[a-z0-9]{1,16}$/,
  arch: /^[a-z0-9_]{1,16}$/,
  lang: /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/,
};
const DAY = /^\d{4}-\d{2}-\d{2}$/;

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

async function handleUpdate(url, env, ctx) {
  const params = Object.fromEntries(url.searchParams);
  const valid = UUID.test(params.id || '') && Object.entries(FIELD).every(([key, re]) => re.test(params[key] || ''));
  if (valid) {
    const day = new Date().toISOString().slice(0, 10);
    const insert = env.DB.prepare(
      'INSERT OR IGNORE INTO daily_installs (install_id, day, version, os, arch, lang) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(params.id, day, params.v, params.os, params.arch, params.lang)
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

export default {
  async fetch(request, env, ctx) {
    if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
    const url = new URL(request.url);
    if (url.pathname === '/v1/update') return handleUpdate(url, env, ctx);
    if (url.pathname === '/v1/stats') return handleStats(request, url, env);
    return json({ error: 'not found' }, 404);
  },
};
