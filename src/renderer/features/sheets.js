/* eslint-disable no-unused-vars -- classic renderer globals are shared across feature scripts */
// Sheets: a centred panel over the dimmed app. Used for the one-time confirmation before a model download
// and for the first-run setup. Only one sheet is open at a time; Esc and the backdrop dismiss it.

let _openSheet = null; // { el, resolve, previousFocus, modal, render, onClose }
// Sheets waiting for a modal sheet (the first-run setup) to close, oldest first. Each is shown as asked when its turn
// comes; nothing is answered on the user's behalf while it waits.
const _sheetQueue = [];

function _sheetLayer() {
  return document.getElementById('sheetLayer');
}

// modal: Esc and the backdrop do not close it (the first-run setup must be completed).
// render: fills the sheet and moves focus; it runs when the sheet is really shown (also after waiting in the queue),
// so two waiting sheets that share markup never overwrite each other.
// onClose: runs however the sheet is closed (button, Esc or backdrop).
function _showSheet(el, resolve, { modal = false, render = null, onClose = null } = {}) {
  const request = { el, resolve, modal, render, onClose };
  if (_openSheet?.modal) {
    _sheetQueue.push(request);
    return;
  }
  if (_openSheet && modal) {
    // A modal sheet goes on top of an open question: the question waits and comes back afterwards, unanswered.
    const waiting = _openSheet;
    _openSheet = null;
    waiting.el.hidden = true;
    _sheetQueue.unshift(waiting);
  } else if (_openSheet) {
    _closeSheet(false);
  }
  _sheetLayer().hidden = false;
  el.hidden = false;
  _openSheet = { ...request, previousFocus: document.activeElement };
  document.getElementById('appShell')?.setAttribute('inert', '');
  if (render) render();
}

function _closeSheet(result) {
  if (!_openSheet) return;
  const { el, resolve, previousFocus, onClose } = _openSheet;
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
  if (onClose) onClose();
  resolve(result);
  const next = _sheetQueue.shift();
  if (next) _showSheet(next.el, next.resolve, next);
}

// Small confirmation sheet. Resolves true (primary) or false (cancel, Esc, backdrop).
function askConfirm({ title, body, okLabel, cancelLabel }) {
  const d = I18N[currentUiLang] || I18N.ko;
  return new Promise((resolve) => {
    const sheet = document.getElementById('confirmSheet');
    const render = () => {
      document.getElementById('confirmTitle').textContent = title || '';
      document.getElementById('confirmBody').textContent = body || '';
      const ok = document.getElementById('confirmOk');
      const cancel = document.getElementById('confirmCancel');
      ok.textContent = okLabel || d.confirmOk || 'OK';
      cancel.textContent = cancelLabel || d.btnCancel || 'Cancel';
      ok.onclick = () => _closeSheet(true);
      cancel.onclick = () => _closeSheet(false);
      ok.focus();
    };
    _showSheet(sheet, resolve, { render });
  });
}

// Same as askConfirm with positional arguments; falls back to the native dialog if the sheet markup is missing.
async function uiConfirm(title, body, okLabel, cancelLabel) {
  if (!document.getElementById('confirmSheet')) return window.confirm(`${title}\n\n${body}`);
  return askConfirm({ title, body, okLabel, cancelLabel });
}

