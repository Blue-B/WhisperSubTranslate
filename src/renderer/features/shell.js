/* eslint-disable no-unused-vars -- classic renderer globals are shared across feature scripts */
// App shell: theme, navigation, settings page chrome, sidebar lists and status, inspector summaries.

// ---------------------------------------------------------------------------------------------------------------
// Theme: light (default) | dark | system. theme-init.js applied the saved value before the first paint.
// ---------------------------------------------------------------------------------------------------------------
const _darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function getAppearance() {
  const saved = localStorage.getItem('appearance');
  return ['light', 'dark', 'system'].includes(saved) ? saved : 'light';
}

function applyAppearance(mode) {
  const dark = mode === 'dark' || (mode === 'system' && _darkQuery.matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  document.querySelectorAll('#appearanceSegment [data-appearance]').forEach((button) => {
    button.setAttribute('aria-checked', String(button.dataset.appearance === mode));
  });
}

function initAppearance() {
  applyAppearance(getAppearance());
  document.querySelectorAll('#appearanceSegment [data-appearance]').forEach((button) => {
    button.addEventListener('click', () => {
      localStorage.setItem('appearance', button.dataset.appearance);
      applyAppearance(button.dataset.appearance);
    });
  });
  _darkQuery.addEventListener('change', () => {
    if (getAppearance() === 'system') applyAppearance('system');
  });
  initTextSize();
}

// ---------------------------------------------------------------------------------------------------------------
// Text size: small | normal (default) | large | xlarge. theme-init.js applied the saved value before the first paint;
// styles.css turns html[data-text-size] into the --text-scale every font size is multiplied by.
// ---------------------------------------------------------------------------------------------------------------
const TEXT_SIZES = ['small', 'normal', 'large', 'xlarge'];

function getTextSize() {
  const saved = localStorage.getItem('textSize');
  return TEXT_SIZES.includes(saved) ? saved : 'normal';
}

function applyTextSize(size) {
  const root = document.documentElement;
  if (size === 'normal' || !TEXT_SIZES.includes(size)) root.removeAttribute('data-text-size');
  else root.setAttribute('data-text-size', size);
  document.querySelectorAll('#textSizeSegment [data-text-size]').forEach((button) => {
    button.setAttribute('aria-checked', String(button.dataset.textSize === size));
  });
  // Layouts measured in JS follow the new text size.
  window.dispatchEvent(new Event('resize'));
}

function initTextSize() {
  applyTextSize(getTextSize());
  document.querySelectorAll('#textSizeSegment [data-text-size]').forEach((button) => {
    button.addEventListener('click', () => {
      localStorage.setItem('textSize', button.dataset.textSize);
      applyTextSize(button.dataset.textSize);
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------------------------
let _viewBeforeSettings = 'workspace';

function currentView() {
  return document.getElementById('mainContainer')?.getAttribute('data-view') || 'workspace';
}

function setView(view) {
  const container = document.getElementById('mainContainer');
  const shell = document.getElementById('appShell');
  if (!container) return;
  if (currentView() === 'settings' && view !== 'settings' && typeof requestHideSettingsView === 'function') {
    // Leaving Settings for another page (e.g. its Model Manager link) goes there once Settings has closed.
    requestHideSettingsView(() => {
      if (view !== currentView()) setView(view);
    });
    return;
  }
  if (view === 'workspace') {
    container.removeAttribute('data-view');
    shell?.removeAttribute('data-view');
    // The workspace shows the processing view while a run is going on or has results to show.
    if (document.getElementById('viewWorkspace')?.dataset.mode === 'progress' && !isProcessing && !_hasRunResults()) {
      setWorkspaceMode('compose');
    }
  } else {
    container.setAttribute('data-view', view);
    shell?.setAttribute('data-view', view);
    if (view === 'history') renderHistory();
    if (view === 'models') renderModels();
  }
  document.querySelectorAll('.nav-item[data-view]').forEach((button) => {
    const on = button.dataset.view === view;
    button.classList.toggle('active', on);
    if (on) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  document.getElementById('navSettingsBtn')?.classList.toggle('active', view === 'settings');
}
window.setView = setView;

function _hasRunResults() {
  return fileQueue.some((f) => f.live || f.status === 'completed' || f.status === 'error');
}

function initNavigation() {
  document.querySelectorAll('.nav-item[data-view]').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.view === 'workspace' && currentView() === 'workspace' && !isProcessing) {
        setWorkspaceMode('compose');
      }
      setView(button.dataset.view);
    });
  });
  document.querySelectorAll('[data-open-view]').forEach((el) => {
    el.addEventListener('click', () => {
      const go = () => setView(el.dataset.openView);
      if (currentView() === 'settings') {
        requestHideSettingsView(go);
      } else go();
    });
  });
  // One delegated listener opens exactly one folder, however many "open folder" buttons the page has. The Models
  // page opens the folder of the tab it shows; everywhere else the speech models' folder.
  if (window.__openFolderWired) return; // initNavigation runs from two places; one listener only
  window.__openFolderWired = true;
  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-open-models-folder]');
    if (!button) return;
    const kind = currentView() === 'models' && _modelsTab === 'mt' ? 'mt' : undefined;
    try {
      const res = await window.electronAPI.openModelsFolder(kind);
      if (!res?.success && res?.path) showToast(res.path);
    } catch (e) {
      console.log('[Models] Failed to open models folder:', e.message);
    }
  });
  // Inspector rows open the matching settings page.
  document.getElementById('inspector')?.addEventListener('click', (event) => {
    const link = event.target.closest('[data-open-settings]');
    if (link) showSettingsView(link.dataset.openSettings);
    const head = event.target.closest('.insp-head');
    if (head) head.setAttribute('aria-expanded', String(head.getAttribute('aria-expanded') !== 'true'));
  });
  document.getElementById('runBackBtn')?.addEventListener('click', () => {
    setWorkspaceMode('compose');
  });
  document.getElementById('runRetryBtn')?.addEventListener('click', () => {
    if (_batchSummary?.failed) {
      // From the batch summary: every failed file goes back to the queue.
      fileQueue.forEach((item, index) => {
        if (item.status === 'error') retryQueueItem(index);
      });
      _batchSummary = null;
    } else retryQueueItem(selectedRunIndex);
    // Not running: the file is pending again, so go back to the list where Create starts it.
    if (!isProcessing && !translationSessionActive) setWorkspaceMode('compose');
    else renderRunView();
  });
  initRunMoreMenu();
  document.getElementById('runReportBtn')?.addEventListener('click', () => {
    hideReportCoach();
    openReportSheet(fileQueue[selectedRunIndex]);
  });
  document.getElementById('reportCoachClose')?.addEventListener('click', () => hideReportCoach());
  document.getElementById('runRemoveBtn')?.addEventListener('click', () => {
    closeRunMoreMenu();
    removeFromQueue(selectedRunIndex);
    selectedRunIndex = Math.min(selectedRunIndex, fileQueue.length - 1);
    if (!fileQueue.length || (!isProcessing && !translationSessionActive)) setWorkspaceMode('compose');
    else renderRunView();
  });

  // 1 / 2 / 3 switch views and , opens settings while no field has the focus (as before the redesign).
  document.addEventListener('keydown', (event) => {
    const tag = (event.target && event.target.tagName) || '';
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || event.target?.isContentEditable) return;
    if (event.metaKey || event.ctrlKey || event.altKey || _isSheetOpen() || currentView() === 'settings') return;
    if (event.key === '1') setView('workspace');
    else if (event.key === '2') setView('history');
    else if (event.key === '3') setView('models');
    else if (event.key === ',') showSettingsView();
  });

  document.addEventListener('keydown', (event) => {
    const mod = event.ctrlKey || event.metaKey;
    if (!mod || event.altKey || _isSheetOpen()) return;
    if (event.key === ',') {
      event.preventDefault();
      if (currentView() === 'settings') requestHideSettingsView();
      else showSettingsView();
    } else if (event.key.toLowerCase() === 'o' && currentView() === 'workspace') {
      event.preventDefault();
      if (!isProcessing) selectFile();
    } else if (event.key === 'Enter' && currentView() === 'workspace') {
      const run = document.getElementById('runBtn');
      if (run && !run.disabled && !isProcessing) {
        event.preventDefault();
        run.click();
      }
    }
  });
}

