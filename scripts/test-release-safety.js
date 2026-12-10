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
    assert.deepStrictEqual(rows[0].slice(2, 4), ['2.6.0', 'ko'], 'os and arch of older test builds are not stored');
    assert.ok(
      rows[0].slice(4).every((value) => value === null),
      'without usage fields they are NULL'
    );
    // Usage fields: stored when they match the fixed patterns, NULL otherwise; the row never depends on them.
    const second = '4b241101-e2bb-4255-8caf-4136c566a963';
    await get(
      `/v1/update?v=2.6.0&lang=ko&id=${second}&gpu=nvidia&vram=6&sm=large-v3-turbo&te=local&lm=mt3-1.8b&ok=7&cat=ENOENT:1,network:1`
    );
    await get(
      `/v1/update?v=2.6.0&lang=ko&id=5b241101-e2bb-4255-8caf-4136c566a964&gpu=C:/Users/me&vram=7&sm=my%20movie.mp4&te=gpt-6.2-sol&ok=-1&cat=secret%20name:1`
    );
    await get(`/v1/update?v=2.6.0&lang=ko&id=6b241101-e2bb-4255-8caf-4136c566a965&gpu=amd&vram=8`);
    await Promise.all(waits);
    assert.deepStrictEqual(rows[1].slice(4), [
      'nvidia',
      6,
      'large-v3-turbo',
      'local',
      'mt3-1.8b',
      7,
      'ENOENT:1,network:1',
    ]);
    assert.ok(
      rows[2].slice(4).every((value) => value === null),
      'invalid usage fields are dropped, not stored'
    );
    assert.deepStrictEqual(rows[3].slice(4, 6), ['amd', null], 'graphics memory is kept for NVIDIA only');
    assert.strictEqual(rows.length, 4);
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
      'versions',
      'lang',
      'gpu',
      'translation',
      'speechModel',
      'localModel',
      'jobs',
    ]);
    assert.deepStrictEqual(summary.jobs, { ok: 0, failed: 0, failures: {} });
    assert.ok(
      queries.every(
        (entry) => entry.values.length && entry.values.every((value) => ['2026-12-01', '2026-12-31'].includes(value))
      ),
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

// infra/update-worker POST /v1/report and the per-IP ping limit, against an in-memory SQLite database with the real
// migrations. batch() runs its statements in one transaction without yielding, as D1 does, so concurrent requests
// interleave everywhere except inside it.
function sqliteD1() {
  const { DatabaseSync } = require('node:sqlite');
  const sqlite = new DatabaseSync(':memory:');
  const migrations = path.join(__dirname, '../infra/update-worker/migrations');
  for (const file of fs.readdirSync(migrations).sort())
    sqlite.exec(fs.readFileSync(path.join(migrations, file), 'utf8'));
  const execute = (sql, values) => {
    const statement = sqlite.prepare(sql);
    if (/^\s*SELECT|\bRETURNING\b/i.test(sql)) return { results: statement.all(...values), meta: { changes: 0 } };
    return { results: [], meta: { changes: Number(statement.run(...values).changes) } };
  };
  const prepared = (sql, values = []) => ({
    sql,
    values,
    bind: (...bound) => prepared(sql, bound),
    all: async () => execute(sql, values),
    run: async () => execute(sql, values),
  });
  return {
    sqlite,
    rows: (sql, ...values) => sqlite.prepare(sql).all(...values),
    prepare: (sql) => prepared(sql),
    batch: async (statements) => {
      await Promise.resolve();
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((statement) => execute(statement.sql, statement.values));
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

// Node 22.12 (the oldest supported) keeps node:sqlite behind --experimental-sqlite: run these tests in a child with it.
function hasNodeSqlite() {
  try {
    require('node:sqlite');
    return true;
  } catch (_error) {
    return false;
  }
}

async function runReportWorkerTests() {
  if (!hasNodeSqlite()) {
    if (process.env.WST_SQLITE_CHILD) throw new Error('node:sqlite is unavailable even with --experimental-sqlite');
    const script = `require(${JSON.stringify(__filename)}).runReportWorkerTests().catch((e) => { console.error(e); process.exit(1); })`;
    require('child_process').execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '-e', script], {
      stdio: 'inherit',
      env: { ...process.env, WST_SQLITE_CHILD: '1' },
    });
    return;
  }
  const { pathToFileURL } = require('url');
  const worker = (await import(pathToFileURL(path.join(__dirname, '../infra/update-worker/src/index.js')).href))
    .default;
  const db = sqliteD1();
  const env = { DB: db, REPORT_SALT: 'test-salt', GITHUB_REPO: 'Blue-B/WhisperSubTranslate' };
  const ctx = { waitUntil() {} };
  const realNow = Date.now;
  let clock = Date.parse('2026-12-05T10:00:00.000Z');
  Date.now = () => clock;
  const later = (hours) => (clock += hours * 3600000);
  let counter = 0;
  const newId = () => {
    counter++;
    return `${counter.toString(16).padStart(8, '0')}-e2bb-4255-8caf-4136c566a962`;
  };
  let sample = 0;
  const makeReport = (overrides = {}) => ({
    id: newId(),
    version: '2.6.0',
    os: 'win32',
    payload: { appVersion: '2.6.0', error: `x${sample++}`, errorCode: 'ENOENT', log: ['<path> failed'] },
    ...overrides,
  });
  const post = (body, { ip = '203.0.113.7', headers = {} } = {}) =>
    worker.fetch(
      new Request('https://worker.test/v1/report', {
        method: 'POST',
        body: typeof body === 'string' ? body : JSON.stringify(body),
        headers: { 'cf-connecting-ip': ip, 'content-type': 'application/json', ...headers },
      }),
      env,
      ctx
    );
  const stored = () => db.rows('SELECT * FROM reports ORDER BY id');
  const reset = () => db.sqlite.exec('DELETE FROM reports; DELETE FROM report_counters; DELETE FROM ping_ip_days;');
  const statuses = async (requests) => (await Promise.all(requests)).map((response) => response.status);
  const countOf = (list, status) => list.filter((value) => value === status).length;

  try {
    // The report the app really builds is accepted by the server's schema (client and worker agree).
    const built = require('../src/main/services/error-report').buildErrorReport({
      version: '2.6.0',
      engine: { speech: 'large-v3-turbo', translation: 'local', device: 'auto' },
      hardware: { gpuName: 'NVIDIA GeForce RTX 2060', vramGB: 6, ramGB: 62 },
      error: 'Audio conversion failed (code: 1) C:\\Users\\me\\a.mp4',
      friendly: 'The audio could not be converted.',
      lines: Array.from({ length: 300 }, (_, i) => `line ${i} ${'x'.repeat(900)}`),
      fileNames: ['a.mp4'],
    });
    assert.strictEqual(
      (await post({ id: newId(), version: '2.6.0', os: 'win32', payload: built.payload }, { ip: '198.51.100.77' }))
        .status,
      201,
      'a real report passes the schema'
    );
    reset();

    // Accepted: stored normalized, the IP only as a hash. A prerelease version is accepted too.
    const ok = makeReport();
    assert.strictEqual((await post(ok)).status, 201);
    assert.strictEqual(stored().length, 1);
    assert.deepStrictEqual(JSON.parse(stored()[0].payload), ok.payload, 'the payload is stored as sent');
    assert.ok(!JSON.stringify(stored()).includes('203.0.113.7'), 'the raw IP is never stored');
    assert.ok(!JSON.stringify(db.rows('SELECT * FROM report_counters')).includes('203.0.113.7'));
    assert.strictEqual(stored()[0].ip_hash, null, 'the IP hash lives only in the two-day counters');
    assert.ok(
      db
        .rows('SELECT key FROM report_counters WHERE scope = ?', 'ip_day')
        .every((row) => /^[0-9a-f]{64}$/.test(row.key))
    );
    assert.strictEqual((await post(makeReport({ version: '2.7.0-beta.1' }))).status, 201, 'prerelease version');
    // Without the secret the endpoint is off instead of trusting the client id alone.
    const noSalt = await worker.fetch(
      new Request('https://worker.test/v1/report', { method: 'POST', body: JSON.stringify(makeReport()) }),
      { DB: db },
      ctx
    );
    assert.strictEqual(noSalt.status, 503);
    reset();
    assert.strictEqual((await post(makeReport())).status, 201);

    // Shape: invalid fields, unknown fields at every level, wrong types, bounds.
    const bad = async (mutate, status = 400) => {
      const report = makeReport();
      mutate(report);
      assert.strictEqual((await post(report)).status, status, JSON.stringify(report).slice(0, 120));
    };
    await bad((r) => (r.id = 'nope'));
    await bad((r) => (r.version = '2.6;drop'));
    await bad((r) => (r.version = '2.6.0-' + 'x'.repeat(40)));
    await bad((r) => (r.payload = [1]));
    await bad((r) => (r.extra = 'x'));
    await bad((r) => (r.payload.extra = 'x'));
    await bad((r) => (r.payload.engine = { speechModel: 'tiny', secret: 'x' }));
    await bad((r) => (r.payload.error = 5));
    await bad((r) => (r.payload.error = 'x'.repeat(601)));
    await bad((r) => (r.payload.log = Array.from({ length: 201 }, () => 'line')));
    await bad((r) => (r.payload.log = ['y'.repeat(501)]));
    assert.strictEqual((await post('{not json')).status, 400);
    // JSON only: a text/plain POST (what any web page may send without a preflight) or none at all is refused.
    assert.strictEqual((await post(makeReport(), { headers: { 'content-type': 'text/plain' } })).status, 415);
    assert.strictEqual((await post(makeReport(), { headers: { 'content-type': '' } })).status, 415);
    assert.strictEqual(
      (await post(makeReport(), { headers: { 'content-type': 'application/json; charset=utf-8' } })).status,
      201
    );
    db.sqlite.exec('DELETE FROM reports WHERE id = (SELECT MAX(id) FROM reports)');
    assert.strictEqual(stored().length, 1, 'rejected reports are not stored');

    // Size: by declared Content-Length (early) and by the real body length.
    assert.strictEqual((await post(makeReport(), { headers: { 'content-length': '99999' } })).status, 413);
    const big = makeReport();
    big.payload.log = Array.from({ length: 100 }, () => 'z'.repeat(400));
    assert.strictEqual((await post(JSON.stringify(big) + ' '.repeat(40 * 1024))).status, 413, 'real length over 32 KB');
    assert.strictEqual((await worker.fetch(new Request('https://worker.test/v1/report'), env, ctx)).status, 405);

    // Dedupe: the same report within 24 h is answered 200 'duplicate' and not stored again (any install id).
    reset();
    const first = makeReport();
    assert.strictEqual((await post(first, { ip: '198.51.100.1' })).status, 201);
    const again = await post({ ...first, id: newId() }, { ip: '198.51.100.2' });
    assert.strictEqual(again.status, 200);
    assert.strictEqual((await again.json()).duplicate, true);
    assert.strictEqual(stored().length, 1);
    later(25);
    assert.strictEqual(
      (await post({ ...first, id: newId() }, { ip: '198.51.100.3' })).status,
      201,
      'after 24 h it counts again'
    );

    // Per install id: 10 a day, whatever the IP.
    reset();
    const installId = newId();
    for (let i = 0; i < 10; i++)
      assert.strictEqual((await post(makeReport({ id: installId }), { ip: `192.0.2.${i}` })).status, 201);
    assert.strictEqual((await post(makeReport({ id: installId }), { ip: '192.0.2.200' })).status, 429);
    assert.strictEqual((await post(makeReport(), { ip: '192.0.2.201' })).status, 201, 'the limit is per install id');

    // Per IP: 5 an hour and 20 a day, whatever the install id (a client cannot get around it with new random ids).
    reset();
    clock = Date.parse('2026-12-06T00:10:00.000Z');
    const spam = '203.0.113.99';
    for (let i = 0; i < 5; i++) assert.strictEqual((await post(makeReport(), { ip: spam })).status, 201);
    assert.strictEqual((await post(makeReport(), { ip: spam })).status, 429, 'sixth within the hour');
    assert.strictEqual((await post(makeReport(), { ip: '203.0.113.100' })).status, 201, 'another IP is not affected');
    for (let round = 0; round < 3; round++) {
      later(2);
      for (let i = 0; i < 5; i++) assert.strictEqual((await post(makeReport(), { ip: spam })).status, 201);
    }
    later(2);
    assert.strictEqual(stored().length, 21, 'twenty from the spamming IP and one from another');
    assert.strictEqual((await post(makeReport(), { ip: spam })).status, 429, 'twenty a day per IP');
    const ipDay = db.rows("SELECT n FROM report_counters WHERE scope = 'ip_day'").map((row) => row.n);
    assert.ok(
      ipDay.every((n) => n <= 21),
      'a counter is no longer raised once over its limit'
    );

    // IPv6: the per-IP limits key on the /64, so new addresses inside it do not help; another /64 is separate.
    reset();
    for (let i = 1; i <= 5; i++)
      assert.strictEqual((await post(makeReport(), { ip: `2001:db8:1:2::${i.toString(16)}` })).status, 201);
    assert.strictEqual((await post(makeReport(), { ip: '2001:db8:1:2:ffff:1:2:3' })).status, 429, 'same /64');
    assert.strictEqual((await post(makeReport(), { ip: '2001:0db8:0001:0002::abcd' })).status, 429, 'written longer');
    assert.strictEqual((await post(makeReport(), { ip: '2001:db8:1:3::1' })).status, 201, 'another /64');

    // Global caps per UTC day: 300 reports or 8 MB of payload, then 429 for everyone until the next day.
    reset();
    const day = new Date(clock).toISOString().slice(0, 10);
    db.sqlite.prepare("INSERT INTO report_counters VALUES ('all_day', '', ?, 300, 1000)").run(day);
    assert.strictEqual((await post(makeReport(), { ip: '198.51.100.50' })).status, 429, '300 a day in total');
    later(24);
    assert.strictEqual((await post(makeReport(), { ip: '198.51.100.51' })).status, 201, 'the next day it works again');
    const nextDay = new Date(clock).toISOString().slice(0, 10);
    db.sqlite
      .prepare("UPDATE report_counters SET bytes = ? WHERE scope = 'all_day' AND period = ?")
      .run(8 * 1024 * 1024 - 50, nextDay);
    assert.strictEqual((await post(makeReport(), { ip: '198.51.100.52' })).status, 429, 'over the daily byte budget');
    assert.strictEqual(stored().length, 1);

    // Concurrency: parallel requests cannot get past any cap, because counting and storing are one transaction.
    reset();
    later(24);
    let results = await statuses(Array.from({ length: 30 }, () => post(makeReport(), { ip: '203.0.113.150' })));
    assert.strictEqual(countOf(results, 201), 5, `IP hour cap under concurrency: ${results}`);
    assert.strictEqual(countOf(results, 429), 25);
    const racingId = newId();
    results = await statuses(
      Array.from({ length: 30 }, (_, i) => post(makeReport({ id: racingId }), { ip: `192.0.2.${100 + i}` }))
    );
    assert.strictEqual(countOf(results, 201), 10, `install cap under concurrency: ${results}`);
    const today = new Date(clock).toISOString().slice(0, 10);
    db.sqlite.prepare("UPDATE report_counters SET n = 295 WHERE scope = 'all_day' AND period = ?").run(today);
    const before = stored().length;
    results = await statuses(Array.from({ length: 40 }, (_, i) => post(makeReport(), { ip: `198.18.0.${i}` })));
    assert.strictEqual(countOf(results, 201), 5, `global cap under concurrency: ${results}`);
    assert.strictEqual(stored().length, before + 5);
    assert.strictEqual(
      db.rows("SELECT n FROM report_counters WHERE scope = 'all_day' AND period = ?", today)[0].n,
      301
    );

    // Retention: reports older than 30 days and counters older than two days are deleted by the cron and while writing.
    reset();
    const old = new Date(clock - 31 * 86400000).toISOString();
    const insertOld = (id) =>
      db.sqlite
        .prepare(
          "INSERT INTO reports (created_at, install_id, app_version, os, payload) VALUES (?, ?, '2.6.0', 'win32', '{}')"
        )
        .run(old, id);
    insertOld('old');
    db.sqlite.prepare("INSERT INTO report_counters VALUES ('ip_day', 'x', '2026-01-01', 1, 0)").run();
    const waits = [];
    await worker.fetch(
      new Request('https://worker.test/v1/report', {
        method: 'POST',
        body: JSON.stringify(makeReport()),
        headers: { 'content-type': 'application/json' },
      }),
      env,
      { waitUntil: (promise) => waits.push(promise) }
    );
    await Promise.all(waits);
    assert.ok(!stored().some((r) => r.install_id === 'old'), 'purged while writing');
    assert.ok(!db.rows("SELECT * FROM report_counters WHERE period = '2026-01-01'").length, 'old counters purged');
    // IP-hash counters live exactly two days from the start of their hour or day.
    {
      const at = (iso) => (clock = Date.parse(iso));
      const saved = clock;
      db.sqlite.exec('DELETE FROM report_counters; DELETE FROM ping_ip_days;');
      const addCounter = (period) =>
        db.sqlite.prepare("INSERT INTO report_counters VALUES ('ip_hour', 'h', ?, 1, 0)").run(period);
      addCounter('2026-12-03');
      addCounter('2026-12-03T10');
      addCounter('2026-12-03T11');
      db.sqlite.prepare("INSERT INTO ping_ip_days VALUES ('h', '2026-12-03', 1)").run();
      const periods = () => db.rows('SELECT period FROM report_counters ORDER BY period').map((r) => r.period);
      at('2026-12-05T10:59:00.000Z');
      await worker.scheduled({}, env, { waitUntil: (promise) => waits.push(promise) });
      await Promise.all(waits);
      assert.deepStrictEqual(periods(), ['2026-12-03T11'], 'day and hour periods two days old are gone');
      assert.strictEqual(db.rows('SELECT * FROM ping_ip_days').length, 0, 'ping counter two days old is gone');
      at('2026-12-05T11:00:00.000Z');
      await worker.scheduled({}, env, { waitUntil: (promise) => waits.push(promise) });
      await Promise.all(waits);
      assert.deepStrictEqual(periods(), [], 'the next hour goes an hour later');
      clock = saved;
    }
    insertOld('old2');
    await worker.scheduled({}, env, { waitUntil: (promise) => waits.push(promise) });
    await Promise.all(waits);
    assert.ok(!stored().some((r) => r.install_id === 'old2'), 'purged by the daily cron');
    assert.ok(stored().length >= 1, 'recent reports stay');
    assert.ok(
      fs.readFileSync(path.join(__dirname, '../infra/update-worker/wrangler.toml'), 'utf8').includes('crons =')
    );
    // A failing cleanup is logged instead of surfacing as an unhandled rejection.
    const originalError = console.error;
    const logged = [];
    console.error = (...args) => logged.push(args.join(' '));
    try {
      const failing = [];
      const brokenDb = { prepare: () => ({ bind: () => ({ run: async () => Promise.reject(new Error('d1 down')) }) }) };
      await worker.scheduled({}, { DB: brokenDb }, { waitUntil: (promise) => failing.push(promise) });
      await Promise.all(failing);
    } finally {
      console.error = originalError;
    }
    assert.ok(
      logged.some((line) => line.includes('d1 down')),
      'cron failure is logged'
    );

    // The usage ping keeps working for old clients (the payload of f0a04a7: v, os, arch, lang, id) and for new ones.
    const ping = (id, ip, extra = '') =>
      worker.fetch(
        new Request(`https://worker.test/v1/update?v=2.6.0&os=win32&arch=x64&lang=ko&id=${id}${extra}`, {
          headers: { 'cf-connecting-ip': ip },
        }),
        env,
        ctx
      );
    const installs = () => db.rows('SELECT * FROM daily_installs');
    const pingWaits = [];
    const pingCtx = { waitUntil: (promise) => pingWaits.push(promise) };
    const pingAndSettle = async (id, ip) => {
      const response = await worker.fetch(
        new Request(`https://worker.test/v1/update?v=2.6.0&os=win32&arch=x64&lang=ko&id=${id}`, {
          headers: { 'cf-connecting-ip': ip },
        }),
        env,
        pingCtx
      );
      await Promise.all(pingWaits.splice(0));
      return response;
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () =>
      Response.json({
        tag_name: 'v2.7.0',
        name: 'x',
        html_url: 'https://github.com/Blue-B/WhisperSubTranslate/releases/tag/v2.7.0',
        assets: [],
      });
    try {
      const oldClient = await pingAndSettle(newId(), '203.0.113.10');
      assert.strictEqual(oldClient.status, 200);
      assert.strictEqual((await oldClient.json()).tag_name, 'v2.7.0');
      assert.strictEqual(installs().length, 1);
      const usageColumns = ['gpu', 'vram_gb', 'speech_model', 'translation', 'local_model', 'jobs_ok', 'failures'];
      assert.ok(
        usageColumns.every((column) => installs()[0][column] === null),
        'old payload: usage fields stay NULL'
      );
      // Light per-IP limit: 50 counted pings a day; the release answer is never withheld; the counter stops at 51.
      const noisy = '203.0.113.20';
      for (let i = 0; i < 50; i++) await pingAndSettle(newId(), noisy);
      const rowsBefore = installs().length;
      const over = await pingAndSettle(newId(), noisy);
      assert.strictEqual(over.status, 200, 'the update answer still comes');
      await pingAndSettle(newId(), noisy);
      assert.strictEqual(installs().length, rowsBefore, 'pings over 50 of one IP are not counted');
      assert.strictEqual(Math.max(...db.rows('SELECT n FROM ping_ip_days').map((row) => row.n)), 51);
      await pingAndSettle(newId(), '203.0.113.21');
      assert.strictEqual(installs().length, rowsBefore + 1, 'another IP is counted');
      // IPv6 pings share the limit of their /64.
      for (let i = 1; i <= 50; i++) await pingAndSettle(newId(), `2001:db8:9:9::${i.toString(16)}`);
      const v6Before = installs().length;
      await pingAndSettle(newId(), '2001:db8:9:9:aaaa::1');
      assert.strictEqual(installs().length, v6Before, 'the 51st ping of one /64 is not counted');
      assert.ok(
        !JSON.stringify(db.rows('SELECT * FROM ping_ip_days')).includes('203.0.113'),
        'no raw IP in the counter'
      );
      await ping(newId(), '203.0.113.30');
    } finally {
      globalThis.fetch = originalFetch;
    }
  } finally {
    Date.now = realNow;
    db.sqlite.close();
  }
  console.log(
    '[ReportWorker] shape, size, dedupe, IP hour / IP day (IPv6 /64) / install / global count and bytes limits, caps under concurrency, retention, cron logging, old ping payload, per-IP ping limit (ok)'
  );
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
    // PowerShell ends a '...' string at ' and at the curly quotes U+2018-U+201B: all are doubled.
    assert.strictEqual(
      updater.psLiteral("C:\\Users\\O'Neil\\\u2018x\u2019"),
      "'C:\\Users\\O''Neil\\\u2018\u2018x\u2019\u2019'"
    );
    assert.strictEqual(updater.psLiteral('a\u201Ab\u201Bc'), "'a\u201A\u201Ab\u201B\u201Bc'");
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
    const execPath = path.join(appDir, 'Ariora.exe');
    const env = { platform: 'win32', isPackaged: true, execPath, userData: path.join(dir, 'user data') };
    assert.deepStrictEqual(updater.getInstallTarget(env), { appDir, userData: env.userData });
    assert.strictEqual(updater.getInstallTarget({ ...env, platform: 'linux' }), null);
    assert.strictEqual(updater.getInstallTarget({ ...env, isPackaged: false }), null);
    assert.strictEqual(updater.getInstallTarget({ ...env, userData: path.join(appDir, 'portable-data') }), null);
    // POSIX permissions only; the Windows e2e covers a folder with a deny ACL.
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      const locked = path.join(dir, 'locked');
      fs.mkdirSync(path.join(locked, 'app'), { recursive: true });
      fs.chmodSync(locked, 0o555);
      assert.strictEqual(updater.getInstallTarget({ ...env, execPath: path.join(locked, 'app', 'Ariora.exe') }), null);
      fs.chmodSync(locked, 0o755);
    }

    // A real download: tar archive served as the zip, verified, extracted beside the app folder.
    const content = path.join(dir, 'content');
    fs.mkdirSync(path.join(content, 'resources'), { recursive: true });
    fs.writeFileSync(path.join(content, 'Ariora.exe'), 'new exe');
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
    const userData = path.join(dir, 'user-data');
    fs.mkdirSync(userData);
    const offer = (autoDownload = true, target = { appDir, userData }) => {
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
    // An update folder this app did not download itself (no note in the user's data folder) is removed, not swapped in.
    const note = path.join(userData, 'update-ready.json');
    const saved = fs.readFileSync(note);
    fs.rmSync(note);
    assert.strictEqual(offer().state, 'available');
    assert.ok(!fs.existsSync(`${appDir}.update-2.7.0`), 'the unverified folder is removed');
    clearTimer();
    fs.mkdirSync(`${appDir}.update-2.7.0`);
    fs.writeFileSync(path.join(`${appDir}.update-2.7.0`, 'Ariora.exe'), 'new exe');
    fs.writeFileSync(note, saved);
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

// A minimal zip writer (deflate, no data descriptors), shaped like the 7za release zip the file list is built from.
function writeTestZip(dir, zipPath) {
  const zlib = require('zlib');
  const names = [];
  const walk = (d) =>
    fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else names.push(path.relative(dir, full).split(path.sep).join('/'));
    });
  walk(dir);
  const parts = [];
  const central = [];
  let offset = 0;
  for (const name of names) {
    const data = fs.readFileSync(path.join(dir, name));
    const packed = zlib.deflateRawSync(data);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(zlib.crc32(data), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(8, 10);
    head.writeUInt32LE(zlib.crc32(data), 16);
    head.writeUInt32LE(packed.length, 20);
    head.writeUInt32LE(data.length, 24);
    head.writeUInt16LE(nameBytes.length, 28);
    head.writeUInt32LE(offset, 42);
    central.push(head, nameBytes);
    parts.push(local, nameBytes, packed);
    offset += 30 + nameBytes.length + packed.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  fs.writeFileSync(zipPath, Buffer.concat([...parts, cd, end]));
}

// Partial update: the new folder is built from the old one plus only the changed bytes, and matches the release.
async function runPartialUpdateTests() {
  const http = require('http');
  const { buildManifest, BLOCK } = require('./update-manifest');
  const { deltaUpdate } = require('../src/main/services/update-delta');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-delta-'));
  const oldApp = path.join(dir, 'old');
  const newApp = path.join(dir, 'new');
  const write = (root, rel, data) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), data);
  };
  const exe = Buffer.alloc(BLOCK * 3 + 100, 7);
  write(oldApp, 'Ariora.exe', exe);
  write(oldApp, 'resources/app.asar', 'old app code');
  write(oldApp, 'resources/whisper-cpp/big.dll', Buffer.alloc(200000, 3));
  write(oldApp, 'resources/gone.txt', 'removed in the new version');
  write(oldApp, 'resources/whisper-cpp/ggml-cuda.dll', 'linked from the CUDA pack, not part of a release');
  const newExe = Buffer.from(exe);
  newExe.write('2.6.1', BLOCK * 2 + 5); // the version info: one block changes
  write(newApp, 'Ariora.exe', newExe);
  write(newApp, 'resources/app.asar', 'new app code');
  write(newApp, 'resources/whisper-cpp/big.dll', Buffer.alloc(200000, 3));
  write(newApp, 'resources/new-file.txt', 'added');
  write(newApp, 'resources/empty.txt', '');
  const zipPath = path.join(dir, 'release.zip');
  writeTestZip(newApp, zipPath);
  const zip = fs.readFileSync(zipPath);
  const manifest = buildManifest(newApp, zip);
  assert.strictEqual(manifest.files.find((f) => f.path === 'Ariora.exe').blocks.length, 4);
  // The manifest builder refuses a zip that does not match the folder.
  write(newApp, 'extra.txt', 'x');
  assert.throws(() => buildManifest(newApp, zip), /different files/);
  fs.rmSync(path.join(newApp, 'extra.txt'));

  const served = { zip, exe: newExe };
  let bytesSent = 0;
  const server = http.createServer((request, response) => {
    const body = served[request.url.slice(1)];
    const range = /bytes=(\d+)-(\d+)/.exec(request.headers.range || '');
    if (!body || !range) {
      response.writeHead(body ? 200 : 404);
      return response.end(body);
    }
    const part = body.subarray(Number(range[1]), Number(range[2]) + 1);
    bytesSent += part.length;
    response.writeHead(206, { 'content-length': part.length });
    response.end(part);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const args = (out, extra = {}) => ({
    appDir: oldApp,
    dir: out,
    manifest,
    zipUrl: `${origin}/zip`,
    zipSize: 100 * BLOCK, // a real release zip is ~1 GB; only the worth-it limit reads it
    rawUrl: `${origin}/exe`,
    get: (config) => axios({ ...config, validateStatus: () => true }),
    onProgress: () => {},
    assertSpace: () => {},
    ...extra,
  });
  try {
    const out = path.join(dir, 'out');
    const result = await deltaUpdate(args(out));
    for (const file of manifest.files)
      assert.ok(
        fs.readFileSync(path.join(out, file.path)).equals(fs.readFileSync(path.join(newApp, file.path))),
        `${file.path} rebuilt`
      );
    assert.ok(!fs.existsSync(path.join(out, 'resources/gone.txt')), 'a file the release dropped is not carried over');
    assert.ok(!fs.existsSync(path.join(out, 'resources/whisper-cpp/ggml-cuda.dll')), 'CUDA pack links stay out');
    assert.strictEqual(result.kept, 1, 'the unchanged dll is reused');
    assert.ok(bytesSent < BLOCK + 1000, `only the changed bytes are fetched (${bytesSent})`);
    assert.strictEqual(
      result.fetchBytes,
      BLOCK +
        manifest.files
          .filter((f) => !['Ariora.exe', 'resources/whisper-cpp/big.dll'].includes(f.path))
          .reduce((n, f) => n + f.packed, 0)
    );

    // A file list that does not match what the server sends: the update stops (the caller then downloads the zip).
    const bad = JSON.parse(JSON.stringify(manifest));
    bad.files.find((f) => f.path === 'resources/app.asar').sha256 = 'a'.repeat(64);
    await assert.rejects(deltaUpdate(args(path.join(dir, 'bad'), { manifest: bad })), /does not match/);
    // A path that would leave the new folder is refused before anything is written.
    const escape = JSON.parse(JSON.stringify(manifest));
    escape.files[0].path = '../outside.txt';
    await assert.rejects(deltaUpdate(args(path.join(dir, 'esc'), { manifest: escape })), /Bad entry/);
    assert.ok(!fs.existsSync(path.join(dir, 'outside.txt')));
    // Too much changed: the whole zip is the better download.
    await assert.rejects(deltaUpdate(args(path.join(dir, 'big'), { zipSize: 10 })), /bytes changed/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function run() {
  await runAppUpdaterTests();
  await runPartialUpdateTests();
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
module.exports.runReportWorkerTests = runReportWorkerTests;
