const path = require('path');
const fs = require('fs');
const { randomUUID } = require('crypto');
const axios = require('axios');
const C = require('../../shared/ipc-channels');
const EnhancedSubtitleTranslator = require('../services/translator');
const appUpdater = require('../services/app-updater');
const { writeFileAtomic } = require('../services/file-safety');
const { isAllowedExternalUrl, openPathSafely } = require('./files');
const appData = require('../services/app-data');
const errorReport = require('../services/error-report');
const usageStats = require('../services/usage-stats');

const CURRENT_VERSION = require('../../../package.json').version;
const GITHUB_REPO = 'blue-b/WhisperSubTranslate';
// Base URL of the update worker in infra/update-worker (e.g. https://wst-update.example.workers.dev).
// Empty: the update check asks the GitHub API directly and no install id is sent.
const UPDATE_ENDPOINT = 'https://wst-update.foliyo.workers.dev';
const USAGE_ID_FILE = 'usage-id.json';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ALLOWED_AUDIO_FILES = new Set(['nya.wav']);
const AUDIO_DIR = 'assets';
const SOURCE_ROOT = path.resolve(__dirname, '../../..');

// The interface language a user who never chose one sees: the system language, as in the renderer.
function systemUiLanguage() {
  try {
    const base = String(require('electron').app.getLocale() || '')
      .toLowerCase()
      .split(/[-_]/)[0];
    return ['ko', 'en', 'ja', 'zh', 'pl'].includes(base) ? base : 'en';
  } catch (_error) {
    return 'en';
  }
}

// Unsaved settings laid over the saved ones for a model list or key check. A base URL the caller changed never
// receives a saved key: the key has to come in the same call, so a changed address cannot collect the stored key.
function mergeTemporaryKeys(saved, temporary) {
  const merged = { ...saved, ...(temporary || {}) };
  const defaults = EnhancedSubtitleTranslator.PROVIDER_DEFAULTS;
  for (const provider of ['openai', 'gemini', 'claude']) {
    const urlKey = `${provider}BaseUrl`;
    if (!temporary || temporary[urlKey] === undefined || temporary[provider]) continue;
    const asked = String(temporary[urlKey] || '').trim() || defaults[provider].baseUrl;
    const stored = String(saved[urlKey] || '').trim() || defaults[provider].baseUrl;
    if (asked.replace(/\/+$/, '') !== stored.replace(/\/+$/, '')) merged[provider] = '';
  }
  return merged;
}

// The anonymous usage count: one worker request per UTC day with a random install id kept in userData.
// Returns null (ask GitHub without an id) when statistics are off, the endpoint is unset, today was
// already counted, or the id cannot be stored.
async function fetchFromUpdateWorker(settings, endpoint, userDataDir, now, usageFields = null) {
  if (!endpoint || settings.usageStats === false || !userDataDir) return null;
  const file = path.join(userDataDir, USAGE_ID_FILE);
  let usage = {};
  try {
    usage = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_error) {}
  const day = now.toISOString().slice(0, 10);
  if (usage.lastReportDay === day) return null;
  try {
    if (!UUID_PATTERN.test(usage.installId)) {
      usage = { installId: randomUUID() };
      writeFileAtomic(file, JSON.stringify(usage));
    }
    const query = new URLSearchParams({
      v: CURRENT_VERSION,
      lang: settings.uiLanguage || systemUiLanguage(),
      id: usage.installId,
      ...(usageFields?.fields || {}),
    });
    const response = await axios.get(`${endpoint}/v1/update?${query}`, { timeout: 10000 });
    if (typeof response.data?.tag_name !== 'string') throw new Error('Update worker returned no release');
    writeFileAtomic(file, JSON.stringify({ ...usage, lastReportDay: day }));
    usageFields?.commit?.(); // the counters start again from the ping that went through
    return response.data;
  } catch (error) {
    console.warn('[Update] Update worker unavailable, asking GitHub:', error.message);
    return null;
  }
}

