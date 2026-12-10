'use strict';

// In-app update for the Windows portable build: download the release zip while the app is idle,
// verify it against the release's .sha256, extract it beside the app folder, and let a detached
// PowerShell helper swap the folders after the app exits. Linux/mac and unsuitable installs keep
// the banner that links to the release page.

// Inside Electron, 'fs' treats every app.asar as a folder, so an old version or an extracted update (each holds a
// resources/app.asar) could never be removed: rm fails with EBUSY on 'rmdir ...app.asar'. The plain file system can.
const fs = process.versions.electron ? require('original-fs') : require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { promisify } = require('util');
const axios = require('axios');
const { isAllowedExternalUrl } = require('../ipc/files');
const { assertDownloadDiskSpace } = require('./disk-space');
const { downloadVerifiedFile } = require('./verified-downloader');
const { deltaUpdate } = require('./update-delta');

const CURRENT_VERSION = require('../../../package.json').version;
const EXE_NAME = 'Cueaxis.exe';
const RELEASE_DOWNLOAD_BASE = 'https://github.com/Blue-B/Cueaxis/releases/download';
// github.com answers release downloads with a 302 to this host (checked 2026-12-01).
const ASSET_HOSTS = new Set(['github.com', 'release-assets.githubusercontent.com']);
// The zip plus its extracted copy (about 1.5x the zip) must fit beside the app folder: ~5 GB for a 2 GB zip.
const DISK_FACTOR = 2.5;
const START_DELAY_MS = 5000;
const IDLE_DELAY_MS = 30000;
const GIB = 1024 ** 3;
// Test-only fake release server. Release builds run from app.asar, where this is never honoured.
const UPDATE_TEST_ORIGIN =
  !__dirname.includes('app.asar') && /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.WST_UPDATE_TEST_ORIGIN || '')
    ? process.env.WST_UPDATE_TEST_ORIGIN
    : '';

const updater = {
  target: null,
  release: null,
  status: null,
  notify: () => {},
  busyJobs: 0,
  timer: null,
  controller: null,
  trackers: new Set(),
  disabled: false,
  applying: false,
};

function compareVersions(first, second) {
  const a = first.split('.').map(Number);
  const b = second.split('.').map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    if ((a[index] || 0) > (b[index] || 0)) return 1;
    if ((a[index] || 0) < (b[index] || 0)) return -1;
  }
  return 0;
}

function zipAssetName(version) {
  return `Cueaxis-v${version}-win-x64.zip`;
}

// Published beside the zip by scripts/update-manifest.js for the partial update (update-delta.js).
const fileListName = (version) => `${zipAssetName(version)}.files.json`;
const rawExeName = (version) => zipAssetName(version).replace(/\.zip$/, '.exe.bin');

function isReleaseAssetUrl(url, version, name) {
  const expected = `${UPDATE_TEST_ORIGIN || RELEASE_DOWNLOAD_BASE}/v${version}/${name}`;
  return typeof url === 'string' && url.toLowerCase() === expected.toLowerCase();
}

function isAllowedDownloadUrl(url) {
  if (UPDATE_TEST_ORIGIN && typeof url === 'string' && url.startsWith(`${UPDATE_TEST_ORIGIN}/`)) return true;
  try {
    return isAllowedExternalUrl(url) && ASSET_HOSTS.has(new URL(url).hostname.toLowerCase());
  } catch (_error) {
    return false;
  }
}

// Every request and every redirect hop must stay on GitHub's release hosts.
function guardedAxios(config) {
  if (!isAllowedDownloadUrl(config.url)) return Promise.reject(new Error('Update URL is not allowed'));
  return axios({
    ...config,
    maxRedirects: 5,
    beforeRedirect: (options) => {
      if (!isAllowedDownloadUrl(options.href))
        throw new Error('Update download redirected to a host that is not allowed');
    },
  });
}

// Picks the Windows zip and its checksum from a GitHub-shaped release ({ assets: [{ name, browser_download_url, size }] }).
function pickWindowsAssets(release, version) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const zipName = zipAssetName(version);
  const zip = assets.find((asset) => asset?.name === zipName);
  const sum = assets.find((asset) => asset?.name === `${zipName}.sha256`);
  if (!zip || !sum || !Number.isSafeInteger(zip.size) || zip.size <= 0) return null;
  if (!isReleaseAssetUrl(zip.browser_download_url, version, zipName)) return null;
  if (!isReleaseAssetUrl(sum.browser_download_url, version, `${zipName}.sha256`)) return null;
  return { zipUrl: zip.browser_download_url, zipSize: zip.size, sha256Url: sum.browser_download_url };
}

