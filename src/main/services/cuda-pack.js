'use strict';

// The NVIDIA CUDA pack: whisper.cpp's CUDA backend, the shared cuBLAS/cudart and node-llama-cpp's two CUDA packages.
// The Windows zip does not contain them. On a machine with an NVIDIA GPU the app downloads the pack once, verifies
// every file against the manifest committed in this repository, keeps it under <userData>/_cuda/<packVersion>
// (so app updates never download it again) and mirrors it into the exact places the shipped files used to be
// (whisper-cpp/*.dll and the two @node-llama-cpp packages): one hard link per file, or a verified copy when the app
// folder is on another volume. Never a junction: recursive deletes of the old app folder (Node's fs.rm in
// cleanupLeftovers, the update script) follow junctions on Windows and would wipe the pack; a deleted hard link only
// removes a name.
//
// CUDA may only load from an ACTIVATED pack: isActive() turns true after every linked file has been hashed against
// the manifest (once per pack activation per app version, cached by file identity), and callers must keep CUDA out of
// whisper.cpp and node-llama-cpp until then. A failed verification removes the linked files again. Nothing is ever
// written or deleted through a symlink/junction: any reparse point below the known pack paths aborts activation.
// Installation runs under an exclusive lock file in the user data folder, so two app instances cannot clobber each
// other, and a job never starts while the installer is still working (it is cancelled and rolled back first).
// Dev/source runs, Linux and macOS never use the pack (isActive() is always true there).

const fs = require('fs');
const path = require('path');
const { execFile, execFileSync } = require('child_process');
const { promisify } = require('util');
const axios = require('axios');
const { PACK_LLAMA_PACKAGES, PACK_RELEASES, packAssetName } = require('./cuda-pack-layout');
const { downloadVerifiedFile, sha256File } = require('./verified-downloader');
const { assertDownloadDiskSpace } = require('./disk-space');

const RELEASE_DOWNLOAD_BASE = 'https://github.com/Blue-B/WhisperSubTranslate/releases/download';
// github.com answers release downloads with a 302 to this host (same hosts as the app updater).
const ASSET_HOSTS = new Set(['github.com', 'release-assets.githubusercontent.com']);
const START_DELAY_MS = 5000;
const IDLE_DELAY_MS = 30000;
const GIB = 1024 ** 3;
const STAMP_NAME = '.verified.json'; // pack folder: sizes + mtimes after the full SHA-256 check of the extracted files
const ACTIVATED_NAME = '.activated.json'; // pack folder: identities of the app-folder files after their SHA-256 check
const LOCK_NAME = '.lock';
const LOCK_INIT_GRACE_MS = 10 * 1000; // a lock file nobody could read yet is still being written
const LOCK_MARKER_STALE_MS = 60 * 1000; // a reclaim takes milliseconds
const WRITE_DENIED = new Set(['EACCES', 'EPERM', 'EROFS']);

