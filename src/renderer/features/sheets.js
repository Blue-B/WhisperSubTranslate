/* eslint-disable no-unused-vars -- classic renderer globals are shared across feature scripts */
// Sheets: a centred panel over the dimmed app. Used for the one-time confirmation before a model download
// and for the first-run setup. Only one sheet is open at a time; Esc and the backdrop dismiss it.

let _openSheet = null; // { el, resolve, previousFocus }

function _sheetLayer() {
  return document.getElementById('sheetLayer');
}

function _showSheet(el, resolve) {
  if (_openSheet) _closeSheet(false);
  const layer = _sheetLayer();
  layer.hidden = false;
  el.hidden = false;
  _openSheet = { el, resolve, previousFocus: document.activeElement };
  document.getElementById('appShell')?.setAttribute('inert', '');
}

function _closeSheet(result) {
  if (!_openSheet) return;
  const { el, resolve, previousFocus } = _openSheet;
  _openSheet = null;
  el.hidden = true;
  _sheetLayer().hidden = true;
  document.getElementById('appShell')?.removeAttribute('inert');
  if (previousFocus && typeof previousFocus.focus === 'function') {
    try {
      previousFocus.focus();
    } catch (_e) {
      /* the opener may be gone */
    }
  }
  resolve(result);
}

// Small confirmation sheet. Resolves true (primary) or false (cancel, Esc, backdrop).
function askConfirm({ title, body, okLabel, cancelLabel }) {
  const d = I18N[currentUiLang] || I18N.ko;
  return new Promise((resolve) => {
    const sheet = document.getElementById('confirmSheet');
    document.getElementById('confirmTitle').textContent = title || '';
    document.getElementById('confirmBody').textContent = body || '';
    const ok = document.getElementById('confirmOk');
    const cancel = document.getElementById('confirmCancel');
    ok.textContent = okLabel || d.confirmOk || 'OK';
    cancel.textContent = cancelLabel || d.btnCancel || 'Cancel';
    ok.onclick = () => _closeSheet(true);
    cancel.onclick = () => _closeSheet(false);
    _showSheet(sheet, resolve);
    ok.focus();
  });
}

// Same as askConfirm with positional arguments; falls back to the native dialog if the sheet markup is missing.
async function uiConfirm(title, body, okLabel, cancelLabel) {
  if (!document.getElementById('confirmSheet')) return window.confirm(`${title}\n\n${body}`);
  return askConfirm({ title, body, okLabel, cancelLabel });
}

function initSheets() {
  document.getElementById('sheetBackdrop')?.addEventListener('click', () => {
    if (_openSheet) _closeSheet(false);
  });
  document.addEventListener('keydown', (event) => {
    if (!_openSheet) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      _closeSheet(false);
    } else if (event.key === 'Tab') {
      const items = [..._openSheet.el.querySelectorAll('button:not([disabled]), input:not([disabled])')];
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });
}

