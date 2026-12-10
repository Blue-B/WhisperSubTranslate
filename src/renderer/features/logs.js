// 번역 상태 문자열은 locales의 <strong>/<br>만 허용해 DOM으로 만든다.
// eslint-disable-next-line no-unused-vars -- shared classic-script API used by settings.js
function setStatusMarkup(element, markup) {
  const fragment = document.createDocumentFragment();
  let parent = fragment;
  String(markup || '')
    .split(/(<strong(?:\s[^>]*)?>|<\/strong>|<br\s*\/?>)/gi)
    .filter(Boolean)
    .forEach((part) => {
      if (/^<strong/i.test(part)) {
        const strong = document.createElement('strong');
        if (/color\s*:\s*#e74c3c/i.test(part)) strong.style.color = '#e74c3c';
        fragment.appendChild(strong);
        parent = strong;
      } else if (/^<\/strong/i.test(part)) {
        parent = fragment;
      } else if (/^<br/i.test(part)) {
        fragment.appendChild(document.createElement('br'));
      } else {
        parent.appendChild(document.createTextNode(part));
      }
    });
  element.replaceChildren(fragment);
}

// eslint-disable-next-line no-unused-vars -- shared classic-script API used by settings.js, history.js, models.js and queue.js
function setSafeHtml(element, markup) {
  const doc = new DOMParser().parseFromString(String(markup || ''), 'text/html');
  doc.querySelectorAll('script,iframe,object,embed,link,meta,style,base').forEach((node) => node.remove());
  doc.body.querySelectorAll('*').forEach((node) => {
    Array.from(node.attributes).forEach((attr) => {
      const name = attr.name.toLowerCase();
      if (
        name.startsWith('on') ||
        name === 'srcdoc' ||
        (['href', 'src', 'xlink:href', 'formaction'].includes(name) && /^\s*(?:javascript|vbscript):/i.test(attr.value))
      ) {
        node.removeAttribute(attr.name);
      }
    });
  });
  element.replaceChildren(...Array.from(doc.body.childNodes, (node) => document.importNode(node, true)));
}

// Toast notification (토스트 알림)
// eslint-disable-next-line no-unused-vars -- shared classic-script API used by providers.js, settings.js, processing.js and progress.js
function showToast(message, options = {}) {
  // 기존 토스트 제거
  const existingToast = document.querySelector('.toast-notification');
  if (existingToast) existingToast.remove();

  const toast = document.createElement('div');
  toast.className = 'toast-notification';
  if (options.tone === 'error') {
    toast.classList.add('is-error');
    toast.appendChild(wispyElement('error', 'wispy-xs'));
  }
  const text = document.createElement('span');
  text.textContent = message;
  toast.appendChild(text);

  if (options.label && options.onClick) {
    const btn = document.createElement('button');
    btn.textContent = options.label;
    btn.onclick = () => {
      options.onClick();
      toast.remove();
    };
    toast.appendChild(btn);
  }

  document.body.appendChild(toast);
  // The log can open, close or change height while the toast shows (a resize refits it): keep following it.
  _placeToast(toast);
  const follow = setInterval(() => _placeToast(toast), 250);

  // 5초 후 자동 제거
  setTimeout(() => {
    toast.remove();
    clearInterval(follow);
  }, 5000);
}

// The toast sits above an open Activity log instead of over its last lines; with no room above it, at the top.
function _placeToast(toast) {
  toast.style.top = '';
  toast.style.bottom = '';
  const panel = document.getElementById('activityPanel');
  if (!toast.isConnected || !panel?.open || !panel.getClientRects().length) return;
  const top = panel.getBoundingClientRect().top;
  if (top >= window.innerHeight) return;
  const bottom = window.innerHeight - top + 12;
  if (window.innerHeight - bottom - toast.offsetHeight < 80) {
    toast.style.top = '16px';
    toast.style.bottom = 'auto';
  } else {
    toast.style.bottom = `${bottom}px`;
  }
}

// Utility: sleep function for delays (지연용 sleep 함수)
// eslint-disable-next-line no-unused-vars -- shared classic-script API used by processing.js
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Supported video extensions (지원되는 비디오 파일 확장자)
// ---------------------------------------------------------------------------
// Log output: timestamp + icon + category color + consecutive group collapse.
// Classifies each line by message text and renders <div class="log-line">.
// ---------------------------------------------------------------------------
// Order matters: 'stop' must be checked before 'process' (“처리 중지”
// contains the word “처리” which would otherwise match the process rule).
const _LOG_CATS = [
  { id: 'stop', icon: '■', re: /(중지|stopp|stopped by user|停止|中止|中断|zatrzym)/i },
  { id: 'error', icon: '✗', re: /(실패|fail|error|エラー|失败|错误|błąd|nieuda)/i },
  { id: 'skip', icon: '»', re: /(스킵|건너뜀|건너뛰|skip|スキップ|跳过|忽略|pomiń|pominięt)/i },
  { id: 'success', icon: '✓', re: /(완료|complete|finished|完了|完成|zakończon|^Smoke tests passed)/i },
  {
    id: 'remove',
    icon: '−',
    re: /(대기열에서 제거됨|removed from queue|キューから削除|已从队列中移除|已从队列中删除|Usunięto z kolejki)/i,
  },
  { id: 'translate', icon: '⇄', re: /(번역|translat|翻訳|翻译|tłumacz)/i },
  { id: 'process', icon: '▶', re: /(처리 중|processing|処理中|处理中|przetwarz)/i },
  { id: 'add', icon: '+', re: /(추가됨|added|追加|已添加|已添加到|dodan|already in queue|이미 대기열)/i },
  { id: 'info', icon: '', re: /.*/ },
];
// whisper 전사 출력 줄 감지: " [00:00:15.320 --> 00:00:19.460]   text" 형태.
const _TRANSCRIPT_LINE_RE = /\[\d{1,2}:\d{2}:\d{2}[.,]\d{3}\s*-->/;
const _ZERO_COUNT_RE =
  /(?:failed|stopped|errors?|실패|중지|失敗|停止|中止|失败|błędy|zatrzymane|nieudane)\s*[:：]?\s*0(?![\d]|[.,]\d)[^\s,)]*/gi;
function _classifyLog(line) {
  // 전사 줄은 상태 메시지가 아니라 자막 "내용"이다. 내용에 error/errors/fail 같은
  // 단어가 들어있어도(예: TypeScript errors 강의) 에러 줄로 오분류하면 안 되므로
  // 키워드 매칭을 건너뛰고 info로 처리한다.
  if (_TRANSCRIPT_LINE_RE.test(line)) return _LOG_CATS[_LOG_CATS.length - 1];
  // 따옴표 안은 인용한 자막 원문이다("원문 그대로 둡니다 (3/9 "停止…")"). 그 안의 낱말로 분류하지 않는다.
  // A zero count is not an event: 'failed: 0', '실패: 0개', '중지: 0개', '停止: 0件', 'Błędy: 0' and so on.
  const status = line.replace(/"[^"]*"/g, '""').replace(_ZERO_COUNT_RE, '');
  for (const c of _LOG_CATS) if (c.re.test(status)) return c;
  return _LOG_CATS[_LOG_CATS.length - 1];
}
function _ts() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
let _lastLog = { fold: null, count: 0, groupEl: null };
const _LOG_GROUP_THRESHOLD = 3; // 3개 이상 연속이면 "... 외 N개"

// What may fold into "... n more items": runs of transcript lines and of "name 40%" download steps. Status lines are
// never folded, so a real step is not hidden among the subtitle text.
function _foldKind(line) {
  if (_TRANSCRIPT_LINE_RE.test(line)) return 'transcript';
  if (/\s\d{1,3}%$/.test(line)) return 'percent';
  return null;
}

// One log row: the time and the icon in their own columns, so a long line wraps under its text, not under the time.
// title keeps the raw line (the problem report reads it).
function _fillLogRow(el, cat, text, raw = text) {
  const time = document.createElement('span');
  time.className = 'log-ts';
  time.textContent = _ts();
  const icon = document.createElement('span');
  icon.className = 'log-ic';
  icon.textContent = cat.icon;
  const body = document.createElement('span');
  body.className = 'log-tx';
  body.textContent = text;
  el.replaceChildren(time, icon, body);
  if (raw) el.title = raw;
}

function _appendLogLine(output, line) {
  const cat = _classifyLog(line);
  const fold = _foldKind(line);
  const sameAsPrev = fold && _lastLog.fold === fold;

  if (sameAsPrev) {
    _lastLog.count += 1;
    if (_lastLog.count >= _LOG_GROUP_THRESHOLD) {
      // Collapse: keep the first 2 lines visible + 1 summary line.
      // clearOutput()/prune 등으로 groupEl이 DOM에서 제거된 뒤에도 재사용하면
      // 줄이 화면에 붙지 않으므로 연결 상태를 확인하고 재생성한다.
      if (!_lastLog.groupEl || !_lastLog.groupEl.isConnected) {
        const el = document.createElement('div');
        el.className = `log-line log-${cat.id} log-group`;
        el.foldedLines = [];
        output.appendChild(el);
        _lastLog.groupEl = el;
      }
      // The folded lines stay on the row, so Copy all gives each of them its own line with its own time.
      _lastLog.groupEl.foldedLines.push(`${_ts()} ${line}`);
      const extras = _lastLog.count - 2;
      const foldFn = I18N[currentUiLang]?.logGroupMoreItems;
      // The fold text is also the row's stored line, so the problem report reads it as one line.
      _fillLogRow(_lastLog.groupEl, cat, `(... ${foldFn ? foldFn(extras) : `외 ${extras}개 항목`})`);
      return;
    }
  } else {
    _lastLog = { fold, count: 1, groupEl: null };
  }

  const el = document.createElement('div');
  el.className = `log-line log-${cat.id}`;
  _fillLogRow(el, cat, line);
  output.appendChild(el);
}

// The log follows new lines only while the user is at the bottom, so a scrolled-up view stays put. "At the bottom" is
// remembered from the user's own scrolling, so a resize that rewraps the lines keeps a pinned log on its last line.
let _logPinned = true;
function _isLogAtBottom(output) {
  return output.scrollHeight - output.scrollTop - output.clientHeight <= 8;
}

function _initLogPinning(output) {
  if (output.dataset.pinning) return;
  output.dataset.pinning = '1';
  // A resize rewraps the lines and the browser's scroll anchoring then moves the view: those scroll events are not the
  // user's, so they do not change the pinned state (the box size differs, or a resize happened just now).
  const sizeOf = () => `${output.clientWidth}x${output.clientHeight}`;
  let size = sizeOf();
  let resizedAt = 0;
  output.addEventListener('scroll', () => {
    if (sizeOf() !== size || performance.now() - resizedAt < 400) return;
    _logPinned = _isLogAtBottom(output);
  });
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      size = sizeOf();
      resizedAt = performance.now();
      if (_logPinned) output.scrollTop = output.scrollHeight;
    }).observe(output);
  }
}

