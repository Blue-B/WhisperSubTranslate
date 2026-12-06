const { contextBridge, ipcRenderer, webUtils } = require('electron');

// E2E 테스트 신호 (process.env.E2E_SMOKE=1일 때만)
if (process.env.E2E_SMOKE === '1') {
  contextBridge.exposeInMainWorld('__E2E__', true);
}

// 간소화된 Electron API (파일 경로 안전 처리)
contextBridge.exposeInMainWorld('electronAPI', {
  // 자막 추출 (단일 파일)
  extractSubtitles: (data) => {
    return ipcRenderer.invoke('extract-subtitles', data);
  },

  // 파일 선택 다이얼로그
  showOpenDialog: (options) => {
    return ipcRenderer.invoke('show-open-dialog', options);
  },

  // 모델 상태 확인
  checkModelStatus: () => {
    return ipcRenderer.invoke('check-model-status');
  },

  // 모델 다운로드
  downloadModel: (modelName) => {
    return ipcRenderer.invoke('download-model', modelName);
  },
  // Whisper GGML 다운로드 취소
  whisperModelCancel: () => ipcRenderer.invoke('whisper-model-cancel'),

  // Whisper 모델 삭제
  deleteWhisperModel: (modelName) => {
    return ipcRenderer.invoke('delete-whisper-model', modelName);
  },

  // 싱크 엔진(large-v2-sync) 사전 다운로드 / 삭제
  downloadSyncEngine: () => ipcRenderer.invoke('download-sync-engine'),
  deleteSyncEngine: () => ipcRenderer.invoke('delete-sync-engine'),

  // 화자 변경 '-' 표시(실험 기능) 엔진 상태 / 다운로드 / 그 다운로드만 취소.
  speakerDiarizationStatus: () => ipcRenderer.invoke('speaker-diarization-status'),
  downloadSpeakerDiarization: () => ipcRenderer.invoke('download-speaker-diarization'),
  cancelSpeakerDiarizationDownload: () => ipcRenderer.invoke('cancel-speaker-diarization-download'),

  // Whisper 다운로드 진행률 구독
  onWhisperModelProgress: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('whisper-model-progress', handler);
    return () => ipcRenderer.removeListener('whisper-model-progress', handler);
  },

  // 파일 위치 열기
  openFileLocation: (filePath) => {
    return ipcRenderer.invoke('open-file-location', filePath);
  },

  // 폴더 열기
  openFolder: (folderPath) => {
    return ipcRenderer.invoke('open-folder', folderPath);
  },

  // 만들어진 .srt 자막 파일의 텍스트 (처리 화면의 자막 문서가 읽는다)
  readSrtText: (filePath) => {
    return ipcRenderer.invoke('read-srt-text', filePath);
  },

  // Models page storage block: folder path, bytes used by all models, free space
  getModelsStorage: () => ipcRenderer.invoke('get-models-storage'),

  // 모델 저장 폴더 열기 (경로는 main이 결정한다)
  openModelsFolder: (kind) => {
    return ipcRenderer.invoke('open-models-folder', kind);
  },

  // 히스토리 포렌식-안전 삭제 (localStorage 키 + LevelDB 디스크 공간 회수)
  secureClearHistory: () => {
    return ipcRenderer.invoke('secure-clear-history');
  },
  // userData/history.json 파일 상태 읽기/쓰기 — localStorage 대신 계속성 보장
  historyLoad: () => ipcRenderer.invoke('history-load'),
  historySave: (list) => ipcRenderer.invoke('history-save', list),

  // 현재 처리 중지
  stopCurrentProcess: () => {
    return ipcRenderer.invoke('stop-current-process');
  },

  // ========== 번역 관련 API ==========

  // API 키 저장
  saveApiKeys: (keys) => {
    return ipcRenderer.invoke('save-api-keys', keys);
  },

  // API 키 불러오기
  loadApiKeys: () => {
    return ipcRenderer.invoke('load-api-keys');
  },

  // 공급자 기본값 (기본 프롬프트 · 기본 모델명 · 지원 형식)
  getProviderDefaults: () => {
    return ipcRenderer.invoke('get-provider-defaults');
  },

  // 공급자의 모델 목록 조회 (설정 UI 새로고침 버튼)
  listProviderModels: (payload) => {
    return ipcRenderer.invoke('list-provider-models', payload);
  },

  // API 키 유효성 검사 (임시 키 지원)
  validateApiKeys: (tempKeys) => {
    return ipcRenderer.invoke('validate-api-keys', tempKeys);
  },

  // 자막 번역
  translateSubtitle: (data) => {
    return ipcRenderer.invoke('translate-subtitle', data);
  },

  // 외부 링크 열기 (기본 브라우저에서)
  openExternal: (url) => {
    return ipcRenderer.invoke('open-external', url);
  },

  // 오디오 파일을 base64 data URL로 가져오기
  getAudioData: (filename) => {
    return ipcRenderer.invoke('get-audio-data', filename);
  },

  getDiagnostics: () => ipcRenderer.invoke('get-diagnostics'),
  buildErrorReport: (input) => ipcRenderer.invoke('build-error-report', input),
  recordJobResult: (result) => ipcRenderer.invoke('record-job-result', result),
  sendErrorReport: () => ipcRenderer.invoke('send-error-report'),
  openErrorLogLocation: () => ipcRenderer.invoke('open-error-log-location'),
  // Settings > About: the app data folder (settings and models), its size, and opening it
  getAppDataInfo: () => ipcRenderer.invoke('get-app-data-info'),
  openAppDataFolder: () => ipcRenderer.invoke('open-app-data-folder'),

  // 내려받아 둔 업데이트로 다시 시작
  installUpdate: () => ipcRenderer.invoke('install-update'),

  // 현재 버전 가져오기
  getCurrentVersion: () => {
    return ipcRenderer.invoke('get-current-version');
  },

  // GPU 정보 가져오기
  getGpuInfo: () => {
    return ipcRenderer.invoke('get-gpu-info');
  },

  // NVIDIA CUDA 가속 팩(첫 실행 때 내려받음) 상태
  retryCudaPack: () => ipcRenderer.invoke('cuda-pack-retry'),
  onCudaPackStatus: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('cuda-pack-status', handler);
    return () => ipcRenderer.removeListener('cuda-pack-status', handler);
  },

  // 안전한 파일 경로 추출 (개선된 버전)
  getFilePathFromFile: (file) => {
    console.log('getFilePathFromFile called with:', {
      name: file.name,
      path: file.path,
      type: file.type,
      size: file.size,
    });

    // 방법 1: webUtils 사용 (최신 Electron 권장)
    try {
      if (webUtils && webUtils.getPathForFile) {
        const filePath = webUtils.getPathForFile(file);
        console.log('[OK] webUtils.getPathForFile success:', filePath);
        return filePath;
      }
    } catch (error) {
      console.error('[ERROR] webUtils.getPathForFile failed:', error);
    }

    // 방법 2: 직접 file.path 접근 (폴백)
    if (file.path && typeof file.path === 'string' && file.path.trim()) {
      console.log('[OK] Using file.path fallback:', file.path);
      return file.path;
    }

    // 방법 3: 실패 시 파일명만이라도 반환
    console.error('[ERROR] Cannot extract file path, using name only:', file.name);
    return file.name; // 최소한 파일명은 반환
  },

  // Local Hy-MT model
  localModelList: () => ipcRenderer.invoke('local-model-list'),
  localModelStatus: (modelId) => ipcRenderer.invoke('local-model-status', modelId),
  localModelDownload: (modelId) => ipcRenderer.invoke('local-model-download', modelId),
  localModelCancel: (modelId) => ipcRenderer.invoke('local-model-cancel', modelId),
  localModelDelete: (modelId) => ipcRenderer.invoke('local-model-delete', modelId),
  localHyMt2Files: () => ipcRenderer.invoke('local-hy-mt2-files'),
  localHyMt2Delete: () => ipcRenderer.invoke('local-hy-mt2-delete'),
  localModelFit: (modelId) => ipcRenderer.invoke('local-model-fit', modelId),
  onLocalModelProgress: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('local-model-progress', handler);
    return () => ipcRenderer.removeListener('local-model-progress', handler);
  },

  // 진행률 업데이트 리스너
  onProgressUpdate: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('progress-update', handler);
    return () => ipcRenderer.removeListener('progress-update', handler);
  },

  // 출력 업데이트 리스너
  onOutputUpdate: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('output-update', handler);
    return () => ipcRenderer.removeListener('output-update', handler);
  },

  // 번역 진행률 리스너
  onTranslationProgress: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('translation-progress', handler);
    return () => ipcRenderer.removeListener('translation-progress', handler);
  },

  // 업데이트 알림 리스너 (main → renderer 푸시)
  onUpdateAvailable: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('update-available', handler);
    return () => ipcRenderer.removeListener('update-available', handler);
  },
});