function _isSheetOpen() {
  return !document.getElementById('sheetLayer')?.hidden;
}

// ---------------------------------------------------------------------------------------------------------------
// Settings page chrome: categories, search, open / close
// ---------------------------------------------------------------------------------------------------------------
let _settingsCategory = 'general';

function selectSettingsCategory(category) {
  _settingsCategory = category;
  document.querySelectorAll('#settingsCats .set-cat').forEach((button) => {
    const on = button.dataset.cat === category;
    button.classList.toggle('active', on);
    button.setAttribute('aria-selected', String(on));
  });
  document.querySelectorAll('.set-page').forEach((page) => {
    page.hidden = page.dataset.cat !== category;
  });
  const search = document.getElementById('settingsSearch');
  if (search && search.value) {
    search.value = '';
    filterSettings('');
  }
  const scroll = document.getElementById('settingsScroll');
  if (scroll) scroll.scrollTop = 0;
  if (category === 'about' && typeof updateAppDataInfo === 'function') updateAppDataInfo();
}

function openSettingsShell(category) {
  if (currentView() !== 'settings') _viewBeforeSettings = currentView();
  if (category) selectSettingsCategory(category);
  if (typeof refreshSettingsModelRows === 'function') refreshSettingsModelRows();
  if (typeof syncOutputControls === 'function') syncOutputControls();
  const container = document.getElementById('mainContainer');
  container.setAttribute('data-view', 'settings');
  document.getElementById('appShell').setAttribute('data-view', 'settings');
  document.getElementById('navSettingsBtn')?.classList.add('active');
}

function closeSettingsShell() {
  const container = document.getElementById('mainContainer');
  container.removeAttribute('data-view');
  document.getElementById('appShell').removeAttribute('data-view');
  setView(_viewBeforeSettings);
  document.getElementById('navSettingsBtn')?.classList.remove('active');
}

// Search shows every matching row across all pages; headings and pages without a match disappear.
function filterSettings(query) {
  const q = query.trim().toLowerCase();
  const pane = document.getElementById('settingsPane');
  const pages = [...document.querySelectorAll('.set-page')];
  if (!q) {
    pane.removeAttribute('data-searching');
    pages.forEach((page) => {
      page.hidden = page.dataset.cat !== _settingsCategory;
      page.querySelectorAll('.set-section, .row').forEach((el) => (el.hidden = false));
    });
    document.getElementById('settingsEmpty').hidden = true;
    document.querySelectorAll('#settingsCats li').forEach((li) => (li.hidden = false));
    return;
  }
  pane.setAttribute('data-searching', '');
  let any = false;
  pages.forEach((page) => {
    let pageMatches = false;
    page.querySelectorAll('.set-section').forEach((section) => {
      let sectionMatches = false;
      const heading = section.querySelector('.set-heading')?.textContent.toLowerCase() || '';
      section.querySelectorAll('.row').forEach((row) => {
        const hit = heading.includes(q) || row.textContent.toLowerCase().includes(q);
        row.hidden = !hit;
        if (hit) sectionMatches = true;
      });
      section.hidden = !sectionMatches;
      if (sectionMatches) pageMatches = true;
    });
    page.hidden = !pageMatches;
    document.querySelector(`#settingsCats [data-cat="${page.dataset.cat}"]`).closest('li').hidden = !pageMatches;
    if (pageMatches) any = true;
  });
  document.getElementById('settingsEmpty').hidden = any;
}

function initSettingsChrome() {
  document.querySelectorAll('#settingsCats .set-cat').forEach((button) => {
    button.addEventListener('click', () => selectSettingsCategory(button.dataset.cat));
  });
  document.getElementById('settingsSearch')?.addEventListener('input', (event) => filterSettings(event.target.value));
}

// ---------------------------------------------------------------------------------------------------------------
// Inspector summaries (current values of the settings the rows open)
// ---------------------------------------------------------------------------------------------------------------
function _selectedText(id) {
  const select = document.getElementById(id);
  return select?.selectedOptions?.[0]?.textContent?.trim() || '';
}

function _speechSummary() {
  const value = document.getElementById('modelSelect')?.value || '';
  // The friendly catalogue name ("Large v3 Turbo"), not the raw key.
  const names = (I18N[currentUiLang] || I18N.ko).modelNames || {};
  const friendly = names[MODEL_CATALOG.find((m) => m.whisperKey === value)?.id || `whisper-${value}`];
  if (friendly) return friendly.replace(/^Whisper\s*(·\s*)?/, '');
  return value || '-';
}

// The device this PC will really use, resolved once: the inspector row and the stage chip both read it.
// { kind: 'cpu' | 'cuda' | 'vulkan', name } - a GPU name only when that GPU is usable (CUDA pack ready or Vulkan).
function resolveDevice() {
  const value = document.getElementById('deviceSelect')?.value || 'auto';
  const gpu = typeof _gpuStatusData !== 'undefined' ? _gpuStatusData : null;
  const shortName = (name) => String(name || '').replace(/^NVIDIA GeForce /, 'NVIDIA ');
  if (value === 'cpu' || !gpu || gpu.backend === 'cpu') return { kind: 'cpu', name: 'CPU' };
  if (value.startsWith('cuda:')) {
    return { kind: gpu.backend, name: shortName(_selectedText('deviceSelect').replace(/^GPU \d+: /, '')) };
  }
  return { kind: gpu.backend, name: shortName(gpu.name) || 'GPU' };
}

function _deviceSummary() {
  return resolveDevice().name;
}

function _translationSummary() {
  const d = I18N[currentUiLang] || I18N.ko;
  const method = document.getElementById('translationSelect')?.value || 'none';
  if (method === 'none') return d.inspOff || 'Off';
  if (method === 'local') {
    return _selectedText('localModelSelect').replace(/\s*[·,、，(（].*$/, '') || 'Hy-MT3';
  }
  // Short label (the name before the parenthesis); the full text is the tooltip.
  return _selectedText('translationSelect').replace(/\s*[(（].*$/, '');
}

function updateInspectorSummary() {
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set('engineValueSpeech', _speechSummary());
  // After "download later" the model shown is this PC's recommendation, not the user's choice: say so.
  const speechKey = document.getElementById('modelSelect')?.value || '';
  if (localStorage.getItem('speechNotChosen') === '1' && !availableModels?.[speechKey]) {
    const badge = document.createElement('span');
    badge.className = 'pick-badge';
    badge.textContent = (I18N[currentUiLang] || I18N.ko).modelRecommendedMark;
    document.getElementById('engineValueSpeech')?.prepend(badge);
  }
  set('engineValueTranslation', _translationSummary());
  const trValue = document.getElementById('engineValueTranslation');
  if (trValue) trValue.title = _selectedText('translationSelect');
  // The same icon as the sidebar row: bolt when the graphics card accelerates, chip for Vulkan or CPU.
  const deviceValue = document.getElementById('engineValueDevice');
  if (deviceValue) {
    const device = resolveDevice();
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('class', 'icon insp-device-icon');
    icon.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', device.kind === 'cuda' ? '#i-zap' : '#i-cpu');
    icon.appendChild(use);
    deviceValue.replaceChildren(icon, document.createTextNode(device.name));
  }
  renderStageChips();
  if (typeof updateRunKv === 'function') updateRunKv();
}

function initInspectorSummary() {
  ['modelSelect', 'deviceSelect', 'translationSelect', 'localModelSelect', 'languageSelect'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', updateInspectorSummary);
  });
  const observer = new MutationObserver(() => updateInspectorSummary());
  ['modelSelect', 'deviceSelect', 'translationSelect', 'localModelSelect'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) observer.observe(el, { childList: true, subtree: true, characterData: true });
  });
  document.getElementById('targetLanguageList')?.addEventListener('change', () => updateRunKv());
  updateInspectorSummary();
}

// ---------------------------------------------------------------------------------------------------------------
// Workspace modes: compose (file list) and progress (live subtitle document)
// ---------------------------------------------------------------------------------------------------------------
function setWorkspaceMode(mode) {
  const view = document.getElementById('viewWorkspace');
  if (!view) return;
  view.dataset.mode = mode;
  const progress = mode === 'progress';
  document.getElementById('composeView').hidden = progress;
  document.getElementById('progressView').hidden = !progress;
  document.getElementById('inspectorCompose').hidden = progress;
  document.getElementById('inspectorRun').hidden = !progress;
  if (progress) {
    if (!fileQueue[selectedRunIndex]) selectedRunIndex = _defaultRunIndex();
    renderRunView();
  }
  renderSidebarLists();
}

