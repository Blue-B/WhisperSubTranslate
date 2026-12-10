'use strict';

const assert = require('assert');
const crypto = require('crypto');
const https = require('https');
const { EventEmitter } = require('events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('stream');
const vm = require('vm');
const EnhancedSubtitleTranslator = require('../src/main/services/translator');
const localTranslator = require('../src/main/services/local-translator');
const {
  hasWhisperRuntimeLibraries,
  downloadFile,
  updateInstallFailureMarker,
  verifyPinnedDownload,
  verifyWhisperAsset,
  verifyFfmpegStatic,
  FFMPEG_STATIC_MANIFEST,
  WHISPER_ASSET_MANIFEST,
} = require('./postinstall');
const {
  applySrtCleanup,
  isSdhOnlyText,
  stripVocalizations,
  removeCjkInnerSpaces,
  removeTrailingPeriods,
  wrapCuesForDisplay,
  srtFromWhisperJson,
  vadSegmentsFromWhisperLog,
  longGapCues,
  pickLongGapGroup,
  skippedSpeech,
  missedSpeechStretches,
  isUnreliableRecoveredText,
} = require('../src/main/services/srt-cleanup');
const {
  assertDownloadDiskSpace,
  assertSyncInstallDiskSpace,
  getReusablePartialSize,
  getSyncInstallRequiredBytes,
  SYNC_ENGINE_ARCHIVE_BYTES,
  SYNC_MODEL_BYTES,
  SYNC_ENGINE_EXTRACTED_BYTES,
  SYNC_ENGINE_EXTRACTION_PEAK_BYTES,
} = require('../src/main/services/disk-space');
const { isCompleteWavFile } = require('../src/main/services/file-safety');
const { downloadVerifiedFile } = require('../src/main/services/verified-downloader');
const runAfterPack = require('./afterPack');
const { PACK_WHISPER_FILES, PACK_LLAMA_PACKAGES } = require('../src/main/services/cuda-pack-layout');
const runTranslationConfigTests = require('./test-translation-config');
const windowLifecycleTests = require('./test-window-lifecycle');
const runLateChildProcessTests = require('./test-late-child-process');
const runSpeakerDashTests = require('./test-speaker-dashes');

function runBundledCudaDetectionPath() {
  const source = fs.readFileSync(path.join(__dirname, '../src/main/services/local-translator.js'), 'utf8');
  const start = source.indexOf('function prepareBundledCudaRuntime()');
  const end = source.indexOf('\n/**', start);
  assert.ok(start >= 0 && end > start);
  const directory = 'C:\\portable\\resources\\whisper-cpp';
  for (const platform of ['win32', 'linux']) {
    for (const missing of [null, 'cudart64_12.dll', 'cublas64_12.dll', 'cublasLt64_12.dll']) {
      const runtime = { platform, resourcesPath: 'C:\\portable\\resources', env: { PATH: 'C:\\Windows\\System32' } };
      for (const packActive of [true, false]) {
        runtime.env.PATH = 'C:\\Windows\\System32';
        const prepare = vm.runInNewContext(`(${source.slice(start, end)})`, {
          process: runtime,
          path: path.win32,
          cudaPack: { isActive: () => packActive },
          fs: { existsSync: (file) => path.win32.dirname(file) === directory && path.win32.basename(file) !== missing },
        });
        prepare();
        prepare();
        assert.strictEqual(
          runtime.env.PATH,
          platform === 'win32' && !missing && packActive
            ? `${directory};C:\\Windows\\System32`
            : 'C:\\Windows\\System32',
          'Only complete bundled Windows CUDA runtimes of an ACTIVE pack should be preferred once, preserving PATH'
        );
      }
    }
  }
  assert.match(source, /prepareBundledCudaRuntime\(\);\s*const \{ getLlama \} = await import/);
  console.log('[BundledCUDA] auto-detection path, missing DLLs, other platforms and repeated loads (ok)');
}

async function runGpuContextFallback() {
  await require('./test-local-fallback')();
  await require('./test-local-batch')();
  await require('./test-local-llama-host')();
}

function runCpuFallbackIsVisible() {
  // 폴백은 조용히 일어나면 안 된다. 왜 CPU로 갔는지 화면 로그에서 볼 수 있어야 한다.
  const local = fs.readFileSync(path.join(__dirname, '../src/main/services/local-translator.js'), 'utf8');
  const sends = local.match(/notifyUser\(/g) || [];
  assert.ok(sends.length >= 3, 'notifyUser must be defined and used by both fallback paths');
  assert.match(local, /로컬 번역: GPU를 사용할 수 없어 CPU로 진행합니다/, 'GPU load fallback must explain itself');
  assert.match(
    local,
    /로컬 번역: GPU 메모리가 부족해 CPU로 진행합니다/,
    'the VRAM context fallback must explain itself'
  );
  // notifyUser는 output-update(로그 패널)로 보내고, 파괴된 창을 견뎌야 한다.
  const notifyStart = local.indexOf('function notifyUser(');
  const notifyEnd = local.indexOf('async function ensureModelIntegrity(', notifyStart);
  assert.ok(notifyStart >= 0 && notifyEnd > notifyStart, 'notifyUser source must be present');
  const notify = local.slice(notifyStart, notifyEnd);
  assert.match(notify, /isDestroyed\(\)/, 'progress logging must not throw after the window closed');
  assert.match(notify, /output-update/, 'progress logging must use the panel channel the UI already renders');

  // 로컬 번역 엔진도 창을 받아야 한다. 연결이 빠지면 문구가 어디에도 안 보인다.
  const transcription = fs.readFileSync(path.join(__dirname, '../src/main/services/transcription.js'), 'utf8');
  const setter = transcription.slice(transcription.indexOf('function setMainWindow('));
  assert.match(
    setter.slice(0, 400),
    /require\('\.\/local-translator'\)\.setMainWindow\(window\)/,
    'transcription.setMainWindow must propagate the window to the local translation engine'
  );

  // 사용자에게 보이는 문구는 5개 UI 언어로 번역되어야 한다 (ko는 원문 그대로).
  const logs = fs.readFileSync(path.join(__dirname, '../src/renderer/features/logs.js'), 'utf8');
  for (const [lang, expected] of [
    ['en', 'Local translation: using CPU'],
    ['ja', 'ローカル翻訳'],
    ['zh', '本地翻译'],
    ['pl', 'Tłumaczenie lokalne'],
  ]) {
    assert.ok(
      logs.includes(`to: '${expected}`) || logs.includes(`to: "${expected}`),
      `the CPU fallback notice needs a ${lang} translation`
    );
  }
  const matches = logs.match(/GPU를 사용할 수 없어 CPU로 진행|GPU 메모리가 부족해 CPU로 진행/g) || [];
  // ko는 규칙 없이 원문을 그대로 쓰므로, 번역 규칙은 en/ja/zh/pl × 2문구 = 8개다.
  assert.strictEqual(
    matches.length,
    8,
    'the CPU fallback notice must be translated for the four non-Korean interface languages'
  );
  console.log('[CpuFallbackNotice] source wiring and locale entries present (ok)');
}

async function runAfterPackSharedCudaRuntime() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-after-pack-cuda-'));
  const dlls = ['cudart64_12.dll', 'cublas64_12.dll', 'cublasLt64_12.dll'];
  const destinations = {
    core: ['win-x64-cuda', 'bins', 'win-x64-cuda'],
    fallback: ['win-x64-cuda-ext', 'bins', 'win-x64-cuda', 'fallback'],
  };
  try {
    for (const [name, presentDestinations, missingSource, differentCopy, withGgmlCuda] of [
      ['both', ['core', 'fallback'], null, false, true],
      ['core-only', ['core'], null, false, true],
      ['fallback-only', ['fallback'], null, false, true],
      ['neither', [], null, false, true],
      ['no-whisper-ggml-cuda', ['core', 'fallback'], null, false, false],
      ['missing-cublas', ['core', 'fallback'], 'cublas64_12.dll', false, true],
      ['missing-cudart', ['core', 'fallback'], 'cudart64_12.dll', false, true],
      ['different-copy', ['core', 'fallback'], null, true, true],
    ]) {
      const outDir = path.join(root, name);
      const appOutDir = path.join(outDir, 'win-unpacked');
      const resourcesDir = path.join(appOutDir, 'resources');
      const sourceDir = path.join(resourcesDir, 'whisper-cpp');
      fs.mkdirSync(sourceDir, { recursive: true });
      for (const dll of dlls) {
        if (dll !== missingSource) fs.writeFileSync(path.join(sourceDir, dll), `fixture:${dll}`);
      }
      if (withGgmlCuda) fs.writeFileSync(path.join(sourceDir, 'ggml-cuda.dll'), 'whisper cuda backend');
      fs.writeFileSync(path.join(sourceDir, 'whisper-cli.exe'), 'cpu capable cli');
      const destinationDirs = presentDestinations.map((destination) =>
        path.join(resourcesDir, 'app.asar.unpacked', 'node_modules', '@node-llama-cpp', ...destinations[destination])
      );
      for (const directory of destinationDirs) {
        fs.mkdirSync(directory, { recursive: true });
        for (const dll of dlls.slice(1)) {
          fs.writeFileSync(path.join(directory, dll), differentCopy ? 'different' : `fixture:${dll}`);
        }
        fs.writeFileSync(path.join(directory, 'ggml-cuda.dll'), 'keep backend');
      }
      const snapshot = () => JSON.stringify(listTree(appOutDir));
      const before = snapshot();
      // Non-Windows packaging must leave files alone.
      await runAfterPack({ electronPlatformName: 'linux', appOutDir, outDir });
      assert.strictEqual(snapshot(), before);
      const context = { electronPlatformName: 'win32', appOutDir, outDir };
      if (!destinationDirs.length) {
        await runAfterPack(context);
        assert.strictEqual(snapshot(), before, 'no CUDA packages: nothing to move');
        continue;
      }
      if (missingSource || differentCopy || presentDestinations.length < 2 || !withGgmlCuda) {
        await assert.rejects(
          runAfterPack(context),
          /Missing shared CUDA runtime|cannot deduplicate|pack content is missing/
        );
        assert.ok(!fs.existsSync(path.join(outDir, 'cuda-pack')), 'failure must not move anything out');
        for (const directory of destinationDirs) {
          assert.ok(fs.existsSync(path.join(directory, 'cublas64_12.dll')) || differentCopy === false);
        }
        continue;
      }
      await runAfterPack(context);
      await runAfterPack(context); // idempotent: nothing is left to move
      const packDir = path.join(outDir, 'cuda-pack');
      const packed = (...parts) => path.join(packDir, ...parts);
      for (const destination of presentDestinations) {
        const directory = path.join(
          packDir,
          'app.asar.unpacked',
          'node_modules',
          '@node-llama-cpp',
          ...destinations[destination]
        );
        assert.strictEqual(fs.readFileSync(path.join(directory, 'cudart64_12.dll'), 'utf8'), 'fixture:cudart64_12.dll');
        assert.strictEqual(fs.readFileSync(path.join(directory, 'ggml-cuda.dll'), 'utf8'), 'keep backend');
        for (const dll of dlls.slice(1)) assert.ok(!fs.existsSync(path.join(directory, dll)));
      }
      for (const dll of dlls) assert.strictEqual(fs.readFileSync(packed('whisper-cpp', dll), 'utf8'), `fixture:${dll}`);
      assert.strictEqual(fs.readFileSync(packed('whisper-cpp', 'ggml-cuda.dll'), 'utf8'), 'whisper cuda backend');
      // The app folder keeps the CPU-capable CLI and none of the pack.
      assert.ok(fs.existsSync(path.join(sourceDir, 'whisper-cli.exe')));
      for (const file of PACK_WHISPER_FILES) assert.ok(!fs.existsSync(path.join(resourcesDir, ...file.split('/'))));
      for (const directory of PACK_LLAMA_PACKAGES)
        assert.ok(!fs.existsSync(path.join(resourcesDir, ...directory.split('/'))));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(
    '[AfterPackCUDA] shared cuBLAS, pack moved out of the app folder, idempotency and fail-closed validation (ok)'
  );
}

function listTree(directory) {
  const entries = [];
  const visit = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) visit(full);
      else entries.push([path.relative(directory, full), fs.readFileSync(full, 'utf8')]);
    }
  };
  visit(directory);
  return entries;
}

// node-llama-cpp lists its compute layers once per process: a first use before the CUDA pack was active must ask for CUDA
// explicitly once the pack is active, and nothing changes when the pack was active from the start.
async function runLocalLlamaAutoAfterPack() {
  const source = fs.readFileSync(path.join(__dirname, '../src/main/services/local-translator.js'), 'utf8');
  const start = source.indexOf('let _llamaFirstUsePackActive = null;');
  const end = source.indexOf('function prepareBundledCudaRuntime()', start);
  assert.ok(start >= 0 && end > start);
  const make = (packStates, cudaFails = false) => {
    const calls = [];
    const states = [...packStates];
    // pi-lens-ignore: no-global-eval-js, ast-grep:no-global-eval-js
    const getLlamaAuto = new Function('cudaPack', 'console', `${source.slice(start, end)}\nreturn getLlamaAuto;`)(
      { isActive: () => states.shift() },
      { warn() {} }
    );
    const getLlama = async (options) => {
      calls.push(typeof options.gpu === 'object' ? `${options.gpu.type}-without-${options.gpu.exclude}` : options.gpu);
      if (cudaFails && options.gpu === 'cuda') throw new Error('no cuda');
      return { gpu: options.gpu };
    };
    return { call: () => getLlamaAuto(getLlama), calls };
  };
  const active = make([true, true]);
  await active.call();
  await active.call();
  assert.deepStrictEqual(active.calls, ['auto', 'auto'], 'pack active from the start: unchanged auto selection');
  const late = make([false, false, true, true]);
  await late.call();
  await late.call();
  await late.call();
  await late.call();
  assert.deepStrictEqual(
    late.calls,
    ['auto-without-cuda', 'auto-without-cuda', 'cuda', 'cuda'],
    'CUDA is excluded until the pack is active, then requested'
  );
  const broken = make([false, true], true);
  await broken.call();
  assert.strictEqual((await broken.call()).gpu, 'auto');
  assert.deepStrictEqual(
    broken.calls,
    ['auto-without-cuda', 'cuda', 'auto'],
    'a failing CUDA request falls back to auto'
  );
  // A model loaded before the pack was active is reloaded for the next job (reuse needs the same pack state).
  assert.match(source, /_loadedWithPack === cudaPack\.isActive\(\)/);
  assert.match(source, /_loadedWithPack = packActiveAtLoad/);
  assert.match(source, /!cudaPack\.isActive\(\)\) return;/, 'bundled CUDA runtime is only prepared for an active pack');
  assert.match(source, /getLlamaAuto\(getLlama\)/);
  console.log('[LocalLlamaAuto] CUDA requested after a late CUDA pack, plain auto otherwise (ok)');
}

function runCudaPackReleaseCheck() {
  const { checkOwnerRelease } = require('./check-cuda-pack-release');
  const { PACK_RELEASES, packAssetName } = require('../src/main/services/cuda-pack-layout');
  const packVersion = Object.keys(PACK_RELEASES)[0];
  const ownerTag = PACK_RELEASES[packVersion];
  const zipName = packAssetName(packVersion);
  const sha = 'a'.repeat(64);
  const good = {
    packVersion,
    ownerTag,
    assets: [
      { name: zipName, size: 968956491, digest: `sha256:${sha}` },
      { name: `${zipName}.sha256`, size: 128 },
    ],
    shaText: `${sha}  ${zipName}\n`,
  };
  assert.deepStrictEqual(checkOwnerRelease(good), []);
  const failing = (change) => checkOwnerRelease({ ...good, ...change });
  assert.ok(
    failing({ assets: good.assets.slice(1) }).some((p) => /no asset .*\.zip$/.test(p)),
    'missing zip'
  );
  assert.ok(
    failing({ assets: good.assets.slice(0, 1) }).some((p) => /\.sha256$/.test(p)),
    'missing checksum'
  );
  assert.ok(failing({ shaText: '' }).length, 'empty checksum file');
  assert.ok(
    failing({ shaText: `${'b'.repeat(64)}  ${zipName}` }).some((p) => /differs/.test(p)),
    'digest mismatch'
  );
  assert.ok(
    failing({ shaText: `${sha}  other.zip` }).some((p) => /names other/.test(p)),
    'wrong name'
  );
  assert.ok(
    failing({ ownerTag: 'v9.9.9' }).some((p) => /owned by/.test(p)),
    'wrong owner'
  );
  assert.ok(failing({ assets: [{ ...good.assets[0], size: 0 }, good.assets[1]] }).length, 'empty zip');
  console.log('[CudaPackRelease] a non-owner release publishes only when the owner release carries the pack (ok)');
}

