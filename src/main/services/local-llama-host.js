'use strict';

// Electron utility process entry that runs local-translator.js's node-llama-cpp work for the main process.
// The protocol and the reason are in local-llama-client.js.

const childProcess = require('child_process');
const { EventEmitter } = require('events');
const { syncBuiltinESMExports } = require('module');
const cudaPack = require('./cuda-pack');
const errorLogger = require('./error-logger');
const localTranslator = require('./local-translator');
const { serializeError } = require('./local-llama-client');

const port = process.parentPort;
// Only the main process knows whether the CUDA pack is active; every request carries its current state.
let packActive = false;
cudaPack.isActive = () => packActive;
errorLogger.setElectronApp({ getPath: () => process.env.WST_USER_DATA });

// node-llama-cpp tests a GPU binary in a child process before loading it. In a utility process it falls back to
// child_process.fork of the app executable, which with the RunAsNode fuse off starts a second app instead, so main
// forks that test (local-llama-client.js) and this stand-in relays its messages.
const forkHere = childProcess.fork;
const bindingTests = new Map();
let nextBindingTest = 0;
childProcess.fork = (modulePath, args, options) => {
  if (!/testBindingBinary\.js$/.test(modulePath)) return forkHere(modulePath, args, options);
  const key = ++nextBindingTest;
  const test = Object.assign(new EventEmitter(), {
    exitCode: null,
    killed: false,
    send: (message) => port.postMessage({ type: 'binding-test', key, op: 'send', message }),
    kill: () => port.postMessage({ type: 'binding-test', key, op: 'kill' }),
  });
  bindingTests.set(key, test);
  port.postMessage({ type: 'binding-test', key, op: 'fork', modulePath, env: options?.env });
  return test;
};
syncBuiltinESMExports(); // node-llama-cpp imports fork as an ES module binding.

const CALLS = {
  loadModel: localTranslator.loadModel,
  unloadModel: localTranslator.unloadModel,
  readGpuMemory: localTranslator.readGpuMemory,
};
const batches = new Map();

async function handle({ id, op, packActive: active, verified, ...fields }) {
  packActive = active;
  localTranslator.trustVerifiedModelFiles(verified);
  if (op === 'abort') return localTranslator.abortTranslation();
  if (op === 'call') return await CALLS[fields.name](...fields.args);
  if (op === 'batch') {
    batches.set(id, localTranslator.translateLocalBatch(...fields.args));
    return id;
  }
  const batch = batches.get(fields.batch);
  if (op === 'return') {
    batches.delete(fields.batch);
    await batch?.return();
    return;
  }
  // op === 'next'
  try {
    const { done, value } = await batch.next();
    if (done) batches.delete(fields.batch);
    return done ? { done } : { item: value.error ? { ...value, error: serializeError(value.error) } : value };
  } catch (error) {
    batches.delete(fields.batch);
    throw error;
  }
}

port.on('message', ({ data }) => {
  if (data.type === 'binding-test') {
    const test = bindingTests.get(data.key);
    if (data.exitCode === undefined) return test?.emit('message', data.message);
    bindingTests.delete(data.key);
    if (test) test.exitCode = data.exitCode;
    return test?.emit('exit', data.exitCode);
  }
  handle(data).then(
    (value) => port.postMessage({ id: data.id, value }),
    (error) => port.postMessage({ id: data.id, error: serializeError(error) })
  );
});