function initSheets() {
  document.getElementById('sheetBackdrop')?.addEventListener('click', () => {
    if (_openSheet && !_openSheet.modal) _closeSheet(false);
  });
  document.addEventListener('keydown', (event) => {
    if (!_openSheet) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!_openSheet.modal) _closeSheet(false);
    } else if (event.key === 'Tab') {
      const items = [
        ..._openSheet.el.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex="0"]'),
      ];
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
// First run: a required four-step setup (language, this PC and the models chosen for it, downloads, ready).
// ---------------------------------------------------------------------------------------------------------------

const CUDA_PACK_GB = 0.97; // the NVIDIA acceleration pack
const WIZARD_LANGUAGES = [
  ['ko', '한국어'],
  ['en', 'English'],
  ['ja', '日本語'],
  ['zh', '中文'],
  ['pl', 'Polski'],
];
const PACK_BUSY_STATES = ['downloading', 'extracting', 'verifying', 'activating'];

let _wiz = null; // the running setup: { step, hw, hw2, picks, cancelled, ... }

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

function _el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const _catalogEntry = (id) => MODEL_CATALOG.find((m) => m.id === id);

async function _isCatalogInstalled(m) {
  try {
    if (m.hyId) return !!(await window.electronAPI.localModelStatus(m.hyId))?.installed;
    const status = (await window.electronAPI.checkModelStatus()) || {};
    return !!(m.syncEngine ? status['large-v2-sync'] : status[m.whisperKey]);
  } catch (_e) {
    return false;
  }
}

// The translation pick that downloads no model: the user will use an online translator (DeepL, ChatGPT, ...).
const WIZ_ONLINE = 'online';

// The three parts, in download order. The pack row exists only with an NVIDIA card whose pack is managed.
// The online-translator pick shows as a row on step 2 but has nothing to download.
function _wizardItems({ forDownload = false } = {}) {
  const d = I18N[currentUiLang] || I18N.ko;
  const items = [];
  if (_wiz.hw.nvidia && _cudaPackStatus?.enabled && _cudaPackStatus.state !== 'inactive') {
    items.push({
      key: 'pack',
      name: d.wizPackName,
      reason: d.wizReasonPack,
      gb: CUDA_PACK_GB,
      size: '970 MB',
    });
  }
  // "Download later": only the NVIDIA pack is downloaded now (the graphics card needs it); the models wait.
  if (forDownload && _wiz.modelsLater) return items;
  for (const part of ['speech', 'translation']) {
    if (part === 'translation' && _wiz.picks.translation === WIZ_ONLINE) {
      if (!forDownload)
        items.push({ key: part, online: true, name: d.wizOnlineName, reason: d.wizOnlineReason, gb: 0 });
      continue;
    }
    const m = _catalogEntry(_wiz.picks[part]);
    items.push({
      key: part,
      model: m,
      name: _modelDisplayName(d, m),
      reason: _wiz.picks[`${part}Chosen`] ? d.wizReasonChosen : d[_wiz.recommended[part].reason],
      gb: _catalogSizeGb(m.id),
      size: m.size.replace('~', ''), // the same figure as the Models page and the pick list
    });
  }
  return items;
}

function _renderWizardSteps() {
  const d = I18N[currentUiLang] || I18N.ko;
  document.querySelectorAll('#wizSteps li').forEach((li) => {
    const n = Number(li.dataset.step);
    li.querySelector('.wiz-label').textContent = d[`wizStep${n}`];
    li.classList.toggle('is-current', n === _wiz.step);
    li.classList.toggle('is-done', n < _wiz.step);
  });
}

function _wizardChrome({ title, sub, pose, back, next, later = null, note = '' }) {
  const d = I18N[currentUiLang] || I18N.ko;
  document.getElementById('wizTitle').textContent = title;
  document.getElementById('wizSub').textContent = sub || '';
  setWispyPose(document.getElementById('wizWispy'), pose);
  const backBtn = document.getElementById('wizBack');
  const nextBtn = document.getElementById('wizNext');
  const laterBtn = document.getElementById('wizLater');
  laterBtn.hidden = !later;
  if (later) {
    laterBtn.textContent = later.label;
    laterBtn.onclick = later.run;
  }
  backBtn.hidden = !back;
  nextBtn.hidden = !next;
  if (back) {
    backBtn.textContent = d.wizBack;
    backBtn.onclick = back;
  }
  if (next) {
    nextBtn.textContent = next.label;
    nextBtn.onclick = next.run;
    nextBtn.disabled = !!next.disabled;
  }
  document.getElementById('wizNote').textContent = note;
  // Welcome and done keep the large centred mascot; the working steps (this PC, choosing, downloads) use a compact
  // header row so the content starts near the top.
  document.getElementById('firstRunSheet').classList.toggle('is-compact', _wiz.step === 2 || _wiz.step === 3);
  _renderWizardSteps();
}

// Step 1: the interface language, preselected from the system language (or the saved choice).
function _wizardLanguageStep() {
  const d = I18N[currentUiLang] || I18N.ko;
  _wiz.step = 1;
  _wizardChrome({
    title: d.wizLangTitle,
    sub: d.wizLangSub,
    pose: 'idle',
    next: { label: d.wizNext, run: _wizardPcStep, disabled: !_wiz.hw },
  });
  const list = _el('div', 'wiz-langs');
  list.setAttribute('role', 'radiogroup');
  for (const [code, label] of WIZARD_LANGUAGES) {
    const button = _el('button', 'wiz-lang', label);
    button.type = 'button';
    button.dataset.lang = code;
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', String(code === currentUiLang));
    button.addEventListener('click', () => {
      const select = document.getElementById('uiLanguageSelect');
      select.value = code;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      _wizardLanguageStep();
      document.querySelector(`#wizBody .wiz-lang[data-lang="${code}"]`)?.focus();
    });
    list.appendChild(button);
  }
  document.getElementById('wizBody').replaceChildren(list);
}

function _wizardPartRow(part, item) {
  const d = I18N[currentUiLang] || I18N.ko;
  const row = _el('button', 'wiz-row is-pick');
  row.type = 'button';
  row.dataset.item = part;
  const text = _el('span', 'wiz-row-text');
  text.append(_el('span', 'wiz-row-name', item.name), _el('span', 'wiz-row-reason', item.reason));
  row.append(
    text,
    _el('span', 'wiz-row-size', item.online ? '' : item.size),
    _el('span', 'wiz-row-action', d.wizChange)
  );
  row.addEventListener('click', () => _wizardChooseStep(part));
  return row;
}

// Step 2: this PC, and the models chosen for it. Every row opens the full list for that part.
function _wizardPcStep() {
  const d = I18N[currentUiLang] || I18N.ko;
  _wiz.step = 2;
  const items = _wizardItems();
  const totalGb = items.reduce((sum, item) => sum + item.gb, 0);
  const free = _wiz.hw.freeDiskGB;
  const lowDisk = free != null && totalGb + 1 > free && typeof d.wizLowDisk === 'function';
  _wizardChrome({
    title: d.wizPcTitle,
    sub: d.wizPcSub,
    pose: 'idle',
    back: _wizardLanguageStep,
    next: { label: d.wizStart, run: _wizardDownloadStep },
    later: { label: d.wizLater, run: _wizardLaterStep },
    note: [
      typeof d.frTotal === 'function' ? d.frTotal(_fmtGb(totalGb)) : _fmtGb(totalGb),
      lowDisk ? d.wizLowDisk(_fmtGb(free), _fmtGb(totalGb)) : '',
    ]
      .filter(Boolean)
      .join(' '),
  });
  // This PC against the picks: graphics memory, RAM and the download against the free disk space.
  const hardware = _el('div', 'res-strip');
  hardware.setAttribute('role', 'status');
  hardware.id = 'frHardware';
  const translation = _wiz.picks.translation === WIZ_ONLINE ? null : _wiz.picks.translation;
  renderResourceStrip(hardware, _wiz.hw, resourceNeeds(_wiz.picks.speech, translation, _wiz.hw), {
    need: totalGb,
    free: free,
  });
  const list = _el('div', 'wiz-list');
  list.id = 'wizPicks';
  for (const item of items) {
    if (item.key === 'pack') {
      const row = _el('div', 'wiz-row');
      row.dataset.item = 'pack';
      const text = _el('span', 'wiz-row-text');
      text.append(_el('span', 'wiz-row-name', item.name), _el('span', 'wiz-row-reason', item.reason));
      row.append(text, _el('span', 'wiz-row-size', item.size), _el('span', 'wiz-row-action'));
      list.appendChild(row);
    } else {
      list.appendChild(_wizardPartRow(item.key, item));
    }
  }
  document.getElementById('wizBody').replaceChildren(hardware, list);
}

// Step 2, "Download later": says what that means before the setup ends without the models.
function _wizardLaterStep() {
  const d = I18N[currentUiLang] || I18N.ko;
  _wiz.step = 2;
  _wizardChrome({
    title: d.wizLaterTitle,
    sub: d.wizLaterSub,
    pose: 'idle',
    back: _wizardPcStep,
    next: {
      label: d.wizLaterGo,
      run: () => {
        _wiz.modelsLater = true;
        if (_wizardItems({ forDownload: true }).length) _wizardDownloadStep();
        else _finishWizard();
      },
    },
  });
  const hasPack = _wizardItems().some((item) => item.key === 'pack');
  document.getElementById('wizBody').replaceChildren(...(hasPack ? [_el('p', 'wiz-later-pack', d.wizLaterPack)] : []));
}

// Step 2b: the models of one part as the Models page shows them: dial cards (speech from fastest to most accurate,
// translation per size over its compression levels). Moving a dial or clicking a card or row only selects it; the
// footer button confirms the selection. Speech lists the Sync engine below as rows; translation ends with the
// online-translator row.
async function _wizardChooseStep(part) {
  const d = I18N[currentUiLang] || I18N.ko;
  let pending = _wiz.picks[part];
  const recommendedId = _wiz.recommended[part].id;
  const confirm = () => {
    _wiz.picks[part] = pending;
    _wiz.picks[`${part}Chosen`] = pending !== recommendedId;
    _wizardPcStep();
  };
  _wizardChrome({
    title: part === 'speech' ? d.wizChooseSpeechTitle : d.wizChooseTrTitle,
    sub: '',
    pose: 'idle',
    back: _wizardPcStep,
    next: { label: d.wizPickThis, run: confirm },
  });
  const body = document.getElementById('wizBody');
  const list = _el('div', 'wiz-list wiz-choose');
  list.id = 'wizChoose';
  body.replaceChildren(list);
  const families = modelFamilies(part === 'speech' ? 'asr' : 'translation');
  const hw = await readModelsHardware();
  const fits = new Map();
  await Promise.all(families.flatMap((f) => f.rows).map(async (m) => fits.set(m.id, await modelFit(m, hw))));
  const paint = (focusGroup = null) => {
    let html = '';
    for (const { group, rows } of families) {
      const inFamily = (id) => rows.some((m) => m.id === id);
      html += _modelFamilyHtml(d, group, rows, new Set(), fits, null, {
        picks: _wizFamilyPick,
        startId: inFamily(pending) ? pending : inFamily(recommendedId) ? recommendedId : null,
        pickedId: pending,
        recommendedId,
        selectable: true,
      });
    }
    if (part === 'translation') html += _wizardOnlineCard(d, pending);
    setSafeHtml(list, html);
    list.querySelectorAll('.quant-range').forEach((range) => {
      range.addEventListener('input', () => move(range.dataset.family, range.value));
    });
    list.querySelectorAll('.quant-stop').forEach((stop) => {
      stop.addEventListener('click', (event) => {
        event.stopPropagation();
        move(stop.dataset.family, stop.dataset.index);
      });
    });
    list.querySelectorAll('.model-family').forEach((card) => {
      card.addEventListener('click', (event) => {
        if (event.target.closest('.quant-range')) return;
        select(card.dataset.cardId);
      });
    });
    // The online card has no dial to focus, so the card itself takes the keyboard.
    list.querySelector('.wiz-online')?.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      select(WIZ_ONLINE);
      list.querySelector('.wiz-online')?.focus();
    });
    if (focusGroup) list.querySelector(`.quant-range[data-family="${focusGroup}"]`)?.focus();
  };
  // A dial move selects the level it lands on.
  const move = (group, index) => {
    _wizFamilyPick.set(group, Number(index));
    const family = families.find((f) => f.group === group);
    pending = family.rows[Math.min(Number(index), family.rows.length - 1)].id;
    paint(group);
  };
  const select = (id) => {
    pending = id;
    paint();
  };
  paint();
}

