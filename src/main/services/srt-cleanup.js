'use strict';

/**
 * srt-cleanup.js — Post-processing for extracted SRT subtitles.
 *
 * Pure (no Electron / no fs) so it can be unit-tested directly with node.
 * Opt-in cleanup operations, all off by default:
 *
 *   1. removeSpeakerTags — strip leading speaker-change markers ("&gt;&gt;", "&gt;&gt;&gt;")
 *      that Whisper emits when it thinks the speaker changed.
 *
 *   2. removeSDH (A안 / conservative) — drop a cue ONLY when its entire text is a
 *      sound/hearing-impaired description, e.g. [music playing], (applause), ♪♪.
 *      Mixed lines like "(sighs) I can't believe it" are kept untouched.
 *      Cue numbers are renumbered after any deletion.
 *
 *   3. removeVocalizations — strip held or repeated vocal sounds (ああああ, 아아아아, 啊啊啊啊, ahhh, а-а-а-а, آآآه) and
 *      drop cues left empty. The translator applies it to its input only; the source SRT keeps them.
 *
 * 1 and 2 are opt-in because the app intentionally translates real words inside
 * brackets/parentheses (see translator service isNonDialogue). Turning SDH
 * removal on is an explicit "I want sound descriptions gone" choice.
 */

// SDH(청각장애인용 자막) 키워드 화이트리스트. 이 키워드가 완전히 괄호로 감싸인
// "[music playing]", "(applause)" 같은 큐만 SDH로 보고 삭제한다.
// 괄호 안에 실제 대사((와!), (笑) 등)가 있으면 보존한다.
const SDH_KEYWORDS = [
  // 음악/효과음
  'music',
  'song',
  'melody',
  'theme',
  'jingle',
  'applause',
  'clapping',
  'clap',
  'cheering',
  'cheer',
  'laughter',
  'laugh',
  'laughing',
  'chuckles',
  'chuckling',
  'giggling',
  'giggles',
  'sobbing',
  'sob',
  'crying',
  'cries',
  'sigh',
  'sighs',
  'sighing',
  'groan',
  'groans',
  'groaning',
  'grunt',
  'grunts',
  'gasp',
  'gasps',
  'gasping',
  'scream',
  'screaming',
  'screams',
  'yell',
  'yelling',
  'shout',
  'shouting',
  'whisper',
  'whispering',
  'humming',
  'hums',
  'whistling',
  'whistles',
  'cough',
  'coughs',
  'coughing',
  'sneeze',
  'sneezes',
  'sneezing',
  'hiccup',
  'hiccups',
  'yawn',
  'yawns',
  'yawning',
  'sniffle',
  'sniffles',
  // 소리/효과
  'knock',
  'knocking',
  'doorbell',
  'ring',
  'ringing',
  'phone',
  'beep',
  'beeps',
  'beeping',
  'buzzer',
  'buzz',
  'alarm',
  'siren',
  'horn',
  'honk',
  'honking',
  'engine',
  'motor',
  'crash',
  'crashing',
  'boom',
  'explosion',
  'explosions',
  'thunder',
  'rain',
  'wind',
  'whoosh',
  'whooshing',
  'splash',
  'splashing',
  'water',
  'birds',
  'bird',
  'chirping',
  'chirps',
  'barking',
  'barks',
  'meow',
  'meowing',
  'roar',
  'roaring',
  'growl',
  'growling',
  'howl',
  'howling',
  'footsteps',
  'footstep',
  'steps',
  'static',
  'radio',
  'tv',
  'television',
  'crowd',
  'audience',
  'noise',
  'sound',
  'sounds',
  'sfx',
  'phone ringing',
  'doorbell rings',
  'music playing',
  'upbeat music',
  'dramatic music',
  'sad music',
  'soft music',
  'loud music',
  'rock music',
  'jazz music',
  'classical music',
  // 한국어 SDH
  '음악',
  '박수',
  '웃음',
  '환호',
  '노래',
  '효과음',
  '문소리',
  '노크',
  '벨',
  '종소리',
  '기침',
  '한숨',
  '비명',
  '발소리',
  '울음',
  '휘파람',
  '경적',
  '엔진',
  '천둥',
  '빗소리',
  '바람',
  '물소리',
  '새소리',
  '짖음',
  '고양이',
  '라디오',
  '티비',
  '방송',
  '소음',
  '소리',
  // 일본어 SDH
  '音楽',
  '拍手',
  '笑い',
  '泣き',
  'ため息',
  '咳',
  'くしゃみ',
  '悲鳴',
  '足音',
  'ベル',
  'ノック',
  '犬',
  '猫',
  '鳥',
  '雨',
  '風',
  '雷',
  '効果音',
  '音',
  '音楽が流れる',
];
// 유니코드 인식 단어 경계: \b 는 \w(ASCII) 기준이라 CJK 키워드(음악, 音楽 등)에선
// 경계가 성립하지 않아 매치가 불가능하다. 양쪽이 글자/숫자가 아닐 때만 매치한다.
const UNICODE_WORD_BOUNDARY = '(?<![\\p{L}\\p{N}])';
const SDH_KEYWORD_RE = new RegExp(
  `${UNICODE_WORD_BOUNDARY}(${SDH_KEYWORDS.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`,
  'iu'
);

// A cue counts as SDH-only when EVERY line is fully enclosed in a single bracket/paren
// group (no nested/unclosed brackets, no trailing text) AND the inner content matches
// the SDH keyword whitelist (or is pure notation like ♪♫). Mixed lines like
// "(grunting) Help me! (groans)" contain unclosed brackets + text, so they're kept.
function isSdhOnlyText(textLines) {
  const lines = textLines.map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return false;

  // Pure music notes: ♪ ♫ ♬ ♩ — 괄호 안이든 밖이든 기호뿐이면 SDH
  // (기호만 있는 줄은 번역 대상 대사가 아니므로 안전하게 제거한다)
  if (lines.every((l) => /^[♪♫♬♩]+$/.test(l.replace(/[\[\]()\s]/g, '')))) return true;

  // 모든 줄이 "여는 괄호 + 괄호 없는 내용 + 닫는 괄호"의 단일 그룹이어야 한다.
  // (grunting) Help me! (groans) 처럼 괄호 밖 텍스트/중첩 괄호가 있으면 대사로 본다.
  const innerParts = [];
  for (const l of lines) {
    const m = /^[\[\(]([^()\[\]]+)[\]\)]$/.exec(l);
    if (!m) return false;
    innerParts.push(m[1]);
  }

  // 내부 내용 전부가 SDH 키워드 화이트리스트와 매치돼야 SDH.
  // (와!), (笑) 같은 실제 대사 괄호는 키워드에 없으므로 보존된다.
  return innerParts.every((part) => SDH_KEYWORD_RE.test(part));
}

// A vocal run = maximal stretch of these kana (punctuation between them allowed). It is a held or repeated vocal sound, not
// dialogue, when it has >= 4 kana (ー/っ/〜 included) from <= 2 distinct letters: ああああ, あっあっ, はぁはぁ, んんん, えええー.
// Kana only occur in Japanese, so other languages never match.
const VOCAL_KANA = 'あぁんうぅえぇおぉはふぃーっ〜～';
const VOCAL_SEP = '、。，．,.!！?？…‥・ 　♡♥~';
// The run starts after the word: a letter other than these kana stays with its next kana (言ううう is a word, not a run).
const VOCAL_RUN_RE = new RegExp(
  `(?<!(?![${VOCAL_KANA}])\\p{L})[${VOCAL_KANA}](?:[${VOCAL_KANA}${VOCAL_SEP}]*[${VOCAL_KANA}])?[${VOCAL_SEP}]*`,
  'gu'
);
const VOCAL_SEP_RE = new RegExp(`[${VOCAL_SEP}\\s]`, 'g');
// Words made of the same kana: ええ (yes), うん/ううん/うーん (yeah/no), ふん/ふんふん (uh-huh).
const VOCAL_WORD_RE = /^(?:ええ|(?:うう?[ーっ〜～]*ん[ーっ〜～]*)+|(?:ふん)+)$/;

// after: the line text right after the run. A run glued to a following letter (no punctuation between) starts a
// word: お、お、おはよう, あ、あ、あの, えーっと.
function isVocalRun(run, after = '') {
  if (!VOCAL_SEP.includes(run.at(-1)) && /^\p{L}/u.test(after)) return false;
  const words = run.split(VOCAL_SEP_RE).filter(Boolean);
  if (words.every((word) => VOCAL_WORD_RE.test(word))) return false; // ええ、ええ / ううん、ううん / ふんふん
  const kana = words.join('');
  const letters = kana.replace(/[ーっ〜～]/g, '');
  if (kana.length < 4 || !letters.length || new Set(letters).size > 2) return false;
  if (/^[あうえ]?([はふへひ])\1+[ーっ〜～]*$/.test(kana)) return false; // laughs: あははは, うふふ
  return true;
}

