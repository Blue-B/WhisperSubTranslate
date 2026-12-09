/* eslint-disable no-unused-vars -- classic renderer globals are shared across feature scripts */
// 모델 이름 현지화 — select 드롭다운 욵은 한 줄이라 길면 잘린다. 여긴 이름+용량+추천마크만 짧게.
// 긴 설명은 MODEL_DESC_I18N으로 분리해 select 아래 줄에서 풀로 보여준다.

// 장치/번역 메서드 옵션 현지화
const DEVICE_OPTIONS_I18N = (lang) => ({
  auto: I18N[lang].deviceAuto,
  cuda: I18N[lang].deviceCuda,
  vulkan: I18N[lang].deviceVulkan,
  cpu: I18N[lang].deviceCpu,
});
const TR_METHOD_I18N = (lang) => ({
  none: I18N[lang].trNone,
  local: I18N[lang].trLocal,
  mymemory: I18N[lang].trMyMemory,
  deepl: I18N[lang].trDeepL,
  chatgpt: I18N[lang].trChatGPT,
  gemini: I18N[lang].trGemini,
  claude: I18N[lang].trClaude,
});

// 내장 LLM 옵션은 설정된 모델명을 뒤에 붙여준다 — 모델을 바꿔도 드롭다운이 같이 따라가도록.
const TR_METHOD_MODEL_FIELDS = {
  chatgpt: 'openaiModel',
  gemini: 'geminiModel',
  claude: 'claudeModel',
};

function rebuildLanguageSelectOptions(lang) {
  const d = I18N[lang];
  const sel = document.getElementById('languageSelect');
  if (!sel) return;
  const originalValue = sel.value;
  const codes = ['auto', 'ko', 'en', 'ja', 'zh', 'es', 'fr', 'de', 'it', 'pt', 'ru', 'hu', 'ar', 'pl', 'uk'];
  sel.replaceChildren();
  codes.forEach((code) => {
    const opt = document.createElement('option');
    opt.value = code;
    if (code === 'auto') opt.textContent = d.langAutoOption;
    else opt.textContent = (I18N[lang].langNames || {})[code] || code;
    sel.appendChild(opt);
  });
  if (codes.includes(originalValue)) sel.value = originalValue;
  if (typeof syncSourceLanguage === 'function') syncSourceLanguage();
}

// GPU 감지 결과를 언어와 분리해 캐시한다. HTML을 캐시하면 언어 변경 시
// 이전 언어 텍스트가 그대로 복원되는 문제가 있다(F1). 언어별 문구는 표시 시점에
// 현재 UI 언어로 생성한다.
let _gpuStatusData = null; // { name, computeCap, backend: 'cuda'|'vulkan'|'cpu', legacyNvidia } | null
// GPU 목록은 저장된 설정을 불러온 뒤에 도착하므로 'cuda:N' 선택을 두었다가 그때 복원한다.
let _savedDevice = null;

// NVIDIA CUDA 가속 팩(Windows zip에 없고 첫 실행 때 내려받음) 상태. 언어와 분리해 두고 표시할 때 문구를 만든다.
let _cudaPackStatus = null; // { enabled, state, percent, needGB } | null

function renderCudaPackStatus(lang = currentUiLang) {
  const box = document.getElementById('cudaPackStatus');
  if (!box) return;
  const status = _cudaPackStatus;
  if (typeof renderGpuStatus === 'function') renderGpuStatus();
  // Installed is the normal state of an NVIDIA PC: the row shows only while the pack is on its way or needs a look.
  const shown = !!status?.enabled && !['inactive', 'missing', 'active'].includes(status.state);
  box.style.display = shown ? '' : 'none';
  if (!shown) return;
  const l = I18N[lang] || I18N.ko;
  document.getElementById('modelsPackLabel').textContent = l.modelsPackLabel;
  document.getElementById('cudaPackText').textContent =
    status.state === 'active'
      ? l.modelsPackInstalled
      : status.state === 'failed' && ['network', 'not-found'].includes(status.reason)
        ? `${l.chipNoAccel(_gpuStatusData?.backend === 'vulkan' ? 'vulkan' : 'cpu')}. ${l.packFailReason(status.reason)}`
        : l.cudaPackStatus(status.state, status.percent, status.needGB, status.reason);
  const retry = document.getElementById('cudaPackRetryBtn');
  retry.textContent = l.cudaPackRetry;
  retry.style.display = ['failed', 'disk-space'].includes(status.state) && status.reason !== 'readonly' ? '' : 'none';
}

// 상태가 바뀔 때마다 호출. 가속 팩이 활성화되면 장치 안내(CUDA/Vulkan)를 다시 읽는다.
function applyCudaPackStatus(status) {
  const wasActive = _cudaPackStatus?.state === 'active';
  const previous = _cudaPackStatus?.state;
  _cudaPackStatus = status;
  // The pack finished while the app was running: say so, so the user knows the next jobs use CUDA.
  if (status?.state === 'active' && ['downloading', 'extracting', 'verifying', 'activating'].includes(previous)) {
    const l = I18N[currentUiLang] || I18N.ko;
    showToast(l.gpuReadyToast);
    addOutput(`${l.gpuReadyLog}\n`);
  }
  renderCudaPackStatus();
  if (typeof renderGpuStatus === 'function') renderGpuStatus();
  if (status?.state === 'active' && !wasActive) checkGpuCompatibility();
}

function initCudaPack() {
  document.getElementById('cudaPackRetryBtn')?.addEventListener('click', async () => {
    applyCudaPackStatus(await window.electronAPI.retryCudaPack());
  });
  window.electronAPI.onCudaPackStatus?.(applyCudaPackStatus);
}

// 현재 언어로 장치 상태 문구를 만든다. 감지 전이면 기본 안내를 그대로 쓴다.
function getDeviceStatusMarkup(lang) {
  const l = I18N[lang] || I18N[currentUiLang];
  if (!_gpuStatusData) return l.deviceStatusHtml;
  // 구형 NVIDIA이면서 Vulkan도 못 쓰는 경우만 기존 경고를 유지한다.
  if (_gpuStatusData.legacyNvidia && _gpuStatusData.backend === 'cpu' && l.gpuIncompatibleHtml) {
    return l.gpuIncompatibleHtml(_gpuStatusData.name, _gpuStatusData.computeCap);
  }
  // 특정 GPU를 골랐으면 첫 번째 GPU 대신 그 GPU 이름을 보여준다.
  const picked = document.getElementById('deviceSelect')?.selectedOptions[0];
  // Several NVIDIA cards: name them all when none is picked, so the user sees what "auto" can use.
  const name = picked?.value.startsWith('cuda:')
    ? picked.text.replace(/^GPU \d+: /, '')
    : _gpuStatusData.gpus?.length > 1
      ? _gpuStatusData.gpus.join(' / ')
      : _gpuStatusData.name;
  return l.gpuDetectedHtml ? l.gpuDetectedHtml(name, _gpuStatusData.backend) : l.deviceStatusHtml;
}

// The translation page shows the same device choice: one setting (#deviceSelect) runs transcription and local
// translation, so #localDeviceSelect mirrors its options and value, and a change on either side updates both.
function syncLocalDevice() {
  const source = document.getElementById('deviceSelect');
  const mirror = document.getElementById('localDeviceSelect');
  if (!source || !mirror) return;
  mirror.replaceChildren(...[...source.options].map((o) => new Option(o.textContent, o.value)));
  mirror.value = source.value;
  const mirrorStatus = document.getElementById('localDeviceStatus');
  if (mirrorStatus) setStatusMarkup(mirrorStatus, getDeviceStatusMarkup(currentUiLang));
}

// The spoken-language choice is also offered on the speech page, with the same wording as the inspector.
function syncSourceLanguage() {
  const source = document.getElementById('languageSelect');
  const mirror = document.getElementById('sourceLangSelect');
  if (!source || !mirror) return;
  mirror.replaceChildren(...[...source.options].map((o) => new Option(o.textContent, o.value)));
  mirror.value = source.value;
  const d = I18N[currentUiLang] || I18N.ko;
  const label = document.getElementById('labelSourceLang');
  if (label) label.textContent = d.labelLanguage;
  const help = document.getElementById('sourceLangHelp');
  if (help) help.textContent = d.langHelpShort;
}

function initLocalDeviceMirror() {
  const language = document.getElementById('languageSelect');
  const languageMirror = document.getElementById('sourceLangSelect');
  if (language && languageMirror) {
    language.addEventListener('change', syncSourceLanguage);
    languageMirror.addEventListener('change', () => {
      language.value = languageMirror.value;
      language.dispatchEvent(new Event('change', { bubbles: true }));
    });
    syncSourceLanguage();
  }
  const source = document.getElementById('deviceSelect');
  const mirror = document.getElementById('localDeviceSelect');
  if (!source || !mirror) return;
  source.addEventListener('change', syncLocalDevice);
  mirror.addEventListener('change', () => {
    source.value = mirror.value;
    source.dispatchEvent(new Event('change', { bubbles: true }));
  });
  syncLocalDevice();
}

function rebuildDeviceSelectOptions(lang) {
  const sel = document.getElementById('deviceSelect');
  if (!sel) return;
  const original = sel.value;
  const map = DEVICE_OPTIONS_I18N(lang);
  ['auto', 'cuda', 'vulkan', 'cpu'].forEach((v) => {
    const o = sel.querySelector(`option[value="${v}"]`);
    if (o) o.textContent = map[v];
  });
  sel.value = original;
  const deviceStatus = document.getElementById('deviceStatus');
  if (deviceStatus) {
    // 감지된 장치와 실제 가속 방식을 보여준다.
    // (감지 결과는 데이터로 캐시되고 여기서 현재 언어로 생성된다 — 언어 변경 반영)
    setStatusMarkup(deviceStatus, getDeviceStatusMarkup(lang));
  }
  syncLocalDevice();
  renderCudaPackStatus(lang);
}