function isInside(child, parent) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// The app folder that can be swapped, or null when the release-page banner must be used instead.
function getInstallTarget(env = {}) {
  const electronApp = env.platform ? null : require('electron').app;
  const platform = env.platform || process.platform;
  const isPackaged = env.isPackaged ?? electronApp?.isPackaged;
  const execPath = env.execPath || process.execPath;
  if (platform !== 'win32' || !isPackaged || path.basename(execPath).toLowerCase() !== EXE_NAME.toLowerCase()) {
    return null;
  }
  const appDir = path.dirname(execPath);
  const parent = path.dirname(appDir);
  if (parent === appDir) return null;
  try {
    // Portable data inside the app folder would move with the old version, so it is never swapped.
    if (isInside(env.userData || electronApp.getPath('userData'), appDir)) return null;
    // Program Files and other read-only locations fall back to the release page.
    const probe = fs.mkdtempSync(`${appDir}.probe-`);
    fs.rmdirSync(probe);
    const file = path.join(appDir, `.wst-update-probe-${process.pid}`);
    fs.writeFileSync(file, '');
    fs.rmSync(file);
  } catch (_error) {
    return null;
  }
  return { appDir, userData: env.userData || electronApp.getPath('userData') };
}

// The update folder is trusted only when this app downloaded and checked it: a note in the user's own data folder
// says so. A folder with the right name that someone else put next to the app is never swapped in.
const readyNote = (target) => path.join(target.userData, 'update-ready.json');
function isVerifiedReady(target, paths, version) {
  if (!fs.existsSync(path.join(paths.ready, EXE_NAME))) return false;
  try {
    const note = JSON.parse(fs.readFileSync(readyNote(target), 'utf8'));
    return note.version === version && note.dir === paths.ready;
  } catch (_error) {
    return false;
  }
}

function updatePaths(appDir, version) {
  const ready = `${appDir}.update-${version}`;
  return { ready, zip: `${ready}.zip`, partial: `${ready}.partial`, failed: `${ready}.failed` };
}

function setStatus(fields) {
  updater.status = { ...updater.status, ...fields };
  try {
    updater.notify(updater.status);
  } catch (_error) {}
  return updater.status;
}

// Called with every positive update check. Returns the banner status to show now.
function offer(result, autoDownload, notify, target) {
  updater.notify = notify || (() => {});
  if (updater.status?.latestVersion === result.latestVersion) return updater.status;
  updater.status = {
    hasUpdate: true,
    latestVersion: result.latestVersion,
    releaseUrl: result.releaseUrl,
    releaseName: result.releaseName,
    state: 'available',
  };
  clearTimeout(updater.timer);
  updater.timer = null;
  updater.target = null;
  updater.release = null;
  if (!autoDownload || updater.disabled || !result.windowsAssets) return updater.status;
  const installTarget = target === undefined ? getInstallTarget() : target;
  if (!installTarget) return updater.status;
  const paths = updatePaths(installTarget.appDir, result.latestVersion);
  // A swap of this version already failed once: do not download it again on every start.
  if (fs.existsSync(paths.failed)) return updater.status;
  updater.target = installTarget;
  updater.release = { version: result.latestVersion, ...result.windowsAssets };
  if (isVerifiedReady(installTarget, paths, result.latestVersion)) updater.status.state = 'ready';
  else {
    fs.rmSync(paths.ready, { recursive: true, force: true });
    schedule(START_DELAY_MS);
  }
  return updater.status;
}

function schedule(delay) {
  clearTimeout(updater.timer);
  updater.timer = null;
  if (!updater.release || updater.disabled || updater.busyJobs > 0) return;
  if (!['available', 'paused', 'downloading', 'extracting'].includes(updater.status?.state)) return;
  updater.timer = setTimeout(() => {
    updater.timer = null;
    runDownload().catch((error) => console.warn('[Update] Download failed:', error.message));
  }, delay);
  updater.timer.unref?.();
}

function abortDownload() {
  clearTimeout(updater.timer);
  updater.timer = null;
  if (!updater.controller) return;
  updater.controller.abort();
  for (const tracker of updater.trackers) {
    tracker.cancelled = true;
    tracker.controller?.abort();
  }
}