// A notice the user must see: it goes to the activity log, and as a toast when the log is not on screen (the
// compose view, or the log folded shut).
function notice(message) {
  addOutput(`${message}\n`);
  if (!document.getElementById('output')?.getClientRects().length) showToast(message);
}

function addOutput(text) {
  const output = document.getElementById('output');
  if (!output) return;
  if (output.addEventListener) _initLogPinning(output);
  const follow = _logPinned || _isLogAtBottom(output);
  // Split incoming text into lines; ignore empty lines (the old code dumped lots of \n).
  const lines = String(text)
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  for (const line of lines) {
    _appendLogLine(output, line);
    // Decoded segments also feed the live subtitle document of the processing view.
    if (typeof liveDocPushTranscript === 'function' && _TRANSCRIPT_LINE_RE.test(line)) liveDocPushTranscript(line);
  }
  // Prune to last 500 lines to keep DOM light during long batches.
  // Browser scroll anchoring keeps a scrolled-up view on the same lines when lines above it are removed.
  while (output.childNodes.length > 500) output.removeChild(output.firstChild);
  if (follow) {
    output.scrollTop = output.scrollHeight;
    _logPinned = true;
  }
}

// ---------------------------------------------------------------------------
// Copying the Activity log: plain lines with their time, one per row; a folded row gives back every line it holds.
// Drag-select + Ctrl+C keeps working as before; the header button and the right-click menu add Copy / Copy all.
// ---------------------------------------------------------------------------
function logRowLines(row) {
  if (Array.isArray(row.foldedLines) && row.foldedLines.length) return row.foldedLines;
  const time = row.querySelector('.log-ts')?.textContent || '';
  const text = row.querySelector('.log-tx')?.textContent ?? row.textContent ?? '';
  return text.trim() ? [`${time} ${text}`.trim()] : [];
}

function activityLogText(rows) {
  return rows.flatMap((row) => logRowLines(row)).join('\n');
}

function _selectedLogText(output) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return '';
  const range = selection.getRangeAt(0);
  if (!output.contains(range.commonAncestorContainer)) return '';
  // Whole rows touched by the selection, in the same plain form as Copy all.
  const rows = [...output.children].filter((row) => range.intersectsNode(row));
  return rows.length > 1 ? activityLogText(rows) : selection.toString();
}

let _logCopiedTimer = null;
async function copyActivityLog(mode = 'all', row = null) {
  const output = document.getElementById('output');
  if (!output) return false;
  let text = '';
  if (mode === 'all') text = activityLogText([...output.children]);
  else text = _selectedLogText(output) || (row ? activityLogText([row]) : '');
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
  } catch (_e) {
    return false;
  }
  const note = document.getElementById('logCopied');
  if (note) {
    note.textContent = I18N[currentUiLang]?.copyToastText || '복사됨';
    note.hidden = false;
    clearTimeout(_logCopiedTimer);
    _logCopiedTimer = setTimeout(() => (note.hidden = true), 1600);
  }
  return true;
}

function closeLogMenu() {
  const menu = document.getElementById('logMenu');
  if (menu) menu.hidden = true;
}