function rebuildTranslationSelectOptions(lang) {
  const sel = document.getElementById('translationSelect');
  if (!sel) return;
  const original = sel.value;
  const map = TR_METHOD_I18N(lang);
  ['none', 'local', 'mymemory', 'deepl', 'chatgpt', 'gemini', 'claude'].forEach((v) => {
    const o = sel.querySelector(`option[value="${v}"]`);
    if (!o) return;
    const model = cachedApiConfig[TR_METHOD_MODEL_FIELDS[v]];
    o.textContent = model ? `${map[v]}, ${model}` : map[v];
  });
  sel.value = original;
  const translationStatus = document.getElementById('translationStatus');
  if (translationStatus) {
    let statusMarkup = I18N[lang].translationEnabledHtml;
    if (original === 'none') statusMarkup = I18N[lang].translationDisabledHtml;
    else if (original === 'local') {
      updateLocalModelStatus();
      statusMarkup = '';
    } else if (original === 'deepl')
      statusMarkup = I18N[lang].translationDeeplHtml || I18N[lang].translationEnabledHtml;
    else if (original === 'chatgpt')
      statusMarkup = I18N[lang].translationChatgptHtml || I18N[lang].translationEnabledHtml;
    else if (original === 'gemini')
      statusMarkup = I18N[lang].translationGeminiHtml || I18N[lang].translationEnabledHtml;
    else if (original === 'claude')
      statusMarkup = I18N[lang].translationClaudeHtml || I18N[lang].translationEnabledHtml;
    if (statusMarkup !== null) setStatusMarkup(translationStatus, statusMarkup);
  }
  // Local 서브-셀렉트 가시성 토글 (local일 때만 표시)
  const localGrp = document.getElementById('localModelGroup');
  if (localGrp) localGrp.style.display = original === 'local' ? 'block' : 'none';
}

// GPU 호환성 체크 및 UI 반영
async function checkGpuCompatibility() {
  if (!window.electronAPI?.getGpuInfo) return;
  const info = await window.electronAPI.getGpuInfo();
  if (!info) return;
  // 사용자는 자기 그래픽카드가 CUDA인지 Vulkan인지 모른다. 감지 결과를
  // 그대로 보여줘서 어떤 가속이 실제로 쓰이는지 한 줄로 알려준다.
  // nvidia-smi가 없는 AMD/Intel 머신은 info.name이 비어 있다. 그대로 보간하면
  // "현재 장치: null · Vulkan 가속"이 된다. Vulkan의 주 대상이 바로 이 경우다.
  applyCudaPackStatus(info.cudaPack);
  _gpuStatusData = {
    name: info.name || 'GPU',
    computeCap: info.computeCap,
    // CUDA는 가속 팩이 설치되기 전에는 쓰지 않는다(그동안 Vulkan/CPU).
    backend: info.cudaCompatible && info.cudaReady ? 'cuda' : info.vulkanAvailable ? 'vulkan' : 'cpu',
    nvidia: !!info.available,
    gpus: info.gpus || [],
    vulkanAvailable: !!info.vulkanAvailable,
    legacyNvidia: !!(info.available && !info.cudaCompatible),
    syncCpuOnly: !!info.syncCpuOnly,
    syncUnsupported: info.syncUnsupported || [],
  };
  updateSyncModelUI();
  if (typeof updateInspectorSummary === 'function') updateInspectorSummary();
  if (typeof renderGpuStatus === 'function') renderGpuStatus();
  const deviceStatus = document.getElementById('deviceStatus');
  if (deviceStatus) setStatusMarkup(deviceStatus, getDeviceStatusMarkup(currentUiLang));
  syncLocalDevice();

  // GPU가 2개 이상이면 특정 GPU 하나만 쓰는 선택지를 추가한다.
  const sel = document.getElementById('deviceSelect');
  if (!sel) return;
  // The saved device may be an option added only now (Vulkan, or one GPU of several): select it once it exists.
  const restoreSavedDevice = () => {
    if (_savedDevice && sel.value !== _savedDevice && sel.querySelector(`option[value="${_savedDevice}"]`)) {
      sel.value = _savedDevice;
      sel.dispatchEvent(new Event('change', { bubbles: false }));
    }
  };
  // Vulkan can be picked by itself (AMD, Intel or NVIDIA through the Vulkan driver), next to Auto, CUDA and CPU.
  if (info.vulkanAvailable && !sel.querySelector('option[value="vulkan"]')) {
    sel.add(
      new Option(I18N[currentUiLang].deviceVulkan || 'Vulkan', 'vulkan'),
      sel.querySelector('option[value="cpu"]')
    );
    syncLocalDevice();
  }
  restoreSavedDevice();
  if (!info.cudaCompatible || !(info.gpus?.length > 1) || sel.querySelector('option[value^="cuda:"]')) return;
  const cpuOption = sel.querySelector('option[value="cpu"]');
  info.gpus.forEach((name, i) => sel.add(new Option(`GPU ${i}: ${name}`, `cuda:${i}`), cpuOption));
  syncLocalDevice();
  sel.addEventListener('change', () => {
    if (deviceStatus) setStatusMarkup(deviceStatus, getDeviceStatusMarkup(currentUiLang));
    updateSyncModelUI();
  });
  restoreSavedDevice();
}

function getModelDisplayName(lang, id) {
  const m = I18N[lang].modelSelectNames || {};
  return m[id] || id;
}

function rebuildTargetLanguageNames(lang) {
  const list = document.getElementById('targetLanguageList');
  if (!list) return;
  const map = I18N[lang].langNames || {};
  list.querySelectorAll('.lang-check').forEach((lab) => {
    const cb = lab.querySelector('input');
    const span = lab.querySelector('span');
    if (cb && span && map[cb.value]) span.textContent = `${map[cb.value]} (${cb.value})`;
  });
  updateLangSummary();
}

// 선택된 번역 대상 언어 목록(체크되고 비활성화 아닌 것). 하나도 없으면 기본 ['ko'].
function getSelectedTargetLangs() {
  const list = document.getElementById('targetLanguageList');
  if (!list) return ['ko'];
  const checked = Array.from(list.querySelectorAll('input[type="checkbox"]'))
    .filter((c) => c.checked && !c.disabled)
    .map((c) => c.value);
  return checked.length ? checked : ['ko'];
}

// 체크박스 선택을 localStorage에 저장/복원
function saveTargetLangs() {
  try {
    localStorage.setItem('targetLangs', JSON.stringify(getSelectedTargetLangs()));
  } catch (_e) {
    /* ignore */
  }
}
function restoreTargetLangs() {
  const list = document.getElementById('targetLanguageList');
  if (!list) return;
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem('targetLangs') || 'null');
  } catch (_e) {
    saved = null;
  }
  if (Array.isArray(saved) && saved.length) {
    const set = new Set(saved);
    list.querySelectorAll('input[type="checkbox"]').forEach((c) => {
      c.checked = set.has(c.value);
    });
  }
  updateLangSummary();
}

// 트리거에 표시할 요약 텍스트 갱신: "한국어" 또는 "한국어 외 2개"
function updateLangSummary() {
  const summary = document.getElementById('langMsSummary');
  if (!summary) return;
  const map = I18N[currentUiLang].langNames || {};
  const langs = getSelectedTargetLangs();
  const firstName = map[langs[0]] || langs[0];
  if (langs.length <= 1) {
    summary.textContent = firstName;
  } else {
    const d = I18N[currentUiLang] || I18N.ko;
    summary.textContent =
      typeof d.langMoreSummary === 'function'
        ? d.langMoreSummary(firstName, langs.length - 1)
        : `${firstName} +${langs.length - 1}`;
  }
}

// 번역 대상 언어 목록은 인스펙터 안에서 펼쳐지는 인라인 목록이다.
function openLangPanel() {
  const panel = document.getElementById('targetLanguageList');
  const trigger = document.getElementById('langMsTrigger');
  if (!panel || !trigger) return;
  panel.hidden = false;
  trigger.setAttribute('aria-expanded', 'true');
}
function closeLangPanel() {
  const panel = document.getElementById('targetLanguageList');
  const trigger = document.getElementById('langMsTrigger');
  if (panel) panel.hidden = true;
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
}
function isLangPanelOpen() {
  const panel = document.getElementById('targetLanguageList');
  return panel && !panel.hidden;
}
// 트리거 배선 (1회만)
let _langPanelWired = false;
function initLangMultiSelect() {
  if (_langPanelWired) return;
  const trigger = document.getElementById('langMsTrigger');
  const panel = document.getElementById('targetLanguageList');
  if (!trigger || !panel) return;
  _langPanelWired = true;
  trigger.addEventListener('click', () => {
    if (isLangPanelOpen()) closeLangPanel();
    else openLangPanel();
  });
}

function updateProgressInitial(lang) {
  const t = document.getElementById('progressText');
  if (
    t &&
    (!t.textContent ||
      t.textContent.trim() === '' ||
      t.textContent.includes('준비') ||
      t.textContent.includes('Ready') ||
      t.textContent.includes('Preparing'))
  ) {
    t.textContent = I18N[lang].progressReady;
  }
}