function _defaultRunIndex() {
  const active = fileQueue.findIndex((f) => f.status === 'processing' || f.status === 'translating');
  if (active >= 0) return active;
  const last = fileQueue
    .map((f, i) => (f.live || f.status === 'completed' || f.status === 'error' ? i : -1))
    .filter((i) => i >= 0);
  return last.length ? last[last.length - 1] : 0;
}

// The processing view follows the file being worked on until the user picks another one; picking the active file
// again resumes following.
let _runFollow = true;

function _activeFileIndex() {
  return fileQueue.findIndex((f) => f.status === 'processing' || f.status === 'translating');
}

function followActiveFile() {
  if (!_runFollow || document.getElementById('viewWorkspace')?.dataset.mode !== 'progress') return false;
  const active = _activeFileIndex();
  if (active < 0 || active === selectedRunIndex) return false;
  selectedRunIndex = active;
  renderRunView();
  return true;
}

function selectRunFile(index) {
  _batchSummary = null; // a picked file shows its own view
  _runFollow = index === _activeFileIndex();
  selectedRunIndex = index;
  if (document.getElementById('viewWorkspace').dataset.mode !== 'progress') setWorkspaceMode('progress');
  else renderRunView();
  setView('workspace');
  renderSidebarLists();
}

// Called when processing starts: show the file that is being worked on.
function showRunView() {
  _batchSummary = null;
  _runFollow = true;
  selectedRunIndex = _defaultRunIndex();
  setWorkspaceMode('progress');
  setView('workspace');
}

function _runFileSteps(file) {
  const d = I18N[currentUiLang] || I18N.ko;
  if ((file.status === 'translating' || file.status === 'processing') && file.dlText) return file.dlText;
  if (file.status === 'translating') return d.progressTranslating;
  if (file.status === 'processing') return d.progressExtracting;
  if (file.status === 'completed') return d.qCompleted;
  if (file.status === 'error') return d.qError;
  if (file.status === 'stopped') return d.qStopped;
  if (file.status === 'skipped') return d.qSkipped;
  return d.qWaiting;
}

function _fileLabel(file) {
  return file.path.split(/[\\/]/).pop();
}

function updateRunKv() {
  const kv = document.getElementById('runKv');
  if (!kv || document.getElementById('inspectorRun').hidden) return;
  const d = I18N[currentUiLang] || I18N.ko;
  const names = d.langNames || {};
  const file = fileQueue[selectedRunIndex];
  const targets =
    file?.runInfo?.targets || (typeof getSelectedTargetLangs === 'function' ? getSelectedTargetLangs() : []);
  const method = file?.runInfo?.method ?? document.getElementById('translationSelect')?.value;
  const subtitles = [d.inspOriginal, ...(method && method !== 'none' ? targets.map((c) => names[c] || c) : [])].join(
    ', '
  );
  const info = file?.runInfo || {};
  const rows = [
    [d.runSpoken, info.spoken || _selectedText('languageSelect')],
    [d.inspSubtitles, subtitles],
    [d.inspSpeech, info.speech || _speechSummary()],
    [d.inspDevice, info.device || _deviceSummary()],
  ];
  if (isSrtFile(file?.path || '')) rows.splice(0, 1);
  kv.replaceChildren(
    ...rows.map(([label, value]) => {
      const row = document.createElement('div');
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value || '-';
      dd.title = value || '';
      row.append(dt, dd);
      return row;
    })
  );
}

// Every file the job wrote: the translations first, then the transcript (which keeps or gets a .<lang> name).
function _outputEntries(file) {
  if (!file) return [];
  const seen = new Set();
  const out = [];
  const add = (p) => {
    if (p && !seen.has(p)) {
      seen.add(p);
      out.push(p);
    }
  };
  Object.values(file.outputs || {}).forEach(add);
  (file.outputPaths || []).forEach(add);
  if (
    !file.originalRemoved &&
    file.translationInput &&
    file.translationInput !== file.path &&
    /\.srt$/i.test(file.translationInput)
  )
    add(file.translationInput);
  if (!out.length && file.outputPath) add(file.outputPath);
  return out;
}

function _outputLabel(file, filePath) {
  const d = I18N[currentUiLang] || I18N.ko;
  const names = d.langNames || {};
  const hit = Object.entries(file.outputs || {}).find(([, p]) => p === filePath);
  if (hit) return `${names[hit[0]] || hit[0]} ${d.outLabelSubtitles || ''}`.trim();
  const suffix = /\.([a-z]{2})\.srt$/i.exec(filePath);
  const lang = suffix && names[suffix[1].toLowerCase()];
  return lang ? `${d.outLabelOriginal} (${lang})` : d.outLabelOriginal || '';
}

function renderRunOutputs(file) {
  const list = document.getElementById('runOutputList');
  const empty = document.getElementById('runOutputEmpty');
  const folderBtn = document.getElementById('openFolderBtn');
  const entries = _outputEntries(file);
  list.replaceChildren(
    ...entries.map((p) => {
      const li = document.createElement('li');
      li.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-file-text"/></svg>';
      const text = document.createElement('span');
      text.className = 'out-text';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = p.split(/[\\/]/).pop();
      name.title = p;
      const sub = document.createElement('span');
      sub.className = 'sub';
      sub.textContent = _outputLabel(file, p);
      text.append(name, sub);
      li.appendChild(text);
      return li;
    })
  );
  // A failed or stopped file made nothing: say so instead of "they appear here when processing is done".
  const d = I18N[currentUiLang] || I18N.ko;
  const ended = file && ['error', 'stopped'].includes(file.status);
  empty.textContent = ended ? d.runOutputNone || d.runOutputEmpty : d.runOutputEmpty;
  empty.hidden = entries.length > 0;
  folderBtn.disabled = entries.length === 0;
}

// "0:11 · English → Korean": the length is the end of the last subtitle line (the app has no media probe in the UI).
function updateRunMeta(file) {
  const d = I18N[currentUiLang] || I18N.ko;
  const names = d.langNames || {};
  const duration = document.getElementById('runDuration');
  const pair = document.getElementById('runPair');
  if (!duration || !pair) return;
  const cues = file?.live?.final ? file.live.cues : [];
  const end = cues.length ? cues[cues.length - 1].end : 0;
  duration.textContent = end ? `${Math.floor(end / 60)}:${String(Math.ceil(end) % 60).padStart(2, '0')}` : '';
  const info = file?.runInfo || {};
  let from = info.spoken || '';
  const detected = /\.([a-z]{2})\.srt$/i.exec(file?.translationInput || '');
  if (detected && names[detected[1].toLowerCase()] && (!from || from === d.langAutoShort))
    from = names[detected[1].toLowerCase()];
  if (isSrtFile(file?.path || '')) from = '';
  const targets =
    info.method && info.method !== 'none' ? (info.targets || []).map((c) => names[c] || c).join(', ') : '';
  pair.textContent = from && targets ? `${from} → ${targets}` : from || targets;
}

