/**
 * local-translator.js
 * Hy-MT3 GGUF local translation engine
 * node-llama-cpp runs in a utility process (local-llama-host.js); in the Electron main process the
 * llama calls below are forwarded there and downloads stay here.
 */

'use strict';

const path = require('path');
const fs = require('fs');
const axios = require('axios');
const { assertDownloadDiskSpace } = require('./disk-space');
const { downloadVerifiedFile, sha256File } = require('./verified-downloader');
const cudaPack = require('./cuda-pack');

// 사용자에게 보여줄 진행 로그를 보낼 창. transcription.setMainWindow가 전파한다.
// 문구는 한국어로 보내고 렌더러의 LOG_I18N이 UI 언어로 번역한다.
let uiWindow = null;

function setMainWindow(window) {
  uiWindow = window;
}

function notifyUser(message) {
  if (process.parentPort) return process.parentPort.postMessage({ type: 'notify', message });
  try {
    if (uiWindow && !uiWindow.isDestroyed()) uiWindow.webContents.send('output-update', `${message}\n`);
  } catch (_e) {
    /* 진행 로그는 실패해도 번역을 막지 않는다 */
  }
}

function reportParallelFallback(error, modelId, stage, attemptedWorkers = _sessions.length) {
  const message = isMemoryError(error)
    ? '로컬 번역: 메모리가 부족해 같은 GPU에서 하나씩 번역으로 다시 시도합니다'
    : '로컬 번역: 병렬 실행 준비에 실패해 같은 GPU에서 하나씩 번역으로 다시 시도합니다';
  const details = `stage=${stage}, model=${modelId}, backend=${_llama.gpu || 'cpu'}, gpuLayers=${_model.gpuLayers}, workersBefore=${_sessions.length}, attemptedWorkers=${attemptedWorkers}, retryWorkers=1`;
  require('./error-logger').logError('local:parallel-fallback', `${message} (${details})`, error);
  notifyUser(message);
}

const llamaHost =
  process.type === 'browser'
    ? require('./local-llama-client').createLlamaHostClient({
        onNotify: notifyUser,
        packActive: () => cudaPack.isActive(),
        verifiedFiles: () => [..._validatedModelFiles],
      })
    : null;

// Tencent's card for 30B-A3B recommends top_p 1.0, top_k -1 (off) and repetition_penalty 1.0 instead of the 1.8B/7B values.
const HY_MT3_30B_SAMPLING = { topK: 0, topP: 1, repeatPenalty: false };

// 모델 카탈로그 — 새 모델 추가는 여기에만. 순서가 UI 순서다.
const MODELS = {
  'mt3-1.8b': {
    id: 'mt3-1.8b',
    repo: 'tencent/Hy-MT3-1.8B-GGUF',
    revision: '02969629feae5b30a9c084179517a5de188f8862',
    // Q4_K_M by default: Q8_0 stalled on 6 GB cards with about 3 GB already used by the desktop.
    file: 'Hy-MT3-1.8B-Q4_K_M.gguf',
    sizeBytes: 1_348_432_160, // Hugging Face LFS metadata
    sha256: 'bae6e591103654ff43ef0de7d1492f6e6df1f955505f6bb2cc52e86fc399a942',
    displayName: 'Hy-MT3 1.8B Q4',
    requirements: {
      vram: '2GB',
      ram: '4GB',
      diskGB: 1.3,
      speed: '빠름',
    },
  },
  'mt3-1.8b-q8': {
    id: 'mt3-1.8b-q8',
    repo: 'tencent/Hy-MT3-1.8B-GGUF',
    revision: '02969629feae5b30a9c084179517a5de188f8862',
    file: 'Hy-MT3-1.8B-Q8_0.gguf',
    sizeBytes: 1_908_528_448, // Hugging Face LFS metadata
    sha256: '03e246991a57d31fe01ac203331e032eabd327ffd0098e570411b811f6119af8',
    displayName: 'Hy-MT3 1.8B Q8',
    requirements: {
      vram: '4GB',
      ram: '4GB',
      diskGB: 1.9,
      speed: '빠름',
    },
  },
  'mt3-7b-q4': {
    id: 'mt3-7b-q4',
    // Tencent's own Q4_K_M is 5.15 GB, too tight for 6 GB cards; this imatrix Q4_K_M of the same weights is 4.6 GB.
    repo: 'Xylolabs/Hy-MT3-7B-GGUF',
    // The repo squashed its history on 2026-12-07 (re-quantized files), which removed the earlier pinned revision.
    revision: '6a005411b5d681b1b41a1cd960b681dde7b69393',
    file: 'Hy-MT3-7B-Q4_K_M.gguf',
    sizeBytes: 4_624_650_688, // Hugging Face LFS metadata
    sha256: 'c5087b43bfc6691a18e7087fb4bf415426bb3da4895c916a5981d9120f239738',
    displayName: 'Hy-MT3 7B Q4',
    requirements: {
      vram: '6GB',
      ram: '8GB',
      diskGB: 4.7,
      speed: '보통',
    },
  },
  'mt3-7b-q6': {
    id: 'mt3-7b-q6',
    repo: 'Xylolabs/Hy-MT3-7B-GGUF',
    revision: '6a005411b5d681b1b41a1cd960b681dde7b69393',
    file: 'Hy-MT3-7B-Q6_K.gguf',
    sizeBytes: 6_164_484_544, // Hugging Face LFS metadata
    sha256: '8c07340598c6967c60acce441b2df53343af7643e09a9078e8bf165dacb35a32',
    displayName: 'Hy-MT3 7B Q6',
    requirements: {
      vram: '8GB',
      ram: '12GB',
      diskGB: 6.2,
      speed: '느림 (고품질)',
    },
  },
  'mt3-7b-q8': {
    id: 'mt3-7b-q8',
    repo: 'tencent/Hy-MT3-7B-GGUF',
    revision: '4447cb3fa166b0a9b7219fe942a7fa979ac46423',
    file: 'Hy-MT3-7B-Q8_0.gguf',
    sizeBytes: 8_725_748_608, // Hugging Face LFS metadata
    sha256: 'f116ef733c802630375183ba5f6c8f92506f2d354ed708f5b2b9efb7cf621849',
    displayName: 'Hy-MT3 7B Q8',
    requirements: {
      vram: '12GB',
      ram: '16GB',
      diskGB: 8.7,
      speed: '느림 (고품질)',
    },
  },
  // 30B-A3B is a mixture of experts (3B active per token) with the hy_v3 architecture; llama.cpp supports it from b9993.
  'mt3-30b-iq2': {
    id: 'mt3-30b-iq2',
    repo: 'tencent/Hy-MT3-30B-A3B-GGUF',
    revision: 'f42e8581c94e4d1b2259d6171fa199a7fae56edd',
    file: 'Hy-MT3-30B-A3B-IQ2.gguf',
    sizeBytes: 13_083_836_064, // Hugging Face LFS metadata
    sha256: 'a45671c85a31bfd42bed1c020e5468ab4f5137451a32fc0654d66ed356a92817',
    displayName: 'Hy-MT3 30B-A3B IQ2',
    requirements: {
      vram: '16GB',
      ram: '16GB',
      diskGB: 13.1,
      speed: '보통',
      moe: true,
    },
    sampling: HY_MT3_30B_SAMPLING,
  },
  'mt3-30b-q4': {
    id: 'mt3-30b-q4',
    repo: 'tencent/Hy-MT3-30B-A3B-GGUF',
    revision: 'f42e8581c94e4d1b2259d6171fa199a7fae56edd',
    file: 'Hy-MT3-30B-A3B-Q4_K_M.gguf',
    sizeBytes: 19_502_694_048, // Hugging Face LFS metadata
    sha256: '6e301af0e6d374ff16953dd61665c53e2993ef0b439e2d5ee28f1b6f6570bfea',
    displayName: 'Hy-MT3 30B-A3B Q4',
    requirements: {
      vram: '24GB',
      ram: '32GB', // also the unified memory a Mac needs
      diskGB: 19.5,
      speed: '보통',
      moe: true,
    },
    sampling: HY_MT3_30B_SAMPLING,
  },
  // Q8_0: practically the original quality; the largest file Tencent publishes as GGUF (the BF16 original is not).
  'mt3-30b-q8': {
    id: 'mt3-30b-q8',
    repo: 'tencent/Hy-MT3-30B-A3B-GGUF',
    revision: 'f42e8581c94e4d1b2259d6171fa199a7fae56edd',
    file: 'Hy-MT3-30B-A3B-Q8_0.gguf',
    sizeBytes: 32_791_821_792, // Hugging Face LFS metadata
    sha256: 'c4254b824fb707f2d253deda4f86d390c3cc9247f0e98ac3ed01f10298c28d25',
    displayName: 'Hy-MT3 30B-A3B Q8',
    requirements: {
      vram: '36GB',
      ram: '48GB', // also the unified memory a Mac needs
      diskGB: 32.8,
      speed: '느림 (최고 품질)',
      moe: true,
    },
    sampling: HY_MT3_30B_SAMPLING,
  },
};
const DEFAULT_MODEL_ID = 'mt3-1.8b';
// Hy-MT2 ids saved by earlier versions move to the matching Hy-MT3 model.
const HY_MT2_MODEL_IDS = { '1.8b': 'mt3-1.8b', '7b-q4': 'mt3-7b-q4', '7b': 'mt3-7b-q6' };
function resolveModelId(modelId) {
  if (Object.hasOwn(MODELS, modelId || '')) return modelId;
  return Object.hasOwn(HY_MT2_MODEL_IDS, modelId || '') ? HY_MT2_MODEL_IDS[modelId] : DEFAULT_MODEL_ID;
}
// Hy-MT2 files earlier versions downloaded; never removed automatically, only from the models page.
const HY_MT2_FILES = ['Hy-MT2-1.8B-Q4_K_M.gguf', 'Hy-MT2-7B-Q4_K_M.gguf', 'HY-MT2-7B-Q6_K.gguf'];
// Sampling from the Hy-MT3 model card; only 30B-A3B overrides it.
const SAMPLING = {
  topK: 20,
  topP: 0.6,
  repeatPenalty: { penalty: 1.05 },
  maxTokens: 1024, // App-side safety cap (not a Tencent recommendation)
};
function samplingForLoadedModel() {
  return { ...SAMPLING, ...MODELS[_currentModelId]?.sampling };
}
const LOCAL_OPERATION_TIMEOUT_MS = 3 * 60 * 1000;
// 7B Q6(6.16GB) 모델 로드는 느린 디스크/첫 실행에서 수 분이 걸릴 수 있어
// 추론(3분)과 분리된 별도 타임아웃을 둔다.
const LOCAL_LOAD_TIMEOUT_MS = 15 * 60 * 1000;
// 한 줄이 두 번 연속 시간 초과면 원문을 남기고 넘어가지만, 이만큼 연달아 그러면 GPU가 멈춘 것으로 보고 중단한다.
const LOCAL_TIMEOUT_STREAK_LIMIT = 3;

