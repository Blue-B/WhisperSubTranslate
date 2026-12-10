const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, session } = require('electron');

const SOURCE_ROOT = path.resolve(__dirname, '../..');
let mainWindow = null;
let cleaningUp = false;
let quitRequested = false;

try {
  app.setName('Cueaxis');
  app.setAppUserModelId('com.cueaxis.app');
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
} catch (error) {
  console.warn('[App] Failed to apply desktop identity:', error.message);
}

function resolvePortableUserData() {
  if (process.env.WHISPER_PORTABLE_DATA) return process.env.WHISPER_PORTABLE_DATA;
  const executableDirectory = app.isPackaged ? path.dirname(process.execPath) : SOURCE_ROOT;
  const marker = path.join(executableDirectory, 'portable-data');
  return fs.existsSync(marker) ? marker : null;
}

try {
  const portableDirectory = resolvePortableUserData();
  if (portableDirectory) {
    fs.mkdirSync(portableDirectory, { recursive: true });
    app.setPath('userData', portableDirectory);
  } else {
    // Moves the WhisperSubTranslate data folder of 2.5.x to Cueaxis once (services/data-folder.js).
    app.setPath('userData', require('./services/data-folder').resolveDataFolder(app.getPath('appData')));
  }
  // Model folders of 2.5.x (_models, hy-mt-models, ...) move under models/speech and models/translation.
  require('./services/data-folder').migrateModelFolders(app.getPath('userData'));
} catch (error) {
  console.warn('[Portable] Failed to redirect userData:', error.message);
}

// Portable userData must be selected before loading services: translator and model
// modules resolve their persistent paths during initialization.
const transcription = require('./services/transcription');
const errLogger = require('./services/error-logger');
const { createWindow, isTrustedIpcSender } = require('./window');
const { registerTranscriptionHandlers } = require('./ipc/transcription');
const { registerTranslationHandlers } = require('./ipc/translation');
const { registerModelHandlers, cleanupModels } = require('./ipc/models');
const { registerFileHandlers } = require('./ipc/files');
const { registerHistoryHandlers } = require('./ipc/history');
const { checkForUpdates, registerSettingsHandlers } = require('./ipc/settings');
const appUpdater = require('./services/app-updater');
const cudaPack = require('./services/cuda-pack');
const C = require('../shared/ipc-channels');

// Work that pauses the NVIDIA pack installation: it runs CUDA in this process. Model downloads only use the network
// and run alongside the pack (the first-run setup downloads all three at once).
const PACK_JOB_CHANNELS = new Set([C.EXTRACT_SUBTITLES, C.TRANSLATE_SUBTITLE]);

// Work that pauses the background update download until the app is idle again.
const JOB_CHANNELS = new Set([
  C.EXTRACT_SUBTITLES,
  C.TRANSLATE_SUBTITLE,
  C.DOWNLOAD_MODEL,
  C.DOWNLOAD_SYNC_ENGINE,
  C.DOWNLOAD_SPEAKER_DIARIZATION,
  C.LOCAL_MODEL_DOWNLOAD,
]);

// Development only: WST_DEV_PACK=1 together with WST_CUDA_PACK_ORIGIN=http://127.0.0.1:<port> serves the pack from a
// local mock server (see docs/CUDA-PACK-DEV.md). Without the flag, or with anything but a loopback http address, the
// origin is ignored.
function devPackOrigin() {
  if (process.env.WST_DEV_PACK !== '1') return '';
  const raw = process.env.WST_CUDA_PACK_ORIGIN || '';
  try {
    const url = new URL(raw);
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    return url.protocol === 'http:' && loopback ? url.origin : '';
  } catch (_error) {
    return '';
  }
}

// The NVIDIA CUDA pack (not in the Windows zip) is only managed by packaged Windows builds.
let cudaPackManager = null;
function cudaPackInstance() {
  if (!cudaPackManager) {
    cudaPackManager = cudaPack.configure({
      enabled: process.platform === 'win32' && app.isPackaged,
      manifest: require('./services/cuda-pack-manifest.json'),
      resourcesDir: process.resourcesPath,
      userDataDir: app.getPath('userData'),
      hasNvidia: () => transcription.hasNvidiaGpu(),
      testOrigin: devPackOrigin(),
    });
    cudaPackManager.onStatus((status) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(C.CUDA_PACK_STATUS, status);
    });
  }
  return cudaPackManager;
}