// eslint-disable-next-line no-unused-vars -- shared classic-script API called from shell.js initShell
function initActivityLogCopy() {
  const output = document.getElementById('output');
  const button = document.getElementById('logCopyAllBtn');
  const menu = document.getElementById('logMenu');
  if (!output || !button || !menu) return;
  // The button sits in the <summary>: copying must not open or close the log.
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    copyActivityLog('all');
  });
  let menuRow = null;
  output.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    menuRow = event.target.closest('.log-line');
    menu.querySelector('[data-log-copy="selection"]').disabled = !_selectedLogText(output) && !menuRow;
    menu.hidden = false;
    const x = Math.min(event.clientX, window.innerWidth - menu.offsetWidth - 8);
    const y = Math.min(event.clientY, window.innerHeight - menu.offsetHeight - 8);
    menu.style.left = `${Math.max(8, x)}px`;
    menu.style.top = `${Math.max(8, y)}px`;
    menu.querySelector('button:not(:disabled)')?.focus();
  });
  menu.addEventListener('click', (event) => {
    const item = event.target.closest('[data-log-copy]');
    if (!item) return;
    closeLogMenu();
    copyActivityLog(item.dataset.logCopy, menuRow);
  });
  document.addEventListener('mousedown', (event) => {
    if (!menu.hidden && !menu.contains(event.target)) closeLogMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) closeLogMenu();
  });
  window.addEventListener('blur', closeLogMenu);
  output.addEventListener('scroll', closeLogMenu);
}

// eslint-disable-next-line no-unused-vars -- shared classic-script API used by renderer/index.js E2E hook
function clearOutput() {
  const output = document.getElementById('output');
  if (output) output.textContent = '';
  _lastLog = { fold: null, count: 0, groupEl: null };
  _translatingLineEl = null; // 진행 줄 참조도 초기화 (이전 세션 div는 이미 제거됨)
  _logPinned = true;
}

// File selector (multi-select) (파일 선택 함수, 다중 선택 지원)**
// 로그 메시지 간단 현지화 매핑(패턴→치환)
const LOG_I18N = {
  en: [
    { re: /^긴 무음을 건너는 (\d+)줄 확인 중…/, to: 'Long-silence check: checking $1 cues that span a long silence…' },
    {
      re: /^긴 무음을 건너는 줄 확인 완료: (\d+)줄 시작을 옮김 \((\d+)\/(\d+)줄 확인\)/,
      to: 'Long-silence check completed: moved the start of $1 cues ($2/$3 checked)',
    },
    {
      re: /^받아쓰기에서 빠진 말 (\d+)곳 다시 받아쓰는 중…/,
      to: 'Missed-speech check: re-transcribing $1 stretches of speech missing from the transcription…',
    },
    {
      re: /^빠진 말 다시 받아쓰기 완료: (\d+)줄 되찾음 \((\d+)\/(\d+)곳 확인\)/,
      to: 'Missed-speech check completed: recovered $1 cues ($2/$3 stretches checked)',
    },
    {
      re: /^로컬 번역: 번역하지 못한 줄은 원문 그대로 둡니다/,
      to: 'Local translation: kept the source text for a line that could not be translated',
    },
    { re: /^로컬 번역: 실행 정보/, to: 'Local translation: runtime' },
    { re: /^로컬 번역: 처리 완료/, to: 'Local translation: completed' },
    {
      re: /^로컬 번역: 동시 처리를 사용할 수 없어 개별 처리로 전환합니다/,
      to: 'Local translation: parallel processing unavailable; switching to one at a time',
    },
    {
      re: /^로컬 번역: 메모리가 부족해 같은 GPU에서 하나씩 번역으로 다시 시도합니다/,
      to: 'Local translation: insufficient memory; retrying one at a time on the same GPU',
    },
    {
      re: /^로컬 번역: 병렬 실행 준비에 실패해 같은 GPU에서 하나씩 번역으로 다시 시도합니다/,
      to: 'Local translation: parallel setup failed; retrying one at a time on the same GPU',
    },
    {
      re: /^로컬 번역: GPU를 사용할 수 없어 CPU로 진행합니다/gm,
      to: 'Local translation: using CPU because the GPU is unavailable',
    },
    {
      re: /^로컬 번역: GPU 메모리가 부족해 CPU로 진행합니다/gm,
      to: 'Local translation: using CPU because of insufficient GPU memory',
    },
  ],
  ja: [
    { re: /^긴 무음을 건너는 (\d+)줄 확인 중…/, to: '長い無音の確認: 長い無音をまたぐ$1行を確認中…' },
    {
      re: /^긴 무음을 건너는 줄 확인 완료: (\d+)줄 시작을 옮김 \((\d+)\/(\d+)줄 확인\)/,
      to: '長い無音の確認完了: $1行の開始を移動 ($2/$3行を確認)',
    },
    {
      re: /^받아쓰기에서 빠진 말 (\d+)곳 다시 받아쓰는 중…/,
      to: '抜けた音声の確認: 文字起こしから抜けた$1か所をもう一度文字起こし中…',
    },
    {
      re: /^빠진 말 다시 받아쓰기 완료: (\d+)줄 되찾음 \((\d+)\/(\d+)곳 확인\)/,
      to: '抜けた音声の確認完了: $1行を復元 ($2/$3か所を確認)',
    },
    {
      re: /^로컬 번역: 번역하지 못한 줄은 원문 그대로 둡니다/,
      to: 'ローカル翻訳: 翻訳できなかった行は原文のまま残します',
    },
    { re: /^로컬 번역: 실행 정보/, to: 'ローカル翻訳: 実行情報' },
    { re: /^로컬 번역: 처리 완료/, to: 'ローカル翻訳: 処理完了' },
    {
      re: /^로컬 번역: 동시 처리를 사용할 수 없어 개별 처리로 전환합니다/,
      to: 'ローカル翻訳: 同時処理を利用できないため個別処理に切り替えます',
    },
    {
      re: /^로컬 번역: 메모리가 부족해 같은 GPU에서 하나씩 번역으로 다시 시도합니다/,
      to: 'ローカル翻訳: メモリ不足のため、同じGPUで1件ずつ再試行します',
    },
    {
      re: /^로컬 번역: 병렬 실행 준비에 실패해 같은 GPU에서 하나씩 번역으로 다시 시도합니다/,
      to: 'ローカル翻訳: 並列処理の準備に失敗したため、同じGPUで1件ずつ再試行します',
    },
    {
      re: /^Standalone Faster-Whisper-XXL\s+r[0-9\.]+\s+running on:\s*(\w+)/,
      to: 'Standalone Faster-Whisper-XXL 実行環境: $1',
    },
    { re: /^Starting to process:\s*/, to: '処理開始: ' },
    { re: /^Starting translation\.\.\.$/, to: '翻訳を開始します...' },
    { re: /^Translating\.\.\. (\d+)\/(\d+)$/, to: '翻訳中... $1/$2' },
    { re: /^Translation completed\. Finalizing\.\.\.$/, to: '翻訳が完了しました。最終処理中...' },
    { re: /^Translation failed: /, to: '翻訳に失敗しました: ' },
    {
      re: /^로컬 번역: GPU를 사용할 수 없어 CPU로 진행합니다/gm,
      to: 'ローカル翻訳: GPUを使用できないためCPUで続行します',
    },
    {
      re: /^로컬 번역: GPU 메모리가 부족해 CPU로 진행합니다/gm,
      to: 'ローカル翻訳: GPUメモリが不足しているためCPUで続行します',
    },
  ],
  pl: [
    {
      re: /^긴 무음을 건너는 (\d+)줄 확인 중…/,
      to: 'Sprawdzanie długiej ciszy: sprawdzam $1 wierszy obejmujących długą ciszę…',
    },
    {
      re: /^긴 무음을 건너는 줄 확인 완료: (\d+)줄 시작을 옮김 \((\d+)\/(\d+)줄 확인\)/,
      to: 'Sprawdzanie długiej ciszy zakończone: przesunięto początek $1 wierszy (sprawdzono $2/$3)',
    },
    {
      re: /^받아쓰기에서 빠진 말 (\d+)곳 다시 받아쓰는 중…/,
      to: 'Sprawdzanie brakującej mowy: ponownie transkrybuję $1 fragmentów, których brakuje w transkrypcji…',
    },
    {
      re: /^빠진 말 다시 받아쓰기 완료: (\d+)줄 되찾음 \((\d+)\/(\d+)곳 확인\)/,
      to: 'Sprawdzanie brakującej mowy zakończone: odzyskano $1 wierszy (sprawdzono $2/$3 fragmentów)',
    },
    {
      re: /^로컬 번역: 번역하지 못한 줄은 원문 그대로 둡니다/,
      to: 'Tłumaczenie lokalne: wiersz, którego nie udało się przetłumaczyć, pozostaje w oryginale',
    },
    { re: /^로컬 번역: 실행 정보/, to: 'Tłumaczenie lokalne: informacje o wykonaniu' },
    { re: /^로컬 번역: 처리 완료/, to: 'Tłumaczenie lokalne: ukończono' },
    {
      re: /^로컬 번역: 동시 처리를 사용할 수 없어 개별 처리로 전환합니다/,
      to: 'Tłumaczenie lokalne: przetwarzanie równoległe niedostępne; przełączam na tryb pojedynczy',
    },
    {
      re: /^로컬 번역: 메모리가 부족해 같은 GPU에서 하나씩 번역으로 다시 시도합니다/,
      to: 'Tłumaczenie lokalne: za mało pamięci; ponawiam pojedynczo na tym samym GPU',
    },
    {
      re: /^로컬 번역: 병렬 실행 준비에 실패해 같은 GPU에서 하나씩 번역으로 다시 시도합니다/,
      to: 'Tłumaczenie lokalne: przygotowanie pracy równoległej nie powiodło się; ponawiam pojedynczo na tym samym GPU',
    },
    {
      re: /^로컬 번역: GPU를 사용할 수 없어 CPU로 진행합니다/gm,
      to: 'Tłumaczenie lokalne: używam CPU, ponieważ GPU jest niedostępne',
    },
    {
      re: /^로컬 번역: GPU 메모리가 부족해 CPU로 진행합니다/gm,
      to: 'Tłumaczenie lokalne: używam CPU z powodu braku pamięci GPU',
    },
  ],
  zh: [
    { re: /^긴 무음을 건너는 (\d+)줄 확인 중…/, to: '长静音检查：正在检查跨越长静音的 $1 行…' },
    {
      re: /^긴 무음을 건너는 줄 확인 완료: (\d+)줄 시작을 옮김 \((\d+)\/(\d+)줄 확인\)/,
      to: '长静音检查完成：已移动 $1 行的开始时间（已检查 $2/$3 行）',
    },
    {
      re: /^받아쓰기에서 빠진 말 (\d+)곳 다시 받아쓰는 중…/,
      to: '漏识别检查：正在重新识别转写中漏掉的 $1 处语音…',
    },
    {
      re: /^빠진 말 다시 받아쓰기 완료: (\d+)줄 되찾음 \((\d+)\/(\d+)곳 확인\)/,
      to: '漏识别检查完成：找回 $1 行（已检查 $2/$3 处）',
    },
    { re: /^로컬 번역: 번역하지 못한 줄은 원문 그대로 둡니다/, to: '本地翻译：无法翻译的行保留原文' },
    { re: /^로컬 번역: 실행 정보/, to: '本地翻译：运行信息' },
    { re: /^로컬 번역: 처리 완료/, to: '本地翻译：处理完成' },
    {
      re: /^로컬 번역: 동시 처리를 사용할 수 없어 개별 처리로 전환합니다/,
      to: '本地翻译：无法并行处理，切换为逐条处理',
    },
    {
      re: /^로컬 번역: 메모리가 부족해 같은 GPU에서 하나씩 번역으로 다시 시도합니다/,
      to: '本地翻译：内存不足，将在同一 GPU 上逐条重试',
    },
    {
      re: /^로컬 번역: 병렬 실행 준비에 실패해 같은 GPU에서 하나씩 번역으로 다시 시도합니다/,
      to: '本地翻译：并行处理准备失败，将在同一 GPU 上逐条重试',
    },
    {
      re: /^Standalone Faster-Whisper-XXL\s+r[0-9\.]+\s+running on:\s*(\w+)/,
      to: 'Standalone Faster-Whisper-XXL 运行于: $1',
    },
    { re: /^Starting to process:\s*/, to: '开始处理: ' },
    { re: /^Starting translation\.\.\.$/, to: '开始翻译...' },
    { re: /^Translating\.\.\. (\d+)\/(\d+)$/, to: '翻译中... $1/$2' },
    { re: /^Translation completed\. Finalizing\.\.\.$/, to: '翻译完成。正在收尾...' },
    { re: /^Translation failed: /, to: '翻译失败: ' },
    {
      re: /^로컬 번역: GPU를 사용할 수 없어 CPU로 진행합니다/gm,
      to: '本地翻译：GPU 不可用，改用 CPU 继续',
    },
    {
      re: /^로컬 번역: GPU 메모리가 부족해 CPU로 진행합니다/gm,
      to: '本地翻译：GPU 内存不足，改用 CPU 继续',
    },
  ],
};

