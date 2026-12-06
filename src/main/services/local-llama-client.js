'use strict';

// Main-process side of local-llama-host.js. Every node-llama-cpp call runs in an Electron utility process: a GPU
// backend loaded into the main process made its later child process starts (ffmpeg, whisper) block the whole window
// for seconds, and model loading itself paused the window for up to a second.

const path = require('path');

function forkLlamaHost() {
  const { app, utilityProcess } = require('electron');
  // The current environment, so the GPU picked in the settings (CUDA_VISIBLE_DEVICES) applies; start() restarts the
  // host when that choice changes.
  const child = utilityProcess.fork(path.join(__dirname, 'local-llama-host.js'), [], {
    serviceName: 'WhisperSubTranslate local translation',
    env: { ...process.env, WST_USER_DATA: app.getPath('userData') },
    stdio: 'pipe',
  });
  // The host's [Local] lines join main's console; the default stdio shows nothing on Windows.
  for (const [stream, write] of [
    [child.stdout, console.log],
    [child.stderr, console.error],
  ]) {
    stream.setEncoding('utf8');
    stream.on('data', (text) => write(text.trimEnd()));
  }
  return child;
}

// node-llama-cpp tests a GPU binary in a child process before loading it. A utility process cannot start one, so the
// host asks main to (local-llama-host.js), the way node-llama-cpp itself does when it runs in main.
function forkBindingTest(modulePath, env) {
  const resolved = path.resolve(modulePath);
  if (path.basename(resolved) !== 'testBindingBinary.js' || !resolved.includes(`${path.sep}node-llama-cpp${path.sep}`))
    throw new Error(`Refused to start ${modulePath} for the local translation process`);
  return require('electron').utilityProcess.fork(modulePath, [], { env });
}

// Errors cross the process boundary as plain objects; own fields such as cueTimeout are kept.
function serializeError(error) {
  return { ...error, message: String(error?.message ?? error) };
}

function reviveError(data) {
  return Object.assign(new Error(data.message), data);
}

// One host process at a time, started on first use. When it dies, its open requests fail with LOCAL_MODEL_LOAD
// (shown as "the model could not be loaded") and the next request starts a new one.
function createLlamaHostClient({
  fork = forkLlamaHost,
  forkTest = forkBindingTest,
  onNotify,
  packActive,
  verifiedFiles = () => [],
}) {
  let host = null;
  let nextId = 0;
  const gpuEnv = () => `${process.env.CUDA_VISIBLE_DEVICES}|${process.env.CUDA_DEVICE_ORDER}`;

  function start() {
    // The host keeps the environment it started with: after a different GPU is picked, the next request gets a new
    // host, once nothing runs in the old one.
    if (host && host.gpuEnv !== gpuEnv() && !host.pending.size && !host.openBatches) {
      host.process.kill();
      host = null;
    }
    if (host) return host;
    const current = {
      process: fork(),
      pending: new Map(),
      exitError: null,
      bindingTests: new Map(),
      gpuEnv: gpuEnv(),
      openBatches: 0,
    };
    current.process.on('message', (message) => {
      if (message.type === 'notify') return onNotify(message.message);
      if (message.type === 'binding-test') return relayBindingTest(current, message);
      const request = current.pending.get(message.id);
      if (!request) return;
      current.pending.delete(message.id);
      if (message.error) request.reject(reviveError(message.error));
      else request.resolve(message.value);
    });
    current.process.on('exit', (code) => {
      current.exitError = new Error(
        `LOCAL_MODEL_LOAD: the local translation process stopped unexpectedly (exit code ${code})`
      );
      if (host === current) host = null;
      for (const request of current.pending.values()) request.reject(current.exitError);
      current.pending.clear();
      for (const test of current.bindingTests.values()) test.kill();
    });
    host = current;
    return current;
  }

  function relayBindingTest(current, { key, op, modulePath, env, message }) {
    if (op === 'send') return current.bindingTests.get(key)?.postMessage(message);
    if (op === 'kill') return current.bindingTests.get(key)?.kill();
    const test = forkTest(modulePath, env);
    current.bindingTests.set(key, test);
    const reply = (fields) =>
      current.exitError || current.process.postMessage({ type: 'binding-test', key, ...fields });
    test.on('message', (testMessage) => reply({ message: testMessage }));
    test.on('exit', (code) => {
      current.bindingTests.delete(key);
      reply({ exitCode: code });
    });
  }

  function send(target, op, fields = {}) {
    if (target.exitError) return Promise.reject(target.exitError);
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      target.pending.set(id, { resolve, reject });
      // The CUDA pack state and the model files main already hashed (downloads) live in main; every request carries them.
      target.process.postMessage({ id, op, packActive: packActive(), verified: verifiedFiles(), ...fields });
    });
  }

  // Pull-based like the in-process generator: the host translates the next window only when asked, so an early
  // return() leaves no work running and releases the translate lock before the next job or unload.
  async function* translateLocalBatch(args, signal = null) {
    const target = start();
    target.openBatches++;
    let batch = null;
    let done = false;
    try {
      batch = await send(target, 'batch', { args });
      for (;;) {
        // The host only stops a batch that is running, so a cancel before the next pull is checked here.
        signal?.throwIfAborted();
        done = true; // When next fails or ends, the host has already dropped the batch.
        const result = await send(target, 'next', { batch });
        if (result.done) return;
        done = false;
        yield result.item.error ? { ...result.item, error: reviveError(result.item.error) } : result.item;
      }
    } finally {
      target.openBatches--;
      if (!done && batch !== null) await send(target, 'return', { batch }).catch(() => {});
    }
  }

  return {
    translateLocalBatch,
    call: (name, ...args) => send(start(), 'call', { name, args }),
    // Nothing to unload or abort while no host runs; these never start one.
    unloadModel: () => (host ? send(host, 'call', { name: 'unloadModel', args: [] }) : Promise.resolve()),
    abortTranslation: () => host && send(host, 'abort').catch(() => {}),
  };
}

module.exports = { createLlamaHostClient, forkBindingTest, serializeError, reviveError };
