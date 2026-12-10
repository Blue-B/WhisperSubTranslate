'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const axios = require('axios');
const Translator = require('../src/main/services/translator');
const { registerTranscriptionHandlers } = require('../src/main/ipc/transcription');
const C = require('../src/shared/ipc-channels');

async function testModels() {
  const translator = new Translator();
  const originalPost = axios.post;
  let request;
  try {
    axios.post = async (url, body) => {
      request = { url, body };
      return {
        data: {
          content: [
            { type: 'thinking', thinking: '' },
            { type: 'text', text: '안녕하세요' },
          ],
          choices: [{ message: { content: '안녕하세요' }, finish_reason: 'stop' }],
          candidates: [
            {
              content: { parts: [{ thought: true, text: 'not a subtitle' }, { text: '안녕' }, { text: '하세요' }] },
              finishReason: 'STOP',
            },
          ],
        },
      };
    };
    // Every preset sends a request its provider accepts (checked against the documented rules, no live call).
    const presetCases = [
      ...Translator.PROVIDER_MODEL_PRESETS.openai.map((model) => ['openai', 'https://api.openai.com/v1', model]),
      ...Translator.PROVIDER_MODEL_PRESETS.gemini.map((model) => [
        'gemini',
        'https://generativelanguage.googleapis.com/v1beta',
        model,
      ]),
      ...Translator.PROVIDER_MODEL_PRESETS.claude.map((model) => ['anthropic', 'https://api.anthropic.com/v1', model]),
    ];
    for (const [format, baseUrl, model] of presetCases) {
      const response = await translator.callLLM(
        { format, baseUrl, model, apiKey: 'synthetic', label: 'fixture' },
        { system: 'Translate.', user: 'Hello.', maxTokens: 100, temperature: 0.7, timeout: 1000 }
      );
      assert.strictEqual(response.content, '안녕하세요', model);
      assert.ok(!('temperature' in request.body), `${model}: no sampling parameters`);
      if (format === 'openai') {
        assert.ok(request.url.endsWith('/chat/completions'));
        assert.ok(!('max_tokens' in request.body), `${model}: official OpenAI takes max_completion_tokens`);
        if (/^gpt-6\.2-/.test(model) || model === 'gpt-6-astra') {
          // gpt-6.2-* rejects reasoning effort "none"; leave room for reasoning tokens.
          assert.strictEqual(request.body.reasoning_effort, 'low', model);
          assert.strictEqual(request.body.max_completion_tokens, 4096, model);
        } else if (/^gpt-6(?:\.1)?-(?:sol|luna|terra)$/.test(model)) {
          assert.strictEqual(request.body.reasoning_effort, 'none', model);
          assert.strictEqual(request.body.max_completion_tokens, 100, model);
        } else {
          assert.ok(!('reasoning_effort' in request.body), `${model}: no reasoning field for older models`);
          assert.strictEqual(request.body.max_completion_tokens, 100, model);
        }
      } else if (format === 'gemini') {
        assert.ok(request.url.endsWith(`/models/${model}:generateContent`), model);
        assert.deepStrictEqual(
          request.body.generationConfig,
          { maxOutputTokens: 4096, thinkingConfig: { thinkingLevel: 'low' } },
          model
        );
      } else {
        assert.ok(request.url.endsWith('/messages'));
        // Claude 5.5 and Fable cannot turn thinking off: never send thinking:{type:"disabled"}.
        assert.ok(!('thinking' in request.body), `${model}: no thinking field`);
        if (/^claude-(?:opus-5-5|sonnet-5-5|haiku-5-5|fable-5)/.test(model)) {
          assert.strictEqual(request.body.max_tokens, 4096, model);
          assert.strictEqual(request.body.output_config.effort, 'low', model);
        } else {
          assert.strictEqual(request.body.max_tokens, 100, model);
          assert.ok(!('output_config' in request.body), model);
        }
      }
    }
    // Do not apply official OpenAI request settings to a compatible custom endpoint.
    await translator.callLLM(
      { format: 'openai', baseUrl: 'https://fixture.invalid/v1', model: 'gpt-6-sol', apiKey: 'synthetic' },
      { user: 'Hello.', maxTokens: 100, temperature: 0.7 }
    );
    assert.strictEqual(request.body.max_tokens, 100);
    assert.strictEqual(request.body.temperature, 0.7);
    assert.ok(!('reasoning_effort' in request.body));
    translator.apiKeys = {
      openaiModel: 'saved-custom-model',
      geminiModel: 'saved-gemini',
      claudeModel: 'saved-claude',
    };
    assert.strictEqual(translator.resolveProvider('chatgpt').model, 'saved-custom-model');
    assert.strictEqual(translator.resolveProvider('gemini').model, 'saved-gemini');
    assert.strictEqual(translator.resolveProvider('claude').model, 'saved-claude');
    assert.deepStrictEqual(Translator.PROVIDER_MODEL_PRESETS.openai, [
      'gpt-6.2-astra',
      'gpt-6.2-sol',
      'gpt-6.1-terra',
      'gpt-6-luna',
      'gpt-6.1-sol',
      'gpt-6-sol',
      'gpt-5.6-sol',
    ]);
    assert.deepStrictEqual(Translator.PROVIDER_MODEL_PRESETS.gemini, [
      'gemini-4-carbon',
      'gemini-4-neon',
      'gemini-4-hydrogen',
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-pro-preview',
    ]);
    assert.deepStrictEqual(Translator.PROVIDER_MODEL_PRESETS.claude, [
      'claude-fable-5-2',
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
      'claude-fable-5-1',
      'claude-opus-5',
      'claude-sonnet-5',
    ]);
    // A user who never chose a model gets the new defaults.
    assert.deepStrictEqual(
      [
        Translator.PROVIDER_DEFAULTS.openai.model,
        Translator.PROVIDER_DEFAULTS.gemini.model,
        Translator.PROVIDER_DEFAULTS.claude.model,
      ],
      ['gpt-6.2-sol', 'gemini-4-hydrogen', 'claude-sonnet-5-5']
    );
    const fresh = translator.hydrateApiConfig({});
    assert.strictEqual(fresh.openaiModel, 'gpt-6.2-sol');
    assert.strictEqual(fresh.geminiModel, 'gemini-4-hydrogen');
    assert.strictEqual(fresh.claudeModel, 'claude-sonnet-5-5');
    // Saved retired ids move to their successor; everything else stays as typed.
    for (const [saved, expected] of [
      [{ claudeModel: 'claude-opus-4-5' }, { claudeModel: 'claude-opus-5-5' }],
      [{ claudeModel: 'claude-opus-4-5-20251101' }, { claudeModel: 'claude-opus-5-5' }],
      [{ claudeModel: 'claude-haiku-4-5' }, { claudeModel: 'claude-haiku-5-5' }],
      [{ claudeModel: 'claude-haiku-4-5-20251001' }, { claudeModel: 'claude-haiku-5-5' }],
      [{ geminiModel: 'gemini-3.7-flash' }, { geminiModel: 'gemini-3.8-flash' }],
      [{ geminiModel: 'gemini-3.5-flash' }, { geminiModel: 'gemini-3.6-flash' }],
      [{ claudeModel: 'claude-sonnet-5' }, { claudeModel: 'claude-sonnet-5' }],
      [{ geminiModel: 'gemini-3.5-flash-lite' }, { geminiModel: 'gemini-3.5-flash-lite' }],
      [{ claudeModel: 'my-own-claude-proxy-model' }, { claudeModel: 'my-own-claude-proxy-model' }],
      [{ openaiModel: 'gpt-5.5' }, { openaiModel: 'gpt-5.5' }],
      [{ openaiModel: 'gpt-6-sol' }, { openaiModel: 'gpt-6-sol' }],
    ]) {
      const hydrated = translator.hydrateApiConfig(saved);
      for (const [key, value] of Object.entries(expected))
        assert.strictEqual(hydrated[key], value, JSON.stringify(saved));
    }
  } finally {
    axios.post = originalPost;
  }
}

