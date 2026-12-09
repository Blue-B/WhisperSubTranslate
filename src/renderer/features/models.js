// ── Local Hy-MT Model UI ─────────────────────────────────────────────────────
let _localDownloading = false;
let _localModelList = null; // 캐시

function getSelectedLocalModelId() {
  const sel = document.getElementById('localModelSelect');
  return sel?.value || 'mt3-1.8b';
}

async function rebuildLocalModelSelect() {
  const sel = document.getElementById('localModelSelect');
  if (!sel) return;
  if (!_localModelList && window.electronAPI?.localModelList) {
    try {
      _localModelList = await window.electronAPI.localModelList();
    } catch (_e) {
      _localModelList = [];
    }
  }
  const d = I18N[currentUiLang] || I18N.ko;
  const labels = {
    'mt3-1.8b': d.localModelMt3_18bLabel,
    'mt3-1.8b-q8': d.localModelMt3_18bQ8Label,
    'mt3-7b-q4': d.localModelMt3_7bQ4Label,
    'mt3-7b-q6': d.localModelMt3_7bQ6Label,
    'mt3-7b-q8': d.localModelMt3_7bQ8Label,
    'mt3-30b-iq2': d.localModelMt3_30bIq2Label,
    'mt3-30b-q4': d.localModelMt3_30bQ4Label,
    'mt3-30b-q8': d.localModelMt3_30bQ8Label,
  };
  Array.from(sel.options).forEach((opt) => {
    const meta = (_localModelList || []).find((m) => m.id === opt.value);
    if (!meta) return;
    const installed = meta.installed ? `, ${d.modelInstalled || 'Installed'}` : '';
    const sizeGb = (meta.sizeBytes / 1024 / 1024 / 1024).toFixed(1);
    opt.textContent = (labels[opt.value] || meta.displayName) + ` (${sizeGb} GB${installed})`;
  });
}

function renderLocalModelRequirements(modelId) {
  const el = document.getElementById('localModelRequirements');
  if (!el) return;
  const meta = (_localModelList || []).find((m) => m.id === modelId);
  if (!meta) {
    el.textContent = '';
    return;
  }
  const d = I18N[currentUiLang] || I18N.ko;
  const r = meta.requirements || {};
  const label = d.localReqLabel || 'Recommended';
  const speedKey = r.speed && r.speed.includes('빠') ? 'fast' : r.speed && r.speed.includes('느') ? 'slow' : 'normal';
  const speedMap = {
    ko: { fast: '빠름', slow: '느림 (고품질)', normal: '보통' },
    en: { fast: 'Fast', slow: 'Slow (high quality)', normal: 'Normal' },
    ja: { fast: '高速', slow: '低速（高品質）', normal: '通常' },
    zh: { fast: '快速', slow: '较慢（高品质）', normal: '普通' },
    pl: { fast: 'Szybko', slow: 'Wolno (wysoka jakość)', normal: 'Normalnie' },
  };
  const speed = (speedMap[currentUiLang] || speedMap.en)[speedKey];
  setSafeHtml(el, `<span>${label}: VRAM ${r.vram} / RAM ${r.ram}, ${speed}</span>`);
}

// The localized warning shown before a download when this PC is short for the model, '' otherwise. Same verdict as
// the Models page (usable video memory first, then RAM).
async function localModelFitWarning(modelId) {
  let fit;
  try {
    fit = await window.electronAPI.localModelFit(modelId);
  } catch (_e) {
    return '';
  }
  const d = I18N[currentUiLang] || I18N.ko;
  const entry = MODEL_CATALOG.find((m) => m.hyId === modelId);
  const verdict = judgeModelFit({
    id: entry?.id,
    vramGB: fit?.vramGB,
    ramGB: fit?.ramGB,
    needVramGB: fit?.needVramGB,
    needRamGB: fit?.needRamGB,
  });
  if (verdict === 'good') return '';
  const fill = (text, have, need) => text.replace('{have}', String(Math.round(have))).replace('{need}', String(need));
  const detail = [
    usableVramGB(fit?.vramGB) < (FIT_USABLE_GB[entry?.id] ?? fit?.needVramGB ?? 0) &&
      fill(d.localModelFitLowVram, fit.vramGB ?? 0, fit.needVramGB),
    fit?.ramGB < fit?.needRamGB * 0.9 && fill(d.localModelFitLowRam, fit.ramGB, fit.needRamGB),
  ].filter(Boolean);
  return [d[verdict === 'slow' ? 'modelFitSlow' : 'modelFitShort'] + '.', ...detail].join('\n\n');
}

async function updateLocalModelStatus() {
  const statusEl = document.getElementById('localModelStatus');
  if (!statusEl) return;

  await rebuildLocalModelSelect();
  const modelId = getSelectedLocalModelId();
  renderLocalModelRequirements(modelId);

  // Local 모델 서브-셀렉트 표시 (translation === 'local'일 때만)
  const grp = document.getElementById('localModelGroup');
  const trSel = document.getElementById('translationSelect');
  if (grp) grp.style.display = trSel?.value === 'local' ? 'block' : 'none';

  // Translation method가 local이 아니면 상태 바를 덮어쓰지 않음 (Gemini/DeepL 등 선택 시 Hy-MT가 잘못 리턴하는 버그 방지)
  if (trSel?.value !== 'local') return;

  const info = await window.electronAPI.localModelStatus(modelId);
  const d = I18N[currentUiLang] || I18N.ko;
  const sizeText = info.sizeMB ? ` (${(info.sizeMB / 1024).toFixed(1)} GB)` : '';

  if (info.installed) {
    setSafeHtml(
      statusEl,
      `<span class="status-ok">${d.localModelInstalledHtml || '&#10003; Hy-MT model installed'}${sizeText}</span>`
    );
  } else if (_localDownloading) {
    setSafeHtml(
      statusEl,
      `<div class="dl-inline"><span>${d.localModelDownloadingHtml || 'Downloading Hy-MT...'} <span id="localDlPercent" class="mono">0%</span></span>
      <div class="thin-progress"><div id="localDlBar"></div></div></div>`
    );
  } else {
    setSafeHtml(
      statusEl,
      `<span class="status-warn">${d.localModelMissingHtml || 'Hy-MT model not installed — auto-downloads on start'}${sizeText}</span>`
    );
  }
}

// 자동 다운로드 진행률 리스너 (main에서 local-model-progress 이벤트 수신)
if (window.electronAPI?.onLocalModelProgress) {
  window.electronAPI.onLocalModelProgress(({ percent }) => {
    _localDownloading = percent < 100;
    // local 번역이 선택되지 않은 상태에서는 상태 바를 건드리지 않음
    const trSel = document.getElementById('translationSelect');
    if (trSel?.value !== 'local') return;
    const statusEl = document.getElementById('localModelStatus');
    if (!statusEl) return;
    let bar = document.getElementById('localDlBar');
    let pct = document.getElementById('localDlPercent');
    if (!bar || !pct) {
      setSafeHtml(
        statusEl,
        `<div class="dl-inline"><span>${I18N[currentUiLang].localModelDownloadingHtml || 'Downloading Hy-MT...'} <span id="localDlPercent" class="mono">${percent}%</span></span>
        <div class="thin-progress"><div id="localDlBar" style="width:${percent}%"></div></div></div>`
      );
    } else {
      bar.style.width = percent + '%';
      pct.textContent = percent + '%';
    }
    if (percent >= 100) {
      _localDownloading = false;
      setTimeout(updateLocalModelStatus, 500);
    }
  });
}

// ============================================================
// Models view
// ============================================================

