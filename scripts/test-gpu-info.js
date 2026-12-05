'use strict';

// Several graphics cards: what the app reads from nvidia-smi, and how that decides the pack and the sync engine.
const assert = require('assert');
const { parseNvidiaSmiGpus } = require('../src/main/services/transcription');
const { classifyDownloadError } = require('../src/main/services/cuda-pack');

function run() {
  // One NVIDIA card (an AMD/Intel GPU next to it never appears in nvidia-smi): the pack is for it, Vulkan for the rest.
  const one = parseNvidiaSmiGpus('NVIDIA GeForce RTX 2060, 7.5\n');
  assert.strictEqual(one.available, true);
  assert.deepStrictEqual(one.gpus, ['NVIDIA GeForce RTX 2060']);
  assert.strictEqual(one.cudaCompatible, true);
  assert.strictEqual(one.syncCpuOnly, false);

  // Two NVIDIA cards, nvidia-smi (PCI bus) order kept; the pack is needed because any NVIDIA card exists.
  const two = parseNvidiaSmiGpus('NVIDIA GeForce RTX 3060, 8.6\nNVIDIA GeForce RTX 2060, 7.5\n');
  assert.strictEqual(two.available, true);
  assert.deepStrictEqual(two.gpus, ['NVIDIA GeForce RTX 3060', 'NVIDIA GeForce RTX 2060']);
  assert.deepStrictEqual(two.computeCaps, [8.6, 7.5]);
  assert.deepStrictEqual(two.syncUnsupported, [false, false]);
  assert.strictEqual(two.syncCpuOnly, false);

  // A Blackwell card (RTX 50, Compute 12.x) among the cards: the sync engine runs on the CPU unless one card is picked.
  const mixed = parseNvidiaSmiGpus('NVIDIA GeForce RTX 4070, 8.9\nNVIDIA GeForce RTX 5070, 12.0\n');
  assert.deepStrictEqual(mixed.syncUnsupported, [false, true]);
  assert.strictEqual(mixed.syncCpuOnly, true);
  assert.deepStrictEqual(mixed.gpus.length, 2);

  // No NVIDIA output: AMD/Intel only machine.
  assert.deepStrictEqual(parseNvidiaSmiGpus(''), { available: false });
  assert.deepStrictEqual(parseNvidiaSmiGpus('\n  \n'), { available: false });

  // Why a pack download failed, in the interface's words.
  assert.strictEqual(classifyDownloadError({ code: 'ENOTFOUND' }), 'network');
  assert.strictEqual(classifyDownloadError({ code: 'ECONNREFUSED' }), 'network');
  assert.strictEqual(classifyDownloadError({ response: { status: 404 } }), 'not-found');
  assert.strictEqual(classifyDownloadError({ message: 'getaddrinfo ENOTFOUND github.com' }), 'network');
  assert.strictEqual(classifyDownloadError(new Error('something else')), 'failed');
  console.log('[GpuInfo] two-GPU nvidia-smi parsing, sync CPU-only rule, pack failure reasons (ok)');
}

module.exports = run;
if (require.main === module) run();
