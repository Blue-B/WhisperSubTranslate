/* eslint-disable no-unused-vars -- classic renderer globals are shared across feature scripts */
// Live subtitle document for the processing view.
// Everything shown here comes from data the app really receives: transcript lines in the output stream while
// whisper decodes, the .srt a stage has just written (read through the readSrtText IPC), and translation
// progress events. Nothing is invented: a line without a translation yet shows a pending bar, not text.

const _TRANSCRIPT_CUE_RE =
  /\[(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{3})\]\s*(.*)$/;
const LIVE_DOC_MAX_ROWS = 2000;
const LIVE_DOC_SKELETON_ROWS = 4;

let selectedRunIndex = -1; // file shown in the processing view (shell.js changes it)
let _liveDocRenderedFor = null; // the file object the DOM currently shows
let _liveDocRenderedCount = 0; // cues of the file drawn so far (all of them, also those pruned off the top)
let _liveDocFrame = 0;

function _secondsOf(h, m, s, ms) {
  return (Number(h) || 0) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;
}

function formatCueTime(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

// "[00:00:15.320 --> 00:00:19.460]   text" (whisper.cpp) or "[00:15.320 --> 00:19.460] text" (sync engine).
function parseTranscriptLine(line) {
  const m = _TRANSCRIPT_CUE_RE.exec(String(line));
  if (!m) return null;
  const text = m[9].trim();
  if (!text) return null;
  return { start: _secondsOf(m[1], m[2], m[3], m[4]), end: _secondsOf(m[5], m[6], m[7], m[8]), text, tr: '' };
}

function parseSrtCues(text) {
  const cues = [];
  const blocks = String(text || '')
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/);
  const timing = /(\d{1,3}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{1,3}):(\d{2}):(\d{2})[,.](\d{3})/;
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.length);
    const at = lines.findIndex((l) => timing.test(l));
    if (at < 0) continue;
    const m = timing.exec(lines[at]);
    const body = lines
      .slice(at + 1)
      .join('\n')
      .trim();
    if (!body) continue;
    cues.push({
      start: _secondsOf(m[1], m[2], m[3], m[4]),
      end: _secondsOf(m[5], m[6], m[7], m[8]),
      text: body,
      tr: '',
    });
  }
  return cues;
}

function _liveOf(file) {
  if (!file.live) file.live = { cues: [], final: false, trIndex: -1, phase: 'extracting' };
  return file.live;
}

// The output stream gives one line per decoded segment while the current file is being transcribed.
function liveDocPushTranscript(line) {
  const file = fileQueue[currentProcessingIndex];
  if (!file || file.status !== 'processing') return;
  const cue = parseTranscriptLine(line);
  if (!cue) return;
  const live = _liveOf(file);
  if (live.final) return;
  const last = live.cues[live.cues.length - 1];
  if (last && last.start === cue.start && last.text === cue.text) return;
  live.cues.push(cue);
  scheduleLiveDocRender();
}

async function _readCues(filePath) {
  if (!filePath || !window.electronAPI?.readSrtText) return null;
  try {
    const res = await window.electronAPI.readSrtText(filePath);
    return res?.success ? parseSrtCues(res.text) : null;
  } catch (_e) {
    return null;
  }
}

// An SRT input already is the source text: show it as soon as its translation starts.
async function liveDocLoadSource(file) {
  const live = _liveOf(file);
  live.phase = 'translating';
  const cues = await _readCues(file.translationInput || file.path);
  if (cues?.length && !live.final && live.phase !== 'done') {
    live.cues = cues;
    live.final = true;
    scheduleLiveDocRender(true);
  }
}

// The extraction wrote its final .srt (which may differ from the raw decoded segments: split, trimmed, recovered).
async function liveDocExtractionDone(file, srtPath) {
  const live = _liveOf(file);
  live.phase = 'translating';
  const cues = await _readCues(srtPath);
  // A translation that finished while the file was read already holds the final lines with their translations.
  if (cues?.length && live.phase !== 'done') {
    live.cues = cues;
    live.final = true;
  }
  scheduleLiveDocRender(true);
}