function renderRunView() {
  const file = fileQueue[selectedRunIndex];
  const d = I18N[currentUiLang] || I18N.ko;
  const name = document.getElementById('runFileName');
  if (!file) {
    name.textContent = '';
    renderLiveDoc();
    return;
  }
  const active = file.status === 'processing' || file.status === 'translating';
  const running = isProcessing || translationSessionActive;
  // A finished batch: the header shows what the whole batch made until a file is selected.
  const summary = !active && !running ? _batchSummary : null;
  name.textContent = summary ? summary.title : _fileLabel(file);
  name.title = summary ? '' : file.path;
  const title = document.getElementById('progressTitle');
  // A file the user stopped is not a failure: plain text, no alert glyph.
  const chip =
    file.status === 'completed'
      ? 'chip-success'
      : file.status === 'error'
        ? 'chip-error'
        : file.status === 'stopped'
          ? ''
          : 'chip-accent';
  // A batch with a failed file says so in the chip too, never a plain "Complete!".
  title.className = `chip ${summary ? (summary.failed ? 'chip-error' : 'chip-success') : chip}`;
  if (!active)
    title.textContent = summary ? (summary.failed ? d.batchPartialChip : d.progressComplete) : _runFileSteps(file);
  document.getElementById('progressContainer').style.display = active || isProcessing ? '' : 'none';
  // Stop belongs to the file that is being worked on; a finished or failed file offers Retry / Remove instead.
  // The batch summary offers Retry for its failed files right away; a single file offers it for itself.
  const failed = summary ? !!summary.failed : file.status === 'error' || file.status === 'stopped';
  // Stop stays reachable while a job runs, also when a finished file is on screen.
  document.getElementById('stopBtn').style.display = active || running ? 'inline-flex' : 'none';
  document.getElementById('runRetryBtn').hidden = !failed;
  const report = document.getElementById('runReportBtn');
  const remove = document.getElementById('runRemoveBtn');
  report.hidden = file.status !== 'error' || summary || !file.lastError;
  document.getElementById('runReportWrap').hidden = report.hidden;
  remove.hidden = !failed || active || !!summary;
  document.getElementById('runMore').hidden = remove.hidden;
  if (remove.hidden) closeRunMoreMenu();
  updateReportCoach(!report.hidden && !running);
  document.getElementById('runBackBtn').hidden = running;
  if (!active) {
    // A file that is not being worked on shows its own result, not the running job's progress.
    // A failed or stopped file made nothing: its bar is empty, not frozen where a later file's progress left it.
    const value =
      summary || file.status === 'completed'
        ? 100
        : ['error', 'stopped'].includes(file.status)
          ? 0
          : Math.round(file.progress || 0);
    document.getElementById('progressText').textContent = summary ? summary.counts : _runFileSteps(file);
    document.getElementById('progressFill').style.width = `${value}%`;
    document.getElementById('progressPercent').textContent = `${value}%`;
    document.getElementById('progressContainer').style.display = '';
  }
  updateRunKv();
  if (summary) {
    // The line under the title holds the batch's counts instead of one file's length and languages.
    document.getElementById('runDuration').textContent = '';
    document.getElementById('runPair').textContent = summary.counts;
  } else {
    updateRunMeta(file);
  }
  renderRunOutputs(file);
  updatePipeline();
  scheduleLiveDocRender(true);
  void d;
}

// Called by the queue renderer after every change.
function onQueueChanged() {
  renderSidebarLists();
  updateInspectorSummary();
  if (followActiveFile()) return;
  if (document.getElementById('viewWorkspace')?.dataset.mode === 'progress') {
    // Keep the header chip and outputs in step with the file shown.
    const file = fileQueue[selectedRunIndex];
    if (file && !(file.status === 'processing' || file.status === 'translating')) renderRunView();
    else if (file) {
      renderRunOutputs(file);
      updateRunMeta(file);
      updatePipeline();
    }
  }
  renderStageChips();
  setWispyPose(document.getElementById('composeWispy'), 'idle');
  if (document.getElementById('viewWorkspace')?.dataset.mode === 'progress') scheduleLiveDocRender();
}

// Language switch next to Settings: a globe button with the five languages in their own names.
function renderLanguageMenu() {
  const button = document.getElementById('sbLangBtn');
  const menu = document.getElementById('sbLangMenu');
  if (!button || !menu) return;
  const d = I18N[currentUiLang] || I18N.ko;
  button.title = d.sbLangTitle;
  button.setAttribute('aria-label', d.sbLangTitle);
  menu.setAttribute('aria-label', d.sbLangTitle);
  menu.replaceChildren(
    ...WIZARD_LANGUAGES.map(([code, label]) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.setAttribute('role', 'menuitemradio');
      item.setAttribute('aria-checked', String(code === currentUiLang));
      item.dataset.lang = code;
      item.textContent = label;
      item.addEventListener('click', () => {
        closeLanguageMenu();
        const select = document.getElementById('uiLanguageSelect');
        select.value = code;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      return item;
    })
  );
}

// A failed file's one-time hint at Report a problem: once per app session, never while a job runs or the tour shows.
let _reportCoachShown = false;

function hideReportCoach() {
  const hint = document.getElementById('reportCoach');
  if (hint) hint.hidden = true;
  document.getElementById('runReportBtn')?.classList.remove('is-coached');
}

function updateReportCoach(canShow) {
  const hint = document.getElementById('reportCoach');
  if (!hint) return;
  if (!canShow) return hideReportCoach();
  if (_reportCoachShown || !hint.hidden || (typeof isTourOpen === 'function' && isTourOpen())) return;
  _reportCoachShown = true;
  hint.hidden = false;
  document.getElementById('runReportBtn')?.classList.add('is-coached');
}

// The "more" menu of a failed file in the processing header (Report a problem, Remove from the list).
function closeRunMoreMenu() {
  document.getElementById('runMoreMenu')?.setAttribute('hidden', '');
  document.getElementById('runMoreBtn')?.setAttribute('aria-expanded', 'false');
}

function initRunMoreMenu() {
  const button = document.getElementById('runMoreBtn');
  const menu = document.getElementById('runMoreMenu');
  if (!button || !menu) return;
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!menu.hidden) return closeRunMoreMenu();
    hideReportCoach(); // the open menu would cover the hint
    menu.hidden = false;
    // Under the ⋯ button, right edges lined up, kept inside the window (fixed, so no panel edge cuts it off).
    const rect = button.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${rect.bottom + 6}px`;
    button.setAttribute('aria-expanded', 'true');
    menu.querySelector('button:not([hidden])')?.focus();
  });
  document.addEventListener('click', (event) => {
    if (!menu.hidden && !menu.contains(event.target)) closeRunMoreMenu();
  });
  document.addEventListener('keydown', (event) => {
    // Tab closes the menu too, so it is not left open behind the focus.
    if ((event.key === 'Escape' || event.key === 'Tab') && !menu.hidden) {
      closeRunMoreMenu();
      button.focus();
    }
  });
  window.addEventListener('resize', () => closeRunMoreMenu());
}

function closeLanguageMenu() {
  document.getElementById('sbLangMenu')?.setAttribute('hidden', '');
  document.getElementById('sbLangBtn')?.setAttribute('aria-expanded', 'false');
}

function initLanguageMenu() {
  const button = document.getElementById('sbLangBtn');
  const menu = document.getElementById('sbLangMenu');
  if (!button || !menu) return;
  renderLanguageMenu();
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = menu.hidden;
    if (!open) return closeLanguageMenu();
    renderLanguageMenu();
    menu.hidden = false;
    // Above the globe button, right edges lined up, kept inside the window.
    const rect = button.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 8)}px`;
    button.setAttribute('aria-expanded', 'true');
    menu.querySelector('[aria-checked="true"]')?.focus();
  });
  document.addEventListener('click', (event) => {
    if (!menu.hidden && !menu.contains(event.target)) closeLanguageMenu();
  });
  document.addEventListener('keydown', (event) => {
    // Tab closes the menu too, so it is not left open behind the focus.
    if ((event.key === 'Escape' || event.key === 'Tab') && !menu.hidden) {
      closeLanguageMenu();
      button.focus();
    }
  });
  window.addEventListener('resize', () => closeLanguageMenu());
}

// The sample subtitle cards on the empty stage: one line in the interface language and two in other languages.
const STAGE_SAMPLES = {
  ko: ['안녕하세요, 반가워요', 'Nice to meet you', 'はじめまして'],
  en: ['Nice to meet you', '안녕하세요, 반가워요', 'はじめまして'],
  ja: ['はじめまして', 'Nice to meet you', '안녕하세요, 반가워요'],
  zh: ['很高兴认识你', 'Nice to meet you', 'はじめまして'],
  pl: ['Miło cię poznać', 'Nice to meet you', 'はじめまして'],
};

function renderStageCards() {
  const lines = STAGE_SAMPLES[currentUiLang] || STAGE_SAMPLES.en;
  ['sub-1', 'sub-2', 'sub-3'].forEach((cls, i) => {
    const text = document.querySelector(`#subStack .${cls} .sub-tx`);
    if (text) text.textContent = lines[i];
  });
}

function onLanguageApplied() {
  renderStageCards();
  renderLanguageMenu();
  renderStageChips();
  renderSidebarLists();
  renderGpuStatus();
  updateInspectorSummary();
  if (document.getElementById('viewWorkspace')?.dataset.mode === 'progress') renderRunView();
}