// applyI18n 확장: 동적 요소도 갱신
function applyI18n(lang) {
  currentUiLang = lang || 'ko';
  const d = I18N[currentUiLang] || I18N.ko;
  const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };

  // Generic data-i18n / data-i18n-title / data-i18n-placeholder sweep
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key && d[key] != null) el.textContent = d[key];
  });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key && d[key] != null) el.title = d[key];
  });
  document.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria-label');
    if (key && d[key] != null) el.setAttribute('aria-label', d[key]);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key && d[key] != null) el.placeholder = d[key];
  });
  setText('titleText', d.titleText);
  setText('dropTitle', d.dropTitle);
  setText('dropHint1', d.dropHint1);
  setText('selectFileLabel', d.selectFileBtn);
  // dropHint2는 이제 포멧 chip 행이고 도는 textContent로 덮어쓰면 안됨 — 스킵
  setText('clearQueueBtn', d.clearQueueBtn);
  setText('openFolderLabel', d.openFolderBtn);
  setText('labelModel', d.labelModel);
  setText('labelLanguage', d.labelLanguage);
  setText('labelDevice', d.labelDevice);
  setText('labelTranslation', d.labelTranslation);
  setText('labelLocalModel', d.labelLocalModel);
  setText('stopBtnText', d.stopBtn);
  setText('logTitle', d.logTitle);

  // View headers (History / Models)
  if (d.historyTitleText) setText('historyTitle', d.historyTitleText);
  if (d.historySubtitleText) setText('historySubtitle', d.historySubtitleText);
  if (d.modelsTitleText) setText('modelsTitle', d.modelsTitleText);
  if (typeof renderEngineCard === 'function') renderEngineCard();
  setText('modelsTabSpeech', d.modelsTabSpeech);
  setText('modelsTabTranslation', d.modelsTabTranslation);
  setText('modelsStoreLabel', d.modelsStoreLabel);
  setText('modelsPackLabel', d.modelsPackLabel);

  // Refresh dynamic views if currently open
  const currentView = document.querySelector('.main-container')?.getAttribute('data-view');
  document.documentElement.setAttribute('lang', currentUiLang);
  if (currentView === 'history' && typeof renderHistory === 'function') {
    try {
      renderHistory();
    } catch (_e) {}
  }
  if (currentView === 'models' && typeof renderModels === 'function') {
    try {
      renderModels();
    } catch (_e) {}
  }

  // 새로 추가된 i18n 요소
  setText('labelTargetLanguage', d.labelTargetLanguage);
  const tnote = document.getElementById('targetLangNote');
  if (tnote) {
    const method = document.getElementById('translationSelect')?.value;
    tnote.textContent = tnote.dataset.methodOverride ? d.engineSupportNote?.[method] || '' : d.targetLangNote;
  }

  // 설정 모달 i18n
  setText('settingsModalTitle', d.settingsModalTitle);
  setText('soundSectionTitle', d.soundSectionTitle);
  setText('soundEnabledLabel', d.soundEnabled);
  setText('soundVolumeLabelModal', d.soundVolume);
  setText('soundTestLabelModal', d.soundTest);
  // 히스토리 섹션
  setText('historySectionTitleText', d.historySectionTitle || d.historyTitleText || '히스토리');
  setText('historyEnabledLabel', d.historyEnabledLabel || '작업 이력 기록');
  if (d.historyToggleHint) setText('historyHint', d.historyToggleHint);
  setText('apiSectionTitle', d.apiSectionTitle);
  setText('labelDeeplKey', d.labelDeeplKey);
  setText('labelOpenaiKey', d.labelOpenaiKey);
  setText('labelGeminiKey', d.labelGeminiKey);
  setText('labelClaudeKey', d.labelClaudeKey);
  setText('testApiKeysBtn', d.testConnBtn);
  setText('saveSettingsBtn', d.saveBtn);
  // 공급자 모델 · 프롬프트 · 커스텀 공급자
  setText('labelOpenaiModel', d.modelFieldLabel);

  setText('labelGeminiModel', d.modelFieldLabel);
  setText('labelClaudeModel', d.modelFieldLabel);
  setText('labelTranslationPrompt', d.labelTranslationPrompt);
  setText('promptHint', d.promptHint);
  setText('resetPromptBtn', d.resetPromptBtn);
  setText('resetPromptHint', d.resetPromptHint);
  setText('labelCustomProviders', d.labelCustomProviders);
  setText('addCustomProviderBtn', d.addCustomProviderBtn);
  setText('customProviderTab', d.customProviderTab);
  document.querySelectorAll('.model-refresh').forEach((btn) => {
    btn.title = d.modelRefreshTitle || '';
  });
  document.querySelectorAll('.combo-btn').forEach((btn) => {
    btn.title = d.comboSelectTitle || '';
  });
  setText('customProvidersHint', d.customProvidersHint);
  // placeholders & help
  const deeplInput = document.getElementById('deeplApiKey');
  if (deeplInput) deeplInput.placeholder = d.deeplPlaceholder;
  const deeplHelp = document.getElementById('deeplHelp');
  if (deeplHelp) setSafeHtml(deeplHelp, d.deeplHelpHtml);
  const openaiInput = document.getElementById('openaiApiKey');
  if (openaiInput) openaiInput.placeholder = d.openaiPlaceholder;
  const openaiHelp = document.getElementById('openaiHelp');
  if (openaiHelp) setSafeHtml(openaiHelp, d.openaiHelpHtml);
  const geminiInput = document.getElementById('geminiApiKey');
  if (geminiInput) geminiInput.placeholder = d.geminiPlaceholder;
  const geminiHelp = document.getElementById('geminiHelp');
  if (geminiHelp) setSafeHtml(geminiHelp, d.geminiHelpHtml);
  const claudeInput = document.getElementById('claudeApiKey');
  if (claudeInput) claudeInput.placeholder = d.claudePlaceholder;
  const claudeHelp = document.getElementById('claudeHelp');
  if (claudeHelp) setSafeHtml(claudeHelp, d.claudeHelpHtml);
  // 이미 그려진 커스텀 공급자 카드의 라벨도 새 언어로 다시 그린다.
  if (document.getElementById('customProviderList')?.children.length) {
    renderCustomProviders(readCustomProvidersFromUI());
  }
  // 토글 버튼 툴팁
  document.querySelectorAll('.toggle-password').forEach((btn) => {
    btn.title = d.togglePasswordShow || 'Show password';
  });

  // 동적 셀렉트/상태 갱신
  rebuildLanguageSelectOptions(currentUiLang);
  rebuildDeviceSelectOptions(currentUiLang);
  rebuildTranslationSelectOptions(currentUiLang);
  rebuildTargetLanguageNames(currentUiLang);
  updateProgressInitial(currentUiLang);

  // 내장 공급자 카드의 Base URL 라벨도 새 언어로 갱신한다.
  const baseUrlLabel = I18N[currentUiLang]?.customProviderBaseUrlLabel || 'Base URL';
  document.querySelectorAll('#openaiBaseUrlLabel, #geminiBaseUrlLabel, #claudeBaseUrlLabel').forEach((el) => {
    el.textContent = baseUrlLabel;
  });

  updateModelSelect();
  updateQueueDisplay(); // 언어 변경 시 큐 표시도 즉시 업데이트
  updateUIMode(); // 언어 변경 시 혼합 파일 경고도 즉시 업데이트
  if (typeof onLanguageApplied === 'function') onLanguageApplied();

  // 업데이트 배너 언어도 업데이트 (배너가 표시 중일 때)
  if (typeof updateBannerLanguage === 'function') {
    updateBannerLanguage();
  }
}

// 싱크 우선 엔진(Faster-Whisper large-v2)이 선택되면 장치 카드에 동작 힌트를 띄운다.
// 장치 선택은 일반 모델과 동일하게 따른다: CPU=CPU만, GPU=GPU만, 자동=GPU 먼저 후 CPU 폴백.
// 모델 변경/설정 로드/모델목록 재구성 후 호출.
// 화자 변경 '-' 표시(실험 기능). 켤 때 필요한 파일이 없으면 받아 두고, 실패·취소면 다시 끈다.
let speakerDashesDownloading = false;
async function refreshSpeakerDashesSetting() {
  const checkbox = document.getElementById('speakerDashesCheckbox');
  if (!checkbox || speakerDashesDownloading) return;
  const state = await window.electronAPI?.speakerDiarizationStatus?.().catch(() => null);
  const supported = !!state?.supported;
  checkbox.disabled = !supported;
  const on = supported && localStorage.getItem('speakerDashes') === 'true';
  // 파일이 없거나 검증에 실패했으면 켜진 것으로 두지 않는다(받아쓰기마다 건너뛴다). 다시 켜면 내려받는다.
  if (on && !state.installed) localStorage.setItem('speakerDashes', 'false');
  checkbox.checked = on && state.installed;
  document.getElementById('speakerDashesUnsupported').hidden = supported;
}

async function toggleSpeakerDashes(checkbox) {
  const d = I18N[currentUiLang] || I18N.ko;
  if (!checkbox.checked) {
    localStorage.setItem('speakerDashes', 'false');
    if (speakerDashesDownloading) await window.electronAPI.cancelSpeakerDiarizationDownload();
    return;
  }
  if (speakerDashesDownloading) return;
  const state = await window.electronAPI.speakerDiarizationStatus().catch(() => null);
  if (!state?.supported) {
    checkbox.checked = false;
    return;
  }
  if (!state.installed) {
    if (!confirm(`${d.speakerDashesLabel} (~276 MB) — ${d.confirmDownloadModel}`)) {
      checkbox.checked = false;
      return;
    }
    const status = document.getElementById('speakerDashesStatus');
    speakerDashesDownloading = true;
    status.textContent = `${d.speakerDashesDownloading} 0%`;
    status.hidden = false;
    let result;
    try {
      result = await window.electronAPI.downloadSpeakerDiarization();
    } catch (error) {
      result = { success: false, error: error?.message || String(error) };
    } finally {
      speakerDashesDownloading = false;
      status.hidden = true;
    }
    if (!result?.success) {
      checkbox.checked = false;
      localStorage.setItem('speakerDashes', 'false');
      if (!result?.userStopped) alert(`${d.toastDownloadFailed}: ${getLocalizedError(result?.error)}`);
      return;
    }
  }
  localStorage.setItem('speakerDashes', String(checkbox.checked));
}

function updateSyncModelUI() {
  const _mv = document.getElementById('modelSelect')?.value;
  const isSync = _mv === 'large-v2-sync' || _mv === 'large-v2-sync-lite';
  // 장치 카드에 싱크 엔진 장치 선택 힌트(잠금 아님)를 표시. 싱크 모델일 때만 표시.
  const deviceNote = document.getElementById('deviceSyncLockNote');
  if (deviceNote) deviceNote.style.display = isSync ? '' : 'none';
  // RTX 50(Blackwell): 싱크 엔진이 이 GPU를 못 써서 CPU로 돈다(transcription.js SYNC_UNSUPPORTED_COMPUTE).
  // 'cuda:N'을 골랐으면 그 GPU만, 아니면 어느 GPU라도(실행 때와 같은 기준).
  const gpuIndex = /^cuda:(\d+)$/.exec(document.getElementById('deviceSelect')?.value || '')?.[1];
  const syncOnCpu =
    gpuIndex === undefined ? _gpuStatusData?.syncCpuOnly : _gpuStatusData?.syncUnsupported[Number(gpuIndex)];
  const blackwellNote = document.getElementById('deviceSyncBlackwellNote');
  if (blackwellNote) blackwellNote.style.display = isSync && syncOnCpu ? '' : 'none';
}