// The main process writes some status lines in English. Each is shown in the interface language (English stays as it
// is); a file name or reason after the prefix is kept. ja/zh also have older English rules in LOG_I18N above.
const LOG_FROM_ENGLISH = [
  {
    re: /^Converting audio to WAV format\.\.\.$/,
    ko: '오디오를 WAV로 바꾸는 중…',
    ja: '音声を WAV に変換中…',
    zh: '正在将音频转换为 WAV…',
    pl: 'Konwertowanie dźwięku do WAV…',
  },
  {
    re: /^Audio conversion: (.+)$/,
    ko: '오디오 변환: $1',
    ja: '音声変換: $1',
    zh: '音频转换：$1',
    pl: 'Konwersja dźwięku: $1',
  },
  {
    re: /^Audio conversion completed\.$/,
    ko: '오디오 변환 완료',
    ja: '音声の変換が完了しました',
    zh: '音频转换完成',
    pl: 'Konwersja dźwięku zakończona',
  },
  {
    re: /^Starting extraction with whisper\.cpp \((CPU|Vulkan|CUDA)(?: mode|, flash-attn)?\)\.\.\.$/,
    ko: '자막 추출을 시작해요 (whisper.cpp, $1)',
    ja: '字幕の抽出を開始します (whisper.cpp, $1)',
    zh: '开始提取字幕（whisper.cpp，$1）',
    pl: 'Rozpoczynam wyodrębnianie napisów (whisper.cpp, $1)',
  },
  {
    re: /^Auto device: using (\S+)$/,
    ko: '처리 장치 자동 선택: $1',
    ja: '処理装置の自動選択: $1',
    zh: '自动选择处理设备：$1',
    pl: 'Automatyczny wybór urządzenia: $1',
  },
  {
    re: /^GPU not available, falling back to CPU$/,
    ko: 'GPU를 쓸 수 없어 CPU로 진행해요',
    ja: 'GPU を使えないため CPU で続行します',
    zh: 'GPU 不可用，改用 CPU',
    pl: 'GPU jest niedostępne, używam CPU',
  },
  {
    re: /^CUDA unavailable, using Vulkan GPU$/,
    ko: 'CUDA를 쓸 수 없어 Vulkan으로 GPU를 써요',
    ja: 'CUDA を使えないため Vulkan で GPU を使います',
    zh: 'CUDA 不可用，改用 Vulkan 调用 GPU',
    pl: 'CUDA jest niedostępne, używam GPU przez Vulkan',
  },
  {
    re: /^(\S+) run failed, falling back to (\S+)\.\.\.$/,
    ko: (_m, from, to) => `${from} 실행이 실패해 ${to}${to === 'Vulkan' ? '으로' : '로'} 다시 시도해요`,
    ja: '$1 での実行に失敗したため $2 で再試行します',
    zh: '$1 运行失败，改用 $2 重试',
    pl: 'Uruchomienie na $1 nie powiodło się, ponawiam na $2',
  },
  {
    re: /^Completed: (.+)$/,
    ko: '자막 저장: $1',
    ja: '字幕を保存: $1',
    zh: '已保存字幕：$1',
    pl: 'Zapisano napisy: $1',
  },
  {
    re: /^Extraction stage finished \(success: (\d+), failed: (\d+)\)$/,
    ko: '자막 추출 단계 완료 (성공: $1, 실패: $2)',
    ja: '字幕抽出の段階が完了 (成功: $1, 失敗: $2)',
    zh: '字幕提取阶段完成（成功: $1, 失败: $2）',
    pl: 'Etap wyodrębniania zakończony (sukces: $1, nieudane: $2)',
  },
  {
    re: /^Model already prepared: (.+)$/,
    ko: '모델 준비됨: $1',
    ja: 'モデルは準備済みです: $1',
    zh: '模型已就绪：$1',
    pl: 'Model gotowy: $1',
  },
  {
    re: /^Starting GGML model download: (.+)$/,
    ko: '모델 내려받기 시작: $1',
    ja: 'モデルのダウンロードを開始: $1',
    zh: '开始下载模型：$1',
    pl: 'Rozpoczynam pobieranie modelu: $1',
  },
  {
    re: /^GGML Model download completed: (.+)$/,
    ko: '모델 내려받기 완료: $1',
    ja: 'モデルのダウンロード完了: $1',
    zh: '模型下载完成：$1',
    pl: 'Pobieranie modelu zakończone: $1',
  },
  {
    re: /^Model download cancelled$/,
    ko: '모델 내려받기를 취소했어요',
    ja: 'モデルのダウンロードを中止しました',
    zh: '已取消下载模型',
    pl: 'Anulowano pobieranie modelu',
  },
  {
    re: /^Splitting long audio into segments for stable processing\.\.\.$/,
    ko: '긴 오디오를 안정적으로 처리하려고 구간으로 나누는 중…',
    ja: '長い音声を安定して処理するため区間に分けています…',
    zh: '为稳定处理，正在将长音频分段…',
    pl: 'Dzielę długie nagranie na fragmenty, aby przetworzyć je stabilnie…',
  },
  {
    re: /^=== Processing segment (\d+)\/(\d+) ===$/,
    ko: '구간 $1/$2 처리 중',
    ja: '区間 $1/$2 を処理中',
    zh: '正在处理第 $1/$2 段',
    pl: 'Przetwarzanie fragmentu $1/$2',
  },
  {
    re: /^Cleaning memory before next segment\.\.\.$/,
    ko: '다음 구간 전에 메모리 정리 중…',
    ja: '次の区間の前にメモリを整理中…',
    zh: '处理下一段前正在清理内存…',
    pl: 'Zwalnianie pamięci przed kolejnym fragmentem…',
  },
  {
    re: /^Merging (\d+) subtitle segments\.\.\.$/,
    ko: '자막 구간 $1개를 합치는 중…',
    ja: '字幕の区間 $1 個を結合中…',
    zh: '正在合并 $1 段字幕…',
    pl: 'Łączenie $1 fragmentów napisów…',
  },
  {
    re: /^Subtitle merge completed!$/,
    ko: '자막 합치기 완료',
    ja: '字幕の結合が完了しました',
    zh: '字幕合并完成',
    pl: 'Łączenie napisów zakończone',
  },
  {
    re: /^Segmented processing failed, trying standard method\.\.\.$/,
    ko: '구간 처리에 실패해 한 번에 처리하는 방식으로 다시 시도해요',
    ja: '区間ごとの処理に失敗したため、一括処理で再試行します',
    zh: '分段处理失败，改为整体处理重试',
    pl: 'Przetwarzanie fragmentami nie powiodło się, próbuję w całości',
  },
  {
    re: /^Output cleanup skipped \(would remove all lines\)\.$/,
    ko: '정리하면 모든 줄이 지워져서 자막 정리를 건너뛰었어요',
    ja: 'すべての行が消えてしまうため、字幕の整理をスキップしました',
    zh: '整理会删除所有行，已跳过字幕整理',
    pl: 'Pominięto porządkowanie napisów (usunęłoby wszystkie wiersze)',
  },
  {
    re: /^Starting Cohere Transcribe 2 \((GPU|CPU)\)$/,
    ko: 'Cohere Transcribe 2로 받아쓰기를 시작해요 ($1)',
    ja: 'Cohere Transcribe 2 で文字起こしを開始します ($1)',
    zh: '开始使用 Cohere Transcribe 2 转写（$1）',
    pl: 'Rozpoczynam transkrypcję w Cohere Transcribe 2 ($1)',
  },
  {
    re: /^(?:Sync-first )?SRT saved: (.+)$/,
    ko: '자막 저장: $1',
    ja: '字幕を保存: $1',
    zh: '已保存字幕：$1',
    pl: 'Zapisano napisy: $1',
  },
  {
    re: /^GPU run failed \((.*)\)\. Falling back to (\S+)\.\.\.$/,
    ko: (_m, why, to) => `GPU 실행이 실패해 ${to}${to === 'Vulkan' ? '으로' : '로'} 다시 시도해요 (${why})`,
    ja: 'GPU での実行に失敗したため $2 で再試行します ($1)',
    zh: 'GPU 运行失败，改用 $2 重试（$1）',
    pl: 'Uruchomienie na GPU nie powiodło się, ponawiam na $2 ($1)',
  },
  {
    re: /^Verifying (.+) \(([\d.]+) GB, once per file\)\.\.\.$/,
    ko: '$1 파일을 확인하는 중… ($2 GB, 파일마다 한 번만)',
    ja: '$1 を確認中… ($2 GB、ファイルごとに 1 回だけ)',
    zh: '正在校验 $1…（$2 GB，每个文件仅一次）',
    pl: 'Sprawdzanie pliku $1… ($2 GB, tylko raz dla każdego pliku)',
  },
  {
    re: /^Created segment (\d+)\/(\d+)$/,
    ko: '구간 $1/$2 만듦',
    ja: 'セグメント $1/$2 を作成',
    zh: '已创建分段 $1/$2',
    pl: 'Utworzono segment $1/$2',
  },
  {
    re: /^Copying (\S+) model from the previous version's folder: (.+)$/,
    ko: '이전 버전 폴더에서 $1 모델을 가져오는 중: $2',
    ja: '前のバージョンのフォルダーから $1 モデルをコピー中: $2',
    zh: '正在从旧版本文件夹复制 $1 模型：$2',
    pl: 'Kopiuję model $1 z folderu poprzedniej wersji: $2',
  },
  {
    re: /^Model ready: (\S+)\. The previous copy is still at (.+); you can delete it if no other Windows account uses it\.$/,
    ko: '모델 준비됨: $1. 예전 파일은 $2에 그대로 있어요. 다른 Windows 계정에서 안 쓰면 지워도 돼요',
    ja: 'モデルの準備ができました: $1。以前のコピーは $2 に残っています。ほかの Windows アカウントで使わないなら削除できます',
    zh: '模型已就绪：$1。旧文件仍在 $2，如果没有其他 Windows 账户使用，可以删除',
    pl: 'Model gotowy: $1. Poprzednia kopia nadal jest w $2; możesz ją usunąć, jeśli nie korzysta z niej inne konto Windows',
  },
  {
    re: /^The (\S+) model in (.+) failed verification and was not used\.$/,
    ko: '$2에 있는 $1 모델은 확인에 실패해서 쓰지 않았어요',
    ja: '$2 にある $1 モデルは検証に失敗したため使いませんでした',
    zh: '$2 中的 $1 模型校验失败，未使用',
    pl: 'Model $1 z $2 nie przeszedł weryfikacji i nie został użyty',
  },
  {
    re: /^\[Warning\] Subtitle file is empty \(no speech detected in this video\/audio\)\.$/,
    ko: '[경고] 자막 파일이 비어 있어요 (이 영상에서 말소리를 찾지 못했어요)',
    ja: '[警告] 字幕ファイルが空です (この動画や音声から話し声が見つかりませんでした)',
    zh: '[警告] 字幕文件为空（未在此视频或音频中检测到语音）',
    pl: '[Ostrzeżenie] Plik napisów jest pusty (w nagraniu nie wykryto mowy)',
  },
  {
    re: /^\[ERROR\] Model download failed: (.+)$/,
    ko: '[오류] 모델을 받지 못했어요: $1',
    ja: '[エラー] モデルをダウンロードできませんでした: $1',
    zh: '[错误] 模型下载失败：$1',
    pl: '[Błąd] Nie udało się pobrać modelu: $1',
  },
  {
    re: /^Preparing GPU sync engine \(Faster-Whisper-XXL, ~1\.4GB\)\. This first-time download can take a while\.\.\.$/,
    ko: '싱크 특화 엔진을 준비하는 중… (Faster-Whisper-XXL, 약 1.4GB, 처음 한 번은 시간이 걸려요)',
    ja: 'Sync エンジンを準備中… (Faster-Whisper-XXL、約 1.4GB。初回のダウンロードには時間がかかります)',
    zh: '正在准备 Sync 引擎…（Faster-Whisper-XXL，约 1.4GB，首次下载需要一些时间）',
    pl: 'Przygotowuję silnik Sync… (Faster-Whisper-XXL, ok. 1,4 GB, pierwsze pobieranie może potrwać)',
  },
  {
    re: /^Extracting GPU sync engine \(this can take a minute\)\.\.\.$/,
    ko: '싱크 특화 엔진 압축을 푸는 중… (1분쯤 걸려요)',
    ja: 'Sync エンジンを展開中… (1 分ほどかかります)',
    zh: '正在解压 Sync 引擎…（大约需要一分钟）',
    pl: 'Rozpakowuję silnik Sync… (może potrwać minutę)',
  },
  {
    re: /^GPU sync engine ready\.$/,
    ko: '싱크 특화 엔진 준비 완료',
    ja: 'Sync エンジンの準備が完了しました',
    zh: 'Sync 引擎准备完成',
    pl: 'Silnik Sync gotowy',
  },
  {
    re: /^Reusing the verified sync engine archive already downloaded\.$/,
    ko: '이미 받아서 확인한 싱크 특화 엔진 파일을 다시 써요',
    ja: 'ダウンロード済みで確認済みの Sync エンジンのファイルを再利用します',
    zh: '复用已下载并校验的 Sync 引擎文件',
    pl: 'Używam pobranego i sprawdzonego już archiwum silnika Sync',
  },
  {
    re: /^Sync engine supports CUDA or CPU only\. CUDA is unavailable, so this run will use CPU\. Vulkan is not used by Sync\.$/,
    ko: '싱크 특화 모델은 CUDA나 CPU로만 돌아가요. CUDA를 쓸 수 없어서 이번에는 CPU로 실행해요',
    ja: 'Sync エンジンは CUDA か CPU でのみ動作します。CUDA を使えないため、今回は CPU で実行します',
    zh: 'Sync 引擎仅支持 CUDA 或 CPU。CUDA 不可用，本次将使用 CPU 运行',
    pl: 'Silnik Sync działa tylko na CUDA lub CPU. CUDA jest niedostępne, więc tym razem użyję CPU',
  },
  {
    re: /^Sync engine does not support this GPU yet \(compute ([\d.]+)\), so this run will use CPU\. large-v3-turbo runs on this GPU and is much faster\.$/,
    ko: '이 그래픽카드는 싱크 특화 모델이 아직 지원하지 않아서 이번에는 CPU로 실행해요. Large v3 Turbo는 이 그래픽카드에서 훨씬 빨라요',
    ja: 'このグラフィックカードには Sync エンジンがまだ対応していないため、今回は CPU で実行します。Large v3 Turbo はこのカードでずっと速く動きます',
    zh: 'Sync 引擎暂不支持此显卡，本次将使用 CPU 运行。Large v3 Turbo 在此显卡上快得多',
    pl: 'Silnik Sync nie obsługuje jeszcze tej karty graficznej, więc tym razem użyję CPU. Large v3 Turbo działa na tej karcie znacznie szybciej',
  },
  {
    re: /^Starting sync repair extraction \((.+)\)\. This mode is for subtitles that do not sync with normal models; English is usually faster with large-v3-turbo\.$/,
    ko: '싱크 특화 모델로 받아쓰기를 시작해요 ($1). 일반 모델로 싱크가 안 맞는 영상에 쓰는 방식이에요',
    ja: 'Sync モデルで文字起こしを開始します ($1)。通常のモデルで字幕がずれる動画向けのモードです',
    zh: '开始使用 Sync 模型转写（$1）。此模式用于普通模型字幕不同步的视频',
    pl: 'Rozpoczynam transkrypcję modelem Sync ($1). Ten tryb jest dla nagrań, w których zwykłe modele gubią synchronizację',
  },
  {
    re: /^Transcribing \(sync-first (.+), (GPU|CPU)\)\.\.\. (\d+)%$/,
    ko: '받아쓰는 중 (싱크 특화 $1, $2)… $3%',
    ja: '文字起こし中 (Sync $1、$2)… $3%',
    zh: '正在转写（Sync $1，$2）… $3%',
    pl: 'Transkrypcja (Sync $1, $2)… $3%',
  },
  {
    re: /^Preparing speaker change detection \(first time only\)\.\.\.$/,
    ko: '화자 구분을 준비하는 중… (처음 한 번만)',
    ja: '話者の切り替わり検出を準備中… (初回のみ)',
    zh: '正在准备说话人切换检测…（仅首次）',
    pl: 'Przygotowuję wykrywanie zmiany mówcy… (tylko za pierwszym razem)',
  },
  {
    re: /^Speaker change detection ready\.$/,
    ko: '화자 구분 준비 완료',
    ja: '話者の切り替わり検出の準備が完了しました',
    zh: '说话人切换检测准备完成',
    pl: 'Wykrywanie zmiany mówcy gotowe',
  },
  {
    re: /^Detecting speaker changes(.*)\.\.\.$/,
    ko: '화자가 바뀌는 곳을 찾는 중$1…',
    ja: '話者の切り替わりを検出中$1…',
    zh: '正在检测说话人切换$1…',
    pl: 'Wykrywam zmiany mówcy$1…',
  },
  {
    re: /^Speaker change detection (\d+)%$/,
    ko: '화자 구분 $1%',
    ja: '話者の切り替わり検出 $1%',
    zh: '说话人切换检测 $1%',
    pl: 'Wykrywanie zmiany mówcy $1%',
  },
  {
    re: /^Speaker change detection finished in (\d+)s \((\d+) voices\)$/,
    ko: '화자 구분 완료: $1초, 목소리 $2개',
    ja: '話者の切り替わり検出が完了: $1 秒、声 $2 人分',
    zh: '说话人切换检测完成：$1 秒，$2 个声音',
    pl: 'Wykrywanie zmiany mówcy zakończone: $1 s, głosy: $2',
  },
  {
    re: /^Speaker change marks: (\d+) of (\d+) lines start with '-'$/,
    ko: "화자 표시: $2줄 중 $1줄 앞에 '-'를 붙였어요",
    ja: "話者の印: $2 行中 $1 行の先頭に '-' を付けました",
    zh: "说话人标记：$2 行中有 $1 行以 '-' 开头",
    pl: "Znaczniki mówcy: $1 z $2 wierszy zaczyna się od '-'",
  },
  {
    re: /^\[Warning\] Speaker change marks skipped: could not read the audio length\.$/,
    ko: '[경고] 오디오 길이를 읽지 못해서 화자 표시를 건너뛰었어요',
    ja: '[警告] 音声の長さを読み取れなかったため、話者の印をスキップしました',
    zh: '[警告] 无法读取音频长度，已跳过说话人标记',
    pl: '[Ostrzeżenie] Pominięto znaczniki mówcy: nie udało się odczytać długości dźwięku',
  },
  {
    re: /^\[Warning\] Speaker change marks skipped: detection files are missing or failed verification\. Turn the setting off and on again to download them\.$/,
    ko: '[경고] 화자 구분 파일이 없거나 확인에 실패해서 화자 표시를 건너뛰었어요. 설정을 껐다 켜면 다시 받아요',
    ja: '[警告] 検出用ファイルがないか検証に失敗したため、話者の印をスキップしました。設定をオフにしてからオンにすると再ダウンロードします',
    zh: '[警告] 检测文件缺失或校验失败，已跳过说话人标记。关闭再打开该设置即可重新下载',
    pl: '[Ostrzeżenie] Pominięto znaczniki mówcy: brak plików wykrywania lub nie przeszły weryfikacji. Wyłącz i włącz ustawienie, aby pobrać je ponownie',
  },
  {
    re: /^\[Warning\] Could not add speaker change marks: (.+)$/,
    ko: '[경고] 화자 표시를 붙이지 못했어요: $1',
    ja: '[警告] 話者の印を付けられませんでした: $1',
    zh: '[警告] 无法添加说话人标记：$1',
    pl: '[Ostrzeżenie] Nie udało się dodać znaczników mówcy: $1',
  },
  {
    re: /^\[Warning\] Speaker change detection failed; saving subtitles without '-' marks \((.+)\)$/,
    ko: "[경고] 화자 구분에 실패해서 '-' 표시 없이 자막을 저장해요 ($1)",
    ja: "[警告] 話者の切り替わり検出に失敗したため、'-' の印なしで字幕を保存します ($1)",
    zh: "[警告] 说话人切换检测失败，将保存不带 '-' 标记的字幕（$1）",
    pl: "[Ostrzeżenie] Wykrywanie zmiany mówcy nie powiodło się; zapisuję napisy bez znaków '-' ($1)",
  },
  {
    re: /^\[Warning\] Speaker change detection skipped: (.+)$/,
    ko: '[경고] 화자 구분을 건너뛰었어요: $1',
    ja: '[警告] 話者の切り替わり検出をスキップしました: $1',
    zh: '[警告] 已跳过说话人切换检测：$1',
    pl: '[Ostrzeżenie] Pominięto wykrywanie zmiany mówcy: $1',
  },
  {
    re: /^\[ERROR\] Speaker change detection download failed: (.+)$/,
    ko: '[오류] 화자 구분 파일을 받지 못했어요: $1',
    ja: '[エラー] 話者の切り替わり検出ファイルをダウンロードできませんでした: $1',
    zh: '[错误] 说话人切换检测文件下载失败：$1',
    pl: '[Błąd] Nie udało się pobrać plików wykrywania zmiany mówcy: $1',
  },
];