// Hangul and Chinese: one letter is one syllable, judged like kana (>= 4 letters or holds from <= 2 distinct letters), or
// one letter held 4+ times (에어아아아아…). The run must not follow a letter: 좋아아아아 and 好啊啊啊啊 are held words.
const SYLLABLE_VOCAL = '아어오우으에하흐응음앙앗읏윽흣흑흡헉啊哦嗯呃哈唔喔嘤呜嗚噢';
const SYLLABLE_HOLD = '~～ー〜';
const OTHER_SEP = `${VOCAL_SEP.replace('~', '')}،؟\\-`;
const SYLLABLE_RUN_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])[${SYLLABLE_VOCAL}](?:[${SYLLABLE_VOCAL}${SYLLABLE_HOLD}${OTHER_SEP}]*[${SYLLABLE_VOCAL}${SYLLABLE_HOLD}])?[${OTHER_SEP}]*`,
  'gu'
);
const OTHER_SEP_RE = new RegExp(`[${OTHER_SEP}¡¿\\s]`, 'gu');
// A quoted run is a sound being named, not made: he just goes "아아아아".
const isQuoted = (before, after) => /["“'‘「『«]$/.test(before) && /^["”'’」』»]/.test(after);

function isSyllableVocalRun(run, after = '', before = '') {
  if (isQuoted(before, after)) return false;
  if (!run.at(-1).match(OTHER_SEP_RE) && /^[·・]?\p{L}/u.test(after)) return false; // 아아아아니: a stutter before a word
  const units = run.replace(OTHER_SEP_RE, '');
  const letters = units.replace(/[~～ー〜]/g, '');
  if (units.length < 4 || !letters.length || /^응+$/.test(letters)) return false; // 응응응: yeah yeah
  if (/^[아어으啊]?([하흐哈])\1+$/.test(letters)) return false; // laughs: 하하하, 아하하하, 哈哈哈
  return new Set(letters).size <= 2 || /(.)\1{3}/u.test(letters);
}

// Latin, Cyrillic and Arabic: a run of interjection words (ah, ooh, hmm, nn, ах, мм, آه) is vocal when it has 4+ words
// or a word of 4+ letters (ahhh, mmmm, аааа, آآآه). Hyphens separate (А-а-а-а), but a hyphen pair is a word (uh-huh).
const WORD_VOCAL = [
  '([aeouáéóúäöüőűаоуэ])(?:\\1+[hх]*|[hх]+)', // ah, aaah, oh, ooh, uh, eh, óó, ах, ох, ух, эх; not a, e, o (words)
  '[hх]([aeouáéóúäöüőűаоуэ])\\2+[hх]*|[hх][aeouаоуэ][hх]+', // haa, hoooo, хааа, hah, huh; not he, ha (words)
  '([aeouáéóúäöüőűаоуэ])(?:-\\3){3,}', // А-а-а-а
  '[hх]?[mм]+|n+', // m, mm, hmm, nn, м, хм
  '([آاأ])(?:\\4|ـ)*[هـ]*|م+', // آه, اه, آآآه, ممم; not ها, هااا (a question tag)
].join('|');
const WORD_END = "(?![\\p{L}\\p{M}\\p{N}'’])";
const WORD_RUN_RE = new RegExp(
  `(?<![\\p{L}\\p{M}\\p{N}'’$#]|[\\p{L}\\p{N}]-)[¡¿]*(?:(?:${WORD_VOCAL})${WORD_END}[${OTHER_SEP}¡¿]*)+`, // one copy: backreferences
  'giu'
);

function isWordVocalRun(run, after = '', before = '') {
  if (isQuoted(before, after)) return false;
  if (run.endsWith('-') && /^\p{L}/u.test(after)) return false; // A-a-a-a-and: a stutter before a word
  const tokens = run.split(/[^\p{L}\p{M}-]+/u).filter((token) => /\p{L}/u.test(token));
  if (tokens.every((token) => /^[^-]+-[^-]+$/.test(token))) return false; // uh-huh, mm-hmm, uh-oh
  const words = run
    .toLowerCase()
    .replace(/ـ/g, '')
    .split(/[^\p{L}\p{M}]+/u)
    .filter(Boolean);
  const laugh = words.slice(/^[hхه]/.test(words[0]) ? 0 : 1);
  if (laugh.length >= 2 && laugh.every((word) => /^[hхه]/.test(word) && word.length <= 3)) return false; // hah heh, ah hah hah
  if (words.every((word) => word.length === 1)) {
    if (new Set(words).size > 1) return false; // spelled: O-M-A-N, C, O, N, N, O
    if (/^\s+$/.test(run.match(/[^\p{L}\p{M}]*$/u)[0]) && /^\p{Ll}/u.test(after)) return false; // У-у-у-у него: a stuttered word
  }
  return words.length >= 4 || words.some((word) => [...word].length >= 4);
}

const foldKatakana = (line) => line.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const VOCAL_RULES = [
  { re: VOCAL_RUN_RE, isVocal: isVocalRun, fold: foldKatakana },
  { re: SYLLABLE_RUN_RE, isVocal: isSyllableVocalRun, fold: (line) => line },
  { re: WORD_RUN_RE, isVocal: isWordVocalRun, fold: (line) => line },
];

// A held tail glued to the end of a word becomes the word plus '~' (言うううう -> 言う~, 좋아아아아 -> 좋아~, 好啊啊啊啊 -> 好啊~):
// one sound (or a small kana, ー) repeated, ー〜～~ included, 4+ times. The first sound stays as part of the word unless it
// only holds the word's last vowel: a small kana (好きぃぃぃぃ -> 好き~) or a Hangul vowel the syllable before ends in
// (그래애애애 -> 그래~), then 3+ are enough. The word's letter is no vocal sound itself, so ああああ and 하아아아 stay runs.
const HELD_HOLDS = '~～ー〜';
const HELD_TAIL_RE = new RegExp(
  `((?![${VOCAL_KANA}${SYLLABLE_VOCAL}])\\p{L})([あいうえおぁぃぅぇぉー아-잏${SYLLABLE_VOCAL.replace(/[가-힣哈]/g, '')}])(?:\\2|[${HELD_HOLDS}]){2,}(?![\\p{L}\\p{N}])`,
  'gu'
);
const hangulVowel = (c) => (/[가-힣]/.test(c) ? Math.floor((c.charCodeAt(0) - 0xac00) / 28) % 21 : -1);

function collapseHeldTails(line) {
  const folded = foldKatakana(line);
  let kept = '';
  let last = 0;
  for (const { 0: held, 1: word, 2: sound, index } of folded.matchAll(HELD_TAIL_RE)) {
    const syllable = sound.charCodeAt(0) - 0xac00;
    if (word === sound || (hangulVowel(sound) >= 0 && (syllable % 28 || Math.floor(syllable / 588) !== 11))) continue; // 아-잏: only 아, 애, 야… (initial ㅇ, no final)
    const carried = /[ぁぃぅぇぉ]/.test(sound) || (hangulVowel(sound) >= 0 && hangulVowel(sound) === hangulVowel(word));
    if ([...held].length - [...word].length < (carried ? 3 : 4)) continue;
    kept += line.slice(last, index + word.length + (carried ? 0 : 1)) + '~';
    last = index + held.length;
  }
  return kept + line.slice(last);
}

// Cue text with vocal runs removed ('' when nothing spoken is left); unchanged when it has none.
function stripVocalizations(text) {
  let found = false;
  const lines = text.split('\n').map((line) => {
    const collapsed = collapseHeldTails(line);
    if (collapsed !== line) found = true;
    line = collapsed;
    for (const { re, isVocal, fold } of VOCAL_RULES) {
      const folded = fold(line);
      let kept = '';
      let last = 0;
      for (const match of folded.matchAll(re)) {
        const run = match[0].replace(/[¡¿]+$/, ''); // ¡Ahhh! ¿Qué? keeps its ¿
        if (!isVocal(run, folded.slice(match.index + run.length), folded.slice(0, match.index))) continue;
        found = true;
        kept += line.slice(last, match.index);
        last = match.index + run.length;
      }
      line = kept + line.slice(last);
    }
    return line;
  });
  if (!found) return text;
  return lines
    .map((line) => line.replace(/^[、。，,\s]+/, '').replace(/[、，,\s]+$/, ''))
    .filter((line) => line.replace(VOCAL_SEP_RE, '').replace(OTHER_SEP_RE, '').replace(/^-+$/, '').length) // a lone speaker '-' is not speech
    .join('\n');
}

/**
 * @param {string} srtText  raw SRT file content
 * @param {{removeSpeakerTags?: boolean, removeSDH?: boolean, removeVocalizations?: boolean, speakerDashes?: boolean}} [opts]
 *   speakerDashes: the speaker-change '-' at the start of a cue is set aside while cleaning and put back.
 * @returns {string} cleaned SRT (or the original text when nothing applies)
 */
function applySrtCleanup(srtText, opts = {}) {
  const removeSpeakerTags = !!opts.removeSpeakerTags;
  const removeSDH = !!opts.removeSDH;
  const removeVocalizations = !!opts.removeVocalizations;
  let strippedVocalization = false;

  if (typeof srtText !== 'string' || (!removeSpeakerTags && !removeSDH && !removeVocalizations)) {
    return srtText;
  }

  const normalized = srtText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n[ \t]*\n/);

  const outCues = [];
  const outNonCueBlocks = []; // 헤더/푸터 등 비큐 블록은 원본 그대로 보존
  let sawAnyCue = false;

  for (const rawBlock of blocks) {
    if (!rawBlock.trim()) continue;

    const lines = rawBlock.split('\n');
    const tsIdx = lines.findIndex((l) => l.includes('-->'));
    if (tsIdx === -1) {
      // 큐가 아닌 블록(예: "WEBVTT" 헤더, 파일 푸터)은 삭제하지 않고 보존
      outNonCueBlocks.push(rawBlock);
      continue;
    }
    sawAnyCue = true;
    const timeLine = lines[tsIdx].trim();
    let textLines = lines.slice(tsIdx + 1);
    // "->> text" keeps its '-', and "-[music]" / "-♪" are still recognised as SDH.
    const dash = opts.speakerDashes ? /^-\s*/.exec(textLines[0] || '')?.[0] || '' : '';
    if (dash) textLines[0] = textLines[0].slice(dash.length);

    if (removeSpeakerTags) {
      // strip leading ">>" / ">>>" (optionally after a leading "- ")
      textLines = textLines.map((l) => l.replace(/^(\s*-\s*)?>{2,}\s*/, ''));
    }

    // drop trailing blank lines introduced by stripping
    while (textLines.length && textLines[textLines.length - 1].trim() === '') {
      textLines.pop();
    }

    if (removeVocalizations) {
      const text = textLines.join('\n');
      const spoken = stripVocalizations(text);
      if (spoken !== text) {
        strippedVocalization = true;
        textLines = spoken ? spoken.split('\n') : [];
      }
    }

    // a cue with no remaining text (e.g. a lone ">>") is dropped
    if (textLines.every((l) => l.trim() === '')) {
      continue;
    }

    if (removeSDH && isSdhOnlyText(textLines)) {
      continue; // A안: drop the whole SDH-only cue
    }

    if (dash) {
      const first = textLines.findIndex((l) => l.trim());
      textLines[first] = dash + textLines[first];
    }
    outCues.push({ timeLine, textLines });
  }

  // If we couldn't parse a single cue, never destroy the file — return as-is.
  if (!sawAnyCue) return srtText;
  // A file without vocal runs keeps its original numbering and layout.
  if (removeVocalizations && !strippedVocalization && !removeSpeakerTags && !removeSDH) return srtText;

  // 비큐 블록(헤더/푸터)은 원본 그대로, 큐는 재번호를 매겨 재조립한다.
  const rebuiltBlocks = [];
  let cueIdx = 0;
  for (const rawBlock of blocks) {
    if (!rawBlock.trim()) continue;
    const lines = rawBlock.split('\n');
    const tsIdx = lines.findIndex((l) => l.includes('-->'));
    if (tsIdx === -1) {
      rebuiltBlocks.push(rawBlock);
      continue;
    }
    const kept = outCues[cueIdx];
    if (!kept) continue;
    cueIdx++;
    rebuiltBlocks.push(`${cueIdx}\n${kept.timeLine}\n${kept.textLines.join('\n')}`);
  }

  const rebuilt = rebuiltBlocks.join('\n\n');

  return rebuilt ? rebuilt + '\n' : '';
}