const _wizFamilyPick = new Map(); // dial positions in the first-run chooser

// Cloud-only users: no local translation model at all; they pick DeepL, ChatGPT and so on in Settings later. Built
// like the model cards (title, one line, where it runs) so it reads as an equal choice and selects the same way.
function _wizardOnlineCard(d, pending) {
  return `<div class="model-row model-family is-selectable wiz-online" data-card-id="${WIZ_ONLINE}" role="radio" tabindex="0" aria-checked="${pending === WIZ_ONLINE}">
      <div class="model-row-info">
        <h3 class="model-row-name"><span class="wiz-online-icon">${iconSvg('cloud')}</span>${_esc(d.wizOnlineName)}</h3>
        <p class="model-row-note">${_esc(d.wizOnlineReason)}</p>
      </div>
      <div class="model-row-fit" data-meta="fit"></div>
      <div class="quant-facts">
        <div class="place"><span class="quant-meter-label">${_esc(d.placeLabel)}</span><div class="place-body"><span class="place-bar"><i class="place-net" style="width:100%"></i></span><span class="place-keys"><span class="place-key"><i class="place-net"></i>${_esc(d.placeNet)}</span><span class="place-note">${_esc(d.placeNetNote)}</span></span></div></div>
      </div>
    </div>`;
}

