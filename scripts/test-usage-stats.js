'use strict';

// The anonymous daily numbers: only counts, ids from fixed sets and short codes; reset after a successful ping.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const usage = require('../src/main/services/usage-stats');

function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-usage-'));
  try {
    usage.recordJob(dir, { ok: true });
    usage.recordJob(dir, { ok: true });
    usage.recordJob(dir, { ok: true });
    usage.recordJob(dir, { ok: false, code: 'ENOENT' });
    usage.recordJob(dir, { ok: false, code: 'C:\\Users\\me\\secret movie.mp4' });
    const { fields, commit } = usage.collect(
      dir,
      {
        selectedModel: 'large-v3-turbo',
        selectedTranslation: 'local',
        localModelId: 'mt3-1.8b',
        openaiModel: 'gpt-secret-prompt',
      },
      0x1002,
      false,
      8
    );
    assert.deepStrictEqual(fields, {
      gpu: 'amd',
      te: 'local',
      ok: '3',
      sm: 'large-v3-turbo',
      lm: 'mt3-1.8b',
      cat: 'ENOENT:1,unknown:1',
    });
    assert.ok(!JSON.stringify(fields).includes('gpt-secret'), 'no cloud model name');
    assert.ok(!('vram' in fields), 'graphics memory only for NVIDIA');
    commit();
    assert.deepStrictEqual(usage.readCounters(dir), { ok: 0, codes: {} });
    assert.strictEqual(usage.collect(dir, {}, 0x10de, true, 5.99).fields.vram, '6', 'a 6 GB card reads 5.99');

    assert.strictEqual(usage.gpuClass(0x10de, false), 'nvidia');
    assert.strictEqual(usage.gpuClass(0x8086, false), 'intel');
    assert.strictEqual(usage.gpuClass(0, true), 'nvidia', 'nvidia-smi wins');
    assert.strictEqual(usage.gpuClass(undefined, false), 'none');
    for (const [selected, expected] of [
      ['chatgpt', 'openai'],
      ['gemini', 'gemini'],
      ['custom:abc', 'custom'],
      ['', 'none'],
      ['something-else', 'none'],
      ['mymemory', 'mymemory'],
    ])
      assert.strictEqual(usage.translationEngine(selected), expected);
    assert.deepStrictEqual([0, 1.9, 3, 6, 7.8, 11, 15.9, 100, null].map(usage.vramStep), [
      null,
      2,
      2,
      6,
      8,
      10,
      16,
      48,
      null,
    ]);
    console.log('[UsageStats] counters, memory steps, id classes and no personal or cloud fields (ok)');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = run;
if (require.main === module) run();