// ── Display line wrapping ─────────────────────────────────────────────────
// naturalSegmentation 전사는 절·문장 단위의 긴 세그먼트를 만든다(번역 품질↑).
// 단점은 화면에 한 줄이 너무 길게 나오는 것. wrapCuesForDisplay는 큐(번호+
// 타임스탬프) 구조와 텍스트 내용은 그대로 두고, 각 큐의 텍스트만 가독성 있는
// 길이로 여러 줄로 감싼다. 텍스트를 삭제하지 않으며, SRT 파싱 실패 시 원본을
// 그대로 반환한다(파일 파괴 방지). 번역 단계는 큐 단위(완결 문장)를 읽으므로
// 이 줄바꿈이 번역 품질에 영향을 주지 않는다.
function wrapTextToLines(text, maxLen) {
  const t = String(text).replace(/\s+/g, ' ').trim();
  if (!t) return [];
  if (t.length <= maxLen) return [t];

  const lines = [];
  if (/\s/.test(t)) {
    // 단어 경계 기준 줄바꿈 (라틴/혼합 텍스트)
    let cur = '';
    for (const word of t.split(' ')) {
      if (cur === '') {
        cur = word;
      } else if ((cur + ' ' + word).length <= maxLen) {
        cur += ' ' + word;
      } else {
        lines.push(cur);
        cur = word;
      }
      // maxLen보다 긴 단일 단어(URL 등)는 강제 분할
      while (cur.length > maxLen) {
        lines.push(cur.slice(0, maxLen));
        cur = cur.slice(maxLen);
      }
    }
    if (cur) lines.push(cur);
  } else {
    // 공백 없는 텍스트(CJK 등)는 글자 수로 강제 분할
    for (let k = 0; k < t.length; k += maxLen) lines.push(t.slice(k, k + maxLen));
  }
  return lines;
}

/**
 * @param {string} srtText  raw SRT file content
 * @param {{maxLineLen?: number}} [opts]  maxLineLen 기본 42자(자막 표준)
 * @returns {string} 줄바꿈이 적용된 SRT (파싱 실패 시 원본)
 */
function wrapCuesForDisplay(srtText, opts = {}) {
  const maxLineLen = opts.maxLineLen || 42;
  if (typeof srtText !== 'string' || !srtText.trim()) return srtText;

  const normalized = srtText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n[ \t]*\n/);

  const out = [];
  let sawAnyCue = false;

  for (const rawBlock of blocks) {
    if (!rawBlock.trim()) continue;
    const lines = rawBlock.split('\n');
    const tsIdx = lines.findIndex((l) => l.includes('-->'));
    if (tsIdx === -1) {
      out.push(rawBlock); // 큐가 아니면 그대로 보존
      continue;
    }
    sawAnyCue = true;
    const head = lines.slice(0, tsIdx + 1); // 번호 + 타임스탬프 줄
    const joined = lines
      .slice(tsIdx + 1)
      .join(' ')
      .trim();
    if (!joined) {
      out.push(head.join('\n'));
      continue;
    }
    out.push(head.concat(wrapTextToLines(joined, maxLineLen)).join('\n'));
  }

  // 단 하나의 큐도 파싱 못 했으면 절대 원본을 망가뜨리지 않는다.
  if (!sawAnyCue) return srtText;
  return out.join('\n\n') + '\n';
}

// ── Sync engine (Faster-Whisper-XXL) spaces inside Japanese/Chinese words ──
// --standard_asia는 낱말 중간에서도 16자마다 줄을 바꾸고("インタビ\nューを撮"), --sentence는 세그먼트를 이은 자리와 큐를 나눈
// 자리에 공백을 넣는다("舐 められる", "手 ですよ"). 앱은 큐의 줄을 공백으로 이어 붙이므로(wrapCuesForDisplay) 둘 다 낱말 안의
// 공백이 된다. 일본어·중국어는 띄어 쓰지 않으므로 한자·가나·그 문장부호(、。「」ー)
// 사이의 공백과 줄바꿈만 없앤다. 라틴 문자·숫자 옆과 ASCII 문장부호 뒤("ですか? すいません")의 공백은 그대로 둔다.
const CJK_INNER_SPACE_RE =
  /(?<=[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}])[ \t\u3000\n]+(?=[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}])/gu;

/**
 * @param {string} srtText  싱크 엔진이 쓴 SRT
 * @param {string} [language]  추출 언어. 'ja'/'zh'만 고친다. 'auto'(또는 없음)는 한글이 없는 결과만 고친다(한국어 한자 병기 보호).
 * @returns {string} 큐 글의 한자·가나 사이 공백/줄바꿈을 없앤 SRT. 번호·시각 줄은 그대로. 없앨 것이 없으면 원본 그대로.
 */
function removeCjkInnerSpaces(srtText, language) {
  if (typeof srtText !== 'string') return srtText;
  const auto = !language || language === 'auto';
  if (language !== 'ja' && language !== 'zh' && !(auto && !/\p{Script=Hangul}/u.test(srtText))) return srtText;
  let removed = false;
  const blocks = srtText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split(/\n[ \t]*\n/)
    .filter((block) => block.trim())
    .map((block) => {
      const lines = block.replace(/\n+$/, '').split('\n');
      const tsIdx = lines.findIndex((l) => l.includes('-->'));
      if (tsIdx === -1) return block;
      const text = lines
        .slice(tsIdx + 1)
        .join('\n')
        .replace(CJK_INNER_SPACE_RE, () => {
          removed = true;
          return '';
        });
      return lines
        .slice(0, tsIdx + 1)
        .concat(text)
        .join('\n');
    });
  return removed ? blocks.join('\n\n') + '\n' : srtText;
}