// updateModelSelect를 현지화 지원하도록 보강
function updateModelSelect() {
  const modelSelect = document.getElementById('modelSelect');
  const modelStatus = document.getElementById('modelStatus');

  // 현재 선택된 모델 저장 (언어 변경 시 유지)
  const previousValue = modelSelect.value;

  modelSelect.replaceChildren();

  // 성능 좋은 순서 (위가 더 좋음). large-v2-sync는 별도 엔진(Faster-Whisper-XXL). 장치 선택을 따른다.
  const ids = [
    'large-v3-turbo',
    'cohere-2',
    'cohere-2-nano',
    'large-v2-sync',
    'large-v2-sync-lite',
    'large-v3',
    'medium',
    'small',
    'base',
    'tiny',
  ];
  const models = ids.map((id) => ({ id, name: getModelDisplayName(currentUiLang, id) }));

  const availableGroup = document.createElement('optgroup');
  availableGroup.label = I18N[currentUiLang].modelAvailableGroup;

  const needDownloadGroup = document.createElement('optgroup');
  needDownloadGroup.label = I18N[currentUiLang].modelNeedDownloadGroup;

  let hasAvailable = false;
  let hasNeedDownload = false;

  const needTag = I18N[currentUiLang].modelOptionNeedDownload || '↓ Install needed';
  const readyTag = I18N[currentUiLang].modelOptionReady || '';
  models.forEach((model) => {
    const option = document.createElement('option');
    option.value = model.id;
    if (availableModels[model.id]) {
      option.textContent = readyTag ? `${readyTag}  ${model.name}` : model.name;
      availableGroup.appendChild(option);
      hasAvailable = true;
    } else {
      option.textContent = `${needTag}  ${model.name}`;
      needDownloadGroup.appendChild(option);
      hasNeedDownload = true;
    }
  });

  if (hasAvailable) modelSelect.appendChild(availableGroup);
  if (hasNeedDownload) modelSelect.appendChild(needDownloadGroup);

  // 이전 선택 복원, 없으면 large-v3-turbo → medium 순으로 기본 선택
  if (previousValue && ids.includes(previousValue)) {
    modelSelect.value = previousValue;
  } else if (availableModels['large-v3-turbo']) {
    modelSelect.value = 'large-v3-turbo';
  } else if (availableModels['medium']) {
    modelSelect.value = 'medium';
  }

  // Update status message (localized) (상태 메시지 업데이트, 현지화)
  const availableCount = Object.keys(availableModels).filter((k) => availableModels[k]).length;
  const countEl = document.getElementById('modelInstalledCount');
  if (countEl) countEl.textContent = String(availableCount);
  if (modelStatus) {
    const base = I18N[currentUiLang].modelStatusText(availableCount);
    const manageLabel = I18N[currentUiLang].modelManageHint || 'Pre-download in Model Manager';
    setSafeHtml(modelStatus, `${base} <a href="#" id="openModelsLink" class="inline-link">${manageLabel} →</a>`);
    const openLink = document.getElementById('openModelsLink');
    if (openLink)
      openLink.addEventListener('click', (e) => {
        e.preventDefault();
        if (typeof setView === 'function') setView('models');
      });
  }

  // 모델 요구사항 표시 초기화 및 이벤트 리스너
  updateModelRequirements(modelSelect.value);
  modelSelect.onchange = (e) => {
    updateModelRequirements(e.target.value);
    updateSyncModelUI();
  };

  // 모델 목록을 다시 만들면 선택이 바뀥 수 있으므로 싱크 모델 UI 재적용
  updateSyncModelUI();
  refreshSettingsModelRows();
}

// Output folder: "Back to the source folder" only when another folder is set (the empty field already says "same
// folder as the source"); the policy gets one line on what it does.
function syncOutputControls() {
  const d = I18N[currentUiLang] || I18N.ko;
  const dir = document.getElementById('outputDirectory');
  const reset = document.getElementById('resetOutputDirectory');
  if (dir && reset) reset.hidden = !dir.value;
  const policy = document.getElementById('outputPolicy')?.value;
  const help = document.getElementById('outputPolicyHelp');
  if (help) help.textContent = (d.outputPolicyHelp && d.outputPolicyHelp[policy]) || '';
}

// Settings > Speech and Translation: the model in use and whether it is on this PC. Choosing happens on the Models
// page, the same cards as the first-run setup; the selects behind these rows keep the stored choice.
let _settingsModelRowsWired = false;
// "Reduce repeated and made-up lines" works on Whisper (whisper.cpp -mc 0 and VAD, the Sync engine's VAD). Cohere runs
// without it by design (it hears quiet speech the VAD would drop and does not invent lines on music), so the switch is
// greyed out there and says why.
function syncCleanupForModel() {
  const d = I18N[currentUiLang] || I18N.ko;
  const cohere = /^cohere/.test(document.getElementById('modelSelect')?.value || '');
  const box = document.getElementById('reduceRepetitionCheckbox');
  const help = document.getElementById('reduceRepetitionDesc');
  if (box) box.disabled = cohere;
  box?.closest('.row')?.classList.toggle('is-off', cohere);
  if (help) help.textContent = cohere ? d.reduceRepetitionCohere : d.reduceRepetitionDesc;
}

async function refreshSettingsModelRows() {
  syncCleanupForModel();
  const d = I18N[currentUiLang] || I18N.ko;
  const speechSelect = document.getElementById('modelSelect');
  const localSelect = document.getElementById('localModelSelect');
  if (!_settingsModelRowsWired && speechSelect && localSelect) {
    _settingsModelRowsWired = true;
    speechSelect.addEventListener('change', () => refreshSettingsModelRows());
    localSelect.addEventListener('change', () => refreshSettingsModelRows());
  }
  const catalog = typeof MODEL_CATALOG !== 'undefined' ? MODEL_CATALOG : [];
  const state = (installed) => (installed ? d.modelStateInstalled : d.modelStateNotYet);
  const speechValue = speechSelect?.value || '';
  const speech = catalog.find(
    (m) => m.category === 'asr' && (m.whisperKey === speechValue || m.id === `whisper-${speechValue}`)
  );
  const speechInstalled = !!availableModels?.[speechValue];
  const speechName = speech ? _modelDisplayName(d, speech) : speechValue || '-';
  const notChosen = !speechInstalled && localStorage.getItem('speechNotChosen') === '1';
  const speechEl = document.getElementById('settingsSpeechModel');
  if (speechEl) speechEl.textContent = notChosen ? d.modelNotChosen : speechName;
  const speechState = document.getElementById('settingsSpeechModelState');
  if (speechState)
    speechState.textContent = notChosen
      ? `${d.modelRecommendedMark}: ${speechName}`
      : speechValue
        ? state(speechInstalled)
        : '';
  const local = catalog.find((m) => m.hyId && m.hyId === localSelect?.value);
  const localEl = document.getElementById('settingsLocalModel');
  if (localEl) localEl.textContent = local ? _modelDisplayName(d, local) : '-';
  const localState = document.getElementById('settingsLocalModelState');
  if (localState && local) {
    let installed = false;
    try {
      const r = await window.electronAPI.localModelStatus(local.hyId);
      installed = !!(r?.installed || r?.exists);
    } catch (_e) {
      /* shown as not downloaded */
    }
    localState.textContent = state(installed);
  }
}

// 모델별 시스템 요구사항 표시
function updateModelRequirements(modelId) {
  const requirementsEl = document.getElementById('modelRequirements');
  if (!requirementsEl) return;

  // whisper.cpp uses GGML quantization - requires much less VRAM than PyTorch (~10GB)
  // Source: https://github.com/ggerganov/whisper.cpp
  // Tested: large-v3 works on 6GB VRAM GPU
  const requirements = {
    tiny: { vram: '~1GB', ram: '~1GB', speed: 'extreme' },
    base: { vram: '~1GB', ram: '~1GB', speed: 'veryFast' },
    small: { vram: '~1GB', ram: '~2GB', speed: 'fast' },
    medium: { vram: '~2GB', ram: '~3GB', speed: 'medium' },
    'large-v3': { vram: '~4GB', ram: '~5GB', speed: 'slow' },
    'large-v3-turbo': { vram: '~2GB', ram: '~3GB', speed: 'fast' },
    'large-v2-sync': { vram: '~4.5GB', ram: '~5GB', speed: 'verySlow' },
    'large-v2-sync-lite': { vram: '~3GB', ram: '~4GB', speed: 'slow' },
    'cohere-2': { vram: '~3GB', ram: '~2GB', speed: 'fast' },
    'cohere-2-nano': { vram: '~1GB', ram: '~1GB', speed: 'veryFast' },
  };

  const req = requirements[modelId];
  if (!req) {
    requirementsEl.textContent = '';
    return;
  }

  const speedLabel = ((I18N[currentUiLang] || I18N.en).modelSpeed || {})[req.speed] || req.speed;
  const texts = {
    ko: `GPU: ${req.vram} VRAM / CPU: ${req.ram} RAM / 속도: ${speedLabel}`,
    en: `GPU: ${req.vram} VRAM / CPU: ${req.ram} RAM / Speed: ${speedLabel}`,
    ja: `GPU: ${req.vram} VRAM / CPU: ${req.ram} RAM / 速度: ${speedLabel}`,
    zh: `GPU: ${req.vram} VRAM / CPU: ${req.ram} RAM / 速度: ${speedLabel}`,
    pl: `GPU: ${req.vram} VRAM / CPU: ${req.ram} RAM / Prędkość: ${speedLabel}`,
  };

  const reqText = texts[currentUiLang] || texts.en;
  // 모델 상세 설명(select 드롭다운 잘림 피해 이리로 옮긴 것). select 아래에 풀로 표시.
  const descMap = I18N[currentUiLang].modelSelectDescs || {};
  const descText = descMap[modelId] || '';
  const descHtml = descText ? `<span class="model-req-desc">${descText}</span><br>` : '';

  const isInstalled = !!(typeof availableModels !== 'undefined' && availableModels && availableModels[modelId]);
  if (isInstalled) {
    setSafeHtml(requirementsEl, `${descHtml}${reqText}`);
    requirementsEl.classList.remove('need-download');
  } else {
    const warn = {
      ko: '설치 필요 — 시작 시 자동 다운로드되거나, 모델 관리에서 미리 받을 수 있습니다.',
      en: 'Not installed — will auto-download on start, or fetch ahead in Model Manager.',
      ja: '未インストール — 開始時に自動ダウンロード、またはモデル管理で事前取得できます。',
      zh: '未安装 — 启动时自动下载，或在模型管理中预先下载。',
      pl: 'Nie zainstalowano — pobierze się automatycznie lub możesz pobrać wcześniej w Menedżerze modeli.',
    };
    setSafeHtml(
      requirementsEl,
      `${descHtml}${reqText}<br><span class="need-download-msg">${warn[currentUiLang] || warn.en}</span>`
    );
    requirementsEl.classList.add('need-download');
  }
}

