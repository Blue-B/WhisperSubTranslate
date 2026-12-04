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
  };
  Array.from(sel.options).forEach((opt) => {
    const meta = (_localModelList || []).find((m) => m.id === opt.value);
    if (!meta) return;
    const installed = meta.installed ? ' ✓' : '';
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
  setSafeHtml(
    el,
    `<span style="font-size:10.5px;color:var(--text-muted)">${label}: VRAM ${r.vram} / RAM ${r.ram} · ${speed}</span>`
  );
}

// The localized warning shown before a download when this PC has less memory than the model recommends, '' otherwise.
async function localModelFitWarning(modelId) {
  let fit;
  try {
    fit = await window.electronAPI.localModelFit(modelId);
  } catch (_e) {
    return '';
  }
  const d = I18N[currentUiLang] || I18N.ko;
  const fill = (text, have, need) => text.replace('{have}', String(Math.round(have))).replace('{need}', String(need));
  return [
    fit?.lowVram && fill(d.localModelFitLowVram, fit.vramGB, fit.needVramGB),
    fit?.lowRam && fill(d.localModelFitLowRam, fit.ramGB, fit.needRamGB),
  ]
    .filter(Boolean)
    .join('\n\n');
}

async function updateLocalModelStatus() {
  const statusEl = document.getElementById('translationStatus');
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
      `<span style="color:var(--accent)">${d.localModelInstalledHtml || '&#10003; Hy-MT model installed'}${sizeText}</span>`
    );
  } else if (_localDownloading) {
    setSafeHtml(
      statusEl,
      `<div style="font-size:10px;color:var(--text-muted);margin-bottom:4px">${d.localModelDownloadingHtml || 'Downloading Hy-MT...'} <span id="localDlPercent">0%</span></div>
      <div style="height:4px;background:var(--bg-tertiary);border-radius:2px;overflow:hidden;width:100%">
        <div id="localDlBar" style="height:100%;width:0%;background:var(--accent);transition:width 0.3s;"></div>
      </div>`
    );
  } else {
    setSafeHtml(
      statusEl,
      `<span style="color:var(--text-muted);font-size:11px">${d.localModelMissingHtml || '⚠ Hy-MT model not installed — auto-downloads on start'}${sizeText}</span>`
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
    const statusEl = document.getElementById('translationStatus');
    if (!statusEl) return;
    let bar = document.getElementById('localDlBar');
    let pct = document.getElementById('localDlPercent');
    if (!bar || !pct) {
      setSafeHtml(
        statusEl,
        `<div style="font-size:10px;color:var(--text-muted);margin-bottom:4px">${I18N[currentUiLang].localModelDownloadingHtml || 'Downloading Hy-MT...'} <span id="localDlPercent">${percent}%</span></div>
        <div style="height:4px;background:var(--bg-tertiary);border-radius:2px;overflow:hidden;width:100%">
          <div id="localDlBar" style="height:100%;width:${percent}%;background:var(--accent);transition:width 0.3s;"></div>
        </div>`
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

// Wire up progress listeners once (idempotent)
let _modelProgressWired = false;
function _wireModelProgress() {
  if (_modelProgressWired) return;
  _modelProgressWired = true;
  // Whisper downloads
  if (window.electronAPI?.onWhisperModelProgress) {
    window.electronAPI.onWhisperModelProgress(({ modelName, percent, stage }) => {
      _updateModelCardProgress(`whisper-${modelName}`, percent, stage);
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
function _updateModelCardProgress(cardId, percent, stage) {
  const card = document.querySelector(`.model-card[data-card-id="${cardId}"]`);
  if (!card) return;
  let bar = card.querySelector('.model-card-progress');
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'model-card-progress';
    setSafeHtml(bar, '<div class="model-card-progress-fill"></div><span class="model-card-progress-text"></span>');
    const actions = card.querySelector('.model-card-actions');
    if (actions) actions.parentNode.insertBefore(bar, actions);
  }
  const fill = bar.querySelector('.model-card-progress-fill');
  const text = bar.querySelector('.model-card-progress-text');
  if (fill) fill.style.width = `${percent}%`;
  if (text) text.textContent = (stage && (I18N[currentUiLang] || I18N.ko).downloadStage[stage]) || `${percent}%`;
  if (percent >= 100) {
    setTimeout(() => {
      try {
        renderModels();
      } catch (_e) {}
    }, 600);
  }
}

async function renderModels() {
  _wireModelProgress();
  const D = I18N[currentUiLang] || I18N.ko;
  const grid = document.getElementById('modelsGrid');
  if (!grid) return;

  // Models metadata: translation (Hy-MT3; hyId = local-translator MODELS key) + ASR (Whisper)
  const models = [
    {
      id: 'hy-mt-mt3-1.8b',
      hyId: 'mt3-1.8b',
      whisperKey: null,
      name: 'Hy-MT3 · 1.8B Q4',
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
      name: 'Hy-MT3 · 1.8B Q8',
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
      name: 'Hy-MT3 · 7B Q4',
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
      name: 'Hy-MT3 · 7B Q6',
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
      name: 'Hy-MT3 · 7B Q8',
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
      name: 'Hy-MT3 · 30B-A3B IQ2',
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
      name: 'Hy-MT3 · 30B-A3B Q4',
      desc: 'Largest model at Q4, for 24 GB+ GPUs or 32 GB+ Macs.',
      size: '19.5 GB',
      vram: '24 GB',
      speedKey: 'medium',
      category: 'translation',
      tag: 'MT',
    },
    {
      id: 'whisper-tiny',
      whisperKey: 'tiny',
      name: 'Whisper · Tiny',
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
      name: 'Whisper · Base',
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
      name: 'Whisper · Small',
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
      name: 'Whisper · Medium',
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
      name: 'Whisper · Large v3 Turbo',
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
      name: 'Whisper · Large v3',
      desc: 'Slower than large-v3-turbo but more accurate.',
      size: '~3.1 GB',
      vram: '~4 GB',
      speedKey: 'slow',
      category: 'asr',
      tag: 'ASR',
    },
    {
      // 싱크 엔진: GGML이 아니라 Faster-Whisper-XXL(GPU 자동). whisperKey 대신 syncEngine 마커 사용.
      id: 'whisper-large-v2-sync',
      whisperKey: null,
      syncEngine: true,
      name: 'Whisper · Large v2 Sync',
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
      name: 'Whisper · Large v2 Sync Lite',
      desc: 'Same file as precise, int8, lower VRAM.',
      sizeKey: 'shared',
      size: '~4.4 GB',
      vram: '~3 GB',
      speedKey: 'slow',
      category: 'asr',
      tag: 'ASR',
    },
  ];

  // Check installed status (best-effort) — always fresh from disk
  let installedSet = new Set();
  try {
    if (window.electronAPI?.localModelStatus) {
      for (const m of models.filter((x) => x.hyId)) {
        try {
          const r = await window.electronAPI.localModelStatus(m.hyId);
          if (r?.installed || r?.exists) installedSet.add(m.id);
        } catch (e) {
          console.warn(`[renderModels] ${m.hyId} status:`, e);
        }
      }
    }
    // Whisper models — re-fetch fresh status each time AND fall back to
    // the workspace-cached global if IPC returns empty (some edge cases).
    let whisperStatus = {};
    if (window.electronAPI?.checkModelStatus) {
      try {
        whisperStatus = await window.electronAPI.checkModelStatus();
      } catch (e) {
        console.warn('[renderModels] checkModelStatus failed:', e);
      }
      console.log('[renderModels] Whisper status (fresh):', whisperStatus);
      // Keep the global in sync for the workspace dropdown
      try {
        availableModels = whisperStatus || availableModels || {};
      } catch (_e) {}
    }
    // Merge with any pre-populated global (covers startup race)
    const mergedWhisper = Object.assign({}, availableModels || {}, whisperStatus || {});
    for (const m of models) {
      if (m.whisperKey && mergedWhisper[m.whisperKey]) installedSet.add(m.id);
      // 싱크 엔진은 check-model-status가 'large-v2-sync' 키로 설치 여부를 보고한다.
      if (m.syncEngine && mergedWhisper['large-v2-sync']) installedSet.add(m.id);
    }
    console.log('[renderModels] merged whisper:', mergedWhisper, 'installedSet:', Array.from(installedSet));
  } catch (_e) {
    /* ignore */
  }

  // Hy-MT2 files left by an earlier version: offered for removal, never deleted automatically.
  let hyMt2Sizes = [];
  try {
    hyMt2Sizes = (await window.electronAPI?.localHyMt2Files?.()) || [];
  } catch (_e) {}
  const hyMt2Gb = (hyMt2Sizes.reduce((sum, size) => sum + size, 0) / 1024 ** 3).toFixed(1);
  const hyMt2Row = hyMt2Sizes.length
    ? `<div class="model-section-hint">${_esc(D.hyMt2FilesNote || 'Hy-MT2 model files from an earlier version are still on disk')} (${hyMt2Gb} GB)
        <button class="model-card-btn ghost" data-model-action="delete-hy-mt2">${_esc(D.hyMt2FilesDeleteBtn || 'Remove Hy-MT2 files')}</button></div>`
    : '';

  // Build card HTML helper
  const cardHtml = (m) => {
    const installed = installedSet.has(m.id);
    const badge = installed
      ? `<span class="model-card-badge installed">● ${D.modelInstalled || 'Installed'}</span>`
      : `<span class="model-card-badge available">${D.modelNotInstalled || 'Not installed'}</span>`;
    const downloading = _downloadingModels.has(m.id);
    const actions = installed
      ? `<button class="model-card-btn ghost" data-model-action="delete" data-model-id="${m.id}">${D.modelDeleteBtn || 'Delete'}</button>
         <button class="model-card-btn" disabled>${D.modelReadyBtn || 'Ready'}</button>`
      : downloading
        ? `<button class="model-card-btn primary" disabled>${D.btnDownloading || 'Downloading…'}</button>
           <button class="model-card-btn ghost" data-model-action="cancel-download" data-model-id="${m.id}">${D.btnCancel || 'Cancel'}</button>`
        : `<button class="model-card-btn primary" data-model-action="download" data-model-id="${m.id}">${D.modelDownloadBtn || 'Download'}</button>`;
    const mascot = m.category === 'translation' ? '../../assets/px-mascot-mt.png' : '../../assets/px-model-asr.png';
    const tagColor = m.category === 'translation' ? 'lavender' : 'pink';
    const catAttr = m.category === 'translation' ? 'mt' : 'asr';
    return `
      <div class="model-card model-card-${m.category}" data-card-id="${m.id}" data-cat="${catAttr}">
        <div class="model-card-media">
          <img class="model-card-mascot" src="${mascot}" alt="" aria-hidden="true"/>
          <span class="model-card-tag model-card-tag-${tagColor}">${_esc(m.category === 'translation' ? D.modelTagTranslation || 'MT' : D.modelTagAsr || 'ASR')}</span>
        </div>
        <div class="model-card-head">
          <div class="model-card-info">
            <h3 class="model-card-name">${_esc((D.modelNames && D.modelNames[m.id]) || m.name)}</h3>
            <p class="model-card-desc">${_esc((D.modelDescriptions && D.modelDescriptions[m.id]) || m.desc)}</p>
          </div>
          ${badge}
        </div>
        <div class="model-card-meta">
          <div class="model-card-meta-item">
            <span class="model-card-meta-label">${D.modelMetaSize || 'Size'}</span>
            <span class="model-card-meta-value">${m.sizeKey === 'shared' ? D.modelSizeShared || 'Shared' : m.size}</span>
          </div>
          <div class="model-card-meta-item">
            <span class="model-card-meta-label">${D.modelMetaVram || 'VRAM'}</span>
            <span class="model-card-meta-value">${m.vram}</span>
          </div>
          <div class="model-card-meta-item">
            <span class="model-card-meta-label">${D.modelMetaSpeed || 'Speed'}</span>
            <span class="model-card-meta-value">${(D.modelSpeed && D.modelSpeed[m.speedKey]) || m.speedKey}</span>
          </div>
        </div>
        <div class="model-card-actions">
          ${actions}
        </div>
      </div>`;
  };

  // Group by category: 번역 (translation) and 음성인식 (asr)
  const translationModels = models.filter((m) => m.category === 'translation');
  const asrModels = models.filter((m) => m.category === 'asr');
  const sectionTrTitle = D.modelSectionTranslation || 'Translation Models';
  const sectionAsTitle = D.modelSectionAsr || 'Speech Recognition Models';
  const sectionTrHint = D.modelSectionTranslationHint || 'Text → another language';
  const sectionAsHint = D.modelSectionAsrHint || 'Audio → subtitle text';

  setSafeHtml(
    grid,
    `<section class="model-section">
      <header class="model-section-header">
        <div class="model-section-title-wrap">
          <span class="model-section-dot lavender"></span>
          <h2 class="model-section-title">${sectionTrTitle}</h2>
          <span class="model-section-hint">${sectionTrHint}</span>
        </div>
        <span class="model-section-count">${translationModels.filter((m) => installedSet.has(m.id)).length} / ${translationModels.length}</span>
      </header>
      ${hyMt2Row}
      <div class="model-section-grid">${translationModels.map(cardHtml).join('')}</div>
    </section>
    <section class="model-section">
      <header class="model-section-header">
        <div class="model-section-title-wrap">
          <span class="model-section-dot pink"></span>
          <h2 class="model-section-title">${sectionAsTitle}</h2>
          <span class="model-section-hint">${sectionAsHint}</span>
        </div>
        <span class="model-section-count">${asrModels.filter((m) => installedSet.has(m.id)).length} / ${asrModels.length}</span>
      </header>
      <div class="model-section-grid">${asrModels.map(cardHtml).join('')}</div>
    </section>`
  );

  // Bind download actions
  grid.querySelectorAll('[data-model-action="download"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-model-id');
      const m = models.find((x) => x.id === id);
      if (!m) return;
      // 이미 다운로드 중이면 무시
      if (_downloadingModels.has(m.id)) return;
      if (m.category === 'translation') {
        if (window.electronAPI?.localModelDownload) {
          const D2 = I18N[currentUiLang] || I18N.ko;
          const warning = await localModelFitWarning(m.hyId);
          const question = `${m.name} (${m.size}) — ${D2.confirmDownloadModel || 'Start download?'}`;
          if (!confirm(warning ? `${warning}\n\n${question}` : question)) return;
          _downloadingModels.add(m.id);
          // 카드 재렌더 하여 취소 버튼 노출
          try {
            renderModels();
          } catch (_e) {}
          try {
            _updateModelCardProgress(m.id, 0);
            const result = await window.electronAPI.localModelDownload(m.hyId);
            if (isCancelledDownloadResult(result)) return;
            if (result?.success === false) throw new Error(result.error || 'failed');
          } catch (e) {
            alert(
              `${(I18N[currentUiLang] || I18N.ko).toastDownloadFailed || 'Download failed'}: ${getLocalizedError(e?.message || e)}`
            );
          } finally {
            _downloadingModels.delete(m.id);
            renderModels();
          }
        }
      } else if (m.syncEngine && window.electronAPI?.downloadSyncEngine) {
        const D3 = I18N[currentUiLang] || I18N.ko;
        if (!confirm(`${m.name} (${m.size}) — ${D3.confirmDownloadModel || 'Start download?'}`)) return;
        // 정밀/라이트 카드는 같은 엔진을 공유 → 어느 쪽을 눌러도 두 카드 모두 다운로드 상태로 표시.
        const syncCardIds = ['whisper-large-v2-sync', 'whisper-large-v2-sync-lite'];
        syncCardIds.forEach((cid) => _downloadingModels.add(cid));
        try {
          renderModels();
        } catch (_e) {}
        try {
          syncCardIds.forEach((cid) => _updateModelCardProgress(cid, 0));
          const r = await window.electronAPI.downloadSyncEngine();
          if (isCancelledDownloadResult(r)) return;
          if (r?.success === false) throw new Error(r.error || 'failed');
          // 정밀/라이트는 같은 엔진+모델을 공유 → 한 번 받으면 둘 다 사용 가능.
          availableModels['large-v2-sync'] = true;
          availableModels['large-v2-sync-lite'] = true;
          if (typeof updateModelSelect === 'function') updateModelSelect();
        } catch (e) {
          alert(
            `${(I18N[currentUiLang] || I18N.ko).toastDownloadFailed || 'Download failed'}: ${getLocalizedError(e?.message || e)}`
          );
        } finally {
          syncCardIds.forEach((cid) => _downloadingModels.delete(cid));
          renderModels();
        }
      } else if (m.whisperKey && window.electronAPI?.downloadModel) {
        const D3 = I18N[currentUiLang] || I18N.ko;
        if (!confirm(`Whisper ${m.whisperKey} (${m.size}) — ${D3.confirmDownloadModel || 'Start download?'}`)) return;
        _downloadingModels.add(m.id);
        // 카드 재렌더 하여 취소 버튼 노출
        try {
          renderModels();
        } catch (_e) {}
        try {
          _updateModelCardProgress(m.id, 0);
          const result = await window.electronAPI.downloadModel(m.whisperKey);
          if (isCancelledDownloadResult(result)) return;
          if (result?.success === false) throw new Error(result.error || 'failed');
          availableModels[m.whisperKey] = true;
          if (typeof updateModelSelect === 'function') updateModelSelect();
        } catch (e) {
          alert(
            `${(I18N[currentUiLang] || I18N.ko).toastDownloadFailed || 'Download failed'}: ${getLocalizedError(e?.message || e)}`
          );
        } finally {
          _downloadingModels.delete(m.id);
          renderModels();
        }
      }
    });
  });

  grid.querySelector('[data-model-action="delete-hy-mt2"]')?.addEventListener('click', async (event) => {
    if (!confirm(D.hyMt2FilesConfirm || 'Remove the Hy-MT2 model files?')) return;
    event.currentTarget.disabled = true;
    const result = await window.electronAPI.localHyMt2Delete();
    if (result?.success === false) alert(`${D.toastDeleteFailed || 'Delete failed'}: ${result.error}`);
    renderModels();
  });

  // Bind cancel-download actions
  grid.querySelectorAll('[data-model-action="cancel-download"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-model-id');
      const m = models.find((x) => x.id === id);
      if (!m) return;
      try {
        btn.disabled = true;
        if (m.category === 'translation' && window.electronAPI?.localModelCancel) {
          await window.electronAPI.localModelCancel(m.hyId);
        } else if ((m.whisperKey || m.syncEngine) && window.electronAPI?.whisperModelCancel) {
          await window.electronAPI.whisperModelCancel();
        }
      } catch (_e) {}
      // 진행 플래그는 download 핵들러의 finally 에서 해제됨
    });
  });

  // Bind delete actions
  grid.querySelectorAll('[data-model-action="delete"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-model-id');
      const m = models.find((x) => x.id === id);
      if (!m) return;
      const D4 = I18N[currentUiLang] || I18N.ko;
      if (!confirm(`${m.name} — ${D4.confirmDeleteModel || 'Delete this model?'}`)) return;
      try {
        btn.disabled = true;
        btn.textContent = (I18N[currentUiLang] || I18N.ko).btnDeleting || 'Deleting…';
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
        alert(`${(I18N[currentUiLang] || I18N.ko).toastDeleteFailed || 'Delete failed'}: ${e?.message || e}`);
        renderModels();
      }
    });
  });
}
window.renderModels = renderModels;