// ---- Step 3: downloads, all at once ----
function _itemFraction(item) {
  if (item.key === 'pack') {
    const st = _cudaPackStatus?.state;
    if (_wiz.packSkipped || st === 'active' || st === 'inactive') return 1;
    if (st === 'downloading') return Math.min(0.95, (_cudaPackStatus.percent || 0) / 100);
    if (['extracting', 'verifying', 'activating'].includes(st)) return 0.97;
    return 0;
  }
  if (item.done) return 1;
  return Math.min(0.99, (_lastModelProgress.get(item.model.id)?.percent || 0) / 100);
}

function _itemState(item) {
  if (item.key === 'pack') {
    const st = _cudaPackStatus?.state;
    if (_wiz.packSkipped) return 'skipped';
    if (st === 'active' || st === 'inactive') return 'done';
    if (PACK_BUSY_STATES.includes(st)) return 'busy';
    if (['failed', 'disk-space'].includes(st)) return 'failed';
    return 'waiting';
  }
  if (item.done) return 'done';
  if (item.failed) return 'failed';
  return item.running ? 'busy' : 'waiting';
}

// The plain reason a part could not be downloaded.
function _itemFailReason(item, d) {
  if (item.key === 'pack') return d.packFailReason(_cudaPackStatus?.reason || _cudaPackStatus?.state || 'failed');
  return item.error ? getLocalizedError(item.error) : '';
}

