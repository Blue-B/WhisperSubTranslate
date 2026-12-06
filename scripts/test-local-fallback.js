'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');

async function runLocalFallbackTests() {
  const filename = path.join(__dirname, '../src/main/services/local-translator.js');
  const original = fs.readFileSync(filename, 'utf8');
  // Substitute only the ESM native dependency boundary, leaving model/fallback logic intact.
  const source = original.replaceAll("await import('node-llama-cpp')", "require('node-llama-cpp')");
  // Every native import must go through the stub below; main-process routing is covered by test-local-llama-host.js.
  assert.ok(source !== original && !/import\(\s*['"]node-llama-cpp/.test(source));
  const realRequire = createRequire(filename);
  for (const failure of [
    'load',
    'vulkan-load',
    'unloadable',
    'context',
    'precheck',
    'generic-context',
    'cpu-context',
  ]) {
    const loads = [];
    const notices = [];
    const native = {
      async getLlama({ gpu }) {
        const mode = gpu === false ? 'cpu' : 'auto';
        return {
          async dispose() {},
          async loadModel({ modelPath, gpuLayers }) {
            if (mode === 'auto')
              assert.strictEqual(gpuLayers?.fitContext?.contextSize, 2048, 'GPU layers must budget the 2048 context');
            const large = modelPath.includes('7B');
            loads.push([mode, large ? 'mt3-7b-q6' : 'mt3-1.8b']);
            if (large && mode === 'auto' && failure === 'load') throw new Error('CUDA load failed');
            // Vulkan's out-of-device-memory reaches JS only as this generic message.
            if (large && mode === 'auto' && failure === 'vulkan-load') throw new Error('Failed to load model');
            if (large && failure === 'unloadable') throw new Error('Failed to load model');
            return {
              gpuLayers: mode === 'cpu' ? 0 : 20,
              async dispose() {},
              async createContext({ ignoreMemorySafetyChecks } = {}) {
                if (large && mode === 'auto' && failure === 'context') throw new Error('VRAM is too small');
                if (large && mode === 'auto' && failure === 'precheck' && !ignoreMemorySafetyChecks)
                  throw new Error('A context size of 2048 is too large for the available VRAM');
                if (failure === 'generic-context') throw new Error('Invalid context configuration');
                if (failure === 'cpu-context') throw new Error('CPU out of memory');
                return { getSequence: () => ({}), async dispose() {} };
              },
            };
          },
        };
      },
      LlamaChatSession: class {
        resetChatHistory() {}
        async prompt() {
          return '안녕하세요.';
        }
      },
    };
    const context = vm.createContext({
      module: { exports: {} },
      __dirname: path.dirname(filename),
      process,
      console: { log() {}, warn() {} },
      setTimeout,
      clearTimeout,
      AbortController,
      require(name) {
        if (name === 'node-llama-cpp') return native;
        if (name === 'electron') return { app: { getPath: () => '/fixture' } };
        return realRequire(name);
      },
    });
    vm.runInContext(source, context);
    // Disk/model download boundaries: this test neither reads nor downloads large models.
    vm.runInContext(
      'ensureModelIntegrity = async () => {}; isModelInstalled = () => true; _maybeCleanupLegacy = () => {};',
      context
    );
    const api = context.module.exports;
    api.setMainWindow({ isDestroyed: () => false, webContents: { send: (...args) => notices.push(args) } });
    if (failure === 'generic-context' || failure === 'cpu-context') {
      await assert.rejects(api.translateLocal('Hello.', 'ko', failure === 'cpu-context' ? 'cpu' : 'auto', 'mt3-7b-q6'));
      assert.strictEqual(loads.length, 1, 'non-GPU / explicit CPU errors must not retry');
      assert.strictEqual(notices.length, 0);
    } else if (failure === 'unloadable') {
      // GPU and CPU both fail: one clear error naming both, and the next run goes straight to CPU instead of looping.
      await assert.rejects(
        api.translateLocal('Hello.', 'ko', 'auto', 'mt3-7b-q6'),
        /LOCAL_MODEL_LOAD: GPU .* and CPU .*/
      );
      await assert.rejects(api.translateLocal('Hello.', 'ko', 'auto', 'mt3-7b-q6'), /Failed to load model/);
      assert.deepStrictEqual(loads, [
        ['auto', 'mt3-7b-q6'],
        ['cpu', 'mt3-7b-q6'],
        ['cpu', 'mt3-7b-q6'],
      ]);
    } else if (failure === 'precheck') {
      // Over-cautious VRAM estimate: the real allocation fits, so the model must stay on the GPU.
      assert.strictEqual(await api.translateLocal('Hello.', 'ko', 'auto', 'mt3-7b-q6'), '안녕하세요.');
      assert.deepStrictEqual(loads, [['auto', 'mt3-7b-q6']]);
      assert.strictEqual(notices.length, 0);
    } else {
      assert.strictEqual(await api.translateLocal('Hello.', 'ko', 'auto', 'mt3-7b-q6'), '안녕하세요.');
      assert.strictEqual(await api.translateLocal('Next sentence.', 'ko', 'auto', 'mt3-7b-q6'), '안녕하세요.');
      assert.deepStrictEqual(
        loads,
        [
          ['auto', 'mt3-7b-q6'],
          ['cpu', 'mt3-7b-q6'],
        ],
        'second cue must reuse CPU'
      );
      assert.strictEqual(notices.length, 1);
      assert.match(notices[0][1], /CPU로 진행합니다/);
      await api.translateLocal('Hello.', 'ko', 'auto', 'mt3-1.8b');
      assert.deepStrictEqual(loads.at(-1), ['auto', 'mt3-1.8b'], 'other model must still try GPU');
      await api.unloadModel();
      await api.translateLocal('Hello.', 'ko', 'auto', 'mt3-7b-q6');
      assert.deepStrictEqual(
        loads.slice(-2),
        [
          ['auto', 'mt3-7b-q6'],
          ['cpu', 'mt3-7b-q6'],
        ],
        'explicit unload resets GPU failure memory'
      );
    }
    await api.unloadModel();
  }
  console.log(
    '[LocalFallback] production loader: CPU retry/reuse/reset and non-GPU error propagation with mocked native backend (ok)'
  );
}

if (require.main === module)
  runLocalFallbackTests().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
module.exports = runLocalFallbackTests;
