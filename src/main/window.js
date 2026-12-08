const path = require('path');
const { fileURLToPath, pathToFileURL } = require('url');
const { BrowserWindow, Menu, dialog, screen, shell } = require('electron');
const C = require('../shared/ipc-channels');
const { isAllowedExternalUrl } = require('./ipc/files');
const appUpdater = require('./services/app-updater');
const errLogger = require('./services/error-logger');

const SOURCE_ROOT = path.resolve(__dirname, '../..');
const RENDERER_FILE = path.join(SOURCE_ROOT, 'src', 'renderer', 'index.html');
let rendererReloadTimes = [];

// 권한 있는 IPC는 앱 창의 최상위 프레임에 로드된 앱 렌더러(index.html)에서 온 것만 받는다.
function isTrustedIpcSender(event, window) {
  const frame = event?.senderFrame;
  if (!window || window.isDestroyed() || event.sender !== window.webContents || !frame || frame.parent) return false;
  try {
    return path.relative(RENDERER_FILE, fileURLToPath(frame.url)) === '';
  } catch (_error) {
    return false;
  }
}

// The layout needs 232 px of sidebar and a 320 px inspector beside the list; below 1100 px the inspector moves under
// the list. These minimums keep every control reachable (Create button, sheets) without page scrolling.
const MIN_WINDOW_WIDTH = 1040;
const MIN_WINDOW_HEIGHT = 680;

// 1280x820 on a roomy screen, clamped to the work area of smaller ones (1366x768 laptops, high Windows scaling).
function initialWindowSize() {
  let area = { width: 1280, height: 820 };
  try {
    area = screen.getPrimaryDisplay().workAreaSize;
  } catch (_error) {
    /* no display information: keep the defaults */
  }
  return {
    width: Math.max(MIN_WINDOW_WIDTH, Math.min(1280, area.width)),
    height: Math.max(MIN_WINDOW_HEIGHT, Math.min(820, area.height)),
  };
}

function createWindow(app, transcription, checkForUpdates) {
  const window = new BrowserWindow({
    ...initialWindowSize(),
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    title: 'WhisperSubTranslate',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(SOURCE_ROOT, 'src', 'preload', 'index.js'),
      webSecurity: true,
      devTools: !app.isPackaged,
      autoplayPolicy: 'no-user-gesture-required',
    },
    icon: path.join(SOURCE_ROOT, 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
  });

  transcription.setMainWindow(window);
  window.once('ready-to-show', () => window.show());
  try {
    const csp = [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' data: blob:",
      "media-src 'self' data: blob:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "form-action 'none'",
      "worker-src 'none'",
    ].join('; ');
    window.webContents.session.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] },
      });
    });
  } catch (error) {
    console.log('[Security] Failed to register CSP header:', error.message);
  }

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      shell.openExternal(url).catch((error) => console.log('[Security] Failed to open external URL:', error.message));
    } else {
      console.warn('[Security] Blocked window.open for non-allowlisted URL:', url);
    }
    return { action: 'deny' };
  });
  const rendererUrl = pathToFileURL(RENDERER_FILE).href;
  window.webContents.on('will-navigate', (event, url) => {
    if (url === rendererUrl) return;
    event.preventDefault();
    if (isAllowedExternalUrl(url)) shell.openExternal(url);
    else console.warn('[Security] Blocked navigation to:', url);
  });

  window.loadFile(RENDERER_FILE);
  window.webContents.on('did-finish-load', async () => {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    try {
      const settings = transcription.translator.apiKeys || {};
      // The anonymous daily numbers: GPU vendor class, models, engine, job counts (see services/usage-stats.js).
      // Development runs, automated tests and trial builds (WST_NO_TELEMETRY=1) only check for updates: their
      // throwaway profiles would each count as a new user.
      const noTelemetry = !app.isPackaged || process.env.E2E_SMOKE === '1' || process.env.WST_NO_TELEMETRY === '1';
      let vendorId;
      try {
        const gpu = await app.getGPUInfo('basic');
        vendorId = (gpu?.gpuDevice?.find((device) => device.active) || gpu?.gpuDevice?.[0])?.vendorId;
      } catch (_error) {
        /* unknown vendor: counted as none */
      }
      const hasNvidia = transcription.hasNvidiaGpu();
      const usageFields = require('./services/usage-stats').collect(
        app.getPath('userData'),
        settings,
        vendorId,
        hasNvidia,
        hasNvidia ? transcription.nvidiaVramGB() : null
      );
      const result = await checkForUpdates(settings, noTelemetry ? { endpoint: '' } : { usageFields });
      if (result?.hasUpdate && !window.isDestroyed()) {
        const send = (status) => {
          if (!window.isDestroyed()) window.webContents.send(C.UPDATE_AVAILABLE, status);
        };
        send(appUpdater.offer(result, settings.autoDownloadUpdates !== false, send));
      }
    } catch (error) {
      console.error('[Update] Auto-check failed:', error.message);
    }
  });
  window.webContents.session.clearCache();

  try {
    Menu.setApplicationMenu(null);
    window.setMenuBarVisibility(false);
  } catch (error) {
    console.log('[Menu] Failed to hide application menu:', error.message);
  }
  window.webContents.on('context-menu', (event) => event.preventDefault());
  window.webContents.on('render-process-gone', (_event, details) => {
    const reason = details?.reason || 'unknown';
    console.error('[render-process-gone]', JSON.stringify(details));
    errLogger.logError('main:render-process-gone', reason, details);
    if (reason === 'clean-exit' || reason === 'killed') return;
    transcription.terminateCurrentProcess();
    const now = Date.now();
    rendererReloadTimes = rendererReloadTimes.filter((time) => now - time < 30000);
    rendererReloadTimes.push(now);
    if (rendererReloadTimes.length > 3) {
      try {
        dialog.showErrorBox(
          'WhisperSubTranslate',
          `The app window crashed repeatedly and auto-recovery was stopped.\nReason: ${reason}\n\nPlease restart the app. Details were written to errors.log.`
        );
      } catch (_error) {}
      return;
    }
    if (!window.isDestroyed()) {
      try {
        window.webContents.reload();
      } catch (_error) {}
    }
  });
  window.on('closed', () => {
    transcription.setMainWindow(null);
    transcription.forceMemoryCleanup('cuda');
  });
  return window;
}

module.exports = { createWindow, isTrustedIpcSender };