function _updateWizardProgress() {
  if (!_wiz || _wiz.step !== 3 || !_wiz.items) return;
  const d = I18N[currentUiLang] || I18N.ko;
  let doneGb = 0;
  let totalGb = 0;
  for (const item of _wiz.items) {
    const state = _itemState(item);
    const fraction = _itemFraction(item);
    totalGb += item.gb;
    doneGb += item.gb * fraction;
    const row = document.querySelector(`#wizProgress .wiz-row[data-item="${item.key}"]`);
    if (!row) continue;
    row.dataset.state = state;
    const percent = Math.round(fraction * 100);
    row.querySelector('.wiz-row-fill').style.width = `${percent}%`;
    const status = row.querySelector('.wiz-row-status');
    status.textContent =
      state === 'done'
        ? d.wizInstalled
        : state === 'skipped'
          ? d.wizSkipped
          : state === 'failed'
            ? [d.wizFailed.replace(/[.。]$/, ''), _itemFailReason(item, d)].filter(Boolean).join('. ')
            : state === 'busy'
              ? d.wizItemPct(percent)
              : d.wizWaiting;
    row.querySelector('.wiz-retry').hidden = state !== 'failed';
    const skip = row.querySelector('.wiz-skip');
    if (skip) skip.hidden = state !== 'failed';
  }
  const anyFailed = _wiz.items.some((item) => _itemState(item) === 'failed');
  document.getElementById('wizNote').textContent = anyFailed ? d.wizBlocked : '';
  const fraction = totalGb ? doneGb / totalGb : 1;
  const percent = Math.round(fraction * 100);
  document.getElementById('wizTotalFill').style.width = `${percent}%`;
  const progressed = fraction - _wiz.startFraction;
  const minutes =
    progressed > 0.02 && fraction < 1
      ? Math.ceil((((Date.now() - _wiz.startedAt) / 1000 / progressed) * (1 - fraction)) / 60)
      : null;
  document.getElementById('wizTotalText').textContent = d.wizTotalLeft(percent, minutes);
}

// All parts download at once (the pack by the main process, each model here). A failed part stays on this step with
// its reason and "Try again"; the setup only reaches "ready" when every part is installed (the pack may be skipped).
async function _runWizardDownloads(run) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const alive = () => run === _wiz?.run;
  if (_wiz.items.some((item) => item.key === 'pack')) {
    // Start the pack now instead of after its start-up delay.
    window.electronAPI
      .retryCudaPack?.()
      .then((status) => status && applyCudaPackStatus(status))
      .catch(() => {});
  }
  const runModel = async (item) => {
    for (;;) {
      if (!alive()) return;
      const installed = await _isCatalogInstalled(item.model);
      if (!alive()) return; // Back was pressed while the disk was checked
      if (installed) {
        item.done = true;
        item.running = false;
        return;
      }
      item.failed = false;
      item.error = '';
      item.running = true;
      const result = await downloadCatalogModel(item.model);
      item.running = false;
      if (result.success) {
        item.done = true;
        return;
      }
      item.failed = true;
      item.error = result.error || '';
      await new Promise((resolve) => {
        item.retry = resolve;
      });
    }
  };
  await Promise.all(_wiz.items.filter((item) => item.key !== 'pack').map(runModel));
  while (alive() && !_wiz.items.every((item) => ['done', 'skipped'].includes(_itemState(item)))) await wait(400);
  if (alive()) _wizardReadyStep();
}

