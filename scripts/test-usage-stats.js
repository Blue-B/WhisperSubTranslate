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
    usage.recordJob(dir, { ok: true, seconds: 30 });
    usage.recordJob(dir, { ok: true, seconds: 200 });
    usage.recordJob(dir, { ok: true, seconds: 900 });
    usage.recordJob(dir, { ok: false, code: 'ENOENT', seconds: 3000 });
    usage.recordJob(dir, { ok: false, code: 'C:\\Users\\me\\secret movie.mp4', seconds: 5 });
    const { fields, commit } = usage.collect(
      dir,
      {
        selectedModel: 'large-v3-turbo',
        selectedTranslation: 'local',
        localModelId: 'mt3-1.8b',
        openaiModel: 'gpt-secret-prompt',
      },
      0x1002,
      false
    );
    assert.deepStrictEqual(fields, {
      gpu: 'amd',
      te: 'local',
      ok: '3',
      fail: '2',
      t: '2:1:1:1',
      sm: 'large-v3-turbo',
      lm: 'mt3-1.8b',
      cat: 'ENOENT:1,unknown:1',
    });
    assert.ok(!JSON.stringify(fields).includes('gpt-secret'), 'no cloud model name');
    commit();
    assert.deepStrictEqual(usage.readCounters(dir), { ok: 0, fail: 0, codes: {}, time: [0, 0, 0, 0] });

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
    assert.deepStrictEqual([59, 60, 299, 300, 1199, 1200].map(usage.timeBucket), [0, 1, 1, 2, 2, 3]);
    console.log('[UsageStats] counters, buckets, id classes and no personal or cloud fields (ok)');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = run;
if (require.main === module) run();