// UI 언어 드롭다운 연동 (설정 저장 포함)
function initUiLanguageDropdown() {
  const sel = document.getElementById('uiLanguageSelect');
  if (!sel) return;

  const apply = (lang) => {
    applyI18n(lang);
    try {
      localStorage.setItem('uiLang', lang);
    } catch (_e) {
      /* ignore */
    }
  };
  const validLangs = ['ko', 'en', 'ja', 'zh', 'pl'];

  // 저장된 설정 읽기 전에 기본 적용해 옵션 라벨이 빈 칸으로 표시되는 깜박임 방지
  sel.value = currentUiLang || 'ko';
  apply(currentUiLang || 'ko');

  // 저장된 언어 설정 불러오기 (config 파일에서)
  window.electronAPI
    .loadApiKeys()
    .then((res) => {
      if (res && res.success && res.keys && res.keys.uiLanguage) {
        const savedLang = res.keys.uiLanguage;
        if (validLangs.includes(savedLang)) {
          sel.value = savedLang;
          apply(savedLang);
        }
      }
    })
    .catch(() => {
      apply(sel.value || 'ko');
    });

  // 언어 변경 시 저장 (config 파일에)
  sel.addEventListener('change', async () => {
    const newLang = sel.value;
    apply(newLang);
    try {
      await window.electronAPI.saveApiKeys({ uiLanguage: newLang });
    } catch (e) {
      console.warn('[UI Language] Failed to save language preference:', e);
    }
  });
}

// 번역 설정 초기화 (번역 안함일 때 대상 언어 숨김)
function initTranslationSelect() {
  const translationSelect = document.getElementById('translationSelect');
  const targetLanguageGroup = document.getElementById('targetLanguageGroup');
  const translationStatus = document.getElementById('translationStatus');
  const targetLanguageList = document.getElementById('targetLanguageList');
  if (!translationSelect || !targetLanguageGroup) return;
  const update = () => {
    const method = translationSelect.value;
    // Translation off: the target languages stay in view, greyed out; the method is chosen in the Engine group.
    const off = method === 'none';
    targetLanguageGroup.classList.toggle('is-off', off);
    const trigger = document.getElementById('langMsTrigger');
    if (trigger) trigger.disabled = off;
    if (off) closeLangPanel();
    if (off) {
      if (translationStatus) setStatusMarkup(translationStatus, I18N[currentUiLang].translationDisabledHtml);
    } else {
      if (translationStatus) {
        // 선택한 번역 방법에 따라 다른 메시지 표시
        if (method === 'mymemory') {
          setStatusMarkup(translationStatus, I18N[currentUiLang].translationEnabledHtml);
        } else if (method === 'deepl') {
          setStatusMarkup(translationStatus, I18N[currentUiLang].translationDeeplHtml);
        } else if (method === 'chatgpt') {
          setStatusMarkup(translationStatus, I18N[currentUiLang].translationChatgptHtml);
        } else if (method === 'gemini') {
          setStatusMarkup(translationStatus, I18N[currentUiLang].translationGeminiHtml);
        } else if (method === 'claude') {
          setStatusMarkup(translationStatus, I18N[currentUiLang].translationClaudeHtml);
        } else if (method === 'local') {
          // The install status sits under the local model row, not under the engine row.
          setStatusMarkup(translationStatus, '');
          updateLocalModelStatus();
        } else {
          setStatusMarkup(translationStatus, I18N[currentUiLang].translationEnabledHtml);
        }
      }
    }
    // Per-method unsupported target languages
    // DeepL: 페르시아어 미지원
    const unsupportedByMethod = {
      deepl: ['fa'],
    };
    if (targetLanguageList) {
      const unsupported = new Set(unsupportedByMethod[method] || []);
      let unticked = false;
      targetLanguageList.querySelectorAll('.lang-check').forEach((lab) => {
        const cb = lab.querySelector('input');
        if (!cb) return;
        const isUnsupported = unsupported.has(cb.value);
        cb.disabled = isUnsupported;
        lab.style.display = isUnsupported ? 'none' : '';
        if (isUnsupported && cb.checked) unticked = true;
        if (isUnsupported) cb.checked = false; // 미지원 언어는 자동 선택 해제
      });
      // 자동으로 해제한 언어가 저장된 목록에 남지 않게 한다.
      if (unticked) saveTargetLangs();
      const note = document.getElementById('targetLangNote');
      if (note) {
        // 엔진별 미지원 언어 안내는 locales/*.json 의 engineSupportNote 로 이동.
        const localized = I18N[currentUiLang].engineSupportNote || I18N.en.engineSupportNote;
        // 다국어 체크박스 모드: 해당 엔진이 미지원 언어(숨김)를 가질 때 안내를 표시.
        if (method === 'deepl') {
          note.textContent = localized.deepl;
          note.dataset.methodOverride = '1';
        } else {
          note.textContent = '';
          delete note.dataset.methodOverride;
        }
      }
    }
    // 미지원 언어 자동 해제가 있을 수 있으므로 요약 갱신
    updateLangSummary();
  };
  translationSelect.addEventListener('change', () => {
    update();
    // 혼합 모드 경고 업데이트 (SRT 스킵 예고)
    if (typeof updateUIMode === 'function') {
      updateUIMode();
    }
    // Local 선택 시 모델 서브-셀렉트 표시/갱신
    if (typeof updateLocalModelStatus === 'function') {
      updateLocalModelStatus();
    }
  });

  // Local 모델 서브-셀렉트 변경 시 상태/사양 갱신
  const localModelSelect = document.getElementById('localModelSelect');
  if (localModelSelect) {
    localModelSelect.addEventListener('change', () => {
      if (typeof updateLocalModelStatus === 'function') {
        updateLocalModelStatus();
      }
      // 설정 자동 저장
      try {
        window.electronAPI.saveApiKeys({ localModelId: localModelSelect.value });
      } catch (_e) {
        /* ignore */
      }
    });
  }
  const localProcessingSelect = document.getElementById('localProcessingSelect');
  localProcessingSelect?.addEventListener('change', () => {
    window.electronAPI.saveApiKeys({ localProcessingMode: localProcessingSelect.value }).catch((error) => {
      console.error('[Settings] Failed to save local processing mode:', error.message);
    });
  });
  // 다국어 체크박스: 패널 토글 배선 + 저장된 선택 복원 + 변경 시 저장·요약 갱신
  initLangMultiSelect();
  restoreTargetLangs();
  if (targetLanguageList) {
    targetLanguageList.addEventListener('change', () => {
      saveTargetLangs();
      updateLangSummary();
    });
  }
  update();
}

// 저장된 설정 불러오기 (앱 시작 시)
async function loadSavedSettings() {
  try {
    const res = await window.electronAPI.loadApiKeys();
    if (!res || !res.success || !res.keys) return;

    const keys = res.keys;

    // 모델 선택
    if (keys.selectedModel) {
      const modelSelect = document.getElementById('modelSelect');
      if (modelSelect) {
        // 옵션이 존재하는지 확인
        const optionExists = Array.from(modelSelect.options).some((opt) => opt.value === keys.selectedModel);
        if (optionExists) {
          modelSelect.value = keys.selectedModel;
          // 모델 요구사항 표시 업데이트
          if (typeof updateModelRequirements === 'function') {
            updateModelRequirements(keys.selectedModel);
          }
        }
      }
    }

    // 음성 언어 선택
    if (keys.selectedLanguage) {
      const languageSelect = document.getElementById('languageSelect');
      if (languageSelect) {
        languageSelect.value = keys.selectedLanguage;
      }
    }

    // 처리 장치 선택
    if (keys.selectedDevice) {
      const deviceSelect = document.getElementById('deviceSelect');
      _savedDevice = keys.selectedDevice;
      if (deviceSelect && deviceSelect.querySelector(`option[value="${keys.selectedDevice}"]`)) {
        deviceSelect.value = keys.selectedDevice;
        syncLocalDevice();
      }
    }

    // 번역 엔진 선택
    if (keys.selectedTranslation) {
      const translationSelect = document.getElementById('translationSelect');
      if (translationSelect) {
        const saved = keys.selectedTranslation;
        const optionExists = Array.from(translationSelect.options).some((opt) => opt.value === saved);
        if (optionExists) {
          translationSelect.value = saved;
        }
        translationSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    // Local 모델 항목 복원
    if (keys.localModelId) {
      const localSel = document.getElementById('localModelSelect');
      if (localSel && Array.from(localSel.options).some((o) => o.value === keys.localModelId)) {
        localSel.value = keys.localModelId;
      }
    }

    const localProcessingSelect = document.getElementById('localProcessingSelect');
    if (localProcessingSelect) {
      localProcessingSelect.value = keys.localProcessingMode === 'auto' ? 'auto' : 'sequential';
    }
    if (typeof syncLocalProcessingNote === 'function') syncLocalProcessingNote();
    if (typeof renderEngineCard === 'function') renderEngineCard();
  } catch (error) {
    console.error('[Settings] Failed to load saved settings:', error.message);
  }
}

// 설정 자동 저장 (select 변경 시)
async function autoSaveSettings() {
  try {
    // Main merges this patch with the latest config; a stale full snapshot can overwrite newer changes.
    const keys = {};

    // 현재 선택값 저장
    const modelSelect = document.getElementById('modelSelect');
    const languageSelect = document.getElementById('languageSelect');
    const deviceSelect = document.getElementById('deviceSelect');
    const translationSelect = document.getElementById('translationSelect');
    const uiLanguageSelect = document.getElementById('uiLanguageSelect');

    if (modelSelect) keys.selectedModel = modelSelect.value;
    if (languageSelect) keys.selectedLanguage = languageSelect.value;
    if (deviceSelect) keys.selectedDevice = deviceSelect.value;
    if (translationSelect) keys.selectedTranslation = translationSelect.value;
    if (uiLanguageSelect) keys.uiLanguage = uiLanguageSelect.value;

    await window.electronAPI.saveApiKeys(keys);
  } catch (error) {
    console.error('[Settings] Auto-save failed:', error.message);
  }
}

// 설정 변경 이벤트 연결
function initSettingsAutoSave() {
  const selects = ['modelSelect', 'languageSelect', 'deviceSelect', 'translationSelect'];

  selects.forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('change', () => {
        autoSaveSettings();
      });
    }
  });
}

