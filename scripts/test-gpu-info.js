'use strict';

// Several graphics cards: what the app reads from nvidia-smi, and how that decides the pack and the sync engine.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { parseNvidiaSmiGpus, nvidiaVramGB } = require('../src/main/services/transcription');
const { judgeHardwareFit, MODELS } = require('../src/main/services/local-translator');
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

  // Video memory from the same nvidia-smi call (memory.total), summed over the cards CUDA_VISIBLE_DEVICES leaves visible.
  const smi = parseNvidiaSmiGpus('NVIDIA GeForce RTX 3060, 8.6, 12288 MiB\nNVIDIA GeForce RTX 2060, 7.5, 6144 MiB\n');
  assert.deepStrictEqual(smi.memoryMiB, [12288, 6144]);
  assert.strictEqual(nvidiaVramGB(smi, undefined), 18);
  assert.strictEqual(nvidiaVramGB(smi, '1'), 6);
  assert.strictEqual(nvidiaVramGB(smi, '0,1'), 18);
  // Unknown: the caller asks llama.cpp as before.
  assert.strictEqual(nvidiaVramGB(smi, 'GPU-8f2c'), null);
  assert.strictEqual(nvidiaVramGB(smi, '2'), null);
  assert.strictEqual(nvidiaVramGB(smi, ''), null);
  assert.strictEqual(nvidiaVramGB(parseNvidiaSmiGpus('NVIDIA GeForce RTX 2060, 7.5\n'), undefined), null);
  assert.strictEqual(nvidiaVramGB(parseNvidiaSmiGpus('NVIDIA GeForce RTX 2060, 7.5, [N/A]\n'), undefined), null);
  assert.strictEqual(nvidiaVramGB({ available: false }, undefined), null);

  // The nvidia-smi number gives the same fit verdicts and first-run picks as the llama.cpp numbers it replaces.
  // RTX 2060 (6 GB), measured: nvidia-smi 6144 MiB, CUDA total 6442123264 B, Vulkan total - unified 6468665344 B.
  // Other cards use the same offsets from their nominal size (CUDA 0.3 MiB under, Vulkan 25.3 MiB over).
  const renderer = vm.createContext({ console, navigator: undefined });
  vm.runInContext(
    `${fs.readFileSync(path.join(__dirname, '../src/renderer/recommend.js'), 'utf8')}\nthis.__api = { recommendModels, judgeModelFit, FIT_USABLE_GB };`,
    renderer
  );
  const { recommendModels, judgeModelFit, FIT_USABLE_GB } = renderer.__api;
  const MiB = 1024 ** 2;
  const GiB = 1024 ** 3;
  for (const nominalMiB of [6144, 8192, 12288, 24576]) {
    const fromSmi = nvidiaVramGB(parseNvidiaSmiGpus(`NVIDIA card, 8.6, ${nominalMiB} MiB`), undefined);
    const fromLlama = [(nominalMiB * MiB - 327680) / GiB, (nominalMiB * MiB + 26214400) / GiB];
    for (const ramGB of [16, 32, 64]) {
      const verdicts = (vramGB) => ({
        main: Object.values(MODELS).map((m) => {
          const fit = judgeHardwareFit(m.requirements, { vramGB, ramGB });
          return [m.id, fit.lowVram, fit.lowRam];
        }),
        renderer: Object.keys(FIT_USABLE_GB).map((id) => [
          id,
          judgeModelFit({ id, vramGB, ramGB, needVramGB: 0, needRamGB: 8 }),
        ]),
        picks: recommendModels({ vramGB, ramGB }),
      });
      const expected = JSON.stringify(verdicts(fromSmi));
      for (const vramGB of fromLlama)
        assert.strictEqual(JSON.stringify(verdicts(vramGB)), expected, `${nominalMiB} MiB`);
    }
  }

  // Why a pack download failed, in the interface's words.
  assert.strictEqual(classifyDownloadError({ code: 'ENOTFOUND' }), 'network');
  assert.strictEqual(classifyDownloadError({ code: 'ECONNREFUSED' }), 'network');
  assert.strictEqual(classifyDownloadError({ response: { status: 404 } }), 'not-found');
  assert.strictEqual(classifyDownloadError({ message: 'getaddrinfo ENOTFOUND github.com' }), 'network');
  assert.strictEqual(classifyDownloadError(new Error('something else')), 'failed');
  console.log(
    '[GpuInfo] two-GPU nvidia-smi parsing, video memory and its fit verdicts, sync CPU-only rule, pack failure reasons (ok)'
  );
}

module.exports = run;
if (require.main === module) run();
