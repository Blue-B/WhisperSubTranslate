// Anonymous usage numbers that ride along the daily update check (opt-out: "send anonymous usage statistics").
// What is collected, exactly: the GPU vendor class (nvidia, amd, intel, none) and, for NVIDIA, its graphics memory
// rounded down to a size step, the speech model id, the translation engine (local, deepl, openai, gemini, claude,
// custom, mymemory, none) and the local model id, how many jobs succeeded since the last ping, and how many failed
// per friendly error code. Never: file names, paths, subtitle text, API keys, cloud model names or prompts.
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('./file-safety');

const COUNTERS_FILE = 'usage-counters.json';
const ENGINES = { chatgpt: 'openai', openai: 'openai' };

// Graphics memory steps: a 6 GB card says 6, an 11 GB card says 10. Steps, not exact sizes, so the number says what
// models fit without narrowing down the card.
const VRAM_STEPS = [48, 32, 24, 20, 16, 12, 10, 8, 6, 4, 2];

function emptyCounters() {
  return { ok: 0, codes: {} };
}

function readCounters(dir) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dir, COUNTERS_FILE), 'utf8'));
    const codes = data.codes && typeof data.codes === 'object' ? data.codes : {};
    return { ok: Number(data.ok) || 0, codes };
  } catch (_error) {
    return emptyCounters();
  }
}

function vramStep(gb) {
  if (!(gb > 0)) return null;
  return VRAM_STEPS.find((step) => Math.round(gb) >= step) || null;
}

// One finished job: ok, or the short error code when it failed.
function recordJob(dir, { ok, code }) {
  if (!dir) return;
  try {
    const counters = readCounters(dir);
    if (ok) counters.ok++;
    else {
      // Only the shapes of the app's friendly error codes (ENOENT, ERR_NETWORK, NO_DIALOGUE, 429, ...) are counted;
      // anything else, however it looks, is "unknown" so no text from a message can ride along.
      const key = /^(E[A-Z]{3,15}|ERR_[A-Z_]{1,18}|[A-Z]{3,10}_[A-Z_]{3,12}|\d{3}|unknown)$/.test(String(code))
        ? String(code)
        : 'unknown';
      if (key) counters.codes[key] = (counters.codes[key] || 0) + 1;
    }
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
function collect(dir, settings, vendorId, hasNvidia, vramGB = null) {
  const counters = readCounters(dir);
  const codes = Object.entries(counters.codes)
    .slice(0, 8)
    .map(([code, count]) => `${code}:${count}`)
    .join(',');
  const gpu = gpuClass(vendorId, hasNvidia);
  const fields = { gpu, te: translationEngine(settings.selectedTranslation), ok: String(counters.ok) };
  const vram = gpu === 'nvidia' ? vramStep(vramGB) : null;
  if (vram) fields.vram = String(vram);
  if (/^[a-z0-9][a-z0-9.-]{0,39}$/.test(settings.selectedModel || '')) fields.sm = settings.selectedModel;
  if (fields.te === 'local' && /^[a-z0-9][a-z0-9.-]{0,39}$/.test(settings.localModelId || ''))
    fields.lm = settings.localModelId;
  if (codes) fields.cat = codes;
  return { fields, commit: () => writeFileAtomic(path.join(dir, COUNTERS_FILE), JSON.stringify(emptyCounters())) };
}

module.exports = { recordJob, collect, gpuClass, translationEngine, vramStep, readCounters };