function getModelUrl(modelId) {
  const m = MODELS[modelId];
  return `https://huggingface.co/${m.repo}/resolve/${m.revision}/${m.file}`;
}

// Language name map for prompt — Hy-MT officially supports 33+ languages.
// Use FULL language names in the prompt (per the Tencent Hy-MT model card).
// 'zh-Hant' and 'yue' are not currently exposed by the renderer, but the
// service keeps them because direct internal callers may request them.
const LANG_NAMES = {
  ko: 'Korean',
  en: 'English',
  ja: 'Japanese',
  zh: 'Chinese',
  'zh-Hant': 'Traditional Chinese',
  yue: 'Cantonese',
  fr: 'French',
  de: 'German',
  es: 'Spanish',
  it: 'Italian',
  pt: 'Portuguese',
  ru: 'Russian',
  hu: 'Hungarian',
  ar: 'Arabic',
  pl: 'Polish',
  nl: 'Dutch',
  tr: 'Turkish',
  vi: 'Vietnamese',
  th: 'Thai',
  id: 'Indonesian',
  ms: 'Malay',
  tl: 'Filipino',
  hi: 'Hindi',
  bn: 'Bengali',
  uk: 'Ukrainian',
  he: 'Hebrew',
  ta: 'Tamil',
  te: 'Telugu',
  cs: 'Czech',
  km: 'Khmer',
  my: 'Burmese',
  fa: 'Persian',
  gu: 'Gujarati',
  ur: 'Urdu',
  mr: 'Marathi',
  bo: 'Tibetan',
  kk: 'Kazakh',
  mn: 'Mongolian',
  ug: 'Uyghur',
};

// Only supported targets with an explicit prompt language name may reach the local engine.
function isSupportedTargetLang(targetLang) {
  return typeof targetLang === 'string' && Object.hasOwn(LANG_NAMES, targetLang);
}

// 공식 ZH<=>XX 프롬프트용 중국어 표기 (Hy-MT model card)
const ZH_TARGET_NAMES = { zh: '中文', 'zh-Hant': '繁體中文', yue: '粤语' };

// Optional style instruction (Hy-MT model card "Style" template). Off for every target: without it the output read more naturally.
// WST_LOCAL_STYLE=all (every target) or =off (none) overrides STYLE_TARGETS; read once.
const STYLE_TARGETS = new Set([]);
const STYLE_OVERRIDE = process.env.WST_LOCAL_STYLE;
function usesStyleInstruction(targetLang) {
  return STYLE_OVERRIDE === 'all' || (STYLE_OVERRIDE !== 'off' && STYLE_TARGETS.has(targetLang));
}
function styleInstruction(targetLang) {
  return `natural spoken ${LANG_NAMES[targetLang] || targetLang} as in drama subtitles, not literal, keeping the same politeness level as the source`;
}

// Hy-MT 공식 프롬프트 템플릿(model card 그대로).
// 타깃이 중국어 계열이면 중국어 템플릿, 그 외엔 영어 템플릿.
function buildTranslationPrompt(text, targetLang) {
  const zhName = ZH_TARGET_NAMES[targetLang];
  const style = usesStyleInstruction(targetLang) ? styleInstruction(targetLang) : null;
  if (zhName) {
    if (style) return `请将以下文本翻译为${zhName}。\n注意翻译的风格要严格符合【${style}】\n\n${text}`;
    return `把下面的文本翻译成${zhName}，不要额外解释。\n\n${text}`;
  }
  const targetName = LANG_NAMES[targetLang] || targetLang;
  if (style) {
    return `Please translate the following text into ${targetName}. Note that the translation style must strictly conform to [${style}]:\n\n${text}`;
  }
  return `Translate the following segment into ${targetName}, without additional explanation.\n\n${text}`;
}

// Neighbouring cues translated together read as one utterance and are mistranslated less. Model card "Delimiters" template.
const CUE_GROUP_SIZE = 4;
// Grouping made Thai output worse, so Thai is translated one cue at a time.
const SINGLE_CUE_TARGETS = new Set(['th']);
function buildGroupPrompt(cues, targetLang) {
  const joined = cues.join(' | ');
  const zhName = ZH_TARGET_NAMES[targetLang];
  const style = usesStyleInstruction(targetLang) ? styleInstruction(targetLang) : null;
  if (zhName) {
    const styleLine = style ? `注意翻译的风格要严格符合【${style}】。\n` : '';
    return `请将以下文本准确翻译为${zhName}。\n${styleLine}你必须在译文中保留等量的分隔符，绝对不可遗漏、转义或翻译该符号，并注意分隔符的位置。\n\n${joined}`;
  }
  const styleLine = style ? ` Note that the translation style must strictly conform to [${style}].` : '';
  return (
    `Please accurately translate the following text into ${LANG_NAMES[targetLang] || targetLang}.${styleLine}\n` +
    `You must retain the exact same number of delimiters in the translation. Strictly do not omit, escape, ` +
    `or translate these symbols, and pay close attention to their placement.\n\n${joined}`
  );
}

// 7B also groups: one cue per prompt with neighbours as background was slower and no better.

// Output that kept source script or swelled past its cue belongs to other cues.
// The cue is single-line, so a line break means the instruction or other lines leaked in (seen on en→ko).
function isMisplacedOutput(output, source, targetLang) {
  return (
    looksUntranslated(output, source, targetLang) || output.length > source.length * 3 + 15 || output.includes('\n')
  );
}

// A cue output past 3x its source + 15 chars is rejected above, so twice that in tokens (room for multi-token
// characters) never cuts an accepted answer but ends a repetition loop long before the 3-minute timeout on a slow GPU.
function maxTokensFor(sources) {
  return Math.min(
    SAMPLING.maxTokens,
    sources.reduce((sum, source) => sum + 2 * (source.length * 3 + 15), 0)
  );
}

// The group prompt's distinctive word ("delimiters" / "分隔符") and its ko/ja renderings. A part about delimiters
// whose cue isn't is the instruction translated back into the output.
const DELIMITER_WORD = /delimiter|分隔符|区切り?記号|구분\s*기호|구분자/i;
const DELIMITER_SOURCE = /delimiter|separator|分隔|区切|記号|구분/i;
// Same for the style instruction's distinctive words ("drama subtitles", "politeness level") and their ko/ja/zh renderings.
const STYLE_WORD =
  /drama subtitles|politeness level|드라마\s*자막|존댓말\s*수준|높임\s*수준|ドラマ(?:の)?字幕|丁寧(?:さ|語)のレベル|电视剧字幕|剧集字幕|礼貌(?:程度|级别)/i;

// 7B ja→ko가 묶음 안의 'はい'를 조사 '은'만으로 낸 적이 있다. 조사만 남은 줄은 번역이 아니다('에?'는 감탄사라 넣지 않는다).
const LONE_KO_PARTICLE = /^[은는을를의][.!?…]*$/;

function isSuspectPart(part, source, targetLang) {
  if (isMisplacedOutput(part, source, targetLang) || isTransliteration(part, source, targetLang)) return true;
  if (targetLang === 'ko' && LONE_KO_PARTICLE.test(part)) return true;
  if (DELIMITER_WORD.test(part) && !DELIMITER_SOURCE.test(source)) return true;
  if (usesStyleInstruction(targetLang) && STYLE_WORD.test(part) && !STYLE_WORD.test(source)) return true;
  const residue = residuePattern(targetLang);
  return Boolean(residue && part.match(residue));
}

// Inside a group the Korean ending can drift off the cue's own register (one cue per
// prompt: 0): a memo-style noun ending ('-女性経験がない' → '-여성 경험이 없음', '全然できそう' → '…할 수 없을 것 같음') or 반말
// for a です/ます line ('あ、僕は大丈夫です' → '아, 나는 괜찮아'). Closing quotes and punctuation are not part of the ending.
const withoutClosingMarks = (text) => text.replace(/[\s\p{P}\p{S}]+$/u, '');
// 받침 ㅆ·ㅄ·ㄶ·ㅀ·ㅌ·ㅍ·ㅎ + 음 is always a predicate (없음, 있음, 했음, 않음, 같음, 싶음, 좋음); 웃음·죽음·믿음·얼음·마음·처음 are nouns.
// shortcut: '필요함'·'학생임' are left alone, their spelling is that of the nouns '솔직함'·'책임'; only '…됨' and the verb '함' count.
const NOUN_FORM_FINALS = new Set([6, 15, 18, 20, 25, 26, 27]);
function endsInKoreanNounForm(text) {
  const body = withoutClosingMarks(text);
  if (/[\uac00-\ud7a3]음$/.test(body)) return NOUN_FORM_FINALS.has((body.charCodeAt(body.length - 2) - 0xac00) % 28);
  return /됨$|\S\s+함$/.test(body);
}
// 'ですが'·'ますけど' run on into the next cue, where Korean '…인데' is not 반말, so only sentence-final forms count.
const JA_POLITE_ENDING = /(?:です|ます|ません|でした|ました|でしょう|ましょう|ください)(?:よね|[よねかわ])?$/;
// '네'·'예' alone is the polite yes, '…합시다' a polite proposal.
const KO_POLITE_ENDING = /(?:요|죠|니다|니까|시오|시다)$|(?:^|\s)[네예]$/;
const KO_PLAIN_ENDING = /(?:[다야어아지라네군냐니자해래걸데게까나줘봐돼]|거든)$/;
function isRegisterSlip(part, source, targetLang) {
  if (targetLang !== 'ko') return false;
  if (endsInKoreanNounForm(part)) return true;
  const body = withoutClosingMarks(part);
  return (
    JA_POLITE_ENDING.test(withoutClosingMarks(source)) && KO_PLAIN_ENDING.test(body) && !KO_POLITE_ENDING.test(body)
  );
}

// A delimiter moved with the count intact (en→ko 7B: a clause crossed into the previous cue) leaves a part far
// from its cue's share of the group. Past outputs: 0 of 165 per-cue groups flagged, the known swap caught.
function hasLengthDrift(parts, sources) {
  const size = (text) => text.replace(/[\p{P}\p{S}\s]/gu, '').length;
  const sourceTotal = sources.reduce((sum, source) => sum + size(source), 0);
  if (!sourceTotal) return false;
  const ratio = parts.reduce((sum, part) => sum + size(part), 0) / sourceTotal;
  return parts.some((part, i) => {
    const expected = size(sources[i]) * ratio;
    return Math.abs(size(part) - expected) > Math.max(10, expected / 2);
  });
}

