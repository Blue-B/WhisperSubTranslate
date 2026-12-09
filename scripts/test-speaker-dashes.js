'use strict';

// Speaker-change '-' marks (experimental): assignment, insertion, translation round trip,
// diarization process handling, cancellation and the no-dash fallback.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const speaker = require('../src/main/services/speaker-diarization');
const EnhancedSubtitleTranslator = require('../src/main/services/translator');

const srt = (cues) =>
  cues
    .map(([start, end, text], i) => {
      const t = (s) =>
        `00:00:${String(Math.floor(s)).padStart(2, '0')},${String(Math.round((s % 1) * 1000)).padStart(3, '0')}`;
      return `${i + 1}\n${t(start)} --> ${t(end)}\n${text}`;
    })
    .join('\n\n') + '\n';

function runAssignmentAndMarks() {
  const turns = speaker.parseDiarizationOutput(
    'OfflineSpeakerDiarizationConfig(...)\nStarted\n0.000 -- 2.000 speaker_00\n1.800 -- 4.000 speaker_01\r\n' +
      '4.000 -- 6.000 speaker_01\n9.000 -- 10.000 speaker_00\n'
  );
  assert.deepStrictEqual(turns[1], { start: 1.8, end: 4, speaker: 'speaker_01' });
  assert.strictEqual(turns.length, 4);
  const cues = [
    { start: 0, end: 2 }, // A only
    { start: 1.5, end: 3.5 }, // B overlaps longer than A
    { start: 6.5, end: 7 }, // no overlap, B ends 0.5 s before -> nearest within 1 s
    { start: 7.5, end: 8 }, // nothing within 1 s -> keeps previous speaker
    { start: 9, end: 10 }, // A
  ];
  assert.deepStrictEqual(speaker.assignCueSpeakers(cues, turns), [
    'speaker_00',
    'speaker_01',
    'speaker_01',
    'speaker_01',
    'speaker_00',
  ]);
  assert.deepStrictEqual(speaker.assignCueSpeakers([{ start: 20, end: 21 }], turns), [null]);

  const input = srt([
    [0, 2, 'あの'],
    [1.5, 3.5, 'はい\nそうです'],
    [6.5, 7, 'うん'],
    [7.5, 8, 'ね'],
    [9, 10, '-- じゃあ'],
  ]);
  const { text, marked, cues: count } = speaker.markSpeakerChanges(input, turns);
  assert.strictEqual(count, 5);
  assert.strictEqual(marked, 2);
  const lines = text.split('\n\n').map((block) => block.split('\n').slice(2).join('\n'));
  assert.deepStrictEqual(lines, ['あの', '-はい\nそうです', 'うん', 'ね', '-- じゃあ\n']);
  assert.ok(text.endsWith('\n'), 'file shape is preserved');
  // First cue never gets a dash, and unknown speakers never produce one.
  assert.strictEqual(speaker.markSpeakerChanges(input, []).marked, 0);

  // 30-minute chunks: shift to absolute time, clip to the chunk, keep chunk speakers apart.
  assert.deepStrictEqual(
    speaker.offsetSpeakerTurns(
      [
        { start: 0, end: 10, speaker: 'speaker_00' },
        { start: 1795, end: 1805, speaker: 'speaker_01' },
      ],
      1800,
      1800,
      3600,
      '1:'
    ),
    [
      { start: 1800, end: 1810, speaker: '1:speaker_00' },
      { start: 3595, end: 3600, speaker: '1:speaker_01' },
    ]
  );
  assert.deepStrictEqual(speaker.splitSpeakerDash('-はい'), { dash: true, text: 'はい' });
  assert.deepStrictEqual(speaker.splitSpeakerDash('- yes'), { dash: true, text: 'yes' });
  assert.deepStrictEqual(speaker.splitSpeakerDash('--もう'), { dash: true, text: '-もう' });
  assert.strictEqual(speaker.splitSpeakerDash('はい').dash, false);
  console.log('[SpeakerDashes] overlap assignment, nearest/carry rules, dash insertion and chunk offsets (ok)');
}