// === UI 텍스트 I18N ===
// I18N object moved to locales/i18n.js

// 에러 메시지 다국어 변환 헬퍼
// "all translations failed" summary message, chosen by translation method.
// Local translation has no API key, so never show the API key/quota hint here
// (that wrong hint was the source of user confusion).
// eslint-disable-next-line no-unused-vars -- shared classic-script API used by progress.js and processing.js
function getAllFailedMsg() {
  const d = I18N[currentUiLang] || I18N.ko;
  const method = document.getElementById('translationSelect')?.value;
  if (method === 'local') return d.allFailedLocal || d.allFailed || 'All translations failed';
  if (method && method !== 'none') return d.allFailedApi || d.allFailed || 'All translations failed';
  return d.allFailed || 'All tasks failed';
}

// Shared classic-script API used by progress.js, processing.js and models.js.
function getLocalizedError(errorMessage) {
  if (!errorMessage) return I18N[currentUiLang].errorUnknown;

  const lang = I18N[currentUiLang];

  // 모델 다운로드 경로들의 공통 디스크 부족 메시지.
  const diskSpace = String(errorMessage).match(/Not enough disk space: need ([\d.]+) GB, free ([\d.]+) GB/i);
  if (diskSpace) {
    return (lang.errorDiskSpace || 'Not enough disk space. Required: {required} GB, free: {free} GB.')
      .replace('{required}', diskSpace[1])
      .replace('{free}', diskSpace[2]);
  }

  // 크기는 맞지만 해시가 다른 로컬 모델은 main이 지웠다. 다음 실행에서 다시 받는다는 안내로 바꾼다.
  if (errorMessage.includes('LOCAL_MODEL_INTEGRITY')) {
    return lang.errorModelIntegrity || errorMessage;
  }
  if (errorMessage.includes('NO_DIALOGUE')) return lang.errorNoDialogue || errorMessage;
  const unsupported = String(errorMessage).match(/LOCAL_UNSUPPORTED_LANGUAGE: ([\w, -]+)/);
  if (unsupported && lang.errorLocalUnsupportedLanguage) {
    const names = unsupported[1]
      .split(',')
      .map((code) => code.trim())
      .map((code) => `${(lang.langNames || {})[code] || code} (${code})`);
    return lang.errorLocalUnsupportedLanguage.replace('{langs}', names.join(', '));
  }

  // main process에서 오는 영어 에러 메시지 → 현지화
  if (errorMessage.includes('GPU memory shortage') || errorMessage.includes('GPU 메모리 부족')) {
    return lang.errorGpuMemory;
  }
  if (errorMessage.includes('Process terminated abnormally') || errorMessage.includes('프로세스가 비정상적으로')) {
    return lang.errorProcessCrash;
  }
  if (errorMessage.includes('Whisper processing failed') || errorMessage.includes('Whisper 처리 실패')) {
    return lang.errorWhisperFailed;
  }
  // main process는 "파일이 없음"과 "있는데 실행이 막힘"을 구분해서 보낸다.
  // 복구 방법이 서로 다르므로 하나의 문구로 합치지 않는다.
  if (errorMessage.includes('whisper-cli')) {
    if (errorMessage.includes('is missing from')) {
      return lang.errorWhisperMissing;
    }
    if (errorMessage.includes('could not be launched') || errorMessage.includes('code 127')) {
      return lang.errorWhisperBlocked;
    }
  }
  if (errorMessage.includes('CPU build is available') || errorMessage.includes('CPU 빌드가 설치')) {
    return lang.errorDllCpuAvailable || lang.errorDllEntryPointNotFound;
  }
  if (errorMessage.includes('DLL entry point not found') || errorMessage.includes('0xC0000139')) {
    return lang.errorDllEntryPointNotFound;
  }
  if (errorMessage.includes('Required DLL not found') || errorMessage.includes('0xC0000135')) {
    return lang.errorDllNotFound;
  }
  if (errorMessage.includes('MyMemory daily quota exceeded')) {
    return lang.myMemoryQuotaExceeded;
  }
  if (errorMessage.includes('SRT file path missing') || errorMessage.includes('SRT 파일 경로')) {
    return lang.errorSrtPathMissing;
  }
  if (errorMessage.includes('TRANSLATION_PASSTHROUGH') || errorMessage.includes('LOCAL_TIMEOUT')) {
    return lang.errorTranslationPassthrough || lang.errorEmptyTranslation;
  }
  if (errorMessage.includes('empty translation') || errorMessage.includes('번역 결과가 비어')) {
    return lang.errorEmptyTranslation;
  }
  if (
    errorMessage.includes('API_QUOTA_EXCEEDED') ||
    /\b429\b/.test(errorMessage) ||
    errorMessage.includes('quota exceeded') ||
    errorMessage.includes('Too Many Requests')
  ) {
    return lang.errorApiQuotaExceeded;
  }
  // Common failures with a plain-language line; the raw text stays in the details and the log.
  if (/Cohere Transcribe does not support this language/.test(errorMessage))
    return lang.errorCohereLanguage || errorMessage;
  if (/Audio conversion failed|ffmpeg/i.test(errorMessage)) return lang.errorAudioConvert || errorMessage;
  if (/ENOENT|no such file|File not found|does not exist/i.test(errorMessage)) {
    return lang.errorFileMissing || errorMessage;
  }
  if (/out of memory|ENOMEM|allocation failed|bad_alloc/i.test(errorMessage)) {
    return lang.errorOutOfMemory || errorMessage;
  }
  if (/Failed to load model|model load|invalid model|LOCAL_MODEL_LOAD/i.test(errorMessage)) {
    return lang.errorModelLoad || errorMessage;
  }

  return errorMessage;
}