// ---------------------------------------------------------------------------------------------------------------
// Sidebar: recent outputs (from history) and in-progress files
// ---------------------------------------------------------------------------------------------------------------
function _openRecent(entry) {
  const target = entry.outputPaths?.[0] || entry.path;
  if (target) window.electronAPI.openFileLocation(target);
}

function renderRecent() {
  const section = document.getElementById('sbRecent');
  const list = document.getElementById('recentList');
  if (!section || !list) return;
  // A file made again shows once (the newest entry comes first in the history).
  const seen = new Set();
  const items = (typeof loadHistory === 'function' ? loadHistory() : [])
    .filter((x) => x.status !== 'failed')
    .filter((x) => {
      const key = String(x.path || x.name || '').toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 4);
  section.hidden = items.length === 0 || document.getElementById('viewWorkspace')?.dataset.mode === 'progress';
  list.replaceChildren(
    ...items.map((entry) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.title = entry.name;
      button.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-file"/></svg>';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = entry.name;
      button.appendChild(name);
      button.addEventListener('click', () => _openRecent(entry));
      li.appendChild(button);
      return li;
    })
  );
}

// Typographic state for a sidebar file: an ink check when done, a coral alert when failed, the percentage while it
// runs (with a thin coral line under the row), nothing while it waits.
function _fileState(file) {
  const state = document.createElement('span');
  state.className = 'sb-state';
  const pct = Math.max(0, Math.min(100, Math.round(file.dlText ? file.dlPercent || 0 : file.progress || 0)));
  if (file.status === 'completed') {
    state.classList.add('done');
  } else if (file.status === 'error') {
    state.classList.add('fail');
  } else if (file.status === 'processing' || file.status === 'translating') {
    state.classList.add('busy');
    state.textContent = `${pct}%`;
  }
  return state;
}

function _fileLine(file) {
  if (file.status !== 'processing' && file.status !== 'translating') return null;
  const pct = Math.max(0, Math.min(100, Math.round(file.dlText ? file.dlPercent || 0 : file.progress || 0)));
  const line = document.createElement('i');
  line.className = 'sb-line';
  line.style.width = `${pct}%`;
  return line;
}

function renderSidebarLists() {
  renderRecent();
  const section = document.getElementById('sbProgress');
  const list = document.getElementById('progressFileList');
  if (!section || !list) return;
  const progress = document.getElementById('viewWorkspace')?.dataset.mode === 'progress';
  section.hidden = !progress || fileQueue.length === 0;
  if (section.hidden) return;
  const busy = fileQueue.some((f) => f.status === 'processing' || f.status === 'translating');
  const heading = document.getElementById('sbProgressTitle');
  const dd = I18N[currentUiLang] || I18N.ko;
  if (heading) heading.textContent = busy || !dd.sbFiles ? dd.sbInProgress : dd.sbFiles;
  list.replaceChildren(
    ...fileQueue.map((file, index) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `sb-file${index === selectedRunIndex ? ' active' : ''}`;
      const text = document.createElement('span');
      text.className = 'sb-file-text';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = _fileLabel(file);
      const sub = document.createElement('span');
      sub.className = 'sub';
      sub.textContent = _runFileSteps(file);
      text.append(name, sub);
      button.append(text, _fileState(file));
      const line = _fileLine(file);
      if (line) button.appendChild(line);
      button.addEventListener('click', () => selectRunFile(index));
      li.appendChild(button);
      return li;
    })
  );
  // The file being worked on stays in view as the run moves down a long list.
  list.querySelector('.sb-file.active')?.scrollIntoView({ block: 'nearest' });
}

// ---------------------------------------------------------------------------------------------------------------
// Sidebar status: NVIDIA GPU acceleration pack (hidden without NVIDIA) and running model downloads
// ---------------------------------------------------------------------------------------------------------------
// What the row says, from the pack state and the engine the app really uses. icon: a symbol id; tone: 'ink' (works),
// 'muted' (quiet fact or waiting), 'coral' (needs attention). Never a coloured dot.
function _gpuSidebarState(status) {
  const d = I18N[currentUiLang] || I18N.ko;
  const gpu = typeof _gpuStatusData !== 'undefined' ? _gpuStatusData : null;
  const device = document.getElementById('deviceSelect')?.value || 'auto';
  const quiet = (kind) => ({
    label: kind === 'vulkan' ? d.sbEngineVulkan : d.sbEngineCpu,
    sub: '',
    icon: 'i-cpu',
    tone: 'muted',
    progress: null,
    note: '',
    retry: false,
  });
  const fallback = gpu?.backend === 'vulkan' ? 'vulkan' : 'cpu';
  // The user picked a device that does not use the pack: say what runs, nothing about the pack.
  if (device === 'cpu') return quiet('cpu');
  if (device === 'vulkan') return quiet(gpu?.vulkanAvailable ? 'vulkan' : 'cpu');
  const pack = status?.enabled && status.state !== 'inactive' ? status : null;
  const base = { sub: '', icon: 'i-download', tone: 'muted', progress: null, note: '', retry: false };
  if (pack) {
    switch (pack.state) {
      case 'missing':
        // Not started yet: only worth showing on a PC that has an NVIDIA card to accelerate.
        if (gpu?.nvidia)
          return { ...base, label: d.chipAccelPreparing(fallback), progress: 'indeterminate', note: d.gpuSbUntilReady };
        break;
      case 'active':
        return { ...base, label: d.sbGpuOn, sub: resolveDevice().name, icon: 'i-zap', tone: 'ink' };
      case 'downloading':
        return {
          ...base,
          label: d.chipGpuDownloading(Math.round(pack.percent || 0)),
          progress: pack.percent || 0,
          note: d.gpuSbUntilReady,
        };
      case 'extracting':
      case 'activating':
        return {
          ...base,
          label: `${d.gpuSbLabel}, ${d.gpuSbPreparing}`,
          progress: 'indeterminate',
          note: d.gpuSbUntilReady,
        };
      case 'verifying':
        return {
          ...base,
          label: `${d.gpuSbLabel}, ${d.gpuSbVerifying}`,
          progress: 'indeterminate',
          note: d.gpuSbUntilReady,
        };
      case 'waiting':
        return { ...base, icon: 'i-clock', label: `${d.gpuSbLabel}, ${d.gpuSbWaiting}`, note: d.gpuSbWaitingNote };
      case 'paused':
        return { ...base, icon: 'i-clock', label: `${d.gpuSbLabel}, ${d.gpuSbPaused}`, note: d.gpuSbPausedNote };
      case 'disk-space':
        return {
          ...base,
          icon: 'i-circle-alert',
          tone: 'coral',
          label: d.chipNoAccel(fallback),
          note: `${d.gpuSbNoSpace(pack.needGB)}. ${pack.reason === 'app-drive' ? d.gpuSbNoSpaceAppDrive : d.packFailReason('disk')}`,
          retry: pack.reason !== 'readonly',
        };
      case 'failed':
        return {
          ...base,
          icon: 'i-circle-alert',
          tone: 'coral',
          label: d.chipNoAccel(fallback),
          note: pack.reason === 'readonly' ? d.gpuSbReadonlyNote : d.packFailReason(pack.reason),
          retry: pack.reason !== 'readonly',
        };
      default:
        break;
    }
  }
  if (!gpu) return null;
  if (gpu.backend === 'cuda')
    return { ...base, label: d.sbGpuOn, sub: resolveDevice().name, icon: 'i-zap', tone: 'ink' };
  return quiet(fallback);
}

function renderGpuStatus() {
  const row = document.getElementById('gpuStatusRow');
  if (!row) return;
  renderStageChips();
  const state = _gpuSidebarState(typeof _cudaPackStatus !== 'undefined' ? _cudaPackStatus : null);
  row.hidden = !state;
  if (state) {
    row.dataset.tone = state.tone;
    document.getElementById('gpuIconUse').setAttribute('href', `#${state.icon}`);
    document.getElementById('gpuStatusLabel').textContent = state.label;
    const sub = document.getElementById('gpuStatusSub');
    // Working normally: one quiet line ("GPU acceleration: NVIDIA RTX 2060"); the two-line card is for news.
    const plain = state.tone === 'ink' && state.progress === null && !state.retry && !state.note;
    if (plain && state.sub)
      document.getElementById('gpuStatusLabel').textContent = (I18N[currentUiLang] || I18N.ko).sbGpuLine(state.sub);
    sub.textContent = plain ? '' : state.sub;
    sub.hidden = plain || !state.sub;
    const note = document.getElementById('gpuStatusNote');
    note.textContent = state.note;
    note.hidden = !state.note;
    const bar = document.getElementById('gpuProgress');
    bar.hidden = state.progress === null;
    bar.classList.toggle('indeterminate', state.progress === 'indeterminate');
    document.getElementById('gpuProgressFill').style.width =
      typeof state.progress === 'number' ? `${state.progress}%` : '';
    const retry = document.getElementById('gpuRetryBtn');
    retry.hidden = !state.retry;
    retry.textContent = (I18N[currentUiLang] || I18N.ko).cudaPackRetry;
  }
  refreshStatusVisibility();
}