// Match each translated cue to its source cue: by position when the counts agree, else by nearest start time.
function _applyTranslation(live, translated) {
  if (translated.length === live.cues.length) {
    translated.forEach((cue, i) => {
      live.cues[i].tr = cue.text;
    });
    return;
  }
  let at = 0;
  for (const cue of translated) {
    while (
      at < live.cues.length - 1 &&
      Math.abs(live.cues[at + 1].start - cue.start) <= Math.abs(live.cues[at].start - cue.start)
    ) {
      at++;
    }
    if (Math.abs(live.cues[at].start - cue.start) <= 1.5) live.cues[at].tr = cue.text;
  }
}

// translation-progress: current/total count finished lines; text is the (cut) source text of the latest one.
function liveDocTranslationProgress(data) {
  const file = fileQueue[currentProcessingIndex];
  if (!file || data?.stage !== 'translating' || !file.live?.cues.length) return;
  const live = file.live;
  live.phase = 'translating';
  let index = -1;
  const probe = String(data.currentText || '')
    .replace(/\.\.\.$/, '')
    .trim();
  if (probe) {
    const from = Math.max(0, live.trIndex);
    for (let i = from; i < live.cues.length; i++) {
      if (live.cues[i].text.startsWith(probe) || live.cues[i].text.replace(/\s+/g, ' ').startsWith(probe)) {
        index = i;
        break;
      }
    }
  }
  if (index < 0 && data.total === live.cues.length && data.current) index = data.current - 1;
  if (index >= 0 && index !== live.trIndex) {
    live.trIndex = Math.max(live.trIndex, index);
    scheduleLiveDocRender();
  }
}

// The translation finished: read the first target language's file and show it under each source line.
async function liveDocTranslationDone(file, result) {
  const live = _liveOf(file);
  live.trIndex = -1;
  live.phase = 'done';
  const langs = Object.keys(result?.outputs || {});
  const lang = langs.find((l) => result.outputPaths?.includes(result.outputs[l])) || langs[0];
  if (lang) {
    const translated = await _readCues(result.outputs[lang]);
    if (translated?.length) {
      if (!live.cues.length || !live.final) {
        const source = await _readCues(result.transcriptPath || file.translationInput);
        if (source?.length) {
          live.cues = source;
          live.final = true;
        }
      }
      _applyTranslation(live, translated);
      live.trLang = lang;
    }
  }
  scheduleLiveDocRender(true);
}

function scheduleLiveDocRender(full = false) {
  if (full) _liveDocRenderedFor = null;
  if (_liveDocFrame) return;
  _liveDocFrame = requestAnimationFrame(() => {
    _liveDocFrame = 0;
    renderLiveDoc();
  });
}

// mm:ss.mmm, with hours only when the media is that long.
function formatStamp(seconds) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const sec = Math.floor((ms % 60000) / 1000);
  const rest = `${pad(m)}:${pad(sec)}.${pad(ms % 1000, 3)}`;
  return h ? `${h}:${rest}` : rest;
}

function _cueRow(cue, index, live, translating) {
  const li = document.createElement('li');
  li.className = 'cue';
  li.dataset.index = String(index);
  const idx = document.createElement('span');
  idx.className = 'cue-idx';
  idx.textContent = String(index + 1).padStart(3, '0');
  const stamp = document.createElement('span');
  stamp.className = 'cue-time';
  stamp.textContent = `${formatStamp(cue.start)} → ${formatStamp(cue.end)}`;
  const body = document.createElement('div');
  body.className = 'cue-body';
  const text = document.createElement('div');
  text.className = 'cue-text';
  text.textContent = cue.text;
  body.appendChild(text);
  if (cue.tr) {
    const tr = document.createElement('div');
    tr.className = 'cue-tr';
    tr.textContent = cue.tr;
    body.appendChild(tr);
  } else if (translating) {
    const pending = document.createElement('div');
    pending.className = 'cue-tr is-pending sk-shimmer';
    body.appendChild(pending);
  }
  li.append(idx, stamp, body);
  return li;
}