async function checkForUpdates(settings = {}, options = {}) {
  const {
    endpoint = UPDATE_ENDPOINT,
    userDataDir = require('electron').app?.getPath('userData'),
    now = new Date(),
    usageFields = null,
  } = options;
  try {
    const release =
      (await fetchFromUpdateWorker(settings, endpoint, userDataDir, now, usageFields)) ||
      (
        await axios.get(
          `${appUpdater.UPDATE_TEST_ORIGIN || 'https://api.github.com'}/repos/${GITHUB_REPO}/releases/latest`,
          { timeout: 10000 }
        )
      ).data;
    const latestVersion = release.tag_name.replace(/^v/, '');
    if (!/^\d+\.\d+\.\d+$/.test(latestVersion)) return { hasUpdate: false, error: 'Invalid release version' };
    let releaseUrl = release.html_url;
    try {
      const parsed = new URL(releaseUrl);
      parsed.search = '';
      parsed.hash = '';
      releaseUrl = parsed.href;
    } catch (_error) {}
    if (!isAllowedExternalUrl(releaseUrl)) return { hasUpdate: false, error: 'Invalid release URL' };
    return {
      hasUpdate: appUpdater.compareVersions(latestVersion, CURRENT_VERSION) > 0,
      currentVersion: CURRENT_VERSION,
      latestVersion,
      releaseUrl,
      releaseName: release.name || `v${latestVersion}`,
      windowsAssets: appUpdater.pickWindowsAssets(release, latestVersion),
    };
  } catch (error) {
    return { hasUpdate: false, error: error.message };
  }
}

