'use strict';

// What an error report may contain: nothing personal. Paths, file names, subtitle text and keys are replaced.
const assert = require('assert');
const { redactText, extractErrorCode, buildErrorReport, githubIssueUrl } = require('../src/main/services/error-report');

function run() {
  const opts = { names: ['My Secret Movie.mp4', 'My Secret Movie'], user: ['alice'] };
  assert.strictEqual(
    redactText('Processing C:\\Users\\alice\\Videos\\My Secret Movie.mp4 failed', opts),
    'Processing <path> failed'
  );
  assert.strictEqual(redactText('open D:\\clips\\interview_02.wav', opts), 'open <path>');
  assert.strictEqual(redactText('ffmpeg: interview_02.wav: no such file', opts), 'ffmpeg: <file>: no such file');
  assert.strictEqual(redactText('reading My Secret Movie now', opts), 'reading <file> now');
  assert.strictEqual(redactText('cwd /home/alice/projects/x.srt', opts), 'cwd <path>');
  assert.strictEqual(redactText('user alice logged', opts), 'user <user> logged');
  assert.strictEqual(
    redactText('[00:00:01.000 --> 00:00:03.500]   Hello, this is private speech', opts),
    '[<time>] <text>',
    'a transcript line keeps no words'
  );
  assert.strictEqual(redactText('key sk-abcdefghijklmnopqrstuvwxyz123456 used', opts), 'key <key> used');
  assert.strictEqual(redactText('Authorization: Bearer abcdefghijklmnop1234', opts), 'Authorization: <key>');
  assert.strictEqual(redactText('\\\\server\\share\\a\\b.mkv problem', opts), '<path> problem');
  assert.ok(redactText('x'.repeat(1000)).length <= 401);

  assert.strictEqual(extractErrorCode('Audio conversion failed (code: 4294967294)'), '4294967294');
  assert.strictEqual(extractErrorCode('Error: ENOENT: no such file'), 'ENOENT');
  assert.strictEqual(extractErrorCode('Request failed with status code 429'), '429');
  assert.strictEqual(extractErrorCode('whatever'), 'unknown');

  const log = [];
  for (let i = 0; i < 260; i++) log.push(`line ${i} C:\\Users\\alice\\a${i}.mp4`);
  log.push('[00:00:05.000 --> 00:00:06.000] secret words');
  const { payload, text } = buildErrorReport({
    version: '2.6.0',
    engine: { speech: 'tiny', translation: 'local', device: 'cpu' },
    hardware: { gpuName: 'NVIDIA GeForce RTX 2060', vramGB: 6, ramGB: 62 },
    error: 'Audio conversion failed (code: 1) for C:\\Users\\alice\\Videos\\My Secret Movie.mp4',
    friendly: 'The audio could not be converted.',
    lines: log,
    fileNames: ['C:\\Users\\alice\\Videos\\My Secret Movie.mp4'],
  });
  assert.ok(payload.log.length <= 200, 'the last 200 lines at most');
  assert.ok(!text.includes('alice') && !text.includes('Secret') && !text.includes('secret words'));
  assert.ok(text.includes('App version: 2.6.0') && text.includes('GPU: NVIDIA GeForce RTX 2060, 6 GB VRAM'));
  assert.ok(text.includes('Error code: 1') && text.includes('<path>'));
  assert.ok(Buffer.byteLength(JSON.stringify(payload)) < 32 * 1024, 'fits the server limit');

  const url = githubIssueUrl('Blue-B/WhisperSubTranslate', 'Error: x', text);
  assert.ok(url.startsWith('https://github.com/Blue-B/WhisperSubTranslate/issues/new?title='));
  assert.ok(url.length <= 7100, `address length ${url.length}`);
  console.log(
    '[ErrorReport] redaction of paths, file names, subtitle text, keys, user; 200 lines; issue address length (ok)'
  );
}

module.exports = run;
if (require.main === module) run();
