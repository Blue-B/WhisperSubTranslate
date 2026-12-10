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
  // Lines as the Activity log holds them: time and icon in front, the cue anywhere, quoted previews.
  assert.strictEqual(
    redactText('12:34:56  ·  [00:00:01.000 --> 00:00:03.500]   private speech', opts),
    '[<time>] <text>',
    'the log prefix does not hide a cue'
  );
  assert.strictEqual(
    redactText('[ERROR] seg [00:01.000 --> 00:02.000] words here', opts),
    '[ERROR] seg [<time>] <text>'
  );
  assert.strictEqual(
    redactText('번역 진행: 번역 중... 3/31  · “private words of the line…”', opts),
    '번역 진행: 번역 중... 3/31  · “<text>”'
  );
  assert.strictEqual(redactText('Translating 3/31 · “cut off at the end', opts), 'Translating 3/31 · “<text>”');
  assert.strictEqual(
    redactText('로컬 번역: 번역하지 못한 줄은 원문 그대로 둡니다 (3/9 "secret source line")', opts),
    '로컬 번역: 번역하지 못한 줄은 원문 그대로 둡니다 (3/9 "<text>")'
  );
  // The subtitle itself may hold quotes: everything up to the end of the line is still text.
  assert.strictEqual(
    redactText('Translating 3/31 · “He said “hi” to me”', opts),
    'Translating 3/31 · “<text>”',
    'a curly quote inside the preview does not end it'
  );
  assert.strictEqual(
    redactText('로컬 번역: 번역하지 못한 줄은 원문 그대로 둡니다 (3/9 "say "no" now")', opts),
    '로컬 번역: 번역하지 못한 줄은 원문 그대로 둡니다 (3/9 "<text>")',
    'a straight quote inside the source line does not end it'
  );
  assert.strictEqual(redactText('key sk-abcdefghijklmnopqrstuvwxyz123456 used', opts), 'key <key> used');
  assert.strictEqual(redactText('Authorization: Bearer abcdefghijklmnop1234', opts), 'Authorization: <key>');
  assert.strictEqual(redactText('\\\\server\\share\\a\\b.mkv problem', opts), '<path> problem');
  assert.ok(redactText('x'.repeat(1000)).length <= 401);

  // Folder names with spaces and any script: Windows and UNC paths run to a quote or the end of the line.
  assert.strictEqual(redactText("EPERM: mkdir 'C:\\Users\\홍 길동\\My Videos'"), "EPERM: mkdir '<path>'");
  assert.strictEqual(redactText('EPERM: mkdir C:\\Users\\홍 길동\\My Videos'), 'EPERM: mkdir <path>');
  assert.strictEqual(redactText('\\\\nas\\Movies\\My Show\\ep 1.mkv failed'), '<path> failed');
  assert.strictEqual(redactText("open '\\\\nas\\Movies\\My Show' denied"), "open '<path>' denied");
  // Forward slashes after a drive letter; an address with :// is not a path.
  assert.strictEqual(redactText('read C:/Users/bob/My Clips/a b.mp4 ok'), 'read <path> ok');
  assert.strictEqual(redactText("stat 'D:/Videos/새 폴더'"), "stat '<path>'");
  assert.strictEqual(redactText('see https://github.com/x/y'), 'see https://github.com/x/y');
  // Known names first: the queued file's full path, its folder, its name and the user name, before any pattern.
  const known = {
    paths: ['E:\\Work Stuff\\Season 1\\Ep 01 final.mkv'],
    folders: ['E:\\Work Stuff\\Season 1'],
    names: ['Ep 01 final.mkv', 'Ep 01 final'],
    user: ['홍 길동'],
  };
  assert.strictEqual(
    redactText('E:\\Work Stuff\\Season 1\\Ep 01 final.mkv: Invalid data', known),
    '<path>: Invalid data'
  );
  assert.strictEqual(redactText('wrote E:\\Work Stuff\\Season 1\\sub\\x.srt', known), 'wrote <path>');
  assert.strictEqual(redactText('Input #0, from Ep 01 final.mkv:', known), 'Input #0, from <file>:');
  assert.strictEqual(redactText('hello 홍 길동 and 홍 길동', known), 'hello <user> and <user>');
  assert.strictEqual(redactText('C:\\Users\\홍 길동\\Desktop\\Ep 01 final.mkv failed', known), '<path> failed');
  // E-mail addresses and keys.
  assert.strictEqual(redactText('signed in as jane.doe+x@mail.example.co.kr today'), 'signed in as <email> today');
  assert.strictEqual(
    redactText('DeepL key 1a2b3c4d-1111-2222-3333-444455556666:fx rejected'),
    'DeepL key <key> rejected',
    'DeepL free key'
  );
  assert.strictEqual(
    redactText('pro 1A2B3C4D-1111-2222-3333-444455556666 rejected'),
    'pro <key> rejected',
    'DeepL Pro key'
  );
  assert.strictEqual(redactText('url?api_key=abc123def&x=1'), 'url?api_key=<key>&x=1');
  assert.strictEqual(redactText('header x-api-key: zz-91-secret'), 'header x-api-key: <key>');
  assert.strictEqual(redactText('{"apiKey":"abcdef","n":1}'), '{"apiKey":"<key>","n":1}');
  assert.strictEqual(redactText('token=eyJhbGciOi.payload.sig;'), 'token=<key>;');
  assert.strictEqual(redactText('key: hunter22'), 'key: <key>');
  assert.strictEqual(redactText('max_tokens=512 monkey=1'), 'max_tokens=512 monkey=1', 'not every word is a key');
  assert.strictEqual(redactText('Authorization: Bearer abcdefghijklmnop1234'), 'Authorization: <key>');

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
    fileNames: ['C:\\Users\\alice\\Videos\\My Secret Movie.mp4', '/home/alice/Clips Folder/other take.mkv'],
  });
  assert.ok(payload.log.length <= 200, 'the last 200 lines at most');
  assert.ok(!text.includes('alice') && !text.includes('Secret') && !text.includes('secret words'));
  const withSpaces = buildErrorReport({
    error: 'EPERM: open C:\\Users\\alice\\Videos\\My Secret Movie.mp4',
    lines: ['scan /home/alice/Clips Folder/notes and more', 'ffmpeg: other take.mkv: Invalid data'],
    fileNames: ['C:\\Users\\alice\\Videos\\My Secret Movie.mp4', '/home/alice/Clips Folder/other take.mkv'],
  });
  assert.ok(!/Clips|Folder|notes|other take|Secret/.test(withSpaces.text), withSpaces.text);
  assert.ok(text.includes('App version: 2.6.0') && text.includes('GPU: NVIDIA GeForce RTX 2060, 6 GB VRAM'));
  assert.ok(text.includes('Error code: 1') && text.includes('<path>'));
  assert.ok(Buffer.byteLength(JSON.stringify(payload)) < 32 * 1024, 'fits the server limit');
  // Diagnostics only (no error, no log): no empty fields and no blank lines.
  const diag = buildErrorReport({
    version: '2.6.0',
    engine: { speech: 'tiny' },
    error: '',
    friendly: '',
    lines: [],
  }).text;
  assert.ok(!/\n\n|Error:|Reason shown|Error code:|log lines/.test(diag), diag);

  const url = githubIssueUrl('Blue-B/WhisperSubTranslate', 'Error: x', text);
  assert.ok(url.startsWith('https://github.com/Blue-B/WhisperSubTranslate/issues/new?title='));
  assert.ok(url.length <= 7100, `address length ${url.length}`);
  console.log(
    '[ErrorReport] redaction of paths (spaces, any script, C:/, UNC), queued paths/folders/names and user first, e-mail, DeepL and other keys, subtitle text; 200 lines; issue address length (ok)'
  );
}

module.exports = run;
if (require.main === module) run();