async function runCudaPackManifest() {
  const { derivePackVersion, layoutProblems, readManifest } = require('./build-cuda-pack');
  const { PACK_RELEASES } = require('../src/main/services/cuda-pack-layout');
  const manifest = readManifest();
  assert.strictEqual(
    manifest.packVersion,
    derivePackVersion(),
    'the pack manifest must be regenerated (build-cuda-pack.js --write-manifest) when a pinned component changes'
  );
  assert.match(manifest.packVersion, /^cuda-wc\d+\.\d+\.\d+-nlc\d+\.\d+\.\d+-cu12$/);
  assert.ok(PACK_RELEASES[manifest.packVersion], 'a release must own this pack version');
  assert.deepStrictEqual(layoutProblems(manifest), []);
  for (const entry of manifest.files) {
    assert.match(entry.sha256, /^[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(entry.size) && entry.size > 0, entry.path);
    assert.ok(!entry.path.includes('..') && !path.isAbsolute(entry.path), entry.path);
  }
  const names = manifest.files.map((entry) => entry.path);
  assert.deepStrictEqual(names, [...names].sort(), 'manifest is sorted');
  assert.strictEqual(new Set(names).size, names.length);
  // Release workflow: the app zip must not carry the pack; the pack is built, verified and published.
  const release = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8');
  assert.match(release, /build-cuda-pack\.js dist2\/cuda-pack/);
  assert.match(release, /belongs to the CUDA pack but is in the app zip/);
  assert.match(release, /check-cuda-pack-release\.js \$owner/, 'non-owner tags must find the owner pack');
  assert.match(release, /build-cuda-pack\.js dist2\/cuda-pack\r?\n/, 'the tree is verified on every tag');
  assert.match(release, /Cueaxis-cuda-pack-\*\.zip/);
  assert.match(release, /limit 2 GiB|2147483648/);
  // A built pack folder (Windows build) must match the manifest exactly.
  const packDir = process.env.WST_CUDA_PACK_DIR;
  if (packDir) {
    const { verifyTree } = require('../src/main/services/cuda-pack');
    assert.deepStrictEqual(await verifyTree(packDir, manifest), [], 'built CUDA pack differs from the manifest');
  }
  console.log(
    `[CudaPackManifest] ${manifest.packVersion}: ${names.length} files${packDir ? ', built pack verified' : ''} (ok)`
  );
}

function readSources(paths) {
  return paths.map((file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')).join('\n');
}

function readMainSource() {
  return readSources([
    'src/main/index.js',
    'src/main/window.js',
    'src/main/services/transcription.js',
    'src/main/ipc/transcription.js',
    'src/main/ipc/translation.js',
    'src/main/ipc/models.js',
    'src/main/ipc/files.js',
    'src/main/ipc/history.js',
    'src/main/ipc/settings.js',
  ]);
}

function readRendererSource() {
  return readSources([
    'src/renderer/state.js',
    'src/renderer/features/logs.js',
    'src/renderer/features/progress.js',
    'src/renderer/features/queue.js',
    'src/renderer/features/processing.js',
    'src/renderer/features/settings.js',
    'src/renderer/features/providers.js',
    'src/renderer/features/models.js',
    'src/renderer/features/history.js',
    'src/renderer/features/live-doc.js',
    'src/renderer/features/sheets.js',
    'src/renderer/features/shell.js',
    'src/renderer/features/tour.js',
    'src/renderer/index.js',
  ]);
}

function runRefactoredLayout() {
  const root = path.join(__dirname, '..');
  const required = [
    'src/main/index.js',
    'src/main/window.js',
    ...['transcription', 'translation', 'models', 'files', 'history', 'settings'].map(
      (name) => `src/main/ipc/${name}.js`
    ),
    ...[
      'transcription',
      'srt-cleanup',
      'local-translator',
      'translator',
      'mymemory-translator',
      'verified-downloader',
      'disk-space',
      'file-safety',
      'error-logger',
    ].map((name) => `src/main/services/${name}.js`),
    'src/preload/index.js',
    'src/renderer/index.html',
    'src/renderer/index.js',
    'src/renderer/state.js',
    'src/renderer/styles.css',
    ...['queue', 'processing', 'settings', 'providers', 'models', 'history', 'progress', 'logs'].map(
      (name) => `src/renderer/features/${name}.js`
    ),
    'src/shared/ipc-channels.js',
  ];
  required.forEach((file) => assert.ok(fs.existsSync(path.join(root, file)), `missing refactored file: ${file}`));
  ['main.js', 'renderer.js', 'preload.js', 'index.html'].forEach((file) =>
    assert.ok(!fs.existsSync(path.join(root, file)), `legacy entry point must be removed: ${file}`)
  );
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  } catch (error) {
    assert.fail(`package.json must be valid JSON: ${error.message}`);
  }
  assert.strictEqual(pkg.main, 'src/main/index.js');
  assert.ok(pkg.build.files.includes('src/**'), 'electron-builder must package the src tree');
  const mainEntry = fs.readFileSync(path.join(root, 'src/main/index.js'), 'utf8');
  const portableSetup = mainEntry.indexOf("app.setPath('userData', portableDirectory)");
  const serviceLoad = mainEntry.indexOf("require('./services/transcription')");
  assert.ok(
    portableSetup >= 0 && serviceLoad > portableSetup,
    'portable userData must be selected before services load'
  );
  assert.doesNotMatch(mainEntry, /electron-updater/, 'unused electron-updater path must not return');
  const preload = fs.readFileSync(path.join(root, 'src/preload/index.js'), 'utf8');
  const channels = require('../src/shared/ipc-channels');
  const channelValues = Object.values(channels);
  assert.strictEqual(new Set(channelValues).size, channelValues.length, 'IPC channel names must be unique');
  const bridgeChannels = [...preload.matchAll(/ipcRenderer\.(invoke|on)\('([^']+)'/g)];
  assert.deepStrictEqual(
    bridgeChannels.map((match) => match[2]).sort(),
    [...channelValues].sort(),
    'preload requests and events must match the shared channel registry exactly'
  );
  const ipcDirectory = path.join(root, 'src/main/ipc');
  const handlers = fs
    .readdirSync(ipcDirectory)
    .filter((file) => file.endsWith('.js'))
    .flatMap((file) => {
      const source = fs.readFileSync(path.join(ipcDirectory, file), 'utf8');
      assert.doesNotMatch(source, /ipcMain\.handle\(\s*['"]/, 'main handlers must use the shared channel registry');
      return [...source.matchAll(/ipcMain\.handle\(C\.(\w+)/g)].map((match) => {
        assert.ok(channels[match[1]], `unknown IPC channel: ${match[1]}`);
        return channels[match[1]];
      });
    });
  assert.deepStrictEqual(
    handlers.sort(),
    bridgeChannels
      .filter((match) => match[1] === 'invoke')
      .map((match) => match[2])
      .sort(),
    'each preload request must have exactly one main handler'
  );
  const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
  const scripts = [
    'theme-init.js',
    '../../locales/i18n.js',
    'lang-detect.js',
    'recommend.js',
    'state.js',
    'features/logs.js',
    'features/progress.js',
    'features/queue.js',
    'features/history.js',
    'features/models.js',
    'features/settings.js',
    'features/providers.js',
    'features/processing.js',
    'features/live-doc.js',
    'features/sheets.js',
    'features/shell.js',
    'features/tour.js',
    'index.js',
  ];
  assert.deepStrictEqual(
    [...html.matchAll(/<script src="([^"?]+)(?:\?[^\"]*)?"/g)].map((match) => match[1]),
    scripts,
    'classic renderer scripts must load once in dependency order'
  );
  new vm.Script(
    scripts.map((script) => fs.readFileSync(path.join(root, 'src/renderer', script), 'utf8')).join('\n;\n')
  );
  console.log('[RefactoredLayout] entries, IPC contracts, renderer order and package paths are wired (ok)');
}

// Cohere/CrispASR word timestamps become subtitle cues: a full stop timed as its own word ends the cue before the
// next sentence, a pause starts a new cue, Japanese words join without spaces and English keeps its spaces.
function runCohereWordCues() {
  const { wordsToCues, cuesToSrt } = require('../src/main/services/word-cues');
  const w = (text, from, to) => ({ text, offsets: { from, to } });
  const cues = wordsToCues([
    {
      text: 'Hi, welcome back. 皆さんこんにちは。',
      words: [
        w('Hi', 0, 300),
        w('welcome', 300, 700),
        w('back', 700, 1000),
        w('.', 1000, 1100),
        w('皆', 1300, 1400),
        w('さん', 1400, 1500),
        w('こんにちは', 1500, 2000),
      ],
    },
    { text: 'Long pause.', words: [w('Long', 5000, 5400), w('pause', 5400, 5800)] },
  ]);
  assert.deepStrictEqual(
    cues.map((c) => c.text),
    ['Hi, welcome back.', '皆さんこんにちは。', 'Long pause.']
  );
  assert.strictEqual(cues[0].end, 1200, 'a cue stays 0.2 s past its last word when the next one starts later');
  assert.match(cuesToSrt(cues), /^1\n00:00:00,000 --> 00:00:01,200\nHi, welcome back\.\n/);
  console.log('[CohereWordCues] word timestamps become subtitle cues (ok)');
}

function runE2eUserDataIsolation() {
  const mainEntry = fs.readFileSync(path.join(__dirname, '../src/main/index.js'), 'utf8');
  assert.doesNotMatch(mainEntry, /clearStorageData/, 'running from source must not clear the real Local Storage');
  const launchers = fs
    .readdirSync(__dirname)
    .filter((file) => /^e2e-.*\.js$/.test(file) && file !== 'e2e-user-data.js');
  assert.ok(launchers.includes('e2e-smoke.js'), 'e2e-smoke.js must be checked');
  for (const file of launchers) {
    const source = fs.readFileSync(path.join(__dirname, file), 'utf8');
    const launches = source.match(/electron\.launch\(\{[\s\S]*?\n {2}\}\);/g) || [];
    assert.ok(launches.length > 0, `${file} must launch Electron through electron.launch`);
    assert.match(source, /const userData = createE2eUserData\('/, `${file} must create a temporary userData`);
    for (const launch of launches) {
      assert.match(launch, /WHISPER_PORTABLE_DATA: userData/, `${file} must start Electron in its temporary userData`);
    }
  }

  const { createE2eUserData, removeE2eUserData } = require('./e2e-user-data');
  const source = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-models-source-'));
  const savedModelsFrom = process.env.WST_E2E_MODELS_FROM;
  try {
    fs.mkdirSync(path.join(source, '_models', 'nested'), { recursive: true });
    fs.writeFileSync(path.join(source, '_models', 'nested', 'ggml-tiny.bin'), 'model');
    fs.writeFileSync(path.join(source, 'Local Storage'), 'settings');
    process.env.WST_E2E_MODELS_FROM = source;
    const userData = createE2eUserData('guard', { withModels: true });
    assert.strictEqual(path.dirname(userData), os.tmpdir());
    const linked = path.join(userData, '_models', 'nested', 'ggml-tiny.bin');
    assert.strictEqual(fs.readFileSync(linked, 'utf8'), 'model');
    assert.ok(!fs.existsSync(path.join(userData, 'Local Storage')), 'only model folders may be linked');
    removeE2eUserData(userData);
    assert.ok(!fs.existsSync(userData), 'temporary userData must be removed');
    assert.strictEqual(fs.readFileSync(path.join(source, '_models', 'nested', 'ggml-tiny.bin'), 'utf8'), 'model');
    assert.throws(() => removeE2eUserData(source), /Refusing to delete/);
  } finally {
    if (savedModelsFrom === undefined) delete process.env.WST_E2E_MODELS_FROM;
    else process.env.WST_E2E_MODELS_FROM = savedModelsFrom;
    fs.rmSync(source, { recursive: true, force: true });
  }
  console.log('[E2eUserDataIsolation] e2e scripts boot Electron in a temporary userData (ok)');
}

async function runPostinstallRedirectDrain() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-postinstall-redirect-'));
  const dest = path.join(dir, 'download.bin');
  const originalGet = https.get;
  let redirectResumed = false;
  let errorResumed = false;
  try {
    https.get = (url, _options, callback) => {
      const request = new EventEmitter();
      process.nextTick(() => {
        const response = new PassThrough();
        if (url === 'https://initial.test/file') {
          response.statusCode = 302;
          response.headers = { location: 'https://final.test/file' };
          const originalResume = response.resume.bind(response);
          response.resume = () => {
            redirectResumed = true;
            return originalResume();
          };
          callback(response);
          response.end();
          request.emit('error', new Error('retired redirect request failed'));
        } else if (url === 'https://error.test/file') {
          response.statusCode = 503;
          response.headers = {};
          const originalResume = response.resume.bind(response);
          response.resume = () => {
            errorResumed = true;
            return originalResume();
          };
          callback(response);
          response.end('unavailable');
        } else {
          response.statusCode = 200;
          response.headers = { 'content-length': url === 'https://incomplete.test/file' ? '4' : '3' };
          callback(response);
          response.end('abc');
        }
      });
      return request;
    };
    await downloadFile('https://initial.test/file', dest);
    assert.strictEqual(redirectResumed, true, 'postinstall must drain redirect responses');
    assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'abc');

    fs.writeFileSync(dest, 'existing-user-file');
    await assert.rejects(downloadFile('https://error.test/file', dest), /HTTP 503/);
    assert.strictEqual(errorResumed, true, 'postinstall must drain failed responses');
    assert.strictEqual(
      fs.readFileSync(dest, 'utf8'),
      'existing-user-file',
      'HTTP failure must not delete existing file'
    );

    await assert.rejects(downloadFile('https://incomplete.test/file', dest), /Download incomplete/);
    assert.strictEqual(fs.existsSync(dest), false, 'partial download must be removed after its stream closes');

    const marker = path.join(dir, 'install-failed.txt');
    updateInstallFailureMarker(marker, 'llama', 'llama failed');
    updateInstallFailureMarker(marker, 'whisper', 'whisper failed');
    updateInstallFailureMarker(marker, 'whisper');
    assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(marker, 'utf8'))), ['llama']);
    updateInstallFailureMarker(marker, 'llama');
    assert.strictEqual(fs.existsSync(marker), false, 'marker is removed only after every subsystem recovers');
    console.log('[PostinstallSafety] redirects retire old requests and failure scopes remain independent (ok)');
  } finally {
    https.get = originalGet;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function runPostinstallDigestGuards() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-digest-guard-'));
  const file = path.join(dir, 'asset.zip');
  const content = 'pinned-bytes';
  const validPin = { size: content.length, sha256: crypto.createHash('sha256').update(content).digest('hex') };
  try {
    for (const [name, pin] of Object.entries(WHISPER_ASSET_MANIFEST)) {
      assert.match(name, /\.zip$/, 'pinned manifest keys must be archive asset names');
      assert.match(pin.sha256, /^[0-9a-f]{64}$/, 'pinned sha256 must be lowercase hex');
      assert.ok(pin.size > 0, 'pinned size must be positive');
    }

    fs.writeFileSync(file, content);
    await verifyPinnedDownload('asset.zip', file, validPin);
    assert.strictEqual(fs.existsSync(file), true, 'bytes matching the pin must survive verification');

    fs.writeFileSync(file, content);
    await assert.rejects(
      verifyPinnedDownload('asset.zip', file, { size: content.length, sha256: 'f'.repeat(64) }),
      /SHA-256 mismatch/
    );
    assert.strictEqual(fs.existsSync(file), false, 'hash-rejected download must delete the partial file');

    fs.writeFileSync(file, content);
    await assert.rejects(
      verifyPinnedDownload('asset.zip', file, { ...validPin, size: content.length + 1 }),
      /size mismatch/
    );
    assert.strictEqual(fs.existsSync(file), false, 'size-rejected download must delete the partial file');

    fs.writeFileSync(file, content);
    await assert.rejects(
      verifyWhisperAsset({ name: 'not-in-manifest.zip', digest: '' }, file),
      /no locally pinned whisper.cpp manifest/,
      'unpinned Windows assets must fail closed'
    );
    assert.strictEqual(fs.existsSync(file), false, 'unpinned rejection must delete the downloaded archive');

    fs.writeFileSync(file, content);
    await assert.rejects(
      verifyWhisperAsset({ name: 'whisper-bin-x64.zip', digest: `sha256:${'0'.repeat(64)}` }, file),
      /does not match the pinned SHA-256/,
      'API digest disagreeing with the local pin must fail closed'
    );
    assert.strictEqual(fs.existsSync(file), false, 'digest mismatch must delete the downloaded archive');

    // 동봉 ffmpeg는 배포 대상 플랫폼마다 고정 해시가 있어야 하고, 다른 바이트는 지워져야 한다.
    for (const key of ['win32-x64', 'linux-x64', 'darwin-x64', 'darwin-arm64']) {
      assert.match(FFMPEG_STATIC_MANIFEST[key]?.sha256 || '', /^[0-9a-f]{64}$/, `ffmpeg pin missing for ${key}`);
    }
    const planted = path.join(dir, 'ffmpeg.exe');
    fs.writeFileSync(planted, content);
    await assert.rejects(verifyFfmpegStatic('win32', 'x64', dir), /size mismatch/);
    assert.strictEqual(fs.existsSync(planted), false, 'unpinned ffmpeg bytes must be deleted');
    await assert.rejects(verifyFfmpegStatic('win32', 'x64', dir), /missing/, 'missing ffmpeg must fail');
    await assert.rejects(verifyFfmpegStatic('freebsd', 'x64', dir), /no pinned/, 'unpinned platform must fail');
    const installedFfmpeg = path.join(__dirname, '..', 'node_modules', 'ffmpeg-static');
    if (fs.existsSync(path.join(installedFfmpeg, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'))) {
      await verifyFfmpegStatic(process.platform, process.arch);
    }
    console.log('[PostinstallDigest] pinned size/sha256 gates reject and delete bad downloads (ok)');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runVulkanBundleManifest() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'postinstall.js'), 'utf8');
  assert.match(source, /WHISPER_VULKAN_ARCHIVE/);
  assert.match(source, /VULKAN_ARCHIVE_SHA256/);
  assert.match(source, /hasVulkanRuntimeLibraries/);
  console.log('[VulkanBundle] pinned archive hash and local override seam are wired (ok)');
}

async function runVerifiedDownloader() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-verified-downloader-'));
  const noopDiskCheck = () => {};
  const makeResponse = (status, body, headers = {}) => {
    const data = new PassThrough();
    process.nextTick(() => data.end(body));
    return { status, headers, data };
  };
  const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
  const runDownload = (options) =>
    downloadVerifiedFile({
      assertDownloadDiskSpace: noopDiskCheck,
      activeDownloads: options.activeDownloads,
      axios: options.axios,
      ...options,
    });

  try {
    const exact = Buffer.from('exact-without-content-length');
    const exactPath = path.join(dir, 'exact.bin');
    await runDownload({
      activeDownloads: new Set(),
      axios: async () => makeResponse(200, exact),
      url: 'https://example.test/exact',
      partialPath: exactPath,
      label: 'exact',
      expectedSize: exact.length,
      sha256: sha256(exact),
    });
    assert.deepStrictEqual(fs.readFileSync(exactPath), exact, 'missing Content-Length must still verify exact bytes');

    const resumed = Buffer.from('resume-ok');
    const resumedPath = path.join(dir, 'resumed.bin');
    fs.writeFileSync(resumedPath, resumed.subarray(0, 3));
    await runDownload({
      activeDownloads: new Set(),
      axios: async (config) => {
        assert.strictEqual(config.headers.Range, 'bytes=3-', 'resume must send the current offset');
        return makeResponse(206, resumed.subarray(3), {
          'content-range': `bytes 3-${resumed.length - 1}/${resumed.length}`,
        });
      },
      url: 'https://example.test/resume',
      partialPath: resumedPath,
      label: 'resume',
      expectedSize: resumed.length,
      sha256: sha256(resumed),
    });
    assert.deepStrictEqual(fs.readFileSync(resumedPath), resumed, '206 response must append to the partial');

    const restart = Buffer.from('restart-once');
    const restartPath = path.join(dir, 'restart.bin');
    fs.writeFileSync(restartPath, restart.subarray(0, 4));
    let restartRequests = 0;
    await runDownload({
      activeDownloads: new Set(),
      axios: async (config) => {
        restartRequests++;
        if (restartRequests === 1) assert.strictEqual(config.headers.Range, 'bytes=4-');
        else assert.strictEqual(config.headers, undefined, 'full restart must drop Range');
        return makeResponse(200, restart);
      },
      url: 'https://example.test/range-ignored',
      partialPath: restartPath,
      label: 'range-ignored',
      expectedSize: restart.length,
      sha256: sha256(restart),
    });
    assert.strictEqual(restartRequests, 2, 'Range-ignoring endpoint gets one full restart, not an infinite loop');

    const hashPath = path.join(dir, 'hash-fail.bin');
    await assert.rejects(
      runDownload({
        activeDownloads: new Set(),
        axios: async () => makeResponse(200, exact),
        url: 'https://example.test/hash-fail',
        partialPath: hashPath,
        label: 'hash-fail',
        expectedSize: exact.length,
        sha256: '0'.repeat(64),
      }),
      /SHA-256 verification failed/
    );
    assert.strictEqual(fs.existsSync(hashPath), false, 'hash failure must not install the failed file');

    const mirror = Buffer.from('mirror-success');
    const mirrorPath = path.join(dir, 'mirror.bin');
    const mirrorUrls = [];
    await runDownload({
      activeDownloads: new Set(),
      axios: async (config) => {
        mirrorUrls.push(config.url);
        return config.url.includes('hf-mirror.com')
          ? makeResponse(200, mirror)
          : makeResponse(503, Buffer.from('busy'));
      },
      url: 'https://huggingface.co/example/model.bin',
      partialPath: mirrorPath,
      label: 'mirror',
      expectedSize: mirror.length,
      sha256: sha256(mirror),
    });
    // 공식 endpoint에 먼저 재시도 기회를 주고, 그래도 안 되면 미러로 넘어간다.
    assert.ok(mirrorUrls.length >= 2, 'mirror fallback must be attempted');
    assert.ok(
      mirrorUrls.slice(0, -1).every((u) => u.startsWith('https://huggingface.co/')),
      'the official endpoint must be retried before falling back'
    );
    assert.strictEqual(
      mirrorUrls[mirrorUrls.length - 1],
      'https://hf-mirror.com/example/model.bin',
      'the mirror is only used after the official endpoint keeps failing'
    );

    // 이미 다 받아둔 partial이 남은 경우: 재요청 없이 그대로 성공해야 한다.
    // 전에는 Range가 파일 끝을 가리켜 416으로 영영 막혔다.
    const donePath = path.join(dir, 'already-complete.bin');
    fs.writeFileSync(donePath, exact);
    let doneRequests = 0;
    await runDownload({
      activeDownloads: new Set(),
      axios: async () => {
        doneRequests++;
        return makeResponse(200, exact);
      },
      url: 'https://example.test/already-complete',
      partialPath: donePath,
      label: 'already-complete',
      expectedSize: exact.length,
      sha256: sha256(exact),
    });
    assert.strictEqual(doneRequests, 0, 'a verified complete partial must not be re-downloaded');

    // 크기만 같고 내용이 다른 partial은 버리고 다시 받아야 한다.
    const staleDone = path.join(dir, 'stale-complete.bin');
    fs.writeFileSync(staleDone, Buffer.alloc(exact.length, 0x41));
    await runDownload({
      activeDownloads: new Set(),
      axios: async () => makeResponse(200, exact),
      url: 'https://example.test/stale-complete',
      partialPath: staleDone,
      label: 'stale-complete',
      expectedSize: exact.length,
      sha256: sha256(exact),
    });
    assert.deepStrictEqual(fs.readFileSync(staleDone), exact, 'a complete but wrong partial must be refetched');

    // 416은 partial을 버리고 처음부터 받으라는 신호다(전에는 즉시 실패).
    const poisoned = path.join(dir, 'poisoned.bin');
    fs.writeFileSync(poisoned, Buffer.from('xx'));
    let poisonCalls = 0;
    await runDownload({
      activeDownloads: new Set(),
      axios: async () => (++poisonCalls === 1 ? makeResponse(416, Buffer.alloc(0)) : makeResponse(200, exact)),
      url: 'https://example.test/poisoned',
      partialPath: poisoned,
      label: 'poisoned',
      expectedSize: exact.length,
      sha256: sha256(exact),
    });
    assert.deepStrictEqual(fs.readFileSync(poisoned), exact, '416 must reset the partial and restart');

    // 완성된 partial 재사용 중에 취소하면 성공으로 묵지 말아야 한다.
    const cancelDuringHash = path.join(dir, 'cancel-during-hash.bin');
    fs.writeFileSync(cancelDuringHash, exact);
    let hashCancelled = false;
    await assert.rejects(
      runDownload({
        activeDownloads: new Set(),
        axios: async () => makeResponse(200, exact),
        isCancelled: () => {
          // 첫 호출(진입 가드)은 false, 해시 직후 호출부터 true.
          const was = hashCancelled;
          hashCancelled = true;
          return was;
        },
        url: 'https://example.test/cancel-during-hash',
        partialPath: cancelDuringHash,
        label: 'cancel-during-hash',
        expectedSize: exact.length,
        sha256: sha256(exact),
      }),
      /cancelled/
    );

    // 미지 길이 Content-Range(bytes a-b/*)는 정상 응답이다. 하드 실패시키면 안 된다.
    const starRange = path.join(dir, 'star-range.bin');
    fs.writeFileSync(starRange, resumed.subarray(0, 3));
    await runDownload({
      activeDownloads: new Set(),
      axios: async () => makeResponse(206, resumed.subarray(3), { 'content-range': 'bytes 3-8/*' }),
      url: 'https://example.test/star-range',
      partialPath: starRange,
      label: 'star-range',
      expectedSize: resumed.length,
      sha256: sha256(resumed),
    });
    assert.deepStrictEqual(fs.readFileSync(starRange), resumed, 'unknown-length Content-Range must still resume');

    // 전체 길이가 다른 206은 끝까지 받기 전에 멈춰야 한다.
    const revPath = path.join(dir, 'revision.bin');
    fs.writeFileSync(revPath, exact.subarray(0, 4));
    await assert.rejects(
      runDownload({
        activeDownloads: new Set(),
        axios: async () =>
          makeResponse(206, exact.subarray(4), { 'content-range': `bytes 4-${exact.length - 1}/999999` }),
        url: 'https://example.test/revision',
        partialPath: revPath,
        label: 'revision',
        expectedSize: exact.length,
        sha256: sha256(exact),
      }),
      /different total size/
    );

    // expectedSize가 없으면 조용히 진행하지 말고 거부해야 한다.
    await assert.rejects(
      runDownload({
        activeDownloads: new Set(),
        axios: async () => makeResponse(200, exact),
        url: 'https://example.test/no-size',
        partialPath: path.join(dir, 'no-size.bin'),
        label: 'no-size',
      }),
      /expectedSize is required/
    );

    // 중국난 사내망에서 흔한 DNS 차단은 재시도 대상이 아니다. 그래도 미러는 가야 한다.
    const blockedPath = path.join(dir, 'blocked.bin');
    const blockedUrls = [];
    await runDownload({
      activeDownloads: new Set(),
      axios: async (config) => {
        blockedUrls.push(config.url);
        if (config.url.includes('hf-mirror.com')) return makeResponse(200, exact);
        const err = new Error('getaddrinfo ENOTFOUND huggingface.co');
        err.code = 'ENOTFOUND';
        throw err;
      },
      url: 'https://huggingface.co/example/blocked.bin',
      partialPath: blockedPath,
      label: 'blocked',
      expectedSize: exact.length,
      sha256: sha256(exact),
    });
    assert.deepStrictEqual(
      blockedUrls,
      ['https://huggingface.co/example/blocked.bin', 'https://hf-mirror.com/example/blocked.bin'],
      'a blocked endpoint must switch to the mirror instead of failing outright'
    );

    // 지역 차단 프록시가 403을 돌려줘도 마찬가지다.
    const forbiddenPath = path.join(dir, 'forbidden.bin');
    const forbiddenUrls = [];
    await runDownload({
      activeDownloads: new Set(),
      axios: async (config) => {
        forbiddenUrls.push(config.url);
        return config.url.includes('hf-mirror.com')
          ? makeResponse(200, exact)
          : makeResponse(403, Buffer.from('blocked'));
      },
      url: 'https://huggingface.co/example/forbidden.bin',
      partialPath: forbiddenPath,
      label: 'forbidden',
      expectedSize: exact.length,
      sha256: sha256(exact),
    });
    assert.strictEqual(forbiddenUrls.length, 2, 'HTTP 403 must jump straight to the mirror');

    const cancelPath = path.join(dir, 'cancel.bin');
    const cancelSet = new Set();
    const stalled = new PassThrough();
    const cancelPromise = runDownload({
      activeDownloads: cancelSet,
      axios: async () => {
        process.nextTick(() => stalled.write(Buffer.from('partial')));
        return { status: 200, headers: {}, data: stalled };
      },
      url: 'https://example.test/cancel',
      partialPath: cancelPath,
      label: 'cancel',
      expectedSize: 20,
      sha256: sha256(Buffer.from('never-completes')),
    });
    await new Promise((resolve, reject) => {
      const deadline = Date.now() + 2000;
      const wait = () => {
        const tracker = [...cancelSet][0];
        if (tracker?.writer && fs.existsSync(cancelPath) && fs.statSync(cancelPath).size >= 7) return resolve();
        if (Date.now() > deadline) return reject(new Error('cancel test did not produce a partial file'));
        setTimeout(wait, 5);
      };
      wait();
    });
    for (const tracker of cancelSet) {
      tracker.cancelled = true;
      tracker.controller?.abort();
      tracker.writer?.destroy();
    }
    await assert.rejects(cancelPromise, /cancelled/);
    assert.strictEqual(fs.readFileSync(cancelPath, 'utf8'), 'partial', 'cancel must preserve the partial');
    assert.strictEqual(cancelSet.size, 0, 'cancelled tracker must be removed only after pipeline settles');
    console.log('[VerifiedDownloader] exact, resume, restart, hash, mirror, and cancellation flows pass (ok)');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runSyncPreflightOrdering() {
  const source = readMainSource();
  const downloader = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'main', 'services', 'verified-downloader.js'),
    'utf8'
  );
  const preflight = source.indexOf('assertSyncInstallDiskSpace(');
  const firstDownload = source.indexOf('await ensureFasterWhisperEngine(');
  assert.ok(
    preflight >= 0 && firstDownload >= 0 && preflight < firstDownload,
    'Sync disk preflight must run before download'
  );
  assert.match(
    source,
    /engineInstalled = !!\(existingExePath && fs\.existsSync\(existingExePath\)\)/,
    'Sync preflight must verify that the resolved engine executable actually exists'
  );
  assert.match(downloader, /fs\.statSync\(partialPath\)/, 'Sync downloads must resume from preserved partial files');
  assert.match(downloader, /Range: `bytes=\$\{offset\}-`/, 'Sync downloads must request HTTP Range when resuming');
  assert.match(
    source,
    /enginePartialBytes = engineArchiveReady/,
    'Sync preflight must count a verified final engine archive'
  );
  assert.match(
    source,
    /getReusablePartialSize\(enginePartialPath/,
    'Sync preflight must count existing engine partial bytes'
  );
  assert.match(
    source,
    /modelPartialBytes = getReusablePartialSize\(/,
    'Sync preflight must count existing model bytes'
  );
  assert.match(
    source,
    /ensureFasterWhisperEngine\(\s*\(pct\) => emit\(pct \* 0\.32\),\s*engineArchiveReady,/,
    'Sync install must reuse the archive verified before preflight'
  );
  // The archive takes about a minute to unpack; the card shows a stage name instead of a percent that stands still.
  const stageCall = source.indexOf('onExtracting?.()');
  assert.ok(
    stageCall >= 0 && stageCall < source.indexOf('await extract7z(archivePath, engineDir)'),
    'Sync engine install must announce the extracting stage before unpacking'
  );
  assert.match(source, /\(\) => emit\(32, 'extracting'\)/, 'Sync engine extraction stage must reach the listeners');
  assert.match(source, /Preserving stale sibling WAV/, 'stale sibling WAVs must stay in place');
  assert.doesNotMatch(source, /backupStaleWav/, 'conversion must not create accumulating stale WAV backups');
  console.log('[SyncDiskPreflight] install peak, partial cleanup, and stale WAV preservation are wired (ok)');
}

function runWhisperDeviceRouting() {
  const source = readMainSource();
  const start = source.indexOf('function resolveDevice(');
  const end = source.indexOf('// Enhanced memory/GPU cleanup', start);
  assert.ok(start >= 0 && end > start, 'resolveDevice source must be present');
  const makeResolver = (cuda, vulkan) =>
    // pi-lens-ignore: no-global-eval-js, ast-grep:no-global-eval-js
    new Function('isCudaRuntimeReady', 'isVulkanAvailable', `${source.slice(start, end)}\nreturn resolveDevice;`)(
      () => cuda,
      () => vulkan
    );

  assert.strictEqual(makeResolver(true, true)('auto', '/app'), 'cuda');
  assert.strictEqual(makeResolver(false, true)('auto', '/app'), 'vulkan');
  assert.strictEqual(makeResolver(false, true)('cuda', '/app'), 'vulkan');
  assert.strictEqual(makeResolver(false, false)('auto', '/app'), 'cpu');
  assert.strictEqual(makeResolver(true, true)('cpu', '/app'), 'cpu');
  assert.strictEqual(makeResolver(true, true)('unknown', '/app'), 'cpu');
  assert.strictEqual(makeResolver(true, true)('cuda:1', '/app'), 'cuda');
  assert.match(source, /useVulkanBuild = chosenDevice === 'vulkan'/, 'Vulkan must select its bundled CLI directory');
  assert.match(
    source,
    /function extractSingleFileOnce\(/,
    'GPU fallback must preserve a single-attempt extraction seam'
  );
  assert.match(source, /candidate === 'cpu' \|\| !isWhisperFallbackEligible/, 'CPU and input failures must not retry');
  assert.match(source, /isSyncEngineModel\(model\)/, 'Sync extraction must remain outside the Vulkan fallback wrapper');
  console.log('[WhisperDevice] CUDA → Vulkan → CPU routing and fallback seams are wired (ok)');
}

function runSegmentLoopStopCleansWav() {
  // 긴 무음 확인 중 중지하면 processSegment가 resolve해서 조각 루프 맨 위의 중지 분기로 온다.
  // 이 분기도 루프 뒤 중지 분기처럼 temp WAV(whisper_*.wav)를 지워야 하고, 중지면 CUDA 5초 대기를 건너뛴다.
  const source = fs.readFileSync(path.join(__dirname, '../src/main/services/transcription.js'), 'utf8');
  const loop = source.slice(source.indexOf('for (let i = 0; i < segments.length; i++) {'));
  const stopBranch = loop.slice(
    loop.indexOf('if (isUserStopped) {'),
    loop.indexOf("return reject(new Error('Stopped by user'));")
  );
  assert.match(
    stopBranch,
    /wavPath !== filePath && !wavReused && fs\.existsSync\(wavPath\)[\s\S]*fs\.unlinkSync\(wavPath\)/
  );
  assert.match(loop, /chosenDevice === 'cuda' && i < segments\.length - 1 && !isUserStopped/);
  console.log('[SegmentLoopStop] Stop between segments removes the temp WAV and skips the CUDA wait (ok)');
}

function runWhisperFallbackEligibility() {
  const source = readMainSource();
  const start = source.indexOf('function isWhisperFallbackEligible(');
  const end = source.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start, 'isWhisperFallbackEligible source must be present');
  const makeEligible = (isUserStopped) =>
    // pi-lens-ignore: no-global-eval-js, ast-grep:no-global-eval-js
    new Function('isUserStopped', `${source.slice(start, end)}\n}\nreturn isWhisperFallbackEligible;`)(isUserStopped);

  assert.strictEqual(
    makeEligible(false)({ message: 'spawn failed' }),
    true,
    'ordinary spawn errors must stay eligible for device fallback'
  );
  assert.strictEqual(makeEligible(false)({ inputError: true }), false, 'input errors must not retry other devices');
  assert.strictEqual(
    makeEligible(false)({ timedOut: true }),
    false,
    'timeouts must not re-run the whole video on every device'
  );
  assert.strictEqual(
    makeEligible(true)({ message: 'spawn failed' }),
    false,
    'user stop must win over fallback eligibility'
  );
  for (const message of [
    'stopped by user',
    'operation cancelled',
    'model not found: ggml-tiny.bin',
    'not enough disk space',
  ]) {
    assert.strictEqual(makeEligible(false)({ message }), false, `fallback must stop on: ${message}`);
  }
  console.log('[WhisperFallback] timeout/input/user-stop/disk guards keep device fallback from looping (ok)');
}

function readPackageConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  } catch (error) {
    assert.fail(`package.json must be valid JSON: ${error.message}`);
  }
}

function runPackageNoticesConfig() {
  const root = path.join(__dirname, '..');
  const pkg = readPackageConfig();
  const shipped = JSON.stringify(pkg.build.extraResources || []);
  for (const notice of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    assert.ok(fs.existsSync(path.join(root, notice)), `${notice} must exist at the repo root`);
    assert.ok(shipped.includes(notice), `electron-builder build.extraResources must ship ${notice} into resources/`);
  }
  console.log('[PackageNotices] LICENSE and THIRD_PARTY_NOTICES.md ship into resources/ (ok)');
}

function runWindowsWhisperPackageLayout() {
  const pkg = readPackageConfig();
  const resource = pkg.build.win.extraResources.find((entry) => entry.from === 'whisper-cpp');
  assert.ok(resource, 'Windows package must ship whisper-cpp resources');
  assert.deepStrictEqual(
    resource.filter,
    [
      '**/*',
      '!install-failed.txt',
      '!**/*.so',
      '!**/*.so.*',
      // Upstream demo/test tools the app never runs; the zip must stay under GitHub's 2 GiB asset limit.
      '!{bench,command,main,stream,wchess}.exe',
      '!test-*.exe',
      '!parakeet-*.exe',
      // whisper-vad-speech-segments.exe ships: the missed-speech check runs it with the second VAD model.
      '!whisper-{bench,command,lsp,quantize,server,stream,talk-llama}.exe',
      // NVRTC and NVBLAS are loaded by nothing the app runs (checked against real CUDA runs of every engine).
      '!{nvrtc64_120_0,nvrtc-builtins64_124,nvblas64_12}.dll',
    ],
    'Windows whisper-cpp resources must exclude Linux shared libraries and only the unused upstream tools'
  );
  assert.deepStrictEqual(
    pkg.build.linux.extraResources[0].filter,
    ['whisper-cli', 'cpu/**', '*.so*'],
    'Windows filtering must not change Linux whisper-cpp targets'
  );

  const buildDir = process.env.WST_WINDOWS_BUILD_DIR;
  if (buildDir) {
    const whisperDir = path.join(buildDir, 'resources', 'whisper-cpp');
    const entries = [];
    const visit = (directory) => {
      for (const name of fs.readdirSync(directory)) {
        const fullPath = path.join(directory, name);
        const relativePath = path.relative(whisperDir, fullPath);
        const stat = fs.lstatSync(fullPath);
        entries.push({ relativePath, stat });
        if (stat.isDirectory()) visit(fullPath);
      }
    };
    visit(whisperDir);
    const invalid = entries.filter(
      ({ relativePath, stat }) => stat.isSymbolicLink() || /(?:^|[/\\])[^/\\]+\.so(?:\..+)?$/.test(relativePath)
    );
    assert.deepStrictEqual(
      invalid.map(({ relativePath }) => relativePath),
      [],
      'built Windows whisper-cpp resources must contain no symlinks or Linux .so payloads'
    );
    for (const required of [
      'whisper-cli.exe',
      'whisper-vad-speech-segments.exe',
      path.join('cpu', 'whisper-cli.exe'),
      path.join('vulkan', 'whisper-cli.exe'),
    ]) {
      assert.ok(fs.existsSync(path.join(whisperDir, required)), `built Windows package is missing ${required}`);
    }
    assert.ok(
      entries.some(({ relativePath }) => relativePath.toLowerCase().endsWith('.dll')),
      'Windows DLL resources must remain'
    );
  }
  console.log(
    `[WindowsPackageLayout] Linux .so payloads excluded; Windows targets retained${buildDir ? ' in built tree' : ''} (ok)`
  );
}

const WINDOWS_ELECTRON_LOCALES = ['en-US', 'ja', 'ko', 'pl', 'zh-CN'];

// Package-size cuts: llama.cpp source bundle and unused Chromium locale paks stay out of the Windows package.
function runWindowsPackageSizeLayout() {
  const pkg = readPackageConfig();
  assert.ok(
    pkg.build.files.includes('!node_modules/node-llama-cpp/llama/gitRelease.bundle') &&
      pkg.build.files.includes('!node_modules/@node-llama-cpp/**/*.{lib,exp}'),
    'the llama.cpp source bundle is only used to build from source and must not be packaged'
  );
  assert.deepStrictEqual(
    [...pkg.build.win.electronLanguages].sort(),
    WINDOWS_ELECTRON_LOCALES,
    'Windows package keeps only the Chromium locales of the supported UI languages (+ en-US fallback)'
  );
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'services', 'local-translator.js'), 'utf8');
  const calls = [...source.matchAll(/getLlama\(\{[^}]*\}\)/g)].map((match) => match[0]);
  assert.ok(calls.length >= 3, 'local translator must create its llama runtime through getLlama');
  for (const call of calls) {
    assert.match(call, /build: 'never'/, `getLlama must never build from source (the bundle is not shipped): ${call}`);
  }
  const release = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8');
  assert.match(release, /7za\.exe/, 'release zip must use the bundled 7za');
  assert.match(
    release,
    /-tzip -mm=Deflate -mx=9/,
    'release zip must use maximum Deflate (plain zip the updater can extract)'
  );
  assert.ok(
    !release.includes('Compress-Archive'),
    'release zip must not fall back to the larger Compress-Archive output'
  );
  const buildDir = process.env.WST_WINDOWS_BUILD_DIR;
  if (buildDir) {
    const locales = fs
      .readdirSync(path.join(buildDir, 'locales'))
      .filter((name) => name.endsWith('.pak'))
      .map((name) => name.slice(0, -'.pak'.length))
      .sort();
    assert.deepStrictEqual(locales, WINDOWS_ELECTRON_LOCALES, 'built Windows package locale paks');
    for (const unused of [
      'nvrtc64_120_0.dll',
      'nvrtc-builtins64_124.dll',
      'nvblas64_12.dll',
      'ggml-cuda.dll',
      'cublas64_12.dll',
      'cublasLt64_12.dll',
      'cudart64_12.dll',
    ]) {
      assert.ok(
        !fs.existsSync(path.join(buildDir, 'resources', 'whisper-cpp', unused)),
        `built Windows package must not contain ${unused}`
      );
    }
    for (const directory of PACK_LLAMA_PACKAGES) {
      assert.ok(
        !fs.existsSync(path.join(buildDir, 'resources', ...directory.split('/'))),
        `built Windows package must not contain ${directory} (it is in the CUDA pack)`
      );
    }
    assert.ok(
      !fs.existsSync(
        path.join(
          buildDir,
          'resources',
          'app.asar.unpacked',
          'node_modules',
          'node-llama-cpp',
          'llama',
          'gitRelease.bundle'
        )
      ),
      'built Windows package must not contain the llama.cpp source bundle'
    );
  }
  console.log(`[WindowsPackageSize] source bundle and extra locales excluded${buildDir ? ' in built tree' : ''} (ok)`);
}

function runReleaseVulkanGate() {
  // pi-lens-ignore: unchecked-throwing-call-js
  const source = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8');
  const probe = source.indexOf('$vulkanLog = & "whisper-cpp/vulkan/whisper-cli.exe"');
  const cleanup = source.indexOf('Remove-Item $model -Force', probe);
  assert.ok(probe >= 0 && cleanup > probe, 'Vulkan transcription must run before the tiny model is removed');
  const gate = source.slice(probe, cleanup);
  for (const required of [
    String.raw`whisper_backend_init_gpu:\s+no GPU found`,
    'elseif ($vulkanNoGpu)',
    'if ($vulkanDeviceCount -eq 0)',
    'if ($vulkanTranscribeExit -ne 0)',
    'Test-Path "$vulkanOut.srt"',
    String.raw`whisper_backend_init_gpu:\s+using Vulkan\d+ backend`,
    String.raw`\d+:\d{2}:\d{2},\d{3} --> `,
  ]) {
    assert.ok(gate.includes(required), `Vulkan release gate is missing: ${required}`);
  }
  console.log('[ReleaseVulkanGate] device count, exit, backend, and real SRT gates are wired (ok)');
}

function runRendererSourceLangPayload() {
  const source = readRendererSource();
  const calls = [...source.matchAll(/window\.electronAPI\.translateSubtitle\(\s*translationRequest\(/g)];
  assert.strictEqual(calls.length, 2, 'direct-SRT and post-extraction calls must use the shared payload');
  assert.strictEqual(
    (source.match(/translationRequest\([^)]*speakerDashesAtStart[,)]/g) || []).length,
    2,
    'both translation calls pass the job-start speaker-dash snapshot'
  );
  assert.match(source, /speakerDashes: speakerDashesAtStart,/, 'extraction uses the same snapshot');
  const renderer = vm.createContext({
    document: { getElementById: (id) => ({ value: id === 'localProcessingSelect' ? 'sequential' : 'cpu' }) },
    getSelectedTargetLangs: () => ['ko', 'ja'],
    getOutputOptions: () => ({ directory: '/output', policy: 'rename' }),
    // The setting changed after the job started: the request uses the job's snapshot, not this value.
    localStorage: { getItem: (key) => (key === 'speakerDashes' ? 'false' : null) },
    _processingEpoch: 7,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/renderer/features/processing.js'), 'utf8'), renderer);
  for (const language of ['auto', 'en']) {
    const file = {};
    const payload = renderer.translationRequest(file, '/movie.srt', 'local', language, true);
    assert.strictEqual(payload.sourceLang, language === 'auto' ? null : language);
    assert.strictEqual(payload.sessionId, 7);
    assert.strictEqual(payload.device, 'cpu');
    assert.strictEqual(payload.localProcessingMode, 'sequential');
    assert.deepStrictEqual(payload.targetLangs, ['ko', 'ja']);
    assert.strictEqual(payload.speakerDashes, true, 'the job-start speaker-dash setting reaches translation');
    file.failedLangs = ['ja'];
    file.retryTranslation = true;
    const retry = renderer.translationRequest(file, file.translationInput, 'none', 'fr');
    assert.deepStrictEqual(Array.from(retry.targetLangs), ['ja']);
    assert.strictEqual(retry.method, 'local');
    assert.strictEqual(retry.localProcessingMode, payload.localProcessingMode);
    assert.strictEqual(retry.sourceLang, payload.sourceLang);
    assert.strictEqual(retry.filePath, '/movie.srt');
    assert.strictEqual(retry.outputOptions.policy, 'rename');
    assert.strictEqual(retry.speakerDashes, true);
  }
  assert.match(
    source,
    /openFileLocation\(file\?\.outputPath \|\| file\?\.path\)/,
    'completed queue items must open the generated output when available'
  );
  console.log('[SourceLangPayload] translation source and completed output paths are wired (ok)');
}

function runWavHeaderSafety() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-wav-header-'));
  const wav = path.join(dir, 'header.wav');
  const originalRead = fs.readSync;
  let maxReadLength = 0;
  fs.readSync = (fd, buffer, offset, length, position) => {
    maxReadLength = Math.max(maxReadLength, length);
    return originalRead(fd, buffer, offset, length, position);
  };
  try {
    const riff = Buffer.alloc(44);
    riff.write('RIFF', 0, 'latin1');
    riff.writeUInt32LE(riff.length - 8, 4);
    riff.write('WAVE', 8, 'latin1');
    fs.writeFileSync(wav, riff);
    assert.strictEqual(isCompleteWavFile(wav, riff.length), true);
    riff.writeUInt32LE(1, 4);
    fs.writeFileSync(wav, riff);
    assert.strictEqual(isCompleteWavFile(wav, riff.length), false, 'truncated RIFF size must be rejected');

    const rf64 = Buffer.alloc(48);
    rf64.write('RF64', 0, 'latin1');
    rf64.writeUInt32LE(0xffffffff, 4);
    rf64.write('WAVE', 8, 'latin1');
    rf64.write('ds64', 12, 'latin1');
    rf64.writeUInt32LE(28, 16);
    rf64.writeBigUInt64LE(BigInt(rf64.length - 8), 20);
    fs.writeFileSync(wav, rf64);
    assert.strictEqual(isCompleteWavFile(wav, rf64.length), true);
    rf64.write('JUNK', 12, 'latin1');
    fs.writeFileSync(wav, rf64);
    assert.strictEqual(isCompleteWavFile(wav, rf64.length), false, 'RF64 without first ds64 chunk must be rejected');
    assert.ok(maxReadLength <= 64, `WAV validation read too much: ${maxReadLength}`);
    console.log('[WavHeaderSafety] RIFF/RF64 validated with at most 64 header bytes (ok)');
  } finally {
    fs.readSync = originalRead;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runDiskSpaceGuard() {
  assert.strictEqual(getSyncInstallRequiredBytes(true, true), 0);
  assert.strictEqual(getSyncInstallRequiredBytes(true, false), SYNC_MODEL_BYTES);
  assert.strictEqual(getSyncInstallRequiredBytes(false, true), SYNC_ENGINE_EXTRACTION_PEAK_BYTES);
  assert.strictEqual(
    getSyncInstallRequiredBytes(false, false),
    SYNC_ENGINE_EXTRACTED_BYTES + SYNC_MODEL_BYTES,
    'fresh Sync install must include the extracted engine and model together'
  );

  const mib = 1024 ** 2;
  const modelRemaining = 64 * mib;
  assert.strictEqual(
    getSyncInstallRequiredBytes(true, false, 0, SYNC_MODEL_BYTES - modelRemaining),
    modelRemaining,
    'an installed engine with a nearly complete model partial needs only the remaining model bytes'
  );
  const engineRemaining = 64 * mib;
  assert.strictEqual(
    getSyncInstallRequiredBytes(false, true, SYNC_ENGINE_ARCHIVE_BYTES - engineRemaining),
    SYNC_ENGINE_EXTRACTED_BYTES + engineRemaining,
    'an engine partial must still reserve its remaining download plus extraction space'
  );
  assert.strictEqual(
    getSyncInstallRequiredBytes(false, true, SYNC_ENGINE_ARCHIVE_BYTES),
    SYNC_ENGINE_EXTRACTED_BYTES,
    'a verified final engine archive must require extraction space without duplicate download space'
  );
  const largerModelRemaining = 512 * mib;
  assert.strictEqual(
    getSyncInstallRequiredBytes(
      false,
      false,
      SYNC_ENGINE_ARCHIVE_BYTES - engineRemaining,
      SYNC_MODEL_BYTES - largerModelRemaining
    ),
    SYNC_ENGINE_EXTRACTED_BYTES + engineRemaining,
    'nearly complete partials must still reserve the larger engine extraction peak'
  );
  const engineProgress = 128 * mib;
  assert.strictEqual(
    getSyncInstallRequiredBytes(false, false, engineProgress, 0),
    SYNC_ENGINE_EXTRACTED_BYTES + SYNC_MODEL_BYTES - engineProgress,
    'fresh model download must keep the final engine+model peak after the engine archive is removed'
  );
  assert.strictEqual(
    getSyncInstallRequiredBytes(true, false, 0, 0),
    SYNC_MODEL_BYTES,
    'an oversized partial discarded by main must not reduce the required bytes'
  );
  assert.strictEqual(
    getSyncInstallRequiredBytes(true, false, 0, Number.NaN),
    SYNC_MODEL_BYTES,
    'invalid partial progress must not reduce the required bytes'
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-disk-space-'));
  const dest = path.join(dir, 'models', 'model.bin');
  try {
    const validPartial = path.join(dir, 'valid.partial');
    fs.writeFileSync(validPartial, '1234');
    assert.strictEqual(getReusablePartialSize(validPartial, 5), 4);
    assert.ok(fs.existsSync(validPartial), 'valid partial must be preserved for resume');

    const oversizedPartial = path.join(dir, 'oversized.partial');
    fs.writeFileSync(oversizedPartial, '123456');
    assert.strictEqual(getReusablePartialSize(oversizedPartial, 5), 0);
    assert.ok(!fs.existsSync(oversizedPartial), 'oversized partial must be removed before disk preflight');

    assert.strictEqual(assertSyncInstallDiskSpace(dest, true, true), 0);
    const { bavail, bsize } = fs.statfsSync(dir);
    const freeBytes = bavail * bsize;
    if (freeBytes > 256 * 1024 * 1024 + 1) {
      assert.doesNotThrow(() => assertDownloadDiskSpace(dest, 1));
      assert.ok(fs.existsSync(path.dirname(dest)), 'first-run model directory is created before statfs');
    }
    assert.throws(() => assertDownloadDiskSpace(dest, freeBytes), /Not enough disk space/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runSrtCleanup() {
  // no-op when no options selected
  const base = '1\n00:00:01,000 --> 00:00:02,000\n>> Hello\n';
  assert.strictEqual(applySrtCleanup(base, {}), base);

  // speaker-change markers stripped
  const spk = applySrtCleanup('1\n00:00:01,000 --> 00:00:02,000\n>> Hi there\n', { removeSpeakerTags: true });
  assert.ok(!spk.includes('>>') && spk.includes('Hi there'));

  // SDH (A안): drop tag-only cues, keep mixed lines, renumber
  const sdh = [
    '1',
    '00:00:01,000 --> 00:00:03,000',
    '[music playing]',
    '',
    '2',
    '00:00:04,000 --> 00:00:06,000',
    "(sighs) I can't believe it",
    '',
    '3',
    '00:00:07,000 --> 00:00:08,000',
    '(applause)',
    '',
    '4',
    '00:00:09,000 --> 00:00:10,000',
    'Real dialogue',
    '',
  ].join('\n');
  const sdhOut = applySrtCleanup(sdh, { removeSDH: true });
  assert.ok(!sdhOut.includes('[music playing]') && !/\(applause\)/.test(sdhOut));
  assert.ok(sdhOut.includes("(sighs) I can't believe it") && sdhOut.includes('Real dialogue'));
  assert.deepStrictEqual(
    sdhOut.split(/\n\s*\n/).map((b) => b.split('\n')[0]),
    ['1', '2']
  );

  // isSdhOnlyText classification
  assert.strictEqual(isSdhOnlyText(['♪♪']), true);
  assert.strictEqual(isSdhOnlyText(['Hello']), false);
  // dialogue sandwiched between two sound tags must NOT be treated as SDH-only
  assert.strictEqual(isSdhOnlyText(['(grunting) Help me! (groans)']), false);
  assert.strictEqual(isSdhOnlyText(['[noise] Real line [end]']), false);
  assert.strictEqual(isSdhOnlyText(['(applause)']), true);
  // and such a mixed cue survives a full cleanup pass
  const mixed = '1\n00:00:01,000 --> 00:00:02,000\n(grunting) Help me! (groans)\n';
  assert.ok(applySrtCleanup(mixed, { removeSDH: true }).includes('Help me!'));

  // non-SRT input is never destroyed
  const garbage = 'just text\nno cues';
  assert.strictEqual(applySrtCleanup(garbage, { removeSDH: true }), garbage);

  // Vocalization runs: real words and short interjections stay.
  for (const keep of [
    'ありがとう',
    'はい',
    'うん',
    'えっ?',
    'おい',
    'はーい',
    'うんうんうん',
    'うーん',
    'ええ',
    'あ、大丈夫ですよ。はい。',
    'そういうこと',
    'どういう風味ですか',
    'あははは',
    'うふふ',
    'ふふふ',
    'あっはい',
    'まあ、うーん、そうですね',
    'おおー',
    'いいいい',
    'パパパパ',
    'あ、そこ',
    'Hello there',
    // Stutters before a word, fillers glued to a word, and repeated two-kana answers are speech.
    'お、お、おはよう',
    'あ、あ、あ、あの',
    'えーーっと、それは',
    'ええ、ええ',
    'ううん、ううん',
    'ふんふん',
    'ブーフォーフォーからん',
  ])
    assert.strictEqual(stripVocalizations(keep), keep, keep);
  for (const vocal of [
    'ああああ',
    'アアアア',
    'あっあっあっ',
    'はぁはぁ',
    'んんんん',
    'あーーー',
    'ああ、ああ…',
    'ええええええ',
    'ふぁぁぁ',
    'ンンンン',
    'アーーー',
  ])
    assert.strictEqual(stripVocalizations(vocal), '', vocal);
  // Japanese cues from a real file
  assert.strictEqual(
    stripVocalizations('恋愛に悩める男性患者ですか正式ちゃんと捨てるね ええええええ'),
    '恋愛に悩める男性患者ですか正式ちゃんと捨てるね'
  );
  assert.strictEqual(
    stripVocalizations(`${'あ'.repeat(34)}\n上がった4点秒でしたね動かします`),
    '上がった4点秒でしたね動かします'
  );
  assert.strictEqual(stripVocalizations('はい、あっ、あっ'), 'はい');
  // A held word is kept as the word plus '~'; a short hold and a standalone run are as before.
  for (const word of ['そううう', '好きぃぃ', 'んんん', 'いいいい', '言ううううよ'])
    assert.strictEqual(stripVocalizations(word), word, word);
  for (const [held, word] of [
    ['言うううう', '言う~'],
    ['そうううう', 'そう~'],
    ['好きぃぃぃぃ', '好き~'],
    ['好きいいいい', '好きい~'],
    ['言うううううう', '言う~'],
    ['ソウウウウウウ', 'ソウ~'],
    ['かわいいいい、ああああ', 'かわい~'],
    ['좋아아아아', '좋아~'],
    ['그래애애애', '그래~'],
    ['싫어어어어!', '싫어~!'],
    ['好啊啊啊啊', '好啊~'],
  ])
    assert.strictEqual(stripVocalizations(held), word, held);
  assert.strictEqual(stripVocalizations('そう ああああ'), 'そう');
  // A speaker '-' left alone is not speech; one before remaining words stays.
  assert.strictEqual(stripVocalizations('-ああああ'), '');
  assert.strictEqual(stripVocalizations('-ああああ\nはい'), 'はい');
  assert.strictEqual(stripVocalizations('-ああああ 上がった'), '-上がった');
  assert.strictEqual(
    stripVocalizations(
      '気持ちいいです。 綺麗にしますね。 はい。 あー、あー、する。 気持ちいいです。\nあー、そこ。 あー、そこ。気持ちいいです。'
    ),
    '気持ちいいです。 綺麗にしますね。 はい。 する。 気持ちいいです。\nあー、そこ。 あー、そこ。気持ちいいです。'
  );
  const cue = (n, start, text) => `${n}\n00:00:0${start},000 --> 00:00:0${start + 1},000\n${text}`;
  const vocalSrt =
    [cue(1, 1, 'はい'), cue(2, 3, 'あああああ'), cue(3, 5, 'ちゃんと捨てるね ええええええ'), cue(4, 7, 'うん')].join(
      '\n\n'
    ) + '\n';
  assert.strictEqual(
    applySrtCleanup(vocalSrt, { removeVocalizations: true }),
    [cue(1, 1, 'はい'), cue(2, 5, 'ちゃんと捨てるね'), cue(3, 7, 'うん')].join('\n\n') + '\n',
    'vocal-only cue dropped and renumbered, other timings unchanged'
  );
  // Speaker-change '-' vs cleanup options: set aside while cleaning, put back after; off = unchanged behaviour.
  const dashed = [cue(1, 1, '->> hello'), cue(2, 3, '-[music]'), cue(3, 5, '-♪'), cue(4, 7, '- >> bye\nsee you')]
    .join('\n\n')
    .concat('\n');
  const both = { removeSpeakerTags: true, removeSDH: true };
  assert.strictEqual(
    applySrtCleanup(dashed, { ...both, speakerDashes: true }),
    [cue(1, 1, '-hello'), cue(2, 7, '- bye\nsee you')].join('\n\n') + '\n'
  );
  assert.strictEqual(
    applySrtCleanup(dashed, both),
    [cue(1, 1, 'hello'), cue(2, 3, '-[music]'), cue(3, 5, '-♪'), cue(4, 7, 'bye\nsee you')].join('\n\n') + '\n',
    'speakerDashes off: same output as before the flag existed'
  );
  assert.strictEqual(applySrtCleanup(dashed, { ...both, speakerDashes: false }), applySrtCleanup(dashed, both));
  const noVocal = '7\r\n00:00:01,000 --> 00:00:02,000\r\nはい\r\n';
  assert.strictEqual(applySrtCleanup(noVocal, { removeVocalizations: true }), noVocal, 'no vocal run: file untouched');

  // Other scripts. Keep: real words, one short interjection, laughs, spelled letters, stutters before a word, quoted
  // sounds, and OpenSubtitles lines a looser rule broke (he, e/a/o, uh-oh, 嗯哼, هاااا يا بنت, {C:$aaaaaa}).
  for (const keep of [
    // ko
    '아.',
    '아, 그래?',
    '응',
    '음…',
    '하아…',
    '아~',
    '응응응응',
    '하하하하',
    '아하하하',
    '좋아아아',
    '그래애애',
    '오오오오오오오 오·마이·갓!', // the last 오 starts 오·마이·갓
    '아아아아니',
    '윽',
    '윽박지르지 마',
    '윌슨은 그냥 "아아아아" 이러잖아',
    // en, es, fr, de, it, pt, pl, hu
    'Oh!',
    'Oh no',
    'Ah, I see',
    'Hmm.',
    'Mmm.',
    'Ahh!',
    'uh-huh',
    'mm-hmm',
    'Mm-hmm, mm-hmm.',
    'Uh-oh. - Uh-oh.',
    'Oh, oh, oh!',
    'Ha ha ha ha',
    'Heh heh heh heh',
    'Uh, he, uh... he went up to the tractor.',
    'A-a-a-a-and then',
    '- O-M-A-N',
    'C, O, N, N, O, R',
    'Mama, noon, Anna',
    '¡Ah!',
    'Burger, e o há a dizer desta segunda bala?',
    'E uh, uh, a sua filha',
    'e... e... e uh...',
    'Ach so.',
    'Aaa, wiem.',
    '{C:$aaaaaa}PRZYSTAŃ NR 37',
    // ru, uk
    'Ах, вот как',
    'А-а-а!',
    'У-у-у-у него получится?',
    'Ооо!',
    'Ха-ха-ха-ха',
    // zh
    '嗯',
    '哈哈',
    '哈哈哈哈',
    '嗯嗯嗯',
    '-嗯哼，嗯哼...',
    '好啊啊啊',
    '好哈哈哈哈',
    // ar
    'آه',
    'آه، حسناً',
    'ههههه',
    'هاااا يا بنت',
  ])
    assert.strictEqual(stripVocalizations(keep), keep, keep);
  for (const vocal of [
    // ko: the owner's comparison files and typical whisper output
    '아아아아아아아아아아아아아',
    `에어${'아'.repeat(60)}`,
    '아~~~~~~~~~~~~',
    '에에에에에',
    '하아… 하아…',
    '하아 하아 하아',
    '아앙아앙',
    '흐읏, 흐읏',
    '흐윽 흐윽 흐윽 흐윽',
    '윽윽윽윽',
    '으으으음',
    '아, 아, 아, 아',
    '-으아아아아아아아아아아',
    '우~~~~~~~~',
    // en, es, fr, de, it, pt, pl, hu
    'Ahhh',
    'Aaaah!',
    'Ohhhh.',
    'Mmmm.',
    'Hmmm...',
    '- Ahhhhh!',
    'Ah, ah, ah, ah',
    'Oh, oh, oh, oh.',
    'Ooh, ooh, ooh, ooh!',
    'Uh, uh, uh, uh',
    'Ah-ah-ah-ah-ah.',
    '¡Ahhh!',
    '¡Ah! ¡Ah! ¡Ah! ¡Ah!',
    'Ehhh...',
    'Aaaa...',
    'Óóóó!',
    'Öööö...',
    // ru, uk
    'А-а-а-а!',
    'Ааааа',
    'О-о-о-о-о',
    'Ммммм...',
    'Ох, ох, ох, ох.',
    // zh
    '啊啊啊啊',
    '嗯嗯嗯嗯嗯',
    '啊~~~~~~~~~~',
    '哦，哦，哦，哦！',
    '-噢～～～～！',
    // ar
    'آآآه',
    'ااااااه',
    'آه آه آه آه',
    'مممممم',
  ])
    assert.strictEqual(stripVocalizations(vocal), '', vocal);
  // Mixed cues: only the run goes.
  for (const [mixed, spoken] of [
    ['아아아아! 뭐야 이게?', '뭐야 이게?'],
    ['그만해 하아 하아 하아', '그만해'],
    ['오, 오, 오, 오, 잠시만!', '잠시만!'],
    ['Mmmm, this is good', 'this is good'],
    ['Oh, oh, oh, oh, wait', 'wait'],
    ['Let me see-- Aaaah!', 'Let me see--'],
    ['¡Ahhhh! ¿Qué?', '¿Qué?'],
    ['riesce aaaa a inventare', 'riesce a inventare'],
    ['Аааа, это мой мотоцикл...', 'это мой мотоцикл...'],
    ['-好啊，啊～～～～！', '-好啊'],
    ['اااااااه اخيرا استيقظت', 'اخيرا استيقظت'],
    ['はい、あっ、あっ Ahhhh', 'はい'],
  ])
    assert.strictEqual(stripVocalizations(mixed), spoken, mixed);
}

function runCjkInnerSpaces() {
  // 싱크 엔진 일본어·중국어 SRT: 한자·가나 사이의 공백과 줄바꿈만 없앤다. 번호·시각과 다른 공백은 그대로다.
  const cue = (n, text) => `${n}\n00:00:0${n},000 --> 00:00:0${n},500\n${text}`;
  const srt = (...texts) => texts.map((text, i) => cue(i + 1, text)).join('\n\n') + '\n';
  // 싱크 자막의 줄들(--standard_asia 16자 줄바꿈, --sentence 이음 공백).
  const engine = srt(
    '舐 められるの好きなんで。',
    'そこで声をかけてちゃんとインタビ\nューを撮らせてもらっているんです',
    'とか、 そういうプライベートの ことも色々お話したので、 15分',
    'か 20分くらいなんですけど、 大丈夫です。',
    '大丈夫ですか? すいません。',
    'OK です、 Wi-Fi は ある',
    'はい。'
  );
  const joined = srt(
    '舐められるの好きなんで。',
    'そこで声をかけてちゃんとインタビューを撮らせてもらっているんです',
    'とか、そういうプライベートのことも色々お話したので、 15分',
    'か 20分くらいなんですけど、大丈夫です。',
    '大丈夫ですか? すいません。',
    'OK です、 Wi-Fi はある',
    'はい。'
  );
  assert.strictEqual(removeCjkInnerSpaces(engine, 'ja'), joined);
  assert.strictEqual(removeCjkInnerSpaces(engine.replace(/\n/g, '\r\n'), 'ja'), joined);
  assert.strictEqual(removeCjkInnerSpaces(engine, 'auto'), joined);
  assert.strictEqual(removeCjkInnerSpaces(srt('你好 世界', '我 是 学生。'), 'zh'), srt('你好世界', '我是学生。'));
  // 없앨 것이 없으면 원본 문자열 그대로(줄 끝 형식 포함).
  const clean = srt('はい。', 'OK です').replace(/\n/g, '\r\n');
  assert.strictEqual(removeCjkInnerSpaces(clean, 'ja'), clean);
  // 한국어(한자 병기)와 띄어 쓰는 언어는 건드리지 않는다. 자동 감지는 한글이 있으면 그대로 둔다.
  const korean = srt('大韓 民國 만세', '안녕 하세요');
  for (const language of ['ko', 'en', 'pl']) assert.strictEqual(removeCjkInnerSpaces(engine, language), engine);
  assert.strictEqual(removeCjkInnerSpaces(korean, 'ko'), korean);
  assert.strictEqual(removeCjkInnerSpaces(korean, 'auto'), korean);
  assert.strictEqual(removeCjkInnerSpaces(korean), korean);
  // 싱크 엔진 결과를 쓰는 자리에서만 부른다(일반 whisper.cpp 경로의 말 사이 공백은 그대로).
  const source = fs.readFileSync(path.join(__dirname, '../src/main/services/transcription.js'), 'utf8');
  assert.strictEqual(source.split('removeCjkInnerSpaces(').length - 1, 1);
  // Auto detection: the language the engine detected decides, so a stray Hangul character does not block Japanese.
  assert.match(source, /removeCjkInnerSpaces\(engineSrt, clipLanguage\(language, detectedLanguage\)\)/);
  const strayHangul = srt('舐 められるの好きなんで。', 'ㅋ');
  assert.strictEqual(removeCjkInnerSpaces(strayHangul, 'auto'), strayHangul);
  assert.strictEqual(removeCjkInnerSpaces(strayHangul, 'ja'), srt('舐められるの好きなんで。', 'ㅋ'));
  // The engine's temp folder (fw_out_*, with the word-timestamp JSON) is removed on failure and stop too.
  const engineRun = source.slice(source.indexOf('async function runFasterWhisperExtraction('));
  assert.match(
    engineRun.slice(0, engineRun.indexOf('\n}\n')),
    /fs\.mkdirSync\(outputDir[^\n]*\n  try \{[\s\S]*\} finally \{\n    try \{\n      fs\.rmSync\(outputDir/
  );
  console.log(
    '[CjkInnerSpaces] sync-engine ja/zh cues lose spaces inside words; other spacing and languages kept (ok)'
  );
}

function runSrtFromWhisperJson() {
  // 실측 재현: VAD로 "ありがとうございます"(10자) 세그먼트가 59.85s->87.26s(27.4초)로 늘어났다.
  // (참고: -ojf 토큰 offsets는 VAD 압축 타임라인이라 원본 복원 불가 → 세그먼트 from/to만 쓴다.)
  // 시작은 그대로, 길이는 텍스트 분량(10자*350=3500ms)로 캅되어야 한다.
  const json = JSON.stringify({
    transcription: [
      { offsets: { from: 41370, to: 43360 }, text: ' どうだいいところだろ' },
      { offsets: { from: 59850, to: 87260 }, text: ' ありがとうございます' },
      { offsets: { from: 87260, to: 88250 }, text: ' どうですか' },
    ],
  });
  const srt = srtFromWhisperJson(json, { perCharMs: 350, minDisplayMs: 1200, maxDisplayMs: 7000 });
  assert.ok(srt && srt.includes('ありがとうございます'), 'SRT 생성됨');
  const blocks = srt.trim().split(/\n\s*\n/);
  // 1번: 일반 대사는 원본 길이 그대로 (41.37->43.36)
  assert.ok(/00:00:41,370 --> 00:00:43,360/.test(blocks[0]), '일반 대사는 원본 시각 유지: ' + blocks[0]);
  // 2번: 늘어진 것은 시작 그대로(59.85), 끝은 텍스트 비례 칅(59.85+3.5=63.35), 87s로 늘어면 안됨
  assert.ok(/00:00:59,850 --> 00:01:03,350/.test(blocks[1]), '늘어진 큐는 텍스트 분량으로 칅: ' + blocks[1]);
  assert.ok(!/--> 00:01:27,260/.test(blocks[1]), '늘어진 큐의 끝이 87.26s로 떨어지면 안 됨: ' + blocks[1]);
  // 3번: 다음 대사는 제 위치(87.26)에 뜨
  assert.ok(/00:01:27,260 --> /.test(srt), '다음 대사는 실제 발화 시각에 뜨');

  // 폴백: 깨진 JSON/빈 입력은 null (호출측이 -osrt로 폴백)
  assert.strictEqual(srtFromWhisperJson('not json'), null);
  assert.strictEqual(srtFromWhisperJson('{"transcription":[]}'), null);
  assert.strictEqual(srtFromWhisperJson(''), null);
}

function runSrtFromWhisperJsonVadSnap() {
  // 합성 음성 정답셋의 큐. VAD를 쓰면 whisper 세그먼트
  // 시작이 직전 세그먼트 끝과 같아서(체인) 앞 대사 끝이나 무음에 놓인다. 정답 시작: 3.00, 4.57, 13.83, 32.67.
  const log = [
    'whisper_vad_segments_from_probs: VAD segment 0: start = 2.91, end = 3.72 (duration: 0.81)',
    'whisper_vad_segments_from_probs: VAD segment 1: start = 4.51, end = 6.44 (duration: 1.93)',
    'whisper_vad_segments_from_probs: VAD segment 2: start = 6.68, end = 9.99 (duration: 3.31)',
    'whisper_vad_segments_from_probs: VAD segment 3: start = 13.76, end = 15.68 (duration: 1.92)',
    'whisper_vad_segments_from_probs: VAD segment 4: start = 32.60, end = 34.88 (duration: 2.28)',
    'whisper_vad_segments_from_probs: VAD segment 5: start = 48.64, end = 49.16 (duration: 0.52)',
  ].join('\n');
  const vadSegments = vadSegmentsFromWhisperLog(log);
  assert.deepStrictEqual(vadSegments[0], { start: 2910, end: 3720 });
  assert.strictEqual(vadSegments.length, 6);
  assert.deepStrictEqual(vadSegmentsFromWhisperLog(''), []);
  const json = JSON.stringify({
    transcription: [
      { offsets: { from: 2910, to: 3470 }, text: 'おはよう。' },
      { offsets: { from: 3470, to: 8460 }, text: '今日は朝から雨が降っていて、駅まで歩くのが大変だった。' },
      { offsets: { from: 9760, to: 13990 }, text: 'うん。' },
      { offsets: { from: 27850, to: 37630 }, text: '午後の打ち合わせは3時からだっけ?' },
    ],
  });
  const blocks = srtFromWhisperJson(json, { vadSegments })
    .trim()
    .split(/\n\s*\n/);
  // VAD 구간 안쪽(남은 0.81초)에서 시작 → 그대로
  assert.ok(/00:00:02,910 --> 00:00:03,470/.test(blocks[0]), blocks[0]);
  // VAD 구간의 마지막 0.25초(앞 대사 꼬리)에서 시작 → 다음 VAD 구간 시작
  assert.ok(/00:00:04,510 --> 00:00:08,460/.test(blocks[1]), blocks[1]);
  assert.ok(/00:00:13,760 --> 00:00:13,990/.test(blocks[2]), blocks[2]);
  // 무음에서 시작하고 무음에서 끝남 → 다음 VAD 시작, 직전 VAD 끝
  assert.ok(/00:00:32,600 --> 00:00:34,880/.test(blocks[3]), blocks[3]);
  // VAD 구간 정보가 없으면 예전 동작(세그먼트 시작 그대로)
  assert.ok(/00:00:27,850 --> /.test(srtFromWhisperJson(json, { vadSegments: [] })));
  // 실제 영상(TED, 사람 자막 시작 577.36) 실측값: 첫 단어 "Now,"가 0.49초짜리 VAD 구간에 따로 있고 시작이 그 구간
  // 첫 0.1초 안이다. 남은 시간이 0.5초 미만이어도 앞 대사 꼬리가 아니라 이 큐의 시작이니 그대로(옮기면 첫 단어가 잘림).
  const onsetVad = vadSegmentsFromWhisperLog(
    [
      'whisper_vad_segments_from_probs: VAD segment 108: start = 577.18, end = 577.67 (duration: 0.49)',
      'whisper_vad_segments_from_probs: VAD segment 109: start = 578.01, end = 579.56 (duration: 1.55)',
    ].join('\n')
  );
  const onsetJson = JSON.stringify({
    transcription: [{ offsets: { from: 577210, to: 579560 }, text: 'Now, here is the next part.' }],
  });
  assert.ok(/^1\n00:09:37,210 --> /.test(srtFromWhisperJson(onsetJson, { vadSegments: onsetVad })));
  // 파일 첫 소리가 짧은 잡음이고 강연은 한참 뒤부터다. whisper가 둘을 이어 붙여
  // 한 세그먼트로 전사해 강연의 말이 잡음 자리에 떴다. 10초 넘는 무음 뒤 말이 더 긴 큐는 확인 대상(longGapCues)이고,
  // 확인 결과(longGapStarts)가 있을 때만 옮긴다.
  const tedVad = vadSegmentsFromWhisperLog(
    [
      'whisper_vad_segments_from_probs: VAD segment 0: start = 54.52, end = 55.81 (duration: 1.29)',
      'whisper_vad_segments_from_probs: VAD segment 1: start = 56.35, end = 57.16 (duration: 0.81)',
      'whisper_vad_segments_from_probs: VAD segment 2: start = 181.05, end = 183.46 (duration: 2.41)',
    ].join('\n')
  );
  const tedJson = (to) => JSON.stringify({ transcription: [{ offsets: { from: 54520, to }, text: 'こんにちは' }] });
  const firstCue = (to, longGapStarts) =>
    srtFromWhisperJson(tedJson(to), { vadSegments: tedVad, longGapStarts }).split('\n')[1];
  assert.deepStrictEqual(longGapCues(tedJson(183460), tedVad), [
    {
      index: 0,
      text: 'こんにちは',
      groups: [
        { start: 54520, end: 57160 },
        { start: 181050, end: 183460 },
      ],
    },
  ]);
  assert.strictEqual(firstCue(183460), '00:00:54,520 --> 00:00:56,270');
  assert.strictEqual(firstCue(183460, new Map([[0, 181050]])), '00:03:01,050 --> 00:03:02,800');
  // 무음 앞 말이 더 길면(끝이 181.5초) 확인하지 않고 그대로 둔다. VAD가 없어도 확인하지 않는다.
  assert.deepStrictEqual(longGapCues(tedJson(181500), tedVad), []);
  assert.deepStrictEqual(longGapCues(tedJson(183460), []), []);
  assert.deepStrictEqual(longGapCues(json, vadSegments), []);
  // 묶음별로 따로 받아쓴 글과 큐 글을 맞춘다. 앞이 맞는 '硬いです'는 그대로,
  // 뒤가 맞는 줄과 잡음 뒤 강연은 뒤 묶음, 둘 다 안 맞는 '飲めますか'는 그대로.
  assert.strictEqual(pickLongGapGroup('硬いです', ['硬いです', '大丈夫 大丈夫']), 0);
  assert.strictEqual(
    pickLongGapGroup('ずっと私のだけでいっぱい出しちゃった', ['上手ですよ', '最後だけでいっぱい出しちゃった']),
    1
  );
  assert.strictEqual(pickLongGapGroup('飲めますか', ['はい', 'なんか']), 0);
  assert.strictEqual(pickLongGapGroup('こんにちは', ['', 'こんにちは']), 1);
  assert.strictEqual(pickLongGapGroup('なんか、だらしてみてみたい。', ['うん', 'お疲れ様でした', '近に見てみたい']), 2);
  // 첫 세그먼트 시작(창 시작 0.00)이 짧은 소리에 있고 2초 넘는 무음 뒤에
  // 말이 이어진다 → 무음 뒤 VAD 구간에서 시작.
  const leadVad = vadSegmentsFromWhisperLog(
    [
      [1.47, 2.66],
      [5.02, 9.83],
      [56.83, 58.37],
      [58.43, 58.92],
      [62.84, 65.28],
    ]
      .map(([a, b], i) => `whisper_vad_segments_from_probs: VAD segment ${i}: start = ${a}, end = ${b}`)
      .join('\n')
  );
  const leadJson = JSON.stringify({
    transcription: [
      { offsets: { from: 1470, to: 5930 }, text: ' 저 배추 뭔지 아세요?' },
      { offsets: { from: 56700, to: 58370 }, text: ' 거기 다 열고 있어.' },
      { offsets: { from: 58370, to: 63710 }, text: ' 오고 계시는데?' },
    ],
  });
  const leadTimes = (json) =>
    srtFromWhisperJson(json, { vadSegments: leadVad })
      .split('\n')
      .filter((l) => l.includes('-->'));
  // 첫 세그먼트가 아닌 큐는 같은 모양이어도 그대로(01:02.9의 말이 00:58.43에 뜨는 것은 아직 남는다): 일본어 영상에서는
  // 이런 큐의 앞 짧은 구간 말이 맞는 경우가 많았다.
  assert.deepStrictEqual(leadTimes(leadJson), [
    '00:00:05,020 --> 00:00:05,930',
    '00:00:56,830 --> 00:00:58,370',
    '00:00:58,430 --> 00:01:00,880',
  ]);
  // 무음 뒤 구간이 세그먼트 끝 뒤에 있거나, 무음이 2초 미만이거나, 첫 구간에 1.5초 넘게 남았으면 그대로.
  const firstOnly = (from, to) =>
    leadTimes(JSON.stringify({ transcription: [{ offsets: { from, to }, text: ' 저 배추 뭔지 아세요?' }] }))[0];
  assert.strictEqual(firstOnly(1470, 5930), '00:00:05,020 --> 00:00:05,930');
  assert.strictEqual(firstOnly(1470, 5000), '00:00:01,470 --> 00:00:02,660');
  const longLeadVad = [
    { start: 1470, end: 3200 },
    { start: 5300, end: 9830 },
  ];
  assert.match(srtFromWhisperJson(leadJson, { vadSegments: longLeadVad }), /^1\n00:00:01,470 --> /);
  const shortGapVad = [
    { start: 1470, end: 2660 },
    { start: 4500, end: 9830 },
  ];
  assert.match(srtFromWhisperJson(leadJson, { vadSegments: shortGapVad }), /^1\n00:00:01,470 --> /);
  assert.strictEqual(firstCue(183460), '00:00:54,520 --> 00:00:56,270');
}

function runNaturalCueSplit() {
  // whisper.cpp -ojf 토큰 시각(VAD로 이어 붙인 처리 타임라인)으로 세그먼트를 문장 끝과 쉼에서 나눈다. 처리 타임라인은 VAD 구간마다
  // 소리 + 0.2초(뒤 0.1초 소리 + 0.1초 무음)라 아래 시각은 그 배치로 적었다.
  const vadOf = (pairs) => pairs.map(([start, end]) => ({ start, end }));
  // toks: [[text, from, to], ...] (처리 타임라인 ms). 세그먼트 글은 토큰을 이은 것.
  const seg = (from, to, toks) => ({
    offsets: { from, to },
    text: toks.map((t) => t[0]).join(''),
    tokens: [{ text: '[_BEG_]', offsets: { from: 0, to: 0 } }].concat(
      toks.map(([text, a, b]) => ({ text, offsets: { from: a, to: b } }))
    ),
  });
  // words를 [p0, p1]에 고르게 나눈 토큰
  const spread = (words, p0, p1) =>
    words.map((w, i) => [
      w,
      Math.round(p0 + (i * (p1 - p0)) / words.length),
      Math.round(p0 + ((i + 1) * (p1 - p0)) / words.length),
    ]);
  const cues = (json, vad) =>
    srtFromWhisperJson(JSON.stringify(json), { vadSegments: vad })
      .trim()
      .split(/\n\n/)
      .map((block) => {
        const [, time, ...text] = block.split('\n');
        return { time, text: text.join('\n') };
      });
  const ms = (t) => {
    const [h, m, rest] = t.split(':');
    const [s, milli] = rest.split(',');
    return ((+h * 60 + +m) * 60 + +s) * 1000 + +milli;
  };
  const duration = (c) => ms(c.time.split(' --> ')[1]) - ms(c.time.split(' --> ')[0]);

  // 영어: 문장 끝에서 자르고, 무음(0.6초)에서 자른 곳은 무음 가장자리 시각. "don't"(토큰 " don" + "'t") 안에서는 자르지 않는다.
  const enVad = vadOf([
    [1000, 4000],
    [4600, 9000],
  ]);
  const en = {
    result: { language: 'en' },
    transcription: [
      seg(
        1000,
        9000,
        spread([' Hello', ' there,', ' my', ' friend.'], 0, 2900).concat(
          spread(
            [' How', ' are', ' you', ' doing', ' today?', ' I', ' don', "'t", ' know', ' what', ' to', ' say.'],
            3200,
            7500
          )
        )
      ),
    ],
  };
  const enCues = cues(en, enVad);
  assert.deepStrictEqual(
    enCues.map((c) => c.text),
    ['Hello there, my friend.', 'How are you doing today?', "I don't know what to say."]
  );
  assert.strictEqual(enCues[0].time, '00:00:01,000 --> 00:00:04,000');
  assert.match(enCues[1].time, /^00:00:04,600 --> /);
  // 같은 JSON에 언어가 없어도(띄어 쓰기 규칙) 같고, VAD 구간이 없으면 예전처럼 한 큐.
  assert.deepStrictEqual(
    cues({ transcription: en.transcription }, enVad).map((c) => c.text),
    enCues.map((c) => c.text)
  );
  assert.strictEqual(cues(en, []).length, 1);

  // 영어 긴 세그먼트(문장부호 없음, 12초): 큐마다 42자 2줄 이하, 6.5초 이하, 낱말 안에서 자르지 않고 글은 그대로.
  const longWords = (
    ' so what we found when we looked at the numbers was that most people in the study could not ' +
    'remember what they had eaten for breakfast two days earlier and that surprised everyone on the team'
  )
    .split(/(?= )/)
    .flatMap((w) => (w === ' could' ? [' cou', 'ld'] : [w]));
  const longCues = cues({ result: { language: 'en' }, transcription: [seg(500, 12500, spread(longWords, 0, 12000))] }, [
    { start: 500, end: 12500 },
  ]);
  assert.ok(longCues.length >= 3, longCues.length);
  assert.strictEqual(longCues.map((c) => c.text).join(' '), longWords.join('').trim());
  for (const c of longCues) {
    assert.ok(wrapCuesForDisplay(`1\n${c.time}\n${c.text}\n`).trim().split('\n').length <= 4, c.text);
    assert.ok(duration(c) <= 7000, c.time);
    assert.ok(!/^ld\b/.test(c.text) && !/ cou$/.test(c.text), c.text);
  }

  // 러시아어(띄어 쓰는 비라틴 문자): 문장부호가 없어도 0.5초 무음에서 낱말 사이로 자른다.
  const ru = {
    result: { language: 'ru' },
    transcription: [
      seg(
        0,
        6000,
        spread([' Привет', ' всем', ' друзьям'], 0, 2900).concat(
          spread([' сегодня', ' мы', ' поговорим', ' о', ' погоде'], 3200, 5400)
        )
      ),
    ],
  };
  assert.deepStrictEqual(
    cues(
      ru,
      vadOf([
        [0, 3000],
        [3500, 6000],
      ])
    ),
    [
      { time: '00:00:00,000 --> 00:00:03,000', text: 'Привет всем друзьям' },
      { time: '00:00:03,500 --> 00:00:06,000', text: 'сегодня мы поговорим о погоде' },
    ]
  );

  // 한국어: 어절 사이에서만, 큐마다 공백 빼고 30자 이하.
  const koWords =
    ' 오늘은 아침부터 비가 많이 와서 역까지 걸어가는 게 정말 힘들었는데 친구가 우산을 빌려줘서 다행히 늦지 않고 회사에 도착했어요'.split(
      /(?= )/
    );
  const koCues = cues({ result: { language: 'ko' }, transcription: [seg(0, 8000, spread(koWords, 0, 8000))] }, [
    { start: 0, end: 8000 },
  ]);
  assert.ok(koCues.length >= 2, koCues.length);
  assert.strictEqual(koCues.map((c) => c.text).join(' '), koWords.join('').trim());
  for (const c of koCues) assert.ok(c.text.replace(/\s/g, '').length <= 30, c.text);
  // 한국어 첫 큐(runSrtFromWhisperJsonVadSnap과 같은 VAD): 첫 낱말 토큰은 창 시작부터 고르게 나뉜 값이라 1.19초 소리와
  // 2.36초 무음 사이에서 자르면 '저 배추 뭔지'가 그 소리에 남는다. 첫 큐 규칙으로 무음 뒤에서 한 큐로 시작한다.
  const leadToks = [
    [' 저', 0, 280],
    [' 배', 280, 560],
    ['추', 560, 840],
    [' 뭔', 840, 1120],
    ['지', 1120, 1290],
    [' 아', 1490, 1600],
    ['세요', 1600, 1800],
    ['?', 1800, 1900],
  ];
  assert.deepStrictEqual(
    cues(
      { result: { language: 'ko' }, transcription: [seg(1470, 5930, leadToks)] },
      vadOf([
        [1470, 2660],
        [5020, 9830],
      ])
    ),
    [{ time: '00:00:05,020 --> 00:00:05,930', text: '저 배추 뭔지 아세요?' }]
  );

  // 영어 강연 실측: 첫 소리(1.72초, 박수)와 강연(12.64초) 사이 10초 넘는 무음. 긴 무음 확인이 시작을 12.64초로 옮기면 받아쓰기 첫
  // 세그먼트는 그 앞 구간을 쓰지 않고 나눈다(쓰면 고르게 나뉜 첫 토큰 'So in'이 1.72초 소리에 남는다).
  const talkVad = vadOf([
    [1720, 2340],
    [12640, 13860],
    [15360, 16840],
    [16890, 19140],
  ]);
  const talk = {
    result: { language: 'en' },
    transcription: [
      seg(16520 - 14800, 16520, [
        [' So', 0, 260],
        [' in', 260, 520],
        [' college', 520, 1430],
        [',', 1430, 1550],
        [' I', 1670, 1780],
        [' was', 1780, 1960],
        [' a', 1960, 2110],
        [' government', 2360, 2950],
        [' major', 2950, 3400],
        [',', 3400, 3400],
      ]),
    ],
  };
  const talkCues = srtFromWhisperJson(JSON.stringify(talk), {
    vadSegments: talkVad,
    longGapStarts: new Map([[0, 12640]]),
  });
  assert.match(talkCues, /^1\n00:00:12,640 --> 00:00:13,860\nSo in college, I was a\n\n2\n00:00:15,360 --> /);

  // 일본어: 글자 단위 토큰이어도 한자 연속(東京駅) 안에서는 자르지 않고, 큐마다 32자 이하, 。에서 자른다.
  const jaText = '今日は東京駅で友達と会って、それから一緒に美味しいラーメンを食べに行きました。明日も早いです。';
  const jaCues = cues({ result: { language: 'ja' }, transcription: [seg(0, 9000, spread([...jaText], 0, 9000))] }, [
    { start: 0, end: 9000 },
  ]);
  assert.strictEqual(jaCues.map((c) => c.text).join(''), jaText);
  assert.strictEqual(jaCues[jaCues.length - 1].text, '明日も早いです。');
  for (const c of jaCues) {
    assert.ok(c.text.length <= 32, c.text);
    assert.ok(!/^(駅|京)/.test(c.text), c.text);
  }
  // 중국어: 。에서 자르고 낱말(北京) 안에서는 자르지 않는다.
  const zhText = '我们今天下午一起去北京看看朋友。然后晚上在饭店吃饭吧';
  const zhCues = cues({ result: { language: 'zh' }, transcription: [seg(0, 5000, spread([...zhText], 0, 5000))] }, [
    { start: 0, end: 5000 },
  ]);
  assert.deepStrictEqual(
    zhCues.map((c) => c.text),
    ['我们今天下午一起去北京看看朋友。', '然后晚上在饭店吃饭吧']
  );

  // 토큰을 이은 글이 세그먼트 글과 다르면(깨진 글자) 그 세그먼트는 예전처럼 한 큐.
  const broken = seg(
    1000,
    9000,
    en.transcription[0].tokens.slice(1).map((t) => [t.text, t.offsets.from, t.offsets.to])
  );
  broken.tokens[3].text = ' th�';
  const plain = { result: { language: 'en' }, transcription: [{ offsets: broken.offsets, text: broken.text }] };
  assert.deepStrictEqual(cues({ result: { language: 'en' }, transcription: [broken] }, enVad), cues(plain, enVad));

  // 일본어: 。과 」, ？와 ！가 따로 온 토큰이고 그 사이에 긴 무음이 있어도 큐를 」나 ！로 시작하지 않는다.
  const gapVad = vadOf([
    [0, 1000],
    [2000, 4000],
  ]);
  for (const toks of [
    [
      ['「そうです', 0, 800],
      ['。', 800, 1000],
      ['」', 1200, 1300],
      ['と', 1300, 1500],
      ['言った', 1500, 2200],
    ],
    [
      ['えっ', 0, 800],
      ['？', 800, 1000],
      ['！', 1200, 1300],
      ['本当', 1300, 1800],
      ['？', 1800, 2200],
    ],
  ]) {
    const closerCues = cues({ result: { language: 'ja' }, transcription: [seg(0, 4000, toks)] }, gapVad);
    assert.strictEqual(closerCues.map((c) => c.text).join(''), toks.map((t) => t[0]).join(''));
    for (const c of closerCues) assert.ok(!/^[」』）！？。、]/u.test(c.text), c.text);
  }
  assert.deepStrictEqual(
    cues(
      {
        result: { language: 'ja' },
        transcription: [
          seg(0, 4000, [
            ['えっ', 0, 800],
            ['？', 800, 1000],
            ['！', 1200, 1300],
            ['本当', 1300, 1800],
            ['？', 1800, 2200],
          ]),
        ],
      },
      gapVad
    ).map((c) => c.text),
    ['えっ？！', '本当？']
  );

  // 낱말 경계가 없는 긴 조각(URL, 토큰 여럿) 뒤의 긴 문장도 나눈다.
  const urlToks = [' https://example.com/', 'a'.repeat(45), 'a'.repeat(45) + '.'];
  const url = urlToks.join('').trim();
  const urlCues = cues(
    {
      result: { language: 'en' },
      transcription: [seg(0, 14000, spread(urlToks, 0, 2000).concat(spread(longWords, 2000, 14000)))],
    },
    [{ start: 0, end: 14000 }]
  );
  assert.strictEqual(urlCues[0].text, url);
  assert.ok(urlCues.length >= 3, urlCues.length);
  assert.strictEqual(urlCues.map((c) => c.text).join(' '), url + longWords.join(''));
  for (const c of urlCues.slice(1))
    assert.ok(wrapCuesForDisplay(`1\n${c.time}\n${c.text}\n`).trim().split('\n').length <= 4, c.text);

  // 숫자 자릿수 묶음('3 500 000', NBSP, U+202F) 안에서는 자르지 않는다. 가운데가 숫자 안이라 예전에는 '3 500 / 000'으로 잘랐다.
  for (const sep of [' ', '\u00a0', '\u202f']) {
    const numWords = (
      ' мы потратили на этот проект в прошлом году около' +
      ` 3${sep}500${sep}000 рублей на оборудование для нашей лаборатории здесь`
    ).split(/(?=[ \u00a0\u202f])/);
    const numCues = cues({ result: { language: 'ru' }, transcription: [seg(0, 10000, spread(numWords, 0, 10000))] }, [
      { start: 0, end: 10000 },
    ]);
    assert.deepStrictEqual(
      numCues.map((c) => c.text),
      [
        `мы потратили на этот проект в прошлом году около 3${sep}500${sep}000`,
        'рублей на оборудование для нашей лаборатории здесь',
      ]
    );
  }
  console.log('[NaturalCueSplit] en/ru/ko/ja/zh cues cut at sentence ends and pauses, never inside a word (ok)');
}

function runTrailingPeriods() {
  const srt = (...texts) =>
    texts.map((t, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i},900\n${t}`).join('\n\n') + '\n';
  // 큐 각 줄 끝의 '.'/'。'/'．' 하나만 뺀다. '...', '…', '?', '!', 줄 안의 마침표, 숫자 뒤 마침표는 그대로.
  const before = srt(
    '진짜 살짝 떨려요.',
    '오고 있는데...',
    '정말?',
    '1.5배 빨라요. 그렇죠.',
    '- 네.\n- 알겠어요.',
    '그래…',
    'はい。',
    '你好。 ',
    '終わり．',
    '버전 3.'
  );
  const after = srt(
    '진짜 살짝 떨려요',
    '오고 있는데...',
    '정말?',
    '1.5배 빨라요. 그렇죠',
    '- 네\n- 알겠어요',
    '그래…',
    'はい',
    '你好',
    '終わり',
    '버전 3.'
  );
  for (const language of ['ko', 'ja', 'zh', 'KO']) assert.strictEqual(removeTrailingPeriods(before, language), after);
  assert.strictEqual(removeTrailingPeriods(before.replace(/\n/g, '\r\n'), 'ko'), after);
  // 다른 언어와 언어를 모를 때는 그대로. 뺄 것이 없으면 원본 문자열 그대로. 마침표만 있는 큐는 남긴다.
  for (const language of ['en', 'pl', 'auto', null, undefined])
    assert.strictEqual(removeTrailingPeriods(before, language), before);
  const clean = srt('정말?', '네').replace(/\n/g, '\r\n');
  assert.strictEqual(removeTrailingPeriods(clean, 'ko'), clean);
  assert.strictEqual(removeTrailingPeriods(srt('.'), 'ko'), srt('.'));
  // 받아쓰기는 받아쓴 언어(자동이면 감지한 언어)로, 번역은 번역 대상 언어로 부른다.
  const ipc = fs.readFileSync(path.join(__dirname, '../src/main/ipc/transcription.js'), 'utf8');
  assert.match(
    ipc,
    /content = removeTrailingPeriods\(content, transcriptLang\);\n\s+content = wrapCuesForDisplay\(content\)/
  );
  const translatorSource = fs.readFileSync(path.join(__dirname, '../src/main/services/translator.js'), 'utf8');
  assert.match(translatorSource, /wrapCuesForDisplay\(removeTrailingPeriods\(translatedContent, targetLang\)\)/);
  console.log('[TrailingPeriods] ko/ja/zh cues lose one trailing period; ellipses, ?, !, other languages kept (ok)');
}

async function runLongGapCheck() {
  // 긴 무음 확인은 그런 큐가 있을 때만 whisper를 더 돌리고, 실패·중지·상한이면 옮기지 않으며 클립을 남기지 않는다.
  const electronPath = require.resolve('electron');
  const servicePath = require.resolve('../src/main/services/transcription');
  const originalElectron = require.cache[electronPath].exports;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-gap-'));
  try {
    require.cache[electronPath].exports = { app: { getPath: () => root, isPackaged: false } };
    delete require.cache[servicePath];
    const {
      applyTokenTightTiming,
      longGapChecker,
      clipLanguage,
      processSegment,
      setMainWindow,
      stop,
      resetStop,
    } = require(servicePath);
    const sent = [];
    setMainWindow({
      isDestroyed: () => false,
      webContents: { isDestroyed: () => false, send: (channel, payload) => sent.push([channel, payload]) },
    });
    const logLines = () => sent.filter(([channel]) => channel === 'output-update').map(([, line]) => line);
    const log = [
      'VAD segment 0: start = 1.00, end = 1.50',
      'VAD segment 1: start = 13.00, end = 15.00',
      'VAD segment 2: start = 16.00, end = 17.00',
    ].join('\n');
    const run = async (segments, check) => {
      const base = path.join(root, 'out');
      fs.writeFileSync(base + '.json', JSON.stringify({ transcription: segments }));
      fs.writeFileSync(base + '.srt', '');
      await applyTokenTightTiming(base, base + '.srt', log, check);
      return fs.readFileSync(base + '.srt', 'utf8');
    };
    const gapCue = { offsets: { from: 1000, to: 15000 }, text: 'こんにちは' };
    const plainCue = { offsets: { from: 16000, to: 17000 }, text: 'はい' };
    let calls = 0;
    // 긴 무음을 건너는 큐가 없으면 확인을 부르지 않는다(추가 whisper 0회).
    const plain = await run([plainCue], () => calls++);
    assert.strictEqual(calls, 0);
    assert.ok(plain.includes('00:00:16,000 --> '), plain);
    // 확인 결과대로 옮기고, 확인이 실패하면 그대로 둔다.
    const moved = await run([gapCue, plainCue], async (cues) => {
      calls++;
      assert.deepStrictEqual(
        cues.map((c) => [c.index, c.groups.length]),
        [[0, 2]]
      );
      return new Map([[0, 13000]]);
    });
    assert.strictEqual(calls, 1);
    assert.ok(moved.startsWith('1\n00:00:13,000 --> '), moved);
    const failed = await run([gapCue], async () => {
      throw new Error('boom');
    });
    assert.ok(failed.startsWith('1\n00:00:01,000 --> '), failed);

    // 실제 ffmpeg로 묶음을 잘라 받아쓰기(가짜)에 넘긴다. 20초 무음 WAV.
    const wav = path.join(root, 'a.wav');
    const header = Buffer.alloc(44);
    const dataBytes = 16000 * 2 * 20;
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + dataBytes, 4);
    header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(16000, 24);
    header.writeUInt32LE(32000, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(dataBytes, 40);
    fs.writeFileSync(wav, Buffer.concat([header, Buffer.alloc(dataBytes)]));
    // The clip cutting below runs the real ffmpeg: CI installs with --ignore-scripts, so it is checked where
    // ffmpeg-static is installed (every developer machine) and skipped where it is not.
    const ffmpegReady = fs.existsSync(
      path.join(
        __dirname,
        '..',
        'node_modules',
        'ffmpeg-static',
        process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
      )
    );
    if (!ffmpegReady) console.log('[LongGapCheck] ffmpeg-static not installed: clip cutting not checked here');
    else {
      const cue = {
        index: 3,
        text: 'こんにちは',
        groups: [
          { start: 1000, end: 1500 },
          { start: 13000, end: 17000 },
        ],
      };
      const heardSecs = [];
      const srtOf = (text) => `1\n00:00:00,000 --> 00:00:01,000\n${text}\n`;
      const fake = (texts) => async (clip) => {
        heardSecs.push((fs.statSync(clip).size - 44) / 32000);
        return srtOf(texts.shift());
      };
      sent.length = 0;
      let starts = await longGapChecker(fake(['えっと', 'こんにちは']))(wav, [cue]);
      assert.deepStrictEqual([...starts], [[3, 13000]]);
      // 사용자 로그에는 시작 한 줄과 결과 한 줄만 남는다.
      assert.deepStrictEqual(logLines(), [
        '긴 무음을 건너는 1줄 확인 중…\n',
        '긴 무음을 건너는 줄 확인 완료: 1줄 시작을 옮김 (1/1줄 확인)\n',
      ]);
      // 앞뒤 0.3초 여유: 0.5+0.6초, 4+0.6초
      assert.deepStrictEqual(
        heardSecs.map((s) => Math.round(s * 10) / 10),
        [1.1, 4.6]
      );
      starts = await longGapChecker(fake(['こんにちは', '']))(wav, [cue]);
      assert.strictEqual(starts.size, 0);
      // 확인 클립의 언어: whisper JSON의 result.language가 확인기를 거쳐 클립 받아쓰기까지 간다. 읽지 못하면 null(오늘과 같음).
      const languageSeenByCheck = async (result) => {
        const base = path.join(root, 'lang');
        fs.writeFileSync(base + '.json', JSON.stringify({ result, transcription: [gapCue, plainCue] }));
        fs.writeFileSync(base + '.srt', '');
        let seen = 'not called';
        await applyTokenTightTiming(base, base + '.srt', log, async (_cues, language) => {
          seen = language;
          return new Map();
        });
        return seen;
      };
      assert.strictEqual(await languageSeenByCheck({ language: 'ja' }), 'ja');
      assert.strictEqual(await languageSeenByCheck({ language: 'auto' }), null);
      assert.strictEqual(await languageSeenByCheck({ language: '--model' }), null);
      assert.strictEqual(await languageSeenByCheck({}), null);
      assert.strictEqual(await languageSeenByCheck(undefined), null);
      const clipLanguages = [];
      await longGapChecker(async (_clip, _timeoutMs, language) => {
        clipLanguages.push(language);
        return srtOf('こんにちは');
      })(wav, [cue], 'ja');
      assert.deepStrictEqual(clipLanguages, ['ja', 'ja']);
      // 사용자가 자동 감지면 감지한 언어, 언어를 직접 골랐으면 그 언어, 감지한 언어를 모르면 사용자 선택 그대로.
      assert.strictEqual(clipLanguage('auto', 'ja'), 'ja');
      assert.strictEqual(clipLanguage(undefined, 'en'), 'en');
      assert.strictEqual(clipLanguage('ko', 'ja'), 'ko');
      assert.strictEqual(clipLanguage('auto', null), 'auto');
      // 받아쓰기 중 중지: 옮기지 않고 남은 큐도 건너뛴다.
      let clipCalls = 0;
      const stopping = longGapChecker(async () => {
        clipCalls++;
        stop();
        throw new Error('Stopped by user');
      });
      starts = await stopping(wav, [cue, { ...cue, index: 4 }]);
      resetStop();
      assert.strictEqual(starts.size, 0);
      assert.strictEqual(clipCalls, 1);
      // 파일 하나에 클립 60개까지: 2개씩 30큐 뒤의 큐는 확인하지 않는다.
      clipCalls = 0;
      const capped = longGapChecker(async () => {
        clipCalls++;
        return srtOf(clipCalls % 2 ? '' : 'こんにちは');
      });
      starts = await capped(
        wav,
        Array.from({ length: 31 }, (_, i) => ({ ...cue, index: i }))
      );
      assert.strictEqual(clipCalls, 60);
      assert.strictEqual(starts.size, 30);
      assert.strictEqual((await capped(wav, [cue])).size, 0);
      // 확인에 쓴 시간이 파일 하나에 10분을 넘으면 남은 큐는 확인하지 않는다(본 받아쓰기 시간은 세지 않는다).
      const realNow = Date.now;
      let clock = realNow();
      Date.now = () => clock;
      try {
        clipCalls = 0;
        const slow = longGapChecker(async () => {
          clipCalls++;
          clock += 6 * 60 * 1000;
          return srtOf('こんにちは');
        });
        clock += 60 * 60 * 1000;
        starts = await slow(wav, [cue, { ...cue, index: 4 }]);
        assert.deepStrictEqual([clipCalls, starts.size], [2, 0]);
        assert.strictEqual((await slow(wav, [cue])).size, 0);
        assert.strictEqual(clipCalls, 2);
        // 클립 하나의 시간 제한은 남은 확인 시간과 2분 중 짧은 쪽이다.
        const timeouts = [];
        const budget = longGapChecker(async (_clip, timeoutMs) => {
          timeouts.push(timeoutMs);
          clock += 9 * 60 * 1000;
          return srtOf('');
        });
        await budget(wav, [cue]);
        assert.deepStrictEqual(timeouts, [2 * 60 * 1000, 60 * 1000]);
      } finally {
        Date.now = realNow;
      }
    }
    // 클립 받아쓰기(quiet)는 whisper stdout/stderr를 사용자 로그로 보내지 않는다. 본 받아쓰기는 자막 줄과
    // stderr의 오류 줄만 보낸다(모델·백엔드 정보 같은 디버그 줄은 실패 시 오류 로그 파일로).
    if (process.platform !== 'win32') {
      const exe = path.join(root, 'whisper-cli');
      fs.writeFileSync(
        exe,
        [
          '#!/bin/sh',
          'while [ $# -gt 0 ]; do [ "$1" = "-of" ] && of="$2"; shift; done',
          'echo "[00:00:00.000 --> 00:00:01.000]  clip text"',
          'echo "whisper_init_from_file: loading model" >&2',
          'echo "whisper_vad_init: failed to open vad file" >&2',
          'printf "1\\n00:00:00,000 --> 00:00:01,000\\nclip text\\n" > "$of.srt"',
          ': > "$of.extra"',
        ].join('\n'),
        { mode: 0o755 }
      );
      const segment = (options) =>
        processSegment(wav, '/model.bin', 'cpu', 'ja', root, exe, null, null, { outputDir: root, ...options });
      sent.length = 0;
      assert.match(await segment({ quiet: true }), /clip text/);
      assert.deepStrictEqual(logLines(), []);
      assert.match(await segment(), /clip text/);
      assert.ok(
        logLines().some((line) => line.includes('clip text')),
        logLines().join('')
      );
      assert.ok(!logLines().some((line) => line.includes('loading model')), logLines().join(''));
      assert.ok(
        logLines().some((line) => line.includes('[ERROR] whisper_vad_init: failed to open vad file')),
        logLines().join('')
      );
      // 클립 결과는 outputDir(gapcheck_ 폴더)에 생긴다. 멈춘 클립은 timeoutMs에 끊긴다.
      const clipDir = fs.mkdtempSync(path.join(root, 'gapcheck_'));
      await segment({ quiet: true, outputDir: clipDir });
      assert.ok(
        fs.readdirSync(clipDir).some((n) => /^segment_out_\d+\.extra$/.test(n)),
        fs.readdirSync(clipDir).join()
      );
      fs.writeFileSync(exe, '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
      const before = Date.now();
      await assert.rejects(segment({ quiet: true, timeoutMs: 200, outputDir: clipDir }), /Segment processing failed/);
      assert.ok(Date.now() - before < 10000);
    }
    // 클립 임시 폴더는 남지 않는다.
    assert.deepStrictEqual(
      // temp exists only once a clip was cut (not where ffmpeg is missing): no folder, no clips left.
      (fs.existsSync(path.join(__dirname, '..', 'temp'))
        ? fs.readdirSync(path.join(__dirname, '..', 'temp'))
        : []
      ).filter((n) => n.startsWith('gapcheck_')),
      []
    );
    console.log('[LongGapCheck] long-silence cues checked by clip, kept on failure/stop/limit (ok)');
  } finally {
    require.cache[electronPath].exports = originalElectron;
    delete require.cache[servicePath];
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function runMissedSpeechCheck() {
  // 두 번째 VAD(v6.2.0)가 말이라고 하고 본 VAD(v5.1.2)는 뺀 구간 중 기준 길이 이상만.
  const v5 = [
    { start: 62840, end: 65280 },
    { start: 65660, end: 73540 },
    { start: 74300, end: 74790 },
    { start: 82460, end: 83680 },
  ];
  const v6 = [
    { start: 61920, end: 73540 },
    { start: 73540, end: 82460 },
    { start: 84060, end: 84920 },
  ];
  // 61.92~62.84(0.92초), 65.28~65.66, 73.54~74.30, 84.06~84.92는 짧아서 빠지고 손마이크 소개 74.79~82.46만 남는다.
  assert.deepStrictEqual(missedSpeechStretches(v5, v6), [{ start: 74790, end: 82460 }]);
  assert.deepStrictEqual(missedSpeechStretches(v5, []), []);
  assert.deepStrictEqual(missedSpeechStretches([], [{ start: 0, end: 1500 }]), [{ start: 0, end: 1500 }]);

  // 되찾은 큐 거르기: 지어낸 대표 문구, 반복 루프, 이미 근처 큐에 있는 글.
  assert.strictEqual(isUnreliableRecoveredText('다음 영상에서 만나요.'), true);
  assert.strictEqual(isUnreliableRecoveredText('ご視聴ありがとうございました'), true);
  assert.strictEqual(isUnreliableRecoveredText('어..어..어..어..어..어..'), true);
  assert.strictEqual(isUnreliableRecoveredText(' . '), true);
  assert.strictEqual(isUnreliableRecoveredText('마이크 좀 바꿔 볼게요.', '자 마이크 좀 바꿔 볼게요'), true);
  assert.strictEqual(isUnreliableRecoveredText('자 오늘의 게스트 세 분 모셨습니다.', '마이크 좀 바꿔 볼게요'), false);
  assert.strictEqual(isUnreliableRecoveredText('네 네 네'), false);

  const electronPath = require.resolve('electron');
  const servicePath = require.resolve('../src/main/services/transcription');
  const originalElectron = require.cache[electronPath].exports;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-missed-'));
  try {
    require.cache[electronPath].exports = { app: { getPath: () => root, isPackaged: false } };
    delete require.cache[servicePath];
    const {
      applyTokenTightTiming,
      writeCompactWav,
      compactRangeToSource,
      missedSpeechChecker,
      startSecondVadDuring,
    } = require(servicePath);

    // 구간만 잘라 사이에 무음을 두고 이어 붙이고, 그 시각을 원래 시각으로 되돌린다. 표본 값 = 표본 번호(16비트).
    const seconds = 3;
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + seconds * 32000, 4);
    header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(16000, 24);
    header.writeUInt32LE(32000, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(seconds * 32000, 40);
    const samples = Buffer.alloc(seconds * 32000);
    for (let i = 0; i < seconds * 16000; i++) samples.writeInt16LE(i % 32768, i * 2);
    const src = path.join(root, 'src.wav');
    const dst = path.join(root, 'dst.wav');
    fs.writeFileSync(src, Buffer.concat([header, samples]));
    const pieces = writeCompactWav(
      src,
      dst,
      [
        { start: -200, end: 500 },
        { start: 2000, end: 3500 },
      ],
      500
    );
    assert.deepStrictEqual(pieces, [
      { at: 500, start: 0, len: 500 },
      { at: 1500, start: 2000, len: 1000 },
    ]);
    const out = fs.readFileSync(dst);
    assert.strictEqual(out.length, 44 + (500 + 500 + 500 + 1000 + 500) * 32);
    assert.strictEqual(out.readUInt32LE(4), out.length - 8);
    assert.strictEqual(out.readUInt32LE(40), out.length - 44);
    assert.strictEqual(out.readInt16LE(44 + 8000 * 2 - 2), 0); // 앞 무음
    assert.strictEqual(out.readInt16LE(44 + 8000 * 2 + 10), 5); // 첫 구간 6번째 표본
    assert.strictEqual(out.readInt16LE(44 + 24000 * 2), 32000); // 둘째 구간 첫 표본 = 원래 2.0초
    assert.deepStrictEqual(compactRangeToSource(600, 900, pieces), [100, 400]);
    // 사이 무음에서 시작해 다음 구간에서 끝나면 다음 구간 처음부터.
    assert.deepStrictEqual(compactRangeToSource(800, 2000, pieces), [2000, 2500]);
    // 끝이 사이 무음이면 앞 구간 끝으로.
    assert.deepStrictEqual(compactRangeToSource(600, 1200, pieces), [100, 500]);
    // 앞 구간에 더 많이 걸치고 다음 구간에 조금 넘어가면 앞 구간 것(앞 구간 끝까지).
    assert.deepStrictEqual(compactRangeToSource(700, 1600, pieces), [200, 500]);
    assert.throws(() => writeCompactWav(path.join(root, 'missing.wav'), dst, [], 500));

    // 본 받아쓰기 중에 미리 시작한 두 번째 VAD(Promise)로 구간을 고르고, 이어 붙인 WAV를 한 번만 받아쓴다.
    // 0.5~2.6초가 빠진 구간(앞뒤 1초를 붙이면 파일 전체 0~3초, 이어 붙인 WAV의 0.5초부터).
    const calls = [];
    const check = missedSpeechChecker(async (compact, _timeoutMs, language) => {
      calls.push({ exists: fs.existsSync(compact), language });
      return [
        '1\n00:00:01,600 --> 00:00:02,600\n오늘의 게스트 세 분 모셨습니다\n',
        '2\n00:00:02,700 --> 00:00:03,000\n다음 영상에서 만나요.\n',
      ].join('\n');
    });
    const main = [{ start: 0, end: 500 }];
    assert.deepStrictEqual(await check(src, main, '', 'ko', Promise.resolve([{ start: 0, end: 2600 }])), [
      { startMs: 1100, endMs: 2100, text: '오늘의 게스트 세 분 모셨습니다' },
    ]);
    assert.deepStrictEqual(calls, [{ exists: true, language: 'ko' }]);
    assert.deepStrictEqual(await check(src, main, '', 'ko', Promise.resolve([])), []);
    assert.strictEqual(calls.length, 1);

    // 미리 시작한 두 번째 VAD가 죽었으면(파일 하나 경로의 forceMemoryCleanup) 한 번 더 돌려서 되찾는다.
    const reruns = [];
    const retryCheck = missedSpeechChecker(
      async () => '1\n00:00:01,600 --> 00:00:02,600\n오늘의 게스트 세 분 모셨습니다\n',
      async (wavPath) => {
        reruns.push(wavPath);
        return [{ start: 0, end: 2600 }];
      }
    );
    assert.deepStrictEqual(
      await retryCheck(src, main, '', 'ko', Promise.reject(new Error('second VAD failed (code null)'))),
      [{ startMs: 1100, endMs: 2100, text: '오늘의 게스트 세 분 모셨습니다' }]
    );
    assert.deepStrictEqual(reruns, [src]);

    // whisper.cpp가 자기 VAD를 끝냈다고 쓰면 한 번만 시작한다.
    const early = startSecondVadDuring(path.join(root, 'missing.wav'));
    early('whisper_full_with_state: progress = 10%');
    assert.strictEqual(early.result, null);
    early('whisper_vad: Reduced audio from 48000 to 8000 samples (83.3% reduction)');
    const started = early.result;
    assert.ok(started instanceof Promise);
    early('whisper_vad: Reduced audio from 48000 to 8000 samples (83.3% reduction)');
    assert.strictEqual(early.result, started);
    await started.catch(() => {});

    // 받아쓰기 뒤 recoverMissed(본 VAD 구간, 지금 SRT, 언어)를 부르고 되찾은 큐를 시간순으로 끼운다.
    const json = JSON.stringify({
      result: { language: 'ko' },
      transcription: [
        { offsets: { from: 62840, to: 65280 }, text: '오고 있습니다' },
        { offsets: { from: 82460, to: 83680 }, text: '마이크 좀 바꿔 볼게요' },
      ],
    });
    const log = v5.map((v, i) => `VAD segment ${i}: start = ${v.start / 1000}, end = ${v.end / 1000}`).join('\n');
    const base = path.join(root, 'out');
    const run = async (recoverMissed) => {
      fs.writeFileSync(base + '.json', json);
      fs.writeFileSync(base + '.srt', '');
      await applyTokenTightTiming(base, base + '.srt', log, null, null, recoverMissed);
      return fs.readFileSync(base + '.srt', 'utf8');
    };
    const untouched = await run(null);
    let seen = null;
    const recovered = await run(async (vad, srt, language) => {
      seen = { vad, srt, language };
      return [{ startMs: 76780, endMs: 78510, text: '오늘의 게스트 세 분 모셨습니다' }];
    });
    assert.deepStrictEqual(seen, { vad: v5, srt: untouched, language: 'ko' });
    assert.deepStrictEqual(
      recovered
        .trim()
        .split('\n\n')
        .map((block) => block.split('\n')[2]),
      ['오고 있습니다', '오늘의 게스트 세 분 모셨습니다', '마이크 좀 바꿔 볼게요']
    );
    assert.strictEqual(
      await run(async () => {
        throw new Error('boom');
      }),
      untouched
    );
  } finally {
    require.cache[electronPath].exports = originalElectron;
    delete require.cache[servicePath];
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function runSkippedSpeechCheck() {
  // whisper가 건너뛴 말(세그먼트 사이에 VAD 말이 3초 넘게 남은 곳)만 다시 받아쓰고, 원래 큐는 그대로 둔 채 시간순으로 끼운다.
  const seg = (from, to, text = 'はい') => ({ offsets: { from, to }, text });
  const json = (segments) => JSON.stringify({ transcription: segments });
  // 30분 조각 하나: 22.35초에서 119.72초로 건너뛰었고 그 사이 VAD 말이 23초 있었다.
  const vad = [
    { start: 19160, end: 23840 },
    { start: 30910, end: 33730 },
    { start: 47710, end: 49220 },
    { start: 104920, end: 107140 },
    { start: 119200, end: 121030 },
  ];
  const heard = [seg(18190, 22350), seg(119720, 121030)];
  assert.deepStrictEqual(skippedSpeech(json(heard), vad), [
    { start: 22350, end: 119720, speech: 1490 + 2820 + 1510 + 2220 + 520 },
  ]);
  // 세그먼트가 걸친 말(길게 늘어난 세그먼트 포함)과 3초에 못 미치는 말은 대상이 아니다.
  assert.deepStrictEqual(skippedSpeech(json([seg(18190, 121030)]), vad), []);
  assert.deepStrictEqual(skippedSpeech(json([seg(18190, 22350), seg(31000, 121030)]), vad), []);
  // 첫 세그먼트 앞과 마지막 세그먼트 뒤도 본다. 글 없는 세그먼트는 받아쓴 것으로 치지 않는다.
  assert.deepStrictEqual(skippedSpeech(json([seg(104920, 107140), seg(107140, 121030, ' ')]), vad), [
    { start: 19160, end: 49220, speech: 4680 + 2820 + 1510 },
  ]);
  assert.deepStrictEqual(skippedSpeech(json([seg(0, 30000)]), vad), [
    { start: 30910, end: 121030, speech: 2820 + 1510 + 2220 + 1830 },
  ]);
  // 세그먼트가 하나도 없거나(음악·무음 파일) VAD를 안 썼으면 다시 받아쓰지 않는다.
  assert.deepStrictEqual(skippedSpeech(json([]), vad), []);
  assert.deepStrictEqual(skippedSpeech(json(heard), []), []);
  assert.deepStrictEqual(skippedSpeech('not json', vad), []);

  const electronPath = require.resolve('electron');
  const servicePath = require.resolve('../src/main/services/transcription');
  const originalElectron = require.cache[electronPath].exports;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-skipped-'));
  try {
    require.cache[electronPath].exports = { app: { getPath: () => root, isPackaged: false } };
    delete require.cache[servicePath];
    const { applyTokenTightTiming, skippedSpeechChecker, setMainWindow, stop, resetStop } = require(servicePath);
    const sent = [];
    setMainWindow({
      isDestroyed: () => false,
      webContents: { isDestroyed: () => false, send: (channel, payload) => sent.push([channel, payload]) },
    });
    const logLines = () => sent.filter(([channel]) => channel === 'output-update').map(([, line]) => line);
    const log = vad.map((v, i) => `VAD segment ${i}: start = ${v.start / 1000}, end = ${v.end / 1000}`).join('\n');
    const run = async (segments, recover) => {
      const base = path.join(root, 'out');
      fs.writeFileSync(base + '.json', json(segments));
      fs.writeFileSync(base + '.srt', '');
      await applyTokenTightTiming(base, base + '.srt', log, null, recover);
      return fs.readFileSync(base + '.srt', 'utf8');
    };
    const spoken = [seg(18190, 22350, '大丈夫ですか?'), seg(119720, 121030, '感じですかね。')];
    // 건너뛴 곳이 없으면 부르지 않는다(추가 whisper 0회).
    let calls = 0;
    const whole = await run([seg(18190, 121030)], () => calls++);
    assert.strictEqual(calls, 0);
    const untouched = await run(spoken, null);
    assert.strictEqual(untouched.split('\n\n').length, 2);
    // 되찾은 큐는 시간순으로 끼우고 번호를 다시 매긴다. 원래 큐의 시각과 글은 그대로다.
    const recovered = await run(spoken, async (gaps) => {
      calls++;
      assert.deepStrictEqual(gaps, [{ start: 22350, end: 119720, speech: 8560 }]);
      return [
        { startMs: 47710, endMs: 49220, text: 'じゃあ拭いていきますね' },
        { startMs: 119300, endMs: 119720, text: '感じですかね' }, // 1.5초 안에서 시작하는 원래 큐와 같은 글 → 버린다
        { startMs: 30910, endMs: 33730, text: '上、擦れて抜けちゃった' },
        { startMs: 118000, endMs: 121000, text: 'こんな' }, // 끝이 다음 큐 시작을 넘지 않는다
        { startMs: 21000, endMs: 24000, text: '大丈夫ですよね' }, // 시작이 앞 큐 끝보다 이르지 않다
      ];
    });
    assert.strictEqual(calls, 1);
    const original = untouched
      .trim()
      .split('\n\n')
      .map((block) => block.split('\n').slice(1).join('\n'));
    assert.deepStrictEqual(
      recovered
        .trim()
        .split('\n\n')
        .map((block) => block.split('\n')),
      [
        ['1', ...original[0].split('\n')],
        ['2', '00:00:21,610 --> 00:00:24,000', '大丈夫ですよね'],
        ['3', '00:00:30,910 --> 00:00:33,730', '上、擦れて抜けちゃった'],
        ['4', '00:00:47,710 --> 00:00:49,220', 'じゃあ拭いていきますね'],
        ['5', '00:01:58,000 --> 00:01:59,720', 'こんな'],
        ['6', ...original[1].split('\n')],
      ]
    );
    assert.ok(recovered.endsWith('\n') && !recovered.endsWith('\n\n'), JSON.stringify(recovered.slice(-20)));
    // 다시 받아쓰기가 실패하거나 아무것도 못 찾으면 원래 SRT 그대로다.
    assert.strictEqual(
      await run(spoken, async () => {
        throw new Error('boom');
      }),
      untouched
    );
    assert.strictEqual(await run(spoken, async () => []), untouched);
    assert.ok(whole.startsWith('1\n'), whole);

    // 실제 ffmpeg로 구간을 잘라 받아쓰기(가짜)에 넘긴다. 20초 무음 WAV.
    const wav = path.join(root, 'a.wav');
    const header = Buffer.alloc(44);
    const dataBytes = 16000 * 2 * 20;
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + dataBytes, 4);
    header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(16000, 24);
    header.writeUInt32LE(32000, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(dataBytes, 40);
    fs.writeFileSync(wav, Buffer.concat([header, Buffer.alloc(dataBytes)]));
    // The cutting below runs the real ffmpeg; skipped where ffmpeg-static is not installed (CI, --ignore-scripts).
    const ffmpegReady = fs.existsSync(
      path.join(
        __dirname,
        '..',
        'node_modules',
        'ffmpeg-static',
        process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
      )
    );
    if (!ffmpegReady) console.log('[SkippedSpeechCheck] ffmpeg-static not installed: clip cutting not checked here');
    else {
      const gap = { start: 5000, end: 12000, speech: 4000 };
      const clipSrt = [
        '1\n00:00:00,000 --> 00:00:00,200\n앞 여유\n', // 4.7~4.9초: 구간 앞
        '2\n00:00:00,100 --> 00:00:01,000\n걸친 줄\n', // 4.8~5.7초 → 5.0초부터
        '3\n00:00:01,000 --> 00:00:02,000\n되찾은 줄\n', // 5.7~6.7초
        '4\n00:00:07,400 --> 00:00:07,600\n뒤 여유\n', // 12.1~12.3초: 구간 뒤
      ].join('\n');
      const clipSecs = [];
      sent.length = 0;
      let cues = await skippedSpeechChecker(async (clip, timeoutMs) => {
        clipSecs.push((fs.statSync(clip).size - 44) / 32000);
        assert.strictEqual(timeoutMs, 5 * 60 * 1000);
        return clipSrt;
      })(wav, [gap]);
      assert.deepStrictEqual(cues, [
        { startMs: 5000, endMs: 5700, text: '걸친 줄' },
        { startMs: 5700, endMs: 6700, text: '되찾은 줄' },
      ]);
      // 앞뒤 0.3초 여유: 7+0.6초
      assert.deepStrictEqual(
        clipSecs.map((s) => Math.round(s * 10) / 10),
        [7.6]
      );
      // 사용자 로그에는 시작 한 줄과 결과 한 줄만 남는다.
      assert.deepStrictEqual(logLines(), [
        '받아쓰기에서 빠진 말 1곳 다시 받아쓰는 중…\n',
        '빠진 말 다시 받아쓰기 완료: 2줄 되찾음 (1/1곳 확인)\n',
      ]);
      // 다시 받아쓰는 클립에는 본 받아쓰기가 감지한 언어를 넘긴다(없으면 null).
      const clipLanguages = [];
      const recordLanguage = async (_clip, _timeoutMs, language) => {
        clipLanguages.push(language);
        return clipSrt;
      };
      await skippedSpeechChecker(recordLanguage)(wav, [gap], 'ja');
      await skippedSpeechChecker(recordLanguage)(wav, [gap]);
      assert.deepStrictEqual(clipLanguages, ['ja', null]);
      const base = path.join(root, 'lang');
      fs.writeFileSync(base + '.json', JSON.stringify({ result: { language: 'en' }, transcription: spoken }));
      fs.writeFileSync(base + '.srt', '');
      let seenByRecover = 'not called';
      await applyTokenTightTiming(base, base + '.srt', log, null, async (_gaps, language) => {
        seenByRecover = language;
        return [];
      });
      assert.strictEqual(seenByRecover, 'en');
      // 받아쓰기 중 중지: 되찾지 않고 남은 구간도 건너뛴다.
      let clipCalls = 0;
      cues = await skippedSpeechChecker(async () => {
        clipCalls++;
        stop();
        throw new Error('Stopped by user');
      })(wav, [gap, gap]);
      resetStop();
      assert.deepStrictEqual([cues.length, clipCalls], [0, 1]);
      // 파일 하나에 20곳까지.
      clipCalls = 0;
      const capped = skippedSpeechChecker(async () => {
        clipCalls++;
        return clipSrt;
      });
      cues = await capped(wav, Array(21).fill(gap));
      assert.deepStrictEqual([clipCalls, cues.length], [20, 40]);
      assert.strictEqual((await capped(wav, [gap])).length, 0);
      // 다시 받아쓰는 데 쓴 시간이 파일 하나에 10분을 넘으면 남은 구간은 그대로 둔다. 클립 제한은 남은 시간과 5분 중 짧은 쪽.
      const realNow = Date.now;
      let clock = realNow();
      Date.now = () => clock;
      try {
        const timeouts = [];
        const slow = skippedSpeechChecker(async (_clip, timeoutMs) => {
          timeouts.push(timeoutMs);
          clock += 4 * 60 * 1000;
          return clipSrt;
        });
        cues = await slow(wav, [gap, gap, gap, gap]);
        assert.deepStrictEqual(timeouts, [5 * 60 * 1000, 5 * 60 * 1000, 2 * 60 * 1000]);
        assert.strictEqual(cues.length, 6);
        assert.strictEqual((await slow(wav, [gap])).length, 0);
      } finally {
        Date.now = realNow;
      }
    }
    // 클립 임시 폴더는 남지 않는다.
    assert.deepStrictEqual(
      // temp exists only once a clip was cut (not where ffmpeg is missing): no folder, no clips left.
      (fs.existsSync(path.join(__dirname, '..', 'temp'))
        ? fs.readdirSync(path.join(__dirname, '..', 'temp'))
        : []
      ).filter((n) => n.startsWith('gapcheck_')),
      []
    );
    console.log(
      '[SkippedSpeechCheck] speech whisper skipped is re-transcribed and merged, kept on failure/stop/limit (ok)'
    );
  } finally {
    require.cache[electronPath].exports = originalElectron;
    delete require.cache[servicePath];
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function runMergeSrtFilesKeepsRepeatsWithinChunk() {
  // VAD 스냅으로 "言ったらあり?" 시작이 05:40.69→05:41.60으로 늦어져 다음 "言ったらあり"(05:42.89)와
  // 1.3초 간격이 됐고, 병합 중복 제거가 뒤 대사를 지웠다. 같은 조각 안의 반복은 지우면 안 된다.
  const electronPath = require.resolve('electron');
  const servicePath = require.resolve('../src/main/services/transcription');
  const originalElectron = require.cache[electronPath].exports;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-merge-'));
  try {
    require.cache[electronPath].exports = { app: { getPath: () => root, isPackaged: false } };
    delete require.cache[servicePath];
    const { mergeSrtFiles } = require(servicePath);
    const cues = (srt) => srt.split(/\n\n+/).map((b) => b.split('\n').slice(1).join(' '));
    const chunk0 = [
      '1\n00:05:41,600 --> 00:05:42,340\n言ったらあり?',
      '2\n00:05:42,890 --> 00:05:43,710\n言ったらあり',
      '3\n00:22:31,810 --> 00:22:31,811\n笑',
      '4\n00:22:31,810 --> 00:22:32,810\n笑',
      '5\n00:30:01,000 --> 00:30:02,500\nじゃあ、これでお願いします',
    ].join('\n\n');
    // 30분 미만 파일(조각 하나)은 병합을 안 거치므로, 한 조각 안에서는 1ms 잔재만 빠지고 대사는 그대로여야 한다.
    assert.deepStrictEqual(cues(mergeSrtFiles([chunk0], [0])), [
      '00:05:41,600 --> 00:05:42,340 言ったらあり?',
      '00:05:42,890 --> 00:05:43,710 言ったらあり',
      '00:22:31,810 --> 00:22:32,810 笑',
      '00:30:01,000 --> 00:30:02,500 じゃあ、これでお願いします',
    ]);
    // 다음 조각(1800초 시작)이 5초 오버랩에서 같은 대사를 다시 인식하면 하나만 남긴다.
    const chunk1 = [
      '1\n00:00:01,200 --> 00:00:02,500\nじゃあ、これでお願いします',
      '2\n00:00:04,000 --> 00:00:05,000\nはい',
    ].join('\n\n');
    assert.deepStrictEqual(cues(mergeSrtFiles([chunk0, chunk1], [0, 1800])), [
      '00:05:41,600 --> 00:05:42,340 言ったらあり?',
      '00:05:42,890 --> 00:05:43,710 言ったらあり',
      '00:22:31,810 --> 00:22:32,810 笑',
      '00:30:01,000 --> 00:30:02,500 じゃあ、これでお願いします',
      '00:30:04,000 --> 00:30:05,000 はい',
    ]);
    console.log('[MergeSrtFiles] repeats inside a chunk kept, overlap duplicate across chunks removed (ok)');
  } finally {
    require.cache[electronPath].exports = originalElectron;
    delete require.cache[servicePath];
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function runMergeSrtFilesNoOverlapAcrossCut() {
  // 42분 파일 실측: 조각 1(0~1816.74초)의 마지막 큐 'じゃあしてるってことですか'가 30:10.65에서 시작해 30:15.20까지 늘어나
  // 조각 2(1811.74초 시작)의 첫 큐(30:13.14)와 겹쳤다. 두 큐는 서로 다른 대사다(조각 2 음성은 앞 대사가 끝난 뒤에 시작).
  const electronPath = require.resolve('electron');
  const servicePath = require.resolve('../src/main/services/transcription');
  const originalElectron = require.cache[electronPath].exports;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-merge-'));
  try {
    require.cache[electronPath].exports = { app: { getPath: () => root, isPackaged: false } };
    delete require.cache[servicePath];
    const { mergeSrtFiles } = require(servicePath);
    const cues = (srt) => srt.split(/\n\n+/).map((b) => b.split('\n').slice(1).join(' '));
    const startTimes = [0, 1811.74];
    const chunk0 = [
      '1\n00:30:10,050 --> 00:30:10,650\n割と',
      '2\n00:30:10,650 --> 00:30:15,200\nじゃあしてるってことですか',
    ].join('\n\n');
    const chunk1 = [
      '1\n00:00:01,400 --> 00:00:03,650\n彼氏さんとはじゃあしてるってことですね',
      '2\n00:00:04,030 --> 00:00:04,490\nそうですね',
    ].join('\n\n');
    assert.deepStrictEqual(cues(mergeSrtFiles([chunk0, chunk1], startTimes)), [
      '00:30:10,050 --> 00:30:10,650 割と',
      '00:30:10,650 --> 00:30:13,140 じゃあしてるってことですか',
      '00:30:13,140 --> 00:30:15,390 彼氏さんとはじゃあしてるってことですね',
      '00:30:15,770 --> 00:30:16,230 そうですね',
    ]);
    // 조각의 끝(다음 조각 시작 + 5초 = 30:16.74)을 넘는 큐는 거기서 자르고, 마지막 조각의 큐는 자르지 않는다.
    const runaway = '1\n00:30:12,000 --> 00:30:40,000\nはい';
    assert.deepStrictEqual(cues(mergeSrtFiles([runaway, '1\n00:00:30,000 --> 00:00:50,000\nええ'], startTimes)), [
      '00:30:12,000 --> 00:30:16,740 はい',
      '00:30:41,740 --> 00:31:01,740 ええ',
    ]);
    // 다음 큐가 같은 ms에 시작하면 앞 큐는 최소 길이 1ms로 남는다 (끝이 시작보다 앞서지 않게).
    assert.deepStrictEqual(
      cues(mergeSrtFiles(['1\n00:30:13,140 --> 00:30:15,000\nあ', '1\n00:00:01,400 --> 00:00:02,000\nい'], startTimes)),
      ['00:30:13,140 --> 00:30:13,141 あ', '00:30:13,140 --> 00:30:13,740 い']
    );
    // 1ms 잔재 큐가 다음 조각의 같은 대사로 교체돼도 큐 순서는 시작 시각순이고, 교체된 큐가 같은 시작의 이웃 때문에 1ms로 줄지 않는다.
    const residueChunk0 = [
      '1\n00:30:13,000 --> 00:30:13,001\nそうなんですか',
      '2\n00:30:13,000 --> 00:30:14,500\nはい',
    ].join('\n\n');
    const residueChunk1 = '1\n00:00:01,560 --> 00:00:03,000\nそうなんですか';
    const residueMerged = mergeSrtFiles([residueChunk0, residueChunk1], startTimes);
    assert.deepStrictEqual(cues(residueMerged), [
      '00:30:13,000 --> 00:30:13,300 はい',
      '00:30:13,300 --> 00:30:14,740 そうなんですか',
    ]);
    assert.deepStrictEqual(
      residueMerged.split(/\n\n+/).map((b) => b.split('\n')[0]),
      ['1', '2']
    );
    // 대조: 겹치지 않는 경계 큐는 그대로, 한 조각 안의 큐는 서로 겹쳐 있어도 건드리지 않는다.
    const plain0 = '1\n00:30:10,650 --> 00:30:12,000\nじゃあしてるってことですか';
    const plain1 = '1\n00:00:01,400 --> 00:00:03,650\n彼氏さんとは';
    assert.deepStrictEqual(cues(mergeSrtFiles([plain0, plain1], startTimes)), [
      '00:30:10,650 --> 00:30:12,000 じゃあしてるってことですか',
      '00:30:13,140 --> 00:30:15,390 彼氏さんとは',
    ]);
    const inside = ['1\n00:05:00,000 --> 00:05:03,000\nはい', '2\n00:05:02,000 --> 00:05:04,000\nええ'].join('\n\n');
    assert.deepStrictEqual(cues(mergeSrtFiles([inside, plain1], startTimes)), [
      '00:05:00,000 --> 00:05:03,000 はい',
      '00:05:02,000 --> 00:05:04,000 ええ',
      '00:30:13,140 --> 00:30:15,390 彼氏さんとは',
    ]);
    console.log('[MergeSrtFiles] no cue overlaps the next cue or runs past its piece across a cut (ok)');
  } finally {
    require.cache[electronPath].exports = originalElectron;
    delete require.cache[servicePath];
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function runSplitCutsAtQuietPoint() {
  // 길게 끌거나 반복되는 소리 한가운데서 자른 조각이 'あああ…上がった', '4点秒?'를 냈다. 조각은 30분 지점 근처에서
  // 가장 길게 조용한 곳의 가운데에서 시작해야 한다.
  const electronPath = require.resolve('electron');
  const servicePath = require.resolve('../src/main/services/transcription');
  const originalElectron = require.cache[electronPath].exports;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-split-'));
  try {
    require.cache[electronPath].exports = { app: { getPath: () => root, isPackaged: false } };
    delete require.cache[servicePath];
    const { mergeSrtFiles, quietestCutOffsetSec } = require(servicePath);
    // 10초 소리(16kHz): 3.0~4.0초은 작은 잡음, 7.0~7.3초은 완전 무음(더 조용하지만 0.5초보다 짧다).
    const pcm = Buffer.alloc(16000 * 10 * 2);
    for (let i = 0; i < 16000 * 10; i++) {
      const sec = i / 16000;
      const amp = sec >= 3 && sec < 4 ? 10 : sec >= 7 && sec < 7.3 ? 0 : 3000;
      pcm.writeInt16LE(Math.round(amp * Math.sin(i / 3)), i * 2);
    }
    assert.ok(Math.abs(quietestCutOffsetSec(pcm) - 3.5) < 0.05, String(quietestCutOffsetSec(pcm)));
    // 모두 무음이면 가운데, 0.5초보다 짧으면 찾지 않는다.
    assert.strictEqual(quietestCutOffsetSec(Buffer.alloc(16000 * 4 * 2)), 2);
    assert.strictEqual(quietestCutOffsetSec(Buffer.alloc(16000 * 0.4 * 2)), null);
    // 조각 시작이 소수점 초여도 병합 시각은 정수 ms다.
    const merged = mergeSrtFiles(['1\n00:00:01,000 --> 00:00:02,000\nあ'], [1827.04]);
    assert.ok(merged.includes('00:30:28,040 --> 00:30:29,040'), merged);
    console.log('[SplitCut] segments start at the longest quiet stretch near the 30-min mark (ok)');
  } finally {
    require.cache[electronPath].exports = originalElectron;
    delete require.cache[servicePath];
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// The install check runs `<cli> --help`: a missing file is not installed, a binary that starts (node) is.
const runWhisperInstallCheck = () => {
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-runtime-probe-'));
  const results = [
    hasWhisperRuntimeLibraries(path.join(emptyDir, 'missing-cli'), emptyDir),
    hasWhisperRuntimeLibraries(process.execPath, path.dirname(process.execPath)),
  ];
  fs.rmSync(emptyDir, { recursive: true, force: true });
  assert.deepStrictEqual(results, [false, true], 'missing CLI, then node --help');
};
// Hy-MT3 only, Q4 1.8B default first; every file pinned.
function runLocalModelCatalog() {
  const ids = Object.keys(localTranslator.MODELS);
  assert.deepStrictEqual(ids, [
    'mt3-1.8b',
    'mt3-1.8b-q8',
    'mt3-7b-q4',
    'mt3-7b-q6',
    'mt3-7b-q8',
    'mt3-30b-iq2',
    'mt3-30b-q4',
    'mt3-30b-q8',
  ]);
  assert.strictEqual(localTranslator.MODELS['mt3-1.8b'].file, 'Hy-MT3-1.8B-Q4_K_M.gguf');
  assert.deepStrictEqual(
    ['1.8b', '7b-q4', '7b', 'mt3-7b-q8', 'unknown', undefined].map(localTranslator.resolveModelId),
    ['mt3-1.8b', 'mt3-7b-q4', 'mt3-7b-q6', 'mt3-7b-q8', 'mt3-1.8b', 'mt3-1.8b'],
    'Hy-MT2 ids move to the matching Hy-MT3 model'
  );
  assert.strictEqual(localTranslator.DEFAULT_MODEL_ID, 'mt3-1.8b');
  for (const [id, m] of Object.entries(localTranslator.MODELS)) {
    assert.strictEqual(m.id, id);
    assert.match(m.revision, /^[0-9a-f]{40}$/, `${id}: revision must be a pinned commit`);
    assert.match(m.sha256, /^[0-9a-f]{64}$/, `${id}: sha256`);
    assert.ok(Number.isSafeInteger(m.sizeBytes) && m.sizeBytes > 1e9, `${id}: sizeBytes`);
    assert.ok(m.file.endsWith('.gguf') && m.displayName.startsWith('Hy-MT3'));
  }
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
  const select = html.slice(
    html.indexOf('id="localModelSelect"'),
    html.indexOf('</select>', html.indexOf('id="localModelSelect"'))
  );
  assert.deepStrictEqual(
    [...select.matchAll(/value="([^"]+)"/g)].map((match) => match[1]),
    ids,
    'dropdown follows the catalogue'
  );
  console.log('[LocalModelCatalog] Hy-MT3 only, Q4 1.8B default, Hy-MT2 ids migrated, every file pinned (ok)');
}

// Hy-MT2 files survive the automatic cleanup of unknown model files and go only when the user removes them.
function runHyMt2FilesKept() {
  const electronPath = require.resolve('electron');
  const originalElectron = require.cache[electronPath].exports;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-hy-mt2-'));
  const dir = path.join(root, 'models', 'translation');
  try {
    require.cache[electronPath].exports = { app: { getPath: () => root, isPackaged: false } };
    fs.mkdirSync(dir, { recursive: true });
    for (const name of ['Hy-MT2-1.8B-Q4_K_M.gguf', 'HY-MT2-7B-Q6_K.gguf', 'HY-MT1.5-1.8B-Q4_K_M.gguf'])
      fs.writeFileSync(path.join(dir, name), 'x');
    localTranslator.listModels();
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['HY-MT2-7B-Q6_K.gguf', 'Hy-MT2-1.8B-Q4_K_M.gguf']);
    assert.deepStrictEqual(
      localTranslator.findHyMt2Files().map((file) => file.sizeBytes),
      [1, 1]
    );
    localTranslator.deleteHyMt2Files();
    assert.deepStrictEqual(fs.readdirSync(dir), []);
    assert.deepStrictEqual(localTranslator.findHyMt2Files(), []);
    console.log('[HyMt2Files] kept by the automatic cleanup, removed on request (ok)');
  } finally {
    require.cache[electronPath].exports = originalElectron;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// The pre-download warning: below the recommended memory (10% margin for what cards and RAM report) it warns,
// unknown VRAM never warns, a mixture-of-experts model may put its VRAM shortfall in RAM, and a Mac's shared memory must hold the larger recommendation.
function runLocalModelHardwareFit() {
  const { judgeHardwareFit, MODELS } = localTranslator;
  const q4 = MODELS['mt3-7b-q4'].requirements; // 6 GB VRAM, 8 GB RAM
  const fit = (hardware) => judgeHardwareFit(q4, hardware);
  assert.deepStrictEqual(fit({ vramGB: 6, ramGB: 15.9 }), {
    needVramGB: 6,
    needRamGB: 8,
    vramGB: 6,
    ramGB: 15.9,
    lowVram: false,
    lowRam: false,
  });
  assert.strictEqual(fit({ vramGB: 5.8, ramGB: 7.4 }).lowVram, false, 'a 6 GB card reporting a little less is fine');
  assert.strictEqual(fit({ vramGB: 4, ramGB: 16 }).lowVram, true);
  assert.strictEqual(fit({ vramGB: null, ramGB: 16 }).lowVram, false, 'unknown VRAM is not a warning');
  assert.strictEqual(fit({ vramGB: 8, ramGB: 4 }).lowRam, true);
  // 30B-A3B (mixture of experts): a 6 GB card is fine when RAM also holds the 10 GB that does not fit in VRAM.
  const moe = (hardware) => judgeHardwareFit(MODELS['mt3-30b-iq2'].requirements, hardware);
  assert.strictEqual(moe({ vramGB: 6, ramGB: 64 }).lowVram, false);
  assert.deepStrictEqual(
    [moe({ vramGB: 6, ramGB: 16 }).lowVram, moe({ vramGB: 6, ramGB: 16 }).lowRam],
    [true, false],
    'MoE offload needs RAM beyond the recommendation'
  );
  const mac = judgeHardwareFit(MODELS['mt3-30b-q4'].requirements, { vramGB: null, ramGB: 24, unifiedMemory: true });
  assert.deepStrictEqual([mac.lowVram, mac.lowRam, mac.needRamGB], [false, true, 32]);
  const bigMac = judgeHardwareFit(MODELS['mt3-30b-q4'].requirements, { vramGB: null, ramGB: 64, unifiedMemory: true });
  assert.strictEqual(bigMac.lowRam, false);
  // node-llama-cpp's VRAM state: CUDA (no shared part), Vulkan on Windows (shared system memory added), Apple Silicon.
  const { gpuMemoryFromVramState } = localTranslator;
  const GiB = 1024 ** 3;
  assert.deepStrictEqual(gpuMemoryFromVramState({ total: 6 * GiB, unifiedSize: 0 }), {
    vramGB: 6,
    unifiedMemory: false,
  });
  assert.deepStrictEqual(gpuMemoryFromVramState({ total: 41 * GiB, unifiedSize: 35 * GiB }), {
    vramGB: 6,
    unifiedMemory: false,
  });
  assert.deepStrictEqual(gpuMemoryFromVramState({ total: 21 * GiB, unifiedSize: 21 * GiB }), {
    vramGB: null,
    unifiedMemory: true,
  });
  assert.strictEqual(gpuMemoryFromVramState({ total: 0, unifiedSize: 0 }), null);
  console.log(
    '[LocalModelHardwareFit] warns below recommended VRAM/RAM, not on unknown VRAM, MoE offload, Mac shared memory, Vulkan shared VRAM (ok)'
  );
}

// Vulkan reports shared system memory as VRAM: a discrete card is capped at its own free memory, an integrated one is not.
async function runVulkanVramCap() {
  const GiB = 1024 ** 3;
  const llama = (gpu, state) => ({
    gpu,
    vramPaddingSize: 0.25 * GiB,
    caps: [],
    getVramState: async () => state,
    async setVramCap(bytes) {
      this.caps.push(bytes);
    },
  });
  const discrete = llama('vulkan', { total: 41 * GiB, used: 2.5 * GiB, unifiedSize: 35 * GiB });
  await localTranslator.capVramToMeasuredFree(discrete);
  assert.deepStrictEqual(discrete.caps, [6 * GiB - 2.5 * GiB - 0.08 * 6 * GiB], 'own 6 GB - 2.5 GB used - 8% padding');
  const integrated = llama('vulkan', { total: 16 * GiB, used: 1 * GiB, unifiedSize: 15.5 * GiB });
  await localTranslator.capVramToMeasuredFree(integrated);
  assert.deepStrictEqual(integrated.caps, []);
  const plain = llama('vulkan', { total: 8 * GiB, used: 1 * GiB, unifiedSize: 0 });
  await localTranslator.capVramToMeasuredFree(plain);
  assert.deepStrictEqual(plain.caps, [], 'no shared part reported: keep the estimate');
  console.log(
    '[VulkanVramCap] discrete card capped at its own free memory, integrated GPU and plain report untouched (ok)'
  );
}

async function runModelResumeDiskSpace() {
  const axios = require('axios');
  const electronPath = require.resolve('electron');
  const originalElectron = require.cache[electronPath].exports;
  const originalAdapter = axios.defaults.adapter;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-model-integrity-'));
  const model = localTranslator.MODELS[localTranslator.DEFAULT_MODEL_ID];
  const originalMeta = { ...model };
  const valid = Buffer.from('verified-model-fixture');
  const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
  const response = (body) => {
    const data = new PassThrough();
    process.nextTick(() => data.end(body));
    return { status: 200, statusText: 'OK', headers: {}, config: {}, data };
  };

  try {
    require.cache[electronPath].exports = { app: { getPath: () => root } };
    Object.assign(model, { sizeBytes: valid.length, sha256: digest(valid) });
    const dest = localTranslator.getModelPath(model.id);
    const tmp = `${dest}.tmp`;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, 'existing-model');

    axios.defaults.adapter = async () => response(valid);
    model.sha256 = '0'.repeat(64);
    await assert.rejects(() => localTranslator.downloadModel(null), /SHA-256 verification failed/);
    assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'existing-model', 'digest failure must preserve prior model');
    assert.strictEqual(fs.existsSync(tmp), false, 'wrong-digest partial must be removed');

    model.sha256 = digest(valid);
    axios.defaults.adapter = async () => response(valid.subarray(0, valid.length - 1));
    await assert.rejects(() => localTranslator.downloadModel(null), /download incomplete/);
    assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'existing-model', 'truncation must preserve prior model');

    const controller = new AbortController();
    axios.defaults.adapter = async () => {
      const data = new PassThrough();
      process.nextTick(() => {
        data.write(valid.subarray(0, 4));
        controller.abort(new Error('ABORTED: fixture cancel'));
      });
      return { status: 200, statusText: 'OK', headers: {}, config: {}, data };
    };
    await assert.rejects(() => localTranslator.downloadModel(null, controller.signal), /ABORTED|cancel/i);
    assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'existing-model', 'cancellation must preserve prior model');

    fs.rmSync(tmp, { force: true });
    axios.defaults.adapter = async (config) => {
      assert.ok(config.url.includes(`/resolve/${model.revision}/`), 'model URL must pin the catalog revision');
      return response(valid);
    };
    await localTranslator.downloadModel(null);
    assert.deepStrictEqual(fs.readFileSync(dest), valid, 'verified fixture must atomically replace prior model');
    await localTranslator.ensureModelIntegrity(model.id);
    assert.strictEqual(localTranslator.isModelInstalled(model.id), true, 'installed status requires exact size');
    // The check is remembered across restarts (size, time and pinned hash), so a new session does not read the whole
    // file again; any change to the file or to the pinned hash makes the note worthless.
    const noted = JSON.parse(fs.readFileSync(path.join(root, 'verified-translation-models.json'), 'utf8'))[dest];
    const destStat = fs.statSync(dest);
    assert.strictEqual(noted, `${destStat.size}:${destStat.mtimeMs}:${model.sha256}`);
    fs.truncateSync(dest, valid.length - 1);
    assert.strictEqual(localTranslator.isModelInstalled(model.id), false, 'truncated model must not be installed');
    // Same size, wrong content: installed by size, so only the load-time hash can catch it.
    fs.writeFileSync(dest, Buffer.alloc(valid.length, 0x78));
    assert.strictEqual(localTranslator.isModelInstalled(model.id), true);
    const stop = new AbortController();
    stop.abort(new Error('ABORTED: fixture stop'));
    await assert.rejects(() => localTranslator.ensureModelIntegrity(model.id, stop.signal), /ABORTED: fixture stop/);
    assert.ok(fs.existsSync(dest), 'a stopped hash must not judge or remove the file');
    await assert.rejects(() => localTranslator.ensureModelIntegrity(model.id), /LOCAL_MODEL_INTEGRITY/);
    assert.strictEqual(fs.existsSync(dest), false, 'a corrupt model is removed so the next run downloads it again');
    assert.strictEqual(localTranslator.isModelInstalled(model.id), false);
    console.log(
      '[LocalModelIntegrity] pinned URL, digest, truncation, cancel, corrupt-file removal, and prior-file preservation (ok)'
    );
  } finally {
    Object.assign(model, originalMeta);
    axios.defaults.adapter = originalAdapter;
    require.cache[electronPath].exports = originalElectron;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function runRendererCspMeta() {
  // file:// 로드에서도 CSP가 걸리도록 index.html meta가 window.js 헤더와 같은 정책이어야 한다.
  const windowSource = fs.readFileSync(path.join(__dirname, '../src/main/window.js'), 'utf8');
  const header = windowSource
    .match(/const csp = \[([\s\S]*?)\]\.join/)[1]
    .match(/"([^"]+)"/g)
    .map((d) => d.slice(1, -1));
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  const meta = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)[1].split('; ');
  assert.deepStrictEqual(
    meta,
    header.filter((directive) => !directive.startsWith('frame-ancestors')),
    'renderer meta CSP must match the header CSP'
  );
  console.log('[RendererCSP] index.html meta CSP matches the window.js header policy (ok)');
}

async function runGgmlInstalledCheckHashes() {
  // 크기만 같은 파일(예: 공용 폴더에 미리 심은 0바이트 채움)을 설치 완료로 받으면 안 된다.
  const axios = require('axios');
  const electronPath = require.resolve('electron');
  const servicePath = require.resolve('../src/main/services/transcription');
  const originalElectron = require.cache[electronPath].exports;
  const originalAdapter = axios.defaults.adapter;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-ggml-installed-'));
  try {
    require.cache[electronPath].exports = { app: { getPath: () => root, isPackaged: false } };
    delete require.cache[servicePath];
    const transcription = require(servicePath);
    const target = path.join(transcription.getGgmlModelsDir(), 'ggml-tiny.bin');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '');
    fs.truncateSync(target, 77691713);
    let requested = 0;
    axios.defaults.adapter = async () => {
      requested++;
      throw Object.assign(new Error('fixture offline'), { response: { status: 404 } });
    };
    const result = await transcription.downloadModel('tiny');
    assert.strictEqual(result.success, false, 'same-size file with the wrong SHA-256 must not count as installed');
    assert.ok(requested > 0, 'wrong-hash model must trigger a verified re-download');
    const outside = path.join(root, 'outside.bin');
    fs.writeFileSync(outside, 'keep');
    assert.strictEqual(transcription.deleteWhisperModel('../outside').success, false, 'unknown names must be rejected');
    assert.strictEqual(fs.existsSync(outside), true, 'traversal name must not delete files outside _models');
    console.log('[GgmlInstalledCheck] same-size wrong-hash model is re-downloaded, not trusted (ok)');
  } finally {
    axios.defaults.adapter = originalAdapter;
    require.cache[electronPath].exports = originalElectron;
    delete require.cache[servicePath];
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function runNonAsciiWindowsModelsDir() {
  // 비ASCII 계정은 C:\Users\Public(다른 사용자도 수정 가능) 대신 같은 userData의 8.3 경로나
  // 소유자·ACL을 확인한 사용자별 폴더를 써야 한다. 찾는 동안 main 스레드를 막지 않고, 찾은 경로는 저장한다.
  const childProcess = require('child_process');
  const electronPath = require.resolve('electron');
  const servicePath = require.resolve('../src/main/services/transcription');
  const originalElectron = require.cache[electronPath].exports;
  const originalExecFile = childProcess.execFile;
  const originalExecFileSync = childProcess.execFileSync;
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-nonascii-'));
  const userData = path.join(root, '홍길동', 'AppData', 'Roaming', 'Cueaxis');
  const shortDir = path.join(root, 'HONG~1');
  const restrictedDir = path.join(root, 'Cueaxis-S-1-5-21-1');
  fs.mkdirSync(shortDir);
  fs.mkdirSync(restrictedDir);
  const modelsDirWith = async (fake) => {
    const calls = [];
    childProcess.execFileSync = () => assert.fail('path lookup must not block the main thread');
    childProcess.execFile = (file, args, options, callback) => {
      const call = { file, args, options, input: '' };
      calls.push(call);
      setImmediate(() => {
        try {
          callback(null, fake(path.basename(file).toLowerCase(), call));
        } catch (error) {
          callback(error, '');
        }
      });
      return { stdin: { end: (input) => (call.input = input) } };
    };
    delete require.cache[servicePath];
    const transcription = require(servicePath);
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    try {
      await transcription.checkModelStatus();
      return { dir: transcription.getGgmlModelsDir(), again: transcription.getGgmlModelsDir(), calls };
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  };
  const fail = () => {
    throw new Error('not available');
  };
  try {
    require.cache[electronPath].exports = { app: { getPath: () => userData, isPackaged: false } };
    const fresh = () => fs.rmSync(path.dirname(path.dirname(userData)), { recursive: true, force: true });
    const ready = () => fs.mkdirSync(userData, { recursive: true });

    ready();
    const short = await modelsDirWith((file) => (file.startsWith('cmd') ? `${shortDir}\r\n` : fail()));
    assert.strictEqual(
      short.dir,
      path.join(shortDir, 'models', 'speech', 'whisper'),
      '8.3 short path of userData must be preferred'
    );
    assert.strictEqual(short.again, short.dir);
    assert.strictEqual(short.calls.length, 1, 'the resolved directory must be cached for the session');
    assert.strictEqual(short.calls[0].options.env.WST_DIR, userData, 'the path must reach cmd only through the env');
    assert.ok(!short.calls[0].args[0].includes(userData), 'the path must never be spliced into the cmd line');
    const relaunch = await modelsDirWith(fail);
    assert.strictEqual(relaunch.dir, short.dir, 'the saved directory is reused after a restart');
    assert.strictEqual(relaunch.calls.length, 0, 'a saved directory needs no cmd/PowerShell run');

    fresh();
    ready();
    const restricted = await modelsDirWith((file) =>
      file.startsWith('cmd') ? `${root}\\??????\r\n` : `${restrictedDir}\r\n`
    );
    assert.strictEqual(
      restricted.dir,
      path.join(restrictedDir, 'models', 'speech', 'whisper'),
      'without 8.3 names use the verified folder'
    );
    const ps = restricted.calls[1];
    assert.ok(!/EncodedCommand/i.test(ps.args[0]), 'no -EncodedCommand');
    assert.match(ps.args[0], /-Command -$/, 'the script comes from stdin');
    assert.match(ps.input, /^try \{[\s\S]*\} catch \{ exit 1 \}\n$/, 'any failed step must withhold the folder');
    assert.ok(!ps.input.trim().includes('\n'), 'stdin runs line by line, so the script must be one line');
    assert.match(ps.input, /GetOwner[\s\S]*exit 3/, 'a folder owned by someone else must be rejected');
    assert.match(
      ps.input,
      /SetAccessRuleProtection\(\$true, \$false\)/,
      'inherited INTERACTIVE write access must be removed'
    );

    fresh();
    ready();
    const none = await modelsDirWith(fail);
    assert.strictEqual(
      none.dir,
      path.join(userData, 'models', 'speech', 'whisper'),
      'no ASCII per-user folder keeps the own userData'
    );
    assert.ok(!/Public/i.test(none.dir));
    assert.ok(!fs.existsSync(path.join(userData, 'ascii-user-data-dir.json')), 'a failed lookup is not saved');
    console.log(
      '[NonAsciiModelsDir] async lookup: short path, then owner-checked folder via stdin, saved for the next launch (ok)'
    );
  } finally {
    childProcess.execFile = originalExecFile;
    childProcess.execFileSync = originalExecFileSync;
    Object.defineProperty(process, 'platform', platform);
    require.cache[electronPath].exports = originalElectron;
    delete require.cache[servicePath];
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function runLegacyPublicModelMigration() {
  // 2.5.2가 비ASCII 계정용으로 C:\Users\Public\WhisperSubTranslate\_models에 둔 모델: 상태에서 설치됨으로 보이고,
  // 첫 사용 때 비동기로 복사하면서 해시가 맞을 때만 쓰고, Stop이면 부분 파일을 지우고, 예전 사본은 남긴다.
  if (process.platform === 'win32') {
    // On a real Windows host the legacy path is the machine's shared C:\Users\Public folder; never touch it.
    console.log('[LegacyPublicModels] skipped on a Windows host (runs on Linux with a simulated win32 path)');
    return;
  }
  const axios = require('axios');
  const crypto = require('crypto');
  const electronPath = require.resolve('electron');
  const servicePath = require.resolve('../src/main/services/transcription');
  const originalElectron = require.cache[electronPath].exports;
  const originalAdapter = axios.defaults.adapter;
  const originalCreateHash = crypto.createHash;
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const cwd = process.cwd();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-legacy-models-'));
  const tinySha = 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21';
  let digest = tinySha;
  const sent = [];
  let onSend = () => {};
  const launch = () => {
    delete require.cache[servicePath];
    const transcription = require(servicePath);
    transcription.setMainWindow({
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        send: (channel, payload) => {
          sent.push([channel, payload]);
          onSend(channel, payload);
        },
      },
    });
    return transcription;
  };
  try {
    process.chdir(root); // the Windows legacy path is a relative name on Linux, so it lands in root
    const legacyDir = path.join(root, 'C:\\Users\\Public\\WhisperSubTranslate\\_models');
    const legacy = path.join(legacyDir, 'ggml-tiny.bin');
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(legacy, '');
    fs.truncateSync(legacy, 77691713);
    const userData = path.join(root, 'ud');
    require.cache[electronPath].exports = { app: { getPath: () => userData, isPackaged: false } };
    crypto.createHash = (algorithm) => {
      const real = originalCreateHash(algorithm);
      return algorithm === 'sha256' ? { update: (chunk) => real.update(chunk), digest: () => digest } : real;
    };
    let requested = 0;
    axios.defaults.adapter = async () => {
      requested++;
      throw Object.assign(new Error('fixture offline'), { response: { status: 404 } });
    };
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    let transcription = launch();
    const target = path.join(transcription.getGgmlModelsDir(), 'ggml-tiny.bin');
    assert.strictEqual((await transcription.checkModelStatus()).tiny, true, 'a 2.5.2 legacy model counts as installed');

    // Stop while copying removes the partial file and keeps the legacy copy.
    onSend = (channel, payload) =>
      channel === 'whisper-model-progress' && payload.percent >= 1 && transcription.cancelDownloads();
    assert.deepStrictEqual(await transcription.downloadModel('tiny'), { success: false, error: 'cancelled' });
    onSend = () => {};
    assert.ok(!fs.existsSync(`${target}.partial`) && !fs.existsSync(target), 'Stop removes the partial copy');
    assert.strictEqual(requested, 0);

    // Wrong bytes: not used, legacy kept, no longer reported installed, real download attempted.
    digest = 'f'.repeat(64);
    transcription = launch();
    assert.strictEqual((await transcription.downloadModel('tiny')).success, false);
    assert.ok(requested > 0 && !fs.existsSync(target) && fs.existsSync(legacy));
    assert.strictEqual(
      (await transcription.checkModelStatus()).tiny,
      undefined,
      'a rejected copy is not offered again'
    );

    // Verified copy: async with progress, legacy kept, and the next launch uses the private copy.
    digest = tinySha;
    requested = 0;
    sent.length = 0;
    transcription = launch();
    assert.deepStrictEqual(await transcription.downloadModel('tiny'), { success: true });
    assert.ok(fs.existsSync(target) && fs.existsSync(legacy), 'copied into the private folder; legacy copy left');
    assert.strictEqual(requested, 0, 'a verified legacy copy needs no download');
    assert.ok(sent.some(([channel, p]) => channel === 'whisper-model-progress' && p.percent === 100));
    assert.ok(
      sent.some(([channel, p]) => channel === 'output-update' && /Public.*ggml-tiny\.bin; you can delete/.test(p))
    );
    console.log(
      '[LegacyPublicModels] 2.5.2 Public models: listed, copied async with hash and progress, Stop cleans up (ok)'
    );
  } finally {
    process.chdir(cwd);
    Object.defineProperty(process, 'platform', platform);
    crypto.createHash = originalCreateHash;
    axios.defaults.adapter = originalAdapter;
    require.cache[electronPath].exports = originalElectron;
    delete require.cache[servicePath];
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function runVerifiedHashPersists() {
  // 3GB 싱크 모델을 앱을 켤 때마다 다시 해시하지 않도록, 검증 결과(size:mtime:sha256)는 재시작 뒤에도 쓴다.
  const electronPath = require.resolve('electron');
  const servicePath = require.resolve('../src/main/services/transcription');
  const downloaderPath = require.resolve('../src/main/services/verified-downloader');
  const originalElectron = require.cache[electronPath].exports;
  require(downloaderPath);
  const downloader = require.cache[downloaderPath].exports;
  const originalSha = downloader.sha256File;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-verified-'));
  const tinySha = 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21';
  let hashed = 0;
  const launch = () => {
    delete require.cache[servicePath];
    return require(servicePath);
  };
  try {
    require.cache[electronPath].exports = { app: { getPath: () => root, isPackaged: false } };
    require.cache[downloaderPath].exports = {
      ...downloader,
      sha256File: async () => {
        hashed++;
        return tinySha;
      },
    };
    let transcription = launch();
    const target = path.join(transcription.getGgmlModelsDir(), 'ggml-tiny.bin');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '');
    fs.truncateSync(target, 77691713);
    assert.deepStrictEqual(await transcription.downloadModel('tiny'), { success: true });
    assert.strictEqual(hashed, 1);
    transcription = launch(); // next app launch
    assert.deepStrictEqual(await transcription.downloadModel('tiny'), { success: true });
    assert.strictEqual(hashed, 1, 'a verified file is not hashed again after a restart');
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(target, later, later);
    transcription = launch();
    assert.deepStrictEqual(await transcription.downloadModel('tiny'), { success: true });
    assert.strictEqual(hashed, 2, 'a changed file is hashed again');
    console.log('[VerifiedHashPersists] verified model hashes survive a restart; changed files are re-hashed (ok)');
  } finally {
    require.cache[downloaderPath].exports = { ...downloader, sha256File: originalSha };
    require.cache[electronPath].exports = originalElectron;
    delete require.cache[servicePath];
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function runSyncModelInstalledCheckHashes() {
  // 싱크 모델도 Whisper처럼 크기만 맞는 파일을 설치 완료로 보지 않고, 해시는 취소로 멈춘다.
  const axios = require('axios');
  const electronPath = require.resolve('electron');
  const servicePath = require.resolve('../src/main/services/transcription');
  const originalElectron = require.cache[electronPath].exports;
  const originalAdapter = axios.defaults.adapter;
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-sync-installed-'));
  try {
    require.cache[electronPath].exports = { app: { getPath: () => root, isPackaged: false } };
    delete require.cache[servicePath];
    const transcription = require(servicePath);
    const fwRoot = path.join(root, 'models', 'speech', 'sync');
    const exe = path.join(fwRoot, 'engine', 'Faster-Whisper-XXL', 'faster-whisper-xxl.exe');
    const modelDir = path.join(fwRoot, 'models', 'faster-whisper-large-v2');
    fs.mkdirSync(path.dirname(exe), { recursive: true });
    fs.writeFileSync(exe, '');
    fs.mkdirSync(modelDir, { recursive: true });
    fs.writeFileSync(path.join(modelDir, 'config.json'), Buffer.alloc(2796, 0x20));
    fs.writeFileSync(path.join(modelDir, 'model.bin'), '');
    fs.truncateSync(path.join(modelDir, 'model.bin'), 3086912962);
    const requested = [];
    axios.defaults.adapter = async (config) => {
      requested.push(config.url);
      throw Object.assign(new Error('fixture offline'), { response: { status: 404 } });
    };
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    const result = await transcription.downloadSyncEngine();
    assert.strictEqual(
      result.success,
      false,
      'same-size config.json with the wrong SHA-256 must not count as installed'
    );
    assert.ok(
      requested.some((url) => url.endsWith('/config.json')),
      'wrong-hash sync file must be downloaded again'
    );
    Object.defineProperty(process, 'platform', platform);

    // Stop(cancelDownloads)이 설치 확인 해시도 끊는지: 같은 크기 tiny 모델을 해시하는 도중 취소한다.
    requested.length = 0;
    const tiny = path.join(transcription.getGgmlModelsDir(), 'ggml-tiny.bin');
    fs.mkdirSync(path.dirname(tiny), { recursive: true });
    fs.writeFileSync(tiny, '');
    fs.truncateSync(tiny, 77691713);
    const pending = transcription.downloadModel('tiny');
    transcription.cancelDownloads();
    assert.deepStrictEqual(await pending, { success: false, error: 'cancelled' }, 'Stop must end the hash check');
    assert.strictEqual(requested.length, 0, 'a cancelled hash check must not start a download');
    console.log('[SyncModelInstalledCheck] wrong-hash sync file is re-downloaded; Stop aborts the hash (ok)');
  } finally {
    Object.defineProperty(process, 'platform', platform);
    axios.defaults.adapter = originalAdapter;
    require.cache[electronPath].exports = originalElectron;
    delete require.cache[servicePath];
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function runModelDownloadAbort() {
  // Covered by runModelResumeDiskSpace's deterministic cancellation fixture.
}

async function runLocalTranslationGuards() {
  assert.strictEqual(localTranslator.looksUntranslated('Hola mundo!', 'Hola mundo.', 'en'), true);
  assert.strictEqual(localTranslator.looksUntranslated('Hello world', 'Hola mundo', 'en'), false);
  assert.strictEqual(localTranslator.looksUntranslated('こんにちは', 'こんにちは', 'en'), true);
  assert.strictEqual(localTranslator.isEffectivelySameText('Original: Hola mundo', 'Hola mundo', 1), true);

  // HIGH 1 — 고유명사/숫자 자막은 echo 오탐하지 않는다 (클라우드 폴백 비용 방지).
  assert.strictEqual(localTranslator.looksUntranslated('Episode 7', 'Episode 7', 'ko'), false);
  assert.strictEqual(localTranslator.looksUntranslated('John Smith Tokyo', 'John Smith Tokyo', 'ko'), false);
  assert.strictEqual(localTranslator.looksUntranslated('123', '123', 'ko'), false);
  assert.strictEqual(localTranslator.looksUntranslated('안녕하세요', 'Hello', 'ko'), false);
  // 진짜 echo는 여전히 잡는다.
  assert.strictEqual(localTranslator.looksUntranslated('Hello there', 'Hello there', 'ko'), true);
  assert.strictEqual(localTranslator.isEffectivelySameText('Hi', 'Hi'), false, '2자 이하 스킵 (기존 동작 유지)');

  const waitForAbort = (signal) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  await assert.rejects(() => localTranslator.withTimeout(waitForAbort, 20), /LOCAL_TIMEOUT/);

  const parent = new AbortController();
  const aborted = localTranslator.withTimeout(waitForAbort, 1000, parent.signal);
  parent.abort(new Error('ABORTED: test'));
  await assert.rejects(() => aborted, /ABORTED/);

  const originalBatch = localTranslator.translateLocalBatch;
  let behavior = 'ok';
  let requestedConcurrency;
  let closed = 0;
  let calls = 0;
  localTranslator.translateLocalBatch = async function* (texts, _lang, _device, _model, concurrency) {
    requestedConcurrency = concurrency;
    try {
      for (let index = 0; index < texts.length; index++) {
        calls++;
        if (behavior === 'timeout') throw new Error('LOCAL_TIMEOUT: test');
        yield behavior === 'echo'
          ? { index, error: new Error('LOCAL_UNTRANSLATED: test') }
          : { index, translation: `translated ${texts[index]}` };
      }
    } finally {
      closed++;
    }
  };
  try {
    const local = new EnhancedSubtitleTranslator();
    local.apiKeys.batchTranslation = true;
    local.localProcessingMode = 'sequential';
    local.translateAuto = async () => {
      throw new Error('local mode must never use the online fallback path');
    };
    await local.translateBatch(['one', 'two', 'three'], 'local', 'en');
    assert.strictEqual(requestedConcurrency, 1, 'explicit sequential comparison reaches the engine');
    assert.strictEqual(closed, 1);
    local.localProcessingMode = 'auto';
    await local.translateBatch(['one', 'two'], 'local', 'en');
    assert.strictEqual(requestedConcurrency, undefined, 'automatic mode delegates its safe limit to the engine');
    assert.strictEqual(local.hydrateApiConfig({ localProcessingMode: 'sequential' }).localProcessingMode, 'sequential');
    assert.strictEqual(local.hydrateApiConfig({ localProcessingMode: 'invalid' }).localProcessingMode, 'sequential');
    assert.strictEqual(local.hydrateApiConfig({}).localProcessingMode, 'sequential');
    assert.strictEqual(local.hydrateApiConfig({ localProcessingMode: 'auto' }).localProcessingMode, 'auto');

    behavior = 'timeout';
    await assert.rejects(() => local.translateBatch(['one', 'two'], 'local', 'en'), /LOCAL_TIMEOUT/);
    behavior = 'echo';
    calls = 0;
    await assert.rejects(
      () => local.translateBatch(['one', 'two', 'three', 'four', 'five', 'six'], 'local', 'en'),
      /TRANSLATION_PASSTHROUGH/
    );
    assert.strictEqual(calls, 5, 'stop consuming repeated echoes before the whole file');
    assert.strictEqual(closed, 4, 'early failure closes the iterator and releases its lock');
    behavior = 'ok';
    await assert.rejects(
      () =>
        local.translateBatch(['one', 'two'], 'local', 'en', null, () => {
          throw new Error('progress failure');
        }),
      /progress failure/
    );
    assert.strictEqual(closed, 5, 'a failing consumer must close the engine iterator');
  } finally {
    localTranslator.translateLocalBatch = originalBatch;
  }

  const makeSrt = (texts) =>
    texts
      .map(
        (text, i) =>
          `${i + 1}\n00:00:${String(i).padStart(2, '0')},000 --> 00:00:${String(i + 1).padStart(2, '0')},000\n${text}`
      )
      .join('\n\n');

  const exactEcho = new EnhancedSubtitleTranslator();
  exactEcho.translateBatch = async (texts) => texts;
  await assert.rejects(
    () => exactEcho.translateSRTContent(makeSrt(Array(4).fill('Hola mundo')), 'local', 'en'),
    /TRANSLATION_PASSTHROUGH/
  );

  const normalizedGuard = new EnhancedSubtitleTranslator();
  normalizedGuard.translateBatch = async (texts) => texts.map((text) => `${text}!!!`);
  await assert.rejects(
    () => normalizedGuard.translateSRTContent(makeSrt(Array(4).fill('Hola mundo')), 'local', 'en'),
    /TRANSLATION_PASSTHROUGH/
  );

  const mostlyUntranslated = new EnhancedSubtitleTranslator();
  mostlyUntranslated.translateBatch = async (texts) =>
    texts.map((text, index) => (index === 4 ? 'Translated line' : text));
  await assert.rejects(
    () => mostlyUntranslated.translateSRTContent(makeSrt(Array(5).fill('Hola mundo')), 'local', 'en'),
    /TRANSLATION_PASSTHROUGH/
  );

  const labeledEcho = new EnhancedSubtitleTranslator();
  labeledEcho.translateBatch = async (texts) => texts.map((text) => `Original: ${text}`);
  await assert.rejects(
    () => labeledEcho.translateSRTContent(makeSrt(['Hola mundo']), 'local', 'en'),
    /TRANSLATION_PASSTHROUGH/
  );

  const validWithName = new EnhancedSubtitleTranslator();
  validWithName.translateBatch = async () => ['Christopher', 'Hello', 'Good morning', 'Thank you', 'Goodbye'];
  const validOutput = await validWithName.translateSRTContent(
    makeSrt(['Christopher', 'Hola', 'Buenos días', 'Gracias', 'Adiós']),
    'local',
    'en'
  );
  assert.ok(validOutput.includes('Christopher') && validOutput.includes('Goodbye'));

  const onlineProperName = new EnhancedSubtitleTranslator();
  // 고유명사 'Christopher'가 원문 유지로 남아도 나머지 줄이 번역되면
  // PASSTHROUGH가 아니다 (이름 보존은 정상 동작).
  onlineProperName.translateBatch = async (_texts) => ['Christopher', 'Hello', 'Good morning', 'Thank you', 'Goodbye'];
  const onlineProperNameOutput = await onlineProperName.translateSRTContent(
    makeSrt(['Christopher', 'Hola', 'Buenos días', 'Gracias', 'Adiós']),
    'chatgpt',
    'en'
  );
  assert.ok(onlineProperNameOutput.includes('Christopher'));
  assert.ok(onlineProperNameOutput.includes('Hello'));

  const onlinePassthrough = new EnhancedSubtitleTranslator();
  onlinePassthrough.translateBatch = async (texts) => texts;
  await assert.rejects(
    () => onlinePassthrough.translateSRTContent(makeSrt(Array(5).fill('Hola mundo')), 'chatgpt', 'en'),
    /TRANSLATION_PASSTHROUGH/
  );
}

async function runMyMemoryErrorPhrase() {
  // 이슈 #42: MyMemory는 실패해도 HTTP 200 + 에러 문구를 translatedText로 돌려준다.
  // 이 문구가 번역 결과로 반환되어 자막 파일에 기록되지 않아야 한다.
  const MyMemoryTranslator = require('../src/main/services/mymemory-translator');
  const axios = require('axios');
  const originalGet = axios.get;
  const mem = new MyMemoryTranslator();
  mem.maxRetries = 2; // 테스트 시간 단축
  axios.get = async () => ({
    data: {
      responseData: { translatedText: 'PLEASE SELECT TWO DISTINCT LANGUAGES' },
      responseStatus: 200,
    },
  });
  try {
    await assert.rejects(
      () => mem.translate('こんにちは', 'ja', 'en'),
      /error message instead of a translation|quota exceeded/
    );
    console.log('[MyMemory] error phrase not returned as translation (ok)');
  } finally {
    axios.get = originalGet;
  }
}

async function runMyMemoryCombined403Classification() {
  const MyMemoryTranslator = require('../src/main/services/mymemory-translator');
  const axios = require('axios');
  const originalGet = axios.get;
  try {
    const permanent = new MyMemoryTranslator();
    permanent.maxRetries = 2;
    let permanentRequests = 0;
    axios.get = async () => {
      permanentRequests++;
      return {
        data: {
          responseData: { translatedText: 'PLEASE SELECT TWO DISTINCT LANGUAGES' },
          responseStatus: 403,
        },
      };
    };
    await assert.rejects(
      () => permanent.translate('こんにちは', 'ja', 'ja'),
      /permanent, not retried/,
      'known invalid-language text must win over a combined responseStatus 403'
    );
    assert.strictEqual(permanentRequests, 1, 'combined permanent 403 must not retry the provider');
    assert.strictEqual(permanent.emailIndex, 1, 'combined permanent 403 must not rotate quota identities');

    const quota = new MyMemoryTranslator();
    quota.maxRetries = 1;
    let quotaRequests = 0;
    axios.get = async () => {
      quotaRequests++;
      return {
        data: {
          responseData: { translatedText: 'REQUEST LIMIT REACHED' },
          responseStatus: 403,
        },
      };
    };
    await assert.rejects(
      () => quota.translate('hello', 'en', 'ko'),
      /daily quota exceeded/,
      'genuine responseStatus 403 must remain classified as quota'
    );
    assert.strictEqual(quotaRequests, 1);
    assert.strictEqual(quota.emailIndex, 2, 'genuine responseStatus 403 must still rotate quota identities');
    console.log('[MyMemory403] permanent phrase precedes quota rotation; genuine quota remains quota (ok)');
  } finally {
    axios.get = originalGet;
  }
}

async function runRetryOn429Case() {
  // 이슈 #43: deepl-node는 'Too many requests'(소문자 m)를 던진다.
  // 대소문자와 무관하게 429로 인식해 재시도하지 않아야 한다.
  const translator = new EnhancedSubtitleTranslator();
  let calls = 0;
  const fn = async () => {
    calls++;
    throw new Error('Too many requests, DeepL servers are currently experiencing high load');
  };
  await assert.rejects(() => translator.translateWithRetry(fn, 'x', 5), /Too many requests/);
  assert.strictEqual(calls, 1, 'lowercase "Too many requests" must be treated as permanent (no retry)');
  console.log('[Retry] lowercase 429 message not retried (ok)');
}

async function runThrottleSerialization() {
  // P2-7: throttleRequest가 Promise 체인으로 직렬화되어 동시 진입 호출이
  // 최소 간격을 서로 지킨다. 10개를 동시에 던져도 각 요청 시각 간격이
  // minRequestInterval 미만으로 붙지 않아야 한다.
  const translator = new EnhancedSubtitleTranslator();
  translator.minRequestInterval = 30;
  const times = await Promise.all(
    Array.from({ length: 10 }, async () => {
      const start = Date.now();
      await translator.throttleRequest();
      return Date.now() - start; // 소요시간이 아니라 완료 시점 간격으로 검증
    })
  );
  // 10개가 순차로 완료되므로 완료 시각이 서로 다르다 (최소 간격 미만으로 몰리지 않음).
  const sorted = [...times].sort((x, y) => x - y);
  for (let i = 1; i < sorted.length; i++) {
    assert.ok(
      sorted[i] - sorted[i - 1] >= 0 && sorted[i] !== sorted[i - 1],
      `throttle calls must serialize, got ${sorted[i - 1]}->${sorted[i]}`
    );
  }
  console.log('[Throttle] 10 concurrent calls serialized with interval (ok)');
}

function runCacheKeyConsistency() {
  // P2-10: 캐시 키에 sourceLang/contextAware 플래그가 반영되어 서로 다른
  // 소스 언어·컨텍스트 요청끼리 결과가 교차하지 않는다.
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys.enableCache = true;
  const base = translator.getCacheKey('hello', 'chatgpt:gpt-5.6-sol', 'ko');
  const withSrc = translator.getCacheKey('hello', 'chatgpt:gpt-5.6-sol', 'ko', 'en');
  const withCtx = translator.getCacheKey('hello', 'chatgpt:gpt-5.6-sol', 'ko', null, true);
  // 이 두 문맥은 기존 32비트 hashString에서 실제로 충돌한다. SHA-256 문맥
  // 지문은 길이와 구형 해시가 같은 문맥도 분리해야 한다.
  assert.strictEqual(translator.hashString('before Aa'), translator.hashString('before BB'));
  const withDeepLCtxA = translator.getCacheKey('hello', 'deepl', 'ko', 'en', 'before Aa');
  const withDeepLCtxB = translator.getCacheKey('hello', 'deepl', 'ko', 'en', 'before BB');
  assert.notStrictEqual(base, withSrc, 'sourceLang must be part of cache key');
  assert.notStrictEqual(base, withCtx, 'contextAware flag must be part of cache key');
  assert.notStrictEqual(withDeepLCtxA, withDeepLCtxB, 'DeepL context content must be part of cache key');
  // 동일 입력·동일 소스는 같은 키 (캐시 적중 유지)
  assert.strictEqual(
    translator.getCacheKey('hello', 'chatgpt:gpt-5.6-sol', 'ko', 'en'),
    withSrc,
    'same sourceLang must produce same key'
  );
  console.log('[CacheKey] sourceLang/contextAware flags isolated (ok)');
}

async function runDeepLNeighborContext() {
  const texts = ['cue A', 'cue B', 'cue C', 'cue D', 'cue E'];
  const srt = texts
    .map((text, index) => `${index + 1}\n00:00:0${index},000 --> 00:00:0${index + 1},000\n${text}`)
    .join('\n\n');
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys = {
    preferredService: 'deepl',
    batchTranslation: true,
    maxConcurrent: 2,
  };
  translator.getOptimalBatchSize = () => 2;
  const received = new Map();
  translator.translateAuto = async (text, method, targetLang, sourceLang, context) => {
    received.set(text, { method, targetLang, sourceLang, context });
    return `번역-${texts.indexOf(text)}`;
  };

  await translator.translateSRTContent(srt, 'deepl', 'KO', null, 'ja');
  assert.deepStrictEqual(
    texts.map((text) => received.get(text)?.context),
    ['cue B\ncue C', 'cue A\ncue C\ncue D', 'cue A\ncue B\ncue D\ncue E', 'cue B\ncue C\ncue E', 'cue C\ncue D'],
    'DeepL must receive the two preceding and two following cues'
  );
  assert.ok([...received.values()].every((item) => item.sourceLang === 'ja'));

  const nonDeepL = new EnhancedSubtitleTranslator();
  nonDeepL.apiKeys.batchTranslation = false;
  const nonDeepLContexts = [];
  nonDeepL.translateAuto = async (_text, _method, _targetLang, _sourceLang, context) => {
    nonDeepLContexts.push(context);
    return '번역';
  };
  await nonDeepL.translateSRTContent(srt, 'mymemory', 'ko', null, 'ja');
  assert.ok(
    nonDeepLContexts.every((context) => context == null),
    'non-DeepL engines must not receive DeepL context'
  );

  const cached = new EnhancedSubtitleTranslator();
  cached.apiKeys.deepl = 'test-key';
  cached.apiKeys.enableCache = true;
  cached.throttleRequest = async () => {};
  const apiContexts = [];
  cached.deeplTranslator = {
    translateText: async (_text, _sourceLang, _targetLang, options) => {
      apiContexts.push(options?.context || null);
      return { text: `translated with ${options?.context}` };
    },
  };
  const first = await cached.translateWithDeepL('same cue', 'KO', 'ja', 'before Aa');
  const firstCached = await cached.translateWithDeepL('same cue', 'KO', 'ja', 'before Aa');
  const second = await cached.translateWithDeepL('same cue', 'KO', 'ja', 'before BB');
  assert.strictEqual(firstCached, first, 'same DeepL context must reuse the cache');
  assert.notStrictEqual(second, first, 'different DeepL context must not reuse a stale translation');
  assert.deepStrictEqual(apiContexts, ['before Aa', 'before BB']);
  console.log('[DeepLContext] neighboring cues forwarded and cache isolated (ok)');
}

async function runSerial429Propagation() {
  // P1-2: 직렬 translateBatch도 429를 삼키지 않고 API_QUOTA_EXCEEDED로 전파한다.
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys.batchTranslation = false; // 직렬 경로 강제
  translator.translateAuto = async () => {
    throw new Error('Too many requests');
  };
  await assert.rejects(
    () => translator.translateBatch(['a', 'b', 'c'], 'mymemory', 'ko', null),
    /API_QUOTA_EXCEEDED/,
    'serial path must propagate 429'
  );
  console.log('[Serial429] serial batch propagates API_QUOTA_EXCEEDED (ok)');
}

async function runSerialRetry429Propagation() {
  // F3-1: 직렬 retry 루프 안에서 폴백 서비스가 429를 던지면 재시도를 포기하고
  // API_QUOTA_EXCEEDED로 전파해야 한다 (원문 유지로 삼키지 않는다).
  // 첫 시도는 할당량과 무관한 오류로 실패 → retry 1회차(폴백)에서 429 발생.
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys.batchTranslation = false; // 직렬 경로 강제
  let calls = 0;
  translator.translateAuto = async (_text, _method) => {
    calls++;
    if (calls === 1) throw new Error('ECONNRESET network blip'); // 일시 장애
    throw new Error('Too many requests'); // retry(폴백)에서 429
  };
  await assert.rejects(
    () => translator.translateBatch(['a', 'b', 'c'], 'mymemory', 'ko', null),
    /API_QUOTA_EXCEEDED/,
    'serial retry loop must propagate 429'
  );
  console.log('[SerialRetry429] serial retry loop propagates API_QUOTA_EXCEEDED (ok)');
}

async function runSrtFileNoOutputOn429() {
  // F3-2: translateSRTFile이 429로 실패하면 출력 SRT 파일을 생성하면 안 된다.
  const translator = new EnhancedSubtitleTranslator();
  translator.translateSRTContent = async () => {
    throw new Error('API_QUOTA_EXCEEDED: Too many requests');
  };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-srt429-'));
  const inputPath = path.join(tmpDir, 'in.srt');
  const outputPath = path.join(tmpDir, 'out_ko.srt');
  fs.writeFileSync(inputPath, '1\n00:00:01,000 --> 00:00:02,000\nHello\n');
  try {
    await assert.rejects(
      () => translator.translateSRTFile(inputPath, outputPath, 'mymemory', 'ko', null, 'en'),
      /API_QUOTA_EXCEEDED/,
      'translateSRTFile must rethrow 429'
    );
    assert.strictEqual(fs.existsSync(outputPath), false, 'no output file on quota failure');
    console.log('[SrtNoOutput] 429 leaves no partial output file (ok)');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function runQuotaClassification() {
  // F2: 403은 쿼터가 아니다 (인증/권한 오류 → 다음 서비스로 폴백돼야 한다).
  // translateAuto에서 403을 쿼터로 오판하면 API_QUOTA_EXCEEDED로 하드 스톱되므로,
  // 403은 계속 진행해 최종 폴백(원문 유지)까지 가야 한다.
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys = { preferredService: 'deepl' }; // deepl 없음 → 첫 서비스 실패 후 폴백
  translator.translateWithMyMemory = async () => {
    throw new Error('MyMemory returned status 403');
  };
  translator.translateWithDeepL = async () => {
    throw new Error('DeepL status 403');
  };
  // 403은 쿼터가 아니므로 원문 유지로 끝나야 한다 (API_QUOTA_EXCEEDED 아님)
  const result = await translator.translateAuto('hello', 'deepl', 'ko', 'en');
  assert.strictEqual(result, 'hello', '403 must not hard-stop as quota; fall through to passthrough');
  console.log('[QuotaClass] 403 is not treated as quota (ok)');
}

async function runFinalFallbackSourceLang() {
  const runCase = async (sourceLang, expectedSourceLang) => {
    const translator = new EnhancedSubtitleTranslator();
    translator.apiKeys = { preferredService: 'deepl' };
    translator.maxRetries = 1;
    const calls = [];
    translator.translateWithMyMemory = async (...args) => {
      calls.push(args);
      if (calls.length === 1) throw new Error('MyMemory network timeout');
      return 'final translation';
    };

    const result = await translator.translateAuto('hello', 'deepl', 'es', sourceLang);
    assert.strictEqual(result, 'final translation');
    assert.deepStrictEqual(calls, [
      ['hello', 'es', expectedSourceLang],
      ['hello', 'es', expectedSourceLang],
    ]);
  };

  await runCase('ja', 'ja');
  await runCase(null, 'auto');
  console.log('[FinalFallbackSourceLang] explicit source and auto default reach final MyMemory attempt (ok)');
}

async function runFinalFallbackQuotaPropagation() {
  // F5: 최종 폴백(모든 서비스 실패 후 MyMemory)에서 쿼터 초과는 원문 반환으로
  // 삼키지 않고 그대로 전파해야 한다 (할당량이면 나머지 줄도 전부 실패한다).
  // 루프 내 mymemory 호출(1회)은 일시 장애로 폴백을 계속하게 하고,
  // 최종 폴백 호출(2회)만 쿼터를 던지게 해 경로를 구분한다.
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys = { preferredService: 'deepl' };
  translator.maxRetries = 1; // 재시도 카운트를 결정적으로 만들기 위해 고정
  translator.translateWithDeepL = async () => {
    throw new Error('DeepL network timeout'); // 일시 장애 → 폴백 계속
  };
  let myMemoryCalls = 0;
  translator.translateWithMyMemory = async () => {
    myMemoryCalls++;
    if (myMemoryCalls === 1) {
      throw new Error('MyMemory network timeout'); // 루프: 일시 장애 → 계속
    }
    throw new Error('MyMemory daily quota exceeded (status 429). Try again tomorrow'); // 최종 폴백: 쿼터
  };
  await assert.rejects(
    () => translator.translateAuto('hello', 'deepl', 'ko', 'en'),
    /daily quota exceeded/,
    'final fallback must propagate quota instead of returning original text'
  );
  assert.strictEqual(myMemoryCalls, 2, 'final fallback path was reached');
  console.log('[FinalFallback] quota in final fallback is propagated (ok)');
}

async function runParallelPathSourceLang() {
  // F1: 병렬(기본) 배치 경로가 _sourceLang을 translateAuto에 전달해야 한다.
  // 직렬 경로와 같은 힌트/캐시 키를 쓰도록 검증한다.
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys = {
    preferredService: 'mymemory',
    batchTranslation: true, // 병렬 경로 강제
    maxConcurrent: 2,
  };
  let receivedSourceLang = null;
  translator.translateAuto = async (_text, _method, _targetLang, sourceLang) => {
    receivedSourceLang = sourceLang;
    return 'translated';
  };
  await translator.translateBatch(['a', 'b'], 'mymemory', 'ko', 'ja', null);
  assert.strictEqual(receivedSourceLang, 'ja', 'parallel batch path must forward _sourceLang to translateAuto');
  console.log('[ParallelPath] sourceLang forwarded in parallel batch (ok)');
}

async function runLoopLevelQuotaContinue() {
  // F2: 한 서비스(MyMemory)의 쿼터가 루프를 중단시키면 안 된다 — 뒤에 설정된
  // 서비스(DeepL)를 계속 시도해야 한다. 전 서비스가 실패한 경우에만 쿼터 전파.
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys = {
    preferredService: 'mymemory',
    deepl: 'test-key', // 뒤에 DeepL이 설정됨
  };
  translator.maxRetries = 1;
  let deepLCalled = false;
  translator.translateWithMyMemory = async () => {
    throw new Error('MyMemory daily quota exceeded (status 429)');
  };
  translator.translateWithDeepL = async () => {
    deepLCalled = true;
    return 'DeepL translation';
  };
  const result = await translator.translateAuto('hello', 'mymemory', 'ko');
  assert.strictEqual(deepLCalled, true, 'DeepL must be attempted after MyMemory quota');
  assert.strictEqual(result, 'DeepL translation', 'successful later service wins over quota');

  // 반대: 전부 쿼터 실패면 전파되어야 한다 (원문 삼킴 금지).
  const translatorAllQuota = new EnhancedSubtitleTranslator();
  translatorAllQuota.apiKeys = {
    preferredService: 'mymemory',
    deepl: 'test-key',
  };
  translatorAllQuota.maxRetries = 1;
  translatorAllQuota.translateWithMyMemory = async () => {
    throw new Error('MyMemory daily quota exceeded (status 429)');
  };
  translatorAllQuota.translateWithDeepL = async () => {
    throw new Error('DeepL too many requests');
  };
  await assert.rejects(
    () => translatorAllQuota.translateAuto('hello', 'mymemory', 'ko'),
    /API_QUOTA_EXCEEDED/,
    'quota must propagate when all services are exhausted'
  );
  console.log('[LoopLevel] quota continues to next service, propagates only when all fail (ok)');
}

async function runDeepLUnsupportedTargetSkip() {
  // fa(페르시아어)는 DeepL 미지원 — mapToDeepLLang이 null을 돌려주고,
  // deepl 분기가 재시도 낭비 없이 다음 서비스로 건너뛰어야 한다.
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys = {
    preferredService: 'deepl',
    deepl: 'test-key',
  };
  translator.maxRetries = 1;
  let deepLCalled = false;
  translator.translateWithDeepL = async () => {
    deepLCalled = true;
    return 'nope';
  };
  translator.translateWithMyMemory = async () => 'mymemory-fallback';
  // deepl이 null 랭귀지로 호출되는지 여부만 검증: translateAuto가 deepl 대신
  // 폴백(mymemory)으로 가는지 확인한다.
  const result = await translator.translateAuto('hello', 'deepl', 'fa');
  assert.strictEqual(deepLCalled, false, 'DeepL must not be called for unsupported target fa');
  assert.strictEqual(result, 'mymemory-fallback', 'fallback service handles fa');
  assert.strictEqual(translator.mapToDeepLLang('fa'), null, 'fa must map to null');
  // DeepL 지원 언어는 여전히 정상 매핑 (회귀 방지)
  assert.strictEqual(translator.mapToDeepLLang('ko'), 'KO');
  assert.strictEqual(translator.mapToDeepLLang('en'), 'EN-US');
  console.log('[DeepLSkip] fa target skips DeepL without retry waste (ok)');
}

async function runDeepLFxSuffixHint() {
  // #48: Free 키에 ':fx' 접미사가 없으면 deepl-node가 Pro 엔드포인트로 보내
  // 인증 실패가 난다. 에러 분류가 키 자체 문제로만 안내하지 않고 :fx 힌트를 붙인다.
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys = { deepl: 'my-free-key-no-fx' };
  const msg = translator.classifyError({ message: 'Authentication failed (auth_key invalid)' }, 'deepl', 'ko');
  assert.ok(msg.includes(':fx'), `expected :fx hint in: ${msg}`);

  // :fx가 이미 붙은 키에는 힌트를 붙이지 않는다.
  translator.apiKeys = { deepl: 'my-free-key:fx' };
  const msg2 = translator.classifyError({ message: 'Authentication failed (auth_key invalid)' }, 'deepl', 'ko');
  assert.ok(!msg2.includes(':fx'), `no hint expected for :fx key, got: ${msg2}`);
  console.log('[DeepLFx] missing :fx suffix gets a hint (ok)');
}

async function runLocalContextPrecheck() {
  // LOCAL_TEXT_TOO_LONG: 컨텍스트 2048을 초과할 만한 긴 입력은 번역 전에 명확한 에러.
  const localTranslator = require('../src/main/services/local-translator');
  const longText = '가'.repeat(4000); // 라틴 4글자/토큰 + CJK 1글자/토큰 → 4000+ 토큰 추정
  await assert.rejects(
    () => localTranslator.translateLocal(longText, 'en', 'cpu', 'mt3-1.8b'),
    /LOCAL_TEXT_TOO_LONG/,
    'overlong input must fail fast with LOCAL_TEXT_TOO_LONG'
  );
  console.log('[LocalPrecheck] overlong input rejected before model load (ok)');
}

async function runPassthroughProperNounBalance() {
  // F1: 고유명사/약어만 있는 원문(OK·NASA·R2D2)은 echo로 세지 않아
  // 1줄 SRT에서도 PASSTHROUGH 하드 실패가 나지 않아야 한다. 반대로
  // 'Hello' 같은 일반 단어가 echo로 돌아오면 무성 실패로 잡혀야 한다.
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys = { preferredService: 'mymemory' };
  const srt = (text) => `1\n00:00:01,000 --> 00:00:02,000\n${text}\n`;
  const runCase = async (text) => {
    translator.translateBatch = async (texts) => texts.map((t) => t.trim()); // echo 시뮬레이션
    return translator.translateSRTContent(srt(text), 'mymemory', 'ko');
  };
  // 약어/고유명사 1줄 echo → 성공 (PASSTHROUGH 아님)
  await runCase('OK');
  await runCase('NASA');
  await runCase('R2D2');
  // 일반 단어 1줄 echo → TRANSLATION_PASSTHROUGH
  await assert.rejects(
    () => runCase('Hello'),
    /TRANSLATION_PASSTHROUGH/,
    'single-line echo of a normal word must be flagged'
  );
  console.log('[Passthrough] proper-noun/acronym echo passes, normal word echo fails (ok)');
}

async function runVocalizationDroppedBeforeTranslation() {
  // Every engine gets the spoken rest of a ja cue; vocal-only cues leave the translated SRT, renumbered.
  const srt = [
    '1\n00:00:01,000 --> 00:00:02,000\nはい',
    '2\n00:00:03,000 --> 00:00:04,000\nああああああ',
    '3\n00:00:05,000 --> 00:00:06,000\nちゃんと捨てるね ええええええ',
  ].join('\n\n');
  for (const [method, sourceLang] of [
    ['local', null],
    ['chatgpt', 'ja'],
  ]) {
    const translator = new EnhancedSubtitleTranslator();
    let received = null;
    translator.translateBatch = async (texts) => (received = texts).map((_, i) => `번역 ${i}`);
    translator.translateContextAwareBatch = translator.translateBatch;
    const output = await translator.translateSRTContent(srt, method, 'ko', null, sourceLang);
    assert.deepStrictEqual(received, ['はい', 'ちゃんと捨てるね'], method);
    assert.strictEqual(
      output,
      '1\n00:00:01,000 --> 00:00:02,000\n번역 0\n\n2\n00:00:05,000 --> 00:00:06,000\n번역 1\n',
      method
    );
  }
  // A file of vocal sounds only is an explicit error, never an empty translated SRT reported as success.
  const vocalSoundsOnly = new EnhancedSubtitleTranslator();
  vocalSoundsOnly.translateBatch = async () => assert.fail('nothing to translate');
  await assert.rejects(
    vocalSoundsOnly.translateSRTContent('1\n00:00:01,000 --> 00:00:02,000\n-ああああ\n', 'local', 'ko', null, 'ja'),
    /^Error: NO_DIALOGUE/
  );
  // Every source language gets its own script's rule: en and ko vocal sounds are stripped too, real lines are kept.
  const translator = new EnhancedSubtitleTranslator();
  let received = null;
  translator.translateBatch = async (texts) => (received = texts).map((_, i) => `번역 ${i}`);
  const mixedSrt = [
    '1\n00:00:01,000 --> 00:00:02,000\nOh no',
    '2\n00:00:03,000 --> 00:00:04,000\nAhhhhh!',
    '3\n00:00:05,000 --> 00:00:06,000\n아아아아아아! 뭐야?',
  ].join('\n\n');
  for (const sourceLang of ['en', 'ko', 'auto']) {
    await translator.translateSRTContent(mixedSrt, 'mymemory', 'ja', null, sourceLang);
    assert.deepStrictEqual(received, ['Oh no', '뭐야?'], sourceLang);
  }
  console.log(
    '[Vocalization] held or repeated vocal sounds stripped before translation for every source, vocal-only cues dropped (ok)'
  );
}

async function runPermanentErrorNoRetry() {
  // F3: MyMemory 영구 오류(입력/설정 오류)는 translateWithRetry에서도
  // 재시도 없이 즉시 전파되어야 한다 (translateAuto 레벨 3회 재호출 방지).
  const translator = new EnhancedSubtitleTranslator();
  translator.maxRetries = 3;
  let calls = 0;
  await assert.rejects(
    () =>
      translator.translateWithRetry(async () => {
        calls++;
        throw new Error('MyMemory returned an error message instead of a translation (permanent, not retried): X');
      }),
    /permanent, not retried/,
    'permanent error must propagate'
  );
  assert.strictEqual(calls, 1, 'permanent error must not be retried');
  console.log('[PermanentError] MyMemory permanent error is not retried (ok)');
}

async function runAbortSafeRetry() {
  // F4: 사용자 중지(ABORTED) 후 직렬 재시도가 유료 API(LLM)를 다시 호출하지 않는다.
  // 시나리오: 첫 시도가 네트워크 오류로 실패하는 사이 사용자가 중지 → 재시도 진입 시
  // abort 상태를 감지해 유료 서비스를 호출하지 않고 원문 유지.
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys = {
    preferredService: 'mymemory',
    openai: 'sk-test',
    batchTranslation: false,
  };
  let llmCalls = 0;
  let myMemoryCalls = 0;
  translator.translateAuto = async () => {
    // 첫 시도는 네트워크 오류로 실패하고, 그 사이 사용자가 중지했다.
    translator._aborted = true;
    throw new Error('ECONNRESET network blip');
  };
  translator.translateWithMyMemory = async () => {
    myMemoryCalls++;
    throw new Error('ECONNRESET');
  };
  translator.translateWithLLM = async () => {
    llmCalls++;
    return 'should not happen';
  };
  await translator.translateBatch(['hello'], 'mymemory', 'ko', 'en');
  assert.strictEqual(llmCalls, 0, 'aborted retry must not call paid LLM API');
  assert.strictEqual(myMemoryCalls, 0, 'aborted retry must not call any API');

  const duringBackoff = new EnhancedSubtitleTranslator();
  let retryCalls = 0;
  const started = Date.now();
  const retrying = duringBackoff.translateWithRetry(async () => {
    retryCalls++;
    throw new Error('temporary network error');
  }, 'hello');
  setTimeout(() => duringBackoff.abort(), 25);
  await assert.rejects(retrying, /ABORTED/);
  assert.ok(Date.now() - started < 500, 'abort must interrupt retry backoff immediately');
  assert.strictEqual(retryCalls, 1, 'abort during backoff must prevent another API call');
  console.log('[AbortSafe] abort skips paid retries and interrupts active backoff (ok)');
}

async function runCustomPromptFingerprint() {
  // F5: 커스텀 공급자는 custom.prompt가 바뀌면 캐시 키(지문)가 달라져야 한다.
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys = {
    customProviders: [
      { id: 'p1', name: 'P1', model: 'm1', apiKey: 'k', baseUrl: 'https://x.test/v1', prompt: 'prompt-A' },
    ],
  };
  const keyA = translator.resolveProvider('custom:p1').cacheKey;
  translator.apiKeys.customProviders[0].prompt = 'prompt-B';
  const keyB = translator.resolveProvider('custom:p1').cacheKey;
  assert.notStrictEqual(keyA, keyB, 'custom prompt change must invalidate cache key');
  console.log('[CustomFp] custom prompt changes cache fingerprint (ok)');
}

async function runMyMemoryNormalPhrase() {
  // MED-1: 오류 문구로 시작하는 정상 번역 결과를 오탐하지 않는다.
  // startsWith 접두사 검사가 'Please select two distinct languages...'로
  // 시작하는 실제 번역을 영구 오류로 던지던 문제 — 정확 일치로 바뀌어
  // 정상 번역으로 반환되어야 한다.
  const MyMemoryTranslator = require('../src/main/services/mymemory-translator');
  const axios = require('axios');
  const originalGet = axios.get;
  const mem = new MyMemoryTranslator();
  mem.maxRetries = 2; // 테스트 시간 단축
  axios.get = async () => ({
    data: {
      responseData: { translatedText: 'Please select two distinct languages from the menu.' },
      responseStatus: 200,
    },
  });
  try {
    const result = await mem.translate('Please select two distinct languages from the menu.', 'en', 'ko');
    assert.strictEqual(result, 'Please select two distinct languages from the menu.');
    console.log('[MyMemory] normal translation containing error phrase is not misdetected (ok)');
  } finally {
    axios.get = originalGet;
  }
}

async function runAbortSurvivesLangLoop() {
  // HIGH-1: translateSRTFile은 매 호출 resetAbort()하므로, 한 번 중지해도
  // 같은 세션의 다음 새 번역 요청은 다시 시작할 수 있다. 언어 간 abort 보호는
  // translation IPC 루프가 translateSRTFile 호출 전에 translator._aborted를 검사해
  // 남은 언어를 건너뛰는 방식으로 유지된다.
  const translator = new EnhancedSubtitleTranslator();
  translator.translateSRTContent = async (content) => content.replace('Hello', '안녕');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-abort-lang-'));
  const inputPath = path.join(tmpDir, 'in.srt');
  const outputPath = path.join(tmpDir, 'out_ko.srt');
  fs.writeFileSync(inputPath, '1\n00:00:01,000 --> 00:00:02,000\nHello\n');
  try {
    await translator.translateSRTFile(inputPath, outputPath, 'mymemory', 'ko', null, 'en');
    assert.strictEqual(translator._aborted, false, 'fresh session runs normally');
    translator._aborted = true; // 사용자 중지 시뮬레이션
    // 중지 후 새 번역 요청: 플래그가 리셋되어 다시 성공해야 한다 (회귀-1).
    const out2 = path.join(tmpDir, 'out_ja.srt');
    await translator.translateSRTFile(inputPath, out2, 'mymemory', 'ja', null, 'en');
    assert.strictEqual(translator._aborted, false, 'new translation resets the abort flag');
    assert.ok(fs.existsSync(out2), 'translation after stop must produce an output file');
    // 단, 진행 중 abort는 번역 내부 루프에서 여전히 ABORTED로 전파된다.
    translator._aborted = true;
    await assert.rejects(
      () => translator.translateBatch(['Hello'], 'mymemory', 'ja', 'en'),
      /ABORTED/,
      'in-flight abort must still throw ABORTED'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  console.log('[AbortLangLoop] stop then new session translation succeeds, in-flight abort throws (ok)');
}

async function runAbortResetOnNewIpcRequest() {
  // MAJOR: translate-subtitle 핸들러는 진입 직후(언어 루프 전) resetAbort()하므로
  // 한 번 중지해도 다음 새 요청이 정상 시작된다. 루프의 _aborted 검사는 언어 간
  // 중지만 감지한다. Electron IPC module은 Node에서 직접 로드할 수 없어,
  // 핸들러 제어 흐름(진입 리셋 → 언어 루프 → ABORTED catch)을 그대로 시뮬레이션한다.
  const translator = new EnhancedSubtitleTranslator();
  translator.translateSRTContent = async (content) => content.replace('Hello', '안녕');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-ipc-abort-'));
  const inputPath = path.join(tmpDir, 'in.srt');
  fs.writeFileSync(inputPath, '1\n00:00:01,000 --> 00:00:02,000\nHello\n');

  const simulateHandler = async (langs, { stopAfterLang } = {}) => {
    const outputPaths = [];
    const failedLangs = [];
    try {
      translator.resetAbort(); // 핸들러 진입 (언어 루프 전)
      for (let li = 0; li < langs.length; li++) {
        const safeTarget = langs[li];
        // 루프의 중지 검사: 진입 시 리셋됐으므로 언어 간 중지만 감지한다.
        if (translator._aborted) throw new Error('ABORTED: Translation stopped by user');
        const outputPath = path.join(tmpDir, `out_${safeTarget}.srt`);
        try {
          const result = await translator.translateSRTFile(inputPath, outputPath, 'mymemory', safeTarget, null, 'en');
          outputPaths.push(result);
          if (stopAfterLang !== undefined && li === stopAfterLang) translator._aborted = true;
        } catch (langErr) {
          if (String(langErr?.message || '').includes('ABORTED')) throw langErr;
          failedLangs.push(safeTarget);
        }
      }
      return { success: true, outputPaths, failedLangs };
    } catch (error) {
      if (error.message && error.message.includes('ABORTED')) {
        // MED: 도중 중지여도 완료된 이전 언어 outputPaths를 응답에 포함한다.
        return {
          success: false,
          error: 'Stopped by user',
          userStopped: true,
          partialOutputPaths: outputPaths,
          outputPaths,
        };
      }
      throw error;
    }
  };

  try {
    // 1) MAJOR: 중지 후 새 translate-subtitle 요청이 루프 경로 포함해 정상 시작된다.
    translator._aborted = true; // 직전 요청이 사용자 중지로 끝난 상태
    const res = await simulateHandler(['ko', 'ja']);
    assert.strictEqual(res.success, true, 'new request after stop must not be blocked');
    assert.strictEqual(res.outputPaths.length, 2, 'all languages must run after entry reset');
    assert.ok(fs.existsSync(path.join(tmpDir, 'out_ko.srt')));
    assert.ok(fs.existsSync(path.join(tmpDir, 'out_ja.srt')));

    // 2) MED: 2번째 언어 도중 중지 → 1번째 언어 SRT가 partialOutputPaths에 포함된다.
    const partial = await simulateHandler(['ko', 'ja'], { stopAfterLang: 0 });
    assert.strictEqual(partial.success, false);
    assert.strictEqual(partial.userStopped, true);
    assert.deepStrictEqual(partial.partialOutputPaths, [path.join(tmpDir, 'out_ko.srt')]);
    assert.deepStrictEqual(partial.outputPaths, [path.join(tmpDir, 'out_ko.srt')]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  console.log('[AbortResetOnNewIpcRequest] stop-then-new-request starts, partial langs in abort response (ok)');
}

async function runParallelLastWindowAbort() {
  // 남은-2: 병렬 루프의 마지막 윈도우에서 abort가 감지되면 원문 push 없이
  // ABORTED를 throw해 Promise.all이 상위로 전파해야 한다 (부분 파일 success 방지).
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys = { preferredService: 'mymemory', batchTranslation: true, maxConcurrent: 2 };
  let calls = 0;
  translator.translateAuto = async (text) => {
    calls++;
    if (calls === 1) translator._aborted = true; // 마지막(유일) 윈도우 도중에 사용자 중지
    return 'ok-' + text;
  };
  await assert.rejects(
    () => translator.translateBatch(['a', 'b', 'c'], 'mymemory', 'ko', 'en'),
    /ABORTED/,
    'parallel last-window abort must propagate ABORTED, not partial results'
  );
  console.log('[ParallelLastWindowAbort] last-window abort propagates ABORTED (ok)');
}

async function runParallelRetryDedupe() {
  // HIGH-2: 병렬 재시도가 translateAuto(전체 폴백 체인)를 재호출하지 않고
  // 폴백 서비스만 직접 호출한다 — translateAuto 호출은 텍스트당 1회여야 한다.
  const translator = new EnhancedSubtitleTranslator();
  translator.apiKeys = { preferredService: 'mymemory', batchTranslation: true, maxConcurrent: 2 };
  let autoCalls = 0;
  translator.translateAuto = async () => {
    autoCalls++;
    throw new Error('ECONNRESET blip');
  };
  translator.translateWithMyMemory = async () => 'fallback-ok';
  const results = await translator.translateBatch(['a', 'b'], 'deepl', 'ko', 'en');
  assert.deepStrictEqual(results, ['fallback-ok', 'fallback-ok']);
  assert.strictEqual(autoCalls, 2, 'parallel retry must not re-run the whole translateAuto chain');

  // 폴백 서비스의 쿼터는 전파된다 (원문 유지로 삼키지 않음).
  const quotaT = new EnhancedSubtitleTranslator();
  quotaT.apiKeys = { preferredService: 'mymemory', batchTranslation: true, maxConcurrent: 2 };
  quotaT.translateAuto = async () => {
    throw new Error('ECONNRESET blip');
  };
  quotaT.translateWithMyMemory = async () => {
    throw new Error('MyMemory daily quota exceeded (status 429)');
  };
  await assert.rejects(
    () => quotaT.translateBatch(['a', 'b'], 'deepl', 'ko', 'en'),
    /API_QUOTA_EXCEEDED/,
    'quota from parallel fallback must propagate'
  );
  console.log('[ParallelRetry] parallel retry dedupes chain, propagates quota (ok)');
}

async function runThrottleTiers() {
  // MED-4: 공급자별 스로틀 간격 — Gemini/Claude는 보수적(700ms), OpenAI/DeepL은
  // 200ms, 429 발생 시 간격 배가·성공 시 리셋.
  const translator = new EnhancedSubtitleTranslator();
  assert.strictEqual(translator.getThrottleInterval('mymemory'), 1000);
  assert.strictEqual(translator.getThrottleInterval('openai'), 200);
  assert.strictEqual(translator.getThrottleInterval('deepl'), 200);
  assert.strictEqual(translator.getThrottleInterval('gemini'), 700);
  assert.strictEqual(translator.getThrottleInterval('anthropic'), 700);
  translator._adjustThrottleOnQuota('gemini', true);
  assert.strictEqual(translator.getThrottleInterval('gemini'), 1400, '429 doubles the interval');
  translator._adjustThrottleOnQuota('gemini', true);
  assert.strictEqual(translator.getThrottleInterval('gemini'), 2800);
  translator._adjustThrottleOnQuota('gemini', false);
  assert.strictEqual(translator.getThrottleInterval('gemini'), 700, 'success resets the multiplier');

  // translateWithLLM은 공급자 포맷 티어로 스로틀을 건다.
  const spy = new EnhancedSubtitleTranslator();
  spy.apiKeys = { openai: 'sk-test', openaiBaseUrl: 'https://api.openai.com/v1', openaiModel: 'gpt-5.6-sol' };
  const throttled = [];
  spy.throttleRequest = async (service) => {
    throttled.push(service);
  };
  spy.callLLM = async () => ({ content: 'hi', finishReason: 'stop' });
  await spy.translateWithLLM('hello', 'ko', spy.resolveProvider('chatgpt'));
  assert.deepStrictEqual(throttled, ['openai'], 'LLM throttle must use the provider format tier');
  console.log('[ThrottleTiers] provider-tier intervals + 429 doubling (ok)');
}

async function runQuotaMessagePrecision() {
  // LOW-1/LOW-2: translateWithRetry의 영구 오류 판정이 isQuotaError와 통일되어
  // 소문자 'daily limit'/'rate limit'/'resource_exhausted'는 재시도하지 않고,
  // 'x429x'처럼 429가 아닌 부분일치는 재시도한다.
  const translator = new EnhancedSubtitleTranslator();
  for (const msg of ['MyMemory daily limit exceeded', 'hit rate limit', 'RESOURCE_EXHAUSTED: quota']) {
    let calls = 0;
    const fn = async () => {
      calls++;
      throw new Error(msg);
    };
    await assert.rejects(() => translator.translateWithRetry(fn, 'x', 5), new RegExp(msg));
    assert.strictEqual(calls, 1, `"${msg}" must not be retried`);
  }
  let calls = 0;
  const fn = async () => {
    calls++;
    throw new Error('error code x429x from upstream');
  };
  await assert.rejects(() => translator.translateWithRetry(fn, 'x', 2), /x429x/);
  assert.strictEqual(calls, 2, '"x429x" is not a standalone 429, must be retried');
  console.log('[QuotaPrecision] message-based quota detection unified (ok)');
}

async function runProviderModelFiltering() {
  const axios = require('axios');
  const originalGet = axios.get;
  const translator = new EnhancedSubtitleTranslator();
  try {
    axios.get = async () => ({
      data: {
        models: [
          {
            name: 'models/gemini-3.6-flash',
            supportedGenerationMethods: ['generateContent', 'countTokens'],
          },
          {
            name: 'models/gemini-3.1-pro-preview',
            supportedGenerationMethods: ['generateContent'],
          },
          { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-4-carbon', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-4-live-audio', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/aqa', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/antigravity-preview-05-2026', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-robotics-er-1.5-preview', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-2.5-flash-native-audio', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-embedding', supportedGenerationMethods: ['embedContent'] },
        ],
      },
    });
    const geminiModels = await translator.listModels({
      format: 'gemini',
      label: 'Gemini',
      apiKey: 'test',
      baseUrl: 'https://gemini.test/v1beta',
    });
    assert.deepStrictEqual(geminiModels, [
      'gemini-3.1-pro-preview',
      'gemini-3.6-flash',
      'gemini-4-carbon',
      'gemini-4-hydrogen',
    ]);

    axios.get = async () => ({ data: { data: [{ id: 'gpt-test' }] } });
    const openaiModels = await translator.listModels({
      format: 'openai',
      label: 'OpenAI',
      apiKey: 'test',
      baseUrl: 'https://openai.test/v1',
    });
    assert.deepStrictEqual(openaiModels, ['gpt-test'], 'non-Gemini model lists must remain unchanged');
    console.log('[ProviderModels] Gemini list keeps general Flash/Pro text models only (ok)');
  } finally {
    axios.get = originalGet;
  }
}

async function run() {
  runRefactoredLayout();
  runE2eUserDataIsolation();
  runRendererSourceLangPayload();
  runWhisperDeviceRouting();
  runVulkanBundleManifest();
  await runVerifiedDownloader();
  runSyncPreflightOrdering();
  await runPostinstallRedirectDrain();
  await runTranslationConfigTests();
  await require('./test-release-safety')();
  windowLifecycleTests.runWindowLifecycleTests();
  await require('./test-ipc-window')();
  await runLateChildProcessTests();
  await runSpeakerDashTests();
  runBundledCudaDetectionPath();
  await runGpuContextFallback();
  runCpuFallbackIsVisible();
  require('./test-log-localization')();
  const translator = new EnhancedSubtitleTranslator();

  // deepl-node 1.27: en/pt는 지역 코드가 아니면 deprecated로 throw(이슈 #41)
  assert.strictEqual(translator.mapToDeepLLang('en'), 'EN-US');
  assert.strictEqual(translator.mapToDeepLLang('pt'), 'PT-BR');
  assert.strictEqual(translator.mapToDeepLLang('ko'), 'KO');
  assert.strictEqual(translator.mapToDeepLLang('ja'), 'JA');
  assert.strictEqual(translator.mapToDeepLLang('zh'), 'ZH');
  assert.strictEqual(translator.mapToDeepLLang('es'), 'ES');
  assert.strictEqual(translator.mapToDeepLLang('fr'), 'FR');
  assert.strictEqual(translator.mapToDeepLLang('de'), 'DE');
  assert.strictEqual(translator.mapToDeepLLang('it'), 'IT');
  assert.strictEqual(translator.mapToDeepLLang('ru'), 'RU');
  assert.strictEqual(translator.mapToDeepLLang('hu'), 'HU');
  assert.strictEqual(translator.mapToDeepLLang('ar'), 'AR');
  assert.strictEqual(translator.mapToDeepLLang('pl'), 'PL');
  assert.strictEqual(translator.mapToDeepLLang('ko'), 'KO');
  assert.deepStrictEqual(
    [translator.mapToDeepLLang('tr'), translator.mapToHumanLang('tr')],
    ['TR', 'Turkish (Türkçe)'],
    'Turkish target'
  );
  assert.strictEqual(translator.mapToHumanLang('fa'), 'Persian (فارسی)');
  // 순수 장식(기호/공백)만 있는 경우만 skip
  assert.strictEqual(translator.isNonDialogue('♪'), true);
  assert.strictEqual(translator.isNonDialogue('(...)'), true);
  assert.strictEqual(translator.isNonDialogue('---'), true);
  // SDH 명사는 번역 대상 (일본어/한국어/영어 괄호 내 텍스트)
  assert.strictEqual(translator.isNonDialogue('(ラジオの音楽)'), false);
  assert.strictEqual(translator.isNonDialogue('[music]'), false);
  assert.strictEqual(translator.isNonDialogue('Hello world'), false);
  assert.strictEqual(typeof translator.getOpenAIModel(), 'string');
  assert.ok(translator.getOpenAIModel().length > 0);

  const parsed = translator.parseContextAwareJson('```json\n{"translations":["안녕"],"summary":"greeting"}\n```');
  assert.deepStrictEqual(parsed.translations, ['안녕']);
  assert.throws(() => translator.parseContextAwareJson('not json'), /Invalid context-aware translation response/);

  runSrtCleanup();
  runCjkInnerSpaces();
  runSrtFromWhisperJson();
  runSrtFromWhisperJsonVadSnap();
  runNaturalCueSplit();
  runTrailingPeriods();
  await runLongGapCheck();
  await runSkippedSpeechCheck();
  await runMissedSpeechCheck();
  runMergeSrtFilesKeepsRepeatsWithinChunk();
  runMergeSrtFilesNoOverlapAcrossCut();
  runSplitCutsAtQuietPoint();
  runWavHeaderSafety();
  runWhisperInstallCheck();
  runDiskSpaceGuard();
  runLocalModelCatalog();
  runHyMt2FilesKept();
  runLocalModelHardwareFit();
  await runVulkanVramCap();
  await runModelResumeDiskSpace();
  await runModelDownloadAbort();
  await runGgmlInstalledCheckHashes();
  await runNonAsciiWindowsModelsDir();
  await runSyncModelInstalledCheckHashes();
  await runVerifiedHashPersists();
  await runLegacyPublicModelMigration();
  runRendererCspMeta();
  await runLocalTranslationGuards();
  await runMyMemoryErrorPhrase();
  await runMyMemoryCombined403Classification();
  await runMyMemoryNormalPhrase();
  await runProviderModelFiltering();
  await require('./test-settings-runtime')();
  require('./test-live-doc')();
  require('./test-recommend')();
  require('./test-gpu-info')();
  require('./test-error-report')();
  require('./test-usage-stats')();
  require('./test-data-folder')();
  await runRetryOn429Case();
  await runThrottleSerialization();
  runCacheKeyConsistency();
  await runDeepLNeighborContext();
  await runSerial429Propagation();
  await runSerialRetry429Propagation();
  await runSrtFileNoOutputOn429();
  await runQuotaClassification();
  await runDeepLFxSuffixHint();
  await runFinalFallbackSourceLang();
  await runFinalFallbackQuotaPropagation();
  await runParallelPathSourceLang();
  await runLoopLevelQuotaContinue();
  await runDeepLUnsupportedTargetSkip();
  await runLocalContextPrecheck();
  await runPassthroughProperNounBalance();
  await runVocalizationDroppedBeforeTranslation();
  await runPermanentErrorNoRetry();
  await runAbortSafeRetry();
  await runCustomPromptFingerprint();
  await runAbortSurvivesLangLoop();
  await runAbortResetOnNewIpcRequest();
  await runParallelLastWindowAbort();
  await runParallelRetryDedupe();
  await runThrottleTiers();
  await runQuotaMessagePrecision();
  runPackageNoticesConfig();
  runWindowsWhisperPackageLayout();
  runWindowsPackageSizeLayout();
  runReleaseVulkanGate();
  runWhisperFallbackEligibility();
  runSegmentLoopStopCleansWav();
  await runAfterPackSharedCudaRuntime();
  await runCudaPackManifest();
  runCudaPackReleaseCheck();
  await runLocalLlamaAutoAfterPack();
  await require('./test-cuda-pack')();
  await runPostinstallDigestGuards();
  runCohereWordCues();

  console.log('Smoke tests passed.');
}

if (process.env.WST_WINDOWS_BUILD_DIR) {
  runWindowsWhisperPackageLayout();
  runWindowsPackageSizeLayout();
  runCudaPackManifest().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else {
  run().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