const log = (...args) => console.log('[CUDA pack]', ...args);
const warn = (...args) => console.warn('[CUDA pack]', ...args);
const fromRelative = (root, relative) => path.join(root, ...relative.split('/'));
const sameFile = (a, b) => a.ino === b.ino && a.dev === b.dev;
// Everything that changes when a file is written, replaced or relinked, ctime included (a restored mtime does not
// restore it). Needs a bigint stat.
const identityOf = (stat) => `${stat.ino}:${stat.dev}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;

// An error that carries why the pack cannot be used, shown on the device card.
function reasoned(reason, message, extra = {}) {
  return Object.assign(new Error(message), { reason, ...extra });
}

function listFiles(dir) {
  const files = [];
  const visit = (directory) => {
    for (const name of fs.readdirSync(directory)) {
      const full = path.join(directory, name);
      const stat = fs.lstatSync(full);
      if (stat.isDirectory()) visit(full);
      else if (stat.isFile()) files.push({ path: path.relative(dir, full).split(path.sep).join('/'), size: stat.size });
      else throw new Error(`Unexpected non-file entry in the pack: ${full}`);
    }
  };
  visit(dir);
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}

// Problems (empty = the folder holds exactly the manifest's files, byte for byte).
async function verifyTree(dir, manifest, signal = null, ignoredNames = []) {
  const problems = [];
  let actual;
  try {
    actual = new Map(
      listFiles(dir)
        .filter((entry) => !ignoredNames.includes(entry.path))
        .map((entry) => [entry.path, entry])
    );
  } catch (error) {
    return [error.message];
  }
  const expected = new Set(manifest.files.map((entry) => entry.path));
  for (const file of actual.keys()) if (!expected.has(file)) problems.push(`unexpected file ${file}`);
  for (const entry of manifest.files) {
    const found = actual.get(entry.path);
    if (!found) problems.push(`missing ${entry.path}`);
    else if (found.size !== entry.size) problems.push(`size differs ${entry.path} (${found.size} != ${entry.size})`);
    else if ((await sha256File(fromRelative(dir, entry.path), signal)) !== entry.sha256) {
      problems.push(`sha256 differs ${entry.path}`);
    }
  }
  return problems;
}

// Deletes a tree without ever following a link: a symlink/junction is unlinked itself, never entered.
// (Node's own recursive fs.rm follows junctions on Windows.)
function removeTree(target) {
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!stat) return;
  if (stat.isSymbolicLink()) {
    try {
      fs.unlinkSync(target);
    } catch (_error) {
      fs.rmdirSync(target);
    }
  } else if (stat.isDirectory()) {
    for (const name of fs.readdirSync(target)) removeTree(path.join(target, name));
    fs.rmdirSync(target);
  } else fs.rmSync(target, { force: true });
}

const isLink = (target) => !!fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink();

// Throws when `relative` below `root` passes through a symlink/junction (the entry itself included), or when
// anything under the given sub-folders is one. Nothing may be written or deleted before this passes.
function assertNoLinks(root, relatives, treeRoots = []) {
  for (const relative of relatives) {
    let current = root;
    for (const part of relative.split('/')) {
      current = path.join(current, part);
      if (isLink(current)) throw reasoned('unsafe', `refusing to touch ${current}: it is a link`);
    }
  }
  const visit = (directory) => {
    for (const name of fs.readdirSync(directory)) {
      const full = path.join(directory, name);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) throw reasoned('unsafe', `refusing to touch ${full}: it is a link`);
      if (stat.isDirectory()) visit(full);
    }
  };
  for (const treeRoot of treeRoots) {
    const full = fromRelative(root, treeRoot);
    const stat = fs.lstatSync(full, { throwIfNoEntry: false });
    if (stat?.isDirectory()) visit(full);
  }
}

// Files (relative to resourcesDir) under the two llama package folders that the manifest does not know.
function strayPackageFiles(resourcesDir, known) {
  const stray = [];
  const visit = (directory, relative) => {
    for (const name of fs.readdirSync(directory)) {
      const full = path.join(directory, name);
      const child = `${relative}/${name}`;
      const stat = fs.lstatSync(full);
      if (stat.isDirectory()) visit(full, child);
      else if (!known.has(child)) stray.push(child);
    }
  };
  for (const packageDir of PACK_LLAMA_PACKAGES) {
    const full = fromRelative(resourcesDir, packageDir);
    const stat = fs.lstatSync(full, { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isDirectory()) stray.push(packageDir);
    else visit(full, packageDir);
  }
  return stray;
}

const isProcessAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

// A value that differs between two processes that had the same PID at different times; null when unknown.
function readProcessStart(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  try {
    if (process.platform === 'linux') {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] || null;
    }
    if (process.platform === 'win32') {
      const powershell = path.join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe'
      );
      const out = execFileSync(
        powershell,
        ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid}).StartTime.ToUniversalTime().Ticks`],
        { encoding: 'utf8', timeout: 8000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
      ).trim();
      return /^\d+$/.test(out) ? out : null;
    }
  } catch (_error) {}
  return null;
}

// Creates `file` holding `content` in one atomic step (a complete file is linked into place), or reports EEXIST.
function createExclusive(file, content) {
  const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(temporary, content);
  try {
    fs.linkSync(temporary, file);
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    // No hard links on this file system: exclusive create instead (readers then wait out the init grace).
    try {
      fs.writeFileSync(file, content, { flag: 'wx' });
      return true;
    } catch (inner) {
      if (inner.code === 'EEXIST') return false;
      throw inner;
    }
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function readLockFile(file, now) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const ageMs = now() - fs.statSync(file).mtimeMs;
    let holder = null;
    try {
      holder = JSON.parse(raw);
    } catch (_error) {}
    return { raw, holder, ageMs };
  } catch (_error) {
    return null;
  }
}