async function _wizardDownloadStep() {
  const d = I18N[currentUiLang] || I18N.ko;
  _wiz.step = 3;
  _wiz.items = _wizardItems({ forDownload: true });
  _wiz.run = (_wiz.run || 0) + 1;
  _wiz.startedAt = Date.now();
  _wiz.startFraction = 0;
  try {
    await window.electronAPI.saveApiKeys({
      firstRunWizard: {
        step: 'download',
        speech: _wiz.picks.speech,
        translation: _wiz.picks.translation,
        later: !!_wiz.modelsLater,
      },
    });
  } catch (_e) {
    /* the setup still runs; it just starts over after a restart */
  }
  _wizardChrome({
    title: d.wizDownloadTitle,
    sub: d.wizDownloadSub,
    pose: 'downloading',
  });
  const list = _el('div', 'wiz-list');
  list.id = 'wizProgress';
  for (const item of _wiz.items) {
    const row = _el('div', 'wiz-row is-progress');
    row.dataset.item = item.key;
    const text = _el('span', 'wiz-row-text');
    text.append(_el('span', 'wiz-row-name', item.name), _el('span', 'wiz-row-status'));
    const retry = _el('button', 'link-btn wiz-retry', d.wizRetry);
    retry.type = 'button';
    retry.hidden = true;
    retry.addEventListener('click', async () => {
      if (item.key === 'pack') {
        try {
          applyCudaPackStatus(await window.electronAPI.retryCudaPack());
        } catch (_e) {
          /* the status line shows the failure again */
        }
      } else if (item.retry) {
        item.retry();
        item.retry = null;
      }
    });
    const actions = _el('span', 'wiz-row-actions');
    actions.appendChild(retry);
    const skip = _el('button', 'link-btn wiz-skip', item.key === 'pack' ? d.wizPackSkipBtn : d.wizSkipForNow);
    skip.type = 'button';
    skip.hidden = true;
    skip.addEventListener('click', () => {
      if (item.key === 'pack') _wiz.packSkipped = true;
      // A model that cannot be downloaded now: finish the setup; the app asks for the one-time download when a job
      // first needs it.
      else _finishWizard();
    });
    actions.appendChild(skip);
    const line = _el('span', 'wiz-row-line');
    line.appendChild(_el('i', 'wiz-row-fill'));
    row.append(text, _el('span', 'wiz-row-size', item.size), actions, line);
    list.appendChild(row);
  }
  const total = _el('div', 'wiz-total');
  const bar = _el('span', 'wiz-total-bar');
  bar.appendChild(Object.assign(_el('i', ''), { id: 'wizTotalFill' }));
  total.append(bar, Object.assign(_el('span', 'wiz-total-text'), { id: 'wizTotalText' }));
  // One part (only the NVIDIA pack): its own row already shows the progress, so no overall bar under it.
  total.hidden = _wiz.items.length < 2;
  document.getElementById('wizBody').replaceChildren(list, total);
  _updateWizardProgress();
  clearInterval(_wiz.timer);
  _wiz.timer = setInterval(_updateWizardProgress, 400);
  _runWizardDownloads(_wiz.run);
}

// Step 4: ready. The chosen models become the selection the app uses.
function _wizardReadyStep() {
  const d = I18N[currentUiLang] || I18N.ko;
  clearInterval(_wiz.timer);
  _wiz.step = 4;
  _wizardChrome({
    title: d.wizReadyTitle,
    sub: _wiz.modelsLater ? d.wizReadyLaterSub : d.wizReadySub,
    pose: 'done',
    next: { label: d.wizStartBtn, run: _finishWizard },
  });
  document.getElementById('wizBody').replaceChildren();
  document.getElementById('wizNext').focus();
}

