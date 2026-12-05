// Error reports: what a user can copy, open as a GitHub issue or send to the developer after a failed job.
// Everything personal is replaced before it leaves the renderer's sight: user paths, file names, subtitle text,
// keys and the user name. The report shown in the sheet is exactly the text that is copied or sent.
const os = require('os');

const MEDIA_EXT = 'mp4|mkv|mov|avi|webm|wmv|flv|m4v|mp3|wav|m4a|aac|flac|ogg|opus|srt|vtt|ass|wma|mka|ac3|eac3';
const WINDOWS_PATH_WITH_FILE = new RegExp(
  `[A-Za-z]:\\\\(?:[^\\\\/:*?"<>|\\r\\n]+\\\\)*[^\\\\/:*?"<>|\\r\\n]*?\\.(?:${MEDIA_EXT}|[A-Za-z0-9]{2,5})\\b`,
  'g'
);
const WINDOWS_DIR = /[A-Za-z]:\\(?:[^\s\\/:*?"<>|]+\\?)*/g;
const UNC_PATH = /\\\\[^\s\\/:*?"<>|]+\\[^\s'"<>|]*/g;
const POSIX_PATH = /(?:^|[\s'"(=])(\/(?:home|Users|mnt|tmp|var|opt|media|Volumes)\/[^\s'"<>|)]*)/g;
const FILE_NAME = new RegExp(`[^\\s\\\\/:*?"<>|]+\\.(?:${MEDIA_EXT})\\b`, 'gi');
const SECRET =
  /\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|[0-9a-f-]{20,}:fx|(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,})/g;
const CUE_LINE = /^(\s*(?:\[[^\]]*\]\s*)?)\[(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}\s*-->\s*[\d:.,]+)\]\s*\S.*$/;

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Replaces what must not leave this PC in one line of log or message text.
function redactText(text, { names = [], user = [] } = {}) {
  let out = String(text ?? '');
  const cue = CUE_LINE.exec(out);
  if (cue) return `${cue[1]}[<time>] <text>`;
  out = out
    .replace(SECRET, '<key>')
    .replace(UNC_PATH, '<path>')
    .replace(WINDOWS_PATH_WITH_FILE, '<path>')
    .replace(WINDOWS_DIR, '<path>')
    .replace(POSIX_PATH, (match, path) => match.replace(path, '<path>'));
  for (const name of names) {
    if (name && name.length >= 3) out = out.replace(new RegExp(escapeRegExp(name), 'gi'), '<file>');
  }
  out = out.replace(FILE_NAME, '<file>');
  for (const who of user) {
    if (who && who.length >= 3) out = out.replace(new RegExp(escapeRegExp(who), 'gi'), '<user>');
  }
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

function userNames() {
  const names = [];
  try {
    names.push(os.userInfo().username, os.hostname());
  } catch (_error) {
    /* unknown user */
  }
  return names.filter(Boolean);
}

// input: { version, engine: {speech, translation, device}, hardware: {gpuName, vramGB, ramGB}, error, friendly,
//          lines: [log lines], fileNames: [names of the queued files] }
function buildErrorReport(input) {
  const names = [];
  for (const name of input.fileNames || []) {
    const base = String(name).split(/[\\/]/).pop();
    names.push(base, base.replace(/\.[^.]+$/, ''));
  }
  const options = { names, user: userNames() };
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
    'WhisperSubTranslate error report',
    `App version: ${payload.appVersion}`,
    `OS: ${payload.os}`,
    `CPU: ${payload.cpu}`,
    `RAM: ${payload.ram}`,
    `GPU: ${payload.gpu}`,
    `Speech model: ${payload.engine.speechModel} | Translation: ${payload.engine.translation} | Device: ${payload.engine.device}`,
    `Error code: ${payload.errorCode}`,
    `Error: ${payload.error}`,
    `Reason shown to the user: ${payload.reason}`,
    '',
    `Last ${lines.length} log lines (file names, paths and subtitle text removed):`,
    ...lines,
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
