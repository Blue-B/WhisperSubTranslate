'use strict';

// local-llama-client.js <-> local-llama-host.js over an in-memory port: results and errors cross intact, cancel
// mid-translate reaches the host, return() releases the batch, and a host crash fails the job and the next job
// starts a new host.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const { EventEmitter } = require('events');

const SERVICES = path.join(__dirname, '../src/main/services');

async function runLocalLlamaHostTests() {
  const { createLlamaHostClient } = require(path.join(SERVICES, 'local-llama-client'));
  const hostPath = require.resolve(path.join(SERVICES, 'local-llama-host'));
  const translatorPath = require.resolve(path.join(SERVICES, 'local-translator'));
  const cudaPack = require(path.join(SERVICES, 'cuda-pack'));
  const originalIsActive = cudaPack.isActive;
  const childProcess = require('child_process');
  const originalFork = childProcess.fork;
  const realTranslator = require.cache[translatorPath];
  const tick = () => new Promise((resolve) => setImmediate(resolve));

  const calls = [];
  let abortWaiting = null;
  let trusted = null;
  const fakeTranslator = {
    abortTranslation: () => abortWaiting?.(new Error('ABORTED: Translation stopped by user')),
    trustVerifiedModelFiles: (entries) => (trusted = entries),
    loadModel: async () => {},
    unloadModel: async () => calls.push('unload'),
    readGpuMemory: async () => ({ vramGB: 8, unifiedMemory: false }),
    async *translateLocalBatch(texts, targetLang) {
      calls.push(['batch', targetLang, cudaPack.isActive()]);
      try {
        for (const [index, text] of texts.entries()) {
          if (text === 'hang') await new Promise((_resolve, reject) => (abortWaiting = reject));
          if (text === 'bad') {
            yield { index, error: Object.assign(new Error('LOCAL_UNTRANSLATED: x'), { cueTimeout: true }) };
          } else yield { index, translation: `${targetLang}:${text}` };
        }
      } finally {
        calls.push('released');
      }
    },
  };

  const forks = [];
  function fork() {
    const child = new EventEmitter();
    child.kill = () => setImmediate(() => child.emit('exit', 0));
    const port = new EventEmitter();
    port.postMessage = (message) => setImmediate(() => child.emit('message', structuredClone(message)));
    child.postMessage = (message) => setImmediate(() => port.emit('message', { data: structuredClone(message) }));
    process.parentPort = port;
    require.cache[translatorPath] = {
      id: translatorPath,
      filename: translatorPath,
      loaded: true,
      exports: fakeTranslator,
    };
    delete require.cache[hostPath];
    require(hostPath);
    forks.push(child);
    return child;
  }

  const notices = [];
  try {
    const bindingTests = [];
    const forkTest = (modulePath, env) => {
      const test = Object.assign(new EventEmitter(), { sent: [], killed: false });
      test.postMessage = (message) => test.sent.push(message);
      test.kill = () => (test.killed = true);
      bindingTests.push({ modulePath, env, test });
      return test;
    };
    const client = createLlamaHostClient({
      fork,
      forkTest,
      onNotify: (m) => notices.push(m),
      packActive: () => true,
      verifiedFiles: () => [['/models/a.gguf', '5:7']],
    });
    assert.strictEqual(await client.unloadModel(), undefined);
    assert.strictEqual(forks.length, 0, 'unload never starts a host');

    // Results, per-cue errors with their own fields, and the main-side CUDA pack state reach the host.
    const results = [];
    for await (const item of client.translateLocalBatch([['a', 'bad', 'c'], 'ko'])) results.push(item);
    assert.deepStrictEqual(results.slice(0, 1), [{ index: 0, translation: 'ko:a' }]);
    assert.ok(results[1].error instanceof Error && results[1].error.cueTimeout === true);
    assert.match(results[1].error.message, /LOCAL_UNTRANSLATED/);
    assert.deepStrictEqual(results[2], { index: 2, translation: 'ko:c' });
    assert.deepStrictEqual(calls.splice(0), [['batch', 'ko', true], 'released']);
    assert.deepStrictEqual(await client.call('readGpuMemory'), { vramGB: 8, unifiedMemory: false });
    assert.deepStrictEqual(trusted, [['/models/a.gguf', '5:7']], 'model files main already hashed reach the host');

    // Notices from the host go to the main process window.
    process.parentPort.postMessage({ type: 'notify', message: 'hello' });
    await tick();
    assert.deepStrictEqual(notices, ['hello']);

    // node-llama-cpp's GPU binary test: the host's child_process.fork stand-in has main fork it and relays messages.
    const standIn = childProcess.fork('/node_modules/node-llama-cpp/dist/bindings/utils/testBindingBinary.js', [], {
      env: { TEST_BINDING_CP: 'true' },
    });
    const standInMessages = [];
    standIn.on('message', (m) => standInMessages.push(m));
    const standInExit = new Promise((resolve) => standIn.on('exit', resolve));
    await tick();
    await tick();
    assert.deepStrictEqual(
      bindingTests.map(({ modulePath, env }) => [modulePath, env]),
      [['/node_modules/node-llama-cpp/dist/bindings/utils/testBindingBinary.js', { TEST_BINDING_CP: 'true' }]]
    );
    const { test } = bindingTests[0];
    test.emit('message', { type: 'ready' });
    await tick();
    await tick();
    assert.deepStrictEqual(standInMessages, [{ type: 'ready' }]);
    standIn.send({ type: 'start' });
    await tick();
    await tick();
    assert.deepStrictEqual(test.sent, [{ type: 'start' }]);
    test.emit('exit', 0);
    assert.strictEqual(await standInExit, 0);
    assert.strictEqual(standIn.exitCode, 0);

    // An early return() releases the host's batch (and its translate lock).
    const early = client.translateLocalBatch([['a', 'b'], 'en']);
    assert.strictEqual((await early.next()).value.translation, 'en:a');
    await early.return();
    assert.deepStrictEqual(calls.splice(0), [['batch', 'en', true], 'released']);

    // Cancel mid-translate: the waiting cue rejects with the user-stop error.
    const cancelled = client.translateLocalBatch([['hang'], 'ko']);
    const pending = cancelled.next();
    await tick();
    await tick();
    client.abortTranslation();
    await assert.rejects(pending, /ABORTED: Translation stopped by user/);
    assert.deepStrictEqual(calls.splice(0), [['batch', 'ko', true], 'released']);

    // Cancel after the host created the batch but before the first pull: nothing starts and the batch is released.
    const stop = new AbortController();
    const gap = client.translateLocalBatch([['a'], 'ko'], stop.signal);
    const gapNext = gap.next();
    stop.abort(new Error('ABORTED: Translation stopped by user'));
    await assert.rejects(gapNext, /ABORTED/);
    await tick();
    await tick();
    assert.deepStrictEqual(calls.splice(0), [], 'the cancelled batch never ran');

    // Host crash mid-translate: the job fails on the existing model-load error path, the next job gets a new host.
    const crashed = client.translateLocalBatch([['hang'], 'ko']);
    const crashPending = crashed.next();
    await tick();
    await tick();
    forks[0].emit('exit', 3221225477);
    await assert.rejects(crashPending, /LOCAL_MODEL_LOAD: .*exit code 3221225477/);
    assert.strictEqual(forks.length, 1);
    const after = [];
    for await (const item of client.translateLocalBatch([['x'], 'ja'])) after.push(item);
    assert.deepStrictEqual(after, [{ index: 0, translation: 'ja:x' }]);
    assert.strictEqual(forks.length, 2, 'a fresh host after the crash');
    // A different GPU picked in the settings: the idle host is replaced so the new CUDA_VISIBLE_DEVICES applies.
    const savedDevices = process.env.CUDA_VISIBLE_DEVICES;
    process.env.CUDA_VISIBLE_DEVICES = '1';
    try {
      for await (const _item of client.translateLocalBatch([['y'], 'ja'])) break;
      assert.strictEqual(forks.length, 3, 'a new host for the new GPU');
      for await (const _item of client.translateLocalBatch([['z'], 'ja'])) break;
      assert.strictEqual(forks.length, 3, 'the same GPU keeps the host');
    } finally {
      if (savedDevices === undefined) delete process.env.CUDA_VISIBLE_DEVICES;
      else process.env.CUDA_VISIBLE_DEVICES = savedDevices;
    }
    calls.splice(0);
    await client.unloadModel();
    assert.ok(calls.includes('unload'));
  } finally {
    delete process.parentPort;
    delete require.cache[hostPath];
    if (realTranslator) require.cache[translatorPath] = realTranslator;
    else delete require.cache[translatorPath];
    cudaPack.isActive = originalIsActive;
    childProcess.fork = originalFork;
    require('module').syncBuiltinESMExports();
  }
  await runMainProcessRouting();
  checkBindingTestWorkaround();
  console.log(
    '[LocalLlamaHost] results, errors, cancel, return, crash and respawn over the host port; main never loads node-llama-cpp (ok)'
  );
}