function registerSettingsHandlers(ipcMain, app, transcription) {
  const translator = transcription.translator;
  ipcMain.handle(C.GET_DIAGNOSTICS, () => {
    const gpu = transcription.getGpuStatus();
    return {
      version: CURRENT_VERSION,
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron,
      whisper: 'v1.9.1',
      cudaAvailable: !!(gpu.available && gpu.cudaCompatible),
      vulkanAvailable: !!gpu.vulkanAvailable,
      ...require('../services/error-logger').getDiagnosticSummary(),
    };
  });
  // The report the user sees before anything is shared: redacted text, the payload that would be sent, and a
  // prefilled GitHub issue address. Sending uses this built payload, never an object from the renderer.
  let lastReportPayload = null;
  ipcMain.handle(C.BUILD_ERROR_REPORT, (_event, input) => {
    const report = errorReport.buildErrorReport({
      ...(input && typeof input === 'object' ? input : {}),
      version: CURRENT_VERSION,
    });
    lastReportPayload = report.payload;
    const title = `Error ${report.payload.errorCode}: ${report.payload.reason.slice(0, 80)}`;
    return { ...report, issueUrl: errorReport.githubIssueUrl(GITHUB_REPO, title, report.text) };
  });
  // Opt-in, per report: only sent when the user presses the button. Needs the same random install id as the daily count.
  ipcMain.handle(C.SEND_ERROR_REPORT, async () => {
    try {
      const payload = lastReportPayload;
      if (!payload) return { success: false, error: 'invalid report' };
      const userDataDir = app.getPath('userData');
      const file = path.join(userDataDir, USAGE_ID_FILE);
      let usage = {};
      try {
        usage = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (_error) {}
      if (!UUID_PATTERN.test(usage.installId)) {
        usage = { ...usage, installId: randomUUID() };
        writeFileAtomic(file, JSON.stringify(usage));
      }
      const response = await axios.post(
        `${UPDATE_ENDPOINT}/v1/report`,
        { id: usage.installId, version: CURRENT_VERSION, os: process.platform, payload },
        { timeout: 15000, headers: { 'content-type': 'application/json' }, maxBodyLength: 32 * 1024 }
      );
      // 201 stored, 200 'duplicate' (the same report was already sent): both mean the developer has it.
      return { success: true, duplicate: response.data?.duplicate === true };
    } catch (error) {
      const status = error?.response?.status;
      return { success: false, error: status === 429 ? 'rate-limited' : status ? `http-${status}` : 'unavailable' };
    }
  });
  // One finished job for the anonymous daily counts: only ok and a short error code are kept.
  ipcMain.handle(C.RECORD_JOB_RESULT, (_event, result) => {
    if (!result || typeof result !== 'object') return false;
    // Statistics off: nothing is counted (otherwise counts would pile up and go out when it is turned back on).
    if (translator.loadApiKeys()?.usageStats === false) return false;
    usageStats.recordJob(app.getPath('userData'), {
      ok: !!result.ok,
      code: typeof result.code === 'string' ? result.code : '',
    });
    return true;
  });
  ipcMain.handle(C.OPEN_ERROR_LOG_LOCATION, async () => {
    try {
      const { shell } = require('electron');
      const logPath = require('../services/error-logger').getLogPath();
      const exists = fs.existsSync(logPath);
      if (exists) shell.showItemInFolder(logPath);
      else if (await shell.openPath(path.dirname(logPath))) return { success: false };
      return { success: true, exists };
    } catch (_error) {
      return { success: false };
    }
  });
  // The folder is always the app's own userData: the renderer passes no path.
  ipcMain.handle(C.GET_APP_DATA_INFO, async () => {
    try {
      return await appData.getAppDataInfo({
        userDataDir: app.getPath('userData'),
        speechModelsDir: transcription.getGgmlModelsDir?.(),
      });
    } catch (_error) {
      return null;
    }
  });
  ipcMain.handle(C.OPEN_APP_DATA_FOLDER, async () => {
    try {
      return { success: await openPathSafely(app.getPath('userData')) };
    } catch (_error) {
      return { success: false };
    }
  });
  ipcMain.handle(C.SAVE_API_KEYS, (_event, keys) => {
    try {
      const result = translator.saveApiKeys(keys);
      if (keys && 'selectedDevice' in keys) transcription.applyGpuSelection(keys.selectedDevice);
      if (result && keys?.autoDownloadUpdates === false) appUpdater.disable();
      return { success: !!result, insecure: !!result?.insecure };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
  ipcMain.handle(C.LOAD_API_KEYS, () => {
    try {
      return { success: true, keys: translator.loadApiKeys() };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
  ipcMain.handle(C.GET_PROVIDER_DEFAULTS, () => ({
    success: true,
    defaults: {
      prompts: {
        translationPrompt: EnhancedSubtitleTranslator.DEFAULT_SYSTEM_PROMPT,
        contextPrompt: EnhancedSubtitleTranslator.DEFAULT_CONTEXT_SYSTEM_PROMPT,
      },
      providers: EnhancedSubtitleTranslator.PROVIDER_DEFAULTS,
      modelPresets: EnhancedSubtitleTranslator.PROVIDER_MODEL_PRESETS,
      formats: EnhancedSubtitleTranslator.PROVIDER_FORMATS,
    },
  }));
  ipcMain.handle(C.LIST_PROVIDER_MODELS, async (_event, { method, tempKeys } = {}) => {
    try {
      const source = new EnhancedSubtitleTranslator();
      source.apiKeys = mergeTemporaryKeys(source.apiKeys, tempKeys);
      return { success: true, models: await source.listModels(source.resolveProvider(method)) };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
  ipcMain.handle(C.VALIDATE_API_KEYS, async (_event, tempKeys) => {
    try {
      if (tempKeys && Object.keys(tempKeys).length) {
        const temporary = new EnhancedSubtitleTranslator();
        temporary.apiKeys = mergeTemporaryKeys(temporary.apiKeys, tempKeys);
        return { success: true, results: await temporary.validateApiKeys() };
      }
      return { success: true, results: await translator.validateApiKeys() };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle(C.GET_CURRENT_VERSION, () => CURRENT_VERSION);
  ipcMain.handle(C.INSTALL_UPDATE, async () => {
    if (appUpdater.isBusy()) return { success: false, busy: true };
    if (!(await appUpdater.applyUpdate(true))) return { success: false };
    app.quit();
    return { success: true };
  });
  // Asked at every start and by several screens: the probes run without blocking the main process.
  ipcMain.handle(C.GET_GPU_INFO, async () => {
    await transcription.warmGpuProbes();
    return transcription.getGpuStatus({ probe: false });
  });
  ipcMain.handle(C.CUDA_PACK_RETRY, () => {
    const cudaPack = require('../services/cuda-pack');
    cudaPack.retry();
    return cudaPack.getStatus();
  });
  ipcMain.handle(C.GET_AUDIO_DATA, (_event, filename) => {
    try {
      if (typeof filename !== 'string' || path.basename(filename) !== filename || !ALLOWED_AUDIO_FILES.has(filename)) {
        return null;
      }
      // 패키지에서는 extraResources가 assets/nya.wav를 resources/nya.wav로 복사하므로 경로가 다르다.
      const base = app.isPackaged ? process.resourcesPath : path.join(SOURCE_ROOT, AUDIO_DIR);
      const file = path.join(base, filename);
      if (!fs.existsSync(file)) return null;
      return `data:audio/wav;base64,${fs.readFileSync(file).toString('base64')}`;
    } catch (error) {
      console.error('[Audio] Failed to read audio file:', error.message);
      return null;
    }
  });
}

module.exports = {
  mergeTemporaryKeys,
  checkForUpdates,
  registerSettingsHandlers,
};