// ===== Settings view 초기화 =====
// pi-lens-ignore: no-unused-vars
function initSettingsView() {
  // 진입점은 사이드바의 설정 버튼과 Ctrl+, 이다.
  const settingsBtn = document.getElementById('navSettingsBtn');
  const settingsModal = document.getElementById('viewSettings');
  const closeSettingsBtn = document.getElementById('closeSettingsBtn');
  const saveSettingsBtn = document.getElementById('saveSettingsBtn');

  // Sound settings elements
  const soundEnabledCheckbox = document.getElementById('soundEnabledCheckbox');
  const soundVolumeSlider = document.getElementById('soundVolumeSliderModal');
  const soundVolumeValue = document.getElementById('soundVolumeValueModal');
  const soundTestBtn = document.getElementById('soundTestBtnModal');
  const soundVolumeRow = document.getElementById('soundVolumeRow');

  if (!settingsBtn || !settingsModal) return;

  // 초기 상태 설정
  soundEnabledCheckbox.checked = !soundMuted;
  soundVolumeSlider.value = Math.round(soundVolume * 100);
  soundVolumeValue.textContent = `${Math.round(soundVolume * 100)}%`;
  updateVolumeRowState();

  settingsBtn.addEventListener('click', () => {
    if (isSettingsViewOpen()) requestHideSettingsView();
    else showSettingsView();
  });

  initNavigation();

  // History clear
  const clearHistoryBtn = document.getElementById('clearHistoryBtn');
  if (clearHistoryBtn) {
    clearHistoryBtn.addEventListener('click', async () => {
      const D = I18N[currentUiLang] || I18N.ko;
      if (!confirm(D.confirmClearHistory || 'Clear all history?')) return;
      // 먼저 렌더러 측 조기 제거 (UI 즉시 반영)
      try {
        localStorage.removeItem(HISTORY_KEY);
      } catch (_e) {}
      try {
        localStorage.removeItem('wst_history');
      } catch (_e) {}
      // IPC로 LevelDB 디스크 공간 안전 회수 — 실패 시 캐시를 유지해
      // 화면만 비어 보이고 재시작 시 기록이 부활하는 상태를 방지한다
      try {
        const res = await window.electronAPI?.secureClearHistory?.();
        if (res && res.success) {
          // 캐시도 함께 비운다 (안 비우면 목록 잔존 + 다음 저장 시 복원됨)
          _historyCache = [];
          _historyLoadedOnce = true;
          renderHistory();
        } else {
          console.error('[History] secureClearHistory failed:', res);
        }
      } catch (e) {
        console.error('[History] secureClearHistory error:', e);
      }
    });
  }
  // History search
  const historySearch = document.getElementById('historySearch');
  if (historySearch) {
    historySearch.addEventListener('input', () => renderHistory(historySearch.value));
  }
  // Models refresh
  const refreshModelsBtn = document.getElementById('refreshModelsBtn');
  if (refreshModelsBtn) {
    refreshModelsBtn.addEventListener('click', () => renderModels());
  }

  // API/provider 입력만 저장 버튼 대상이다. 사운드·정리 토글은 즉시 저장되므로
  // 닫기 경고 대상에서 제외한다. 동적으로 추가되는 custom provider도 위임으로 잡는다.
  const markApiSettingsDirty = (event) => {
    if (
      event.target.matches(
        '.provider-panel input, .provider-panel select, .provider-panel textarea, #translationPrompt'
      )
    ) {
      _settingsApiDirty = true;
      _settingsEditRevision++;
    }
  };
  settingsModal.addEventListener('input', markApiSettingsDirty);
  settingsModal.addEventListener('change', markApiSettingsDirty);

  // 설정 모달 닫기
  closeSettingsBtn.addEventListener('click', () => {
    requestHideSettingsView();
  });

  // ESC closes the settings page (a combo list that is open handles its own ESC first).
  settingsModal.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (document.querySelector('.combo-menu:not([hidden])')) {
      closeAllCombos();
      return;
    }
    if (e.target?.matches?.('input[type="search"]') && e.target.value) return;
    e.preventDefault();
    requestHideSettingsView();
  });

  // 알림음 토글
  soundEnabledCheckbox.addEventListener('change', () => {
    soundMuted = !soundEnabledCheckbox.checked;
    localStorage.setItem('soundMuted', soundMuted.toString());
    updateVolumeRowState();
  });

  // 볼륨 슬라이더 변경
  soundVolumeSlider.addEventListener('input', () => {
    const value = parseInt(soundVolumeSlider.value);
    soundVolume = value / 100;
    soundVolumeValue.textContent = `${value}%`;
    localStorage.setItem('soundVolume', soundVolume.toString());
  });

  // 테스트 버튼
  soundTestBtn.addEventListener('click', () => {
    // 테스트시 일시적으로 음소거 해제
    const wasMuted = soundMuted;
    soundMuted = false;
    playCompletionSound();
    soundMuted = wasMuted;
  });

  // 저장 버튼 (API 키 저장 + 설정 저장). 설정은 페이지라 저장해도 닫히지 않는다.
  saveSettingsBtn.addEventListener('click', async () => {
    const saveRevision = _settingsEditRevision;
    const saved = await saveApiKeys();
    showSaveFeedback(!!saved);
    if (!saved || saveRevision !== _settingsEditRevision) return;
    _settingsApiDirty = false;
    refreshSaveButton();
  });

  initProviderSettings();
  document.getElementById('chooseOutputDirectory').addEventListener('click', async () => {
    const result = await window.electronAPI.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
    if (!result.canceled && result.filePaths?.[0]) {
      localStorage.setItem('outputDirectory', result.filePaths[0]);
      document.getElementById('outputDirectory').value = result.filePaths[0];
      syncOutputControls();
    }
  });
  document.getElementById('resetOutputDirectory').addEventListener('click', () => {
    localStorage.removeItem('outputDirectory');
    document.getElementById('outputDirectory').value = '';
    syncOutputControls();
  });
  document.getElementById('outputPolicy').addEventListener('change', (event) => {
    localStorage.setItem('outputPolicy', event.target.value);
    syncOutputControls();
  });
  document.getElementById('copyDiagnostics').addEventListener('click', async () => {
    const d = I18N[currentUiLang];
    try {
      const diagnostics = await window.electronAPI.getDiagnostics();
      await navigator.clipboard.writeText(JSON.stringify(diagnostics, null, 2));
      showToast(d.diagnosticsCopied);
    } catch (_error) {
      showToast(d.diagnosticsFailed);
    }
  });

  // 문제 보고: the same redacted report a failed job offers, without an error, shown before anything is shared.
  document.getElementById('openReportSheet')?.addEventListener('click', () => {
    openReportSheet(null, { diagnosticsOnly: true });
  });
  document.getElementById('openAppDataFolder')?.addEventListener('click', async () => {
    try {
      const result = await window.electronAPI.openAppDataFolder();
      if (!result?.success) showToast(I18N[currentUiLang].errorLogOpenFailed);
    } catch (_error) {
      showToast(I18N[currentUiLang].errorLogOpenFailed);
    }
  });
  document.getElementById('openErrorLogLocation').addEventListener('click', async () => {
    const d = I18N[currentUiLang];
    try {
      const result = await window.electronAPI.openErrorLogLocation();
      if (!result?.success) showToast(d.errorLogOpenFailed);
      else if (!result.exists) showToast(d.errorLogMissing);
    } catch (_error) {
      showToast(d.errorLogOpenFailed);
    }
  });

  // 출력 정리(Output cleanup) 토글 — localStorage에 즉시 영구 저장
  const removeSpeakerTagsCheckbox = document.getElementById('removeSpeakerTagsCheckbox');
  if (removeSpeakerTagsCheckbox) {
    removeSpeakerTagsCheckbox.addEventListener('change', () => {
      localStorage.setItem('removeSpeakerTags', removeSpeakerTagsCheckbox.checked.toString());
    });
  }
  const removeSDHCheckbox = document.getElementById('removeSDHCheckbox');
  if (removeSDHCheckbox) {
    removeSDHCheckbox.addEventListener('change', () => {
      localStorage.setItem('removeSDH', removeSDHCheckbox.checked.toString());
    });
  }
  const reduceRepetitionCheckbox = document.getElementById('reduceRepetitionCheckbox');
  if (reduceRepetitionCheckbox) {
    reduceRepetitionCheckbox.addEventListener('change', () => {
      localStorage.setItem('reduceRepetition', reduceRepetitionCheckbox.checked.toString());
    });
  }
  const speakerDashesCheckbox = document.getElementById('speakerDashesCheckbox');
  if (speakerDashesCheckbox) {
    speakerDashesCheckbox.addEventListener('change', () => toggleSpeakerDashes(speakerDashesCheckbox));
  }
  window.electronAPI?.onWhisperModelProgress?.(({ modelName, percent, stage }) => {
    const status = document.getElementById('speakerDashesStatus');
    if (modelName !== 'speaker-diarization' || !status || !speakerDashesDownloading) return;
    const d = I18N[currentUiLang] || I18N.ko;
    status.textContent = (stage && d.downloadStage[stage]) || `${d.speakerDashesDownloading} ${percent}%`;
  });
  const autoRetryCheckbox = document.getElementById('autoRetryCheckbox');
  if (autoRetryCheckbox) {
    autoRetryCheckbox.addEventListener('change', () => {
      localStorage.setItem('autoRetryFailed', autoRetryCheckbox.checked.toString());
    });
  }
  // The main process reads these two at startup, so they live in the saved config, not localStorage.
  for (const [id, key] of [
    ['autoUpdateCheckbox', 'autoDownloadUpdates'],
    ['usageStatsCheckbox', 'usageStats'],
  ]) {
    const checkbox = document.getElementById(id);
    checkbox?.addEventListener('change', () => {
      window.electronAPI.saveApiKeys({ [key]: checkbox.checked }).catch((error) => {
        console.error(`[Settings] Failed to save ${key}:`, error.message);
      });
    });
  }

  function updateVolumeRowState() {
    if (soundMuted) {
      soundVolumeRow.classList.add('disabled');
    } else {
      soundVolumeRow.classList.remove('disabled');
    }
  }
}