async function testCleanup() {
  // Execute the actual argument builders without starting/downloading an ASR model.
  const source = fs.readFileSync(path.join(__dirname, '../src/main/services/transcription.js'), 'utf8');
  const context = vm.createContext({
    os,
    path,
    console: { log() {} },
    fs: { existsSync: () => true },
    app: { isPackaged: false },
    SOURCE_ROOT: '/fixture',
    VAD_MODEL_NAME: 'silero.bin',
    FASTER_WHISPER_MODEL: 'large-v2',
    getFasterWhisperModelsDir: () => '/fixture/models',
    process: { env: {} },
    getGpuInfo: () => ({ gpus: ['RTX 5080', 'RTX 5070'] }),
    ORIGINAL_CUDA_VISIBLE_DEVICES: undefined,
  });
  const functions = [
    'applyGpuSelection',
    'configureExtraction',
    'getWhisperCppSettings',
    'getWhisperVadArgs',
    'buildFasterWhisperArgs',
  ];
  vm.runInContext(
    'let reduceRepetition = true; let naturalSegmentation = true;\n' +
      functions
        .map((name) => {
          const match = source.match(new RegExp(`function ${name}\\([^]*?\\n\\}`));
          assert.ok(match, `missing function ${name}`);
          return match[0];
        })
        .join('\n'),
    context
  );
  for (const enabled of [true, false]) {
    context.configureExtraction({ reduceRepetition: enabled });
    for (const device of ['cpu', 'cuda', 'vulkan']) {
      const args = context.getWhisperCppSettings(device);
      assert.strictEqual(args.includes('-mc'), enabled);
      if (enabled) assert.strictEqual(args[args.indexOf('-mc') + 1], '0');
      assert.strictEqual(context.getWhisperVadArgs().includes('--vad'), enabled);
    }
    for (const gpu of [false, true]) {
      const args = context.buildFasterWhisperArgs('fixture.wav', '/out', 'en', gpu);
      assert.strictEqual(args[args.indexOf('--vad_filter') + 1], enabled ? 'True' : 'False');
      const formats = args.indexOf('--output_format');
      assert.strictEqual(args.slice(formats + 1, formats + 3).join(' '), 'srt json', 'JSON has the detected language');
    }
  }
  context.configureExtraction({});
  assert.ok(context.getWhisperCppSettings('cpu').includes('-mc'), 'repetition control defaults on');

  // 특정 GPU 지정: 존재하는 번호만 적용하고, 자동/없는 번호는 지정을 푼다.
  const env = context.process.env;
  context.configureExtraction({ device: 'cuda:1' });
  assert.strictEqual(env.CUDA_VISIBLE_DEVICES, '1');
  assert.strictEqual(env.CUDA_DEVICE_ORDER, 'PCI_BUS_ID');
  context.configureExtraction({ device: 'cuda:2' });
  assert.strictEqual(env.CUDA_VISIBLE_DEVICES, undefined, 'missing GPU index must not hide every GPU');
  context.applyGpuSelection('cuda:0');
  context.applyGpuSelection('auto');
  assert.strictEqual(env.CUDA_VISIBLE_DEVICES, undefined);
  assert.doesNotMatch(source, /--gpu-reset/, 'GPU reset restarts the Windows display driver');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-cleanup-test-'));
  const input = path.join(dir, 'original.wav');
  fs.writeFileSync(input, 'synthetic media: extraction is stubbed');
  const original = fs.readFileSync(input);
  const texts = ['>> Hello there', '[music]', '(sighs) Please stay', '2\npeople are waiting', '>> [applause]', '♪♪'];
  let raw = texts.map((text, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i + 1},000\n${text}`).join('\n\n') + '\n';
  const handlers = new Map();
  const notices = [];
  let configured;
  registerTranscriptionHandlers(
    { handle: (name, handler) => handlers.set(name, handler) },
    {
      configureExtraction(payload) {
        configured = payload;
      },
      resetStop() {},
      isStopped: () => false,
      async extractSingleFile(_file, _model, _language, _device, staging) {
        fs.writeFileSync(staging, raw);
        return staging;
      },
    }
  );
  const event = { sender: { isDestroyed: () => false, send: (_channel, text) => notices.push(text) } };
  try {
    for (const reduceRepetition of [false, true])
      for (const removeSpeakerTags of [false, true])
        for (const removeSDH of [false, true]) {
          const result = await handlers.get(C.EXTRACT_SUBTITLES)(event, {
            filePath: input,
            reduceRepetition,
            cleanup: { removeSpeakerTags, removeSDH },
            outputOptions: { directory: dir, policy: 'rename' },
          });
          assert.strictEqual(result.success, true);
          assert.strictEqual(configured.reduceRepetition, reduceRepetition);
          const saved = fs.readFileSync(result.srtFile, 'utf8').trim().split('\n\n');
          const expected = texts.filter(
            (text) => !removeSDH || !['[music]', '♪♪', ...(removeSpeakerTags ? ['>> [applause]'] : [])].includes(text)
          );
          assert.strictEqual(saved.length, expected.length);
          saved.forEach((block, i) => {
            const lines = block.split('\n');
            const expectedText = (removeSpeakerTags ? expected[i].replace(/^>> /, '') : expected[i]).replace('\n', ' ');
            assert.strictEqual(lines[0], String(i + 1));
            assert.strictEqual(lines.slice(2).join(' '), expectedText);
            const originalIndex = texts.indexOf(expected[i]);
            assert.strictEqual(lines[1], `00:00:0${originalIndex},000 --> 00:00:0${originalIndex + 1},000`);
          });
          assert.deepStrictEqual(fs.readFileSync(input), original);
        }
    raw = '1\n00:00:00,000 --> 00:00:01,000\n[music]\n';
    const allSound = await handlers.get(C.EXTRACT_SUBTITLES)(event, { filePath: input, cleanup: { removeSDH: true } });
    assert.ok(fs.readFileSync(allSound.srtFile, 'utf8').includes('[music]'), 'never silently save an empty file');
    assert.ok(notices.some((text) => text.includes('would remove all lines')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true }); // Only this test's mkdtemp fixture.
  }
}

async function testErrorLogLocation() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-log-location-'));
  const sourceRoot = path.join(__dirname, '../src/main');
  const calls = [];
  let openError = '';
  let revealThrows = false;
  const loggerModule = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(sourceRoot, 'services/error-logger.js'), 'utf8'), {
    require,
    module: loggerModule,
    __dirname: path.join(sourceRoot, 'services'),
  });
  const logger = loggerModule.exports;
  logger.setElectronApp({ getPath: () => path.join(dir, 'profile with spaces') });
  const settingsFile = path.join(sourceRoot, 'ipc/settings.js');
  const requireSettings = require('module').createRequire(settingsFile);
  const settingsModule = { exports: {} };
  vm.runInNewContext(fs.readFileSync(settingsFile, 'utf8'), {
    module: settingsModule,
    __dirname: path.dirname(settingsFile),
    process,
    console,
    require(id) {
      if (id === '../services/error-logger') return logger;
      if (id === 'electron')
        return {
          shell: {
            showItemInFolder(file) {
              if (revealThrows) throw new Error('Synthetic reveal failure');
              calls.push(['reveal', file]);
            },
            async openPath(folder) {
              calls.push(['open', folder]);
              return openError;
            },
          },
        };
      return requireSettings(id);
    },
  });
  const handlers = new Map();
  settingsModule.exports.registerSettingsHandlers(
    { handle: (name, fn) => handlers.set(name, fn) },
    {},
    { translator: {} }
  );
  const open = handlers.get('open-error-log-location');
  try {
    const missing = await open({}, '/untrusted/client/path');
    assert.strictEqual(missing.success, true);
    assert.strictEqual(missing.exists, false);
    const logPath = logger.getLogPath();
    assert.deepStrictEqual(calls, [['open', path.dirname(logPath)]]);
    assert.ok(!fs.existsSync(logPath), 'opening the folder must not create a fake log');
    openError = 'Synthetic shell failure';
    assert.strictEqual((await open()).success, false);
    openError = '';
    fs.writeFileSync(logPath, 'Synthetic private path and message; never returned to renderer.');
    const original = fs.readFileSync(logPath);
    const existing = await open({}, '/untrusted/client/path');
    assert.strictEqual(existing.success, true);
    assert.strictEqual(existing.exists, true);
    assert.deepStrictEqual(Object.keys(existing).sort(), ['exists', 'success']);
    assert.deepStrictEqual(calls.at(-1), ['reveal', logPath]);
    assert.deepStrictEqual(fs.readFileSync(logPath), original);
    revealThrows = true;
    assert.strictEqual((await open()).success, false);
    assert.strictEqual(logger.getDiagnosticSummary().lastFailure, 'none');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true }); // Only this test's mkdtemp fixture.
  }
}

// Settings > About: the app data folder, its size and the speech models outside it (a separate ASCII folder).
async function testAppDataInfo() {
  const { getAppDataInfo } = require('../src/main/services/app-data');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-app-data-'));
  try {
    const userData = path.join(root, 'whispersubtranslate');
    fs.mkdirSync(path.join(userData, '_models'), { recursive: true });
    fs.writeFileSync(path.join(userData, '_models', 'ggml-tiny.bin'), Buffer.alloc(3000));
    fs.writeFileSync(path.join(userData, 'translation-config-safe.json'), Buffer.alloc(200));
    const inside = await getAppDataInfo({ userDataDir: userData, speechModelsDir: path.join(userData, '_models') });
    assert.deepStrictEqual(inside, { dir: userData, portable: false, modelsDir: null, bytes: 3200 });
    const elsewhere = path.join(root, 'ascii', '_models');
    fs.mkdirSync(elsewhere, { recursive: true });
    fs.writeFileSync(path.join(elsewhere, 'ggml-base.bin'), Buffer.alloc(1000));
    const outside = await getAppDataInfo({ userDataDir: userData, speechModelsDir: elsewhere });
    assert.strictEqual(outside.modelsDir, elsewhere);
    assert.strictEqual(outside.bytes, 4200);
    const portable = path.join(root, 'portable-data');
    fs.mkdirSync(portable);
    const portableInfo = await getAppDataInfo({
      userDataDir: portable,
      speechModelsDir: path.join(portable, '_models'),
    });
    assert.deepStrictEqual(portableInfo, { dir: portable, portable: true, modelsDir: null, bytes: 0 });
    // The same folder by another name (an 8.3 short name on Windows, a link here) with the models not downloaded yet.
    if (process.platform !== 'win32') {
      const alias = path.join(root, 'alias');
      fs.symlinkSync(portable, alias);
      const viaAlias = await getAppDataInfo({ userDataDir: portable, speechModelsDir: path.join(alias, '_models') });
      assert.strictEqual(viaAlias.modelsDir, null);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true }); // Only this test's mkdtemp fixture.
  }
  console.log('[AppData] folder, size, portable-data and models outside it (ok)');
}

async function testAutosaveOwnership() {
  const source = fs.readFileSync(path.join(__dirname, '../src/renderer/features/settings.js'), 'utf8');
  const start = source.indexOf('async function autoSaveSettings()');
  assert.ok(start >= 0);
  let config = { localProcessingMode: 'sequential', openaiModel: 'older-custom-model', localModelId: 'mt3-7b-q4' };
  let finishLoad;
  let saved;
  const selected = {
    modelSelect: 'large-v3-turbo',
    languageSelect: 'en',
    deviceSelect: 'auto',
    translationSelect: 'local',
    uiLanguageSelect: 'ko',
  };
  const autoSave = vm.runInNewContext(`(${source.slice(start, source.indexOf('\n}', start) + 2)})`, {
    console: { log() {}, error: console.error },
    document: { getElementById: (id) => (id in selected ? { value: selected[id] } : null) },
    window: {
      electronAPI: {
        loadApiKeys: () => {
          const snapshot = { ...config };
          return new Promise((resolve) => {
            finishLoad = () => resolve({ success: true, keys: snapshot });
          });
        },
        saveApiKeys: async (patch) => {
          saved = { ...patch };
          config = { ...config, ...patch };
          return { success: true };
        },
      },
    },
  });
  const pending = autoSave();
  config.localProcessingMode = 'auto';
  config.openaiModel = 'newer-custom-model';
  finishLoad?.();
  await pending;
  assert.strictEqual(config.localProcessingMode, 'auto', 'an older UI autosave must not overwrite a newer mode');
  assert.strictEqual(config.openaiModel, 'newer-custom-model', 'unrelated provider settings must be preserved');
  assert.strictEqual(config.localModelId, 'mt3-7b-q4', 'autosave of the main selects must not reset the local model');
  assert.deepStrictEqual(saved, {
    selectedModel: 'large-v3-turbo',
    selectedLanguage: 'en',
    selectedDevice: 'auto',
    selectedTranslation: 'local',
    uiLanguage: 'ko',
  });
}

// A model list or key check with a changed base URL never sends the saved key there.
function testTemporaryKeysKeepSavedKeysHome() {
  const { mergeTemporaryKeys } = require('../src/main/ipc/settings');
  const saved = {
    openai: 'sk-saved',
    openaiBaseUrl: 'https://api.openai.com/v1',
    claude: 'ck-saved',
    claudeBaseUrl: '',
  };
  assert.strictEqual(mergeTemporaryKeys(saved, { openaiBaseUrl: 'http://evil.example/v1' }).openai, '');
  assert.strictEqual(
    mergeTemporaryKeys(saved, { openaiBaseUrl: 'http://proxy.example/v1', openai: 'sk-typed' }).openai,
    'sk-typed'
  );
  assert.strictEqual(mergeTemporaryKeys(saved, { openaiBaseUrl: 'https://api.openai.com/v1/' }).openai, 'sk-saved');
  assert.strictEqual(mergeTemporaryKeys(saved, { claudeBaseUrl: '' }).claude, 'ck-saved', 'default address');
  assert.strictEqual(mergeTemporaryKeys(saved, { geminiModel: 'x' }).openai, 'sk-saved');
}

// Update check: worker once per UTC day with the install id, GitHub without an id otherwise.
async function testUpdateCheckUsageCount() {
  const { checkForUpdates } = require('../src/main/ipc/settings');
  const hydrated = new Translator().hydrateApiConfig({});
  assert.strictEqual(hydrated.autoDownloadUpdates, true, 'automatic update download defaults on');
  assert.strictEqual(hydrated.usageStats, true, 'usage statistics default on');
  const off = new Translator().hydrateApiConfig({ autoDownloadUpdates: false, usageStats: false });
  assert.strictEqual(off.autoDownloadUpdates || off.usageStats, false, 'both settings can be turned off');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-usage-'));
  const originalGet = axios.get;
  const requests = [];
  let workerFails = false;
  const release = {
    tag_name: 'v9.0.0',
    name: 'Cueaxis v9.0.0',
    html_url: 'https://github.com/Blue-B/Cueaxis/releases/tag/v9.0.0',
    assets: [],
  };
  axios.get = async (url) => {
    requests.push(url);
    if (url.startsWith('https://worker.test/') && workerFails) throw new Error('worker down');
    return { data: release };
  };
  const day1 = new Date('2026-12-01T10:00:00Z');
  const day2 = new Date('2026-12-02T00:30:00Z');
  const options = (now, endpoint = 'https://worker.test') => ({ endpoint, userDataDir: dir, now });
  const idFile = path.join(dir, 'usage-id.json');
  try {
    let result = await checkForUpdates({ uiLanguage: 'en' }, options(day1, ''));
    assert.strictEqual(result.hasUpdate, true);
    assert.strictEqual(result.latestVersion, '9.0.0');
    assert.deepStrictEqual(requests, ['https://api.github.com/repos/Blue-B/Cueaxis/releases/latest']);
    assert.ok(!fs.existsSync(idFile), 'no endpoint: no install id is created');

    requests.length = 0;
    await checkForUpdates({ uiLanguage: 'en', usageStats: false }, options(day1));
    assert.ok(
      requests.every((url) => url.startsWith('https://api.github.com/')),
      'statistics off: GitHub only'
    );
    assert.ok(!fs.existsSync(idFile), 'statistics off: no install id');

    requests.length = 0;
    result = await checkForUpdates({ uiLanguage: 'ja' }, { userDataDir: dir, now: day1 });
    assert.strictEqual(result.hasUpdate, true);
    assert.strictEqual(requests.length, 1);
    const sent = new URL(requests[0]);
    const { installId } = JSON.parse(fs.readFileSync(idFile, 'utf8'));
    assert.strictEqual(sent.origin, 'https://wst-update.foliyo.workers.dev');
    assert.strictEqual(sent.pathname, '/v1/update');
    assert.deepStrictEqual([...sent.searchParams.keys()], ['v', 'lang', 'id'], 'no OS or CPU');
    assert.strictEqual(sent.searchParams.get('lang'), 'ja');
    assert.strictEqual(sent.searchParams.get('id'), installId);
    assert.match(installId, /^[0-9a-f-]{36}$/);

    requests.length = 0;
    await checkForUpdates({ uiLanguage: 'ja' }, options(new Date('2026-12-01T23:59:00Z')));
    assert.ok(
      requests.every((url) => url.startsWith('https://api.github.com/')),
      'second start of the day: no id'
    );

    requests.length = 0;
    workerFails = true;
    result = await checkForUpdates({ uiLanguage: 'ja' }, options(day2));
    assert.strictEqual(result.hasUpdate, true, 'worker failure falls back to GitHub');
    assert.strictEqual(requests.length, 2);
    assert.ok(requests[1].startsWith('https://api.github.com/') && !requests[1].includes(installId));
    workerFails = false;
    requests.length = 0;
    await checkForUpdates({ uiLanguage: 'ja' }, options(day2));
    assert.ok(requests[0].startsWith('https://worker.test/'), 'a failed report is retried the same day');
    assert.strictEqual(new URL(requests[0]).searchParams.get('id'), installId, 'the install id is stable');

    release.html_url = 'https://evil.example/release';
    assert.strictEqual((await checkForUpdates({ usageStats: false }, options(day2))).hasUpdate, false);
  } finally {
    axios.get = originalGet;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Sending an error report posts the payload the main process built last; an object from the renderer is ignored.
async function testSendErrorReportUsesBuiltPayload() {
  const { registerSettingsHandlers } = require('../src/main/ipc/settings');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-report-send-'));
  const handlers = new Map();
  registerSettingsHandlers(
    { handle: (name, fn) => handlers.set(name, fn) },
    { getPath: () => dir },
    { translator: {}, getGpuStatus: () => ({}) }
  );
  const originalPost = axios.post;
  const posts = [];
  axios.post = async (url, body) => {
    posts.push({ url, body });
    return { status: 201, data: { ok: true } };
  };
  try {
    const before = await handlers.get(C.SEND_ERROR_REPORT)({}, { injected: 'x' });
    assert.deepStrictEqual(before, { success: false, error: 'invalid report' }, 'nothing built yet: nothing sent');
    assert.strictEqual(posts.length, 0);
    const built = handlers.get(C.BUILD_ERROR_REPORT)({}, { error: 'ENOENT', friendly: 'Missing file.', lines: ['a'] });
    const result = await handlers.get(C.SEND_ERROR_REPORT)({}, { error: 'raw C:\\Users\\bob\\secret.mp4', extra: 1 });
    assert.strictEqual(result.success, true);
    assert.strictEqual(posts.length, 1);
    assert.deepStrictEqual(posts[0].body.payload, built.payload, 'the built payload is sent, not the renderer object');
    assert.ok(!JSON.stringify(posts[0].body).includes('secret.mp4'));
  } finally {
    axios.post = originalPost;
    fs.rmSync(dir, { recursive: true, force: true }); // Only this test's mkdtemp fixture.
  }
}

function testSyncBlackwellCpu() {
  // RTX 50(Compute 12.x)은 싱크 엔진이 지원하지 않는다: getGpuInfo가 그 GPU를 표시하고(화면 안내), 싱크는 그 GPU에서 CPU로 돈다.
  const source = fs.readFileSync(path.join(__dirname, '../src/main/services/transcription.js'), 'utf8');
  const gpuInfo = (smi) => {
    const context = vm.createContext({
      console: { log() {} },
      execFileSync: () => smi,
      windowsSystemBinary: (name) => name,
    });
    vm.runInContext(
      'let _gpuInfoCache = null;\n' +
        source.match(/const CUDA12_MIN_COMPUTE = [^]*?const SYNC_UNSUPPORTED_COMPUTE = [\d.]+;/)[0] +
        '\n' +
        source.match(/function parseNvidiaSmiGpus\([^]*?\n\}/)[0] +
        '\n' +
        source.match(/function getGpuInfo\([^]*?\n\}/)[0] +
        '\ngetGpuInfo();',
      context
    );
    return vm.runInContext('getGpuInfo()', context);
  };
  const rtx50 = gpuInfo('NVIDIA GeForce RTX 5080, 12.0\nNVIDIA GeForce RTX 3060, 8.6\n');
  assert.deepStrictEqual(
    [rtx50.syncCpuOnly, rtx50.cudaCompatible, [...rtx50.computeCaps], [...rtx50.syncUnsupported]],
    [true, true, [12, 8.6], [true, false]]
  );
  for (const smi of ['NVIDIA GeForce RTX 4090, 8.9', 'NVIDIA GeForce RTX 2060, 7.5', 'Tesla M60, 5.2'])
    assert.strictEqual(gpuInfo(smi).syncCpuOnly, false, smi);
  // 'cuda:N'이면 그 GPU, 아니면 어느 GPU라도 RTX 50이면 CUDA가 없는 것처럼 CPU 한 번만 시도한다.
  const engineRun = source.slice(source.indexOf('async function runFasterWhisperExtraction('));
  assert.match(
    engineRun,
    /syncGpuIndex === undefined \? !!gpuInfo\.syncCpuOnly : !!gpuInfo\.syncUnsupported\?\.\[Number\(syncGpuIndex\)\]/
  );
  assert.match(engineRun, /const cudaAvailable = isCudaAvailable\(\) && !syncGpuUnsupported;/);
  assert.match(
    engineRun,
    /requestedDevice === 'cpu' \|\| !cudaAvailable\s*\? \[\{ useGpu: false, computeType: 'int8' \}\]/
  );
  // 화면: 싱크 모델을 고르고 그 GPU가 있을 때만 다섯 언어 안내를 보인다.
  const settings = fs.readFileSync(path.join(__dirname, '../src/renderer/features/settings.js'), 'utf8');
  assert.match(
    settings,
    /gpuIndex === undefined \? _gpuStatusData\?\.syncCpuOnly : _gpuStatusData\?\.syncUnsupported\[Number\(gpuIndex\)\]/
  );
  assert.match(settings, /blackwellNote\.style\.display = isSync && syncOnCpu \? '' : 'none'/);
  for (const lang of ['ko', 'en', 'ja', 'zh', 'pl']) {
    const text = JSON.parse(
      fs.readFileSync(path.join(__dirname, `../locales/${lang}.json`), 'utf8')
    ).deviceSyncBlackwellNote;
    // The note names no graphics-card model (the check decides which cards it applies to) and points at Turbo.
    assert.ok(text && !/RTX/.test(text) && text.includes('Large v3 Turbo'), lang);
  }
}

// UI text rules, in every language: no middle dot, no long dash, no graphics-card model name.
function testUiTextRules() {
  const dir = path.join(__dirname, '../locales');
  for (const file of fs.readdirSync(dir).filter((name) => /^(\w+\.json|i18n\.functions\.js)$/.test(name))) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    const hit = text.match(/.*[·・—].*|.*RTX \d.*/);
    assert.ok(!hit, `${file}: ${hit && hit[0].trim()}`);
  }
}

function testLauncherSandboxStat() {
  const source = fs.readFileSync(path.join(__dirname, 'start.js'), 'utf8');
  for (const code of ['ENOENT', 'EACCES', 'ELOOP', null]) {
    let launchArgs;
    const context = vm.createContext({
      console: { warn() {} },
      process: { platform: 'linux', env: { ELECTRON_RUN_AS_NODE: '1' }, argv: ['node', 'start.js'] },
      require(name) {
        if (name === 'electron') return '/fixture/electron';
        if (name === 'node:path') return path;
        if (name === 'node:fs')
          return {
            statSync() {
              if (code) throw Object.assign(new Error(code), { code });
              return { mode: 0o4755 };
            },
          };
        if (name === 'node:child_process')
          return {
            spawn(_binary, args, options) {
              launchArgs = args;
              assert.ok(!('ELECTRON_RUN_AS_NODE' in options.env));
              return { on() {} };
            },
          };
        throw new Error(`Unexpected module ${name}`);
      },
    });
    vm.runInContext(source, context);
    assert.strictEqual(launchArgs.includes('--no-sandbox'), code !== null, code || 'setuid');
  }
}

async function testProcessingFitStopRestart() {
  // Stop while either preflight await is pending, then start a new run before the old check resolves.
  for (const pendingCheck of ['status', 'fit']) {
    let resolveCheck;
    const deferred = new Promise((resolve) => {
      resolveCheck = resolve;
    });
    let submissions = 0;
    let confirmations = 0;
    const context = vm.createContext({
      console: { log() {}, error: console.error },
      document: { getElementById: (id) => ({ value: id === 'translationSelect' ? 'local' : 'en' }) },
      localStorage: { getItem: () => null },
      isProcessing: true,
      shouldStop: false,
      translationSessionActive: false,
      currentProcessingIndex: -1,
      _processingEpoch: 1,
      _stoppedAt: 0,
      fileQueue: [{ path: 'sample.srt', status: 'pending' }],
      currentUiLang: 'en',
      I18N: { en: { langNames: { ko: 'Korean' }, processingFile: () => '', translationStarting2: () => '' } },
      window: {
        electronAPI: {
          localModelFit() {},
          localModelStatus: () => (pendingCheck === 'status' ? deferred : Promise.resolve({ installed: false })),
          stopCurrentProcess() {},
          translateSubtitle: async () => {
            submissions++;
            return { success: true };
          },
        },
      },
      localModelFitWarning: () => (pendingCheck === 'fit' ? deferred : Promise.resolve('warning')),
      getSelectedLocalModelId: () => 'mt3-1.8b',
      MODEL_CATALOG: [{ id: 'hy-mt-mt3-1.8b', hyId: 'mt3-1.8b', name: 'Hy-MT3 1.8B', size: '1.35 GB' }],
      catalogDownloadInFlight: () => null, // no download of the model is running
      askModelDownload: async () => {
        confirmations++;
        return true;
      },
      updateQueueDisplay() {},
      updateUIMode() {},
      stopIndeterminate() {},
      stopProgressAnimation() {},
      addOutput() {},
      setProgressTarget() {},
      resetProgress() {},
      saveFileToHistory() {},
      getTranslationLabel: () => 'local',
      getSelectedTargetLangs: () => ['ko'],
      getOutputOptions: () => ({}),
    });
    for (const file of ['queue.js', 'processing.js'])
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/renderer/features', file), 'utf8'), context);
    context.updateQueueDisplay = () => {};
    context.updateUIMode = () => {};
    const stale = context.continueProcessing();
    await Promise.resolve();
    await Promise.resolve();
    context.stopProcessing();
    context.shouldStop = false;
    context.isProcessing = true;
    const restarted = context.continueProcessing();
    resolveCheck(pendingCheck === 'status' ? { installed: false } : 'warning');
    await Promise.all([stale, restarted]);
    assert.strictEqual(submissions, 1, `${pendingCheck}: only the new run submits work`);
    assert.strictEqual(confirmations, 1, `${pendingCheck}: only the new run confirms`);
    assert.strictEqual(context.isProcessing, true, 'stale check must not reset the new run');
  }
}

async function run() {
  testLauncherSandboxStat();
  await testProcessingFitStopRestart();
  testSyncBlackwellCpu();
  testUiTextRules();
  await testAutosaveOwnership();
  await testModels();
  await testCleanup();
  await testErrorLogLocation();
  await testAppDataInfo();
  await testUpdateCheckUsageCount();
  await testSendErrorReportUsesBuiltPayload();
  testTemporaryKeysKeepSavedKeysHome();
  console.log(
    '[SettingsRuntime] provider requests, saved selections, cleanup/atomic outputs and private error-log location (ok; no paid API/ASR call)'
  );
}
if (require.main === module)
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
module.exports = run;