// "x needs a one-time download (size). Download and start?" before a job that needs a model that is not installed.
// extra: an optional hardware warning added under the question.
function askModelDownload(modelLabel, sizeLabel, extra = '') {
  const d = I18N[currentUiLang] || I18N.ko;
  const question =
    typeof d.modelNeedsDownload === 'function'
      ? d.modelNeedsDownload(modelLabel, sizeLabel)
      : `${modelLabel} (${sizeLabel})`;
  return askConfirm({
    title: d.modelNeedsDownloadTitle || modelLabel,
    body: extra ? `${extra}\n\n${question}` : question,
    okLabel: d.modelDownloadAndStart || d.modelDownloadBtn,
    cancelLabel: d.btnCancel,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// First run
// ---------------------------------------------------------------------------------------------------------------

const CUDA_PACK_GB = 0.97; // the NVIDIA acceleration pack

function _fmtGb(gb) {
  return gb >= 10 ? `${Math.round(gb)} GB` : `${gb.toFixed(gb < 1 ? 2 : 1)} GB`;
}

function _catalogSizeGb(id) {
  const entry = MODEL_CATALOG.find((m) => m.id === id);
  const n = parseFloat(String(entry?.size || '').replace(/[^\d.]/g, ''));
  if (!entry || !n) return 0;
  return /MB/i.test(entry.size) ? n / 1024 : n;
}

async function readHardware() {
  const hw = { gpuName: '', vramGB: null, ramGB: null, freeDiskGB: null, nvidia: false };
  try {
    const info = await window.electronAPI.getGpuInfo();
    if (info) {
      hw.nvidia = !!info.available;
      hw.gpuName = info.available ? info.name || '' : '';
      hw.freeDiskGB = info.freeDiskGB ?? null;
    }
  } catch (_e) {
    /* leave unknown */
  }
  try {
    const fit = await window.electronAPI.localModelFit('mt3-1.8b');
    if (fit) {
      hw.vramGB = fit.vramGB ?? null;
      hw.ramGB = fit.ramGB ?? null;
    }
  } catch (_e) {
    /* leave unknown */
  }
  return hw;
}

function _hardwareLine(hw) {
  const d = I18N[currentUiLang] || I18N.ko;
  const parts = [];
  if (hw.gpuName) parts.push(hw.vramGB ? `${hw.gpuName} · ${Math.round(hw.vramGB)} GB` : hw.gpuName);
  else parts.push(d.frNoNvidia || 'GPU');
  if (hw.ramGB) parts.push(`${Math.round(hw.ramGB)} GB RAM`);
  if (hw.freeDiskGB != null)
    parts.push(typeof d.frFree === 'function' ? d.frFree(hw.freeDiskGB) : `${hw.freeDiskGB} GB`);
  return parts;
}

function _frItem({ key, name, desc, size, checked, locked }) {
  const label = document.createElement('label');
  label.className = `fr-item${locked ? ' is-static' : ''}`;
  label.dataset.item = key;
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.className = 'check';
  box.checked = checked;
  box.disabled = !!locked;
  const text = document.createElement('div');
  text.className = 'fr-text';
  const n = document.createElement('div');
  n.className = 'fr-name';
  n.textContent = name;
  const ds = document.createElement('div');
  ds.className = 'fr-desc';
  ds.textContent = desc;
  text.append(n, ds);
  const sz = document.createElement('span');
  sz.className = 'fr-size';
  sz.textContent = size;
  label.append(box, text, sz);
  return label;
}

// Resolves with the chosen model ids ({ speech, translation }) or null when the user chose "Later".
async function showFirstRunSheet() {
  const d = I18N[currentUiLang] || I18N.ko;
  const sheet = document.getElementById('firstRunSheet');
  const list = document.getElementById('frChecklist');
  const hardware = document.getElementById('frHardware');
  const total = document.getElementById('frTotal');
  const hw = await readHardware();

  hardware.replaceChildren();
  const dot = document.createElement('span');
  dot.className = 'status-dot ok';
  hardware.appendChild(dot);
  _hardwareLine(hw).forEach((part, i) => {
    if (i) {
      const sep = document.createElement('span');
      sep.className = 'sep';
      sep.textContent = '·';
      hardware.appendChild(sep);
    }
    const span = document.createElement('span');
    span.textContent = part;
    hardware.appendChild(span);
  });

  const speechId = 'whisper-large-v3-turbo';
  const trId = 'hy-mt-mt3-1.8b';
  const wantsLocal = document.getElementById('translationSelect')?.value === 'local';
  const items = [];
  if (hw.nvidia) {
    items.push({
      key: 'gpu',
      name: d.frGpuName,
      desc: d.frGpuDesc,
      size: _fmtGb(CUDA_PACK_GB),
      checked: true,
      locked: true,
    });
  }
  items.push({
    key: 'speech',
    name: `${d.frSpeechName} · large-v3-turbo`,
    desc: d.frSpeechDesc,
    size: _fmtGb(_catalogSizeGb(speechId)),
    checked: !availableModels['large-v3-turbo'],
    locked: !!availableModels['large-v3-turbo'],
  });
  items.push({
    key: 'translation',
    name: `${d.frTranslationName} · Hy-MT3 1.8B`,
    desc: d.frTranslationDesc,
    size: _fmtGb(_catalogSizeGb(trId)),
    checked: wantsLocal,
    locked: false,
  });
  list.replaceChildren(...items.map(_frItem));

  const sizeOf = { gpu: CUDA_PACK_GB, speech: _catalogSizeGb(speechId), translation: _catalogSizeGb(trId) };
  const refresh = () => {
    let gb = 0;
    list.querySelectorAll('.fr-item').forEach((row) => {
      const box = row.querySelector('input');
      if (box.checked && !(row.dataset.item === 'speech' && availableModels['large-v3-turbo']))
        gb += sizeOf[row.dataset.item] || 0;
    });
    total.textContent = typeof d.frTotal === 'function' ? d.frTotal(_fmtGb(gb)) : _fmtGb(gb);
    document.getElementById('frDownload').disabled = false;
  };
  list.onchange = refresh;
  refresh();

  return new Promise((resolve) => {
    document.getElementById('frLater').onclick = () => _closeSheet(null);
    document.getElementById('frDownload').onclick = () => {
      const chosen = {};
      list.querySelectorAll('.fr-item').forEach((row) => {
        const box = row.querySelector('input');
        if (box.checked && !box.disabled) chosen[row.dataset.item] = true;
      });
      _closeSheet(chosen);
    };
    _showSheet(sheet, resolve);
    document.getElementById('frDownload').focus();
  });
}

// A fresh install: nothing saved yet, no history, and the sheet was never answered.
async function isFreshInstall() {
  try {
    const res = await window.electronAPI.loadApiKeys();
    const keys = res?.keys || {};
    if (keys.firstRunDone) return false;
    const touched = ['selectedModel', 'selectedLanguage', 'selectedDevice', 'selectedTranslation', 'uiLanguage'];
    if (touched.some((k) => keys[k])) return false;
    return (await ensureHistoryLoaded()).length === 0;
  } catch (_e) {
    return false;
  }
}

async function maybeShowFirstRun() {
  if (!(await isFreshInstall())) return;
  const chosen = await showFirstRunSheet();
  try {
    await window.electronAPI.saveApiKeys({ firstRunDone: true });
  } catch (_e) {
    /* shown again next start */
  }
  if (!chosen) return;
  if (chosen.speech) {
    const entry = MODEL_CATALOG.find((m) => m.id === 'whisper-large-v3-turbo');
    if (entry) downloadCatalogModel(entry);
  }
  if (chosen.translation) {
    const entry = MODEL_CATALOG.find((m) => m.id === 'hy-mt-mt3-1.8b');
    if (entry) downloadCatalogModel(entry);
  }
}