// ── Trailing sentence period in Korean/Japanese/Chinese subtitles ──────────
// 한국어·일본어·중국어 자막은 줄 끝에 마침표를 찍지 않지만 whisper는 문장 끝에 '.'/'。'를 붙인다.
// 그래서 큐 각 줄 끝의 마침표 하나만 뺀다(화자 '-' 줄은 따로 한 말이다).
// '...', '…', '?', '!', 줄 안의 마침표, 숫자 뒤 마침표('3.')는 그대로 둔다.
const TRAILING_PERIOD_LANGUAGES = new Set(['ko', 'ja', 'zh']);

/**
 * @param {string} srtText  SRT
 * @param {string|null} [language]  자막 글의 언어(받아쓰기 언어 또는 번역 대상 언어). 'ko'/'ja'/'zh'만 고친다.
 * @returns {string} 큐 각 줄 끝의 '.'/'。'/'．' 하나를 뺀 SRT. 번호·시각 줄은 그대로. 뺄 것이 없으면 원본 그대로.
 */
function removeTrailingPeriods(srtText, language) {
  if (typeof srtText !== 'string' || !TRAILING_PERIOD_LANGUAGES.has(String(language || '').toLowerCase()))
    return srtText;
  let removed = false;
  const blocks = srtText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split(/\n[ \t]*\n/)
    .filter((block) => block.trim())
    .map((block) => {
      const lines = block.replace(/\n+$/, '').split('\n');
      const tsIdx = lines.findIndex((l) => l.includes('-->'));
      if (tsIdx === -1) return block;
      for (let i = tsIdx + 1; i < lines.length; i++) {
        const trimmed = lines[i].replace(/[ \t]+$/, '');
        if (!/(?<![.…。．\d])[.。．]$/u.test(trimmed) || !trimmed.slice(0, -1).trim()) continue;
        removed = true;
        lines[i] = trimmed.slice(0, -1);
      }
      return lines.join('\n');
    });
  return removed ? blocks.join('\n\n') + '\n' : srtText;
}

// ── Long-cue duration splitting ──────────────────────────────────────────
// 긴 문장(자연 문장 단위 전사)은 한 큐가 화면에 오래(8초+) 머문다. maxDurationSec를 넘기는
// 큐는 글자량 비례로 시간을 나눠 여러 큐로 쪼개다(많이 말한 부분 = 더 긴 시간). 완벽한
// 단어 타임스탬프는 아니지만(균일 발화속도 가정), "짧게 말하면 짧게 / 길게 말하면 길게"
// 의 근사값으로 충분하다. 번역 출력(사용자가 보는 _ko.srt)에만 적용 — 원본은 번역기가
// 완결 문장으로 읽어야 하므로 쪼개지 않는다.
function _msToSrtTime(ms) {
  ms = Math.max(0, Math.round(ms));
  const h = Math.floor(ms / 3600000);
  ms -= h * 3600000;
  const mn = Math.floor(ms / 60000);
  ms -= mn * 60000;
  const s = Math.floor(ms / 1000);
  ms -= s * 1000;
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `${p(h)}:${p(mn)}:${p(s)},${p(ms, 3)}`;
}

// ── Whisper JSON (-ojf) → speech-tight SRT ───────────────────────────────
// 문제: whisper.cpp를 VAD와 함께 돌리면, 무음을 빼고 전사한 뒤 타임라인에 되매핑하는
// 과정에서 무음 경계에 걸친 세그먼트의 끝 시각이 그 빈 구간만큼 늘어난다. 그래서 짧은 한 마디가
// 수십 초 화면에 박혀 있고 싱크가 안 맞는다.
//
// 주의: -ojf JSON의 토큰 offsets는 VAD 압축 타임라인(세그먼트 내부/누적)이라 원본 시각으로
// 복원할 수 없다. 원본 시각으로 믿을 수 있는 건 세그먼트 from/to뿐이고, 늘어난 끝만 문제다.
//
// 해결: 세그먼트 시작은 그대로 쓰고, 길이만 텍스트 분량에 비례한 상한으로 캅한다.
// 일반 대사는 원본 길이 그대로(공식 자막과 일치), 늘어진 것만 자연스러운 읽기 시간으로 줄어들어
// 말할 때만 뜨고 무음엔 사라진다(영화 자막처럼).
//
// 시작도 틀린다: VAD를 쓰면 세그먼트 시작이 거의 항상 직전 세그먼트 끝과 같아서 앞 대사 끝이나 그 뒤 무음에 놓인다.
// whisper가 stderr에 찍는 VAD 구간(원본 시각)이 있으면 시작이 무음 또는 VAD 구간의 마지막 0.5초에
// 있을 때 다음 VAD 구간 시작으로, 끝이 무음에 있으면 직전 VAD 구간 끝으로 옮긴다.
// 단, 시작이 VAD 구간 첫 0.1초 안이면 그 구간이 이 큐의 첫 단어다.
const VAD_TAIL_MS = 500;
const VAD_ONSET_MS = 100;
// whisper.cpp는 VAD 구간을 무음 없이 이어 붙여 전사하므로, 세그먼트가 이만큼 긴 무음 앞뒤 말을 함께 담을 수 있다.
// 무음 뒤 말이 더 길다고 무조건 옮기면 앞이 맞는 큐가 늦게 뜨므로, 그런 큐(longGapCues)는 무음으로 나뉜 말 묶음을
// 따로 받아써서(transcription.js) 큐 글과 맞는 묶음에서 시작한다.
const VAD_LONG_GAP_MS = 10000;
// 받아쓰기(조각)의 첫 세그먼트는 시작 시각이 창 시작(0.00)으로 정해져 첫 낱말 시각이 소리와 무관하다. 그 시작이 첫 VAD 구간
// (남은 길이 1.5초 이하)에 있고 2~10초 무음 뒤에 세그먼트의 말이 이어지면 그 짧은 구간은 다른 소리로 보고 무음 뒤에서 시작한다.
// 첫 세그먼트가 아닌 큐에는 쓰지 않는다: 그 큐에서는 앞 짧은 구간의 말이 맞는 경우가 많아 무음 길이나 말 빠르기로 가를 수 없었다.
const VAD_SHORT_LEAD_MS = 1500;
const VAD_LEAD_GAP_MS = 2000;

// whisper.cpp stderr의 "VAD segment N: start = 12.34, end = 15.67" 줄 → [{start, end}] (ms)
function vadSegmentsFromWhisperLog(logText) {
  return [...String(logText || '').matchAll(/VAD segment \d+: start = ([\d.]+), end = ([\d.]+)/g)].map((m) => ({
    start: Math.round(parseFloat(m[1]) * 1000),
    end: Math.round(parseFloat(m[2]) * 1000),
  }));
}

function _snapToVad(start, end, vad) {
  const inside = vad.find((v) => v.start <= start && start < v.end);
  if (!inside || (inside.end - start < VAD_TAIL_MS && start - inside.start >= VAD_ONSET_MS)) {
    const next = vad.find((v) => v.start >= start);
    if (next && next.start < end) start = next.start;
  }
  if (!vad.some((v) => v.start <= end && end <= v.end)) {
    const prev = vad.filter((v) => v.end < end).pop();
    if (prev && prev.end > start) end = prev.end;
  }
  return [start, end];
}

// 받아쓰기 첫 세그먼트의 시작(_snapToVad 뒤)이 첫 VAD 구간의 마지막 VAD_SHORT_LEAD_MS 안에 있고 다음 VAD 구간이
// VAD_LEAD_GAP_MS~VAD_LONG_GAP_MS 뒤, 세그먼트 끝 전에 시작하면 그 시작(ms). 아니면 null.
function _firstSegmentLeadSkip(start, end, vad) {
  const lead = vad[0];
  const next = vad[1];
  if (!lead || !next || start < lead.start || start >= lead.end || lead.end - start > VAD_SHORT_LEAD_MS) return null;
  const gap = next.start - lead.end;
  return next.start < end && gap >= VAD_LEAD_GAP_MS && gap < VAD_LONG_GAP_MS ? next.start : null;
}