// Also used by "Skip for now" on a failed download: the picks still become the selection, so the first job that
// needs a missing model asks for its one-time download.
async function _finishWizard() {
  if (!_wiz) return;
  const speech = _catalogEntry(_wiz.picks.speech);
  // "Download later": nothing is chosen yet. Speech keeps the recommended model (a job needs one and asks for its
  // download), shown as Recommended; translation stays off until a model or an online engine is picked.
  const later = !!_wiz.modelsLater;
  if (later) {
    localStorage.setItem('speechNotChosen', '1');
    localStorage.setItem('translationNotChosen', '1');
  } else {
    localStorage.removeItem('speechNotChosen');
    localStorage.removeItem('translationNotChosen');
  }
  const translation = later ? null : _catalogEntry(_wiz.picks.translation); // none for the online-translator pick
  const speechKey = speech.whisperKey || speech.id.replace(/^whisper-/, '');
  try {
    availableModels = (await window.electronAPI.checkModelStatus()) || availableModels;
  } catch (_e) {
    /* keep the cached status */
  }
  if (typeof updateModelSelect === 'function') updateModelSelect();
  const modelSelect = document.getElementById('modelSelect');
  if ([...modelSelect.options].some((o) => o.value === speechKey)) {
    modelSelect.value = speechKey;
    modelSelect.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const localSelect = document.getElementById('localModelSelect');
  if (localSelect && translation?.hyId) {
    localSelect.value = translation.hyId;
    localSelect.dispatchEvent(new Event('change', { bubbles: true }));
  }
  // The local model the setup downloaded is what translates from now on.
  const translationSelect = document.getElementById('translationSelect');
  if (translation?.hyId && translationSelect) {
    translationSelect.value = 'local';
    translationSelect.dispatchEvent(new Event('change', { bubbles: true }));
  }
  try {
    await window.electronAPI.saveApiKeys({
      selectedModel: speechKey,
      ...(translation?.hyId && { localModelId: translation.hyId, selectedTranslation: 'local' }),
      firstRunDone: true,
      firstRunWizard: null,
    });
  } catch (_e) {
    /* shown again next start */
  }
  const online = _wiz.picks.translation === WIZ_ONLINE;
  clearInterval(_wiz.timer);
  _wiz.run = -1;
  _closeSheet(true);
  _wiz = null;
  if (typeof renderModels === 'function') renderModels();
  // No translation model was downloaded: the next step is choosing an online engine.
  if (online && typeof showEngineSetupHint === 'function') showEngineSetupHint();
  // The guided tour follows the setup once.
  if (typeof startFirstTour === 'function') startFirstTour();
}

// Closes the setup without answering it (test hook only: users cannot skip it).
async function skipFirstRunForTests() {
  if (!_wiz) return;
  clearInterval(_wiz.timer);
  _wiz.run = -1;
  _wiz = null;
  _closeSheet(true);
  await window.electronAPI.saveApiKeys({ firstRunDone: true, firstRunWizard: null });
}

// The sheet opens at once (before the hardware read, which loads the GPU libraries and takes a few seconds), so no job
// can start under it. Step 1 needs no hardware; the later steps wait for it.
async function showFirstRunWizard(resume = null) {
  const sheet = document.getElementById('firstRunSheet');
  const wiz = { step: 1, hw: null, recommended: null, picks: {}, packSkipped: false, run: 0 };
  _wiz = wiz;
  const opened = new Promise((resolve) => _showSheet(sheet, resolve, { modal: true }));
  if (!resume) _wizardLanguageStep();
  else {
    _wizardChrome({ title: (I18N[currentUiLang] || I18N.ko).wizDownloadTitle, sub: '', pose: 'downloading' });
    document.getElementById('wizBody').replaceChildren();
  }
  const hw = await readHardware();
  if (_wiz !== wiz) return opened;
  const recommended = recommendModels({ vramGB: hw.vramGB, ramGB: hw.ramGB });
  Object.assign(wiz, {
    hw,
    recommended,
    picks: { speech: recommended.speech.id, translation: recommended.translation.id },
  });
  if (resume) {
    if (_catalogEntry(resume.speech)) {
      wiz.picks.speech = resume.speech;
      wiz.picks.speechChosen = resume.speech !== recommended.speech.id;
    }
    if (_catalogEntry(resume.translation) || resume.translation === WIZ_ONLINE) {
      wiz.picks.translation = resume.translation;
      wiz.picks.translationChosen = resume.translation !== recommended.translation.id;
    }
    wiz.modelsLater = !!resume.later;
    _wizardDownloadStep();
  } else if (wiz.step === 1) {
    _wizardLanguageStep(); // the Next button waited for the hardware
  }
  return opened;
}

// A fresh install: nothing saved yet, no history, no model on disk, and the setup was never finished.
async function isFreshInstall(keys) {
  try {
    if (keys.firstRunDone) return false;
    const touched = ['selectedModel', 'selectedLanguage', 'selectedDevice', 'selectedTranslation'];
    if (touched.some((k) => keys[k])) return false;
    const installed = (await window.electronAPI.checkModelStatus()) || {};
    if (Object.values(installed).some(Boolean)) return false;
    return (await ensureHistoryLoaded()).length === 0;
  } catch (_e) {
    return false;
  }
}

// Returns whether this start shows (or skipped for an unreadable config) the first-run setup.
async function maybeShowFirstRun() {
  let keys = {};
  try {
    keys = (await window.electronAPI.loadApiKeys())?.keys || {};
  } catch (_e) {
    return true; // settings unreadable: no setup and no tour offer this start
  }
  if (keys.firstRunDone) return false;
  // A setup that was closed while downloading returns to the downloads, one left at the picks (after Back) starts
  // again; otherwise only a fresh install sees it.
  if (!keys.firstRunWizard && !(await isFreshInstall(keys))) return false;
  await showFirstRunWizard(keys.firstRunWizard?.step === 'download' ? keys.firstRunWizard : null);
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Problem report: shows exactly what would be shared (redacted in the main process), then copy / GitHub / send.
// ---------------------------------------------------------------------------------------------------------------
// One entry per log row. A row's title holds the raw line (no time or icon); a folded row has only its text.
function _logLines(limit = 200) {
  const output = document.getElementById('output');
  return [...(output?.children || [])]
    .map((row) => row.title || row.textContent || '')
    .filter((line) => line.trim())
    .slice(-limit);
}

async function _reportInput(file) {
  const hw = await readHardware();
  const info = file?.runInfo || {};
  const raw = file?.lastError || '';
  return {
    engine: {
      speech: info.speech || document.getElementById('modelSelect')?.value || '',
      translation: info.method || document.getElementById('translationSelect')?.value || '',
      device: info.device || document.getElementById('deviceSelect')?.value || '',
    },
    hardware: { gpuName: hw.gpuName, vramGB: hw.vramGB, ramGB: hw.ramGB },
    error: raw,
    friendly: raw ? describeError(raw).text : '',
    lines: _logLines(),
    fileNames: fileQueue.map((f) => f.path),
  };
}

// One report, one sender: sends only on click, once on success (the button stays off), at most three attempts, a
// cooldown after each failure, clear states in words, and the copy button highlighted when sending is not possible.
// Everything is async, so the sheet stays usable while a request is out.
let _reportCooldownMs = 60000;
const REPORT_MAX_ATTEMPTS = 3;

function createReportSender({ send, copy, status, d }) {
  const state = { attempts: 0, sent: false, busy: false, timer: null };
  const say = (text, tone) => {
    status.textContent = text;
    status.dataset.tone = tone || '';
  };
  const highlightCopy = () => {
    copy.classList.remove('btn-secondary');
    copy.classList.add('btn-primary');
  };
  const stop = () => clearInterval(state.timer);
  send.textContent = d.reportSend;
  send.disabled = false;
  const cooldown = () => {
    let left = Math.ceil(_reportCooldownMs / 1000);
    const tick = () => {
      if (left <= 0) {
        stop();
        send.textContent = d.reportSend;
        send.disabled = false;
        return;
      }
      send.textContent = `${d.reportSend} (${left}s)`;
      left--;
    };
    tick();
    state.timer = setInterval(tick, 1000);
  };
  const click = async () => {
    if (state.sent || state.busy || state.attempts >= REPORT_MAX_ATTEMPTS) return;
    state.busy = true;
    state.attempts++;
    send.disabled = true;
    say(d.reportSending);
    let result;
    try {
      result = await window.electronAPI.sendErrorReport();
    } catch (_error) {
      result = { success: false, error: 'unavailable' };
    }
    state.busy = false;
    if (result?.success) {
      state.sent = true;
      say(d.reportSent, 'ok');
      return;
    }
    highlightCopy();
    if (result?.error === 'rate-limited') {
      state.attempts = REPORT_MAX_ATTEMPTS; // the server said no for today: do not try again
      say(d.reportLimitToday, 'error');
      return;
    }
    say(d.reportUnavailable, 'error');
    if (state.attempts < REPORT_MAX_ATTEMPTS) cooldown();
  };
  return { click, stop, state };
}

async function openReportSheet(file, { diagnosticsOnly = false } = {}) {
  const d = I18N[currentUiLang] || I18N.ko;
  const sheet = document.getElementById('reportSheet');
  const input = await _reportInput(file);
  if (diagnosticsOnly) {
    input.error = '';
    input.friendly = '';
  }
  const report = await window.electronAPI.buildErrorReport(input);
  let sender = null;
  const render = () => {
    document.getElementById('reportTitle').textContent = d.reportTitle;
    document.getElementById('reportSub').textContent = d.reportSub;
    document.getElementById('reportText').textContent = report.text;
    document.getElementById('reportNote').textContent = d.reportSendNote;
    const logs = document.getElementById('reportLogs');
    logs.textContent = d.reportOpenLogs;
    logs.onclick = () => window.electronAPI.openErrorLogLocation();
    const copy = document.getElementById('reportCopy');
    copy.textContent = d.reportCopy;
    copy.onclick = async () => {
      await navigator.clipboard.writeText(report.text);
      showToast(d.reportCopied);
    };
    const issue = document.getElementById('reportIssue');
    issue.textContent = d.reportIssue;
    issue.onclick = () => window.electronAPI.openExternal(report.issueUrl);
    const send = document.getElementById('reportSend');
    const status = document.getElementById('reportStatus');
    status.textContent = '';
    status.dataset.tone = '';
    copy.classList.remove('btn-primary');
    copy.classList.add('btn-secondary');
    sender = createReportSender({ send, copy, status, d });
    send.onclick = sender.click;
    const close = document.getElementById('reportClose');
    close.textContent = d.reportClose;
    close.onclick = () => _closeSheet(false);
    close.focus();
  };
  // The send cooldown timer stops however the sheet closes (button, Esc or backdrop).
  return new Promise((resolve) => _showSheet(sheet, resolve, { render, onClose: () => sender?.stop() }));
}