// Models metadata: translation (Hy-MT3; hyId = local-translator MODELS key) + ASR (Whisper). Shared by the
// Models page, the first-run sheet and the missing-model sheet.
const MODEL_CATALOG = [
  {
    id: 'hy-mt-mt3-1.8b',
    hyId: 'mt3-1.8b',
    whisperKey: null,
    name: 'Hy-MT3 1.8B Q4',
    desc: 'Default local translator.',
    size: '1.35 GB',
    vram: '2 GB',
    speedKey: 'fast',
    category: 'translation',
    tag: 'MT',
  },
  {
    id: 'hy-mt-mt3-1.8b-q8',
    hyId: 'mt3-1.8b-q8',
    whisperKey: null,
    name: 'Hy-MT3 1.8B Q8',
    desc: '1.8B at higher precision, for 4 GB+ GPUs.',
    size: '1.91 GB',
    vram: '4 GB',
    speedKey: 'fast',
    category: 'translation',
    tag: 'MT',
  },
  {
    id: 'hy-mt-mt3-7b-q4',
    hyId: 'mt3-7b-q4',
    whisperKey: null,
    name: 'Hy-MT3 7B Q4',
    desc: '7B for 6 GB GPUs.',
    size: '4.62 GB',
    vram: '6 GB',
    speedKey: 'medium',
    category: 'translation',
    tag: 'MT',
  },
  {
    id: 'hy-mt-mt3-7b-q6',
    hyId: 'mt3-7b-q6',
    whisperKey: null,
    name: 'Hy-MT3 7B Q6',
    desc: '7B for 8 GB+ GPUs.',
    size: '6.16 GB',
    vram: '8 GB',
    speedKey: 'slow',
    category: 'translation',
    tag: 'MT',
  },
  {
    id: 'hy-mt-mt3-7b-q8',
    hyId: 'mt3-7b-q8',
    whisperKey: null,
    name: 'Hy-MT3 7B Q8',
    desc: 'High-precision 7B for 12 GB+ GPUs.',
    size: '8.73 GB',
    vram: '12 GB',
    speedKey: 'slow',
    category: 'translation',
    tag: 'MT',
  },
  {
    id: 'hy-mt-mt3-30b-iq2',
    hyId: 'mt3-30b-iq2',
    whisperKey: null,
    name: 'Hy-MT3 30B-A3B IQ2',
    desc: 'Largest model, strongly compressed, for 16 GB+ GPUs.',
    size: '13.1 GB',
    vram: '16 GB',
    speedKey: 'medium',
    category: 'translation',
    tag: 'MT',
  },
  {
    id: 'hy-mt-mt3-30b-q4',
    hyId: 'mt3-30b-q4',
    whisperKey: null,
    name: 'Hy-MT3 30B-A3B Q4',
    desc: 'Largest model at Q4, for 24 GB+ GPUs or 32 GB+ Macs.',
    size: '19.5 GB',
    vram: '24 GB',
    speedKey: 'medium',
    category: 'translation',
    tag: 'MT',
  },
  {
    id: 'hy-mt-mt3-30b-q8',
    hyId: 'mt3-30b-q8',
    whisperKey: null,
    name: 'Hy-MT3 30B-A3B Q8',
    desc: 'Largest model at Q8, for 36 GB+ GPUs or 48 GB+ Macs.',
    size: '32.8 GB',
    vram: '36 GB',
    speedKey: 'slow',
    category: 'translation',
    tag: 'MT',
  },
  {
    id: 'whisper-tiny',
    whisperKey: 'tiny',
    name: 'Whisper Tiny',
    desc: 'Smallest and fastest.',
    size: '~75 MB',
    vram: '~1 GB',
    speedKey: 'extreme',
    category: 'asr',
    tag: 'ASR',
  },
  {
    id: 'whisper-base',
    whisperKey: 'base',
    name: 'Whisper Base',
    desc: 'More accurate than Tiny.',
    size: '~142 MB',
    vram: '~1 GB',
    speedKey: 'veryFast',
    category: 'asr',
    tag: 'ASR',
  },
  {
    id: 'whisper-small',
    whisperKey: 'small',
    name: 'Whisper Small',
    desc: 'Fast subtitle extraction.',
    size: '~466 MB',
    vram: '~1 GB',
    speedKey: 'fast',
    category: 'asr',
    tag: 'ASR',
  },
  {
    id: 'whisper-medium',
    whisperKey: 'medium',
    name: 'Whisper Medium',
    desc: 'Balanced accuracy and speed.',
    size: '~1.5 GB',
    vram: '~2 GB',
    speedKey: 'medium',
    category: 'asr',
    tag: 'ASR',
  },
  {
    id: 'whisper-large-v3-turbo',
    whisperKey: 'large-v3-turbo', // gitleaks:allow - public model identifier
    name: 'Whisper Large v3 Turbo',
    desc: 'Large accuracy with 8x speed.',
    size: '~1.6 GB',
    vram: '~2 GB',
    speedKey: 'fast',
    category: 'asr',
    tag: 'ASR',
  },
  {
    id: 'whisper-large-v3',
    whisperKey: 'large-v3',
    name: 'Whisper Large v3',
    desc: 'Slower than large-v3-turbo but more accurate.',
    size: '~3.1 GB',
    vram: '~4 GB',
    speedKey: 'slow',
    category: 'asr',
    tag: 'ASR',
  },
  {
    // Cohere Transcribe 2 (2B, q5_k) in the CrispASR engine; main downloads engine and model under this key.
    id: 'cohere-transcribe-2',
    whisperKey: 'cohere-2',
    name: 'Cohere Transcribe 2',
    desc: 'More accurate than Whisper, 14 languages.',
    size: '~1.5 GB',
    vram: '~3 GB',
    speedKey: 'fast',
    category: 'asr',
    tag: 'ASR',
  },
  {
    // 싱크 엔진: GGML이 아니라 Faster-Whisper-XXL(GPU 자동). whisperKey 대신 syncEngine 마커 사용.
    id: 'whisper-large-v2-sync',
    whisperKey: null,
    syncEngine: true,
    name: 'Whisper Large v2 Sync',
    desc: 'Best subtitle sync. GPU auto, separate engine.',
    size: '~4.4 GB',
    vram: '~4.5 GB',
    speedKey: 'verySlow',
    category: 'asr',
    tag: 'ASR',
  },
  {
    // 싱크 엔진 라이트(int8): 정밀과 같은 엔진+model.bin을 공유한다. 다운로드/삭제는 정밀 카드와
    // 동일한 download-sync-engine/delete-sync-engine을 쓰고, 설치 판정도 엔진 존재로 함께 처리된다.
    id: 'whisper-large-v2-sync-lite',
    whisperKey: null,
    syncEngine: true,
    name: 'Whisper Large v2 Sync Lite',
    desc: 'Same file as precise, int8, lower VRAM.',
    size: '~4.4 GB',
    vram: '~3 GB',
    speedKey: 'slow',
    category: 'asr',
    tag: 'ASR',
  },
];

// Wire up progress listeners once (idempotent)
let _modelProgressWired = false;
function _wireModelProgress() {
  if (_modelProgressWired) return;
  _modelProgressWired = true;
  // Whisper downloads
  if (window.electronAPI?.onWhisperModelProgress) {
    window.electronAPI.onWhisperModelProgress(({ modelName, percent, stage }) => {
      const cardId = MODEL_CATALOG.find((m) => m.whisperKey === modelName)?.id || `whisper-${modelName}`;
      _updateModelCardProgress(cardId, percent, stage);
      // 정밀/라이트는 같은 다운로드를 공유하므로 진행률을 두 카드에 함께 표시한다.
      if (modelName === 'large-v2-sync') _updateModelCardProgress('whisper-large-v2-sync-lite', percent, stage);
    });
  }
  // Hy-MT (local translator) downloads. Map model id → card id.
  if (window.electronAPI?.onLocalModelProgress) {
    window.electronAPI.onLocalModelProgress((progress) => {
      if (!progress) return;
      // progress: { modelId, progress, percent, downloadedBytes, totalBytes, ... }
      const pct = Math.max(
        0,
        Math.min(
          100,
          Math.round(
            progress.percent != null
              ? progress.percent
              : progress.progress != null
                ? progress.progress * (progress.progress <= 1 ? 100 : 1)
                : 0
          )
        )
      );
      _updateModelCardProgress(`hy-mt-${progress.modelId}`, pct);
    });
  }
}

