'use strict';

// The processing view's subtitle document parses real data only: decoded transcript lines and .srt files.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function run() {
  const context = vm.createContext({
    console,
    document: { getElementById: () => null },
    requestAnimationFrame: () => 0,
    window: {},
    fileQueue: [],
    currentProcessingIndex: -1,
    I18N: { ko: {} },
    currentUiLang: 'ko',
  });
  const source = fs.readFileSync(path.join(__dirname, '../src/renderer/features/live-doc.js'), 'utf8');
  vm.runInContext(source + '\nthis.__api = { parseTranscriptLine, parseSrtCues, formatCueTime };', context);
  const { parseTranscriptLine, parseSrtCues, formatCueTime } = context.__api;

  const whisper = parseTranscriptLine('[00:01:15.320 --> 00:01:19.460]   And so, my fellow Americans');
  assert.strictEqual(
    JSON.stringify({ start: whisper.start, end: whisper.end, text: whisper.text }),
    JSON.stringify({ start: 75.32, end: 79.46, text: 'And so, my fellow Americans' })
  );
  const sync = parseTranscriptLine('[00:15.000 --> 00:19.500] Short form');
  assert.strictEqual(sync.start, 15);
  assert.strictEqual(sync.text, 'Short form');
  assert.strictEqual(parseTranscriptLine('Transcribing... 12%'), null);
  assert.strictEqual(parseTranscriptLine('[00:00:01.000 --> 00:00:02.000]   '), null, 'an empty segment is not a cue');

  const cues = parseSrtCues(
    '﻿1\r\n00:00:01,000 --> 00:00:02,500\r\nHello\r\nthere\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,000\r\nLate\r\n'
  );
  // Objects built inside the vm context have another Array prototype: compare as JSON.
  assert.strictEqual(
    JSON.stringify(cues.map((c) => [c.start, c.text])),
    JSON.stringify([
      [1, 'Hello\nthere'],
      [3600, 'Late'],
    ])
  );
  assert.strictEqual(formatCueTime(3725.9), '01:02:05');
  console.log('[LiveDoc] transcript lines and .srt files parse to cues, malformed input is ignored (ok)');
}

module.exports = run;
if (require.main === module) run();