// [start, end]가 긴 무음을 건너고 첫 긴 무음 뒤 말이 앞보다 길면, 긴 무음으로 나뉜 말 묶음 [{start, end}]. 아니면 null.
function _longGapGroups(start, end, vad) {
  const groups = [];
  for (const v of vad.filter((x) => x.end > start && x.start < end)) {
    const s = Math.max(v.start, start);
    const e = Math.min(v.end, end);
    const last = groups[groups.length - 1];
    if (last && s - last.end < VAD_LONG_GAP_MS) {
      last.end = e;
      last.speech += e - s;
    } else groups.push({ start: s, end: e, speech: e - s });
  }
  const after = groups.slice(1).reduce((sum, g) => sum + g.speech, 0);
  return groups.length > 1 && after > groups[0].speech
    ? groups.map(({ start: s, end: e }) => ({ start: s, end: e }))
    : null;
}

/**
 * 긴 무음을 건너 뒤쪽 말이 더 긴 whisper 세그먼트들. 묶음별 받아쓰기로 어느 묶음의 말인지 확인할 대상이다.
 * @returns {{index:number, text:string, groups:{start:number,end:number}[]}[]} index: transcription 배열 위치, ms
 */
function longGapCues(jsonText, vadSegments) {
  let segs;
  try {
    segs = JSON.parse(jsonText).transcription;
  } catch (_e) {
    return [];
  }
  if (!Array.isArray(segs) || !vadSegments || !vadSegments.length) return [];
  const cues = [];
  segs.forEach((s, index) => {
    const text = String((s && s.text) || '').trim();
    const o = (s && s.offsets) || {};
    if (!text || typeof o.from !== 'number' || typeof o.to !== 'number' || o.to <= o.from) return;
    const [start, end] = _snapToVad(o.from, o.to, vadSegments);
    const groups = _longGapGroups(start, end, vadSegments);
    if (groups) cues.push({ index, text, groups });
  });
  return cues;
}

// 글자 2개씩 묶어 line의 몇 할이 heard에 들어 있는지(0~1). 문장부호·공백은 뺀다.
function _bigramCover(line, heard) {
  const grams = (t) => {
    const s = String(t).replace(/[^\p{L}\p{N}]/gu, '');
    const out = [];
    for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
    return out.length ? out : s ? [s] : [];
  };
  const pool = new Map();
  for (const g of grams(heard)) pool.set(g, (pool.get(g) || 0) + 1);
  const want = grams(line);
  let hit = 0;
  for (const g of want) if (pool.get(g) > 0) (hit++, pool.set(g, pool.get(g) - 1));
  return want.length ? hit / want.length : 0;
}

// 묶음별로 따로 받아쓴 글(heardByGroup) 중 큐 글과 가장 잘 맞는 묶음 번호. 첫 묶음보다 0.2 넘게 더 맞아야 옮긴다(아니면 0).
// 대부분 뒤 묶음이 맞지만, 차이가 작으면 앞 묶음이 맞는 경우가 있다.
function pickLongGapGroup(text, heardByGroup) {
  const cover = heardByGroup.map((heard) => _bigramCover(text, heard || ''));
  let best = 0;
  cover.forEach((c, k) => {
    if (c > cover[best]) best = k;
  });
  return cover[best] - cover[0] > 0.2 ? best : 0;
}

// whisper.cpp는 30초 창을 받아쓰다가 글 뒤에 시각 토큰 하나만 내고 끝내면 그 창의 나머지에는 말이 없다고 보고 건너뛴다
// (whisper.cpp 'single timestamp ending - skip entire chunk'). VAD로 무음을 뺀 입력은 창 전체가 말이라 그만큼 말이 사라진다
// 어느 창에서 생길지는 30분 조각을 자른 자리에 따라 달라진다.
// 그래서 세그먼트 사이에 말이 이만큼 넘게 남은 곳(skippedSpeech)은 그 구간만 잘라 다시 받아쓴다(transcription.js).
const SKIPPED_SPEECH_MIN_MS = 3000;

/**
 * whisper 세그먼트가 걸치지 않은 채 VAD 말이 SKIPPED_SPEECH_MIN_MS 넘게 남은 곳들. 세그먼트가 하나도 없으면 빈 배열.
 * @returns {{start:number, end:number, speech:number}[]} ms. start~end: 그 사이 첫 말 시작~마지막 말 끝, speech: 말 길이 합
 */
function skippedSpeech(jsonText, vadSegments) {
  let segs;
  try {
    segs = JSON.parse(jsonText).transcription;
  } catch (_e) {
    return [];
  }
  if (!Array.isArray(segs) || !vadSegments || !vadSegments.length) return [];
  const heard = segs
    .filter((s) => s && String(s.text || '').trim() && s.offsets && s.offsets.to > s.offsets.from)
    .map((s) => s.offsets)
    .sort((a, b) => a.from - b.from);
  if (!heard.length) return [];
  const skipped = [];
  let from = 0;
  for (const seg of [...heard, { from: Infinity, to: Infinity }]) {
    const speech = vadSegments
      .map((v) => ({ start: Math.max(v.start, from), end: Math.min(v.end, seg.from) }))
      .filter((v) => v.end > v.start);
    const total = speech.reduce((sum, v) => sum + v.end - v.start, 0);
    if (total >= SKIPPED_SPEECH_MIN_MS)
      skipped.push({ start: speech[0].start, end: speech[speech.length - 1].end, speech: total });
    from = Math.max(from, seg.to);
  }
  return skipped;
}

// 본 VAD(Silero v5.1.2)는 작거나 잡음·음악에 묻힌 말을 말이 아니라고 보고 whisper에 아예 넘기지 않는다
// v6.2.0은 그 말을 듣지만 v5가 듣는 줄을 놓치기도 해서 본 VAD로 바꿀 수는 없다. 그래서 두 번째 VAD(v6.2.0)가
// 말이라고 하고 본 VAD는 뺀 구간(missedSpeechStretches)만 따로 받아써(transcription.js missedSpeechChecker) 끼운다.
// 이보다 짧은 구간은 본 VAD 구간 끝이 조금 늘어난 것이 대부분이라(말 조각) 받지 않고, 처리 시간도 덜 늘어난다.
const MISSED_SPEECH_MIN_MS = 1500;

/**
 * secondVad가 말이라고 하고 mainVad는 말이 아니라고 한 구간 중 MISSED_SPEECH_MIN_MS 이상인 것. 둘 다 [{start, end}] ms.
 * @returns {{start:number, end:number}[]} ms, 시간순
 */
function missedSpeechStretches(mainVad, secondVad) {
  const main = [...(mainVad || [])].sort((a, b) => a.start - b.start);
  const out = [];
  for (const v of [...(secondVad || [])].sort((a, b) => a.start - b.start)) {
    let cur = v.start;
    for (const m of main) {
      if (m.end <= cur || m.start >= v.end) continue;
      if (m.start > cur) out.push({ start: cur, end: m.start });
      cur = Math.max(cur, m.end);
    }
    if (cur < v.end) out.push({ start: cur, end: v.end });
  }
  return out.filter((s) => s.end - s.start >= MISSED_SPEECH_MIN_MS);
}

// 말이 없는 소리에서 whisper가 지어내는 대표 문구(영상 끝 인사·자막 제작자 표기). 빠진 말로 되찾은 큐에만 쓴다.
const HALLUCINATION_PHRASES = [
  '시청해주셔서감사합니다',
  '시청해주셔서고맙습니다',
  '구독과좋아요',
  '다음영상에서만나요',
  '한글자막by',
  '자막제공',
  '뉴스스토리였습니다',
  'mbc뉴스',
  'ご視聴ありがとうございました',
  'チャンネル登録',
  'ご清聴ありがとうございました',
  'thankyouforwatching',
  'thanksforwatching',
  'subtitlesby',
  'amaraorg',
  '请不吝点赞',
  '字幕由',
];

/**
 * 빠진 말로 되찾은 큐를 버릴지: 지어낸 대표 문구가 들어 있거나, 같은 1~6글자가 4번 넘게 이어지거나(반복 루프),
 * 이미 근처 큐(nearbyText)에 있는 글이 대부분(글자쌍 80% 이상)이면 버린다.
 */
function isUnreliableRecoveredText(text, nearbyText = '') {
  const s = String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
  if (!s) return true;
  if (HALLUCINATION_PHRASES.some((p) => s.includes(p))) return true;
  if (/(.{1,6}?)\1{4,}/u.test(s)) return true;
  return _bigramCover(s, nearbyText) >= 0.8;
}

