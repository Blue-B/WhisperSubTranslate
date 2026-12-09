'use strict';

// The 2.5.x data folder moves to Ariora once; a failed move keeps using the old folder; hash results follow the move.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveDataFolder } = require('../src/main/services/data-folder');

function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-data-'));
  try {
    const legacy = path.join(root, 'WhisperSubTranslate');
    const current = path.join(root, 'Ariora');
    assert.strictEqual(resolveDataFolder(root), current, 'fresh install: Ariora');
    assert.ok(!fs.existsSync(current), 'nothing is created up front');

    fs.mkdirSync(path.join(legacy, '_models'), { recursive: true });
    fs.writeFileSync(path.join(legacy, 'settings.json'), '{"a":1}');
    const model = path.join(legacy, '_models', 'ggml-base.bin');
    fs.writeFileSync(
      path.join(legacy, 'verified-model-files.json'),
      JSON.stringify({ [model]: '1:2:abc', 'D:\\other\\x.bin': '3:4:def' })
    );
    assert.strictEqual(resolveDataFolder(root), current, 'moved');
    assert.ok(!fs.existsSync(legacy), 'the old folder is gone');
    assert.strictEqual(fs.readFileSync(path.join(current, 'settings.json'), 'utf8'), '{"a":1}');
    const verified = JSON.parse(fs.readFileSync(path.join(current, 'verified-model-files.json'), 'utf8'));
    assert.deepStrictEqual(verified, {
      [path.join(current, '_models', 'ggml-base.bin')]: '1:2:abc',
      'D:\\other\\x.bin': '3:4:def',
    });

    fs.mkdirSync(legacy);
    assert.strictEqual(resolveDataFolder(root), current, 'both exist: Ariora wins, the old one is left alone');
    assert.ok(fs.existsSync(legacy));
    fs.rmSync(current, { recursive: true });

    const locked = {
      ...fs,
      renameSync: () => {
        throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      },
    };
    const warn = console.warn;
    console.warn = () => {};
    try {
      assert.strictEqual(resolveDataFolder(root, locked), legacy, 'move failed: keep using the old folder');
    } finally {
      console.warn = warn;
    }
    console.log('[DataFolder] fresh, move with hash paths, both present, failed move (ok)');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

module.exports = run;
if (require.main === module) run();