function refreshStatusVisibility() {
  const row = document.getElementById('gpuStatusRow');
  const gpu = !row.hidden;
  const downloads = document.getElementById('downloadStatusList').children.length > 0;
  const box = document.getElementById('sbStatus');
  box.hidden = !(gpu || downloads);
  // Just the engine line (no download, nothing to fix): a plain note, not a card.
  const busy = !document.getElementById('gpuProgress').hidden || !document.getElementById('gpuRetryBtn').hidden;
  box.classList.toggle('is-plain', gpu && !downloads && !busy && row.dataset.tone !== 'coral');
}

// One row per running model download, fed by the same progress events the Models page uses.
function renderDownloadStatus() {
  const box = document.getElementById('downloadStatusList');
  if (!box) return;
  const d = I18N[currentUiLang] || I18N.ko;
  const seen = new Set();
  const rows = [];
  _downloadingModels.forEach((cardId) => {
    const entry = MODEL_CATALOG.find((m) => m.id === cardId);
    if (!entry || (entry.syncEngine && seen.has('sync'))) return;
    if (entry.syncEngine) seen.add('sync');
    const progress = _lastModelProgress.get(cardId) || { percent: 0 };
    const row = document.createElement('div');
    row.className = 'sb-status-row';
    const head = document.createElement('div');
    head.className = 'sb-status-head';
    const label = document.createElement('span');
    label.className = 'sb-status-label';
    const name = (d.modelNames && d.modelNames[entry.id]) || entry.name;
    const stage = progress.stage && d.downloadStage?.[progress.stage];
    label.textContent = `${name} ${stage || `${Math.round(progress.percent)}%`}`;
    head.append(label);
    const bar = document.createElement('div');
    bar.className = 'thin-progress';
    const fill = document.createElement('div');
    fill.style.width = `${progress.percent}%`;
    bar.appendChild(fill);
    row.append(head, bar);
    rows.push(row);
  });
  box.replaceChildren(...rows);
  refreshStatusVisibility();
}

function initSidebarStatus() {
  document.getElementById('deviceSelect')?.addEventListener('change', () => renderGpuStatus());
  document.getElementById('gpuRetryBtn')?.addEventListener('click', async () => {
    applyCudaPackStatus(await window.electronAPI.retryCudaPack());
  });
  renderGpuStatus();
  renderDownloadStatus();
}

// ---------------------------------------------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------------------------------------------
function initShell() {
  initWispy();
  renderStageChips();
  initAppearance();
  initNavigation();
  initSettingsChrome();
  initSheets();
  renderStageCards();
  initLanguageMenu();
  setTimeout(() => window.prefetchModelsData?.(), 1500);
  initInspectorSummary();
  initSidebarStatus();
  renderRecent();
  initActivityLogFit();
  initActivityLogCopy();
  initTour();
  document.getElementById('viewWorkspace').dataset.mode = 'compose';
  // Shortcut hints follow the platform: Ctrl on Windows and Linux, ⌘ on macOS.
  if (/Mac/i.test(navigator.platform)) {
    document.querySelectorAll('.kbd').forEach((kbd) => {
      kbd.textContent = kbd.textContent.replace('Ctrl', '⌘');
    });
  }
}

// The open Activity log takes 200 px when there is room and shrinks (down to 64 px) before the subtitle list gets
// shorter than 160 px, so a short or narrow window still shows several subtitle lines.
const LOG_FIT = { min: 64, max: 200, docMin: 160 };

function fitActivityLog() {
  const pane = document.getElementById('progressView');
  const panel = document.getElementById('activityPanel');
  const doc = document.getElementById('docScroll');
  const log = document.getElementById('output');
  if (!pane || pane.hidden || !panel?.open || !doc || !log) return;
  const current = log.getBoundingClientRect().height;
  const room = doc.getBoundingClientRect().height - LOG_FIT.docMin;
  const next = Math.round(Math.max(LOG_FIT.min, Math.min(LOG_FIT.max, current + room)));
  if (Math.abs(next - current) >= 1) pane.style.setProperty('--log-h', `${next}px`);
}

function initActivityLogFit() {
  const pane = document.getElementById('progressView');
  const panel = document.getElementById('activityPanel');
  if (!pane || !panel || typeof ResizeObserver !== 'function') return;
  let frame = 0;
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      fitActivityLog();
    });
  };
  const observer = new ResizeObserver(schedule);
  observer.observe(pane);
  const head = pane.querySelector('.run-head');
  if (head) observer.observe(head);
  panel.addEventListener('toggle', schedule);
}

// ---------------------------------------------------------------------------------------------------------------
// Wispy, the mascot: seven transparent poses stacked in one box and cross-faded by [data-pose]
// ---------------------------------------------------------------------------------------------------------------
const WISPY_POSES = ['idle', 'listening', 'writing', 'translating', 'done', 'error', 'downloading', 'waving'];

function fillWispy(el) {
  if (!el || el.dataset.filled) return;
  el.dataset.filled = '1';
  el.replaceChildren(
    ...WISPY_POSES.map((pose) => {
      const img = document.createElement('img');
      img.src = `assets/wispy/${pose}.webp`;
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      img.dataset.pose = pose;
      return img;
    })
  );
}

function setWispyPose(el, pose) {
  if (el && el.dataset.pose !== pose) el.dataset.pose = pose;
}

// A small standalone Wispy (toasts, empty states): only the pose that is shown is loaded.
function wispyMarkup(pose, sizeClass = 'wispy-sm') {
  return `<div class="wispy ${sizeClass}" data-pose="${pose}" aria-hidden="true"><img src="assets/wispy/${pose}.webp" alt="" draggable="false" data-pose="${pose}" /></div>`;
}

// DOM version of wispyMarkup, for code that builds elements directly.
function wispyElement(pose, sizeClass = 'wispy-sm') {
  const box = document.createElement('div');
  box.className = `wispy ${sizeClass}`;
  box.dataset.pose = pose;
  box.setAttribute('aria-hidden', 'true');
  const img = document.createElement('img');
  img.src = `assets/wispy/${pose}.webp`;
  img.alt = '';
  img.draggable = false;
  img.dataset.pose = pose;
  box.appendChild(img);
  return box;
}

function initWispy() {
  document.querySelectorAll('.wispy').forEach(fillWispy);
}

// ---------------------------------------------------------------------------------------------------------------
// Stage chips: facts about this PC, from real state
// ---------------------------------------------------------------------------------------------------------------
function renderStageChips() {
  const d = I18N[currentUiLang] || I18N.ko;
  const languages = document.querySelectorAll('#languageSelect option:not([value="auto"])').length || 14;
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set('chipLanguages', typeof d.chipLanguages === 'function' ? d.chipLanguages(languages) : String(languages));
  set('chipLocal', d.chipLocal);
  const pack = typeof _cudaPackStatus !== 'undefined' ? _cudaPackStatus : null;
  const device = resolveDevice();
  let text = d.chipGpuCpu;
  let tone = 'cpu';
  const nvidiaWaiting =
    pack?.enabled &&
    _gpuStatusData?.nvidia &&
    !['active', 'inactive'].includes(pack.state) &&
    document.getElementById('deviceSelect')?.value !== 'cpu';
  const fallback = _gpuStatusData?.backend === 'vulkan' ? 'vulkan' : 'cpu';
  if (nvidiaWaiting && pack.state === 'downloading') {
    text = d.chipGpuDownloading(Math.round(pack.percent || 0));
    tone = 'busy';
  } else if (nvidiaWaiting && ['failed', 'disk-space'].includes(pack.state)) {
    // Say exactly what is true: no NVIDIA acceleration, and what the app runs on instead.
    text = d.chipNoAccel(fallback);
    tone = 'cpu';
  } else if (nvidiaWaiting) {
    text = d.chipAccelPreparing(fallback);
    tone = 'busy';
  } else if (device.kind === 'cuda') {
    text = d.chipGpuCuda;
    tone = 'ok';
  } else if (device.kind === 'vulkan') {
    text = d.chipGpuVulkan;
    tone = 'ok';
  }
  set('chipGpu', text);
  document.getElementById('chipGpuWrap')?.setAttribute('data-tone', tone);
}