async function runTranslationRoundTrip() {
  const input = srt([
    [0, 1, 'あの'],
    [1, 2, '-はい'],
    [2, 3, 'そうです'],
    [3, 4, '-♪'],
  ]);
  for (const speakerDashes of [true, false]) {
    const translator = new EnhancedSubtitleTranslator();
    translator.speakerDashes = speakerDashes;
    let seen = null;
    translator.translateBatch = async (texts) => {
      seen = { texts };
      // An engine that echoes a dash of its own must not end up with two.
      const ko = { あの: '저기', はい: '-네', そうです: '그래요', '-はい': '-네', '-♪': '-♪' };
      return texts.map((t) => ko[t]);
    };
    // A '-' already in the SRT is kept whether or not the setting is on: the setting only adds marks at extraction.
    for (const method of ['local', 'mymemory']) {
      const out = await translator.translateSRTContent(input, method, 'ko');
      const texts = out.split('\n\n').map((block) => block.split('\n')[2]);
      assert.deepStrictEqual(seen.texts, ['あの', 'はい', 'そうです'], 'translate text without the dash');
      assert.deepStrictEqual(texts, ['저기', '-네', '그래요', '-♪']);
    }
    // A wrapped cue is one utterance: its '-' is set aside too. A cue with a '-' on a later line (two speakers in
    // one cue) keeps what each setting did before: off sends it whole, on sets the first '-' aside.
    const multi = srt([
      [0, 1, '-長い\n文です'],
      [1, 2, '-はい\n-いいえ'],
    ]);
    translator.translateBatch = async (texts) => {
      seen = { texts };
      return texts.map(
        (t) => ({ '長い 文です': '긴 문장', '-はい -いいえ': '-네 -아니요', 'はい -いいえ': '네 -아니요' })[t]
      );
    };
    const out = await translator.translateSRTContent(multi, 'local', 'ko');
    assert.deepStrictEqual(seen.texts, ['長い 文です', speakerDashes ? 'はい -いいえ' : '-はい -いいえ']);
    assert.deepStrictEqual(
      out.split('\n\n').map((block) => block.split('\n')[2]),
      ['-긴 문장', '-네 -아니요']
    );
  }
  // Latin-script targets get '- ' (subtitle convention); Korean/Japanese/Chinese keep '-' with no space.
  for (const [lang, expected] of [
    ['en', '- yes'],
    ['fr', '- yes'],
    ['ja', '-yes'],
    ['zh', '-yes'],
  ]) {
    const translator = new EnhancedSubtitleTranslator();
    translator.speakerDashes = true;
    translator.translateBatch = async (texts) => texts.map((t) => (t === 'はい' ? 'yes' : 'well'));
    const out = await translator.translateSRTContent(input, 'local', lang);
    assert.strictEqual(out.split('\n\n')[1].split('\n')[2], expected, lang);
  }
  console.log('[SpeakerDashes] dash is removed before translation and re-added after it (ok)');
}