// Kana/han (and hangul for non-Korean targets) left in a translation, e.g. "관西 방언". None for CJK targets.
function residuePattern(targetLang) {
  if (['ja', 'zh', 'zh-Hant', 'yue'].includes(targetLang)) return null;
  return targetLang === 'ko' ? /[\u3040-\u30ff\u3400-\u9fff]+/g : /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/g;
}

// Hangul folded for sound comparison: no final consonant, ㅋ/ㄱ·ㅌ/ㄷ·ㅊ/ㅈ·ㅍ/ㅂ and tense consonants alike, ㅐ/ㅔ/ㅖ and
// ㅡ/ㅜ alike, a repeated syllable once ('아아아…' is one sound). Each syllable is two tokens: initial, medial.
const FOLD_INITIAL = [0, 0, 2, 3, 3, 5, 6, 7, 7, 9, 9, 11, 12, 12, 12, 0, 3, 7, 18];
const FOLD_MEDIAL = [0, 5, 2, 5, 4, 5, 6, 5, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 13, 19, 20];
function foldHangul(text) {
  return [...text.replace(/[^\uac00-\ud7a3]/g, '')]
    .map((c) => c.charCodeAt(0) - 0xac00)
    .map((s) => FOLD_INITIAL[Math.floor(s / 588)] * 21 + FOLD_MEDIAL[Math.floor(s / 28) % 21])
    .filter((s, i, all) => s !== all[i - 1])
    .flatMap((s) => [Math.floor(s / 21), 100 + (s % 21)]);
}

function commonSubsequenceLength(a, b) {
  let prev = new Array(b.length + 1).fill(0);
  for (const x of a) {
    const row = [0];
    for (let j = 0; j < b.length; j++) row.push(x === b[j] ? prev[j] + 1 : Math.max(prev[j + 1], row[j]));
    prev = row;
  }
  return prev[b.length];
}

// Hangul that only spells the source's kana is not a translation ('どうっていう' → '도우테이우'). Katakana (loanwords, names) and chunks under 3 syllables
// (あ, いや, ちょ: Korean writes these by sound too) are left out of the reading; sound-like cues are meant as Hangul.
// The 0.75 threshold sits above real translations that happen to share sounds with the source.
function isTransliteration(output, source, targetLang) {
  if (targetLang !== 'ko' || isKanaSound(source)) return false;
  const chunks = source
    .replace(/[\u30a1-\u30fa]+/g, ' ')
    .split(/[\s\p{P}]+/u)
    .map((chunk) => foldHangul(kanaToHangul(chunk)));
  const reading = chunks.filter((chunk) => chunk.length >= 6).flat();
  const spoken = foldHangul(output);
  if (reading.length < 8 || !spoken.length) return false;
  return (2 * commonSubsequenceLength(reading, spoken)) / (reading.length + spoken.length) >= 0.75;
}

function normalizeComparableText(text) {
  return String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, '');
}

