'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const axios = require('axios');
const C = require('../src/shared/ipc-channels');
const { writeFileAtomic } = require('../src/main/services/file-safety');
const { registerTranscriptionHandlers } = require('../src/main/ipc/transcription');
const { registerTranslationHandlers } = require('../src/main/ipc/translation');
const Translator = require('../src/main/services/translator');
const logger = require('../src/main/services/error-logger');

async function runNumericSubtitleTests(translator, dir) {
  const cues = [
    ['I have\n2\napples', '사과가 2개 있습니다'],
    ['3\npeople are waiting', '3명이 기다립니다'],
    ['My room is\n204', '제 방은 204호입니다'],
    ['1\n2\n3\nReady', '1 2 3 준비됐습니다'],
    ['Hello there', '안녕하세요'],
    ['42', '42'],
    ['7\n8', '7\n8'],
  ];
  const timestamp = '00:00:01,000 --> 00:00:02,000';
  const makeSrt = (translated, separator = '\n\n') =>
    cues.map((cue, index) => `${index + 1}\n${timestamp}\n${cue[translated ? 1 : 0]}`).join(separator);
  for (const contextAware of [false, true]) {
    translator.supportsContextAware = () => contextAware;
    const translate = async (texts) => {
      assert.deepStrictEqual(
        texts,
        cues.slice(0, 5).map(([text]) => text.replace(/\n/g, ' ')),
        'numbers inside dialogue must reach the translator with their surrounding words'
      );
      return cues.slice(0, 5).map(([, text]) => text);
    };
    translator.translateBatch = translate;
    translator.translateContextAwareBatch = translate;
    for (const separator of ['\n\n', '\n']) {
      for (const newline of ['\n', '\r\n']) {
        const input = makeSrt(false, separator).replace(/\n/g, newline);
        const output = await translator.translateSRTContent(input, 'local', 'ko');
        assert.strictEqual(output.replace(/\r\n/g, '\n'), makeSrt(true, separator));
      }
    }
  }
  // Exercise the real file/formatting path as well as the shared parser.
  const input = path.join(dir, 'numeric.srt');
  const output = path.join(dir, 'numeric_ko.srt');
  fs.writeFileSync(input, makeSrt(false));
  await translator.translateSRTFile(input, output, 'local', 'ko');
  assert.strictEqual(fs.readFileSync(input, 'utf8'), makeSrt(false));
  assert.strictEqual(fs.readFileSync(output, 'utf8').trim(), makeSrt(true).replace('7\n8', '7 8'));
  translator.supportsContextAware = () => false;
  console.log('[NumericSRT] dialogue numbers, numeric-only cues, indices, LF/CRLF and saved output (ok)');
}