async function runDiarizationProcess() {
  // The engine is a Windows exe; a POSIX script stands in for it here.
  if (process.platform === 'win32') return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-diar-'));
  try {
    const exe = path.join(dir, speaker.SPEAKER_DIARIZATION_ASSETS[0].file);
    const script = (body) => fs.writeFileSync(exe, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    script(
      'echo "$@" > "$(dirname "$0")/args.txt"; echo "progress 50.00%" >&2; echo Started; echo "0.500 -- 1.250 speaker_00"; echo "progress 100.00%" >&2'
    );
    const progress = [];
    let spawned = null;
    const dirs = { engineDir: dir, modelDir: '/models' };
    const turns = await speaker.runSpeakerDiarization('/tmp/in.wav', {
      dirs,
      threads: 4,
      timeoutMs: 5000,
      onSpawn: (child) => (spawned = child),
      onProgress: (p) => progress.push(p),
    });
    assert.ok(spawned?.pid, 'caller receives the process so Stop can kill it');
    assert.deepStrictEqual(turns, [{ start: 0.5, end: 1.25, speaker: 'speaker_00' }]);
    assert.strictEqual(progress.at(-1), 100, 'last progress line wins');
    const args = fs.readFileSync(path.join(dir, 'args.txt'), 'utf8');
    for (const required of [
      '--clustering.cluster-threshold=1.1',
      '--embedding.num-threads=4',
      `--segmentation.pyannote-model=${path.join('/models', 'pyannote-segmentation-3-0.onnx')}`,
      '/tmp/in.wav',
    ])
      assert.ok(args.includes(required), required);

    script('echo "model not found" >&2; exit 3');
    await assert.rejects(
      speaker.runSpeakerDiarization('/tmp/in.wav', { dirs, threads: 1, timeoutMs: 5000 }),
      /exit 3: model not found/
    );
    script('exec sleep 30');
    await assert.rejects(
      speaker.runSpeakerDiarization('/tmp/in.wav', { dirs, threads: 1, timeoutMs: 100 }),
      /timed out/
    );
    const killed = speaker.runSpeakerDiarization('/tmp/in.wav', {
      dirs,
      threads: 1,
      timeoutMs: 5000,
      onSpawn: (child) => setImmediate(() => child.kill('SIGKILL')),
    });
    await assert.rejects(killed, /exit null|SIGKILL/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('[SpeakerDashes] engine arguments, output parsing, failure, timeout and kill (ok)');
}

// The production glue in transcription.js: Stop kills the engine, and any failure leaves the SRT without dashes.
async function runTranscriptionGlue() {
  const source = fs.readFileSync(path.join(__dirname, '../src/main/services/transcription.js'), 'utf8');
  const start = source.indexOf('// 화자 구간(절대 초)을 돌려준다.');
  const end = source.indexOf('function getFasterWhisperModelsDir()');
  assert.ok(start > 0 && end > start);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-diar-glue-'));
  const srtPath = path.join(dir, 'in.srt');
  const original = srt([
    [0, 1, 'あの'],
    [1, 2, 'はい'],
  ]);
  try {
    const run = async ({ installed = true, privateDir = true, engine, stop = false, durationSec = 60, split }) => {
      fs.writeFileSync(srtPath, original);
      const sent = [];
      const context = vm.createContext({
        fs,
        os,
        console: { warn() {} },
        speakerDashes: true,
        isUserStopped: false,
        currentProcess: null,
        childProcessIds: new Set(),
        SPEAKER_NO_PRIVATE_DIR: 'no private folder',
        SEGMENT_DURATION: 1800,
        splitAudioToSegments: split || (() => assert.fail('short audio is not split')),
        prepareAsciiUserDataDir: async () => null,
        getSpeakerDiarizationDirs: () => (privateDir ? { engineDir: dir, modelDir: dir } : null),
        sendToRenderer: (_channel, message) => sent.push(message),
        speakerDiarization: {
          ...speaker,
          isSpeakerDiarizationInstalled: async () => installed,
          runSpeakerDiarization: engine,
        },
      });
      vm.runInContext(source.slice(start, end), context);
      const pending = vm.runInContext('addSpeakerDashes', context)(srtPath, '/in.wav', durationSec);
      if (stop) {
        // What transcription.stop() does: flag, then kill the current process.
        while (!context.currentProcess) await new Promise((resolve) => setImmediate(resolve));
        assert.ok(context.childProcessIds.has(context.currentProcess.pid), 'engine pid is tracked for Stop');
        context.isUserStopped = true;
        context.currentProcess.kill('SIGKILL');
      }
      await pending;
      return { sent, srt: fs.readFileSync(srtPath, 'utf8'), context };
    };
    // A real child process stands in for the engine so Stop has something to kill.
    const slowEngine = (_wav, { onSpawn }) =>
      new Promise((_resolve, reject) => {
        const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)']);
        onSpawn(child);
        child.once('close', (code, signal) => reject(new Error(`exit ${code ?? signal}`)));
      });

    const stopped = await run({ engine: slowEngine, stop: true });
    assert.strictEqual(stopped.srt, original);
    assert.strictEqual(stopped.context.currentProcess, null);
    assert.strictEqual(stopped.context.childProcessIds.size, 0, 'killed engine is untracked');
    assert.ok(!stopped.sent.some((m) => m.includes('[Warning]')), 'Stop is not reported as a failure');

    const missing = await run({ installed: false, engine: () => assert.fail('must not run') });
    assert.strictEqual(missing.srt, original);
    assert.ok(missing.sent.some((m) => /skipped: detection files are missing or failed verification/.test(m)));

    // Only the shared legacy Public folder is left: never run from there.
    const shared = await run({ privateDir: false, engine: () => assert.fail('must not run') });
    assert.strictEqual(shared.srt, original);
    assert.ok(shared.sent.some((m) => /skipped: no private folder/.test(m)));

    const failed = await run({ engine: async () => Promise.reject(new Error('spawn ENOENT')) });
    assert.strictEqual(failed.srt, original);
    assert.ok(failed.sent.some((m) => /failed; saving subtitles without '-' marks \(spawn ENOENT\)/.test(m)));

    const ok = await run({
      engine: async (_wav, { onProgress }) => {
        onProgress(35);
        return [
          { start: 0, end: 1, speaker: 'speaker_00' },
          { start: 1, end: 2, speaker: 'speaker_01' },
        ];
      },
    });
    assert.strictEqual(
      ok.srt,
      srt([
        [0, 1, 'あの'],
        [1, 2, '-はい'],
      ])
    );
    assert.ok(ok.sent.includes('Speaker change detection 30%\n'));
    assert.ok(ok.sent.some((m) => m.includes("1 of 2 lines start with '-'")));

    // Unknown length (sync engine path, ffprobe failed): skip instead of a guessed timeout.
    const unknown = await run({ durationSec: 0, engine: () => assert.fail('must not run') });
    assert.strictEqual(unknown.srt, original);
    assert.ok(unknown.sent.some((m) => /skipped: could not read the audio length/.test(m)));

    // Over 31 minutes: 30-minute parts with absolute offsets, part files removed afterwards.
    const parts = [0, 1, 2].map((i) => {
      const part = path.join(dir, `part${i}.wav`);
      fs.writeFileSync(part, '');
      return { path: part, startTime: i * 1800, isOriginal: false };
    });
    const calls = [];
    const long = await run({
      durationSec: 5000,
      split: async (wav, duration) => {
        assert.deepStrictEqual([wav, duration], ['/in.wav', 5000]);
        return parts;
      },
      engine: async (wav, { timeoutMs }) => {
        calls.push({ wav: path.basename(wav), timeoutMs });
        // Each part reports part-relative times; speaker_00 of part 1 is not speaker_00 of part 0.
        return wav.endsWith('part0.wav')
          ? [
              { start: 0, end: 1, speaker: 'speaker_00' },
              { start: 1, end: 2, speaker: 'speaker_01' },
            ]
          : [{ start: 0, end: 0.5, speaker: 'speaker_00' }];
      },
    });
    assert.deepStrictEqual(
      calls.map((c) => c.wav),
      ['part0.wav', 'part1.wav', 'part2.wav']
    );
    assert.ok(
      calls.every((c) => c.timeoutMs === 1800 * 1000),
      'per-part timeout, not the whole file'
    );
    assert.ok(
      parts.every((p) => !fs.existsSync(p.path)),
      'part WAVs removed'
    );
    assert.strictEqual(
      long.srt,
      srt([
        [0, 1, 'あの'],
        [1, 2, '-はい'],
      ])
    );
    assert.ok(long.sent.some((m) => m.includes('(part 3/3)')));

    const failedPart = await run({
      durationSec: 5000,
      split: async () => parts.map((p) => (fs.writeFileSync(p.path, ''), p)),
      engine: async (wav) => {
        if (wav.endsWith('part1.wav')) throw new Error('boom');
        if (wav.endsWith('part2.wav')) assert.fail('stops after a failed part');
        return [];
      },
    });
    assert.strictEqual(failedPart.srt, original);
    assert.ok(
      parts.every((p) => !fs.existsSync(p.path)),
      'part WAVs removed after a failure too'
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('[SpeakerDashes] Stop kills the engine; missing files and engine errors fall back to no dashes (ok)');
}

async function runInstall() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-diar-install-'));
  const dirs = { engineDir: path.join(dir, 'engine'), modelDir: path.join(dir, 'models') };
  try {
    // Size-only look-alikes (planted by another account, or swapped after install) are not "installed"
    // and do not make the installer skip the download.
    fs.mkdirSync(dirs.engineDir, { recursive: true });
    fs.mkdirSync(dirs.modelDir, { recursive: true });
    for (const [i, asset] of speaker.SPEAKER_DIARIZATION_ASSETS.entries()) {
      const fd = fs.openSync(path.join(i === 0 ? dirs.engineDir : dirs.modelDir, asset.file), 'w');
      fs.ftruncateSync(fd, asset.size);
      fs.closeSync(fd);
    }
    assert.strictEqual(await speaker.isSpeakerDiarizationInstalled(dirs), false, 'right sizes, wrong bytes');
    const asked = [];
    await assert.rejects(
      speaker.installSpeakerDiarization(dirs, {
        downloadFile: async (url) => {
          asked.push(url);
          throw new Error('cancelled');
        },
        extractArchiveMember: () => assert.fail('nothing to extract'),
      }),
      /cancelled/
    );
    assert.deepStrictEqual(asked, [speaker.SPEAKER_DIARIZATION_ASSETS[0].url], 'planted exe is re-downloaded');
    fs.rmSync(dirs.engineDir, { recursive: true, force: true });
    fs.rmSync(dirs.modelDir, { recursive: true, force: true });

    const downloads = [];
    const progress = [];
    const fail = new Error('cancelled');
    // Cancelled download: nothing is installed and the error reaches the caller.
    await assert.rejects(
      speaker.installSpeakerDiarization(dirs, {
        downloadFile: async () => {
          throw fail;
        },
        extractArchiveMember: () => assert.fail('nothing to extract'),
      }),
      /cancelled/
    );
    assert.strictEqual(await speaker.isSpeakerDiarizationInstalled(dirs), false);
    // A verified archive whose member has the wrong hash is rejected after extraction.
    await assert.rejects(
      speaker.installSpeakerDiarization(dirs, {
        downloadFile: async (url, partial, _label, _onPercent, manifest) => {
          downloads.push({ url, partial: path.basename(partial), manifest });
          fs.writeFileSync(partial, 'archive');
        },
        extractArchiveMember: async (_archive, member, destDir) => {
          const file = path.join(destDir, ...member.split('/'));
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, 'not the pinned exe');
        },
        onProgress: (p, stage) => progress.push([Math.round(p), stage]),
      }),
      /SHA-256 verification failed after extraction/
    );
    // The archive is 87% of the download; the ~50 s extraction is announced as a stage, not as a stuck percent.
    assert.deepStrictEqual(progress, [[87, 'extracting']]);
    assert.deepStrictEqual(downloads[0].manifest, {
      size: speaker.SPEAKER_DIARIZATION_ASSETS[0].archive.size,
      sha256: speaker.SPEAKER_DIARIZATION_ASSETS[0].archive.sha256,
    });
    assert.ok(downloads[0].url.startsWith('https://github.com/k2-fsa/sherpa-onnx/releases/download/'));
    assert.deepStrictEqual(fs.readdirSync(dirs.engineDir), [], 'failed install leaves no archive or extraction dir');

    // Cancel mid-download removes the half-downloaded archive; a crash-left .extract-* is cleaned on the next run.
    fs.mkdirSync(path.join(dirs.modelDir, '.extract-old', 'deep'), { recursive: true });
    await assert.rejects(
      speaker.installSpeakerDiarization(dirs, {
        downloadFile: async (_url, partial) => {
          fs.writeFileSync(partial, 'half');
          throw new Error('cancelled');
        },
        extractArchiveMember: () => assert.fail('nothing to extract'),
      }),
      /cancelled/
    );
    assert.deepStrictEqual(fs.readdirSync(dirs.engineDir), [], 'cancelled .partial removed');
    assert.deepStrictEqual(fs.readdirSync(dirs.modelDir), [], 'stale .extract-* removed');
    assert.strictEqual(speaker.isSpeakerDiarizationSupported('win32', 'x64'), true);
    assert.strictEqual(speaker.isSpeakerDiarizationSupported('darwin', 'arm64'), false);
    assert.strictEqual(speaker.isSpeakerDiarizationSupported('linux', 'x64'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(
    '[SpeakerDashes] pinned upstream install rejects bad members, removes partials and stale extract dirs (ok)'
  );
}

// Where the engine lives: the exe always in this user's userData, models in a per-user ASCII folder,
// and never in the legacy Public folder every account can write to.
function runInstallDirs() {
  const source = fs.readFileSync(path.join(__dirname, '../src/main/services/transcription.js'), 'utf8');
  const start = source.indexOf('function getSpeakerDiarizationDirs()');
  const end = source.indexOf('\n}\n', start) + 3;
  const dirsFor = (userData, asciiDir) => {
    const context = vm.createContext({
      app: { getPath: () => userData },
      path: path.win32,
      process: { platform: 'win32' },
      isAsciiPath: (p) => /^[\x00-\x7F]*$/.test(p),
      getAsciiUserDataDir: () => asciiDir,
      LEGACY_PUBLIC_DIR: 'C:\\Users\\Public\\WhisperSubTranslate',
      modelDir: (base) => path.win32.join(base, 'models', 'speech', 'speakers'),
      moveOldModelFoldersAt: () => {},
    });
    vm.runInContext(source.slice(start, end), context);
    return JSON.parse(vm.runInContext('JSON.stringify(getSpeakerDiarizationDirs())', context));
  };
  const ascii = 'C:\\Users\\kim\\AppData\\Roaming\\WhisperSubTranslate';
  assert.deepStrictEqual(dirsFor(ascii, null), {
    engineDir: `${ascii}\\models\\speech\\speakers`,
    modelDir: `${ascii}\\models\\speech\\speakers`,
  });
  const korean = 'C:\\Users\\홍길동\\AppData\\Roaming\\WhisperSubTranslate';
  assert.deepStrictEqual(dirsFor(korean, 'C:\\Users\\HONGGI~1\\AppData\\Roaming\\WHISPE~1'), {
    engineDir: `${korean}\\models\\speech\\speakers`,
    modelDir: 'C:\\Users\\HONGGI~1\\AppData\\Roaming\\WHISPE~1\\models\\speech\\speakers',
  });
  assert.strictEqual(dirsFor(korean, 'C:\\Users\\Public\\WhisperSubTranslate'), null, 'shared legacy folder');
  assert.strictEqual(dirsFor(korean, 'c:\\users\\public\\whispersubtranslate'), null, 'case-insensitive');
  assert.strictEqual(dirsFor(korean, null), null);
  console.log('[SpeakerDashes] exe in per-user userData, models in per-user ASCII folder, legacy Public refused (ok)');
}

async function runSpeakerDashTests() {
  runAssignmentAndMarks();
  runInstallDirs();
  await runTranslationRoundTrip();
  await runDiarizationProcess();
  await runTranscriptionGlue();
  await runInstall();
}

if (require.main === module)
  runSpeakerDashTests().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
module.exports = runSpeakerDashTests;
