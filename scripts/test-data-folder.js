'use strict';

// The 2.5.x data folder moves to Cueaxis once; a failed move keeps using the old folder; hash results follow the move.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveDataFolder, migrateModelFolders } = require('../src/main/services/data-folder');

function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-data-'));
  try {
    const legacy = path.join(root, 'WhisperSubTranslate');
    const current = path.join(root, 'Cueaxis');
    assert.strictEqual(resolveDataFolder(root), current, 'fresh install: Cueaxis');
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
    assert.strictEqual(resolveDataFolder(root), current, 'both exist: Cueaxis wins, the old one is left alone');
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
    // 2.5.x model folders move under models/; a half-moved state merges without overwriting; hash paths follow.
    const base = path.join(root, 'Cueaxis');
    fs.mkdirSync(path.join(base, '_models'), { recursive: true });
    fs.writeFileSync(path.join(base, '_models', 'ggml-tiny.bin'), 'tiny');
    fs.mkdirSync(path.join(base, 'hy-mt-models'));
    fs.writeFileSync(path.join(base, 'hy-mt-models', 'a.gguf'), 'new-place-wins');
    fs.mkdirSync(path.join(base, 'models', 'translation'), { recursive: true });
    fs.writeFileSync(path.join(base, 'models', 'translation', 'a.gguf'), 'kept');
    fs.writeFileSync(path.join(base, 'hy-mt-models', 'b.gguf'), 'b');
    fs.writeFileSync(
      path.join(base, 'verified-model-files.json'),
      JSON.stringify({ [path.join(base, '_models', 'ggml-tiny.bin')]: 'k' })
    );
    migrateModelFolders(base);
    assert.strictEqual(
      fs.readFileSync(path.join(base, 'models', 'speech', 'whisper', 'ggml-tiny.bin'), 'utf8'),
      'tiny'
    );
    assert.ok(!fs.existsSync(path.join(base, '_models')));
    assert.strictEqual(fs.readFileSync(path.join(base, 'models', 'translation', 'a.gguf'), 'utf8'), 'kept');
    assert.strictEqual(fs.readFileSync(path.join(base, 'models', 'translation', 'b.gguf'), 'utf8'), 'b');
    assert.ok(fs.existsSync(path.join(base, 'hy-mt-models', 'a.gguf')), 'a file the new place has is left, not lost');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(base, 'verified-model-files.json'), 'utf8')), {
      [path.join(base, 'models', 'speech', 'whisper', 'ggml-tiny.bin')]: 'k',
    });
    console.log('[DataFolder] fresh, move with hash paths, both present, failed move, model folders (ok)');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

module.exports = run;
if (require.main === module) run();