// ---------------------------------------------------------------------------------------------------------------
// Processing view: pipeline pills, Wispy pose, completion confetti
// ---------------------------------------------------------------------------------------------------------------
// listen = preparing / downloading / decoding until the first line; write = lines appear; translate = translation.
function runStageOf(file) {
  const srt = isSrtFile(file.path);
  const method = file.runInfo?.method ?? document.getElementById('translationSelect')?.value;
  const steps = srt
    ? ['translate']
    : method && method !== 'none'
      ? ['listen', 'write', 'translate']
      : ['listen', 'write'];
  let current = null;
  if (file.status === 'translating') current = 'translate';
  else if (file.status === 'processing') current = !file.dlText && file.live?.cues.length ? 'write' : 'listen';
  const all = file.status === 'completed';
  return { steps, current, all };
}

function _poseFor(file, stage) {
  // The summary of a batch with a failed file does not celebrate.
  if (_batchSummary?.failed && !isProcessing && !translationSessionActive) return 'error';
  if (file.status === 'error') return 'error';
  if (file.status === 'completed') return 'done';
  if (file.dlText) return 'downloading';
  if (stage.current === 'translate') return 'translating';
  if (stage.current === 'write') return 'writing';
  if (stage.current === 'listen') return 'listening';
  return 'idle';
}

const _statusSeen = new WeakMap();

function updatePipeline() {
  const pipeline = document.getElementById('pipeline');
  const file = fileQueue[selectedRunIndex];
  if (!pipeline || !file) return;
  // The batch summary is about every file, so one file's steps are not shown under it.
  pipeline.hidden = !!_batchSummary && !isProcessing && !translationSessionActive;
  const stage = runStageOf(file);
  const order = ['listen', 'write', 'translate'];
  const at = order.indexOf(stage.current);
  pipeline.querySelectorAll('.pipe-step').forEach((el) => {
    const key = el.dataset.step;
    el.hidden = !stage.steps.includes(key);
    const done = stage.all || (at >= 0 && order.indexOf(key) < at);
    const current = key === stage.current;
    el.classList.toggle('is-done', done);
    el.classList.toggle('is-current', current);
    const pct = el.querySelector('.pipe-pct');
    if (pct) pct.textContent = current && file.progress ? `${Math.round(file.progress)}%` : '';
    el.style.setProperty('--p', current ? String(Math.round(file.progress || 0)) : '0');
  });
  setWispyPose(document.getElementById('runWispy'), _poseFor(file, stage));
  // Confetti once, when the file shown has just finished (not when an already finished file is opened).
  const before = _statusSeen.get(file);
  _statusSeen.set(file, file.status);
  if (file.status === 'completed' && before && before !== 'completed' && currentView() === 'workspace') spawnConfetti();
}

// One-shot: tiny caption bars and coral / butter-yellow bits burst from Wispy. CSS only, skipped for reduced motion.
function spawnConfetti() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const host = document.getElementById('runWispy');
  if (!host) return;
  const layer = document.createElement('div');
  layer.className = 'confetti';
  layer.setAttribute('aria-hidden', 'true');
  const palette = ['coral', 'butter', 'coral', 'bar'];
  for (let i = 0; i < 22; i++) {
    const bit = document.createElement('span');
    bit.className = `bit bit-${palette[i % palette.length]}`;
    const angle = (Math.PI * 2 * i) / 22 + Math.random() * 0.4;
    const distance = 70 + Math.random() * 90;
    bit.style.setProperty('--x', `${Math.cos(angle) * distance}px`);
    bit.style.setProperty('--y', `${Math.sin(angle) * distance - 30}px`);
    bit.style.setProperty('--r', `${Math.round(Math.random() * 360)}deg`);
    bit.style.setProperty('--d', `${Math.round(Math.random() * 120)}ms`);
    layer.appendChild(bit);
  }
  host.appendChild(layer);
  setTimeout(() => layer.remove(), 1500);
}

// ---------------------------------------------------------------------------------------------------------------
// Engine picker: the inspector's Speech / Translation / Device rows, the Models page top card and the Settings model
// rows open one list right where they were clicked; one click chooses. Get / Delete stay on the Models page.
// ---------------------------------------------------------------------------------------------------------------
let _pickList = null;

function closePickList() {
  if (!_pickList) return;
  const { box, anchor } = _pickList;
  _pickList = null;
  box.remove();
  anchor?.setAttribute('aria-expanded', 'false');
  document.removeEventListener('mousedown', _pickOutside, true);
  document.removeEventListener('keydown', _pickKeydown, true);
  window.removeEventListener('resize', closePickList);
}

function _pickOutside(event) {
  if (_pickList && !_pickList.box.contains(event.target) && !_pickList.anchor?.contains(event.target)) closePickList();
}

function _pickKeydown(event) {
  if (!_pickList) return;
  const items = [..._pickList.box.querySelectorAll('button')];
  const at = items.indexOf(document.activeElement);
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    const anchor = _pickList.anchor;
    closePickList();
    anchor?.focus();
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    items[(at + step + items.length) % items.length]?.focus();
  } else if (event.key === 'Tab') {
    // Focus moves on from the row that opened the list; the list does not stay open behind it.
    const anchor = _pickList.anchor;
    closePickList();
    anchor?.focus();
  }
}

// Whether the pick list shows installed models only. Remembered; until the user chooses, it does once something is
// installed, so a list of a dozen sizes does not open with the ones never downloaded.
function _pickInstalledOnly() {
  return localStorage.getItem('pickInstalledOnly') !== '0';
}

function _pickItemButton(item) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'pick-item';
  button.setAttribute('role', 'option');
  button.setAttribute('aria-selected', String(!!item.selected));
  const text = document.createElement('span');
  text.className = 'pick-text';
  const name = document.createElement('span');
  name.className = 'pick-name';
  name.textContent = item.label;
  if (item.badge) {
    const badge = document.createElement('span');
    badge.className = 'pick-badge';
    badge.textContent = item.badge;
    name.appendChild(badge);
  }
  text.appendChild(name);
  if (item.meta) {
    const meta = document.createElement('span');
    meta.className = 'pick-meta';
    if (item.tone) meta.dataset.tone = item.tone;
    meta.textContent = item.meta;
    text.appendChild(meta);
  }
  button.appendChild(text);
  if (item.selected) {
    const check = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    check.setAttribute('class', 'icon pick-check');
    check.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-check');
    check.appendChild(use);
    button.appendChild(check);
  }
  button.addEventListener('click', () => {
    closePickList();
    item.onPick();
  });
  return button;
}