// The host's fork stand-in matches node-llama-cpp's GPU binary test by file name, and node-llama-cpp must still start
// it with child_process.fork; if an update changes either, the workaround would silently stop working.
function checkBindingTestWorkaround() {
  const file = path.join(__dirname, '../node_modules/node-llama-cpp/dist/bindings/utils/testBindingBinary.js');
  assert.ok(fs.existsSync(file), 'node-llama-cpp still has dist/bindings/utils/testBindingBinary.js');
  assert.match(fs.readFileSync(file, 'utf8'), /import \{ fork \} from "node:child_process"/);
  // Main starts only that test file, never a path the host makes up.
  const { forkBindingTest } = require(path.join(SERVICES, 'local-llama-client'));
  assert.throws(() => forkBindingTest('/tmp/evil.js', {}), /Refused/);
  assert.throws(() => forkBindingTest('/tmp/testBindingBinary.js', {}), /Refused/);
}

// local-translator.js in the Electron main process: every llama call goes to the host and node-llama-cpp is never
// loaded there, so the fit check with a known VRAM size, VRAM reads, translation, cancel and unload all route out.
async function runMainProcessRouting() {
  const filename = path.join(SERVICES, 'local-translator.js');
  const source = fs
    .readFileSync(filename, 'utf8')
    .replaceAll("await import('node-llama-cpp')", "require('node-llama-cpp')");
  const realRequire = createRequire(filename);
  const routed = [];
  const host = {
    async *translateLocalBatch(args, signal) {
      routed.push(['batch', ...args, signal instanceof AbortSignal]);
      yield { index: 0, translation: '안녕' };
    },
    call: async (name, ...args) => (routed.push([name, ...args]), name === 'readGpuMemory' ? null : undefined),
    unloadModel: async () => routed.push(['unload']),
    abortTranslation: () => routed.push(['abort']),
  };
  const context = vm.createContext({
    module: { exports: {} },
    process: { ...process, type: 'browser', parentPort: undefined },
    console: { log() {}, warn() {} },
    setTimeout,
    clearTimeout,
    AbortController,
    require(name) {
      if (name === 'node-llama-cpp') throw new Error('node-llama-cpp loaded in the main process');
      if (name === './local-llama-client') return { createLlamaHostClient: () => host };
      if (name === 'electron') return { app: { getPath: () => '/fixture' } };
      return realRequire(name);
    },
  });
  vm.runInContext(source, context);
  vm.runInContext('isModelInstalled = () => true;', context);
  const api = context.module.exports;
  assert.strictEqual((await api.checkHardwareFit('mt3-1.8b', 6)).vramGB, 6);
  assert.strictEqual((await api.checkHardwareFit('mt3-1.8b')).vramGB, null);
  assert.strictEqual(await api.translateLocal('Hello.', 'ko', 'auto', 'mt3-1.8b'), '안녕');
  await api.loadModel('cpu', 'mt3-1.8b');
  api.abortTranslation();
  await api.unloadModel();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(routed)), [
    ['readGpuMemory'],
    ['batch', ['Hello.'], 'ko', 'auto', 'mt3-1.8b', 1, 4, true],
    ['loadModel', 'cpu', 'mt3-1.8b'],
    ['abort'],
    ['unload'],
  ]);
}

if (require.main === module)
  runLocalLlamaHostTests().catch((error) => {
    console.error(error);
    process.exit(1);
  });

module.exports = runLocalLlamaHostTests;
