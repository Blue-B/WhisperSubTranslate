// Error reports: what a user can copy, open as a GitHub issue or send to the developer after a failed job.
// Everything personal is replaced before it leaves the renderer's sight: user paths, file names, subtitle text,
// keys and the user name. The report shown in the sheet is exactly the text that is copied or sent.
const os = require('os');

const MEDIA_EXT = 'mp4|mkv|mov|avi|webm|wmv|flv|m4v|mp3|wav|m4a|aac|flac|ogg|opus|srt|vtt|ass|wma|mka|ac3|eac3';
// Windows paths (C:\ or C:/) and UNC paths. Folder names may hold spaces and any script, so a path runs up to a quote,
// a pipe or the end of the line; one that ends in a file extension or in a <file> mark stops there. Our own <user> and
// <file> marks may be inside, so < and > do not end a path.
const DRIVE = '(?<![A-Za-z0-9])[A-Za-z]:[\\\\/]';
const UP_TO_FILE = `(?:[^\\\\/:*?"'|\\r\\n]+[\\\\/])*[^\\\\/:*?"'|\\r\\n]*?(?:\\.(?:${MEDIA_EXT}|[A-Za-z0-9]{2,5})\\b|<file>)`;
const UP_TO_END = `[^'"|\\r\\n]*`;
const WINDOWS_PATH_WITH_FILE = new RegExp(`${DRIVE}${UP_TO_FILE}`, 'g');
const WINDOWS_DIR = new RegExp(`${DRIVE}${UP_TO_END}`, 'g');
const UNC_PATH = new RegExp(`\\\\\\\\[^\\s\\\\/:*?"<>|]+\\\\(?:${UP_TO_FILE}|${UP_TO_END})`, 'g');
const POSIX_PATH = /(?:^|[\s'"(=])(\/(?:home|Users|mnt|tmp|var|opt|media|Volumes)\/[^\s'"|)]*)/g;
const FILE_NAME = new RegExp(`[^\\s\\\\/:*?"<>|]+\\.(?:${MEDIA_EXT})\\b`, 'gi');
const SECRET = /\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,})/g;
// DeepL keys: a UUID, with ':fx' for the free plan.
const DEEPL_KEY = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?::fx)?\b/gi;
// key=value, key: value and "key": "value" for anything named like a key, token, secret or password.
const KEY_VALUE =
  /\b(x-api-key|api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password|key)("?\s*[:=]\s*"?)(?!<key>)[^\s"',;&}]+/gi;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// A subtitle cue anywhere in a line ("[00:00:01.000 --> 00:00:03.500] words", also after a prefix): everything from the
// cue on is spoken text.
const CUE = /\[\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}\s*-->/;
// The Activity log's own "12:34:56  ✓  " prefix (time and category icon) in front of every line.
const LOG_PREFIX = /^\d{2}:\d{2}:\d{2}\s+\S{1,2}\s+/;
// Subtitle text the app quotes in its own lines: the translation preview “…” and the local translator's
// (3/9 "source line") note. Both always close at the end of the line and the subtitle may hold quotes of its own, so
// everything from the opening quote to the end of the line is text.
const CURLY_QUOTE = /“[^\r\n]*$/gm;
const COUNTED_QUOTE = /(\(\d+\/\d+\s+)"[^\r\n]*$/gm;

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const longestFirst = (list) =>
  [...new Set(list.filter((item) => item && item.length >= 3))].sort((a, b) => b.length - a.length);

// Replaces what must not leave this PC in one line of log or message text. What is known exactly goes first, before
// any pattern can cut it apart: the queued files' full paths and their folders (plus whatever follows a folder) become
// <path>, their names <file>, the user name <user>. Then keys, e-mail addresses, paths and media file names by pattern.
function redactText(text, { paths = [], folders = [], names = [], user = [] } = {}) {
  let out = String(text ?? '').replace(LOG_PREFIX, '');
  const cue = CUE.exec(out);
  if (cue) out = `${out.slice(0, cue.index)}[<time>] <text>`;
  out = out.replace(CURLY_QUOTE, '“<text>”').replace(COUNTED_QUOTE, '$1"<text>")');
  for (const full of longestFirst(paths)) out = out.replace(new RegExp(escapeRegExp(full), 'gi'), '<path>');
  for (const folder of longestFirst(folders)) {
    out = out.replace(new RegExp(`${escapeRegExp(folder)}(?:[\\\\/][^'"|\\r\\n]*)?`, 'gi'), '<path>');
  }
  for (const name of longestFirst(names)) out = out.replace(new RegExp(escapeRegExp(name), 'gi'), '<file>');
  for (const who of longestFirst(user)) out = out.replace(new RegExp(escapeRegExp(who), 'gi'), '<user>');
  out = out
    .replace(SECRET, '<key>')
    .replace(KEY_VALUE, '$1$2<key>')
    .replace(DEEPL_KEY, '<key>')
    .replace(EMAIL, '<email>')
    .replace(UNC_PATH, '<path>')
    .replace(WINDOWS_PATH_WITH_FILE, '<path>')
    .replace(WINDOWS_DIR, '<path>')
    .replace(POSIX_PATH, (match, path) => match.replace(path, '<path>'))
    .replace(FILE_NAME, '<file>');
  return out.length > 400 ? `${out.slice(0, 400)}…` : out;
}

// A short code for the failure, from the raw message: an errno, an ERR_ name, a hex exit code or "code: n".
function extractErrorCode(raw) {
  const text = String(raw || '');
  const match =
    /\b(E[A-Z]{3,}|ERR_[A-Z_]+|0x[0-9A-Fa-f]{4,8}|[A-Z_]{4,}_[A-Z_]{3,})\b/.exec(text) ||
    /code[:= ]+(-?\d+)/i.exec(text) ||
    /\b(\d{3})\b/.exec(text);
  return match ? match[1] : 'unknown';
}

// The account name, the profile folder name (it can differ from the account name) and the PC name.
function userNames() {
  const names = [];
  try {
    names.push(os.userInfo().username, os.hostname(), os.homedir().split(/[\\/]/).pop());
  } catch (_error) {
    /* unknown user */
  }
  return names.filter(Boolean);
}

// input: { version, engine: {speech, translation, device}, hardware: {gpuName, vramGB, ramGB}, error, friendly,
//          lines: [log lines], fileNames: [names of the queued files] }
function buildErrorReport(input) {
  const paths = [];
  const folders = [];
  const names = [];
  for (const file of input.fileNames || []) {
    const full = String(file);
    const base = full.split(/[\\/]/).pop();
    const folder = full.slice(0, Math.max(0, full.length - base.length - 1));
    paths.push(full, full.replace(/\\/g, '/'), full.replace(/\//g, '\\'));
    // A drive root or / alone is not a folder worth replacing.
    if (folder && !/^[A-Za-z]:$/.test(folder))
      folders.push(folder, folder.replace(/\\/g, '/'), folder.replace(/\//g, '\\'));
    names.push(base, base.replace(/\.[^.]+$/, ''));
  }
  const options = { paths, folders, names, user: userNames() };
  const lines = (input.lines || [])
    .slice(-200)
    .map((line) => redactText(line, options))
    .filter((line) => line.trim());
  const cpus = os.cpus() || [];
  const hardware = input.hardware || {};
  const payload = {
    appVersion: String(input.version || ''),
    os: `${process.platform} ${os.release()} (${process.arch})`,
    cpu: `${(cpus[0]?.model || 'unknown').replace(/\s+/g, ' ').trim().slice(0, 90)} (${cpus.length} threads)`,
    ram: hardware.ramGB ? `${Math.round(hardware.ramGB)} GB` : `${Math.round(os.totalmem() / 1024 ** 3)} GB`,
    gpu: (hardware.gpuName
      ? `${String(hardware.gpuName).slice(0, 90)}${hardware.vramGB ? `, ${Math.round(hardware.vramGB)} GB VRAM` : ''}`
      : 'none or not NVIDIA'
    ).slice(0, 120),
    engine: {
      speechModel: String(input.engine?.speech || '').slice(0, 60),
      translation: String(input.engine?.translation || '').slice(0, 60),
      device: String(input.engine?.device || '').slice(0, 60),
    },
    errorCode: extractErrorCode(input.error).slice(0, 40),
    error: redactText(input.error, options),
    reason: redactText(input.friendly, options),
    log: lines,
  };
  // The server accepts 32 KB per report: drop the oldest log lines until the whole request fits.
  const REQUEST_BUDGET = 30 * 1024;
  while (
    lines.length &&
    Buffer.byteLength(JSON.stringify({ id: '0'.repeat(36), version: '0.0.0', os: 'win32', payload })) > REQUEST_BUDGET
  )
    lines.shift();
  const text = [
    'Cueaxis error report',
    `App version: ${payload.appVersion}`,
    `OS: ${payload.os}`,
    `CPU: ${payload.cpu}`,
    `RAM: ${payload.ram}`,
    `GPU: ${payload.gpu}`,
    `Speech model: ${payload.engine.speechModel} | Translation: ${payload.engine.translation} | Device: ${payload.engine.device}`,
    // A diagnostics-only report has no error: its fields are left out, not printed empty.
    ...(payload.error ? [`Error code: ${payload.errorCode}`] : []),
    ...(payload.error ? [`Error: ${payload.error}`] : []),
    ...(payload.reason ? [`Reason shown to the user: ${payload.reason}`] : []),
    ...(lines.length
      ? ['', `Last ${lines.length} log lines (file names, paths and subtitle text removed):`, ...lines]
      : []),
  ].join('\n');
  return { payload, text };
}

// A prefilled GitHub issue address. The body is cut so the whole address stays under what browsers accept.
function githubIssueUrl(repo, title, body, maxLength = 7000) {
  const base = `https://github.com/${repo}/issues/new?title=${encodeURIComponent(title)}&body=`;
  let text = body;
  while (text.length > 200 && base.length + encodeURIComponent(text).length > maxLength) {
    text = text.slice(0, Math.floor(text.length * 0.9));
  }
  const cut =
    text.length < body.length
      ? `${text.replace(/\n[^\n]*$/, '')}\n… (trimmed: copy the full report from the app)`
      : text;
  return base + encodeURIComponent(cut);
}

module.exports = { redactText, extractErrorCode, buildErrorReport, githubIssueUrl };