// groups: [{ label, items: [{ label, meta, tone, selected, installed, onPick }] }]; footer: { label, onPick }.
// An item with installed: false is a model not downloaded yet. When the list has both kinds, a switch at the top
// shows the installed ones only (the chosen one always stays).
function openPickList(anchor, { groups, footer }) {
  const reopen = _pickList?.anchor === anchor;
  closePickList();
  if (reopen) return; // a second click on the same row closes it
  const d = I18N[currentUiLang] || I18N.ko;
  const box = document.createElement('div');
  box.className = 'pick-list';
  const models = groups.flatMap((group) => group.items).filter((item) => item.installed !== undefined);
  const canFilter = models.some((item) => item.installed) && models.some((item) => !item.installed);
  const list = document.createElement('div');
  list.setAttribute('role', 'listbox');
  const fill = () => {
    const only = canFilter && _pickInstalledOnly();
    list.replaceChildren();
    for (const group of groups) {
      const items = group.items.filter((item) => !only || item.installed !== false || item.selected);
      if (!items.length) continue;
      if (group.label) {
        const label = document.createElement('p');
        label.className = 'pick-group';
        label.textContent = group.label;
        list.appendChild(label);
      }
      items.forEach((item) => list.appendChild(_pickItemButton(item)));
    }
  };
  if (canFilter) {
    const filter = document.createElement('div');
    filter.className = 'segmented pick-filter';
    filter.setAttribute('role', 'radiogroup');
    for (const [value, label] of [
      ['1', d.pickFilterInstalled],
      ['0', d.pickFilterAll],
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'radio');
      button.dataset.filter = value;
      button.textContent = label;
      button.addEventListener('click', () => {
        localStorage.setItem('pickInstalledOnly', value);
        filter.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b === button)));
        fill();
        _placePickList();
        button.focus();
      });
      button.setAttribute('aria-checked', String((value === '1') === _pickInstalledOnly()));
      filter.appendChild(button);
    }
    box.appendChild(filter);
  }
  box.appendChild(list);
  fill();
  if (footer) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pick-footer';
    button.textContent = footer.label;
    button.addEventListener('click', () => {
      closePickList();
      footer.onPick();
    });
    box.appendChild(button);
  }
  document.body.appendChild(box);
  anchor.setAttribute('aria-expanded', 'true');
  _pickList = { box, anchor };
  _placePickList();
  document.addEventListener('mousedown', _pickOutside, true);
  document.addEventListener('keydown', _pickKeydown, true);
  window.addEventListener('resize', closePickList);
  (list.querySelector('[aria-selected="true"]') || list.querySelector('button'))?.focus();
}

// Under the row, right edges lined up (the inspector sits at the window's right); above it when there is no room.
function _placePickList() {
  if (!_pickList) return;
  const { box, anchor } = _pickList;
  const rect = anchor.getBoundingClientRect();
  const width = Math.min(Math.max(rect.width, 320), 460);
  box.style.width = `${width}px`;
  box.style.left = `${Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12))}px`;
  box.style.maxHeight = '';
  const below = window.innerHeight - rect.bottom - 18;
  const above = rect.top - 18;
  // offsetHeight, not scrollHeight: the border counts too, or a list that fits would still show a scrollbar.
  const height = Math.min(box.offsetHeight, Math.max(below, above));
  box.style.maxHeight = `${height}px`;
  box.style.top = `${below >= height ? rect.bottom + 6 : rect.top - height - 6}px`;
}

function _afterEnginePick() {
  updateInspectorSummary();
  if (typeof refreshSettingsModelRows === 'function') refreshSettingsModelRows();
  if (currentView() === 'models' && typeof renderModels === 'function') renderModels();
}

function _changeSelect(id, value) {
  const select = document.getElementById(id);
  if (!select) return;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function _modelFit(m) {
  const fit = typeof _modelsData !== 'undefined' ? _modelsData?.fits?.get(m.id) : null;
  if (!fit || fit.tone === 'good') return '';
  const d = I18N[currentUiLang] || I18N.ko;
  return (d.fitOnPc && d.fitOnPc[fit.why?.verdict]) || d[fit.key] || '';
}

// The ids this PC's specs recommend (recommend.js, the same rule as the first-run setup), or none when unknown.
function _recommendedIds(hw) {
  if (!hw || hw.vramGB === undefined) return {};
  const rec = recommendModels({ vramGB: hw.vramGB, ramGB: hw.ramGB });
  return { speech: rec.speech.id, translation: rec.translation.id };
}

function _speechPickGroups(rec = {}) {
  const d = I18N[currentUiLang] || I18N.ko;
  const value = document.getElementById('modelSelect')?.value || '';
  const installed = (m) => !!(availableModels?.[m.whisperKey] || (m.syncEngine && availableModels?.['large-v2-sync']));
  const notChosen = localStorage.getItem('speechNotChosen') === '1' && !availableModels?.[value];
  const groupLabel = { speech: d.familySpeechName, cohere: 'Cohere Transcribe 2', sync: d.familySyncName };
  return modelFamilies('asr').map(({ group, rows }) => ({
    label: groupLabel[group] || '',
    items: rows.map((m) => {
      const key = m.whisperKey || m.id.replace(/^whisper-/, '');
      const fit = _modelFit(m);
      const state = installed(m) ? d.modelStateInstalled : `${d.pickNeedsDownload} ${m.size.replace('~', '')}`;
      return {
        label: _modelDisplayName(d, m),
        badge: m.id === rec.speech ? d.modelRecommendedMark : '',
        meta: `${state}${fit ? `, ${fit}` : ''}`,
        tone: fit ? 'warn' : installed(m) ? 'ok' : '',
        installed: installed(m),
        selected: key === value && !notChosen,
        onPick: () => {
          useCatalogModel(m);
          _afterEnginePick();
        },
      };
    }),
  }));
}

async function _translationPickGroups(rec = {}) {
  const d = I18N[currentUiLang] || I18N.ko;
  const select = document.getElementById('translationSelect');
  const method = select?.value || 'none';
  const localValue = document.getElementById('localModelSelect')?.value;
  const notChosen = localStorage.getItem('translationNotChosen') === '1';
  const local = modelFamilies('mt').flatMap((family) => family.rows);
  const installed = new Map(
    await Promise.all(
      local.map(async (m) => {
        try {
          const r = await window.electronAPI.localModelStatus(m.hyId);
          return [m.id, !!(r?.installed || r?.exists)];
        } catch (_e) {
          return [m.id, false];
        }
      })
    )
  );
  const online = [...(select?.options || [])].filter((o) => !['none', 'local'].includes(o.value));
  return [
    {
      label: '',
      items: [
        {
          label: d.trNone,
          selected: method === 'none',
          onPick: () => {
            _changeSelect('translationSelect', 'none');
            _afterEnginePick();
          },
        },
      ],
    },
    {
      label: d.trLocal,
      items: local.map((m) => {
        const fit = _modelFit(m);
        const state = installed.get(m.id) ? d.modelStateInstalled : `${d.pickNeedsDownload} ${m.size.replace('~', '')}`;
        return {
          label: _modelDisplayName(d, m),
          badge: m.id === rec.translation ? d.modelRecommendedMark : '',
          meta: `${state}${fit ? `, ${fit}` : ''}`,
          tone: fit ? 'warn' : installed.get(m.id) ? 'ok' : '',
          installed: !!installed.get(m.id),
          selected: method === 'local' && m.hyId === localValue && !notChosen,
          onPick: () => {
            useCatalogModel(m);
            _afterEnginePick();
          },
        };
      }),
    },
    {
      label: d.modelsOnlineTitle,
      items: online.map((option) => ({
        label: option.textContent.replace(/\s*[(（].*$/, ''),
        // A service without its API key opens the key field instead of choosing it.
        meta: option.disabled ? d.pickNeedsKey : (option.textContent.match(/[(（](.*)[)）]/) || [])[1] || '',
        tone: option.disabled ? 'warn' : '',
        selected: method === option.value,
        onPick: () => {
          if (option.disabled) return openSettingsShell('translation');
          _changeSelect('translationSelect', option.value);
          localStorage.removeItem('translationNotChosen');
          _afterEnginePick();
        },
      })),
    },
  ];
}

function _devicePickGroups() {
  const select = document.getElementById('deviceSelect');
  return [
    {
      label: '',
      items: [...(select?.options || [])].map((option) => ({
        label: option.textContent,
        selected: option.value === select.value,
        onPick: () => {
          _changeSelect('deviceSelect', option.value);
          _afterEnginePick();
        },
      })),
    },
  ];
}

async function openEnginePicker(kind, anchor) {
  const d = I18N[currentUiLang] || I18N.ko;
  const modelsFooter = (tab) => ({
    label: d.pickManageModels,
    onPick: () => {
      _modelsTab = tab;
      if (currentView() === 'settings') return requestHideSettingsView(() => setView('models'));
      setView('models');
    },
  });
  const rec = kind === 'device' ? {} : _recommendedIds(await readModelsHardware().catch(() => null));
  if (kind === 'speech') openPickList(anchor, { groups: _speechPickGroups(rec), footer: modelsFooter('asr') });
  else if (kind === 'translation')
    openPickList(anchor, { groups: await _translationPickGroups(rec), footer: modelsFooter('mt') });
  else if (kind === 'device') openPickList(anchor, { groups: _devicePickGroups() });
}

document.addEventListener('click', (event) => {
  const trigger = event.target.closest('[data-pick]');
  if (!trigger || event.target.closest('.pick-list')) return;
  event.preventDefault();
  openEnginePicker(trigger.dataset.pick, trigger);
});
