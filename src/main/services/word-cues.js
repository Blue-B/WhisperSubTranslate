'use strict';

// Subtitle cues from an engine that times words but writes long segments (CrispASR with Cohere Transcribe puts up
// to a few minutes of speech in one segment). Punctuation lives only in the segment text, so it is put back after
// the word it follows. A cue ends after a pause of 0.5 s, after a sentence end once it is 0.8 s long, or before it
// would pass 6 s or 26 CJK / 60 other characters (the measured A/B used exactly these rules).
const SENTENCE_END = new Set(['。', '？', '！', '?', '!', '.']);
const CJK = /[぀-ヿ㐀-鿿가-힯]/;
const NO_SPACE = /[぀-ヿ㐀-鿿]/; // Japanese and Chinese are written without spaces; Korean is not

function wordsWithPunctuation(segment) {
  const text = String(segment?.text || '');
  const out = [];
  let at = 0;
  for (const word of segment?.words || []) {
    const t = String(word?.text || '').trim();
    const start = word?.offsets?.from;
    const end = word?.offsets?.to;
    if (!t || !(start >= 0) || !(end >= start)) continue;
    let index = text.indexOf(t, at);
    if (index < 0) index = at;
    // What sits between the last word and this one in the segment text: punctuation and the original space.
    if (out.length && index > at) out[out.length - 1].tail += text.slice(at, index);
    // The engine sometimes times a full stop as a word of its own; it belongs to the word before it.
    if (out.length && /^[\p{P}]+$/u.test(t)) {
      out[out.length - 1].tail += t;
      at = Math.max(at, index + t.length);
      continue;
    }
    out.push({ text: t, start, end, tail: '' });
    at = Math.max(at, index + t.length);
  }
  if (out.length && at < text.length) out[out.length - 1].tail += text.slice(at);
  return out;
}

function joinWords(words) {
  let line = '';
  words.forEach((w, i) => {
    line += w.text + w.tail.trimEnd();
    const next = words[i + 1];
    if (!next) return;
    // Keep the engine's own spacing between words; between two CJK words of a language without spaces add none.
    const hadSpace = /\s$/.test(w.tail);
    if (hadSpace && !(NO_SPACE.test(w.text.slice(-1)) && NO_SPACE.test(next.text[0]))) line += ' ';
  });
  return line.trim();
}

function wordsToCues(segments) {
  const words = (segments || []).flatMap(wordsWithPunctuation);
  const groups = [];
  let current = [];
  for (const word of words) {
    if (current.length) {
      const last = current[current.length - 1];
      const text = current.map((w) => w.text + w.tail).join('');
      const limit = CJK.test(text) ? 26 : 60;
      const sentenceEnded = [...last.tail].some((c) => SENTENCE_END.has(c)) && last.end - current[0].start >= 800;
      const tooLong = word.end - current[0].start > 6000 || text.length + word.text.length > limit;
      if (word.start - last.end >= 500 || sentenceEnded) {
        groups.push(current);
        current = [];
      } else if (tooLong) {
        // Cut after the last comma in the second half of the cue when there is one, not in the middle of a word.
        let cut = -1;
        for (let k = current.length - 1; k >= Math.floor(current.length / 2); k--) {
          if (/[、，,]/.test(current[k].tail)) {
            cut = k;
            break;
          }
        }
        if (cut >= 0 && cut < current.length - 1) {
          groups.push(current.slice(0, cut + 1));
          current = current.slice(cut + 1);
        } else {
          groups.push(current);
          current = [];
        }
      }
    }
    current.push(word);
  }
  if (current.length) groups.push(current);
  return groups
    .map((group, i) => {
      const start = group[0].start;
      let end = group[group.length - 1].end + 200;
      if (groups[i + 1]) end = Math.min(end, groups[i + 1][0].start);
      return { start, end: Math.max(end, start + 300), text: joinWords(group) };
    })
    .filter((cue) => cue.text);
}

function srtTime(ms) {
  const v = Math.max(0, Math.round(ms));
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(v / 3600000))}:${pad(Math.floor(v / 60000) % 60)}:${pad(Math.floor(v / 1000) % 60)},${pad(v % 1000, 3)}`;
}

function cuesToSrt(cues) {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');
}

module.exports = { wordsToCues, cuesToSrt };
