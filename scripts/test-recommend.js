'use strict';

// The first-run setup's model choice from this PC's numbers, and the interface language from the system's.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load(file, expose) {
  const context = vm.createContext({ console, navigator: undefined });
  const source = fs.readFileSync(path.join(__dirname, '../src/renderer', file), 'utf8');
  vm.runInContext(`${source}\nthis.__api = { ${expose} };`, context);
  return context.__api;
}

function run() {
  const { recommendModels } = load('recommend.js', 'recommendModels');
  const pick = (vramGB, ramGB) => {
    const r = recommendModels({ vramGB, ramGB });
    return [r.speech.id, r.translation.id];
  };
  // Speech: a card with >= 2 GB usable gets turbo; weaker cards and CPU-only use small; little RAM uses base.
  assert.deepStrictEqual(pick(6, 16), ['whisper-large-v3-turbo', 'hy-mt-mt3-1.8b']); // RTX 2060 6 GB: 5 GB usable
  assert.deepStrictEqual(pick(3, 16)[0], 'whisper-large-v3-turbo'); // 3 GB card: 2 GB usable
  assert.deepStrictEqual(pick(2, 16)[0], 'whisper-small'); // 2 GB card: 1 GB usable
  assert.deepStrictEqual(pick(null, 16)[0], 'whisper-small'); // CPU only / shared memory
  assert.deepStrictEqual(pick(null, 8)[0], 'whisper-small');
  assert.deepStrictEqual(pick(null, 4)[0], 'whisper-base');
  assert.deepStrictEqual(pick(2, 4)[0], 'whisper-base');
  assert.deepStrictEqual(pick(null, null)[0], 'whisper-small', 'unknown RAM is not treated as too little');
  // Translation: boundaries on the usable memory (card - 1 GB), cards report slightly under nominal.
  assert.strictEqual(pick(24, 64)[1], 'hy-mt-mt3-30b-q4'); // 24 GB: 23 usable >= 22
  assert.strictEqual(pick(23.9, 64)[1], 'hy-mt-mt3-30b-q4'); // reports a little under 24
  assert.strictEqual(pick(16, 32)[1], 'hy-mt-mt3-30b-iq2'); // 15 >= 14
  assert.strictEqual(pick(15, 32)[1], 'hy-mt-mt3-30b-iq2'); // 14 >= 14
  assert.strictEqual(pick(12, 32)[1], 'hy-mt-mt3-7b-q8'); // 11 >= 10
  assert.strictEqual(pick(11, 32)[1], 'hy-mt-mt3-7b-q8'); // 10 >= 10
  assert.strictEqual(pick(10, 32)[1], 'hy-mt-mt3-7b-q6'); // 9 >= 7
  assert.strictEqual(pick(7.996, 32)[1], 'hy-mt-mt3-7b-q6'); // an 8 GB card reports 8188 MiB
  assert.strictEqual(pick(8, 32)[1], 'hy-mt-mt3-7b-q6'); // 7 >= 7
  assert.strictEqual(pick(7, 32)[1], 'hy-mt-mt3-7b-q4'); // 6 >= 5.5
  assert.strictEqual(pick(6.5, 32)[1], 'hy-mt-mt3-7b-q4'); // 5.5 >= 5.5
  assert.strictEqual(pick(6, 32)[1], 'hy-mt-mt3-1.8b', 'a 6 GB card with the desktop in use stays on 1.8B Q4');
  assert.strictEqual(pick(4, 32)[1], 'hy-mt-mt3-1.8b');
  assert.strictEqual(pick(null, 64)[1], 'hy-mt-mt3-1.8b', 'CPU-only, AMD/Intel shared memory: the default');
  assert.strictEqual(pick(null, null)[1], 'hy-mt-mt3-1.8b');
  // Every id exists in the catalogue.
  const models = fs.readFileSync(path.join(__dirname, '../src/renderer/features/models.js'), 'utf8');
  for (const vram of [null, 3, 6, 7, 8, 10, 12, 16, 24]) {
    const r = recommendModels({ vramGB: vram, ramGB: 16 });
    for (const id of [r.speech.id, r.translation.id]) assert.ok(models.includes(`id: '${id}'`), id);
  }

  const { detectUiLanguage } = load('lang-detect.js', 'detectUiLanguage');
  assert.strictEqual(detectUiLanguage(['ko-KR']), 'ko');
  assert.strictEqual(detectUiLanguage(['en-US', 'ko']), 'en');
  assert.strictEqual(detectUiLanguage(['ja']), 'ja');
  assert.strictEqual(detectUiLanguage(['zh-CN']), 'zh');
  assert.strictEqual(detectUiLanguage(['zh-Hant-TW']), 'zh');
  assert.strictEqual(detectUiLanguage(['pl-PL']), 'pl');
  assert.strictEqual(detectUiLanguage(['de-DE']), 'en', 'an unsupported language falls back to English');
  assert.strictEqual(detectUiLanguage(['de-DE', 'ko-KR']), 'ko', 'the next preferred language the app has is used');
  assert.strictEqual(detectUiLanguage([]), 'en');
  assert.strictEqual(detectUiLanguage(undefined), 'en');
  assert.strictEqual(detectUiLanguage('PL_pl'), 'pl');
  console.log('[FirstRun] model recommendation thresholds and system language detection (ok)');
}

module.exports = run;
if (require.main === module) run();