// 고유명사/라벨+숫자 패턴만 있는 원문은 번역 대상으로 보지 않는다.
// ('Episode 7', 'John Smith Tokyo', 'Chapter 2' 등은 번역 후에도 동일하게
// 남는 게 정상이라 echo로 오탐하면 매번 클라우드 폴백이 발생한다.)
function hasProperNounOnlyPattern(srcRaw) {
  const t = String(srcRaw || '').trim();
  if (!t) return false;
  // 라벨 + 숫자: "Episode 7", "Chapter 3", "Part 2", "Season 1: ..."
  if (/^(episode|chapter|part|act|scene|season|vol\.?|no\.?|number|title|track)\b[\s\d:.-]*$/i.test(t)) return true;
  // 대문자 시작 단어만 연속으로 나열된 고유명사: "John Smith Tokyo", "New York"
  const words = t.split(/[\s,-]+/).filter(Boolean);
  return words.length >= 2 && words.every((w) => /^[A-Z][a-zA-Z'’-]*$/.test(w));
}

function isEffectivelySameText(output, source, minLength = 3) {
  const src = normalizeComparableText(source);
  const out = normalizeComparableText(output);
  if (src.length < minLength) return false;
  // 숫자/기호만 있는 원문(예: "123", "!!!")은 번역 대상이 아니므로 echo로 보지 않는다.
  if (!/[\p{L}]/u.test(src)) return false;
  // 고유명사/라벨+숫자만 있는 원문은 번역 후에도 그대로인 게 정상이다.
  if (hasProperNounOnlyPattern(source)) return false;
  if (out === src) return true;

  // "Original: <source>"처럼 짧은 라벨만 붙인 echo도 번역으로 인정하지 않는다.
  const extraLength = out.length - src.length;
  return extraLength > 0 && extraLength <= Math.max(16, Math.ceil(src.length * 0.35)) && out.includes(src);
}

// 번역 실패(echo) 감지: 공백/문장부호만 달라진 원문 반환은 모든 언어에서 잡고,
// CJK 원문→비 CJK 타깃은 문자 비율로 한 번 더 판정한다.
function looksUntranslated(output, source, targetLang) {
  const out = (output || '').trim();
  if (!out) return true;
  const src = (source || '').trim();
  if (isEffectivelySameText(out, src)) return true;
  const srcCjk = (src.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
  if (srcCjk < 2) return false;
  if (targetLang === 'ja' || targetLang === 'zh' || targetLang === 'zh-Hant' || targetLang === 'yue') {
    return false; // CJK 타깃은 문자 기반 판정 불가
  }
  const compact = out.replace(/\s/g, '');
  if (!compact) return true;
  const kanaHan = (out.match(/[\u3040-\u30ff\u3400-\u9fff]/g) || []).length;
  const hangul = (out.match(/[\uac00-\ud7af]/g) || []).length;
  if (targetLang === 'ko') return kanaHan / compact.length > 0.5;
  return (kanaHan + hangul) / compact.length > 0.5;
}

let _llama = null;
let _model = null;
let _contexts = [];
let _sessions = [];
// Short jobs avoid calibration; long jobs compare resource-admitted candidates.
const LOCAL_MEMORY_RESERVE = 512 * 1024 ** 2;
const _parallelUnavailableModels = new Set();
let _currentGpuMode = null; // 'auto' | 'cpu'
let _currentModelId = null; // a MODELS key
let _loadedWithPack = null; // whether the CUDA pack was active when the loaded model was created
// GPU 시도가 실패한 모델을 기억해 같은 실패를 줄마다 반복하지 않는다.
// 자막은 줄 단위로 번역되고, 모델 로드는 모델당 수십 초가 걸린다.
const _gpuUnusableModels = new Set();
let _downloadPromises = {}; // modelId → Promise
let _loadPromise = null;
let _translateMutex = Promise.resolve();
const _activeAbortControllers = new Set();
const _validatedModelFiles = new Map();
let _onDownloadProgress = null;
// in-flight 다운로드의 진행률 구독자 (동일 모델에 두 번째 호출자가 붙어도
// 체인을 무한 누적하지 않고 Set으로 관리해 완료 시 정리한다 — MED 8).
const _downloadSubscribers = new Map(); // modelId → Set<fn>

async function withTimeout(run, timeoutMs = LOCAL_OPERATION_TIMEOUT_MS, parentSignal = null) {
  const controller = new AbortController();
  const abortFromParent = () => controller.abort(parentSignal.reason);
  if (parentSignal?.aborted) abortFromParent();
  else parentSignal?.addEventListener('abort', abortFromParent, { once: true });
  const timer = setTimeout(() => {
    controller.abort(new Error(`LOCAL_TIMEOUT: local model operation exceeded ${timeoutMs}ms`));
  }, timeoutMs);

  try {
    if (controller.signal.aborted) throw controller.signal.reason;
    return await run(controller.signal);
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason;
    throw error;
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', abortFromParent);
  }
}

function abortTranslation() {
  llamaHost?.abortTranslation();
  // 여러 호출이 큐에 쌓여 있어도 각자 컨트롤러를 갖고 있으므로 전부 중단한다.
  for (const controller of _activeAbortControllers) {
    if (!controller.signal.aborted) {
      controller.abort(new Error('ABORTED: Translation stopped by user'));
    }
  }
}

async function acquireTranslateLock(signal = null) {
  return await new Promise((resolve, reject) => {
    const prev = _translateMutex;
    let aborted = false;

    const onAbort = () => {
      if (aborted) return;
      aborted = true;
      reject(signal?.reason || new Error('ABORTED: Translation stopped by user'));
    };

    // 대기 중 abort가 오면 즉시 reject할 수 있도록 리스너를 락 획득 전에 등록한다.
    // (이전엔 prev.then 안에서 등록해 락 대기 중에는 abort가 통하지 않았다)
    if (signal) {
      if (signal.aborted) {
        aborted = true;
        reject(signal.reason || new Error('ABORTED: Translation stopped by user'));
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    // 체인: prev가 resolve되면(=이전 보유자가 release) 이번 대기자가 락을 받는다.
    // 이미 abort로 거절된 대기자는 락을 받는 순간 즉시 release해
    // 뒤따르는 대기자들의 체인을 끊지 않는다.
    _translateMutex = new Promise((release) => {
      prev.then(() => {
        if (aborted) {
          release();
          return;
        }
        signal?.removeEventListener('abort', onAbort);
        resolve(release);
      });
    });
  });
}

// The utility process has no app object; main passes its userData folder (local-llama-client.js).
function getUserDataDir() {
  return process.type === 'utility' ? process.env.WST_USER_DATA : require('electron').app.getPath('userData');
}

function getModelsDir() {
  return require('./data-folder').modelDir(getUserDataDir(), 'translation');
}

// Model files that passed the hash check, remembered across restarts as size:time:pinned hash, so a model of many
// gigabytes is read through once and not before the first translation of every session.
const verifiedStorePath = () => path.join(getUserDataDir(), 'verified-translation-models.json');
function readVerifiedStore() {
  try {
    return JSON.parse(fs.readFileSync(verifiedStorePath(), 'utf8'));
  } catch (_error) {
    return {};
  }
}
function rememberVerified(modelPath, sha256) {
  const stat = fs.statSync(modelPath);
  _validatedModelFiles.set(modelPath, `${stat.size}:${stat.mtimeMs}`);
  try {
    const store = { ...readVerifiedStore(), [modelPath]: `${stat.size}:${stat.mtimeMs}:${sha256}` };
    fs.writeFileSync(verifiedStorePath(), JSON.stringify(store));
  } catch (error) {
    console.warn(`[Local] could not save the verified model list: ${error.message}`);
  }
}

function getModelPath(modelId = DEFAULT_MODEL_ID) {
  const m = MODELS[modelId];
  if (!m) throw new Error(`Unknown model id: ${modelId}`);
  return path.join(getModelsDir(), m.file);
}

function isModelInstalled(modelId = DEFAULT_MODEL_ID) {
  const m = MODELS[modelId];
  if (!m) return false;
  try {
    const stat = fs.statSync(getModelPath(modelId));
    return stat.isFile() && stat.size === m.sizeBytes;
  } catch {
    return false;
  }
}

// Legacy model cleanup: remove obsolete *.gguf the app downloaded previously
// (e.g. HY-MT1.5 files orphaned after the Hy-MT2 upgrade). Only touches our own
// model files (hy-mt*/hunyuan*) that are NOT in the current catalog. Runs once.
let _legacyCleanupDone = false;
function cleanupLegacyModels() {
  const keep = new Set([...Object.values(MODELS).map((m) => m.file), ...HY_MT2_FILES]);
  const removed = [];
  let dir;
  let files;
  try {
    dir = getModelsDir();
    files = fs.readdirSync(dir);
  } catch {
    return removed;
  }
  for (const f of files) {
    if (!f.endsWith('.gguf')) continue; // skip .tmp partials & non-models
    if (keep.has(f)) continue; // keep current catalog models
    if (!/^(hy-mt|hunyuan)/i.test(f)) continue; // only our own model files
    try {
      fs.unlinkSync(path.join(dir, f));
      removed.push(f);
    } catch {
      /* ignore */
    }
  }
  if (removed.length)
    console.log('[Local] \ub808\uac70\uc2dc \ubaa8\ub378 \ud30c\uc77c \uc815\ub9ac:', removed.join(', '));
  return removed;
}
function _maybeCleanupLegacy() {
  if (_legacyCleanupDone) return;
  _legacyCleanupDone = true;
  try {
    cleanupLegacyModels();
  } catch {
    /* ignore */
  }
}

function findHyMt2Files() {
  const files = [];
  for (const name of HY_MT2_FILES) {
    const filePath = path.join(getModelsDir(), name);
    try {
      files.push({ path: filePath, sizeBytes: fs.statSync(filePath).size });
    } catch {
      /* not on disk */
    }
  }
  return files;
}

function deleteHyMt2Files() {
  for (const file of findHyMt2Files()) fs.unlinkSync(file.path);
}

function listModels() {
  _maybeCleanupLegacy();
  return Object.values(MODELS).map((m) => ({
    id: m.id,
    displayName: m.displayName,
    sizeBytes: m.sizeBytes,
    sizeMB: Math.round(m.sizeBytes / 1024 / 1024),
    requirements: m.requirements,
    installed: isModelInstalled(m.id),
  }));
}

// Below the recommendation a model still runs, but partly or wholly on the CPU (much slower) or not at all.
// Cards and RAM report a little under their nominal size (an 8 GB card shows 8188 MiB), hence the 10% margin.
// With unified memory (Apple Silicon) the larger of the two recommendations must fit in RAM. A mixture-of-experts
// model (30B-A3B, 3B active per token) runs acceptably with part of it in RAM, so its VRAM shortfall only counts
// when RAM cannot hold that part on top of its own recommendation. Unknown VRAM (null) never warns.
function judgeHardwareFit(requirements, { vramGB, ramGB, unifiedMemory = false }) {
  const needVramGB = parseFloat(requirements.vram);
  const needRamGB = unifiedMemory ? Math.max(needVramGB, parseFloat(requirements.ram)) : parseFloat(requirements.ram);
  const vramShortGB = unifiedMemory || vramGB == null ? 0 : Math.max(0, needVramGB - vramGB);
  const ramForOffloadGB = requirements.moe ? needRamGB + vramShortGB : needRamGB;
  return {
    needVramGB,
    needRamGB,
    vramGB,
    ramGB,
    lowVram: vramShortGB > needVramGB * 0.1 && (!requirements.moe || ramGB < ramForOffloadGB * 0.9),
    lowRam: ramGB < needRamGB * 0.9,
  };
}

// Vulkan on Windows adds the shared system memory to total and reports it as unifiedSize (RTX 2060: total 41.4 GB,
// unified 35.0 GB), so the card's own memory is the difference. Almost none of its own means unified memory
// (Apple Silicon, integrated GPUs), where the model has to fit in RAM.
function gpuMemoryFromVramState({ total, unifiedSize }) {
  if (!(total > 0)) return null;
  const dedicatedGB = (total - unifiedSize) / 1024 ** 3;
  return dedicatedGB < 1 ? { vramGB: null, unifiedMemory: true } : { vramGB: dedicatedGB, unifiedMemory: false };
}

// This PC's graphics memory as node-llama-cpp sees it (CUDA, Vulkan or Metal), or null when it cannot tell.
async function readGpuMemory() {
  if (llamaHost) return llamaHost.call('readGpuMemory').catch(() => null);
  let llama = _llama;
  try {
    if (!llama) {
      prepareBundledCudaRuntime();
      const { getLlama } = await import('node-llama-cpp');
      llama = await getLlamaAuto(getLlama);
    }
    if (!llama.gpu) return null;
    return gpuMemoryFromVramState(await llama.getVramState());
  } catch (error) {
    console.warn(`[Local] GPU memory unknown, no download warning for VRAM: ${error.message}`);
    return null;
  } finally {
    if (llama && llama !== _llama) await llama.dispose().catch(() => {});
  }
}

// knownVramGB: the graphics memory when the caller already knows it (NVIDIA cards, from nvidia-smi); otherwise
// llama.cpp is asked (in the utility process when called from main). Outside main node-llama-cpp is loaded here
// either way, so its half-second module load happens at this early check and not when the first translation starts.
async function checkHardwareFit(modelId, knownVramGB = null) {
  const m = MODELS[modelId];
  if (!m) throw new Error(`Unknown model id: ${modelId}`);
  let gpu;
  if (knownVramGB > 0) {
    if (!llamaHost) await import('node-llama-cpp').catch(() => {});
    gpu = { vramGB: knownVramGB, unifiedMemory: false };
  } else {
    gpu = await readGpuMemory();
  }
  return judgeHardwareFit(m.requirements, {
    vramGB: gpu ? gpu.vramGB : null,
    ramGB: require('os').totalmem() / 1024 ** 3,
    unifiedMemory: Boolean(gpu?.unifiedMemory),
  });
}

function setDownloadProgressHandler(cb) {
  _onDownloadProgress = cb;
}

/**
 * Download model with progress callback.
 */
async function downloadModel(onProgress, signal, modelId = DEFAULT_MODEL_ID) {
  // 동일 모델에 대한 in-flight 다운로드는 공유
  if (_downloadPromises[modelId]) {
    if (onProgress) {
      if (!_downloadSubscribers.has(modelId)) _downloadSubscribers.set(modelId, new Set());
      _downloadSubscribers.get(modelId).add(onProgress);
      const cleanup = () => {
        _downloadSubscribers.get(modelId)?.delete(onProgress);
        if (!_downloadSubscribers.get(modelId)?.size) _downloadSubscribers.delete(modelId);
      };
      _downloadPromises[modelId].then(cleanup, cleanup);
    }
    return await waitForDownload(_downloadPromises[modelId], signal);
  }
  if (onProgress) {
    if (!_downloadSubscribers.has(modelId)) _downloadSubscribers.set(modelId, new Set());
    _downloadSubscribers.get(modelId).add(onProgress);
  }
  _downloadPromises[modelId] = _downloadModelImpl(signal, modelId).finally(() => {
    delete _downloadPromises[modelId];
    _downloadSubscribers.delete(modelId);
  });
  // The owner waits for the transfer itself to settle. Returning early on its abort
  // would let an immediate retry attach to the still-cancelling shared promise.
  return await _downloadPromises[modelId];
}

function waitForDownload(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason || new Error('Download cancelled'));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason || new Error('Download cancelled'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });
}

function installVerifiedModelFile(partialPath, destinationPath) {
  const backupPath = `${destinationPath}.previous-${process.pid}-${Date.now()}`;
  const hadDestination = fs.existsSync(destinationPath);
  if (hadDestination) fs.renameSync(destinationPath, backupPath);
  try {
    fs.renameSync(partialPath, destinationPath);
  } catch (error) {
    if (hadDestination) fs.renameSync(backupPath, destinationPath);
    throw error;
  }
  if (hadDestination) {
    try {
      fs.unlinkSync(backupPath);
    } catch (error) {
      console.warn(`[Local] installed model but could not remove replacement backup: ${error.message}`);
    }
  }
}

async function ensureModelIntegrity(modelId, signal = null) {
  const m = MODELS[modelId];
  if (!m) throw new Error(`Unknown model id: ${modelId}`);
  const modelPath = getModelPath(modelId);
  const stat = fs.statSync(modelPath);
  const cacheKey = `${stat.size}:${stat.mtimeMs}`;
  if (_validatedModelFiles.get(modelPath) === cacheKey) return;
  if (readVerifiedStore()[modelPath] === `${cacheKey}:${m.sha256}`) {
    _validatedModelFiles.set(modelPath, cacheKey);
    return;
  }
  const digest = await sha256File(modelPath, signal);
  if (digest !== m.sha256) {
    // isModelInstalled only checks size, so a corrupt file would block every run and the download button.
    // Removing it lets the next run download the model again.
    try {
      fs.rmSync(modelPath, { force: true });
    } catch (error) {
      console.warn(`[Local] could not remove corrupt model file: ${error.message}`);
    }
    throw new Error(
      `LOCAL_MODEL_INTEGRITY: SHA-256 verification failed (${modelId}); the file was removed and will be downloaded again`
    );
  }
  rememberVerified(modelPath, m.sha256);
}

// Files main already hashed (a finished download), passed to the utility process so it does not hash them again; the
// size:mtime key still has to match the file there.
function trustVerifiedModelFiles(entries = []) {
  for (const [modelPath, cacheKey] of entries) _validatedModelFiles.set(modelPath, cacheKey);
}

async function _downloadModelImpl(signal, modelId) {
  const m = MODELS[modelId];
  if (!m) throw new Error(`Unknown model id: ${modelId}`);
  const dir = getModelsDir();
  fs.mkdirSync(dir, { recursive: true });
  const dest = getModelPath(modelId);
  const tmp = dest + '.tmp';
  const emitProgress = (percent, downloaded, total) => {
    const progress = { modelId, percent, downloaded, total };
    for (const sub of _downloadSubscribers.get(modelId) || []) {
      try {
        sub(progress);
      } catch (_e) {}
    }
    try {
      _onDownloadProgress?.(progress);
    } catch (_e) {}
  };
  const activeDownloads = new Set();
  const abortDownloads = () => {
    for (const tracker of activeDownloads) {
      tracker.cancelled = true;
      tracker.controller?.abort();
      tracker.writer?.destroy();
    }
  };
  signal?.addEventListener('abort', abortDownloads, { once: true });
  try {
    await downloadVerifiedFile({
      axios,
      assertDownloadDiskSpace,
      url: getModelUrl(modelId),
      partialPath: tmp,
      label: m.displayName,
      expectedSize: m.sizeBytes,
      sha256: m.sha256,
      onProgress: emitProgress,
      activeDownloads,
      isCancelled: () => Boolean(signal?.aborted),
    });
    if (signal?.aborted) throw signal.reason || new Error('Download cancelled');
    installVerifiedModelFile(tmp, dest);
    rememberVerified(dest, m.sha256);
    return dest;
  } finally {
    signal?.removeEventListener('abort', abortDownloads);
  }
}

function deleteModel(modelId = DEFAULT_MODEL_ID) {
  try {
    fs.unlinkSync(getModelPath(modelId));
  } catch {}
}

// CUDA on Windows counts VRAM other apps hold as free, and the driver spills an over-commit into shared system
// memory instead of failing: 7B Q4 fitted 28/33 layers with ~1.7 GB used elsewhere and gave no token in 200 s.
// Capping the fit at the free VRAM nvidia-smi measures picked 22 layers and ran normally.
// Vulkan counts shared system memory as VRAM on a discrete card (Windows, RTX 2060: total 41.4 GB of which 35.0 GB
// shared), so the fit put all of 30B-A3B IQ2 on the 6 GB card and the load failed with ErrorOutOfDeviceMemory. Discrete
// cards are capped at their own free memory; integrated GPUs (almost no memory of their own) keep llama's estimate.
async function capVramToMeasuredFree(llama) {
  if (llama.gpu === 'vulkan') {
    try {
      const { total, used, unifiedSize } = await llama.getVramState();
      const dedicated = total - unifiedSize;
      // node-llama-cpp's own padding (8%, at most 1.6 GB) is sized from the inflated total, so size it from the card.
      if (unifiedSize > 0 && dedicated >= 1024 ** 3)
        await llama.setVramCap(Math.max(0, dedicated - used - Math.min(dedicated * 0.08, 1.6 * 1024 ** 3)));
    } catch (error) {
      console.warn(`[Local] Vulkan VRAM reading unavailable, using node-llama-cpp's estimate: ${error.message}`);
    }
    return;
  }
  if (process.platform !== 'win32' || llama.gpu !== 'cuda') return;
  try {
    const { stdout } = await require('util').promisify(require('child_process').execFile)(
      path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe'),
      ['--query-gpu=memory.used,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 5000, windowsHide: true }
    );
    const rows = stdout.trim().split(/\r?\n/);
    // shortcut: with several GPUs we cannot tell which one llama.cpp fills, so keep its own estimate.
    if (rows.length !== 1) return;
    const [usedMiB, totalMiB] = rows[0].split(',').map(Number);
    if (!(usedMiB >= 0 && totalMiB > usedMiB)) return;
    await llama.setVramCap(Math.max(0, (totalMiB - usedMiB) * 1024 ** 2 - llama.vramPaddingSize));
  } catch (error) {
    console.warn(`[Local] nvidia-smi VRAM reading unavailable, using node-llama-cpp's estimate: ${error.message}`);
  }
}

// A prompt that outlasts the timeout on a partly offloaded model is a VRAM stall, not a slow cue: while another
// program is using the GPU, Windows keeps swapping this model's VRAM out and back in. Retrying on the same GPU repeats
// the stall and the CPU needs no VRAM, so the rest of the job runs there.
function isPartialOffloadStall(error) {
  return (
    /LOCAL_TIMEOUT/.test(String(error?.message)) &&
    _currentGpuMode === 'auto' &&
    _model?.gpuLayers > 0 &&
    _model.gpuLayers < _model.fileInsights?.totalLayers
  );
}

// CUDA may only be loaded from an activated, verified pack. While the pack is not active (still downloading,
// failed, rejected) CUDA is excluded from node-llama-cpp's automatic choice, so nothing a stale or unverified file
// could offer is ever picked; Vulkan/CPU are used. node-llama-cpp also detects the available compute layers only
// once per process, so when it first ran before the pack was active it never lists CUDA again: after activation
// CUDA is requested explicitly (falling back to 'auto' if that fails). A start with the pack already active, or a
// build that needs no pack, takes the plain 'auto' call as before.
let _llamaFirstUsePackActive = null;
async function getLlamaAuto(getLlama) {
  const packActive = cudaPack.isActive();
  if (_llamaFirstUsePackActive === null) _llamaFirstUsePackActive = packActive;
  if (!packActive) return getLlama({ gpu: { type: 'auto', exclude: ['cuda'] }, build: 'never' });
  if (!_llamaFirstUsePackActive) {
    try {
      return await getLlama({ gpu: 'cuda', build: 'never' });
    } catch (error) {
      console.warn(
        `[Local] CUDA unavailable after the CUDA pack was installed (${error.message}); using auto selection`
      );
    }
  }
  return getLlama({ gpu: 'auto', build: 'never' });
}

function prepareBundledCudaRuntime() {
  if (process.platform !== 'win32' || !process.resourcesPath || !cudaPack.isActive()) return;
  const directory = path.join(process.resourcesPath, 'whisper-cpp');
  const dlls = ['cudart64_12.dll', 'cublas64_12.dll', 'cublasLt64_12.dll'];
  if (!dlls.every((name) => fs.existsSync(path.join(directory, name)))) return;
  // Both CUDA backends share these cuBLAS DLLs in packaged builds. PATH also
  // reaches node-llama-cpp's probe child; prefer our pinned DLLs over system CUDA.
  const entries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  process.env.PATH = [directory, ...entries.filter((entry) => entry.toLowerCase() !== directory.toLowerCase())].join(
    path.delimiter
  );
}

/**
 * Load model into memory.
 * @param {string} device - 'auto' (GPU 우선) 또는 'cpu'
 * @param {string} modelId - a MODELS key
 */
async function loadModelUnlocked(device = 'auto', modelId = DEFAULT_MODEL_ID, signal = null) {
  // 이 모델로 GPU 시도가 이미 실패했다면 같은 실패를 다시 반복하지 않는다.
  // (자막은 줄 단위로 번역되므로 매 실패가 줄마다 누적된다)
  const desiredMode = device === 'cpu' || _gpuUnusableModels.has(modelId) ? 'cpu' : 'auto';
  // A model loaded before the CUDA pack became active is on Vulkan/CPU for good: reload it for the next job.
  if (
    _model &&
    _currentGpuMode === desiredMode &&
    _currentModelId === modelId &&
    _loadedWithPack === cudaPack.isActive()
  )
    return;
  await ensureModelIntegrity(modelId, signal);
  if (_loadPromise) return _loadPromise;
  _loadPromise = (async () => {
    // translateLocal이 잡은 mutex 안에서 다시 unloadModel의 mutex를 기다리면 교착된다.
    if (_model || _llama) await disposeModel();
    const packActiveAtLoad = cudaPack.isActive();
    prepareBundledCudaRuntime();
    const { getLlama } = await import('node-llama-cpp');
    let mode = desiredMode;
    try {
      _llama = mode === 'cpu' ? await getLlama({ gpu: false, build: 'never' }) : await getLlamaAuto(getLlama);
      await capVramToMeasuredFree(_llama);
      // Budget layers for the fixed 2048 context; plain 'auto' leaves a 7B on 6 GB cards needlessly on CPU.
      // node-llama-cpp 3.22 defaults flash attention to "auto"; keep the 3.18 behaviour.
      _model = await _llama.loadModel({
        modelPath: getModelPath(modelId),
        loadSignal: signal,
        gpuLayers: { fitContext: { contextSize: 2048 } },
        defaultContextFlashAttention: false,
      });
    } catch (error) {
      // GPU 자동 모드에서 CUDA/VRAM 계열 실패면 같은 모델을 CPU로 1회 재시도한다.
      // (구형 카드/드라이버/VRAM 부족은 GPU 로드만 실패하고 CPU는 동작한다)
      if (mode !== 'auto' || !isGpuRelatedError(error)) {
        // 로드 실패로 파편으로 남은 _llama/_model을 정리한다 (MED 6).
        await disposeModel();
        throw error;
      }
      console.warn(`[Local] GPU 로드 실패 → CPU로 폴백: ${error.message}`);
      notifyUser(`로컬 번역: GPU를 사용할 수 없어 CPU로 진행합니다 (${error.message})`);
      await disposeModel();
      _gpuUnusableModels.add(modelId);
      mode = 'cpu';
      try {
        _llama = await getLlama({ gpu: false, build: 'never' });
        _model = await _llama.loadModel({
          modelPath: getModelPath(modelId),
          loadSignal: signal,
          defaultContextFlashAttention: false,
        });
      } catch (cpuError) {
        await disposeModel();
        throw new Error(
          `LOCAL_MODEL_LOAD: GPU (${error.message}) and CPU (${cpuError.message}) could not load the model`
        );
      }
    }
    _currentGpuMode = mode;
    _currentModelId = modelId;
    _loadedWithPack = packActiveAtLoad;
    console.log(`[Local] 모델 로드 완료 (id=${modelId}, device=${mode}, gpuLayers=${_model?.gpuLayers ?? 'n/a'})`);
  })().finally(() => {
    _loadPromise = null;
  });
  return _loadPromise;
}

// GPU 로드 실패와 관련된 오류 메시지 판정 (VRAM 부족/드라이버/CUDA 등).
// CPU 폴백은 이 계열 실패에만 적용해 다른 원인(파일 손상 등)을 숨기지 않는다.
// A Vulkan allocation failure reaches JS only as "Failed to load model" (the cause is on stderr), hence that phrase.
function isGpuRelatedError(error) {
  const msg = String(error?.message || error || '').toLowerCase();
  return /cuda|cublas|vram|out of memory|out-of-memory|oom|gpu|nvidia|illegal memory|driver|device memory|failed to load model/i.test(
    msg
  );
}

async function loadModel(device = 'auto', modelId = DEFAULT_MODEL_ID, signal = null) {
  if (llamaHost) return llamaHost.call('loadModel', device, modelId);
  const release = await acquireTranslateLock();
  try {
    return await loadModelUnlocked(device, modelId, signal);
  } finally {
    release();
  }
}

/**
 * Translate text using local HY-MT model.
 * @param {string} text
 * @param {string} targetLang - 2-letter code
 * @param {string} device - 'auto' | 'cpu'
 * @param {string} modelId - a MODELS key
 */
async function translateLocal(text, targetLang, device = 'auto', modelId = DEFAULT_MODEL_ID) {
  for await (const result of translateLocalBatch([text], targetLang, device, modelId, 1)) {
    if (result.error) throw result.error;
    return result.translation;
  }
}

function isMemoryError(error) {
  return /out.?of.?memory|\boom\b|insufficient.*memory|not enough.*memory|vram|failed to alloc|memory allocation/i.test(
    String(error?.message || error)
  );
}

// ponytail: bounded windows preserve ordering without a background worker queue.
// Each context owns its KV cache; only the read-only model weights are shared.
async function* translateLocalBatch(
  texts,
  targetLang,
  device = 'auto',
  modelId = DEFAULT_MODEL_ID,
  concurrency,
  requestedGroupSize = CUE_GROUP_SIZE
) {
  if (!texts.length) return;
  if (llamaHost) {
    yield* translateInLlamaHost(texts, targetLang, device, modelId, concurrency, requestedGroupSize);
    return;
  }
  const groupSize = SINGLE_CUE_TARGETS.has(targetLang) ? 1 : requestedGroupSize;
  const controller = new AbortController();
  const { signal } = controller;
  _activeAbortControllers.add(controller);
  const started = Date.now();
  let release;
  try {
    release = await acquireTranslateLock(signal);
    let ready = false;
    let timeoutStreak = 0;
    const sampled = new Map();
    for (let index = 0; index < texts.length; ) {
      signal.throwIfAborted();
      if (!texts[index]?.trim()) {
        yield { index: index, translation: texts[index++] };
        continue;
      }
      try {
        checkedPrompt(texts[index].trim(), targetLang);
      } catch (error) {
        yield { index: index++, error };
        continue;
      }
      if (!ready) {
        if (concurrency === undefined) {
          const translations = await selectLocalConcurrency(texts.slice(index), targetLang, device, modelId, signal);
          for (const [offset, translation] of translations) sampled.set(index + offset, translation);
        } else {
          await prepareLocal(device, modelId, signal, Math.min(texts.length - index, concurrency));
        }
        if (texts.length > 1) {
          notifyUser(
            `로컬 번역: 실행 정보 (model=${modelId}, backend=${_llama.gpu || 'cpu'}, gpuLayers=${_model.gpuLayers}, workers=${_sessions.length}, cues=group${groupSize})`
          );
        }
        ready = true;
      }
      // One unit per context: a group of neighbouring cues, or a single cue.
      const units = [];
      for (let start = index; units.length < _sessions.length && start < texts.length; ) {
        const end = cueGroupEnd(texts, start, groupSize, targetLang, sampled);
        units.push({ start, cues: texts.slice(start, end) });
        start = end;
      }
      const results = (
        await Promise.allSettled(
          units.map(({ start, cues }, slot) => {
            if (cues.length > 1) return translateCuesWithSession(cues, targetLang, _sessions[slot], signal);
            if (sampled.has(start)) return sampled.get(start);
            return translateCue(cues[0], targetLang, _sessions[slot], signal);
          })
        )
      ).flatMap((result, k) => {
        if (units[k].cues.length === 1) return [result];
        return result.status === 'fulfilled' ? result.value : units[k].cues.map(() => result);
      });
      signal.throwIfAborted();
      const fatal = results.find(
        (result) =>
          result.status === 'rejected' && !/LOCAL_UNTRANSLATED|LOCAL_TEXT_TOO_LONG/.test(String(result.reason?.message))
      );
      if (fatal) {
        if (isPartialOffloadStall(fatal.reason)) {
          console.warn(
            `[Local] GPU 부분 오프로드 상태에서 번역 시간 초과 → CPU로 폴백 (gpuLayers=${_model.gpuLayers})`
          );
          notifyUser(`로컬 번역: GPU 메모리가 부족해 CPU로 진행합니다 (${fatal.reason.message})`);
          _gpuUnusableModels.add(modelId);
          // All native calls have settled before disposal. The same cues are redone on the CPU.
          await disposeModel();
          ready = false;
          continue;
        }
        if (_sessions.length > 1 && isMemoryError(fatal.reason)) {
          _parallelUnavailableModels.add(modelId);
          // All native calls have settled before disposal. Retry on the same GPU,
          // not on CPU, and do not repeat this parallel failure on every subtitle.
          reportParallelFallback(fatal.reason, modelId, 'translation');
          await disposeContexts();
          ready = false;
          continue;
        }
        throw fatal.reason;
      }
      for (const result of results) {
        signal.throwIfAborted();
        timeoutStreak = result.reason?.cueTimeout ? timeoutStreak + 1 : 0;
        if (timeoutStreak >= LOCAL_TIMEOUT_STREAK_LIMIT) {
          throw new Error(`LOCAL_TIMEOUT: ${timeoutStreak} cues in a row timed out twice`);
        }
        yield result.status === 'fulfilled'
          ? { index: index++, translation: targetLang === 'ko' ? koreanPunctuation(result.value) : result.value }
          : { index: index++, error: result.reason };
      }
    }
    signal.throwIfAborted();
    if (texts.length > 1) {
      notifyUser(
        `로컬 번역: 처리 완료 (segments=${texts.length}, seconds=${((Date.now() - started) / 1000).toFixed(1)})`
      );
    }
  } catch (error) {
    // A cancelled waiter does not own the active job's contexts.
    if (release) await disposeContexts();
    throw error;
  } finally {
    release?.();
    _activeAbortControllers.delete(controller);
  }
}

// Main side of translateLocalBatch: a missing model is downloaded here (shared with the Models page download and its
// progress), then the host translates. abortTranslation reaches both steps.
async function* translateInLlamaHost(texts, ...args) {
  const [, , modelId] = args;
  const controller = new AbortController();
  _activeAbortControllers.add(controller);
  try {
    if (texts.some((text) => text?.trim())) await downloadMissingModel(modelId, controller.signal);
    controller.signal.throwIfAborted();
    yield* llamaHost.translateLocalBatch([texts, ...args], controller.signal);
  } finally {
    _activeAbortControllers.delete(controller);
  }
}

// Hy-MT keeps Japanese 。、 and fullwidth ？！， in Korean ('-안녕하세요。'). Korean subtitles use . , ? ! with a space before the next word.
function koreanPunctuation(text) {
  const ascii = { '。': '.', '？': '?', '！': '!' };
  return text
    .replace(/\s*[、，]\s*(?=[\p{P}\p{S}]|$)/gu, ',')
    .replace(/\s*[、，]\s*/g, ', ')
    .replace(/[。？！](?=[^\s\p{P}\p{S}])/gu, (mark) => `${ascii[mark]} `)
    .replace(/[。？！]/g, (mark) => ascii[mark]);
}

function checkedPrompt(text, targetLang) {
  // 컨텍스트 사전 체크: Hy-MT는 contextSize 2048 고정이고 출력에 maxTokens 1024를
  // 쓰므로, 입력이 길면 조용히 잘리는 대신 명확한 에러로 알린다 (모델 로드/다운로드 전에).
  // 대략 토큰 수: 라틴 계열 ~4글자당 1토큰 + CJK 글자당 ~1토큰 (문자 수 상한 추정).
  // 안전하게 입력 예산을 900토큰으로 잡는다 (2048 - 1024 출력 - 마진).
  const precheckPrompt = buildTranslationPrompt(text, targetLang);
  const approxTokens = approxPromptTokens(precheckPrompt);
  if (approxTokens > 900) {
    throw new Error(
      `LOCAL_TEXT_TOO_LONG: 입력 자막이 로컬 모델 컨텍스트(2048)를 초과할 수 있습니다 ` +
        `(추정 ${approxTokens} 토큰). 문장을 짧게 나눠 다시 시도하세요.`
    );
  }

  return precheckPrompt;
}

function approxPromptTokens(prompt) {
  const cjkChars = (prompt.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
  return Math.ceil(prompt.length / 4) + cjkChars;
}

// Only plain neighbouring cues join; empty, multi-line, sampled, fixed-interjection or oversized cues stay single.
// Speaker changes do not split a group: the caller strips and re-adds the '-' per cue.
function cueGroupEnd(texts, start, groupSize, targetLang, sampled) {
  const joinable = (i) =>
    i < texts.length &&
    texts[i]?.trim() &&
    !/[|｜\n]/.test(texts[i].trim()) &&
    !sampled.has(i) &&
    !fixedKoreanInterjection(texts[i].trim(), targetLang);
  let end = start + 1;
  if (!joinable(start)) return end;
  while (
    end - start < groupSize &&
    joinable(end) &&
    approxPromptTokens(
      buildGroupPrompt(
        texts.slice(start, end + 1).map((t) => t.trim()),
        targetLang
      )
    ) <= 900
  ) {
    end++;
  }
  return end;
}

// Compare identical length-stratified subtitles, not different consecutive windows.
// ponytail: per-job sampling avoids stale device/model/workload caches. It is a
// bounded estimate, not a guarantee of the globally fastest concurrency.
async function selectLocalConcurrency(texts, targetLang, device, modelId, signal) {
  const sampled = new Map();
  const valid = texts
    .map((text, index) => ({ text, index }))
    .filter(({ text }) => {
      if (!text?.trim()) return false;
      try {
        checkedPrompt(text.trim(), targetLang);
        return true;
      } catch {
        return false;
      }
    });
  await prepareLocal(device, modelId, signal, 1);
  const sampleCount = Math.min(valid.length, 32, Math.max(8, Math.floor(valid.length / 64)));
  // No point benchmarking when the sample would finish the entire job.
  if (valid.length <= sampleCount) return sampled;
  const limit = await getLocalConcurrencyLimit(sampleCount, modelId);
  if (limit <= 1) return sampled;
  const sorted = [...valid].sort((a, b) => a.text.length - b.text.length);
  const samples = Array.from(
    { length: sampleCount },
    (_, i) => sorted[Math.floor(((i + 0.5) * sorted.length) / sampleCount)]
  );
  const started = performance.now();
  const measure = async (keep = false) => {
    const start = performance.now();
    for (let i = 0; i < samples.length; i += _sessions.length) {
      const results = await Promise.allSettled(
        samples
          .slice(i, i + _sessions.length)
          .map(({ text }, slot) => translateWithSession(text, targetLang, _sessions[slot], signal))
      );
      signal.throwIfAborted();
      const failure =
        results.find(
          (r) => r.status === 'rejected' && !/LOCAL_UNTRANSLATED|LOCAL_TEXT_TOO_LONG/.test(String(r.reason?.message))
        ) || results.find((r) => r.status === 'rejected');
      if (failure) throw failure.reason;
      if (keep) results.forEach((result, slot) => sampled.set(samples[i + slot].index, result.value));
    }
    return Math.max(0.01, performance.now() - start);
  };
  let best = 1;
  try {
    // Warm first-use kernels before comparing. The warmup cost still counts below.
    await translateWithSession(samples[0].text, targetLang, _sessions[0], signal);
    const baseline = await measure(true);
    const remaining = valid.length - sampled.size;
    let bestTime = baseline;
    let setupPerContext = 0;
    for (let candidate = 2; candidate <= limit; candidate = Math.min(limit, candidate * 2)) {
      // Start optimistically, then fit the scalable fraction to measured speedup.
      // Weak scaling should not trigger another costly probe on a short job.
      const scalable = best === 1 ? 1 : Math.min(1, Math.max(0, (1 - bestTime / baseline) / (1 - 1 / best)));
      const predicted = baseline * (1 - scalable + scalable / candidate);
      const probeCost = predicted + setupPerContext * (candidate - best);
      if (((bestTime - predicted) * remaining) / sampleCount <= probeCost) break;
      const before = performance.now();
      await prepareLocal(device, modelId, signal, candidate);
      if (_sessions.length < candidate) break;
      const measured = await measure();
      const setup = performance.now() - before - measured;
      const gain = bestTime - measured;
      const projectedSaving = (gain * remaining) / sampleCount;
      console.log(
        `[Local] Auto probe workers=${candidate}, sample=${sampleCount}, ms=${measured.toFixed(1)}, setupMs=${setup.toFixed(1)}`
      );
      // Prefer fewer contexts for marginal/noisy gains or unamortized setup.
      if (gain < bestTime * 0.05 || projectedSaving <= setup + measured) break;
      setupPerContext = Math.max(0, setup) / (candidate - best);
      best = candidate;
      bestTime = measured;
      if (candidate === limit) break;
    }
    // Reuse baseline output. Probe costs are already spent: reverting a measured
    // faster choice cannot recover them and would only slow the remaining work.
    const overhead = performance.now() - started - baseline;
    console.log(`[Local] Auto selection workers=${best}, overheadMs=${overhead.toFixed(1)}`);
  } catch (error) {
    signal.throwIfAborted();
    if (isMemoryError(error)) {
      _parallelUnavailableModels.add(modelId);
      reportParallelFallback(error, modelId, 'calibration');
      await disposeContexts(); // All sample calls settled; retire even the failing first context.
      best = 1;
    } else if (/LOCAL_UNTRANSLATED|LOCAL_TEXT_TOO_LONG|LOCAL_TIMEOUT/.test(String(error?.message))) {
      best = 1; // Leave cue-level errors, a stalled sample included, to the ordered, normal translation path.
    } else {
      throw error;
    }
  }
  await prepareLocal(device, modelId, signal, best);
  return sampled;
}

async function getLocalConcurrencyLimit(requested, modelId) {
  const totalLayers = _model.fileInsights?.totalLayers;
  if (
    !Number.isFinite(requested) ||
    !(requested > 1) ||
    _llama.gpu !== 'cuda' ||
    !(_model.gpuLayers > 0 && _model.gpuLayers >= totalLayers) ||
    _parallelUnavailableModels.has(modelId)
  )
    return 1;
  try {
    const context = _contexts[0];
    const { cpuRam, gpuVram } = _model.fileInsights.estimateContextResourceRequirements({
      contextSize: 2048,
      modelGpuLayers: _model.gpuLayers,
      sequences: 1,
      batchSize: context.batchSize,
      // The deprecated V1 estimator treats any truthy value, including "auto", as enabled.
      flashAttention: context.flashAttention === true,
    });
    const { free } = await _llama.getVramState();
    if (!Number.isFinite(gpuVram) || gpuVram <= 0 || !Number.isFinite(cpuRam) || cpuRam < 0 || !Number.isFinite(free))
      return 1;
    const ramSlots =
      cpuRam > 0 ? Math.floor((require('os').freemem() - LOCAL_MEMORY_RESERVE) / cpuRam) : Math.floor(requested);
    // Existing extra contexts already occupy memory. Count them back into the budget.
    const extra = _contexts.length - 1 + Math.min(ramSlots, Math.floor((free - LOCAL_MEMORY_RESERVE) / gpuVram));
    return Math.max(1, Math.min(Math.floor(requested), 1 + extra));
  } catch (error) {
    console.warn(`[Local] Resource estimate unavailable, using one context: ${error.message}`);
    return 1;
  }
}

async function downloadMissingModel(modelId, signal) {
  if (isModelInstalled(modelId)) return;
  console.log(`[Local] 모델 미설치 감지 (${modelId}) → 자동 다운로드 시작...`);
  await downloadModel(
    (p) => {
      console.log(
        `[Local] 다운로드 ${p.percent}% (${Math.round(p.downloaded / 1024 / 1024)}MB / ${Math.round(p.total / 1024 / 1024)}MB)`
      );
    },
    signal,
    modelId
  );
}

async function prepareLocal(device, modelId, signal, concurrency) {
  _maybeCleanupLegacy();
  await downloadMissingModel(modelId, signal);

  try {
    await withTimeout(
      async (operationSignal) => {
        await loadModelUnlocked(device, modelId, operationSignal);
        if (!_contexts.length) {
          try {
            _contexts.push(await _model.createContext({ contextSize: 2048, createSignal: operationSignal }));
          } catch (error) {
            // VRAM이 빠듯한 카드에서는 7B 모델의 부분 오프로드 로드가 성공하고
            // 컨텍스트 생성에서만 VRAM 부족으로 실패한다. 이 단계가 폴백 밖에 있으면
            // CPU로는 멀쩡히 돌아가는 번역이 그대로 실패한다.
            if (operationSignal.aborted || _currentGpuMode !== 'auto' || !isGpuRelatedError(error)) throw error;
            // The VRAM pre-check over-reserves on partly offloaded models (a 7B Q4 does fit a 6 GB card).
            // A genuine allocation failure still ends in the CPU fallback below.
            const context = await _model
              .createContext({ contextSize: 2048, createSignal: operationSignal, ignoreMemorySafetyChecks: true })
              .catch((retryError) => {
                if (operationSignal.aborted) throw retryError;
                return null;
              });
            if (context) {
              _contexts.push(context);
            } else {
              console.warn(`[Local] GPU 컨텍스트 생성 실패 → CPU로 폴백: ${error.message}`);
              notifyUser(`로컬 번역: GPU 메모리가 부족해 CPU로 진행합니다 (${error.message})`);
              _gpuUnusableModels.add(modelId);
              await disposeModel();
              await loadModelUnlocked('cpu', modelId, operationSignal);
              _contexts.push(await _model.createContext({ contextSize: 2048, createSignal: operationSignal }));
            }
          }
        }
      },
      LOCAL_LOAD_TIMEOUT_MS,
      signal
    );
    const { LlamaChatSession } = await import('node-llama-cpp');
    if (!_sessions.length) {
      _sessions.push(new LlamaChatSession({ contextSequence: _contexts[0].getSequence(), chatWrapper: 'auto' }));
    }
    const limit = await getLocalConcurrencyLimit(concurrency, modelId);
    await disposeContexts(limit);
    while (_contexts.length < limit) {
      signal.throwIfAborted();
      try {
        const context = await withTimeout(
          (operationSignal) => _model.createContext({ contextSize: 2048, createSignal: operationSignal }),
          LOCAL_LOAD_TIMEOUT_MS,
          signal
        );
        _contexts.push(context);
        _sessions.push(new LlamaChatSession({ contextSequence: context.getSequence(), chatWrapper: 'auto' }));
      } catch (error) {
        // Native init can erase the allocation reason into this exact wrapper error.
        if (signal.aborted || (!isMemoryError(error) && error.message !== 'Failed to create context')) throw error;
        console.warn(`[Local] Additional context failed; keeping one context: ${error.message}`);
        _parallelUnavailableModels.add(modelId);
        reportParallelFallback(error, modelId, 'context-creation', limit);
        await disposeContexts(1);
        break;
      }
    }
    console.log(`[Local] contexts=${_contexts.length}, backend=${_llama.gpu || 'cpu'}, gpuLayers=${_model.gpuLayers}`);
  } catch (error) {
    await disposeModel();
    throw error;
  }
}

async function translateWithSession(text, targetLang, session, signal) {
  signal.throwIfAborted();
  if (!text?.trim()) return text;
  text = text.trim();
  const fixed = fixedKoreanInterjection(text, targetLang);
  if (fixed) return fixed;
  const prompt = checkedPrompt(text, targetLang);
  const maxTokens = maxTokensFor([text]);
  session.resetChatHistory();

  // Each prompt, including echo retries, stays inside its own context.
  let response = (
    await withTimeout(
      (operationSignal) =>
        session.prompt(prompt, { ...samplingForLoadedModel(), maxTokens, temperature: 0, signal: operationSignal }),
      LOCAL_OPERATION_TIMEOUT_MS,
      signal
    )
  ).trim();

  // 원문을 그대로 돌려주거나 가나 소리만 한글로 옮긴 답은 번역이 아니다.
  const unusable = (answer) =>
    looksUntranslated(answer, text, targetLang) || isTransliteration(answer, text, targetLang);
  if (unusable(response)) {
    console.warn(`[Local] 번역 결과가 원문 그대로이거나 소리만 옮김 → 재시도: "${text.substring(0, 40)}"`);
    session.resetChatHistory();
    response = (
      await withTimeout(
        (operationSignal) =>
          session.prompt(prompt, { ...samplingForLoadedModel(), maxTokens, temperature: 0.7, signal: operationSignal }),
        LOCAL_OPERATION_TIMEOUT_MS,
        signal
      )
    ).trim();
  }

  if (unusable(response)) {
    // 소리만 있는 가나 줄('ちょちょちょちょ')은 다시 물어도 그대로다.
    // 한국어면 소리대로 한글로 쓴다. 'そうですね' 같은 진짜 말은 소리로 옮기지 않는다.
    if (targetLang === 'ko' && isKanaSound(text)) return kanaToHangul(text);
    // 상위(translator.js translateBatch)가 원문을 그대로 두고 사용자 로그에 남긴다(로컬 번역에는 온라인 폴백이 없다).
    // 세션은 정상이므로 dispose하지 않는다.
    throw new Error(`LOCAL_UNTRANSLATED: model returned untranslated text for "${text.substring(0, 40)}"`);
  }
  return replaceResidue(response, targetLang, session, signal);
}

// One stalled prompt (a GPU slowdown) must not fail a long file:
// retry the cue once, then keep its source like other per-cue failures. The session is reused because a timeout
// only surfaces after the prompt honoured the abort, and a new context can fail the VRAM check on a partly offloaded 7B.
async function translateCue(text, targetLang, session, signal) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await translateWithSession(text, targetLang, session, signal);
    } catch (error) {
      if (signal.aborted || !/LOCAL_TIMEOUT/.test(String(error?.message)) || isPartialOffloadStall(error)) throw error;
      const source = text.trim().substring(0, 40);
      if (attempt === 2) {
        throw Object.assign(new Error(`LOCAL_UNTRANSLATED: timed out twice for "${source}"`), { cueTimeout: true });
      }
      console.warn(`[Local] 한 줄 번역 시간 초과 → 한 번 더 시도: "${source}"`);
    }
  }
}

// Retranslating the whole cue rarely clears a leftover word; the word alone usually does (7B ja→ko: 2 of 2).
async function replaceResidue(response, targetLang, session, signal) {
  const residue = residuePattern(targetLang);
  for (const run of new Set((residue && response.match(residue)) || [])) {
    session.resetChatHistory();
    const word = (
      await withTimeout(
        (operationSignal) =>
          session.prompt(buildTranslationPrompt(run, targetLang), {
            ...samplingForLoadedModel(),
            maxTokens: maxTokensFor([run]),
            temperature: 0,
            signal: operationSignal,
          }),
        LOCAL_OPERATION_TIMEOUT_MS,
        signal
      )
    )
      .trim()
      .replace(/[.。]$/, '');
    if (word && !word.match(residue) && word.length <= run.length * 4 + 4) response = response.replaceAll(run, word);
  }
  return targetLang === 'ko' ? kanaToHangul(response) : response;
}

// A cue that is only a Japanese interjection or laugh has one Korean rendering; the models varied ('よいしょ' → '요이쇼'). Ambiguous words (まあまあ, ちょっと,
// いや, うん) stay with the model. The speaker '-' and punctuation around the word are kept; a cue with any other word is not matched.
function fixedKoreanInterjection(text, targetLang) {
  if (targetLang !== 'ko') return null;
  const match = text.match(/^([\s\p{P}]*)([\u3040-\u30ff]+)([\s\p{P}]*)$/u);
  if (!match) return null;
  const kana = match[2]
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/ー/g, '');
  const korean = /^(よいしょ|よっこいしょ|よいしょっと)$/.test(kana)
    ? '영차'
    : /^ふ{2,}$/.test(kana) && '후'.repeat(kana.length);
  return korean ? match[1] + korean + match[3] : null;
}

// 소리로 볼 가나 줄: 한 음절(え?, キッ, きゃ), 같은 가나 반복(ああ, うふふ, あははは), 같은 두 글자 세 번 이상(ちょちょちょ,
// まあまあまあ). 화자 '-', 문장부호, ー·っ·〜는 뺀다. もしもし·いろいろ(두 글자 두 번)나 そうですね는 말로 본다.
// shortcut: 'いい'·'ここ' 같은 한 글자 반복 낱말도 소리로 본다. 모델이 그런 줄을 두 번 그대로 돌려줄 때만 걸린다.
function isKanaSound(text) {
  if (!/^[\u3040-\u30ff\p{P}\s]+$/u.test(text)) return false;
  const kana = text
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[^\u3041-\u3096]|[っ]/g, '');
  return /^(?:.[ぁぃぅぇぉゃゅょゎ]?|.?(.)\1+|(..)\2{2,})$/u.test(kana);
}