// "Also save the original subtitles": on by default; off removes the original SRT after every translation succeeded.
function isSaveOriginalOn() {
  return localStorage.getItem('saveOriginalSubtitle') !== 'false';
}

// The inspector toggle and the Settings > Output switch show the same saved option.
function syncSaveOriginalControls() {
  const on = isSaveOriginalOn();
  // With translation off the original is the only output: the inspector box shows it checked and greyed out.
  const translating = (document.getElementById('translationSelect')?.value || 'none') !== 'none';
  const setting = document.getElementById('saveOriginalSetting');
  if (setting) setting.checked = on;
  const box = document.getElementById('saveOriginalCheck');
  if (box) {
    box.checked = translating ? on : true;
    box.disabled = !translating;
  }
  document.getElementById('inspSaveOriginalRow')?.classList.toggle('is-off', !translating);
}

function initSaveOriginal() {
  for (const id of ['saveOriginalCheck', 'saveOriginalSetting']) {
    document.getElementById(id)?.addEventListener('change', (event) => {
      localStorage.setItem('saveOriginalSubtitle', String(event.target.checked));
      syncSaveOriginalControls();
    });
  }
  document.getElementById('translationSelect')?.addEventListener('change', syncSaveOriginalControls);
  syncSaveOriginalControls();
}

// After a setup with the online-translator pick: Settings > Translation with a line asking for an engine (and a key).
// The line goes away once an engine is chosen.
function showEngineSetupHint() {
  const hint = document.getElementById('engineSetupHint');
  const select = document.getElementById('translationSelect');
  if (!hint || !select) return;
  hint.hidden = false;
  select.addEventListener('change', function hideOnEngine() {
    if (select.value === 'none') return;
    hint.hidden = true;
    select.removeEventListener('change', hideOnEngine);
  });
  showSettingsView('translation');
}

function getOutputOptions() {
  return {
    directory: localStorage.getItem('outputDirectory') || '',
    policy: localStorage.getItem('outputPolicy') || 'rename',
  };
}

function isSettingsViewOpen() {
  return document.getElementById('mainContainer')?.getAttribute('data-view') === 'settings';
}

function setProviderSettingsLoading(loading) {
  const modal = document.getElementById('viewSettings');
  if (!modal) return;
  modal.setAttribute('aria-busy', loading ? 'true' : 'false');
  modal
    .querySelectorAll(
      '.provider-panel input, .provider-panel select, .provider-panel textarea, .provider-panel button, #translationPrompt, #saveSettingsBtn'
    )
    .forEach((element) => {
      element.disabled = loading;
    });
}

function showSettingsLoadError(error, loadToken, _modal, retryLoad) {
  if (loadToken !== _settingsLoadToken || !isSettingsViewOpen()) return;
  const status = document.getElementById('apiKeyStatus');
  if (!status) return;
  const retryButton = document.createElement('button');
  retryButton.type = 'button';
  retryButton.className = 'btn-warning btn-sm';
  retryButton.textContent = (I18N[currentUiLang] || I18N.ko).btnRetry || 'Retry';
  retryButton.addEventListener('click', () => {
    if (loadToken === _settingsLoadToken && isSettingsViewOpen()) {
      showSettingsView(undefined, retryLoad);
    }
  });
  status.className = 'api-status error';
  status.replaceChildren(document.createTextNode(`Settings load failed: ${error.message || error} `), retryButton);
  status.style.display = 'block';
}

function requestHideSettingsView() {
  if (_settingsApiDirty) {
    const prompts = {
      ko: '저장하지 않은 API 및 공급자 설정이 있습니다. 변경사항을 버리고 닫을까요?',
      en: 'You have unsaved API and provider settings. Discard them and close?',
      ja: '保存していないAPI・プロバイダー設定があります。変更を破棄して閉じますか？',
      zh: 'API 和服务商设置尚未保存。要放弃更改并关闭吗？',
      pl: 'Masz niezapisane ustawienia API i dostawców. Odrzucić zmiany i zamknąć?',
    };
    if (!confirm(prompts[currentUiLang] || prompts.ko)) return false;
  }
  _settingsApiDirty = false;
  hideSettingsView();
  return true;
}

function showSettingsView(category, loadApiKeys = () => window.electronAPI.loadApiKeys()) {
  const modal = document.getElementById('viewSettings');
  if (modal) {
    _settingsApiDirty = false;
    setProviderSettingsLoading(true);
    const status = document.getElementById('apiKeyStatus');
    if (status) {
      status.replaceChildren();
      status.style.display = 'none';
    }
    // 포커스 복원용: 열기 직전 활성 요소 저장
    if (!isSettingsViewOpen()) _lastFocusedBeforeModal = document.activeElement || null;
    if (typeof openSettingsShell === 'function') openSettingsShell(category);
    // 모달이 열릴 때마다 현재 설정값 반영
    const soundEnabledCheckbox = document.getElementById('soundEnabledCheckbox');
    const soundVolumeSlider = document.getElementById('soundVolumeSliderModal');
    const soundVolumeValue = document.getElementById('soundVolumeValueModal');
    const soundVolumeRow = document.getElementById('soundVolumeRow');

    if (soundEnabledCheckbox) soundEnabledCheckbox.checked = !soundMuted;
    if (soundVolumeSlider) soundVolumeSlider.value = Math.round(soundVolume * 100);
    if (soundVolumeValue) soundVolumeValue.textContent = `${Math.round(soundVolume * 100)}%`;

    // 출력 정리 토글 현재값 반영
    const removeSpeakerTagsCheckbox = document.getElementById('removeSpeakerTagsCheckbox');
    if (removeSpeakerTagsCheckbox)
      removeSpeakerTagsCheckbox.checked = localStorage.getItem('removeSpeakerTags') === 'true';
    const removeSDHCheckbox = document.getElementById('removeSDHCheckbox');
    if (removeSDHCheckbox) removeSDHCheckbox.checked = localStorage.getItem('removeSDH') === 'true';
    const reduceRepetitionCheckbox = document.getElementById('reduceRepetitionCheckbox');
    if (reduceRepetitionCheckbox)
      reduceRepetitionCheckbox.checked = localStorage.getItem('reduceRepetition') !== 'false';
    refreshSpeakerDashesSetting();
    updateSyncModelUI();
    const outputOptions = getOutputOptions();
    document.getElementById('outputDirectory').value = outputOptions.directory;
    document.getElementById('outputPolicy').value = outputOptions.policy;
    syncOutputControls();
    syncSaveOriginalControls();
    const autoRetryCheckbox = document.getElementById('autoRetryCheckbox');
    if (autoRetryCheckbox) autoRetryCheckbox.checked = localStorage.getItem('autoRetryFailed') === 'true';
    if (soundVolumeRow) {
      if (soundMuted) {
        soundVolumeRow.classList.add('disabled');
      } else {
        soundVolumeRow.classList.remove('disabled');
      }
    }
    // 히스토리 토글 반영
    const historyChk = document.getElementById('historyEnabledCheckbox');
    if (historyChk) {
      historyChk.checked = isHistoryEnabled();
      if (!historyChk._wstBound) {
        historyChk._wstBound = true;
        historyChk.addEventListener('change', () => {
          setHistoryEnabled(historyChk.checked);
        });
      }
    }
  }
  // API 키 · 공급자 설정 로드. 입력은 로드가 끝날 때까지만 잠가 늦게 도착한
  // IPC 응답이 사용자가 먼저 입력한 값을 덮어쓰는 경쟁을 없앤다.
  const loadToken = ++_settingsLoadToken;
  try {
    loadApiKeys()
      .then(async (res) => {
        if (loadToken !== _settingsLoadToken || !isSettingsViewOpen()) return;
        if (res && res.success && res.keys) {
          cachedApiConfig = res.keys;
          // 기본 프롬프트를 미리 받아 둔다 — 저장 시 기본값과 같으면 비워 저장해 향후 기본값 개선을 따라가게 한다.
          try {
            const defaultsRes = await window.electronAPI.getProviderDefaults();
            if (defaultsRes?.success) {
              cachedDefaultPrompt = defaultsRes.defaults.prompts.translationPrompt;
              cachedModelPresets = defaultsRes.defaults.modelPresets || {};
            }
          } catch (_) {}
          if (loadToken !== _settingsLoadToken || !isSettingsViewOpen()) return;
          const setValue = (id, value) => {
            const el = document.getElementById(id);
            if (el) el.value = value || '';
          };
          setValue('deeplApiKey', res.keys.deepl);
          setValue('openaiApiKey', res.keys.openai);
          setValue('openaiModel', res.keys.openaiModel);

          setValue('openaiBaseUrl', res.keys.openaiBaseUrl);
          setValue('geminiApiKey', res.keys.gemini);
          setValue('geminiModel', res.keys.geminiModel);
          setValue('geminiBaseUrl', res.keys.geminiBaseUrl);
          setValue('claudeApiKey', res.keys.claude);
          setValue('claudeModel', res.keys.claudeModel);
          setValue('claudeBaseUrl', res.keys.claudeBaseUrl);
          // 저장된 값이 없으면 기본 프롬프트를 보여 준다 (적용은 동일).
          setValue('translationPrompt', res.keys.translationPrompt || cachedDefaultPrompt);
          document.getElementById('autoUpdateCheckbox').checked = res.keys.autoDownloadUpdates !== false;
          document.getElementById('usageStatsCheckbox').checked = res.keys.usageStats !== false;
          renderCustomProviders(res.keys.customProviders || []);
          updateProviderTabBadges();
          // 알려진 모델 목록을 채워 키 없이도 드롭다운에서 고를 수 있게 한다.
          fillModelPresets();
          setProviderSettingsLoading(false);
        } else {
          throw new Error(res?.error || 'Settings load returned no configuration');
        }
      })
      .catch((error) => {
        console.error('[Settings] Failed to load API settings:', error);
        showSettingsLoadError(error, loadToken, modal, loadApiKeys);
      });
  } catch (error) {
    console.error('[Settings] Failed to start API settings load:', error);
    showSettingsLoadError(error, loadToken, modal, loadApiKeys);
  }
}