function _skeletonRows(count) {
  const rows = [];
  for (let i = 0; i < count; i++) {
    const li = document.createElement('li');
    li.className = 'cue cue-skeleton';
    li.setAttribute('aria-hidden', 'true');
    const idx = document.createElement('span');
    idx.className = 'cue-idx';
    idx.textContent = '···';
    const time = document.createElement('span');
    time.className = 'cue-time is-skeleton';
    const body = document.createElement('div');
    body.className = 'cue-body';
    for (const width of ['72%', '46%']) {
      const bar = document.createElement('div');
      bar.className = 'sk';
      bar.style.width = width;
      body.appendChild(bar);
    }
    li.append(idx, time, body);
    rows.push(li);
  }
  return rows;
}

function _isDocAtBottom(scroller) {
  return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 24;
}

// Draws the selected file's cues. While the file is still being transcribed rows are appended; any other change
// (switching file, final .srt, translations) redraws the list.
function renderLiveDoc() {
  const doc = document.getElementById('liveDoc');
  const scroller = document.getElementById('docScroll');
  if (!doc || !scroller) return;
  const file = fileQueue[selectedRunIndex];
  if (!file) {
    doc.replaceChildren();
    _liveDocRenderedFor = null;
    return;
  }
  const live = file.live || { cues: [], final: false, trIndex: -1, phase: 'extracting' };
  const translating = file.status === 'translating' && live.phase === 'translating';
  const follow = _isDocAtBottom(scroller);
  const visible = live.cues.slice(-LIVE_DOC_MAX_ROWS);
  const offset = live.cues.length - visible.length;
  const canAppend =
    _liveDocRenderedFor === file && !translating && !live.final && _liveDocRenderedCount <= live.cues.length;

  // The failure note is drawn again below; never keep an older copy when rows are only appended.
  doc.querySelectorAll('.doc-error').forEach((el) => el.remove());
  if (canAppend) {
    doc.querySelectorAll('.cue-skeleton, .cue.is-current').forEach((el) => {
      if (el.classList.contains('cue-skeleton')) el.remove();
      else el.classList.remove('is-current');
    });
    // Past the row limit only the new rows are added and the oldest drop off the top (no redraw of 2,000 rows).
    for (let i = Math.max(_liveDocRenderedCount, offset); i < live.cues.length; i++) {
      doc.appendChild(_cueRow(live.cues[i], i, live, false));
    }
    const rows = doc.querySelectorAll('.cue:not(.cue-skeleton)');
    for (let i = 0; i < rows.length - LIVE_DOC_MAX_ROWS; i++) rows[i].remove();
  } else {
    doc.replaceChildren(...visible.map((cue, i) => _cueRow(cue, i + offset, live, translating)));
  }
  _liveDocRenderedFor = file;
  _liveDocRenderedCount = live.cues.length;

  // The current line: the newest decoded one, or the one being translated.
  const currentIndex = file.status === 'processing' ? live.cues.length - 1 : translating ? live.trIndex : -1;
  if (currentIndex >= 0) doc.querySelector(`.cue[data-index="${currentIndex}"]`)?.classList.add('is-current');
  if (file.status === 'processing') {
    _skeletonRows(visible.length ? LIVE_DOC_SKELETON_ROWS : LIVE_DOC_SKELETON_ROWS + 3).forEach((r) =>
      doc.appendChild(r)
    );
  }
  if (file.status === 'error' && file.lastError) {
    const err = document.createElement('li');
    err.className = 'doc-error';
    const { text, detail } = describeError(file.lastError);
    const line = document.createElement('p');
    line.textContent = text;
    err.appendChild(line);
    if (detail) {
      const more = document.createElement('details');
      more.className = 'doc-error-details';
      const summary = document.createElement('summary');
      summary.textContent = (I18N[currentUiLang] || I18N.ko).errorDetails;
      const pre = document.createElement('pre');
      pre.textContent = detail;
      more.append(summary, pre);
      err.appendChild(more);
    }
    doc.appendChild(err);
  }
  if (follow) {
    scroller.scrollTop = scroller.scrollHeight;
  } else if (!canAppend && translating) {
    doc.querySelector('.cue.is-current')?.scrollIntoView({ block: 'center' });
  }
}