// Output names (issue #85): players load video.srt and list video.<lang>.srt as a language track.
async function runSubtitleNamingTests(dir) {
  const transcriptText = '1\n00:00:01,000 --> 00:00:02,000\nKonnichiwa\n';
  const handlers = new Map();
  const ipc = { handle: (name, handler) => handlers.set(name, handler) };
  const event = { sender: { isDestroyed: () => false, send() {} } };
  let detected = null;
  registerTranscriptionHandlers(ipc, {
    configureExtraction() {},
    resetStop() {},
    isStopped: () => false,
    getDetectedLanguage: () => detected,
    async extractSingleFile(_file, _model, _language, _device, staging) {
      fs.writeFileSync(staging, transcriptText);
      return staging;
    },
  });
  const translator = new Translator();
  translator.logError = () => {};
  translator.supportsContextAware = () => false;
  const failing = new Set();
  translator.translateBatch = async (texts, _method, lang) => {
    if (failing.has(lang)) throw new Error(`synthetic ${lang} failure`);
    return texts.map(() => `text in ${lang}`);
  };
  registerTranslationHandlers(ipc, translator);
  const extract = handlers.get(C.EXTRACT_SUBTITLES);
  const translate = handlers.get(C.TRANSLATE_SUBTITLE);
  const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
  const names = () =>
    fs
      .readdirSync(dir)
      .filter((name) => !name.startsWith('.wst-'))
      .sort();
  const reset = () => {
    for (const name of fs.readdirSync(dir)) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  };
  // The renderer builds the request; this drives the same helper with its real code.
  const renderer = vm.createContext({
    document: { getElementById: () => ({ value: 'auto' }) },
    getSelectedTargetLangs: () => targets,
    getOutputOptions: () => outputOptions,
    localStorage: { getItem: () => null },
    isSaveOriginalOn: () => saveOriginal,
    _processingEpoch: 1,
    saveFileToHistory() {},
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/renderer/features/processing.js'), 'utf8'), renderer);
  let targets = ['ko'];
  let saveOriginal = true;
  let outputOptions = { policy: 'rename' };
  // Extract then translate, as continueProcessing does for a video with translation.
  async function videoRun(video, language, file = {}) {
    const extracted = await extract(event, { filePath: path.join(dir, video), language, outputOptions });
    assert.strictEqual(extracted.success, true);
    const entry = extracted.results[0];
    const request = renderer.translationRequest(file, entry.srtPath, 'mymemory', language, false, entry);
    const result = await translate(event, request);
    renderer.applyTranslationResult(file, result);
    return { extracted, result, file };
  }

  // Japanese chosen, Korean target: the translation plays as video.srt, the transcript is video.ja.srt.
  let run = await videoRun('video.mp4', 'ja');
  assert.deepStrictEqual(names(), ['video.ja.srt', 'video.srt']);
  assert.match(read('video.srt'), /text in ko/);
  assert.strictEqual(read('video.ja.srt'), transcriptText);
  assert.deepStrictEqual({ ...run.result.outputs }, { ko: path.join(dir, 'video.srt') });
  assert.strictEqual(run.file.translationInput, path.join(dir, 'video.ja.srt'));

  // Auto with a detected language, several targets, a name with dots and non-ASCII characters.
  reset();
  detected = 'ja';
  targets = ['ko', 'en', 'zh'];
  run = await videoRun('ep.01 한글 v1.2.mkv', 'auto');
  assert.strictEqual(run.extracted.results[0].language, 'ja');
  assert.deepStrictEqual(names(), [
    'ep.01 한글 v1.2.en.srt',
    'ep.01 한글 v1.2.ja.srt',
    'ep.01 한글 v1.2.srt',
    'ep.01 한글 v1.2.zh.srt',
  ]);
  assert.match(read('ep.01 한글 v1.2.srt'), /text in ko/);
  assert.match(read('ep.01 한글 v1.2.zh.srt'), /text in zh/, 'later languages read the moved transcript');
  assert.strictEqual(read('ep.01 한글 v1.2.ja.srt'), transcriptText);

  // Auto and nothing detected: the transcript keeps video.srt, translations are video.<lang>.srt.
  reset();
  detected = null;
  targets = ['ko'];
  await videoRun('video.mp4', 'auto');
  assert.deepStrictEqual(names(), ['video.ko.srt', 'video.srt']);
  assert.strictEqual(read('video.srt'), transcriptText);

  // Source language is also a target (Korean video to Korean and English): the transcript keeps video.srt.
  reset();
  targets = ['ko', 'en'];
  await videoRun('video.mp4', 'ko');
  assert.deepStrictEqual(names(), ['video.en.srt', 'video.ko.srt', 'video.srt']);
  assert.strictEqual(read('video.srt'), transcriptText);

  // "Also save the original subtitles" OFF: only the translated files remain once every language succeeded.
  reset();
  saveOriginal = false;
  targets = ['ko'];
  await videoRun('video.mp4', 'ja');
  assert.deepStrictEqual(names(), ['video.srt'], 'the transcript moved to video.ja.srt is removed');
  assert.match(read('video.srt'), /text in ko/);
  reset();
  detected = null;
  await videoRun('video.mp4', 'auto');
  assert.deepStrictEqual(names(), ['video.ko.srt'], 'the transcript that kept video.srt is removed');
  // A failed language keeps the original; a partial run keeps it too, and the retry that finishes removes it.
  reset();
  targets = ['ko'];
  failing.add('ko');
  run = await videoRun('video.mp4', 'ja');
  assert.deepStrictEqual(names(), ['video.srt'], 'nothing is removed when the translation failed');
  assert.strictEqual(read('video.srt'), transcriptText);
  failing.clear();
  reset();
  targets = ['ko', 'en'];
  failing.add('en');
  run = await videoRun('video.mp4', 'ja');
  assert.deepStrictEqual(names(), ['video.ja.srt', 'video.srt'], 'a partial run keeps the original');
  failing.clear();
  run.file.retryTranslation = true;
  const finishing = await translate(
    event,
    renderer.translationRequest(run.file, run.file.translationInput, 'none', 'ja')
  );
  assert.strictEqual(finishing.success, true);
  assert.deepStrictEqual(names(), ['video.en.srt', 'video.srt'], 'the retry that completes the languages removes it');
  // An SRT the user added is never removed, whatever the setting.
  reset();
  targets = ['ko'];
  fs.writeFileSync(path.join(dir, 'mine.srt'), transcriptText);
  const mine = await translate(
    event,
    renderer.translationRequest({}, path.join(dir, 'mine.srt'), 'mymemory', 'auto', false)
  );
  assert.strictEqual(mine.success, true);
  assert.ok(names().includes('mine.srt'), 'the user SRT stays');
  assert.strictEqual(
    renderer.translationRequest({}, path.join(dir, 'mine.srt'), 'mymemory', 'auto', false).removeOriginal,
    false
  );
  saveOriginal = true;
  detected = 'ja';

  // No translation: the transcript stays video.srt (extraction alone).
  reset();
  await extract(event, { filePath: path.join(dir, 'video.mp4'), language: 'ja', outputOptions });
  assert.deepStrictEqual(names(), ['video.srt']);

  // The first target fails: video.srt is still the transcript. Retrying it then does the move.
  reset();
  targets = ['ko', 'en'];
  failing.add('ko');
  run = await videoRun('video.mp4', 'ja');
  assert.deepStrictEqual(Array.from(run.result.failedLangs), ['ko']);
  assert.deepStrictEqual(names(), ['video.en.srt', 'video.srt']);
  assert.strictEqual(read('video.srt'), transcriptText);
  failing.clear();
  run.file.retryTranslation = true;
  let retry = await translate(event, renderer.translationRequest(run.file, run.file.translationInput, 'none', 'ja'));
  assert.strictEqual(retry.success, true);
  assert.deepStrictEqual(names(), ['video.en.srt', 'video.ja.srt', 'video.srt']);
  assert.match(read('video.srt'), /text in ko/);
  assert.strictEqual(read('video.ja.srt'), transcriptText);

  // A later target fails: the retry finds the transcript under its new name and writes video.en.srt.
  reset();
  failing.add('en');
  run = await videoRun('video.mp4', 'ja');
  assert.deepStrictEqual(names(), ['video.ja.srt', 'video.srt']);
  failing.clear();
  run.file.retryTranslation = true;
  const retryRequest = renderer.translationRequest(run.file, run.file.translationInput, 'none', 'ja');
  assert.strictEqual(retryRequest.filePath, path.join(dir, 'video.ja.srt'));
  retry = await translate(event, retryRequest);
  renderer.applyTranslationResult(run.file, retry);
  assert.deepStrictEqual(names(), ['video.en.srt', 'video.ja.srt', 'video.srt']);
  assert.match(read('video.en.srt'), /text in en/);
  assert.match(read('video.srt'), /text in ko/, 'the first translation is not redone');

  // A player holds video.srt (Windows refuses the replace): no transcript copy is left, and the retry writes video.ja.srt.
  reset();
  targets = ['ko'];
  const renameSync = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (to === path.join(dir, 'video.srt'))
      throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
    return renameSync(from, to);
  };
  try {
    run = await videoRun('video.mp4', 'ja');
  } finally {
    fs.renameSync = renameSync;
  }
  assert.deepStrictEqual(Array.from(run.result.failedLangs), ['ko']);
  assert.deepStrictEqual(fs.readdirSync(dir), ['video.srt'], 'no copy or temporary file left');
  assert.strictEqual(read('video.srt'), transcriptText);
  run.file.retryTranslation = true;
  retry = await translate(event, renderer.translationRequest(run.file, run.file.translationInput, 'none', 'ja'));
  assert.strictEqual(retry.success, true);
  assert.deepStrictEqual(names(), ['video.ja.srt', 'video.srt']);
  assert.strictEqual(read('video.ja.srt'), transcriptText);

  // Collisions with files from an earlier run, for each policy.
  const earlier = () => {
    reset();
    fs.writeFileSync(path.join(dir, 'video.srt'), 'old ko');
    fs.writeFileSync(path.join(dir, 'video.ja.srt'), 'old ja');
    fs.writeFileSync(path.join(dir, 'video_ko.srt'), 'from 2.5.2');
  };
  targets = ['ko'];
  earlier();
  outputOptions = { policy: 'rename' };
  await videoRun('video.mp4', 'ja');
  assert.deepStrictEqual(names(), ['video (1).ja.srt', 'video (1).srt', 'video.ja.srt', 'video.srt', 'video_ko.srt']);
  assert.match(read('video (1).srt'), /text in ko/);
  assert.strictEqual(read('video (1).ja.srt'), transcriptText);
  assert.strictEqual(read('video.srt') + read('video.ja.srt'), 'old koold ja');
  earlier();
  outputOptions = { policy: 'skip' };
  const skipped = await extract(event, { filePath: path.join(dir, 'video.mp4'), language: 'ja', outputOptions });
  assert.strictEqual(skipped.skipped, true, 'an earlier video.srt skips the whole video');
  fs.rmSync(path.join(dir, 'video.srt'));
  await videoRun('video.mp4', 'ja');
  assert.deepStrictEqual(names(), ['video.ja.srt', 'video.ko.srt', 'video.srt', 'video_ko.srt']);
  assert.strictEqual(read('video.ja.srt'), 'old ja', 'skip never replaces video.ja.srt');
  assert.strictEqual(read('video.srt'), transcriptText, 'so the transcript keeps video.srt');
  earlier();
  outputOptions = { policy: 'overwrite' };
  await videoRun('video.mp4', 'ja');
  assert.deepStrictEqual(names(), ['video.ja.srt', 'video.srt', 'video_ko.srt']);
  assert.match(read('video.srt'), /text in ko/);
  assert.strictEqual(read('video.ja.srt'), transcriptText);
  assert.strictEqual(read('video_ko.srt'), 'from 2.5.2', '2.5.2 outputs are left alone');
  // Overwrite and a held video.srt: the earlier video.ja.srt comes back instead of being deleted.
  earlier();
  fs.renameSync = (from, to) => {
    // Only the translation's .wst-*.srt is refused; extraction's .tmp still replaces video.srt.
    if (to === path.join(dir, 'video.srt') && from.endsWith('.srt'))
      throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
    return renameSync(from, to);
  };
  try {
    run = await videoRun('video.mp4', 'ja');
  } finally {
    fs.renameSync = renameSync;
  }
  assert.deepStrictEqual(Array.from(run.result.failedLangs), ['ko']);
  assert.deepStrictEqual(names(), ['video.ja.srt', 'video.srt', 'video_ko.srt']);
  assert.strictEqual(read('video.ja.srt'), 'old ja', 'a failed swap restores video.ja.srt');
  assert.strictEqual(read('video.srt'), transcriptText);

  // Output folder: the transcript and translations go there.
  reset();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-naming-out-'));
  try {
    outputOptions = { policy: 'rename', directory: folder };
    await videoRun('video.mp4', 'ja');
    assert.deepStrictEqual(fs.readdirSync(folder).sort(), ['video.ja.srt', 'video.srt']);
    assert.deepStrictEqual(names(), []);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }

  // SRT input: never overwritten; name.<lang>.srt, dropping a language suffix the app knows.
  outputOptions = { policy: 'rename' };
  const srtCases = [
    ['movie.srt', ['ko', 'en'], ['movie.en.srt', 'movie.ko.srt']],
    ['movie.en.srt', ['ko'], ['movie.ko.srt']],
    ['movie.ko.srt', ['ko'], ['movie.ko.ko.srt']],
    ['show.s01e02.srt', ['ko'], ['show.s01e02.ko.srt']],
    ['movie_ko.srt', ['ja'], ['movie_ko.ja.srt']],
  ];
  for (const [input, langs, expected] of srtCases) {
    reset();
    fs.writeFileSync(path.join(dir, input), transcriptText);
    targets = langs;
    const result = await translate(event, renderer.translationRequest({}, path.join(dir, input), 'mymemory', 'auto'));
    assert.strictEqual(result.success, true, input);
    assert.strictEqual(result.transcriptPath, null, input);
    assert.deepStrictEqual(names(), [...new Set([input, ...expected])].sort(), input);
    assert.strictEqual(read(input), transcriptText, `${input} is not overwritten`);
  }
  reset();
  fs.writeFileSync(path.join(dir, 'movie.srt'), transcriptText);
  fs.writeFileSync(path.join(dir, 'movie.ko.srt'), 'old');
  targets = ['ko'];
  const srtRequest = (policy) => ({
    ...renderer.translationRequest({}, path.join(dir, 'movie.srt'), 'mymemory', 'auto'),
    outputOptions: { policy },
  });
  assert.deepStrictEqual((await translate(event, srtRequest('skip'))).skippedLangs, ['ko']);
  assert.strictEqual(read('movie.ko.srt'), 'old');
  await translate(event, srtRequest('rename'));
  assert.match(read('movie.ko (1).srt'), /text in ko/);
  await translate(event, srtRequest('overwrite'));
  assert.match(read('movie.ko.srt'), /text in ko/);
  reset();

  // The detected language comes from the engine JSON: Faster-Whisper-XXL r245.4 output, whisper.cpp -ojf output.
  const { detectedLanguageFromJson } = require('../src/main/services/transcription');
  assert.strictEqual(detectedLanguageFromJson('{"segments": [], "language": "ja"}'), 'ja');
  assert.strictEqual(detectedLanguageFromJson('{"result": {"language": "ko"}, "transcription": []}'), 'ko');
  assert.strictEqual(detectedLanguageFromJson('{"segments": []}'), null);
  assert.strictEqual(detectedLanguageFromJson('not json'), null);
  console.log(
    '[SubtitleNames] video.srt translation, video.<lang>.srt transcript/targets, SRT input, policies, retry (ok)'
  );
}

// infra/update-worker: one row per install per day, no row without a valid id, bearer-protected stats.
async function runUpdateWorkerTests() {
  const { pathToFileURL } = require('url');
  const worker = (await import(pathToFileURL(path.join(__dirname, '../infra/update-worker/src/index.js')).href))
    .default;
  const rows = [];
  const queries = [];
  const DB = {
    prepare: (sql) => ({
      bind: (...values) => ({
        run: async () => {
          const [installId, day] = values;
          if (!rows.some((row) => row[0] === installId && row[1] === day)) rows.push(values);
        },
        all: async () => {
          queries.push({ sql, values });
          return {
            results: sql.includes('COUNT(DISTINCT install_id) AS installs FROM') ? [{ installs: rows.length }] : [],
          };
        },
      }),
    }),
  };
  const waits = [];
  const ctx = { waitUntil: (promise) => waits.push(promise) };
  const originalFetch = globalThis.fetch;
  let githubCalls = 0;
  let githubOk = true;
  globalThis.fetch = async (url) => {
    githubCalls++;
    assert.strictEqual(url, 'https://api.github.com/repos/Blue-B/WhisperSubTranslate/releases/latest');
    if (!githubOk) return new Response('{}', { status: 503 });
    const base = 'https://github.com/Blue-B/WhisperSubTranslate/releases/download/v2.7.0';
    return Response.json({
      tag_name: 'v2.7.0',
      name: 'WhisperSubTranslate v2.7.0',
      html_url: 'https://github.com/Blue-B/WhisperSubTranslate/releases/tag/v2.7.0',
      author: { login: 'someone' },
      assets: [
        {
          name: 'WhisperSubTranslate-v2.7.0-win-x64.zip',
          size: 9,
          browser_download_url: `${base}/WhisperSubTranslate-v2.7.0-win-x64.zip`,
          uploader: {},
        },
        {
          name: 'WhisperSubTranslate-v2.7.0-win-x64.zip.sha256',
          size: 1,
          browser_download_url: `${base}/WhisperSubTranslate-v2.7.0-win-x64.zip.sha256`,
        },
        { name: 'other.txt', size: 1, browser_download_url: `${base}/other.txt` },
      ],
    });
  };
  const env = { DB, GITHUB_REPO: 'Blue-B/WhisperSubTranslate', STATS_TOKEN: 'secret-token' };
  const id = '3b241101-e2bb-4255-8caf-4136c566a962';
  const get = (pathAndQuery, headers = {}) =>
    worker.fetch(new Request(`https://worker.test${pathAndQuery}`, { headers }), env, ctx);
  try {
    const query = `v=2.6.0&os=win32&arch=x64&lang=ko&id=${id}`;
    const response = await get(`/v1/update?${query}`);
    assert.strictEqual(response.status, 200);
    const body = await response.json();
    assert.deepStrictEqual(Object.keys(body), ['tag_name', 'name', 'html_url', 'assets']);
    assert.deepStrictEqual(
      body.assets.map((asset) => asset.name),
      ['WhisperSubTranslate-v2.7.0-win-x64.zip', 'WhisperSubTranslate-v2.7.0-win-x64.zip.sha256']
    );
    assert.deepStrictEqual(Object.keys(body.assets[0]), ['name', 'browser_download_url', 'size']);
    await get(`/v1/update?${query}`);
    await get('/v1/update?v=2.6.0&os=win32&arch=x64&lang=ko');
    await get('/v1/update?v=2.6.0&os=win32&arch=x64&lang=ko&id=not-a-uuid');
    await get(`/v1/update?v=2.6.0;drop&os=win32&arch=x64&lang=ko&id=${id}`);
    await Promise.all(waits);
    assert.strictEqual(rows.length, 1, 'one row per install per day; none without a valid id');
    assert.deepStrictEqual(rows[0].slice(2, 6), ['2.6.0', 'win32', 'x64', 'ko']);
    assert.ok(
      rows[0].slice(6).every((value) => value === null),
      'without usage fields they are NULL'
    );
    // Usage fields: stored when they match the fixed patterns, NULL otherwise; the row never depends on them.
    const second = '4b241101-e2bb-4255-8caf-4136c566a963';
    await get(
      `/v1/update?v=2.6.0&os=win32&arch=x64&lang=ko&id=${second}&gpu=nvidia&sm=large-v3-turbo&te=local&lm=mt3-1.8b&ok=7&fail=2&cat=ENOENT:1,network:1&t=3:2:1:1`
    );
    await get(
      `/v1/update?v=2.6.0&os=win32&arch=x64&lang=ko&id=5b241101-e2bb-4255-8caf-4136c566a964&gpu=C:/Users/me&sm=my%20movie.mp4&te=gpt-6.2-sol&ok=-1&cat=secret%20name:1&t=1:2`
    );
    await Promise.all(waits);
    assert.deepStrictEqual(rows[1].slice(6), [
      'nvidia',
      'large-v3-turbo',
      'local',
      'mt3-1.8b',
      7,
      2,
      'ENOENT:1,network:1',
      3,
      2,
      1,
      1,
    ]);
    assert.ok(
      rows[2].slice(6).every((value) => value === null),
      'invalid usage fields are dropped, not stored'
    );
    assert.strictEqual(rows.length, 3);
    githubOk = false;
    assert.strictEqual((await get(`/v1/update?${query}`)).status, 502, 'the app falls back to GitHub');
    assert.strictEqual((await get('/v1/stats')).status, 401);
    assert.strictEqual((await get('/v1/stats', { authorization: 'Bearer wrong-token!' })).status, 401);
    const stats = await get('/v1/stats?from=2026-12-01&to=2026-12-31', { authorization: 'Bearer secret-token' });
    assert.strictEqual(stats.status, 200);
    const summary = await stats.json();
    assert.deepStrictEqual(Object.keys(summary), [
      'from',
      'to',
      'activeInstalls',
      'daily',
      'monthly',
      'versions',
      'os',
      'lang',
    ]);
    assert.ok(
      queries.every((entry) => entry.values.join() === '2026-12-01,2026-12-31'),
      'range is bound, not inlined'
    );
    assert.strictEqual((await get('/v1/stats?from=x', { authorization: 'Bearer secret-token' })).status, 400);
    assert.strictEqual((await get('/nope')).status, 404);
    assert.ok(githubCalls >= 2);
    console.log('[UpdateWorker] daily row per install, no id no row, release subset, 502 fallback, bearer stats (ok)');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// infra/update-worker POST /v1/report: shape, size limit, per-install daily limit, stored columns.
async function runReportWorkerTests() {
  const { pathToFileURL } = require('url');
  const worker = (await import(pathToFileURL(path.join(__dirname, '../infra/update-worker/src/index.js')).href))
    .default;
  const stored = [];
  const DB = {
    prepare: (sql) => ({
      bind: (...values) => ({
        all: async () => ({
          results: sql.includes('FROM reports') ? [{ n: stored.filter((row) => row[1] === values[0]).length }] : [],
        }),
        run: async () => {
          assert.ok(sql.startsWith('INSERT INTO reports'));
          stored.push(values);
        },
      }),
    }),
  };
  const env = { DB };
  const id = '3b241101-e2bb-4255-8caf-4136c566a962';
  const post = (body, headers = {}) =>
    worker.fetch(
      new Request('https://worker.test/v1/report', {
        method: 'POST',
        body: typeof body === 'string' ? body : JSON.stringify(body),
        headers,
      }),
      env,
      { waitUntil() {} }
    );
  const ok = { id, version: '2.6.0', os: 'win32', payload: { error: 'x', log: ['<path> failed'] } };
  assert.strictEqual((await post(ok)).status, 201);
  assert.strictEqual(stored.length, 1);
  assert.deepStrictEqual(stored[0].slice(2, 4), ['2.6.0', 'win32']);
  assert.deepStrictEqual(JSON.parse(stored[0][4]), ok.payload, 'the payload is stored as sent');
  assert.strictEqual((await post({ ...ok, id: 'nope' })).status, 400);
  assert.strictEqual((await post({ ...ok, version: '2.6;drop' })).status, 400);
  assert.strictEqual((await post({ ...ok, payload: [1] })).status, 400);
  assert.strictEqual((await post('{not json')).status, 400);
  const big = { ...ok, payload: { log: 'x'.repeat(40 * 1024) } };
  assert.strictEqual((await post(big)).status, 413, 'a payload over 32 KB is rejected');
  assert.strictEqual(stored.length, 1, 'rejected reports are not stored');
  assert.strictEqual(
    (await worker.fetch(new Request('https://worker.test/v1/report'), env, { waitUntil() {} })).status,
    405
  );
  for (let count = 1; count < 10; count++) assert.strictEqual((await post(ok)).status, 201);
  assert.strictEqual((await post(ok)).status, 429, 'at most 10 reports per install per day');
  const other = { ...ok, id: '4b241101-e2bb-4255-8caf-4136c566a963' };
  assert.strictEqual((await post(other)).status, 201, 'the limit is per install id');
  console.log('[ReportWorker] report shape, 32 KB limit, 10 per install per day, stored as sent (ok)');
}

// In-app update: allowlist, release asset parsing, SHA-256, idle gating, extraction and the swap helper call.
async function runAppUpdaterTests() {
  const http = require('http');
  const crypto = require('crypto');
  const { execFileSync } = require('child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-app-updater-'));
  const files = new Map();
  let holdZip = null;
  const server = http.createServer((request, response) => {
    if (request.url === '/redirect-out') {
      response.writeHead(302, { location: 'https://example.com/evil.zip' });
      return response.end();
    }
    const body = files.get(request.url);
    if (!body) {
      response.writeHead(404);
      return response.end();
    }
    const range = /bytes=(\d+)-/.exec(request.headers.range || '');
    const start = range ? Number(range[1]) : 0;
    response.writeHead(range ? 206 : 200, {
      'content-length': body.length - start,
      ...(range ? { 'content-range': `bytes ${start}-${body.length - 1}/${body.length}` } : {}),
    });
    if (holdZip && request.url.endsWith('.zip')) {
      response.write(body.subarray(start, start + 10));
      holdZip(response);
      return;
    }
    response.end(body.subarray(start));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const modulePath = require.resolve('../src/main/services/app-updater');
  const previousOrigin = process.env.WST_UPDATE_TEST_ORIGIN;
  delete require.cache[modulePath];
  process.env.WST_UPDATE_TEST_ORIGIN = origin;
  const updater = require(modulePath);
  try {
    assert.strictEqual(updater.UPDATE_TEST_ORIGIN, origin, 'test origin is honoured outside app.asar only');
    assert.strictEqual(updater.compareVersions('2.10.0', '2.9.9'), 1);
    assert.strictEqual(updater.compareVersions('2.6.0', '2.6.0'), 0);
    assert.strictEqual(updater.compareVersions('2.5.2', '2.6.0'), -1);
    assert.ok(
      updater.isAllowedDownloadUrl('https://release-assets.githubusercontent.com/github-production-release-asset/1/2')
    );
    assert.ok(
      updater.isAllowedDownloadUrl('https://github.com/Blue-B/WhisperSubTranslate/releases/download/v2.7.0/a.zip')
    );
    for (const url of [
      'http://release-assets.githubusercontent.com/x',
      'https://objects.githubusercontent.com.evil.example/x',
      'https://huggingface.co/x',
      'https://api.github.com/repos/x',
      'http://127.0.0.1:1/x',
    ]) {
      assert.ok(!updater.isAllowedDownloadUrl(url), `${url} must not be an update download host`);
    }
    const githubRelease = (version, base = 'https://github.com/Blue-B/WhisperSubTranslate/releases/download') => ({
      tag_name: `v${version}`,
      assets: [
        {
          name: `WhisperSubTranslate-v${version}-win-x64.zip`,
          size: 5,
          browser_download_url: `${base}/v${version}/WhisperSubTranslate-v${version}-win-x64.zip`,
        },
        {
          name: `WhisperSubTranslate-v${version}-win-x64.zip.sha256`,
          size: 1,
          browser_download_url: `${base}/v${version}/WhisperSubTranslate-v${version}-win-x64.zip.sha256`,
        },
      ],
    });
    assert.strictEqual(
      updater.pickWindowsAssets(githubRelease('2.7.0'), '2.7.0'),
      null,
      'test mode only accepts its own origin'
    );
    assert.strictEqual(
      updater.pickWindowsAssets(githubRelease('2.7.0', origin), '2.8.0'),
      null,
      'assets of another version'
    );
    assert.strictEqual(
      updater.pickWindowsAssets(githubRelease('2.7.0', 'https://github.com/evil/repo/releases/download'), '2.7.0'),
      null
    );

    // Install target fallbacks: not Windows, unpacked, portable data inside, not writable.
    const appDir = path.join(dir, 'App folder 앱');
    fs.mkdirSync(appDir);
    const execPath = path.join(appDir, 'WhisperSubTranslate.exe');
    const env = { platform: 'win32', isPackaged: true, execPath, userData: path.join(dir, 'user data') };
    assert.deepStrictEqual(updater.getInstallTarget(env), { appDir });
    assert.strictEqual(updater.getInstallTarget({ ...env, platform: 'linux' }), null);
    assert.strictEqual(updater.getInstallTarget({ ...env, isPackaged: false }), null);
    assert.strictEqual(updater.getInstallTarget({ ...env, userData: path.join(appDir, 'portable-data') }), null);
    // POSIX permissions only; the Windows e2e covers a folder with a deny ACL.
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      const locked = path.join(dir, 'locked');
      fs.mkdirSync(path.join(locked, 'app'), { recursive: true });
      fs.chmodSync(locked, 0o555);
      assert.strictEqual(
        updater.getInstallTarget({ ...env, execPath: path.join(locked, 'app', 'WhisperSubTranslate.exe') }),
        null
      );
      fs.chmodSync(locked, 0o755);
    }

    // A real download: tar archive served as the zip, verified, extracted beside the app folder.
    const content = path.join(dir, 'content');
    fs.mkdirSync(path.join(content, 'resources'), { recursive: true });
    fs.writeFileSync(path.join(content, 'WhisperSubTranslate.exe'), 'new exe');
    fs.writeFileSync(path.join(content, 'resources', 'app.txt'), 'v2.7.0');
    const archive = path.join(dir, 'release.tar');
    execFileSync('tar', ['-cf', archive, '-C', content, '.']);
    const zip = fs.readFileSync(archive);
    const zipName = 'WhisperSubTranslate-v2.7.0-win-x64.zip';
    const serve = (sha) => {
      files.set(`/v2.7.0/${zipName}`, zip);
      files.set(`/v2.7.0/${zipName}.sha256`, Buffer.from(`${sha}  ${zipName}\n`));
    };
    const release = { ...githubRelease('2.7.0', origin) };
    release.assets[0].size = zip.length;
    const assets = updater.pickWindowsAssets(release, '2.7.0');
    assert.ok(assets && assets.zipSize === zip.length);
    const result = {
      latestVersion: '2.7.0',
      releaseUrl: 'https://github.com/Blue-B/WhisperSubTranslate/releases/tag/v2.7.0',
      windowsAssets: assets,
    };
    const statuses = [];
    const offer = (autoDownload = true, target = { appDir }) => {
      updater._updater.status = null;
      updater._updater.disabled = false;
      return updater.offer(result, autoDownload, (status) => statuses.push(status.state), target);
    };
    const waitFor = async (predicate) => {
      for (let index = 0; index < 400 && !predicate(); index++) await new Promise((resolve) => setTimeout(resolve, 10));
      assert.ok(predicate(), `timed out; states: ${statuses.join(',')}`);
    };
    const clearTimer = () => {
      clearTimeout(updater._updater.timer);
      updater._updater.timer = null;
    };

    assert.strictEqual(offer(false).state, 'available', 'setting off keeps the banner-only path');
    assert.strictEqual(updater._updater.timer, null, 'setting off schedules no download');
    assert.strictEqual(offer(true, null).state, 'available', 'no install target keeps the banner-only path');
    assert.strictEqual(updater._updater.timer, null);

    serve('0'.repeat(64));
    offer();
    clearTimer();
    await updater.runDownload();
    assert.strictEqual(updater._updater.status.state, 'failed', 'SHA-256 mismatch is rejected');
    assert.ok(!fs.existsSync(`${appDir}.update-2.7.0.zip`) && !fs.existsSync(`${appDir}.update-2.7.0`));
    assert.strictEqual(await updater.applyUpdate(true, () => assert.fail('must not swap')), false);

    // A job that starts mid-download pauses it; the partial file is kept and resumed when idle.
    serve(crypto.createHash('sha256').update(zip).digest('hex'));
    statuses.length = 0;
    offer();
    clearTimer();
    let releaseJob;
    let heldResponse;
    holdZip = (response) => (heldResponse = response);
    const download = updater.runDownload();
    await waitFor(() => heldResponse);
    const job = updater.runJob(() => new Promise((resolve) => (releaseJob = resolve)));
    assert.ok(updater.isBusy());
    await download;
    heldResponse.destroy();
    holdZip = null;
    assert.strictEqual(updater._updater.status.state, 'paused');
    assert.ok(fs.existsSync(`${appDir}.update-2.7.0.zip`), 'partial zip is kept for resume');
    await updater.runDownload();
    assert.strictEqual(updater._updater.status.state, 'paused', 'no download while a job runs');
    releaseJob();
    await job;
    assert.ok(updater._updater.timer, 'idle again: download is rescheduled');
    clearTimer();
    await updater.runDownload();
    assert.strictEqual(updater._updater.status.state, 'ready', statuses.join(','));
    assert.ok(statuses.includes('downloading') && statuses.includes('extracting'));
    assert.strictEqual(fs.readFileSync(path.join(`${appDir}.update-2.7.0`, 'resources', 'app.txt'), 'utf8'), 'v2.7.0');
    assert.ok(!fs.existsSync(`${appDir}.update-2.7.0.zip`), 'zip is removed after extraction');

    // A restart starts the helper once (through Start-Process, outside Node's kill-on-close job).
    const spawned = [];
    const fakeSpawn = (exitCode) => (file, args, options) => {
      spawned.push({ file, args, options });
      return { on: (event, handler) => event === 'exit' && setImmediate(() => handler(exitCode)) };
    };
    assert.strictEqual(await updater.applyUpdate(true, fakeSpawn(1)), false, 'helper launch failure is reported');
    assert.strictEqual(updater._updater.applying, false, 'a failed launch can be retried');
    assert.strictEqual(await updater.applyUpdate(true, fakeSpawn(0)), true);
    assert.strictEqual(
      await updater.applyUpdate(false, fakeSpawn(0)),
      false,
      'exit path does not start a second helper'
    );
    assert.strictEqual(spawned.length, 2);
    const { args, options } = spawned[1];
    assert.ok(!options.detached && options.windowsHide && options.stdio === 'ignore');
    const command = args[args.indexOf('-Command') + 1];
    assert.match(command, /^Start-Process -FilePath '.*powershell\.exe' -WindowStyle Hidden -ArgumentList '/);
    const scriptPath = command.match(/-File "([^"]+)"/)[1];
    const script = fs.readFileSync(scriptPath, 'utf8');
    assert.ok(script.startsWith('\ufeff'), 'PowerShell 5.1 needs a BOM');
    const quoted = (value) => `'${value.replace(/'/g, "''")}'`;
    assert.ok(script.includes(`$AppDir = ${quoted(appDir)}`), 'non-ASCII path with spaces is a literal');
    assert.ok(script.includes(`$NewDir = ${quoted(`${appDir}.update-2.7.0`)}`));
    assert.ok(script.includes(`$OldDir = ${quoted(`${appDir}.old-${require('../package.json').version}`)}`));
    assert.ok(script.includes(`$AppPid = ${process.pid}`) && script.includes("$Restart = '1'"));
    assert.strictEqual(quoted("it's"), "'it''s'");
    assert.match(script, /\[IO\.Directory\]::Delete/);
    assert.doesNotMatch(
      script,
      /Remove-Item -LiteralPath \$OldDir -Recurse/,
      'never a recursive Remove-Item that may follow junctions'
    );
    fs.rmSync(scriptPath, { force: true });
    updater._updater.applying = false;

    // A failed swap marker stops re-downloading that version.
    fs.writeFileSync(`${appDir}.update-2.7.0.failed`, 'the new version did not start');
    assert.strictEqual(offer().state, 'available');
    assert.strictEqual(updater._updater.timer, null);

    // Turning the setting off cancels and never swaps.
    fs.rmSync(`${appDir}.update-2.7.0.failed`);
    assert.strictEqual(offer().state, 'ready');
    updater.disable();
    assert.strictEqual(updater._updater.status.state, 'available');
    assert.strictEqual(await updater.applyUpdate(false, fakeSpawn(0)), false);

    // Leftovers: old app folders and update files for versions that are not newer are removed.
    fs.mkdirSync(`${appDir}.old-2.5.2`);
    fs.mkdirSync(`${appDir}.update-2.5.2`);
    fs.writeFileSync(`${appDir}.update-2.5.2.zip`, '');
    fs.mkdirSync(`${appDir}.backup`);
    await updater.cleanupLeftovers(appDir);
    assert.ok(!fs.existsSync(`${appDir}.old-2.5.2`) && !fs.existsSync(`${appDir}.update-2.5.2`));
    assert.ok(!fs.existsSync(`${appDir}.update-2.5.2.zip`));
    assert.ok(fs.existsSync(`${appDir}.update-2.7.0`) && fs.existsSync(`${appDir}.backup`) && fs.existsSync(appDir));

    // A redirect off the allowed hosts is refused before it is followed.
    fs.rmSync(`${appDir}.update-2.7.0`, { recursive: true, force: true });
    offer();
    clearTimer();
    updater._updater.release.sha256Url = `${origin}/redirect-out`;
    await updater.runDownload();
    assert.strictEqual(updater._updater.status.state, 'failed', 'redirect to example.com is refused');
    console.log(
      '[AppUpdater] version compare, URL allowlist, SHA mismatch, job pause/resume, extract, swap helper, leftovers (ok)'
    );
  } finally {
    clearTimeout(updater._updater.timer);
    if (previousOrigin === undefined) delete process.env.WST_UPDATE_TEST_ORIGIN;
    else process.env.WST_UPDATE_TEST_ORIGIN = previousOrigin;
    delete require.cache[modulePath];
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function run() {
  await runAppUpdaterTests();
  await runUpdateWorkerTests();
  await runReportWorkerTests();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-release-safety-'));
  const subtitle = '1\n00:00:01,000 --> 00:00:02,000\nHello there\n';
  const input = path.join(dir, 'movie.srt');
  const output = path.join(dir, 'movie_ko.srt');
  const handlers = new Map();
  const ipc = { handle: (name, handler) => handlers.set(name, handler) };
  const messages = [];
  const event = { sender: { isDestroyed: () => false, send: (...args) => messages.push(args) } };
  const translator = new Translator();
  translator.logError = () => {}; // Synthetic failures must not write real user logs.
  try {
    fs.writeFileSync(input, subtitle);
    fs.writeFileSync(output, 'previous');
    assert.strictEqual(writeFileAtomic(output, 'ignored', 'skip'), null);
    assert.strictEqual(fs.readFileSync(output, 'utf8'), 'previous');
    const renamed = writeFileAtomic(output, 'new', 'rename');
    assert.strictEqual(renamed, path.join(dir, 'movie_ko (1).srt'));
    assert.strictEqual(fs.readFileSync(output, 'utf8'), 'previous');
    const originalWrite = fs.writeFileSync;
    fs.writeFileSync = (file, ...args) => {
      if (path.basename(file).startsWith('.wst-')) {
        originalWrite(file, 'partial data');
        throw new Error('ENOSPC after partial write');
      }
      return originalWrite(file, ...args);
    };
    try {
      assert.throws(() => writeFileAtomic(output, 'replacement'), /ENOSPC/);
    } finally {
      fs.writeFileSync = originalWrite;
    }
    assert.strictEqual(fs.readFileSync(output, 'utf8'), 'previous');
    writeFileAtomic(output, 'replacement');
    assert.strictEqual(fs.readFileSync(output, 'utf8'), 'replacement');

    let extractionCalls = 0;
    let extractionFailure = false;
    let stopped = false;
    registerTranscriptionHandlers(ipc, {
      configureExtraction() {},
      resetStop() {
        stopped = false;
      },
      isStopped: () => stopped,
      async extractSingleFile(_file, _model, _language, _device, staging) {
        extractionCalls++;
        assert.ok(!fs.existsSync(staging), 'every invocation needs fresh output');
        if (extractionFailure) throw new Error('Whisper processing failed: Error code: 1');
        fs.writeFileSync(staging, subtitle.replace('Hello there', `Take ${extractionCalls}`));
        return staging;
      },
    });
    const extract = handlers.get(C.EXTRACT_SUBTITLES);
    const first = await extract(event, { filePath: path.join(dir, 'movie.mp4') });
    const second = await extract(event, { filePath: path.join(dir, 'movie.mkv') });
    assert.strictEqual(first.success, true);
    assert.strictEqual(second.success, true);
    assert.notStrictEqual(first.srtFile, second.srtFile, 'separate queue invocations must not collide');
    assert.strictEqual(fs.readFileSync(input, 'utf8'), subtitle, 'existing SRT preserved by default');
    extractionFailure = true;
    const failed = await extract(event, {
      filePath: path.join(dir, 'movie.mp4'),
      outputOptions: { policy: 'overwrite' },
    });
    assert.strictEqual(failed.success, false);
    assert.strictEqual(fs.readFileSync(input, 'utf8'), subtitle);
    const callsBeforeSkip = extractionCalls;
    const skipped = await extract(event, { filePath: path.join(dir, 'movie.mp4'), outputOptions: { policy: 'skip' } });
    assert.strictEqual(skipped.skipped, true);
    assert.strictEqual(extractionCalls, callsBeforeSkip);

    await runNumericSubtitleTests(translator, dir);
    const namingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-naming-'));
    try {
      await runSubtitleNamingTests(namingDir);
    } finally {
      fs.rmSync(namingDir, { recursive: true, force: true });
    }
    translator.supportsContextAware = () => false;
    for (const invalid of ['', '  ', null, undefined]) {
      translator.translateBatch = async () => [invalid];
      await assert.rejects(translator.translateSRTFile(input, output), /EMPTY_TRANSLATION/);
      assert.strictEqual(fs.readFileSync(output, 'utf8'), 'replacement');
    }
    translator.translateBatch = async () => {
      translator.abort();
      return ['안녕하세요'];
    };
    await assert.rejects(translator.translateSRTFile(input, output), /ABORTED/);
    assert.strictEqual(fs.readFileSync(output, 'utf8'), 'replacement', 'late reply after stop cannot save');

    const originalPost = axios.post;
    try {
      translator.resetAbort();
      let signal;
      axios.post = async (_url, _body, options) => {
        signal = options.signal;
        translator.abort();
        return { data: { choices: [{ message: { content: 'late result' } }] } };
      };
      await assert.rejects(
        translator.callLLM(
          { format: 'openai', label: 'test', baseUrl: 'https://example.invalid', apiKey: 'synthetic', model: 'test' },
          { user: 'test' }
        ),
        /ABORTED/
      );
      assert.strictEqual(signal.aborted, true, 'HTTP request uses the cancellation signal');
    } finally {
      axios.post = originalPost;
    }

    translator.translateBatch = async (_texts, _method, language) => {
      if (language === 'ja') throw new Error('synthetic language failure');
      return ['안녕하세요'];
    };
    registerTranslationHandlers(ipc, translator);
    const translate = handlers.get(C.TRANSLATE_SUBTITLE);
    const partial = await translate(event, {
      filePath: input,
      method: 'mymemory',
      targetLangs: ['ko', 'ja'],
      sessionId: 11,
    });
    assert.strictEqual(partial.partial, true);
    assert.deepStrictEqual(partial.failedLangs, ['ja']);
    assert.ok(partial.outputs.ko);
    const completedEvent = messages.at(-1)[1];
    assert.deepStrictEqual(completedEvent.failedLangs, partial.failedLangs);
    assert.strictEqual(completedEvent.sessionId, 11);
    const koStat = fs.statSync(partial.outputs.ko);
    translator.translateBatch = async () => ['こんにちは'];
    const retried = await translate(event, { filePath: input, method: 'mymemory', targetLangs: partial.failedLangs });
    assert.strictEqual(retried.success, true);
    assert.strictEqual(fs.statSync(partial.outputs.ko).mtimeMs, koStat.mtimeMs);

    // Hy-MT3 adds Hungarian: every visible target is supported by the local engine.
    const localTranslator = require('../src/main/services/local-translator');
    const uiTargets = [
      ...fs
        .readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8')
        .matchAll(/<label class="lang-check"><input type="checkbox" value="([^"]+)"/g),
    ].map((m) => m[1]);
    assert.deepStrictEqual(
      uiTargets.filter((lang) => !localTranslator.isSupportedTargetLang(lang)),
      []
    );
    const settingsSource = fs.readFileSync(path.join(__dirname, '../src/renderer/features/settings.js'), 'utf8');
    assert.ok(!settingsSource.includes('localized.local'), 'no unsupported-Hungarian notice');
    for (const lang of ['ko', 'en', 'ja', 'zh', 'pl']) {
      const locale = JSON.parse(fs.readFileSync(path.join(__dirname, `../locales/${lang}.json`), 'utf8'));
      assert.ok(!Object.hasOwn(locale.engineSupportNote, 'local'), `${lang}: obsolete notice removed`);
    }
    let batchCalls = [];
    translator.translateBatch = async (texts, method, language) => {
      batchCalls.push(`${method}:${language}`);
      return texts.map(() => 'translated');
    };
    const hungarianOnly = await translate(event, { filePath: input, method: 'local', targetLangs: ['hu'] });
    assert.strictEqual(hungarianOnly.success, true);
    assert.deepStrictEqual(hungarianOnly.unsupportedLangs, []);
    assert.deepStrictEqual(batchCalls, ['local:hu']);
    assert.ok(fs.existsSync(hungarianOnly.outputs.hu));
    batchCalls = [];
    const mixed = await translate(event, {
      filePath: input,
      method: 'local',
      targetLangs: ['ko', 'hu'],
      outputOptions: { policy: 'rename' },
    });
    assert.strictEqual(mixed.success, true);
    assert.deepStrictEqual(mixed.failedLangs, []);
    assert.deepStrictEqual(mixed.unsupportedLangs, []);
    assert.ok(mixed.outputs.ko && mixed.outputs.hu);
    assert.deepStrictEqual(batchCalls, ['local:ko', 'local:hu']);
    batchCalls = [];
    const unsupported = await translate(event, { filePath: input, method: 'local', targetLangs: ['xx'] });
    assert.strictEqual(unsupported.success, false);
    assert.match(unsupported.error, /^LOCAL_UNSUPPORTED_LANGUAGE: xx$/);
    assert.deepStrictEqual(batchCalls, [], 'unknown targets still fail before prompting');
    for (const method of ['deepl', 'mymemory', 'chatgpt']) {
      batchCalls = [];
      const online = await translate(event, {
        filePath: input,
        method,
        targetLangs: ['hu'],
        outputOptions: { policy: 'rename' },
      });
      assert.strictEqual(online.success, true, method);
      assert.deepStrictEqual(online.unsupportedLangs, [], method);
      assert.deepStrictEqual(batchCalls, [`${method}:hu`]);
    }
    translator.translateBatch = async () => ['こんにちは'];

    // Vocal sounds only (ja): a clear failure, no empty SRT saved as success, not retried per language.
    const vocalSounds = path.join(path.dirname(input), 'vocal-sounds.srt');
    fs.writeFileSync(vocalSounds, '1\n00:00:01,000 --> 00:00:02,000\nああああ\n');
    const noDialogue = await translate(event, { filePath: vocalSounds, method: 'mymemory', targetLangs: ['ko', 'en'] });
    assert.strictEqual(noDialogue.success, false);
    assert.match(noDialogue.error, /^NO_DIALOGUE/);
    assert.deepStrictEqual(noDialogue.outputPaths, []);
    assert.ok(
      !fs.readdirSync(path.dirname(vocalSounds)).some((name) => /^vocal-sounds\.(ko|en)/.test(name)),
      'no file written'
    );

    // Stop and immediately queue a new invocation: old response must settle before resetAbort.
    let release, started;
    const hasStarted = new Promise((resolve) => {
      started = resolve;
    });
    translator.translateBatch = () => {
      started();
      return new Promise((resolve) => {
        release = resolve;
      });
    };
    const oldJob = translate(event, { filePath: input, targetLang: 'ko', outputOptions: { policy: 'overwrite' } });
    await hasStarted;
    translator.abort();
    const newJob = translate(event, { filePath: input, targetLang: 'ja' });
    translator.translateBatch = async () => ['こんにちは'];
    release(['late reply']);
    assert.strictEqual((await oldJob).userStopped, true);
    assert.strictEqual((await newJob).success, true);
    assert.ok(!fs.readFileSync(path.join(dir, 'movie.ko.srt'), 'utf8').includes('late reply'));

    const renderer = vm.createContext({
      console,
      Date: { now: () => 123 },
      window: {},
      fileQueue: [],
      isProcessing: false,
      shouldStop: false,
      localStorage: { getItem: (key) => (key === 'autoRetryFailed' ? 'true' : null) },
      AUTO_RETRY_MAX: 2,
      updateQueueDisplay() {},
    });
    for (const file of ['queue', 'processing', 'history']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, `../src/renderer/features/${file}.js`), 'utf8'), renderer);
    }
    vm.runInContext('updateQueueDisplay = () => {};', renderer);
    await renderer.ensureHistoryLoaded();
    const item = { path: '/movie.mp4', translationInput: input, translationOptions: { method: 'local' } };
    renderer.fileQueue.push(item);
    renderer.applyTranslationResult(item, partial);
    assert.strictEqual(item.status, 'error');
    assert.strictEqual(renderer.loadHistory()[0].status, 'partial');
    assert.strictEqual(renderer.retryFailedAutomatically(), true);
    assert.strictEqual(item.retryTranslation, true);
    renderer.applyTranslationResult(item, retried);
    assert.strictEqual(item.status, 'completed');
    assert.strictEqual(item.partial, false);
    assert.strictEqual(renderer.loadHistory().length, 1);
    assert.strictEqual(renderer.loadHistory()[0].status, 'success');
    assert.deepStrictEqual(Object.keys(item.outputs).sort(), ['ja', 'ko']);
    renderer.saveFileToHistory({ path: '/second.mp4', status: 'completed' });
    assert.strictEqual(renderer.loadHistory().length, 2, 'same-millisecond completions must not overwrite history');
    // No dialogue in the source: failed with its reason and never re-run (no auto-retry, no Retry button).
    const silent = { path: '/silent.mp4', translationInput: input, translationOptions: { method: 'local' } };
    renderer.fileQueue.push(silent);
    renderer.applyTranslationResult(silent, { success: false, error: 'NO_DIALOGUE: x', failedLangs: [] });
    assert.strictEqual(silent.status, 'error');
    assert.strictEqual(renderer.hasNoDialogue(silent), true);
    assert.strictEqual(renderer.retryFailedAutomatically(), false);
    assert.strictEqual(silent.status, 'error');
    assert.strictEqual(silent.autoRetryCount, undefined);

    logger.setElectronApp({ getPath: () => dir });
    logger.logError('translation', 'SRT file translation failed', new Error('ENOSPC private/path secret subtitle'));
    assert.deepStrictEqual(logger.getDiagnosticSummary(), { lastFailure: 'disk-space' });
    assert.strictEqual(
      fs.readdirSync(dir).some((name) => name.startsWith('.wst-')),
      false
    );
    console.log(
      '[ReleaseSafety] atomic output/config, collision, empty result, stop/restart, partial retry/history and private diagnostics (ok)'
    );
  } finally {
    logger.setElectronApp(
      process.env.WHISPER_PORTABLE_DATA ? { getPath: () => process.env.WHISPER_PORTABLE_DATA } : null
    );
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
if (require.main === module)
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
module.exports = run;