function hideSettingsView() {
  const modal = document.getElementById('viewSettings');
  _settingsLoadToken++;
  closeAllCombos();
  setProviderSettingsLoading(false);
  if (modal) {
    if (typeof closeSettingsShell === 'function') closeSettingsShell();
    // 모달을 열었던 요소로 포커스 복원 (키보드 사용자 컨텍스트 유지)
    const prev = _lastFocusedBeforeModal;
    _lastFocusedBeforeModal = null;
    if (prev && typeof prev.focus === 'function') {
      try {
        prev.focus();
      } catch (_e) {}
    }
    // 상태 메시지 초기화
    const status = document.getElementById('apiKeyStatus');
    if (status) status.style.display = 'none';
  }
}

// initApp은 첫 번째 DOMContentLoaded에서 호출됨

// 오디오 data URL 캐시 (한 번만 로드)
let cachedAudioDataUrl = null;

async function playCompletionSound() {
  // 음소거 상태면 재생 안 함
  if (soundMuted || soundVolume <= 0) {
    return;
  }

  try {
    // base64 data URL 가져오기 (캐시 사용)
    if (!cachedAudioDataUrl) {
      cachedAudioDataUrl = await window.electronAPI.getAudioData('nya.wav');
    }

    if (cachedAudioDataUrl) {
      const audio = new Audio(cachedAudioDataUrl);
      audio.volume = soundVolume;

      // data URL은 즉시 로드되므로 canplaythrough를 무한정 기다리지 않는다.
      // (일부 Electron/Chromium에서 data URL의 canplaythrough가 안 떠 await가 멈추면
      //  소리가 영영 안 났다.) 준비되면 바로, 안 떠도 최대 300ms 후 그냥 재생한다.
      await new Promise((resolve) => {
        let done = false;
        const go = () => {
          if (!done) {
            done = true;
            resolve();
          }
        };
        audio.oncanplaythrough = go;
        audio.onerror = go; // 에러여도 play()를 시도(아래서 잡힘)
        if (audio.readyState >= 3) go();
        setTimeout(go, 300);
        audio.load();
      });

      await audio.play();
      return;
    } else {
      console.warn('[Audio] No audio data available, using fallback');
    }
  } catch (error) {
    console.warn('[Audio] WAV file failed:', error.message);
    // packaged build has devTools off, so surface the reason in the on-screen log too.
    try {
      if (typeof addOutput === 'function') addOutput(`[sound] completion sound failed: ${error.message}\n`);
    } catch (_) {}
    // fallback: short 3-note WebAudio beep
  }
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    // long-running/backgrounded jobs can leave the context suspended; resume first.
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch (_) {}
    }
    const now = ctx.currentTime;
    const sequence = [
      { freq: 880, dur: 0.12 },
      { freq: 1320, dur: 0.12 },
      { freq: 1760, dur: 0.18 },
    ];
    let t = now;
    const volumeMultiplier = soundVolume * 0.25; // WebAudio는 더 조용하게
    sequence.forEach(({ freq, dur }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(volumeMultiplier, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
      t += dur + 0.03;
    });
  } catch (_) {
    /* ignore */
  }
}

// ---- Settings > Translation: processing note, current-engine card, save feedback ----
const ONLINE_ENGINE_NAMES = { deepl: 'DeepL', chatgpt: 'OpenAI', gemini: 'Gemini', claude: 'Claude' };

// "Run several subtitles in parallel" is an experiment of the automatic mode only.
function syncLocalProcessingNote() {
  const select = document.getElementById('localProcessingSelect');
  const note = document.getElementById('localProcessingNote');
  if (select && note) note.hidden = select.value !== 'auto';
}

// What the chosen engine means for the user: local (on this PC, no internet) or online (who receives the text).
function renderEngineCard() {
  const section = document.getElementById('engineCardSection');
  const select = document.getElementById('translationSelect');
  if (!section || !select) return;
  const d = I18N[currentUiLang] || I18N.ko;
  const method = select.value;
  // Local translation: the model row above already says which model runs on this PC.
  section.hidden = method === 'none' || method === 'local';
  if (section.hidden) return;
  const card = document.getElementById('engineCard');
  const art = document.getElementById('engineCardArt');
  const online = method !== 'local';
  card.dataset.kind = online ? 'online' : 'local';
  const custom = method.startsWith('custom:')
    ? (cachedApiConfig.customProviders || []).find((p) => `custom:${p.id}` === method)
    : null;
  const provider = custom ? custom.name || 'Custom' : method === 'mymemory' ? 'MyMemory' : ONLINE_ENGINE_NAMES[method];
  const model = TR_METHOD_MODEL_FIELDS[method] ? cachedApiConfig[TR_METHOD_MODEL_FIELDS[method]] : custom?.model || '';
  art.replaceChildren();
  if (online) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon icon-20');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-cloud');
    svg.appendChild(use);
    art.appendChild(svg);
  } else {
    art.appendChild(wispyElement('idle', 'wispy-xs'));
  }
  const localName = (document.getElementById('localModelSelect')?.selectedOptions[0]?.textContent || 'Hy-MT3').replace(
    /\s*[·,、，(（].*$/,
    ''
  );
  document.getElementById('engineCardTitle').textContent = online
    ? `${provider}${model ? `, ${model}` : ''}`
    : localName;
  document.getElementById('engineCardLine').textContent = !online
    ? d.engineCardLocal
    : method === 'mymemory'
      ? d.engineCardOnlineFree
      : d.engineCardOnline;
  document.getElementById('engineCardNote').textContent = online ? d.engineCardSends(provider) : '';
}

let _saveFeedbackTimer = null;
function showSaveFeedback(ok) {
  const el = document.getElementById('saveFeedback');
  if (!el) return;
  const d = I18N[currentUiLang] || I18N.ko;
  el.textContent = ok ? d.saveFeedbackSaved : d.saveFeedbackFailed;
  el.dataset.state = ok ? 'saved' : 'error';
  el.classList.add('is-visible');
  clearTimeout(_saveFeedbackTimer);
  if (ok) _saveFeedbackTimer = setTimeout(() => el.classList.remove('is-visible'), 2600);
}

// Save is only offered when something changed.
function refreshSaveButton() {
  const button = document.getElementById('saveSettingsBtn');
  if (button) button.disabled = !_settingsApiDirty;
}

function initTranslationPageFeedback() {
  ['localProcessingSelect', 'translationSelect', 'localModelSelect'].forEach((id) =>
    document.getElementById(id)?.addEventListener('change', () => {
      syncLocalProcessingNote();
      renderEngineCard();
    })
  );
  const pane = document.getElementById('settingsPane');
  ['input', 'change', 'click'].forEach((type) =>
    pane?.addEventListener(type, () => setTimeout(refreshSaveButton, 0), true)
  );
  syncLocalProcessingNote();
  renderEngineCard();
  refreshSaveButton();
}

// Settings > About: the real app data folder (settings, models, history), its size, and where the speech models are
// when they live outside it.
async function updateAppDataInfo() {
  const pathEl = document.getElementById('appDataPath');
  const metaEl = document.getElementById('appDataMeta');
  if (!pathEl || !metaEl || !window.electronAPI?.getAppDataInfo) return;
  let info = null;
  try {
    info = await window.electronAPI.getAppDataInfo();
  } catch (_error) {
    /* the row keeps its plain line */
  }
  if (!info) return;
  const d = I18N[currentUiLang] || I18N.ko;
  pathEl.textContent = info.dir;
  const gb = info.bytes / 1024 ** 3;
  const size = gb >= 0.1 ? `${gb.toFixed(1)} GB` : `${Math.max(1, Math.round(info.bytes / 1024 ** 2))} MB`;
  const lines = [String(d.appDataSize || '{size}').replace('{size}', size)];
  if (info.portable && d.appDataPortable) lines.push(d.appDataPortable);
  if (info.modelsDir && d.appDataModelsElsewhere)
    lines.push(d.appDataModelsElsewhere.replace('{path}', info.modelsDir));
  metaEl.textContent = lines.join(', ');
}