// 낱말만 다시 번역해도 남는 가나는 소리를 옮기다 만 것이다('카ンドー', '키ッ').
// 일본어 외래어 표기법대로 한글로 옮긴다: ン·ッ는 앞 글자 받침 ㄴ·ㅅ, ー는 뺀다. 한자는 그대로 둔다.
const KANA =
  'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわゐゑをがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽゔゎゕゖ';
const KANA_HANGUL =
  '아이우에오카키쿠케코사시스세소타치쓰테토나니누네노하히후헤호마미무메모야유요라리루레로와이에오가기구게고자지즈제조다지즈데도바비부베보파피푸페포부와카케';
const SMALL_VOWEL = { ぁ: 0, ぃ: 20, ぅ: 13, ぇ: 5, ぉ: 8, ゃ: 2, ゅ: 17, ょ: 12 }; // 한글 중성 번호
function kanaToHangul(text) {
  const out = [];
  const last = () => out[out.length - 1];
  const open = () => /[\uac00-\ud7a3]/.test(last() || '') && (last().charCodeAt(0) - 0xac00) % 28 === 0;
  const setFinal = (n) => (out[out.length - 1] = String.fromCharCode(last().charCodeAt(0) + n));
  let prev = '';
  for (const ch of String(text)) {
    const code = ch.charCodeAt(0);
    const k = code >= 0x30a1 && code <= 0x30f6 ? String.fromCharCode(code - 0x60) : ch; // 가타카나 → 히라가나
    if (KANA.includes(k)) out.push(KANA_HANGUL[KANA.indexOf(k)]);
    else if (k === 'ん') open() ? setFinal(4) : out.push('응');
    else if (k === 'っ') open() && setFinal(19);
    else if (k in SMALL_VOWEL && !open()) out.push('아이우에오야유요'['ぁぃぅぇぉゃゅょ'.indexOf(k)]);
    else if (k in SMALL_VOWEL) {
      const syllable = last().charCodeAt(0) - 0xac00;
      let initial = Math.floor(syllable / 588);
      // しゃ→샤, ちゃ→차, じゃ→자: ㅈ·ㅊ 뒤 요음은 ㅑ 대신 ㅏ
      const plain = { 2: 0, 17: 13, 12: 8 };
      let medial = [12, 14].includes(initial) && k in { ゃ: 1, ゅ: 1, ょ: 1 } ? plain[SMALL_VOWEL[k]] : SMALL_VOWEL[k];
      // ファ→파(ふ+작은 모음은 ㅍ), ウィ·ウェ·ウォ→위·웨·워, シェ→셰. はぁ·せぇ 같은 늘인 소리는 그대로 하·세.
      if (prev === 'ふ' && k !== 'ぅ') initial = 17;
      if (prev === 'う') medial = { ぃ: 16, ぇ: 15, ぉ: 14 }[k] ?? medial;
      if (prev === 'し' && k === 'ぇ') medial = 7;
      out[out.length - 1] = String.fromCharCode(0xac00 + (initial * 21 + medial) * 28);
    } else if (!/[ーゝゞヽヾ]/.test(k)) out.push(k === '・' ? ' ' : ch);
    prev = k;
  }
  return out.join('');
}