// The friendly line for a failed file, plus the raw detail when it differs (unknown errors get a generic line).
// eslint-disable-next-line no-unused-vars -- shared classic-script API used by live-doc.js
function describeError(errorMessage) {
  const lang = I18N[currentUiLang] || I18N.ko;
  const raw = String(errorMessage || '').trim();
  const text = getLocalizedError(raw);
  if (!raw) return { text, detail: '' };
  if (text === raw) return { text: lang.errorGenericFriendly || raw, detail: raw };
  return { text, detail: raw };
}

function localizeLog(text) {
  if (!text) return text;
  const rules = [
    ...(LOG_I18N[currentUiLang] || []),
    ...LOG_FROM_ENGLISH.filter((rule) => rule[currentUiLang]).map((rule) => ({ re: rule.re, to: rule[currentUiLang] })),
  ];
  if (!rules.length) return text;
  // 청크에 섞인 상태 줄은 번역하되, 전사 내용과 원래 줄바꿈은 보존한다.
  return text
    .split(/(\r\n|\n|\r)/)
    .map((line) => {
      if (_TRANSCRIPT_LINE_RE.test(line)) return line;
      const trimmed = line.trim();
      for (const { re, to } of rules) {
        // 상태 접두사 하나만 치환한다. 뒤의 파일명/오류 사유는 다시 번역하지 않는다.
        if (re.test(trimmed)) return trimmed.replace(re, to);
      }
      return line;
    })
    .join('');
}