// 모든 IPC 핸들러는 앱 창의 렌더러가 보낸 요청만 처리한다.
const trustedIpcMain = {
  handle: (channel, handler) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (!isTrustedIpcSender(event, mainWindow)) throw new Error(`Blocked IPC from untrusted sender: ${channel}`);
      if (!JOB_CHANNELS.has(channel)) return handler(event, ...args);
      if (!PACK_JOB_CHANNELS.has(channel)) return appUpdater.runJob(() => handler(event, ...args));
      return appUpdater.runJob(() => cudaPackInstance().runJob(() => handler(event, ...args)));
    }),
};

errLogger.setElectronApp(app);
registerTranscriptionHandlers(trustedIpcMain, transcription);
registerTranslationHandlers(trustedIpcMain, transcription.translator);
registerModelHandlers(trustedIpcMain, transcription, () => mainWindow);
registerFileHandlers(trustedIpcMain, () => mainWindow);
registerHistoryHandlers(trustedIpcMain, app);
registerSettingsHandlers(trustedIpcMain, app, transcription);

process.on('uncaughtException', (error) => {
  errLogger.logError('main:uncaughtException', error?.message || String(error), error);
  console.error('[uncaughtException]', error);
});
process.on('unhandledRejection', (reason) => {
  errLogger.logError('main:unhandledRejection', reason?.message || String(reason), reason);
  console.error('[unhandledRejection]', reason);
});

function openMainWindow() {
  mainWindow = createWindow(app, transcription, checkForUpdates);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Deny by default: the app asks for no camera, microphone, location, notifications and so on. Only writing plain text
// to the clipboard (the Copy buttons) is allowed.
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write']);

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(ALLOWED_PERMISSIONS.has(permission))
  );
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => ALLOWED_PERMISSIONS.has(permission));
  if (!app.isPackaged) {
    app.commandLine.appendSwitch('js-flags', '--expose-gc');
    try {
      // Dev runs only drop the HTTP cache (stale renderer files); clearing storage wiped the developer's settings.
      await session.defaultSession.clearCache();
    } catch (error) {
      console.log('[Cache] Failed to clear cache:', error.message);
    }
  }
  // 로컬 번역(CUDA)이 처음 초기화되기 전에 저장된 GPU 지정을 적용한다.
  try {
    transcription.applyGpuSelection(transcription.translator.loadApiKeys()?.selectedDevice);
  } catch (error) {
    console.warn('[GPU] Failed to apply saved GPU selection:', error.message);
  }
  // Links an installed pack (also after an app update) before any job can ask for CUDA; downloads it if missing.
  // It asks whether an NVIDIA card is there, so it starts when that probe has answered: the probe no longer holds
  // the window back.
  transcription.warmGpuProbes();
  transcription.warmGpuInfo().then(() => cudaPackInstance().start());
  openMainWindow();
  if (process.platform === 'win32' && app.isPackaged) {
    appUpdater.cleanupLeftovers(path.dirname(process.execPath)).catch(() => {});
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) openMainWindow();
});
app.on('child-process-gone', (_event, details) => {
  if (details?.reason && details.reason !== 'clean-exit') {
    console.error('[child-process-gone]', JSON.stringify(details));
    errLogger.logError('main:child-process-gone', `${details.type}:${details.reason}`, details);
  }
});
app.on('before-quit', (event) => {
  if (quitRequested) return;
  event.preventDefault();
  if (cleaningUp) return;
  cleaningUp = true;
  transcription.stop();
  Promise.allSettled([
    cleanupModels(),
    transcription.forceMemoryCleanup('cuda', true),
    // A downloaded update the user did not restart for is swapped in after this normal exit.
    appUpdater.applyUpdate(false),
  ]).finally(() => {
    cleaningUp = false;
    quitRequested = true;
    app.quit();
  });
});

process.on('SIGINT', () => app.quit());
process.on('SIGTERM', () => app.quit());