// Only the slipped cue is asked again, alone, and that answer is used only if it no longer slips; redoing the whole
// group per cue changed more cues for the worse.
async function withoutRegisterSlip(part, cue, targetLang, session, signal) {
  if (!isRegisterSlip(part, cue.trim(), targetLang)) return part;
  const alone = await translateCue(cue, targetLang, session, signal).catch((error) => {
    if (!/LOCAL_UNTRANSLATED|LOCAL_TEXT_TOO_LONG/.test(String(error?.message))) throw error;
    return part;
  });
  return isRegisterSlip(alone, cue.trim(), targetLang) ? part : alone;
}

// Settles per cue so an untranslatable cue keeps its own error; fatal errors still reject the unit.
async function translateCuesWithSession(cues, targetLang, session, signal) {
  signal.throwIfAborted();
  const sources = cues.map((cue) => cue.trim());
  session.resetChatHistory();
  let response = null;
  try {
    response = await withTimeout(
      (operationSignal) =>
        session.prompt(buildGroupPrompt(sources, targetLang), {
          ...samplingForLoadedModel(),
          maxTokens: maxTokensFor(sources),
          temperature: 0,
          signal: operationSignal,
        }),
      LOCAL_OPERATION_TIMEOUT_MS,
      signal
    );
  } catch (error) {
    // A group writes several cues in one prompt; on a slow CPU (7B Q6) it can outlast the per-prompt timeout
    // that a single cue fits in, so only this group is redone per cue instead of failing the file.
    if (signal.aborted || !/LOCAL_TIMEOUT/.test(String(error?.message)) || isPartialOffloadStall(error)) throw error;
    console.warn(`[Local] 묶음 번역 시간 초과 (${sources.length}줄) → 한 줄씩 재번역`);
  }
  // Grouped cues are single-line, so text before a blank line is the instruction echoed back (en→ar/zh/ko).
  const body = response?.includes('\n\n') ? response.slice(response.lastIndexOf('\n\n') + 2) : response;
  // zh/ja targets may answer with the fullwidth delimiter.
  const parts = body === null ? [] : body.split(/[|｜]/).map((part) => part.trim());
  if (
    parts.length === sources.length &&
    parts.every((part, i) => !isSuspectPart(part, sources[i], targetLang)) &&
    !hasLengthDrift(parts, sources)
  ) {
    const results = [];
    for (const [i, part] of parts.entries()) {
      results.push({
        status: 'fulfilled',
        value: await withoutRegisterSlip(part, cues[i], targetLang, session, signal),
      });
    }
    return results;
  }
  if (response !== null)
    console.warn(`[Local] 묶음 번역 구분자 어긋남 (${parts.length}/${sources.length}) → 한 줄씩 재번역`);
  const results = [];
  for (const cue of cues) {
    results.push(
      await translateCue(cue, targetLang, session, signal).then(
        (value) => ({ status: 'fulfilled', value }),
        (reason) => {
          if (!/LOCAL_UNTRANSLATED|LOCAL_TEXT_TOO_LONG/.test(String(reason?.message))) throw reason;
          return { status: 'rejected', reason };
        }
      )
    );
  }
  return results;
}