// 다운로드 진행 중인 모델 ID 집합 — renderModels() 가 참조해서 중복 클릭 방지
const _downloadingModels = new Set();
window._downloadingModels = _downloadingModels;

function isCancelledDownloadResult(result) {
  return result?.success === false && (result.userStopped || /cancel(?:l)?ed/i.test(String(result.error || '')));
}

// stage('extracting'/'verifying'): 퍼센트가 멈추는 단계에서는 퍼센트 대신 단계 이름(downloadStage)을 보여 준다.
// A downloading row shows a thin coral line along its bottom edge and "46% · n min left" where the action sits.
function _updateModelCardProgress(cardId, percent, stage, redraw = false) {
  _lastModelProgress.set(cardId, { percent, stage });
  if (typeof renderDownloadStatus === 'function') renderDownloadStatus();
  const D = I18N[currentUiLang] || I18N.ko;
  let start = _downloadStarts.get(cardId);
  if (!start || percent < start.p0) {
    start = { t0: Date.now(), p0: percent };
    _downloadStarts.set(cardId, start);
  }
  const card = document.querySelector(`[data-card-id="${cardId}"]`);
  if (card) {
    const fill = card.querySelector('.model-row-progress-fill');
    const text = card.querySelector('.model-dl-text');
    if (fill) fill.style.width = `${percent}%`;
    if (text) {
      const done = percent - start.p0;
      const minutes = done >= 3 ? Math.ceil((((Date.now() - start.t0) / 1000 / done) * (100 - percent)) / 60) : null;
      text.textContent =
        (stage && D.downloadStage && D.downloadStage[stage]) ||
        (minutes != null && typeof D.modelEta === 'function' ? `${percent}%, ${D.modelEta(minutes)}` : `${percent}%`);
    }
  }
  if (percent >= 100 && !redraw) {
    setTimeout(() => {
      try {
        renderModels();
      } catch (_e) {}
    }, 600);
  }
}

const _lastModelProgress = new Map();
// The running catalogue downloads by card id, so a job that needs one of these models waits for it instead of asking
// again or starting a second download.
const _catalogDownloads = new Map();

// The download of this catalogue entry that is running now (a promise of downloadCatalogModel's result), or null.
// eslint-disable-next-line no-unused-vars -- a classic renderer global, used by processing.js
function catalogDownloadInFlight(m) {
  return (m && _catalogDownloads.get(m.id)) || null;
}

// Download one catalogue entry (no prompt). Used by the Models page after its confirmation, by the first-run
// sheet and by the missing-model sheet. Resolves { success, cancelled?, error? }.
async function downloadCatalogModel(m) {
  const cardIds = m.syncEngine ? ['whisper-large-v2-sync', 'whisper-large-v2-sync-lite'] : [m.id];
  if (cardIds.some((cid) => _downloadingModels.has(cid))) return { success: false, error: 'already downloading' };
  const download = _runCatalogDownload(m, cardIds);
  cardIds.forEach((cid) => _catalogDownloads.set(cid, download));
  try {
    return await download;
  } finally {
    cardIds.forEach((cid) => _catalogDownloads.delete(cid));
  }
}

async function _runCatalogDownload(m, cardIds) {
  const D = I18N[currentUiLang] || I18N.ko;
  cardIds.forEach((cid) => _downloadingModels.add(cid));
  if (typeof renderDownloadStatus === 'function') renderDownloadStatus();
  try {
    renderModels();
  } catch (_e) {}
  try {
    cardIds.forEach((cid) => _updateModelCardProgress(cid, 0));
    let result;
    if (m.category === 'translation') result = await window.electronAPI.localModelDownload(m.hyId);
    else if (m.syncEngine) result = await window.electronAPI.downloadSyncEngine();
    else result = await window.electronAPI.downloadModel(m.whisperKey);
    if (isCancelledDownloadResult(result)) return { success: false, cancelled: true };
    if (result?.success === false) throw new Error(result.error || 'failed');
    if (m.syncEngine) {
      availableModels['large-v2-sync'] = true;
      availableModels['large-v2-sync-lite'] = true;
    } else if (m.whisperKey) {
      availableModels[m.whisperKey] = true;
    }
    if (typeof updateModelSelect === 'function') updateModelSelect();
    if (typeof updateLocalModelStatus === 'function' && m.category === 'translation') updateLocalModelStatus();
    return { success: true };
  } catch (e) {
    const message = getLocalizedError(e?.message || e);
    showToast(`${D.toastDownloadFailed || 'Download failed'}: ${message}`, { tone: 'error' });
    return { success: false, error: message };
  } finally {
    cardIds.forEach((cid) => {
      _downloadingModels.delete(cid);
      _lastModelProgress.delete(cid);
      _downloadStarts.delete(cid);
    });
    if (typeof renderDownloadStatus === 'function') renderDownloadStatus();
    renderModels();
  }
}

// ---- Models page: tabs, storage block, featured model, grouped rows ----
let _modelsTab = 'asr';

// Which group a model sits in (speech: light / balanced / accurate; translation: light / balanced / high).
const MODEL_GROUPS = {
  'whisper-tiny': 'light',
  'whisper-base': 'light',
  'whisper-small': 'light',
  'whisper-medium': 'balanced',
  'whisper-large-v3-turbo': 'balanced',
  'whisper-large-v3': 'accurate',
  'whisper-large-v2-sync': 'accurate',
  'whisper-large-v2-sync-lite': 'accurate',
  'cohere-transcribe-2': 'accurate',
  'hy-mt-mt3-1.8b': 'light',
  'hy-mt-mt3-1.8b-q8': 'light',
  'hy-mt-mt3-7b-q4': 'balanced',
  'hy-mt-mt3-7b-q6': 'balanced',
  'hy-mt-mt3-7b-q8': 'balanced',
  'hy-mt-mt3-30b-iq2': 'high',
  'hy-mt-mt3-30b-q4': 'high',
  'hy-mt-mt3-30b-q8': 'high',
};
const MODEL_GROUP_ORDER = {
  asr: ['light', 'balanced', 'accurate'],
  mt: ['light', 'balanced', 'high'],
};
const MODEL_GROUP_KEYS = {
  light: 'modelGroupLight',
  balanced: 'modelGroupBalanced',
  accurate: 'modelGroupAccurate',
  high: 'modelGroupHigh',
};

const _downloadStarts = new Map(); // cardId -> { t0, p0 }, for the "n min left" estimate

function _modelSizeGb(m) {
  const n = parseFloat(String(m.size).replace(/[^0-9.]/g, '')) || 0;
  return /MB/i.test(m.size) ? n / 1024 : n;
}