// RAW 출력 함수(현지화 없이 실제 출력만 수행)
// eslint-disable-next-line no-unused-vars -- shared classic-script API used by progress.js
function appendOutputRaw(text) {
  // Route through the styled addOutput (defined earlier) so every log path
  // gets timestamp + icon + category color + group collapsing.
  addOutput(text);
}

// The translation progress line: one row per translation (time, icon and text like every other row) that each
// progress event rewrites in place. endTranslatingLine() closes it, so the next file's translation gets its own row at
// the bottom instead of rewriting an old one higher up.
let _translatingLineEl = null;
// eslint-disable-next-line no-unused-vars -- shared classic-script API used by progress.js
function updateTranslatingLine(text) {
  const output = document.getElementById('output');
  if (!output) return;
  if (output.addEventListener) _initLogPinning(output);
  const follow = _logPinned || _isLogAtBottom(output);
  const clean = String(text).replace(/\n$/, '');
  const cat = _LOG_CATS.find((c) => c.id === 'translate');
  if (_translatingLineEl && output.contains(_translatingLineEl)) {
    // 같은 진행 줄 갱신 (타임스탬프 유지)
    _translatingLineEl.lastChild.textContent = clean;
    _translatingLineEl.title = clean;
  } else {
    const el = document.createElement('div');
    el.className = 'log-line log-translating';
    _fillLogRow(el, cat, clean);
    output.appendChild(el);
    _translatingLineEl = el;
    _lastLog = { fold: null, count: 0, groupEl: null };
    // DOM 가볍게 유지 (addOutput과 동일한 프루닝)
    while (output.childNodes.length > 500) output.removeChild(output.firstChild);
  }
  if (follow) {
    output.scrollTop = output.scrollHeight;
    _logPinned = true;
  }
}

// eslint-disable-next-line no-unused-vars -- shared classic-script API used by progress.js
function endTranslatingLine() {
  _translatingLineEl = null;
}

// addOutput도 현지화 적용: 원본 addOutput를 백업한 뒤 현지화 래퍼로 교체.
const _addOutputRaw = addOutput;
addOutput = function (text) {
  _addOutputRaw(localizeLog(text));
};