// Exclusive lock file in the pack root shared by every app instance of this user (all of them, whichever app
// folder). Returns a release function, or null while another instance holds it.
// - A lock whose owner is a confirmed-live process never expires, however old it is. A PID that is alive but started
//   at another time than the lock says was reused by an unrelated process: that lock is stale.
// - A lock file that cannot be read yet is still being written: it counts as held for an initialization grace period.
// - Reclaiming a stale lock is serialized by an exclusive takeover marker, and the lock is only removed while it still
//   holds the content that was judged stale, so a replacement lock is never unlinked.
function acquireLock(root, options = {}) {
  const {
    pid = process.pid,
    now = Date.now,
    token = String(Math.random()),
    isAlive = isProcessAlive,
    startOf = readProcessStart,
    graceMs = LOCK_INIT_GRACE_MS,
    onReclaim = null, // test hook: runs while the takeover marker is held
  } = options;
  fs.mkdirSync(root, { recursive: true });
  const lockPath = path.join(root, LOCK_NAME);
  const markerPath = `${lockPath}.takeover`;
  const mine = JSON.stringify({ pid, token, start: startOf(pid), startedAt: now() });
  const held = (found) => {
    const holder = found.holder;
    if (!holder || !Number.isSafeInteger(holder.pid)) return found.ageMs < graceMs;
    if (!isAlive(holder.pid)) return false;
    if (holder.start) {
      const current = startOf(holder.pid);
      if (current && current !== holder.start) return false;
    }
    return true;
  };
  const release = () => {
    try {
      if (JSON.parse(fs.readFileSync(lockPath, 'utf8')).token === token) fs.rmSync(lockPath, { force: true });
    } catch (_error) {}
  };
  for (let attempt = 0; attempt < 5; attempt++) {
    if (createExclusive(lockPath, mine)) return release;
    const observed = readLockFile(lockPath, now);
    if (!observed) continue; // released meanwhile
    if (held(observed)) return null;
    const marker = JSON.stringify({ pid, token, at: now() });
    if (!createExclusive(markerPath, marker)) {
      // Someone else is reclaiming. Only a marker left by a dead process is cleaned up (after the stale limit).
      const other = readLockFile(markerPath, now);
      if (other && other.ageMs > LOCK_MARKER_STALE_MS && !(other.holder && isAlive(other.holder.pid))) {
        const gone = `${markerPath}.${process.pid}.${Math.random().toString(36).slice(2)}.old`;
        try {
          fs.renameSync(markerPath, gone);
        } catch (_error) {}
        fs.rmSync(gone, { force: true });
      }
      return null;
    }
    try {
      onReclaim?.();
      const again = readLockFile(lockPath, now);
      // Still exactly the lock that was judged stale (nobody released or replaced it): only then remove it.
      if (again && again.raw === observed.raw) fs.rmSync(lockPath, { force: true });
    } finally {
      try {
        if (fs.readFileSync(markerPath, 'utf8') === marker) fs.rmSync(markerPath, { force: true });
      } catch (_error) {}
    }
  }
  return null;
}