async function fetchSha256(url, signal) {
  const response = await guardedAxios({ url, method: 'GET', responseType: 'text', timeout: 15000, signal });
  const digest = String(response.data)
    .trim()
    .match(/^([a-f0-9]{64})(\s|$)/i)?.[1];
  if (!digest) throw new Error('Update checksum file is not valid');
  return digest.toLowerCase();
}

function tarPath() {
  return process.platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';
}

// Builds the new folder from only what changed (update-delta.js). false when that is not possible (an older release
// without a file list, too much changed, any error): the caller then downloads the whole zip.
async function tryPartialUpdate(paths, release, signal) {
  const base = `${UPDATE_TEST_ORIGIN || RELEASE_DOWNLOAD_BASE}/v${release.version}`;
  try {
    setStatus({ state: 'downloading', percent: 0 });
    const { data: manifest } = await guardedAxios({
      url: `${base}/${fileListName(release.version)}`,
      responseType: 'json',
      timeout: 15000,
      signal,
    });
    fs.rmSync(paths.partial, { recursive: true, force: true });
    const result = await deltaUpdate({
      appDir: updater.target.appDir,
      dir: paths.partial,
      manifest,
      zipUrl: release.zipUrl,
      zipSize: release.zipSize,
      rawUrl: `${base}/${rawExeName(release.version)}`,
      get: guardedAxios,
      signal,
      onProgress: (percent) => setStatus({ state: 'downloading', percent }),
      assertSpace: (bytes) => assertDownloadDiskSpace(paths.partial, bytes),
    });
    console.log(`[Update] Partial update: ${result.fetchBytes} bytes, ${result.kept} of ${result.files} files kept`);
    return true;
  } catch (error) {
    fs.rmSync(paths.partial, { recursive: true, force: true });
    if (signal.aborted) throw error;
    console.warn('[Update] Partial update not possible, downloading the whole zip:', error.message);
    return false;
  }
}

async function runDownload() {
  const { target, release } = updater;
  if (!release || updater.controller || updater.disabled || updater.busyJobs > 0) return;
  const controller = new AbortController();
  updater.controller = controller;
  const paths = updatePaths(target.appDir, release.version);
  try {
    let downloaded = 0;
    try {
      downloaded = fs.statSync(paths.zip).size;
    } catch (_error) {}
    // Only what changed, unless a whole-zip download was already under way.
    const partial = !downloaded && (await tryPartialUpdate(paths, release, controller.signal));
    if (!partial) await downloadWholeZip(paths, release, controller, downloaded);
    if (!fs.existsSync(path.join(paths.partial, EXE_NAME))) throw new Error(`Update archive has no ${EXE_NAME}`);
    fs.renameSync(paths.partial, paths.ready);
    fs.writeFileSync(readyNote(target), JSON.stringify({ version: release.version, dir: paths.ready }));
    fs.rmSync(paths.zip, { force: true });
    setStatus({ state: 'ready' });
  } catch (error) {
    fs.rmSync(paths.partial, { recursive: true, force: true });
    if (controller.signal.aborted) {
      // The partial zip stays for a resumed download.
      if (!updater.disabled) setStatus({ state: 'paused' });
    } else if (error.diskSpace) {
      setStatus({ state: 'disk-space', needGB: error.needGB });
      console.warn('[Update]', error.message);
    } else {
      console.warn('[Update] Automatic update failed:', error.message);
      setStatus({ state: 'failed' });
    }
  } finally {
    updater.controller = null;
    if (updater.status?.state === 'paused') schedule(IDLE_DELAY_MS);
  }
}