// ── Natural cue splitting (whisper.cpp -ojf token times) ───────────────────
// whisper.cpp 세그먼트는 여러 문장, 여러 초를 한 큐에 담는다. 싱크 엔진처럼
// 문장 끝과 쉼에서 나누려고 토큰 시각으로 자를 자리를 고르고, 시각은 VAD 무음 가장자리를 쓴다(토큰 시각은 거칠다: 세그먼트 끝
// 토큰들이 끝 시각에 몰린다). 글은 바꾸지 않고 낱말(어절) 안에서는 자르지 않는다. 토큰을 이은 글이 세그먼트 글과 다르면 그대로 둔다.
// 기준값: 싱크 엔진(일본어 최대 32자, p99 22자, 6.54초), 한국어 사람 자막(p99 30자), 띄어 쓰는 언어는 앱 줄 너비 42자 2줄.
const NATURAL_SPLIT = {
  maxMs: 6500,
  pauseMs: 400, // 낱말 사이 VAD 무음이 이만큼이면 자른다
  clausePauseMs: 200, // 쉼표 뒤에는 이만큼이면 된다
  minMs: 600, // 이보다 짧은 조각은 옆 조각과 합친다(사이 무음이 minAloneGapMs 이상이면 두고)
  minAloneGapMs: 1000,
  firstPieceMs: 1000, // 세그먼트 첫 토큰들은 앞 세그먼트 끝에서 시각이 매겨진다: 말 1초 전에는 쉼으로 자르지 않는다
  brokenMs: 300,
  collapsedMs: 50,
  msPerChar: 120, // 쉼이 아닌 곳을 자를 때 글자당 최소 시간(최대 minMs)
  gapMatchMs: 600, // VAD 무음은 이 거리(처리 타임라인) 안의 가장 가까운 낱말 경계에 붙는다
};
const NEVER = /(?!)/u;
const _noSpaceCount = (t) => String(t).replace(/\s/g, '').length;
const _stripCloser = (t) => String(t).replace(/["'”’)\]]+$/u, '');
const HIRA = /\p{Script=Hiragana}/u;
const KATA = /[\p{Script=Katakana}ー]/u;
const HAN = /\p{Script=Han}/u;
// 앞 낱말에 붙는 일본어 조사, 조동사: 큐를 이것으로 시작하지 않는다.
const JA_ATTACHED = new Set(
  'に を が は で と へ も や の ね よ か な わ ぞ さ ない ます です た だ て れ られ せ させ たい ちゃう じゃ ん って っていう けど から'.split(
    ' '
  )
);

// 띄어 쓰지 않는 글(일본어, 중국어): Intl.Segmenter 낱말 경계. 일본어는 조사 앞, 한자/가타카나 연속, 한자+오쿠리가나, お/ご 뒤는 뺀다.
function _cjkCutOffsets(text, script) {
  const words = [...script.segmenter.segment(text)];
  const ok = new Set();
  for (let i = 1; i < words.length; i++) {
    const prev = words[i - 1].segment;
    const next = words[i].segment;
    // 닫는 괄호·따옴표와 。！？ 같은 문장부호는 문장 끝 뒤에 따로 와도 앞 낱말에 붙는다(큐를 」이나 ！로 시작하지 않는다).
    if (/^[\p{Pe}\p{Pf}\p{Po}]/u.test(next)) continue;
    if (/^\s/.test(next) || script.sentenceEnd.test(prev) || script.clauseEnd.test(prev)) {
      ok.add(words[i].index);
      continue;
    }
    if (/^[\p{P}\p{S}]/u.test(next)) continue; // 문장부호는 앞 낱말에 붙는다
    if (script.lang === 'ja') {
      if (
        JA_ATTACHED.has(next) ||
        /^[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョーん]/u.test(next) ||
        /^[おご]$/u.test(prev)
      )
        continue;
      const x = prev.slice(-1);
      const y = next.charAt(0);
      if ((KATA.test(x) && KATA.test(y)) || (HAN.test(x) && (HAN.test(y) || HIRA.test(y)))) continue;
    }
    ok.add(words[i].index);
  }
  return ok;
}

// 띄어 쓰는 글(한국어와 라틴, 키릴, 아랍 문자 등): 공백 앞에서만. 낱말(어절) 안에서는 자르지 않는다.
// NBSP와 U+202F는 끊지 않는 공백이고, 숫자 사이 공백은 자릿수 묶음이다('10 000', '3 500 zł').
function _spaceCutOffsets(text) {
  const ok = new Set();
  const breaking = (c) => /\s/u.test(c) && c !== ' ' && c !== ' ';
  for (let i = 1; i < text.length; i++) {
    if (!breaking(text[i]) || /\s/u.test(text[i - 1])) continue;
    if (/\d/u.test(text[i - 1]) && /^\s+\d/u.test(text.slice(i))) continue;
    ok.add(i);
  }
  return ok;
}

const _cjkScript = (lang, finalEnd, particleEnd) => ({
  lang,
  joiner: '',
  segmenter: new Intl.Segmenter(lang, { granularity: 'word' }),
  size: _noSpaceCount,
  maxChars: 32,
  softChars: 22,
  tooLong: (t) => _noSpaceCount(t) > 32,
  sentenceEnd: /[。？！?!][\p{Pe}\p{Pf}"']*$/u, // 'そうです。」'도 문장 끝
  clauseEnd: /[、，,…]$/u,
  finalEnd,
  particleEnd,
  cutOffsets(text) {
    return _cjkCutOffsets(text, this);
  },
});
// 띄어 쓰는 언어: '.'은 문장 끝, '..', '...', '…'은 말을 흐리는 것(쉼표와 같이 본다).
// abbreviation: 이름 앞 줄임말과 머리글자의 '.'은 문장 끝이 아니다.
const _spacedScript = (lang, { maxChars, softChars, tooLong, finalEnd, particleEnd, abbreviation = NEVER }) => ({
  lang,
  joiner: ' ',
  size: lang === 'ko' ? _noSpaceCount : (t) => String(t).replace(/\s+/g, ' ').trim().length,
  maxChars,
  softChars,
  tooLong,
  sentenceEnd: {
    test: (t) => {
      const s = _stripCloser(t);
      return /[?!？！。؟।]$/u.test(s) || (/\.$/u.test(s) && !/\.\.$/u.test(s) && !abbreviation.test(s));
    },
  },
  clauseEnd: { test: (t) => /([,，、;；:…،]|\.\.)$/u.test(_stripCloser(t)) },
  finalEnd,
  particleEnd,
  cutOffsets: _spaceCutOffsets,
});
const NATURAL_SPLIT_SCRIPTS = {
  ja: _cjkScript(
    'ja',
    /(ます|です|でした|ました|ません|ないです|よね|だよ|だね|かな|けど|から|ね|よ|か|の|わ|な|って|ちゃう|した|った|だ)$/u,
    /[はがをにでともねよかてなへやし]$/u
  ),
  zh: _cjkScript('zh', /[吗呢吧啊呀嘛]$/u, /[的地得了着过]$/u),
  // 한국어: 사람 자막 p90/p99/최대 23/30/36자(공백 빼고), 싱크 최대 27자. 문장부호가 없을 때는 종결 어미로 문장 끝을 본다.
  ko: _spacedScript('ko', {
    maxChars: 30,
    softChars: 20,
    tooLong: (t) => _noSpaceCount(t) > 30,
    finalEnd: /(다|요|죠|까|네|지|야|래|자|냐|니|군|걸|게|거든|잖아)$/u,
    particleEnd:
      /(은|는|이|가|을|를|에|에서|에게|한테|도|만|로|으로|와|과|랑|하고|고|서|면|며|데|지만|니까|는데|든지|라도)$/u,
  }),
  // 그 밖의 띄어 쓰는 언어: 번역 출력과 같은 줄 너비(wrapCuesForDisplay 42자)로 2줄을 넘지 않게.
  words: _spacedScript('words', {
    maxChars: 84,
    softChars: 42,
    tooLong: (t) => wrapTextToLines(t, 42).length > 2,
    finalEnd: NEVER,
    particleEnd: NEVER,
    abbreviation: /(?:^|\s)(?:\p{Lu}|\p{L}\.\p{L}|Mr|Mrs|Ms|Dr|Prof|Sr|Sra|Jr|St|vs)\.$/u,
  }),
};

// whisper가 알려 준 언어 코드 → 나누기 규칙. 모르면 띄어 쓰기 규칙(공백이 없는 글은 자를 곳이 없어 그대로 남는다).
function _splitScript(language) {
  const lang = String(language || '').toLowerCase();
  if (lang === 'ja') return NATURAL_SPLIT_SCRIPTS.ja;
  if (lang === 'zh' || lang === 'yue') return NATURAL_SPLIT_SCRIPTS.zh;
  if (lang === 'ko') return NATURAL_SPLIT_SCRIPTS.ko;
  return NATURAL_SPLIT_SCRIPTS.words;
}

// -ojf 토큰 시각은 VAD로 이어 붙인 처리 타임라인이다(whisper.cpp는 세그먼트 시각만 원본으로 되돌린다). whisper.cpp는 VAD 구간마다
// 그 소리와 뒤 0.1초(마지막 구간 제외), 그리고 0.1초 무음을 붙인다(src/whisper.cpp whisper_vad). 그 배치를 되만든다: [{os, oe, vs, ve}] ms.
function _vadTimeMap(vadSegments) {
  const map = [];
  let offset = 0;
  vadSegments.forEach((v, i) => {
    const len = v.end - v.start;
    map.push({ os: v.start, oe: v.end, vs: offset, ve: offset + len });
    offset += len + (i < vadSegments.length - 1 ? 200 : 0);
  });
  return map;
}

function _toOriginal(t, map) {
  if (t <= map[0].vs) return map[0].os;
  if (t >= map[map.length - 1].ve) return map[map.length - 1].oe;
  for (let i = 0; i < map.length; i++) {
    const s = map[i];
    if (t >= s.vs && t <= s.ve) return s.ve > s.vs ? s.os + ((t - s.vs) * (s.oe - s.os)) / (s.ve - s.vs) : s.os;
    const n = map[i + 1];
    if (n && t > s.ve && t < n.vs) return t <= (s.ve + n.vs) / 2 ? s.oe : n.os;
  }
  return t;
}

function _boundaryScore(prevText, script) {
  if (script.sentenceEnd.test(prevText)) return 4;
  if (script.clauseEnd.test(prevText)) return 3;
  if (script.finalEnd.test(prevText)) return 2;
  if (script.particleEnd.test(prevText)) return 1;
  return 0.5;
}

// 조각 [a, b](토큰 번호)의 VAD 무음 자리: k(toks[k]와 toks[k+1] 사이) → {gapMs, end, start}. 무음은 처리 타임라인에서
// 가장 가까운 자를 수 있는 경계에 붙는다.
function _pausesInSegment(toks, map, canCut) {
  const pauseAt = new Map();
  const p0 = toks[0].p0;
  const p1 = toks[toks.length - 1].p1;
  for (let j = 0; j < map.length - 1; j++) {
    const c = (map[j].ve + map[j + 1].vs) / 2;
    if (c <= p0 || c >= p1) continue;
    let best = -1;
    let bestDist = Infinity;
    for (let k = 0; k < toks.length - 1; k++) {
      if (!canCut(k)) continue;
      const d = Math.abs((toks[k].p1 + toks[k + 1].p0) / 2 - c);
      if (d < bestDist) [best, bestDist] = [k, d];
    }
    if (best < 0 || bestDist > NATURAL_SPLIT.gapMatchMs) continue;
    const gap = { gapMs: map[j + 1].os - map[j].oe, end: map[j].oe, start: map[j + 1].os };
    const prev = pauseAt.get(best);
    if (!prev || gap.gapMs > prev.gapMs) pauseAt.set(best, gap);
  }
  return pauseAt;
}

// whisper 세그먼트 하나 → [{text, from, to}] (원본 ms). 토큰을 쓸 수 없으면 세그먼트 그대로.
function _splitWhisperSegment(seg, map, script) {
  const S = NATURAL_SPLIT;
  const o = seg.offsets;
  const whole = [{ text: String(seg.text || '').trim(), from: o.from, to: o.to }];
  const raw = (seg.tokens || []).filter((t) => t && !/^\[_/.test(t.text) && t.offsets && t.text !== '');
  if (raw.length < 2 || !map.length) return whole;
  const toks = raw.map((t) => ({ text: String(t.text), p0: t.offsets.from, p1: t.offsets.to }));
  const joined = toks.map((t) => t.text).join('');
  if (joined.trim() !== whole[0].text) return whole; // 글은 whisper가 쓴 그대로
  const okCut = script.cutOffsets(joined);
  const ends = [];
  toks.reduce((n, t, k) => (ends[k] = n + t.text.length), 0);
  const canCut = (k) => okCut.has(ends[k]);
  const size = script.size;
  const textOf = (a, b) =>
    toks
      .slice(a, b + 1)
      .map((t) => t.text)
      .join('');
  const orig = (ms) => _toOriginal(ms, map);
  const pauseAt = _pausesInSegment(toks, map, canCut);

  // 앞에서부터: 문장 끝, 쉼, 쉼표+쉼, 또는 충분히 길어진 뒤 절/문장 끝+쉼에서 자른다.
  const pieces = [];
  let startK = 0;
  for (let k = 0; k < toks.length - 1; k++) {
    if (!canCut(k)) continue;
    const cur = textOf(startK, k);
    const pause = pauseAt.get(k);
    const gapMs = pause ? pause.gapMs : 0;
    const cut =
      script.sentenceEnd.test(cur) ||
      (script.clauseEnd.test(cur) && gapMs >= S.clausePauseMs && size(cur) >= 4) ||
      (gapMs >= S.pauseMs && (startK > 0 || toks[k].p1 - toks[0].p0 >= S.firstPieceMs)) ||
      (size(cur) >= script.softChars && (script.clauseEnd.test(cur) || script.finalEnd.test(cur)) && gapMs > 0);
    if (cut) {
      pieces.push({ a: startK, b: k, pause });
      startK = k + 1;
    }
  }
  pieces.push({ a: startK, b: toks.length - 1, pause: null });

  // 아직 긴 조각(글자, 시간)은 가운데 가까이의 가장 좋은 낱말 경계에서 더 자른다.
  const tooBig = (pc) => script.tooLong(textOf(pc.a, pc.b)) || orig(toks[pc.b].p1) - orig(toks[pc.a].p0) > S.maxMs;
  for (let guard = 0; guard < 50; guard++) {
    const i = pieces.findIndex((pc) => pc.b > pc.a && !pc.noCut && tooBig(pc));
    if (i < 0) break;
    const pc = pieces[i];
    const total = size(textOf(pc.a, pc.b));
    let best = -1;
    let bestScore = -Infinity;
    for (let k = pc.a; k < pc.b; k++) {
      if (!canCut(k)) continue;
      const left = size(textOf(pc.a, k));
      if (left > script.maxChars + 4 && best >= 0) break;
      const balance = 1 - Math.abs(left / total - 0.5) * 2;
      const score = _boundaryScore(textOf(pc.a, k), script) + 2 * balance + (pauseAt.has(k) ? 1 : 0);
      if (score > bestScore) [best, bestScore] = [k, score];
    }
    if (best < 0) {
      pc.noCut = true; // 낱말 경계가 없으면 통째로 두고 다음 긴 조각을 본다
      continue;
    }
    pieces.splice(
      i,
      1,
      { a: pc.a, b: best, pause: pauseAt.get(best) || null },
      { a: best + 1, b: pc.b, pause: pc.pause }
    );
  }

  // 시각: 무음에서 자른 곳은 무음 가장자리. 아니면 토큰 경계를 쓰되 양쪽 자른 곳에서 글자당 msPerChar(최대 minMs) 떼어 둔다.
  const need = (pc) => Math.min(S.minMs, size(textOf(pc.a, pc.b)) * S.msPerChar);
  const chars = (pcs) => pcs.reduce((sum, x) => sum + size(textOf(x.a, x.b)), 0);
  const cutTimes = []; // cutTimes[i]: 조각 i와 i+1 사이 {end, start}
  for (let i = 0; i < pieces.length - 1; i++) {
    const pc = pieces[i];
    if (pc.pause) {
      cutTimes.push({ end: pc.pause.end, start: pc.pause.start });
      continue;
    }
    const left = i === 0 ? o.from : cutTimes[i - 1].start;
    const nextPause = pieces.slice(i + 1, -1).find((x) => x.pause);
    const right = nextPause ? nextPause.pause.end : o.to;
    let t = orig(toks[pc.b].p1);
    const lo = left + need(pc);
    const hi = right - pieces.slice(i + 1).reduce((sum, x) => sum + need(x), 0);
    if (lo <= hi) t = Math.min(Math.max(t, lo), hi);
    else {
      const tail = pieces.slice(i + 1).findIndex((x) => x.pause);
      const span = pieces.slice(i, tail < 0 ? pieces.length : i + 1 + tail + 1);
      t = left + ((right - left) * chars([pc])) / Math.max(1, chars(span));
    }
    cutTimes.push({ end: t, start: t });
  }
  const cues = pieces.map((pc, i) => ({
    a: pc.a,
    b: pc.b,
    from: Math.round(i === 0 ? o.from : cutTimes[i - 1].start),
    to: Math.round(i === pieces.length - 1 ? o.to : cutTimes[i].end),
    pause: pc.pause,
  }));
  const join = (j, from, to) =>
    cues.splice(j, 2, { a: cues[j].a, b: cues[j + 1].b, from, to, pause: cues[j + 1].pause });

  // 시간이 남지 않은 조각(세그먼트 시작이 토큰이 가리키는 무음보다 뒤)은 글을 잃지 않도록 어떤 경우에도 옆과 합친다.
  for (let i = 0; i < cues.length && cues.length > 1; i++) {
    if (cues[i].to > cues[i].from) continue;
    const j = i < cues.length - 1 ? i : i - 1;
    join(j, Math.min(cues[j].from, cues[j + 1].from), Math.max(cues[j].to, cues[j + 1].to));
    i = Math.max(-1, j - 1);
  }

  // 아주 짧은 조각은 긴 무음으로 떨어져 있지 않고 합쳐도 한도 안이면 옆과 합친다.
  const fits = (x, y) => !script.tooLong(textOf(x.a, y.b)) && y.to - x.from <= S.maxMs;
  for (let i = 0; i < cues.length && cues.length > 1; i++) {
    const c = cues[i];
    if (c.to - c.from >= S.minMs) continue;
    const gapBefore = i > 0 && cues[i - 1].pause ? cues[i - 1].pause.gapMs : 0;
    const gapAfter = i < cues.length - 1 && c.pause ? c.pause.gapMs : 0;
    const broken = c.to - c.from < S.brokenMs; // whisper 세그먼트가 쉼 바로 뒤에서 끝난다: 이 조각에는 시간이 없다
    const canPrev = i > 0 && (broken || gapBefore < S.minAloneGapMs);
    const canNext = i < cues.length - 1 && (broken || gapAfter < S.minAloneGapMs);
    let j = -1;
    if (canPrev && fits(cues[i - 1], c) && (!canNext || gapBefore <= gapAfter || !fits(c, cues[i + 1]))) j = i - 1;
    else if (canNext && fits(c, cues[i + 1])) j = i;
    if (j < 0) continue;
    join(j, cues[j].from, cues[j + 1].to);
    i = Math.max(-1, j - 1);
  }
  return cues
    .map((c) => ({ text: textOf(c.a, c.b).trim(), from: c.from, to: c.to }))
    .filter((c) => c.text && c.to > c.from);
}

/**
 * whisper.cpp -ojf 세그먼트를 문장 끝과 쉼에서 나눈 세그먼트 배열로. longGapStarts(세그먼트 위치 → 시작 ms)는 나눈 배열의 위치로 옮긴다.
 * @returns {{segments: {text:string, offsets:{from:number,to:number}}[], longGapStarts: Map<number,number>}}
 */
function naturalSplitSegments(segs, vadSegments, script, longGapStarts = null) {
  const map = _vadTimeMap(vadSegments);
  const segments = [];
  const movedStarts = new Map();
  segs.forEach((s, index) => {
    const text = String((s && s.text) || '').trim();
    const o = (s && s.offsets) || {};
    if (!text || typeof o.from !== 'number' || typeof o.to !== 'number' || o.to <= o.from) return;
    // 받아쓰기 첫 세그먼트의 첫 토큰 시각은 창 시작부터 고르게 나눈 값이다. 첫 큐 규칙이나 긴 무음 확인(longGapStarts)으로 시작을
    // 옮겼으면 그 시작부터 나누고 앞 VAD 구간은 쓰지 않는다(쓰면 앞 소리에 말이 남는다).
    // 다른 세그먼트는 옮긴 시작이 든 첫 조각만 옮긴다(긴 무음 앞 조각의 말이 그 앞 소리에 맞은 곳이 있었다).
    const moved = longGapStarts && longGapStarts.get(index);
    let start = null;
    if (!segments.length) {
      const lead = _firstSegmentLeadSkip(..._snapToVad(o.from, o.to, vadSegments), vadSegments);
      const moves = [lead, moved > o.from && moved < o.to ? moved : null].filter((t) => t != null);
      if (moves.length) start = Math.max(...moves);
    }
    const pieces =
      start == null
        ? _splitWhisperSegment(s, map, script)
        : _splitWhisperSegment(
            { ...s, offsets: { ...o, from: start } },
            map.filter((m) => m.oe > start),
            script
          );
    pieces.forEach((p, k) => {
      if (k === 0 && moved > p.from && moved < p.to) movedStarts.set(segments.length, moved);
      segments.push({ text: p.text, offsets: { from: p.from, to: p.to } });
    });
  });
  return { segments, longGapStarts: movedStarts };
}

function _displayMsForText(text, perCharMs, minMs, maxMs) {
  const n = String(text).replace(/\s/g, '').length;
  return Math.max(minMs, Math.min(maxMs, n * perCharMs));
}

/**
 * whisper.cpp -ojf JSON을 받아, 세그먼트 시각 기반 SRT를 만들되 늘어진 큐는 텍스트 분량에 맞게 캅한다.
 * @param {string} jsonText  whisper -ojf 출력 (outputBase.json)
 * @param {{perCharMs?:number, minDisplayMs?:number, maxDisplayMs?:number, vadSegments?:{start:number,end:number}[], longGapStarts?:Map<number,number>}} [opts]
 *   vadSegments: vadSegmentsFromWhisperLog(stderr) 결과 (ms). 있으면 시작/끝을 VAD 구간에 맞춘다.
 *   longGapStarts: Map(transcription 배열 위치 → 시작 ms). longGapCues 확인 결과로 옮길 시작.
 * @returns {string|null} SRT. 파싱 실패/형식 불일치면 null (호출측이 -osrt로 폴백).
 */
function srtFromWhisperJson(jsonText, opts = {}) {
  const perCharMs = opts.perCharMs != null ? opts.perCharMs : 350; // 글자당 표시 시간(읽혀을 여유)
  const minDisplayMs = opts.minDisplayMs != null ? opts.minDisplayMs : 1200; // 최소 표시
  const maxDisplayMs = opts.maxDisplayMs != null ? opts.maxDisplayMs : 7000; // 최대 표시(이상은 늘어짐으로 판단)
  if (typeof jsonText !== 'string' || !jsonText.trim()) return null;

  let data;
  try {
    data = JSON.parse(jsonText);
  } catch (_e) {
    return null;
  }
  let segs = data && Array.isArray(data.transcription) ? data.transcription : null;
  if (!segs || !segs.length) return null;

  // VAD 구간이 있으면 세그먼트를 토큰 시각으로 문장 끝·쉼에서 나눈다(naturalSplitSegments). 큐마다 아래 VAD 맞춤과 끝 규칙은 그대로.
  let longGapStarts = opts.longGapStarts;
  const script = opts.vadSegments && opts.vadSegments.length ? _splitScript(data.result && data.result.language) : null;
  if (script) {
    ({ segments: segs, longGapStarts } = naturalSplitSegments(segs, opts.vadSegments, script, longGapStarts));
  }

  const cues = [];
  for (const [index, s] of segs.entries()) {
    const text = String((s && s.text) || '').trim();
    if (!text) continue;
    const o = (s && s.offsets) || {};
    let start = typeof o.from === 'number' ? o.from : null;
    let segEnd = typeof o.to === 'number' ? o.to : null;
    if (start == null || segEnd == null || segEnd <= start) continue;
    if (opts.vadSegments && opts.vadSegments.length) {
      [start, segEnd] = _snapToVad(start, segEnd, opts.vadSegments);
      const skipped = cues.length ? null : _firstSegmentLeadSkip(start, segEnd, opts.vadSegments);
      if (skipped != null) start = skipped;
    }
    const movedStart = longGapStarts && longGapStarts.get(index);
    if (movedStart > start && movedStart < segEnd) start = movedStart;

    // 세그먼트 길이가 텍스트가 자연스럽게 차지할 시간보다 길면(=늘어진 것) 그만큼만 보여준다.
    const natural = _displayMsForText(text, perCharMs, minDisplayMs, maxDisplayMs);
    let end = Math.min(segEnd, start + natural);
    if (end <= start) end = start + minDisplayMs;
    cues.push({ start, end, text });
  }
  if (!cues.length) return null;

  // 다음 큐 시작을 침범하지 않도록 끝을 당김(겹침 방지)
  for (let i = 0; i < cues.length - 1; i++) {
    if (cues[i].end > cues[i + 1].start) cues[i].end = cues[i + 1].start;
    if (cues[i].end <= cues[i].start) cues[i].end = cues[i].start + 1; // 0 길이 방지
  }
  // 나눈 두 조각이 VAD 맞춤으로 같은 말 시작으로 옮겨지면 앞 조각은 1ms만 남고 mergeSrtFiles가 찌꺼기로 버린다. 그 글은 다음 큐 앞에 붙인다.
  if (script) {
    for (let i = cues.length - 2; i >= 0; i--) {
      const c = cues[i];
      const next = cues[i + 1];
      if (c.end - c.start >= NATURAL_SPLIT.collapsedMs || next.start - c.end >= NATURAL_SPLIT.collapsedMs) continue;
      next.start = c.start;
      next.text = c.text + script.joiner + next.text;
      cues.splice(i, 1);
    }
  }

  let idx = 0;
  return (
    cues
      .map((c) => {
        idx++;
        return `${idx}\n${_msToSrtTime(c.start)} --> ${_msToSrtTime(c.end)}\n${c.text}`;
      })
      .join('\n\n') + '\n'
  );
}

module.exports = {
  applySrtCleanup,
  isSdhOnlyText,
  stripVocalizations,
  wrapCuesForDisplay,
  removeCjkInnerSpaces,
  removeTrailingPeriods,
  srtFromWhisperJson,
  vadSegmentsFromWhisperLog,
  longGapCues,
  pickLongGapGroup,
  skippedSpeech,
  missedSpeechStretches,
  isUnreliableRecoveredText,
};