function createCudaPack(options) {
  const {
    enabled = false,
    manifest,
    resourcesDir,
    userDataDir,
    appVersion = require('../../../package.json').version,
    releaseBase = RELEASE_DOWNLOAD_BASE,
    // Tests serve the pack from a local server; a release build never sets it.
    testOrigin = '',
    hasNvidia = () => false,
    startDelayMs = START_DELAY_MS,
    idleDelayMs = IDLE_DELAY_MS,
    extractZip = defaultExtractZip,
    // Test seams for the volume/space behaviour of the app folder.
    linkSync = fs.linkSync,
    assertSpace = assertDownloadDiskSpace,
  } = options;
  const packVersion = manifest?.packVersion;
  const release = PACK_RELEASES[packVersion];
  const rawBytes = (manifest?.files || []).reduce((sum, entry) => sum + entry.size, 0);
  const root = path.join(userDataDir || '', '_cuda');
  const packDir = path.join(root, packVersion || '');
  // The partial zip is shared (resumable) because only the lock holder touches it; staging is per process.
  const paths = {
    zip: `${packDir}.zip`,
    staging: `${packDir}.partial-${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
  };
  const knownFiles = new Set((manifest?.files || []).map((entry) => entry.path));
  const manifestPaths = [...knownFiles];
  const fileLinks = (manifest?.files || []).map((entry) => ({
    path: entry.path,
    size: entry.size,
    sha256: entry.sha256,
    link: fromRelative(resourcesDir || '', entry.path),
    source: fromRelative(packDir, entry.path),
  }));

  const pack = {
    state: enabled ? 'missing' : 'inactive',
    reason: null,
    percent: 0,
    needGB: 0,
    listener: () => {},
    busyJobs: 0,
    timer: null,
    controller: null,
    trackers: new Set(),
    runPromise: null,
  };

  function status() {
    return {
      enabled,
      state: pack.state,
      reason: pack.reason,
      percent: pack.percent,
      needGB: pack.needGB,
      packVersion,
    };
  }
  function setState(state, fields = {}) {
    Object.assign(pack, { state, reason: null, percent: 0, needGB: 0 }, fields);
    try {
      pack.listener(status());
    } catch (_error) {}
  }

  // The stamp is written after the full SHA-256 check of the extracted files; it only compares sizes and mtimes.
  function stampMatches() {
    try {
      const stamp = JSON.parse(fs.readFileSync(path.join(packDir, STAMP_NAME), 'utf8'));
      if (stamp.packVersion !== packVersion) return false;
      return manifest.files.every((entry) => {
        const saved = stamp.files?.[entry.path];
        const stat = fs.statSync(fromRelative(packDir, entry.path));
        return saved && saved[0] === entry.size && stat.size === entry.size && stat.mtimeMs === saved[1];
      });
    } catch (_error) {
      return false;
    }
  }

  function readActivated() {
    try {
      const record = JSON.parse(fs.readFileSync(path.join(packDir, ACTIVATED_NAME), 'utf8'));
      return record.packVersion === packVersion && record.appVersion === appVersion ? record.files || {} : null;
    } catch (_error) {
      return null;
    }
  }

  // True when every app-folder file is the same file (identity) that was hashed against the manifest for this
  // pack version and app version, nothing else sits in the package folders, and no link is involved anywhere.
  function activationIntact() {
    const recorded = readActivated();
    if (!recorded) return false;
    try {
      assertNoLinks(resourcesDir, manifestPaths, PACK_LLAMA_PACKAGES);
      for (const entry of fileLinks) {
        const stat = fs.statSync(entry.link, { bigint: true });
        if (recorded[entry.path] !== identityOf(stat)) return false;
      }
      return !strayPackageFiles(resourcesDir, knownFiles).length;
    } catch (_error) {
      return false;
    }
  }

  // Removes the pack's files from the app folder (known manifest paths only) so that nothing unverified is left for
  // a loader to find. Never touches anything when a link is involved.
  function unlinkAppFiles() {
    try {
      assertNoLinks(resourcesDir, manifestPaths, PACK_LLAMA_PACKAGES);
    } catch (error) {
      warn('left the app folder alone:', error.message);
      return;
    }
    for (const entry of fileLinks) {
      try {
        fs.rmSync(entry.link, { force: true });
      } catch (_error) {}
    }
    for (const packageDir of PACK_LLAMA_PACKAGES) {
      const full = fromRelative(resourcesDir, packageDir);
      const remove = (directory) => {
        for (const name of fs.readdirSync(directory)) {
          const child = path.join(directory, name);
          if (fs.lstatSync(child).isDirectory()) remove(child);
        }
        try {
          fs.rmdirSync(directory);
        } catch (_error) {}
      };
      try {
        if (fs.lstatSync(full, { throwIfNoEntry: false })?.isDirectory()) remove(full);
      } catch (_error) {}
    }
    try {
      fs.rmSync(path.join(packDir, ACTIVATED_NAME), { force: true });
    } catch (_error) {}
  }

  // Can the app folder take the files at all? A read-only folder (Program Files, a locked share) cannot be fixed by
  // the app: it says so and keeps Vulkan/CPU. Returns the probe path used for the free-space check.
  function assertAppFolderWritable() {
    const directory = path.join(resourcesDir, 'whisper-cpp');
    const probe = path.join(directory, `.wst-probe-${process.pid}`);
    try {
      fs.writeFileSync(probe, '');
      fs.rmSync(probe, { force: true });
    } catch (error) {
      if (WRITE_DENIED.has(error.code)) {
        throw reasoned('readonly', `the app folder is not writable (${error.code})`);
      }
      throw error;
    }
    return probe;
  }

  // Copies (another volume) need room for the whole pack on the app's drive.
  function assertAppDriveSpace(probe) {
    try {
      assertSpace(probe, rawBytes);
    } catch (error) {
      throw reasoned('app-drive', error.message, { needGB: Math.ceil(rawBytes / GIB) });
    }
  }

  // Before anything is downloaded: do not fetch 1 GB that cannot be installed.
  function preflightBeforeDownload() {
    assertNoLinks(resourcesDir, manifestPaths, PACK_LLAMA_PACKAGES);
    const probe = assertAppFolderWritable();
    let otherVolume = false;
    try {
      otherVolume = fs.statSync(resourcesDir).dev !== fs.statSync(root).dev;
    } catch (_error) {}
    if (otherVolume) assertAppDriveSpace(probe);
  }

  // Hard link or copy? (Needs the pack on disk.)
  function preflightAppFolder() {
    const probe = assertAppFolderWritable();
    const smallest = fileLinks.reduce((best, entry) => (!best || entry.size < best.size ? entry : best), null);
    const linkProbe = path.join(path.dirname(probe), `.wst-link-${process.pid}`);
    let canLink = true;
    try {
      linkSync(smallest.source, linkProbe);
    } catch (_error) {
      canLink = false;
    } finally {
      fs.rmSync(linkProbe, { force: true });
    }
    if (canLink) return 'link';
    assertAppDriveSpace(probe);
    return 'copy';
  }

  // Hashes every app-folder file against the manifest and records their identities (a file that changes while it is
  // being hashed is not accepted). Throws a 'bytes' error on any mismatch.
  async function hashLinksAndRecord(signal) {
    const identities = {};
    for (const entry of fileLinks) {
      signal.throwIfAborted();
      const before = identityOf(fs.statSync(entry.link, { bigint: true }));
      const digest = await sha256File(entry.link, signal);
      if (digest !== entry.sha256) {
        // A hard link IS the pack's own file, so the stored pack is damaged; a copy leaves the pack untouched.
        let sourceDamaged = false;
        try {
          sourceDamaged = sameFile(
            fs.statSync(entry.link, { bigint: true }),
            fs.statSync(entry.source, { bigint: true })
          );
        } catch (_error) {}
        throw reasoned('bytes', `${entry.path} does not match the manifest`, { sourceDamaged });
      }
      const after = identityOf(fs.statSync(entry.link, { bigint: true }));
      if (after !== before) throw reasoned('bytes', `${entry.path} changed while it was verified`);
      identities[entry.path] = after;
    }
    fs.writeFileSync(
      path.join(packDir, ACTIVATED_NAME),
      JSON.stringify({ packVersion, appVersion, files: identities })
    );
  }

  // Everything or nothing: link (or copy) every file, hash every resulting file against the manifest, then record
  // the identities. A failure or a cancel removes what this call created, so the app never runs on a half pack.
  async function activate(signal) {
    assertNoLinks(resourcesDir, manifestPaths, PACK_LLAMA_PACKAGES);
    const mode = preflightAppFolder();
    if (mode === 'copy') log('hard links are not possible (another volume); copying the files');
    const created = [];
    try {
      for (const entry of fileLinks) {
        signal.throwIfAborted();
        const current = fs.lstatSync(entry.link, { throwIfNoEntry: false });
        if (
          current &&
          sameFile(fs.statSync(entry.link, { bigint: true }), fs.statSync(entry.source, { bigint: true }))
        ) {
          continue;
        }
        if (current) fs.rmSync(entry.link, { force: true });
        const firstNew = fs.mkdirSync(path.dirname(entry.link), { recursive: true });
        if (firstNew) created.push({ dir: firstNew });
        created.push({ file: entry.link });
        if (mode === 'link') {
          linkSync(entry.source, entry.link);
        } else {
          const temporary = `${entry.link}.copying`;
          created.push({ file: temporary });
          await fs.promises.copyFile(entry.source, temporary);
          fs.renameSync(temporary, entry.link);
        }
      }
      for (const stray of strayPackageFiles(resourcesDir, knownFiles)) {
        signal.throwIfAborted();
        fs.rmSync(fromRelative(resourcesDir, stray), { force: true });
      }
      await hashLinksAndRecord(signal);
    } catch (error) {
      for (const item of created.reverse()) {
        try {
          if (item.file) fs.rmSync(item.file, { force: true });
          else removeTree(item.dir);
        } catch (_error) {}
      }
      throw error;
    }
  }

  function removeOtherEntries() {
    try {
      for (const name of fs.readdirSync(root)) {
        if (name === packVersion || name === `${packVersion}.zip` || name === LOCK_NAME) continue;
        if (name === path.basename(paths.staging)) continue;
        removeTree(path.join(root, name));
      }
    } catch (_error) {}
  }

  function writeStamp(dir) {
    const files = {};
    for (const entry of manifest.files)
      files[entry.path] = [entry.size, fs.statSync(fromRelative(dir, entry.path)).mtimeMs];
    fs.writeFileSync(path.join(dir, STAMP_NAME), JSON.stringify({ packVersion, files }));
  }

  // Shows why the pack cannot be used and leaves nothing unverified in the app folder.
  function reportFailure(error) {
    const reason = error.reason || 'failed';
    warn(`not usable (${reason}), continuing on Vulkan/CPU:`, error.message);
    if (reason !== 'unsafe') unlinkAppFiles();
    if (reason === 'bytes' && error.sourceDamaged) removeTree(packDir); // the stored pack is damaged: fetch it again
    if (reason === 'readonly') {
      warn('move the app folder to a place that is writable (for example a folder in Documents) to use NVIDIA CUDA');
    }
    if (reason === 'app-drive') setState('disk-space', { reason, needGB: error.needGB });
    else setState('failed', { reason });
  }

  async function activateInstalled(controller) {
    setState('activating');
    try {
      await activate(controller.signal);
      removeOtherEntries();
      log(`active (${packVersion})`);
      setState('active');
    } catch (error) {
      if (controller.signal.aborted) {
        // Cleanly cancelled (a job wants to start): leave nothing unverified in the app folder.
        unlinkAppFiles();
        setState('paused');
        return;
      }
      reportFailure(error);
    }
  }

  function isAllowedUrl(url) {
    if (testOrigin && typeof url === 'string' && url.startsWith(`${testOrigin}/`)) return true;
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' && ASSET_HOSTS.has(parsed.hostname.toLowerCase());
    } catch (_error) {
      return false;
    }
  }
  function guardedAxios(config) {
    if (!isAllowedUrl(config.url)) return Promise.reject(new Error('CUDA pack URL is not allowed'));
    return axios({
      ...config,
      maxRedirects: 5,
      beforeRedirect: (redirect) => {
        if (!isAllowedUrl(redirect.href))
          throw new Error('CUDA pack download redirected to a host that is not allowed');
      },
    });
  }

  async function fetchSha256(url, signal) {
    const response = await guardedAxios({ url, method: 'GET', responseType: 'text', timeout: 15000, signal });
    const digest = String(response.data)
      .trim()
      .match(/^([a-f0-9]{64})(\s|$)/i)?.[1];
    if (!digest) throw new Error('CUDA pack checksum file is not valid');
    return digest.toLowerCase();
  }

  // The downloader counts bytes against this size and the SHA-256 above, so a lying server only makes it fail.
  async function fetchSize(url, signal) {
    const response = await guardedAxios({
      url,
      method: 'GET',
      responseType: 'stream',
      timeout: 15000,
      signal,
      headers: { Range: 'bytes=0-0' },
      validateStatus: () => true,
    });
    response.data?.destroy?.();
    const total = Number(
      response.status === 206
        ? String(response.headers['content-range'] || '').match(/\/(\d+)\s*$/)?.[1]
        : response.status === 200
          ? response.headers['content-length']
          : 0
    );
    if (!Number.isSafeInteger(total) || total <= 0) throw new Error(`CUDA pack size unknown (HTTP ${response.status})`);
    return total;
  }

  async function install(controller) {
    const { signal } = controller;
    try {
      const assetUrl = `${testOrigin || releaseBase}/${release}/${packAssetName(packVersion)}`;
      preflightBeforeDownload();
      setState('downloading');
      const sha256 = await fetchSha256(`${assetUrl}.sha256`, signal);
      const zipSize = await fetchSize(assetUrl, signal);
      let downloaded = 0;
      try {
        downloaded = fs.statSync(paths.zip).size;
      } catch (_error) {}
      const needBytes = zipSize + rawBytes - Math.min(downloaded, zipSize);
      try {
        assertDownloadDiskSpace(paths.zip, needBytes);
      } catch (error) {
        warn(error.message);
        setState('disk-space', { needGB: Math.ceil(needBytes / GIB) });
        return;
      }
      log(`downloading ${assetUrl} (${zipSize} bytes)`);
      await downloadVerifiedFile({
        axios: guardedAxios,
        assertDownloadDiskSpace,
        url: assetUrl,
        partialPath: paths.zip,
        label: 'CUDA pack',
        expectedSize: zipSize,
        sha256,
        onProgress: (percent) => setState('downloading', { percent }),
        activeDownloads: pack.trackers,
        isCancelled: () => signal.aborted,
        retryLimit: 3,
      });
      setState('extracting');
      removeTree(paths.staging);
      fs.mkdirSync(paths.staging);
      await extractZip(paths.zip, paths.staging, signal);
      setState('verifying');
      const problems = await verifyTree(paths.staging, manifest, signal);
      if (problems.length) {
        // A zip that extracts to something else is not worth resuming: drop it and download again next time.
        fs.rmSync(paths.zip, { force: true });
        throw new Error(`downloaded pack does not match the manifest: ${problems.slice(0, 3).join('; ')}`);
      }
      writeStamp(paths.staging);
      removeTree(packDir);
      fs.renameSync(paths.staging, packDir);
      fs.rmSync(paths.zip, { force: true });
    } catch (error) {
      removeTree(paths.staging);
      if (signal.aborted) {
        // The partial zip stays for a resumed download.
        setState('paused');
      } else {
        if (error.reason) reportFailure(error);
        else {
          warn('install failed, continuing on Vulkan/CPU (retried at the next start):', error.message);
          setState('failed');
        }
      }
      return;
    }
    await activateInstalled(controller);
  }

  // 'ok' | 'invalid' | 'aborted'. The folder exists without a valid stamp (copied by hand, interrupted, or changed
  // files), so every file is checked.
  async function verifyExisting(controller) {
    setState('verifying');
    try {
      const problems = await verifyTree(packDir, manifest, controller.signal, [STAMP_NAME, ACTIVATED_NAME]);
      if (problems.length) {
        warn('installed pack is not valid, downloading it again:', problems.slice(0, 3).join('; '));
        removeTree(packDir);
        return 'invalid';
      }
      writeStamp(packDir);
      return 'ok';
    } catch (error) {
      if (!controller.signal.aborted) {
        warn('could not verify the installed pack:', error.message);
        return 'invalid';
      }
      setState('paused');
      return 'aborted';
    }
  }

  // Hashes the app-folder files where they are (a changed file identity does not mean changed bytes, e.g. after the
  // old app folder's hard links went away). Returns false when there is nothing in place to check.
  async function reverifyInPlace(controller) {
    if (!readActivated()) return false;
    try {
      assertNoLinks(resourcesDir, manifestPaths, PACK_LLAMA_PACKAGES);
      if (strayPackageFiles(resourcesDir, knownFiles).length) return false;
      for (const entry of fileLinks) fs.statSync(entry.link);
    } catch (_error) {
      return false;
    }
    setState('verifying');
    await hashLinksAndRecord(controller.signal);
    return true;
  }

  // Files the pack could have left in the app folder (checked without taking the lock, which would create a folder).
  function appFolderHasPackFiles() {
    return fileLinks.some((entry) => fs.lstatSync(entry.link, { throwIfNoEntry: false }));
  }

  async function runLocked(controller) {
    // Another instance may have finished while this one waited for the lock.
    if (activationIntact()) {
      log(`active (${packVersion}, activated by another instance)`);
      return setState('active');
    }
    try {
      if (await reverifyInPlace(controller)) {
        removeOtherEntries();
        log(`active (${packVersion}, files hashed again)`);
        return setState('active');
      }
    } catch (error) {
      if (controller.signal.aborted) return setState('paused');
      return reportFailure(error);
    }
    // From here on nothing of the pack in the app folder is trusted. Cleanup happens only under the lock, so it
    // cannot pull files out from under another instance that is activating them.
    unlinkAppFiles();
    if (fs.existsSync(packDir)) {
      const checked = stampMatches() ? 'ok' : await verifyExisting(controller);
      if (checked === 'aborted') return;
      if (checked === 'ok') return activateInstalled(controller);
    }
    if (!hasNvidia()) return setState('inactive');
    return install(controller);
  }

  async function run() {
    if (pack.runPromise || !enabled || pack.busyJobs > 0) return;
    const controller = new AbortController();
    pack.controller = controller;
    const task = (async () => {
      let unlock = null;
      try {
        if (!fs.existsSync(packDir) && !hasNvidia() && !appFolderHasPackFiles()) {
          // Nothing to install and nobody to install it for: leave no trace (not even the lock folder).
          return setState('inactive');
        }
        unlock = acquireLock(root);
        if (!unlock) {
          // Another app instance is installing or activating: look again later instead of racing it.
          if (!pack.waitingForOther) log('another instance is installing the pack; waiting');
          pack.waitingForOther = true;
          setState('missing');
          return;
        }
        pack.waitingForOther = false;
        await runLocked(controller);
      } catch (error) {
        warn('unexpected error:', error.message);
        if (controller.signal.aborted) setState('paused');
        else setState('failed');
      } finally {
        unlock?.();
        pack.controller = null;
        if (['paused', 'missing'].includes(pack.state)) schedule(idleDelayMs);
      }
    })();
    // The task may already be finished when it is stored (nothing to wait for), so clear it here, not inside.
    pack.runPromise = task;
    await task;
    if (pack.runPromise === task) pack.runPromise = null;
  }

  function schedule(delay) {
    clearTimeout(pack.timer);
    pack.timer = null;
    if (!enabled || pack.busyJobs > 0 || pack.state === 'active' || pack.state === 'inactive') return;
    pack.timer = setTimeout(() => {
      pack.timer = null;
      run().catch((error) => warn('unexpected error:', error.message));
    }, delay);
    pack.timer.unref?.();
  }

  function abort() {
    clearTimeout(pack.timer);
    pack.timer = null;
    if (!pack.controller) return;
    pack.controller.abort();
    for (const tracker of pack.trackers) {
      tracker.cancelled = true;
      tracker.controller?.abort();
    }
  }

  return {
    isActive: () => !enabled || pack.state === 'active',
    getStatus: status,
    onStatus: (listener) => {
      pack.listener = listener;
    },
    // A pack that is already activated for this app version is active at once; otherwise it is installed, verified
    // and linked in the background shortly after start (only downloaded when an NVIDIA GPU is present).
    start() {
      if (!enabled) return;
      if (activationIntact()) {
        log(`active (${packVersion}, already activated)`);
        setState('active');
        return;
      }
      // Not active (CUDA stays off) until the locked run has verified the files; any cleanup happens there, under the
      // installation lock, never here.
      schedule(fs.existsSync(packDir) ? 0 : startDelayMs);
    },
    // Manual "retry" from the device card.
    retry() {
      if (['failed', 'disk-space', 'missing'].includes(pack.state)) {
        setState('missing');
        schedule(0);
      }
    },
    // A transcription, translation or model download cancels a running installation (rolled back cleanly) and waits
    // until it has stopped before the job may start; the installer resumes when the app is idle again.
    async runJob(job) {
      pack.busyJobs++;
      abort();
      try {
        if (pack.runPromise) await pack.runPromise.catch(() => {});
        return await job();
      } finally {
        pack.busyJobs--;
        if (!pack.busyJobs && ['missing', 'paused'].includes(pack.state)) schedule(idleDelayMs);
      }
    },
    _pack: pack,
  };
}

async function defaultExtractZip(zipPath, destination, signal) {
  const tar =
    process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  await promisify(execFile)(tar, ['-xf', zipPath, '-C', destination], {
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
    signal,
  });
}

// The app's own instance, created by index.js. Until then (and in tests) no pack is required.
let current = null;
function configure(options) {
  current = createCudaPack(options);
  return current;
}

module.exports = {
  ASSET_HOSTS,
  acquireLock,
  configure,
  createCudaPack,
  isActive: () => (current ? current.isActive() : true),
  retry: () => current?.retry(),
  getStatus: () =>
    current ? current.getStatus() : { enabled: false, state: 'inactive', reason: null, percent: 0, needGB: 0 },
  listFiles,
  removeTree,
  verifyTree,
};