// The whole release zip, checked against its published SHA-256, extracted into paths.partial.
async function downloadWholeZip(paths, release, controller, downloaded) {
  const needBytes = Math.ceil(release.zipSize * DISK_FACTOR) - Math.min(downloaded, release.zipSize);
  try {
    assertDownloadDiskSpace(paths.zip, needBytes);
  } catch (error) {
    throw Object.assign(error, { diskSpace: true, needGB: Math.ceil(needBytes / GIB) });
  }
  setStatus({ state: 'downloading', percent: Math.min(100, Math.floor((downloaded / release.zipSize) * 100)) });
  const sha256 = await fetchSha256(release.sha256Url, controller.signal);
  await downloadVerifiedFile({
    axios: guardedAxios,
    assertDownloadDiskSpace,
    url: release.zipUrl,
    partialPath: paths.zip,
    label: 'App update',
    expectedSize: release.zipSize,
    sha256,
    onProgress: (percent) => setStatus({ state: 'downloading', percent }),
    activeDownloads: updater.trackers,
    isCancelled: () => controller.signal.aborted,
    retryLimit: 3,
  });
  setStatus({ state: 'extracting' });
  fs.rmSync(paths.partial, { recursive: true, force: true });
  fs.mkdirSync(paths.partial);
  // tar.exe reads its arguments in the system code page, so a folder name outside it (Korean on an English Windows)
  // turns into '?'. It gets one ASCII name instead, inside a working folder that Node passes on as Unicode.
  const inside = path.join(paths.partial, 'update.zip');
  fs.renameSync(paths.zip, inside);
  try {
    await promisify(execFile)(tarPath(), ['-xf', 'update.zip'], {
      cwd: paths.partial,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
      signal: controller.signal,
    });
  } finally {
    fs.renameSync(inside, paths.zip);
  }
}

// A transcription, translation or model download pauses the update download until the app is idle again.
async function runJob(job) {
  updater.busyJobs++;
  abortDownload();
  try {
    return await job();
  } finally {
    updater.busyJobs--;
    if (!updater.busyJobs) schedule(IDLE_DELAY_MS);
  }
}

function isBusy() {
  return updater.busyJobs > 0;
}

// "Automatically download updates" switched off: stop and keep the release-page banner.
function disable() {
  updater.disabled = true;
  abortDownload();
  if (updater.status && updater.status.state !== 'available') setStatus({ state: 'available' });
}

const SWAP_SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
$Exe = Join-Path $AppDir 'Cueaxis.exe'
$Log = "$PSCommandPath.log"
$script:LastError = ''
function Write-Log([string]$Text) { try { Add-Content -LiteralPath $Log -Value "$(Get-Date -Format s) $Text" -Encoding UTF8 } catch {} }
function Invoke-Retry([scriptblock]$Step) {
  for ($i = 0; $i -lt 40; $i++) { try { & $Step; return $true } catch { $script:LastError = $_.Exception.Message; Start-Sleep -Milliseconds 500 } }
  return $false
}
# .NET removes junctions inside the folder without following them.
function Remove-Folder([string]$Path) { if (Test-Path -LiteralPath $Path) { [IO.Directory]::Delete($Path, $true) } }
function Stop-Update([string]$Reason) {
  Write-Log "failed: $Reason ($script:LastError)"
  try { Set-Content -LiteralPath $FailedMarker -Value $Reason -Encoding UTF8 } catch {}
  if ($Restart -eq '1' -and (Test-Path -LiteralPath $Exe)) { Start-Process -FilePath $Exe -WorkingDirectory $AppDir }
  exit 1
}
for ($i = 0; $i -lt 240 -and (Get-Process -Id $AppPid -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }
if (Get-Process -Id $AppPid -ErrorAction SilentlyContinue) { Write-Log 'failed: the app did not exit'; exit 1 }
try { Remove-Folder $OldDir } catch {}
if (-not (Invoke-Retry { Rename-Item -LiteralPath $AppDir -NewName (Split-Path -Leaf $OldDir) })) { Stop-Update 'could not rename the app folder' }
if (-not (Invoke-Retry { Rename-Item -LiteralPath $NewDir -NewName (Split-Path -Leaf $AppDir) })) {
  Invoke-Retry { Rename-Item -LiteralPath $OldDir -NewName (Split-Path -Leaf $AppDir) } | Out-Null
  Stop-Update 'could not move the new version into place'
}
if ($Restart -ne '1') { Write-Log 'updated; the new version removes the old folder when it starts'; exit 0 }
$started = $false
try {
  $process = Start-Process -FilePath $Exe -WorkingDirectory $AppDir -PassThru
  $null = $process.Handle
  Start-Sleep -Seconds 10
  $started = (-not $process.HasExited) -or ($process.ExitCode -eq 0)
} catch { $script:LastError = $_.Exception.Message }
if (-not $started) {
  Invoke-Retry { Rename-Item -LiteralPath $AppDir -NewName (Split-Path -Leaf $NewDir) } | Out-Null
  if (Invoke-Retry { Rename-Item -LiteralPath $OldDir -NewName (Split-Path -Leaf $AppDir) }) { try { Remove-Folder $NewDir } catch {} }
  Stop-Update 'the new version did not start'
}
if (Invoke-Retry { Remove-Folder $OldDir }) { Write-Log 'updated' } else { Write-Log "updated; old folder left: $script:LastError" }
Remove-Item -LiteralPath $PSCommandPath -ErrorAction SilentlyContinue
`;

// PowerShell also ends a single-quoted string at the curly quotes U+2018-U+201B; each one is doubled like '.
const psLiteral = (value) => `'${String(value).replace(/['\u2018\u2019\u201A\u201B]/g, (quote) => quote + quote)}'`;

