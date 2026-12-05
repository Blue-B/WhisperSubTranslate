// Anonymous usage numbers that ride along the daily update check (opt-out: "send anonymous usage statistics").
// What is collected, exactly: the GPU vendor class (nvidia, amd, intel, none), the speech model id, the translation
// engine (local, deepl, openai, gemini, claude, custom, mymemory, none) and the local model id, how many jobs
// succeeded and failed since the last ping, how many failed per friendly error code, and how many jobs fell into
// each processing-time bucket (under 1 minute, 1 to 5, 5 to 20, over 20). Never: file names, paths, subtitle text,
// API keys, cloud model names or prompts.
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('./file-safety');

const COUNTERS_FILE = 'usage-counters.json';
const ENGINES = { chatgpt: 'openai', openai: 'openai' };

function emptyCounters() {
  return { ok: 0, fail: 0, codes: {}, time: [0, 0, 0, 0] };
}

function readCounters(dir) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dir, COUNTERS_FILE), 'utf8'));
    return {
      ...emptyCounters(),
      ...data,
      time: Array.isArray(data.time) && data.time.length === 4 ? data.time : [0, 0, 0, 0],
    };
  } catch (_error) {
    return emptyCounters();
  }
}

function timeBucket(seconds) {
  if (seconds < 60) return 0;
  if (seconds < 300) return 1;
  if (seconds < 1200) return 2;
  return 3;
}

// One finished job: ok, the short error code when it failed, and how long it took.
function recordJob(dir, { ok, code, seconds }) {
  if (!dir) return;
  try {
    const counters = readCounters(dir);
    if (ok) counters.ok++;
    else {
      counters.fail++;
      // Only the shapes of the app's friendly error codes (ENOENT, ERR_NETWORK, NO_DIALOGUE, 429, ...) are counted;
      // anything else, however it looks, is "unknown" so no text from a message can ride along.
      const key = /^(E[A-Z]{3,15}|ERR_[A-Z_]{1,18}|[A-Z]{3,10}_[A-Z_]{3,12}|\d{3}|unknown)$/.test(String(code))
        ? String(code)
        : 'unknown';
      if (key) counters.codes[key] = (counters.codes[key] || 0) + 1;
    }
    if (Number.isFinite(seconds) && seconds >= 0) counters.time[timeBucket(seconds)]++;
    writeFileAtomic(path.join(dir, COUNTERS_FILE), JSON.stringify(counters));
  } catch (_error) {
    /* statistics must never break a job */
  }
}

function translationEngine(selected) {
  const value = String(selected || '');
  if (!value || value === 'none') return 'none';
  if (value.startsWith('custom:')) return 'custom';
  return ENGINES[value] || (['local', 'deepl', 'gemini', 'claude', 'mymemory'].includes(value) ? value : 'none');
}

function gpuClass(vendorId, hasNvidia) {
  if (hasNvidia) return 'nvidia';
  const id = Number(vendorId);
  if (id === 0x1002 || id === 0x1022) return 'amd';
  if (id === 0x8086) return 'intel';
  if (id === 0x10de) return 'nvidia';
  return 'none';
}

// The query fields for the ping, and a commit() that resets the counters once the ping has gone through.
function collect(dir, settings, vendorId, hasNvidia) {
  const counters = readCounters(dir);
  const codes = Object.entries(counters.codes)
    .slice(0, 8)
    .map(([code, count]) => `${code}:${count}`)
    .join(',');
  const fields = {
    gpu: gpuClass(vendorId, hasNvidia),
    te: translationEngine(settings.selectedTranslation),
    ok: String(counters.ok),
    fail: String(counters.fail),
    t: counters.time.join(':'),
  };
  if (/^[a-z0-9][a-z0-9.-]{0,39}$/.test(settings.selectedModel || '')) fields.sm = settings.selectedModel;
  if (fields.te === 'local' && /^[a-z0-9][a-z0-9.-]{0,39}$/.test(settings.localModelId || ''))
    fields.lm = settings.localModelId;
  if (codes) fields.cat = codes;
  return { fields, commit: () => writeFileAtomic(path.join(dir, COUNTERS_FILE), JSON.stringify(emptyCounters())) };
}

module.exports = { recordJob, collect, gpuClass, translationEngine, timeBucket, readCounters };