async function disposeContexts(keep = 0) {
  _sessions.splice(keep);
  for (const context of _contexts.splice(keep)) {
    try {
      await context.dispose();
    } catch {
      /* Preserve the original operation error during best-effort cleanup. */
    }
  }
}

async function disposeModel() {
  await disposeContexts();
  try {
    if (_model) await _model.dispose();
  } catch {
    /* ignore */
  }
  try {
    if (_llama) await _llama.dispose();
  } catch {
    /* ignore */
  }
  _model = null;
  _llama = null;
  _currentGpuMode = null;
  _currentModelId = null;
  _loadedWithPack = null;
}

async function unloadModel() {
  if (llamaHost) return llamaHost.unloadModel();
  const release = await acquireTranslateLock();
  try {
    // 사용자가 명시적으로 해제했으면 다음 실행에서 GPU를 다시 시도한다.
    _gpuUnusableModels.clear();
    _parallelUnavailableModels.clear();
    await disposeModel();
  } finally {
    release();
  }
}

module.exports = {
  MODELS,
  DEFAULT_MODEL_ID,
  resolveModelId,
  findHyMt2Files,
  deleteHyMt2Files,
  setMainWindow,
  notifyUser,
  listModels,
  judgeHardwareFit,
  gpuMemoryFromVramState,
  capVramToMeasuredFree,
  readGpuMemory,
  checkHardwareFit,
  isModelInstalled,
  getModelPath,
  getModelsDirectory: getModelsDir,
  downloadModel,
  deleteModel,
  loadModel,
  translateLocal,
  translateLocalBatch,
  isSupportedTargetLang,
  isEffectivelySameText,
  hasProperNounOnlyPattern,
  looksUntranslated,
  isTransliteration,
  isKanaSound,
  buildTranslationPrompt,
  buildGroupPrompt,
  fixedKoreanInterjection,
  kanaToHangul,
  withTimeout,
  abortTranslation,
  unloadModel,
  setDownloadProgressHandler,
  ensureModelIntegrity,
  trustVerifiedModelFiles,
};