function _fmtStorageGb(bytes) {
  const gb = bytes / 1024 ** 3;
  if (gb >= 1000) return `${(gb / 1024).toFixed(1)} TB`;
  if (gb >= 100) return `${Math.round(gb)} GB`;
  if (gb >= 0.1) return `${gb.toFixed(1)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

let _modelsHardware = null; // { at, nvidia, vramGB, ramGB, fits: Map }

async function readModelsHardware() {
  if (_modelsHardware && Date.now() - _modelsHardware.at < 30000) return _modelsHardware;
  const hw = { at: Date.now(), nvidia: false, gpuName: '', vramGB: null, ramGB: null, fits: new Map() };
  try {
    const info = await window.electronAPI.getGpuInfo();
    hw.nvidia = !!info?.available;
    hw.gpuName = info?.available ? info.name || '' : '';
  } catch (_e) {
    /* unknown: treated as no NVIDIA card */
  }
  try {
    const fit = await window.electronAPI.localModelFit('mt3-1.8b');
    hw.vramGB = fit?.vramGB || null;
    hw.ramGB = fit?.ramGB || null;
    hw.freeVramGB = fit?.freeVramGB ?? null;
    hw.freeRamGB = fit?.freeRamGB ?? null;
  } catch (_e) {
    /* unknown */
  }
  _modelsHardware = hw;
  return hw;
}

// Plain-words fit for THIS PC: { tone: 'good' | 'warn', key } from judgeModelFit (usable video memory first, then RAM).
const MODEL_RAM_GB = {
  'hy-mt-mt3-1.8b': 4,
  'hy-mt-mt3-1.8b-q8': 4,
  'hy-mt-mt3-7b-q4': 8,
  'hy-mt-mt3-7b-q6': 12,
  'hy-mt-mt3-7b-q8': 16,
  'hy-mt-mt3-30b-iq2': 16,
  'hy-mt-mt3-30b-q4': 32,
  'hy-mt-mt3-30b-q8': 48,
};

const FIT_KEYS = { good: 'modelFitGood', slow: 'modelFitSlow', tight: 'modelFitTight', short: 'modelFitShort' };

// The verdict plus the numbers behind it, so the page can say why (fitWhy).
async function modelFit(m, hw) {
  if (m.syncEngine && !hw.nvidia) return { tone: 'warn', key: 'modelFitNeedNvidia' };
  const needVramGB = parseFloat(String(m.vram).replace(/[^0-9.]/g, '')) || 0;
  const needRamGB = MODEL_RAM_GB[m.id] || (_modelSizeGb(m) >= 3 ? 8 : 4);
  const sizeGB = _modelSizeGb(m);
  // Free graphics memory right now (less a little that llama.cpp keeps spare) when nvidia-smi tells it.
  const usable = hw.freeVramGB != null ? Math.max(0, hw.freeVramGB - 0.3) : usableVramGB(hw.vramGB);
  // A shortfall under a quarter GB is inside what the estimate can tell apart; it counts as fitting.
  const SLACK_GB = 0.25;
  const verdict = judgeModelFit({
    id: m.id,
    vramGB: hw.vramGB,
    ramGB: hw.ramGB,
    needVramGB,
    needRamGB,
    sizeGB,
    usableGB: usable + SLACK_GB,
    freeRamGB: hw.freeRamGB,
  });
  const why = {
    verdict,
    speech: m.category !== 'translation',
    usable,
    needVramGB,
    needRamGB,
    ramGB: hw.ramGB,
    vramGB: hw.vramGB,
    freeVramGB: hw.freeVramGB,
    freeRamGB: hw.freeRamGB,
    // The model plus about 1 GB of working memory: what fits goes into the usable graphics memory, the rest runs
    // from RAM (a speech model on a graphics card keeps only about 1 GB in RAM).
    vramUseGB: Math.min(usable, m.category === 'translation' ? sizeGB + 1 : needVramGB || sizeGB + 1),
    ramUseGB: Math.max(1, sizeGB + 1 - usable),
    // What does not fit in the usable graphics memory (all of it without a graphics card).
    spillGB: Math.max(0, (m.category === 'translation' ? sizeGB + 1 : needVramGB || sizeGB + 1) - usable - SLACK_GB),
  };
  return { tone: verdict === 'good' ? 'good' : 'warn', key: FIT_KEYS[verdict], why };
}

// The rule behind a verdict, with this PC's numbers: what is short and what that means.
function fitWhy(D, fit) {
  const w = fit?.why;
  if (!w || w.verdict === 'good') return '';
  const r = (gb) => Math.round(gb);
  if (w.verdict === 'short') return D.fitWhyShort(r(w.needRamGB), r(w.ramGB));
  if (!(w.usable > 0)) return D.fitWhyCpu;
  if (w.speech) return D.fitWhySpeechSlow(r(w.usable), r(w.needVramGB));
  if (w.verdict === 'tight') return D.fitWhyTight(r(w.usable), r(w.ramUseGB), r(w.ramGB));
  return D.fitWhySlow(r(w.usable), r(w.ramUseGB));
}

// What the chosen speech and translation models need on this PC, from the same recommended figures as the fit
// lines: graphics memory (both stay loaded during a batch, so they add up) and RAM. Without a graphics card the
// models run in RAM.
function resourceNeeds(speechId, translationId, hw) {
  const picked = [speechId, translationId].map((id) => MODEL_CATALOG.find((m) => m.id === id)).filter(Boolean);
  const gbOf = (text) => parseFloat(String(text).replace(/[^0-9.]/g, '')) || 0;
  const vram = picked.reduce((sum, m) => sum + gbOf(m.vram), 0);
  const ram = picked.reduce(
    (sum, m) => sum + (m.category === 'translation' ? MODEL_RAM_GB[m.id] || 4 : Math.max(1, _modelSizeGb(m))),
    0
  );
  return hw.vramGB ? { vram, ram } : { vram: 0, ram: ram + vram };
}

// One row of gauges: graphics memory, RAM and (when given) disk, each "needed / this PC has" with a thin bar.
// A gauge over its limit fills in the accent colour with an alert glyph and says what happens in its tooltip.
// What the chosen models will take, each against what this PC has: graphics memory, RAM and (when given) the
// download against the free disk space. A caption says it is the models' share, not the PC's whole use. A part over its
// limit fills in the accent colour with an alert glyph and says what happens in its tooltip.
function renderResourceStrip(el, hw, need, disk = null) {
  const D = I18N[currentUiLang] || I18N.ko;
  const num = (gb) => (gb >= 10 ? Math.round(gb) : Math.round(gb * 10) / 10);
  const cell = (label, value, ratio, overTitle) => {
    const node = _el('div', 'res-cell');
    node.append(_el('span', 'res-label', label), _el('span', 'res-value', value));
    if (ratio != null) {
      const bar = _el('span', 'res-bar');
      const fill = _el('i');
      fill.style.width = `${Math.min(100, Math.max(ratio > 0 ? 3 : 0, ratio * 100)).toFixed(1)}%`;
      bar.appendChild(fill);
      node.appendChild(bar);
      if (ratio > 1) {
        node.dataset.over = '';
        node.title = overTitle;
      }
    }
    return node;
  };
  const cells = [
    hw.vramGB
      ? cell(D.resGpuMem, D.resOf(num(need.vram), num(hw.vramGB)), need.vram / hw.vramGB, D.resVramOver)
      : cell(D.resGpuMem, D.resNoGpu, null),
  ];
  if (hw.gpuName) cells[0].querySelector('.res-label').title = hw.gpuName;
  if (hw.ramGB) cells.push(cell(D.resRam, D.resOf(num(need.ram), num(hw.ramGB)), need.ram / hw.ramGB, D.resRamOver));
  if (disk && disk.free != null)
    cells.push(cell(D.resDisk, D.resDiskOf(num(disk.need), num(disk.free)), disk.need / disk.free, D.resDiskOver));
  const head = _el('p', 'res-caption');
  head.textContent = D.resCaption;
  const row = _el('div', 'res-cells');
  row.append(...cells);
  el.replaceChildren(head, row);
}

function _modelDisplayName(D, m) {
  return String((D.modelNames && D.modelNames[m.id]) || m.name).replace(/^Whisper\s*(·\s*)?/, '');
}

function _modelActionsHtml(D, m, installed) {
  if (installed) {
    return `<span class="model-installed">${iconSvg('check')}<span>${_esc(D.modelInstalled || 'Installed')}</span></span>
      <button type="button" class="model-quiet" data-model-action="delete" data-model-id="${m.id}">${_esc(D.modelDeleteBtn || 'Delete')}</button>`;
  }
  if (_downloadingModels.has(m.id)) {
    return `<span class="model-dl-text"></span>
      <button type="button" class="model-quiet" data-model-action="cancel-download" data-model-id="${m.id}">${_esc(D.btnCancel || 'Cancel')}</button>`;
  }
  const size = m.size.replace('~', '');
  return `<button type="button" class="btn btn-secondary btn-sm model-get" data-model-action="download" data-model-id="${m.id}">${iconSvg('download')}<span>${_esc(D.modelGetBtn || 'Get')} ${_esc(size)}</span></button>`;
}

function _modelProgressLine(m) {
  return _downloadingModels.has(m.id)
    ? '<div class="model-row-progress"><i class="model-row-progress-fill"></i></div>'
    : '';
}

// Translation scores from Tencent's Hy-MT3 report (arXiv 2611.27673v2, Table 8): the mean of its seven columns for the
// quantized file, and for the same model uncompressed (BF16). 'estimate' marks files the report did not test: the 7B
// Q4 and Q6 in this app are Xylolabs files, and Xylolabs' KL measurements put them between Tencent's Q4 and Q8.
const QUANT_SCORES = {
  'hy-mt-mt3-1.8b': { score: 74.0, full: 75.6 },
  'hy-mt-mt3-1.8b-q8': { score: 75.2, full: 75.6 },
  'hy-mt-mt3-7b-q4': { score: 85.7, full: 85.9, estimate: true },
  'hy-mt-mt3-7b-q6': { score: 85.7, full: 85.9, estimate: true },
  'hy-mt-mt3-7b-q8': { score: 85.7, full: 85.9 },
  'hy-mt-mt3-30b-iq2': { score: 87.2, full: 88.7 },
  'hy-mt-mt3-30b-q4': { score: 88.6, full: 88.7 },
  'hy-mt-mt3-30b-q8': { score: 88.7, full: 88.7 },
};

const _familyPick = new Map(); // group -> index of the level the dial shows

function _quantLabel(m) {
  return String(m.name).split(' ').pop();
}

// Speech models on one dial from fastest to most accurate (the Sync engine is a separate tool, listed apart).
// accuracy / speed: a rough 1-10 order for the meters, not a measurement: larger Whisper models are more accurate,
// turbo is nearly large-v3's accuracy at several times its speed.
const SPEECH_DIAL = {
  'whisper-tiny': { stop: 'Tiny', accuracy: 2, speed: 10 },
  'whisper-base': { stop: 'Base', accuracy: 3, speed: 9 },
  'whisper-small': { stop: 'Small', accuracy: 5, speed: 7 },
  'whisper-medium': { stop: 'Medium', accuracy: 7, speed: 4 },
  'whisper-large-v3-turbo': { stop: 'Turbo', accuracy: 8.5, speed: 8 },
  'whisper-large-v3': { stop: 'Large v3', accuracy: 9, speed: 2 },
  // The Sync engine (Faster-Whisper large-v2) is its own card: the light int8 file, then the precise one.
  'whisper-large-v2-sync-lite': { stopKey: 'syncStopLite', accuracy: 6.5, speed: 5, family: 'sync' },
  'whisper-large-v2-sync': { stopKey: 'syncStopFull', accuracy: 7.5, speed: 3.5, family: 'sync' },
  // Measured 2026-12-09: 14-54% fewer errors than Turbo on FLEURS (ko, ja, zh, en), faster than Turbo on video.
  'cohere-transcribe-2': { stop: 'Cohere 2', accuracy: 9.5, speed: 9, family: 'cohere' },
};

// The dial cards of one tab: translation per size (light, balanced, high); speech as the standard Whisper card and
// the Sync engine card.
function modelFamilies(category) {
  const models = MODEL_CATALOG.filter((m) =>
    category === 'asr' ? m.category === 'asr' : m.category === 'translation'
  );
  if (category !== 'asr') {
    const families = MODEL_GROUP_ORDER.mt
      .map((group) => ({ group, rows: models.filter((m) => MODEL_GROUPS[m.id] === group) }))
      .filter((f) => f.rows.length);
    return families;
  }
  const order = Object.keys(SPEECH_DIAL);
  const family = (name) =>
    models
      .filter((m) => SPEECH_DIAL[m.id] && (SPEECH_DIAL[m.id].family || 'speech') === name)
      .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const families = [
    { group: 'speech', rows: family('speech') },
    { group: 'cohere', rows: family('cohere') },
    { group: 'sync', rows: family('sync') },
  ].filter((f) => f.rows.length);
  return families;
}

// One short line over the dial cards: how the dial reads.
function dialGuideHtml(text) {
  return `<p class="models-guide">${_esc(text)}</p>`;
}

function _meterHtml(label, share, words, title = '', over = false) {
  const width = Math.round(Math.max(0.04, Math.min(1, share)) * 100);
  return `<div class="quant-meter"${over ? ' data-over' : ''}${title ? ` title="${_esc(title)}"` : ''}><span class="quant-meter-label">${_esc(label)}</span><span class="quant-meter-bar"><i style="width:${width}%"></i></span><span class="quant-meter-words">${_esc(words)}</span></div>`;
}

// Where the level shown runs on this PC, as one bar the size of the model: the part that fits in the graphics card
// (fast) and the part that spills into RAM (slow, coloured). Windows keeps about 1 GB of the card for the screen, so
// that 1 GB is drawn as a hatched end of the card's part when it is what pushes the model out.
function _placementHtml(D, fit) {
  const w = fit?.why;
  if (!w) return '';
  const r = (gb) => (gb >= 10 ? Math.round(gb) : Math.round(gb * 10) / 10);
  const total = w.vramUseGB + w.spillGB;
  const share = (gb) => `${((gb / total) * 100).toFixed(1)}%`;
  const parts = [];
  if (w.vramUseGB > 0) parts.push(`<i class="place-gpu" style="width:${share(w.vramUseGB)}"></i>`);
  if (w.spillGB > 0) parts.push(`<i class="place-ram" style="width:${share(w.spillGB)}"></i>`);
  const keys = [];
  if (w.vramUseGB > 0)
    keys.push(`<span class="place-key"><i class="place-gpu"></i>${_esc(D.placeGpu(r(w.vramUseGB)))}</span>`);
  if (w.spillGB > 0)
    keys.push(
      `<span class="place-key is-ram"><i class="place-ram"></i>${_esc(w.vramUseGB > 0 ? D.placeRamSlow(r(w.spillGB)) : D.placeCpu(r(w.spillGB)))}</span>`
    );
  // Why it spills, with this moment's numbers: free graphics memory (other programs change it), and RAM when even
  // that is short.
  let reserve = '';
  if (w.vramGB > 0 && w.spillGB > 0)
    reserve = w.freeVramGB != null ? D.placeFreeNow(r(w.usable)) : D.placeReserve(r(w.vramGB), r(w.usable));
  if (w.verdict === 'tight' && w.freeRamGB != null) reserve = D.placeRamTight(r(w.freeRamGB));
  reserve = reserve ? `<span class="place-note">${_esc(reserve)}</span>` : '';
  return `<div class="place" title="${_esc(fitWhy(D, fit))}"><span class="quant-meter-label">${_esc(D.placeLabel)}</span><div class="place-body"><span class="place-bar">${parts.join('')}</span><span class="place-keys">${keys.join('')}${reserve}</span></div></div>`;
}

const SPEED_SHARE = { extreme: 1, fast: 0.9, medium: 0.5, slow: 0.25 };

// Translation quality in plain words, from Tencent's measured scores: the bar puts every size and level on one scale
// (1.8B about half, 30B nearly full); the numbers are in its tooltip. Speed from the catalog's speed class.
function _translationMeters(D, m) {
  const q = QUANT_SCORES[m.id];
  if (!q) return '';
  const pct = (q.score / q.full) * 100;
  const words = q.score >= 88 ? D.levelBest : q.score >= 84 ? D.levelHigh : D.levelMid;
  const tip = (q.estimate ? D.quantScoreEstimate : D.quantScoreMeasured)(q.full.toFixed(1), Math.round(pct * 10) / 10);
  const speed = (D.modelSpeed && D.modelSpeed[m.speedKey]) || '';
  return (
    _meterHtml(D.meterQuality, (q.score - 60) / 30, words, `${q.score.toFixed(1)}, ${tip}`) +
    _meterHtml(D.meterSpeed, SPEED_SHARE[m.speedKey] || 0.5, speed)
  );
}

function _speechMeters(D, m) {
  const level = SPEECH_DIAL[m.id];
  if (!level) return '';
  const word = (n) => (n >= 8 ? D.levelHigh : n >= 5 ? D.levelMid : D.levelLow);
  const speedWord = (n) => (D.modelSpeed || {})[n >= 8 ? 'fast' : n >= 5 ? 'medium' : 'slow'] || '';
  return (
    _meterHtml(D.meterAccuracy, level.accuracy / 10, word(level.accuracy), D.meterRough) +
    _meterHtml(D.meterSpeed, level.speed / 10, speedWord(level.speed), D.meterRough)
  );
}

// The recommended graphics memory and RAM of one file, short.
function _requirementText(D, m) {
  const vram = String(m.vram).replace('~', '');
  return m.category === 'translation' ? D.quantReq(vram, MODEL_RAM_GB[m.id] || 4) : D.quantReqVram(vram);
}

// One card with a dial over related files: a translation size over its compression levels, or the speech models from
// fastest to most accurate. The level it points at shows its fit (and why), what it needs, how good and fast it is,
// and Get / Delete. The level in use or installed is where it starts.
// opts: picks - a Map of dial positions, startId - where a dial starts, pickedId / recommendedId - marks under the
// levels, action(m) - the button in place of Get / Delete (first-run chooser).
function _modelFamilyHtml(D, group, rows, installedSet, fits, inUse, opts = {}) {
  const picks = opts.picks || _familyPick;
  const speech = rows[0].category !== 'translation';
  if (!picks.has(group)) {
    const start = [
      rows.findIndex((m) => m.id === opts.startId),
      rows.indexOf(inUse),
      ...rows.map((m, i) => (installedSet.has(m.id) ? i : -1)).reverse(),
    ].find((i) => i >= 0);
    picks.set(
      group,
      start ??
        Math.max(
          0,
          rows.findIndex((m) => /Q4|Turbo/.test(m.name))
        )
    );
  }
  const index = Math.min(picks.get(group), rows.length - 1);
  const m = rows[index];
  const fit = fits.get(m.id) || { tone: 'good', key: '' };
  const why = fitWhy(D, fit);
  const single = rows.length === 1; // one level: no dial, the size sits next to the title
  const title = speech
    ? { sync: D.familySyncName, cohere: 'Cohere Transcribe 2' }[group] || D.familySpeechName
    : _modelDisplayName(D, m).replace(/\s+\S+$/, '');
  const engine = speech ? (single ? m.size.replace('~', '') : group === 'sync' ? 'Faster-Whisper' : 'Whisper') : '';
  const note = speech ? { sync: D.familySyncNote, cohere: D.familyCohereNote }[group] || '' : '';
  const level = (v) => SPEECH_DIAL[v.id] || {};
  const stopLabel = (v) => (speech ? (level(v).stopKey ? D[level(v).stopKey] : level(v).stop) : _quantLabel(v));
  // Only a level that strains this PC says so; a model that runs well shows no verdict at all, its bars say enough.
  const verdict = fit.tone === 'good' ? '' : (D.fitOnPc && D.fitOnPc[fit.why?.verdict]) || D[fit.key] || '';
  // Under each level: its name, size and whether it fits this PC (check or alert glyph), so the dial alone shows
  // which levels this PC can run. In the chooser the selected card is outlined instead of a "chosen" word.
  const stops = rows
    .map((v, i) => {
      const mark = opts.selectable
        ? v.id === opts.recommendedId
          ? D.wizChooseRecommended
          : ''
        : v === inUse
          ? opts.notChosen
            ? D.modelRecommendedMark
            : D.modelSelected
          : installedSet.has(v.id)
            ? D.modelInstalled
            : '';
      const vFit = fits.get(v.id);
      return `<button type="button" class="quant-stop" data-family="${group}" data-index="${i}" aria-pressed="${i === index}">
          <b>${_esc(stopLabel(v))}${vFit && vFit.tone !== 'good' ? `<i class="quant-fit" data-verdict="${vFit.why?.verdict || 'slow'}" title="${_esc(D[vFit.key] || '')}"></i>` : ''}</b><span>${_esc(v.size.replace('~', ''))}</span><span class="quant-mark">${_esc(mark || '')}</span></button>`;
    })
    .join('');
  const ends = speech ? [D.dialFaster, D.dialMoreAccurate] : [D.quantLighter, D.quantMorePrecise];
  const selected = opts.selectable && m.id === opts.pickedId;
  // The level the dial points at: Get, or Installed / Delete. Choosing the model in use is the pick list (top card,
  // the inspector's Speech and Translation rows).
  const actions = opts.selectable
    ? ''
    : `<div class="model-row-actions">${_modelActionsHtml(D, m, installedSet.has(m.id))}</div>`;
  return `<div class="model-row model-family${opts.selectable ? ' is-selectable' : ''}" data-card-id="${m.id}" data-cat="${speech ? 'asr' : 'mt'}"${opts.selectable ? ` role="radio" aria-checked="${selected}"` : ''}>
      <div class="model-row-info">
        <h3 class="model-row-name">${_esc(title)}${engine ? `<span class="model-row-engine">${engine}</span>` : ''}${rows.includes(inUse) ? `<span class="model-inuse-mark">${_esc((opts.notChosen ? D.modelRecommendedMark : D.modelSelected) || '')}</span>` : ''}</h3>
        ${note ? `<p class="model-row-note">${_esc(note)}${group === 'cohere' ? ` <span class="lang-count" tabindex="0" data-tip="${_esc(D.cohereLangList)}" aria-label="${_esc(`${D.cohereLangCount}: ${D.cohereLangList}`)}">${_esc(D.cohereLangCount)}</span>` : ''}</p>` : ''}
      </div>
      <div class="model-row-fit" data-meta="fit" data-tone="${fit.tone}" title="${_esc([why, _requirementText(D, m)].filter(Boolean).join('\n'))}">${verdict ? `<span class="fit-dot"></span><span>${_esc(verdict)}</span>` : ''}</div>
      ${actions}
      ${
        single
          ? ''
          : `<div class="quant-dial">
        <span class="quant-end">${_esc(ends[0])}</span>
        <div class="quant-track" style="--stops:${rows.length}">
          <input type="range" class="quant-range" data-family="${group}" min="0" max="${rows.length - 1}" step="1" value="${index}" style="--pos:${(index / (rows.length - 1)) * 100}%"
            aria-label="${_esc(title)}" aria-valuetext="${_esc(`${stopLabel(m)} ${m.size}`)}" />
          <div class="quant-stops">${stops}</div>
        </div>
        <span class="quant-end">${_esc(ends[1])}</span>
      </div>`
      }
      <div class="quant-facts">
        <div class="quant-meters">${speech ? _speechMeters(D, m) : _translationMeters(D, m)}</div>
        ${_placementHtml(D, fit)}
      </div>
      ${opts.selectable ? '' : _modelProgressLine(m)}
    </div>`;
}

// After the first-run "Download later" the app keeps a recommended model so a job can ask for it, but nothing was
// chosen: shown as Recommended, not Selected, until the user picks a model (Use this) or its file is downloaded.
function _modelNotChosen(m, installedSet) {
  if (!m) return false;
  const key = m.category === 'translation' ? 'translationNotChosen' : 'speechNotChosen';
  if (installedSet.has(m.id)) {
    localStorage.removeItem(key); // downloaded: from now on it is the chosen model
    return false;
  }
  return localStorage.getItem(key) === '1';
}

function _modelFeatureHtml(D, m, installed, notChosen = false) {
  const speed = (D.modelSpeed && D.modelSpeed[m.speedKey]) || m.speedKey;
  const size = m.size.replace('~', '');
  // What the app uses now and whether its file is on this PC; Get / Delete live in the cards below.
  const status = installed
    ? `<span class="model-state is-installed">${iconSvg('check')}<span>${_esc(D.modelStateInstalled)}</span></span>`
    : `<span class="model-state">${_esc(D.modelStateNotYet)}</span>`;
  const action = '';
  return `<div class="model-feature" data-card-id="${m.id}" data-cat="${m.category === 'translation' ? 'mt' : 'asr'}" data-pick="${m.category === 'translation' ? 'translation' : 'speech'}" role="button" tabindex="0" aria-haspopup="listbox" aria-expanded="false">
      ${wispyMarkup('idle', 'wispy-feature')}
      <div class="model-feature-body">
        <p class="model-feature-eyebrow">${_esc(notChosen ? D.modelsRecommendedSpeech : m.category === 'translation' ? D.modelsCurrentTranslation : D.modelsCurrentSpeech)}</p>
        <h2 class="model-feature-name">${_esc(_modelDisplayName(D, m))}${status}</h2>
        <p class="model-row-desc">${_esc((D.modelDescriptions && D.modelDescriptions[m.id]) || m.desc)}</p>
        <p class="model-facts">
          <span data-meta="size">${_esc(size)}</span>
          <span data-meta="vram">${_esc(D.modelMetaVram || 'VRAM')} ${_esc(m.vram.replace('~', ''))}</span>
          <span data-meta="speed">${_esc(D.modelMetaSpeed || 'Speed')} <b>${_esc(speed)}</b></span>
        </p>
      </div>
      <div class="model-feature-side">${action}<span class="model-feature-change">${_esc(D.pickChange)}<svg class="icon" aria-hidden="true"><use href="#i-chevron-down" /></svg></span></div>
      ${_modelProgressLine(m)}
    </div>`;
}

async function updateModelsStorage() {
  const D = I18N[currentUiLang] || I18N.ko;
  const pathEl = document.getElementById('modelsStoragePath');
  if (!pathEl || !window.electronAPI?.getModelsStorage) return;
  let info = null;
  try {
    info = await window.electronAPI.getModelsStorage();
  } catch (_e) {
    /* the block stays empty */
  }
  if (!info) return;
  // The folder of the tab shown, the one Open folder opens.
  const shownDir = _modelsTab === 'mt' && info.mtDir ? info.mtDir : info.dir;
  pathEl.textContent = shownDir;
  pathEl.title = shownDir;
  const used = info.usedBytes || 0;
  const text = document.getElementById('modelsStorageText');
  const appFill = document.getElementById('modelsStorageFill');
  const otherFill = document.getElementById('modelsStorageOther');
  const total = info.totalBytes || 0;
  if (!total) {
    appFill.style.width = otherFill.style.width = '0';
    text.textContent = `Ariora ${_fmtStorageGb(used)}`;
    return;
  }
  // The whole drive: this app, everything else, then the free room. The app keeps a visible sliver even when it
  // takes a tiny share of a large drive.
  const other = Math.max(0, total - info.freeBytes - used);
  const pct = (bytes) => `${((bytes / total) * 100).toFixed(2)}%`;
  appFill.style.width = used ? `max(4px, ${pct(used)})` : '0';
  otherFill.style.width = pct(other);
  const drive = /^[A-Za-z]:/.test(info.dir) ? info.dir.slice(0, 2) : info.dir.split(/[\\/]/).filter(Boolean)[0] || '/';
  const key = (cls, label, bytes) => {
    const span = _el('span', `storage-key ${cls}`);
    span.append(_el('i'), _el('span', '', label), _el('b', '', _fmtStorageGb(bytes)));
    return span;
  };
  text.replaceChildren(
    key('seg-app', 'Ariora', used),
    key('seg-other', D.modelsStoreOther, other),
    key('seg-free', D.modelsStoreFree, info.freeBytes),
    _el('span', 'storage-drive', D.modelsStoreDrive(drive, _fmtStorageGb(total)))
  );
}

async function _installedModelIds(models) {
  const installedSet = new Set();
  try {
    if (window.electronAPI?.localModelStatus) {
      await Promise.all(
        models
          .filter((x) => x.hyId)
          .map(async (m) => {
            try {
              const r = await window.electronAPI.localModelStatus(m.hyId);
              if (r?.installed || r?.exists) installedSet.add(m.id);
            } catch (e) {
              console.warn(`[renderModels] ${m.hyId} status:`, e);
            }
          })
      );
    }
    let whisperStatus = {};
    if (window.electronAPI?.checkModelStatus) {
      try {
        whisperStatus = await window.electronAPI.checkModelStatus();
      } catch (e) {
        console.warn('[renderModels] checkModelStatus failed:', e);
      }
      try {
        availableModels = whisperStatus || availableModels || {};
      } catch (_e) {}
    }
    const mergedWhisper = Object.assign({}, availableModels || {}, whisperStatus || {});
    for (const m of models) {
      if (m.whisperKey && mergedWhisper[m.whisperKey]) installedSet.add(m.id);
      // 싱크 엔진은 check-model-status가 'large-v2-sync' 키로 설치 여부를 보고한다.
      if (m.syncEngine && mergedWhisper['large-v2-sync']) installedSet.add(m.id);
    }
  } catch (_e) {
    /* ignore */
  }
  return installedSet;
}

// The model in use: the selected speech model, or the selected local translation model when translating locally.
function _modelInUse(tab, models) {
  if (tab === 'asr') {
    const value = document.getElementById('modelSelect')?.value;
    return models.find((m) => m.category === 'asr' && (m.whisperKey === value || m.id === `whisper-${value}`)) || null;
  }
  if (document.getElementById('translationSelect')?.value !== 'local') return null;
  return models.find((m) => m.hyId && m.hyId === getSelectedLocalModelId()) || null;
}

let _renderSeq = 0;

let _modelsData = null; // { installedSet, hw, fits, hyMt2Sizes } from the last check: tabs paint from it at once

async function _loadModelsData() {
  const installedSet = await _installedModelIds(MODEL_CATALOG);
  const hw = await readModelsHardware();
  const fits = new Map();
  await Promise.all(MODEL_CATALOG.map(async (m) => fits.set(m.id, await modelFit(m, hw))));
  let hyMt2Sizes = [];
  try {
    hyMt2Sizes = (await window.electronAPI?.localHyMt2Files?.()) || [];
  } catch (_e) {}
  return { installedSet, hw, fits, hyMt2Sizes };
}

// Paints the page for the current tab from the cached data (no waiting), then checks the disk and the hardware in
// the background and paints again only when a newer call has not started.
async function renderModels() {
  _wireModelProgress();
  const seq = ++_renderSeq; // a newer call wins; an older one must not draw over it
  document.querySelectorAll('#modelsTabs [data-models-tab]').forEach((button) => {
    button.setAttribute('aria-selected', String(button.dataset.modelsTab === _modelsTab));
  });
  updateModelsStorage();
  if (_modelsData) _paintModels(_modelsData);
  const data = await _loadModelsData();
  if (seq !== _renderSeq) return;
  _modelsData = data;
  _paintModels(data);
}

// Warm the cache before the Models page is first opened, so its first paint is instant too. Only when nvidia-smi
// knows the video memory: otherwise reading it loads a GPU backend into the main process, which soon after launch
// made the first job's start freeze the app for about 5 s, so the Models page reads it when it opens.
async function prefetchModelsData() {
  if (_modelsData) return;
  const info = await window.electronAPI.getGpuInfo().catch(() => null);
  if (!(info?.nvidiaVramGB > 0) || _modelsData) return;
  _loadModelsData()
    .then((data) => {
      _modelsData = _modelsData || data;
    })
    .catch(() => {});
}

function _paintModels({ installedSet, hw, fits, hyMt2Sizes }) {
  const D = I18N[currentUiLang] || I18N.ko;
  const grid = document.getElementById('modelsGrid');
  if (!grid) return;
  const tab = _modelsTab;
  const models = MODEL_CATALOG;
  const inUse = _modelInUse(tab, models);
  const strip = document.getElementById('modelsResources');
  if (strip && hw) {
    const speech = _modelInUse('asr', models);
    const translation = _modelInUse('mt', models);
    renderResourceStrip(strip, hw, resourceNeeds(speech?.id, translation?.id, hw));
  }
  let html = '';
  const notChosen = _modelNotChosen(inUse, installedSet);
  const method = document.getElementById('translationSelect')?.value || 'none';
  if (inUse) html += _modelFeatureHtml(D, inUse, installedSet.has(inUse.id), notChosen);
  else if (tab === 'mt')
    html += `<div class="model-feature model-feature-empty" data-pick="translation" role="button" tabindex="0" aria-haspopup="listbox" aria-expanded="false">
      <div class="model-feature-body">
        <p class="model-feature-eyebrow">${_esc(D.modelsCurrentTranslation)}</p>
        <h2 class="model-feature-name">${_esc(_translationSummary())}</h2>
        <p class="model-row-desc">${_esc((method === 'none' ? D.modelsTranslationOff : D.modelsOtherEngine) || '')}</p>
      </div>
      <div class="model-feature-side"><span class="model-feature-change">${_esc(D.pickChange)}<svg class="icon" aria-hidden="true"><use href="#i-chevron-down" /></svg></span></div>
    </div>`;
  const families = modelFamilies(tab);
  html += dialGuideHtml(tab === 'asr' ? D.modelsGuideSpeech : D.modelsGuideTranslation);
  for (const { group, rows } of families) {
    const heading = MODEL_GROUP_KEYS[group]
      ? `<h2 class="model-group-title">${_esc(D[MODEL_GROUP_KEYS[group]])}</h2>`
      : '';
    html += `<section class="model-group">
      ${heading}
      <div class="model-list">${_modelFamilyHtml(D, group, rows, installedSet, fits, inUse, { notChosen })}</div>
    </section>`;
  }
  // Online translators have no model file; they are chosen (with their API key) in Settings > Translation.
  if (tab === 'mt') {
    const onlineInUse = !['none', 'local'].includes(method);
    const engine = onlineInUse
      ? document.getElementById('translationSelect').selectedOptions[0]?.textContent || ''
      : '';
    html += `<section class="model-group">
      <h2 class="model-group-title">${_esc(D.modelsOnlineTitle)}</h2>
      <div class="model-online">
        <div class="model-online-text">
          <h3 class="model-row-name">${_esc(D.wizOnlineName)}${onlineInUse ? `<span class="model-inuse-mark">${_esc(D.modelSelected)}</span>` : ''}</h3>
          <p class="model-row-note">${_esc(onlineInUse ? engine : D.wizOnlineReason)}</p>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-model-action="online">${_esc(D.modelsOnlineBtn)}</button>
      </div>
    </section>`;
  }

  // Hy-MT2 files left by an earlier version: a quiet row at the end of the translation tab, never deleted automatically.
  if (tab === 'mt' && hyMt2Sizes.length) {
    const hyMt2Gb = (hyMt2Sizes.reduce((sum, size) => sum + size, 0) / 1024 ** 3).toFixed(1);
    html += `<div class="model-legacy"><span>${_esc(D.hyMt2FilesNote || 'Hy-MT2 model files from an earlier version are still on disk')} (${hyMt2Gb} GB)</span>
      <button type="button" class="model-quiet" data-model-action="delete-hy-mt2">${_esc(D.hyMt2FilesDeleteBtn || 'Remove Hy-MT2 files')}</button></div>`;
  }
  setSafeHtml(grid, html);

  // Rows that were downloading before this redraw keep their progress.
  _downloadingModels.forEach((cardId) => {
    const last = _lastModelProgress.get(cardId);
    if (last) _updateModelCardProgress(cardId, last.percent, last.stage, true);
  });

  // The compression dial: dragging or clicking a level shows that file in the same card.
  const pickLevel = (group, index) => {
    _familyPick.set(group, Number(index));
    _paintModels({ installedSet, hw, fits, hyMt2Sizes });
    grid.querySelector(`.quant-range[data-family="${group}"]`)?.focus();
  };
  grid.querySelectorAll('.quant-range').forEach((range) => {
    range.addEventListener('input', () => pickLevel(range.dataset.family, range.value));
  });
  grid.querySelectorAll('.quant-stop').forEach((stop) => {
    stop.addEventListener('click', () => pickLevel(stop.dataset.family, stop.dataset.index));
  });

  grid.querySelectorAll('[data-model-action="download"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const m = models.find((x) => x.id === btn.getAttribute('data-model-id'));
      if (!m || _downloadingModels.has(m.id)) return;
      const D2 = I18N[currentUiLang] || I18N.ko;
      const warning = m.category === 'translation' ? await localModelFitWarning(m.hyId) : '';
      const question = `${m.name} (${m.size}) — ${D2.confirmDownloadModel || 'Start download?'}`;
      if (!(await uiConfirm(m.name, warning ? `${warning}\n\n${question}` : question, D2.modelDownloadBtn))) return;
      await downloadCatalogModel(m);
    });
  });

  grid.querySelector('[data-model-action="online"]')?.addEventListener('click', () => openSettingsShell('translation'));

  grid.querySelector('[data-model-action="delete-hy-mt2"]')?.addEventListener('click', async (event) => {
    if (
      !(await uiConfirm(
        D.hyMt2FilesDeleteBtn,
        D.hyMt2FilesConfirm || 'Remove the Hy-MT2 model files?',
        D.hyMt2FilesDeleteBtn
      ))
    )
      return;
    event.currentTarget.disabled = true;
    const result = await window.electronAPI.localHyMt2Delete();
    if (result?.success === false)
      showToast(`${D.toastDeleteFailed || 'Delete failed'}: ${result.error}`, { tone: 'error' });
    renderModels();
  });

  grid.querySelectorAll('[data-model-action="cancel-download"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const m = models.find((x) => x.id === btn.getAttribute('data-model-id'));
      if (!m) return;
      try {
        btn.disabled = true;
        if (m.category === 'translation' && window.electronAPI?.localModelCancel) {
          await window.electronAPI.localModelCancel(m.hyId);
        } else if ((m.whisperKey || m.syncEngine) && window.electronAPI?.whisperModelCancel) {
          await window.electronAPI.whisperModelCancel();
        }
      } catch (_e) {}
      // 진행 플래그는 download 핸들러의 finally 에서 해제됨
    });
  });

  grid.querySelectorAll('[data-model-action="delete"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const m = models.find((x) => x.id === btn.getAttribute('data-model-id'));
      if (!m) return;
      const D4 = I18N[currentUiLang] || I18N.ko;
      if (!(await uiConfirm(m.name, `${m.name} — ${D4.confirmDeleteModel || 'Delete this model?'}`, D4.modelDeleteBtn)))
        return;
      try {
        btn.disabled = true;
        btn.textContent = D4.btnDeleting || 'Deleting…';
        if (m.category === 'translation' && window.electronAPI?.localModelDelete) {
          await window.electronAPI.localModelDelete(m.hyId);
        } else if (m.syncEngine && window.electronAPI?.deleteSyncEngine) {
          await window.electronAPI.deleteSyncEngine();
          // 공유 파일 삭제 → 정밀/라이트 둘 다 불가 상태로.
          delete availableModels['large-v2-sync'];
          delete availableModels['large-v2-sync-lite'];
          if (typeof updateModelSelect === 'function') updateModelSelect();
        } else if (m.whisperKey && window.electronAPI?.deleteWhisperModel) {
          await window.electronAPI.deleteWhisperModel(m.whisperKey);
          delete availableModels[m.whisperKey];
          if (typeof updateModelSelect === 'function') updateModelSelect();
        }
        renderModels();
      } catch (e) {
        showToast(`${D4.toastDeleteFailed || 'Delete failed'}: ${e?.message || e}`, { tone: 'error' });
        renderModels();
      }
    });
  });
}
// Makes a model the one the app uses (the Settings selects stay the stored state). A model not on this PC yet is
// downloaded when a job first needs it, as after the first-run "Download later".
function useCatalogModel(m) {
  const change = (id, value) => {
    const select = document.getElementById(id);
    if (!select || ![...select.options].some((o) => o.value === value)) return false;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  if (m.category === 'translation') {
    change('translationSelect', 'local');
    change('localModelSelect', m.hyId);
    localStorage.removeItem('translationNotChosen');
  } else {
    change('modelSelect', m.whisperKey || m.id.replace(/^whisper-/, ''));
    localStorage.removeItem('speechNotChosen');
  }
}
window.renderModels = renderModels;
window.prefetchModelsData = prefetchModelsData;

document.querySelectorAll('#modelsTabs [data-models-tab]').forEach((button) => {
  button.addEventListener('click', () => {
    _modelsTab = button.dataset.modelsTab;
    renderModels();
  });
});