// Starts the swap helper, which waits for this process to exit; restart=false is the "at next exit" path.
// Node puts child processes in a kill-on-close job, and a detached (console-less) powershell.exe exits at
// once. So a short-lived powershell starts the helper with Start-Process: the job's silent breakaway leaves
// the helper outside it. Resolves once the helper is running, before the app may quit.
function applyUpdate(restart, spawnProcess = spawn) {
  if (updater.applying || updater.disabled || updater.status?.state !== 'ready' || !updater.target) {
    return Promise.resolve(false);
  }
  const { appDir } = updater.target;
  const paths = updatePaths(appDir, updater.release.version);
  if (!isVerifiedReady(updater.target, paths, updater.release.version)) return Promise.resolve(false);
  updater.applying = true;
  return new Promise((resolve) => {
    try {
      const script = path.join(os.tmpdir(), `wst-update-${process.pid}-${Date.now()}.ps1`);
      const values = [
        `$AppPid = ${process.pid}`,
        `$AppDir = ${psLiteral(appDir)}`,
        `$NewDir = ${psLiteral(paths.ready)}`,
        `$OldDir = ${psLiteral(`${appDir}.old-${CURRENT_VERSION}`)}`,
        `$FailedMarker = ${psLiteral(paths.failed)}`,
        `$Restart = '${restart ? '1' : '0'}'`,
      ];
      // Windows PowerShell 5.1 reads a BOM-less script as the ANSI code page.
      fs.writeFileSync(script, `\ufeff${values.join('\n')}\n${SWAP_SCRIPT}`, 'utf8');
      const powershell = path.join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe'
      );
      const helperArgs = `-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${script}"`;
      const command = `Start-Process -FilePath ${psLiteral(powershell)} -WindowStyle Hidden -ArgumentList ${psLiteral(helperArgs)}`;
      const child = spawnProcess(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], {
        stdio: 'ignore',
        windowsHide: true,
      });
      const done = (started, reason) => {
        if (!started) {
          updater.applying = false;
          console.warn('[Update] Swap helper did not start:', reason);
        }
        resolve(started);
      };
      child.on('error', (error) => done(false, error.message));
      child.on('exit', (code) => done(code === 0, `exit ${code}`));
    } catch (error) {
      updater.applying = false;
      console.warn('[Update] Could not start the swap helper:', error.message);
      resolve(false);
    }
  });
}

// Removes the previous version's folder (left by the "at next exit" path) and update files for versions
// that are not newer than this one. Only names this updater creates beside the app folder are touched.
async function cleanupLeftovers(appDir) {
  const parent = path.dirname(appDir);
  const base = path.basename(appDir);
  let names;
  try {
    names = fs.readdirSync(parent);
  } catch (_error) {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(`${base}.`)) continue;
    const match = name.slice(base.length).match(/^\.(old|update)-(\d+\.\d+\.\d+)(\.zip|\.partial|\.failed)?$/);
    if (!match || (match[1] === 'update' && compareVersions(match[2], CURRENT_VERSION) > 0)) continue;
    try {
      await fs.promises.rm(path.join(parent, name), { recursive: true, force: true });
    } catch (error) {
      console.warn('[Update] Could not remove leftover', name, error.message);
    }
  }
}

module.exports = {
  ASSET_HOSTS,
  UPDATE_TEST_ORIGIN,
  applyUpdate,
  cleanupLeftovers,
  compareVersions,
  disable,
  getInstallTarget,
  isAllowedDownloadUrl,
  isBusy,
  offer,
  pickWindowsAssets,
  psLiteral,
  runDownload,
  runJob,
  _updater: updater,
};
