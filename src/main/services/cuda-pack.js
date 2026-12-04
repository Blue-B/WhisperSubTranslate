'use strict';

// The NVIDIA CUDA pack: whisper.cpp's CUDA backend, the shared cuBLAS/cudart and node-llama-cpp's two CUDA packages.
// The Windows zip does not contain them. On a machine with an NVIDIA GPU the app downloads the pack once, verifies
// every file against the manifest committed in this repository, keeps it under <userData>/_cuda/<packVersion>
// (so app updates never download it again) and mirrors it into the exact places the shipped files used to be
// (whisper-cpp/*.dll and the two @node-llama-cpp packages): one hard link per file, or a verified copy when the app
// folder is on another volume. Never a junction: recursive deletes of the old app folder (Node's fs.rm in
// cleanupLeftovers, the update script) follow junctions on Windows and would wipe the pack; a deleted hard link only
// removes a name.
// Until the pack is active, whisper.cpp uses Vulkan/CPU and node-llama-cpp falls back to Vulkan/CPU by itself.
// Dev/source runs, Linux and macOS never use the pack (isActive() is always true there).

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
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
const STAMP_NAME = '.verified.json';
const COPIES_NAME = '.copies.json';

const log = (...args) => console.log('[CUDA pack]', ...args);
const warn = (...args) => console.warn('[CUDA pack]', ...args);
const fromRelative = (root, relative) => path.join(root, ...relative.split('/'));
const sameFile = (a, b) => a.ino === b.ino && a.dev === b.dev;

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

// Removes a file, a link or a (stale) real folder at target; a junction/symlink is unlinked, never followed.
function removeEntry(target) {
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!stat) return;
  if (stat.isSymbolicLink()) {
    try {
      fs.rmdirSync(target);
    } catch (_error) {
      fs.unlinkSync(target);
    }
  } else fs.rmSync(target, { recursive: true, force: true });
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
    if (stat.isSymbolicLink() || !stat.isDirectory()) stray.push(packageDir);
    else visit(full, packageDir);
  }
  return stray;
}

function createCudaPack(options) {
  const {
    enabled = false,
    manifest,
    resourcesDir,
    userDataDir,
    releaseBase = RELEASE_DOWNLOAD_BASE,
    // Tests serve the pack from a local server; a release build never sets it.
    testOrigin = '',
    hasNvidia = () => false,
    startDelayMs = START_DELAY_MS,
    idleDelayMs = IDLE_DELAY_MS,
    extractZip = defaultExtractZip,
  } = options;
  const packVersion = manifest?.packVersion;
  const release = PACK_RELEASES[packVersion];
  const rawBytes = (manifest?.files || []).reduce((sum, entry) => sum + entry.size, 0);
  const root = path.join(userDataDir || '', '_cuda');
  const packDir = path.join(root, packVersion || '');
  const paths = { zip: `${packDir}.zip`, staging: `${packDir}.partial` };
  const knownFiles = new Set((manifest?.files || []).map((entry) => entry.path));
  const fileLinks = (manifest?.files || []).map((entry) => ({
    path: entry.path,
    sha256: entry.sha256,
    link: fromRelative(resourcesDir || '', entry.path),
    source: fromRelative(packDir, entry.path),
  }));

  const pack = {
    state: enabled ? 'missing' : 'inactive',
    percent: 0,
    needGB: 0,
    listener: () => {},
    busyJobs: 0,
    timer: null,
    controller: null,
    trackers: new Set(),
    running: false,
  };

  function status() {
    return { enabled, state: pack.state, percent: pack.percent, needGB: pack.needGB, packVersion };
  }
  function setState(state, fields = {}) {
    Object.assign(pack, { state, percent: 0, needGB: 0 }, fields);
    try {
      pack.listener(status());
    } catch (_error) {}
  }

  // The stamp is written after the full SHA-256 check; later starts only compare sizes and modification times.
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

  function readCopies() {
    try {
      return JSON.parse(fs.readFileSync(path.join(packDir, COPIES_NAME), 'utf8'));
    } catch (_error) {
      return {};
    }
  }

  function linkOk(entry, copies) {
    try {
      const link = fs.statSync(entry.link, { bigint: true });
      if (sameFile(link, fs.statSync(entry.source, { bigint: true }))) return true;
      const saved = copies[entry.link.toLowerCase()];
      const plain = fs.statSync(entry.link);
      return !!saved && saved[0] === plain.size && saved[1] === plain.mtimeMs;
    } catch (_error) {
      return false;
    }
  }

  function linksOk() {
    const copies = readCopies();
    try {
      return fileLinks.every((entry) => linkOk(entry, copies)) && !strayPackageFiles(resourcesDir, knownFiles).length;
    } catch (_error) {
      return false;
    }
  }

  let copyNoticeShown = false;
  async function linkFile(entry, copies, created) {
    if (linkOk(entry, copies)) return;
    removeEntry(entry.link);
    const firstNew = fs.mkdirSync(path.dirname(entry.link), { recursive: true });
    if (firstNew) created.push({ dir: firstNew });
    created.push({ file: entry.link });
    try {
      fs.linkSync(entry.source, entry.link);
      return;
    } catch (error) {
      if (!copyNoticeShown) log(`hard links are not possible (${error.code || error.message}); copying the files`);
      copyNoticeShown = true;
    }
    const temporary = `${entry.link}.copying`;
    created.push({ file: temporary });
    fs.copyFileSync(entry.source, temporary);
    if ((await sha256File(temporary)) !== entry.sha256)
      throw new Error(`copy of ${entry.path} does not match the manifest`);
    fs.renameSync(temporary, entry.link);
    const stat = fs.statSync(entry.link);
    copies[entry.link.toLowerCase()] = [stat.size, stat.mtimeMs];
  }

  // Everything or nothing: a failure removes what this call created, so the app never runs on half a pack.
  async function activate() {
    const created = [];
    const copies = readCopies();
    try {
      // A link (e.g. a junction put there by hand) at a package folder would redirect the writes below into the pack.
      for (const packageDir of PACK_LLAMA_PACKAGES) {
        const full = fromRelative(resourcesDir, packageDir);
        if (fs.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) removeEntry(full);
      }
      for (const entry of fileLinks) await linkFile(entry, copies, created);
      for (const stray of strayPackageFiles(resourcesDir, knownFiles)) removeEntry(fromRelative(resourcesDir, stray));
      fs.writeFileSync(path.join(packDir, COPIES_NAME), JSON.stringify(copies));
      if (!linksOk()) throw new Error('links were not created as expected');
    } catch (error) {
      for (const item of created.reverse()) {
        try {
          if (item.file) fs.rmSync(item.file, { force: true });
          else fs.rmSync(item.dir, { recursive: true, force: true });
        } catch (_error) {}
      }
      throw error;
    }
  }

  function removeOtherVersions() {
    try {
      for (const name of fs.readdirSync(root)) {
        if (name === packVersion || name === `${packVersion}.zip`) continue;
        fs.rmSync(path.join(root, name), { recursive: true, force: true });
      }
    } catch (_error) {}
  }

  async function writeStamp(dir) {
    const files = {};
    for (const entry of manifest.files)
      files[entry.path] = [entry.size, fs.statSync(fromRelative(dir, entry.path)).mtimeMs];
    fs.writeFileSync(path.join(dir, STAMP_NAME), JSON.stringify({ packVersion, files }));
  }

  async function activateInstalled() {
    setState('activating');
    try {
      await activate();
      removeOtherVersions();
      log(`active (${packVersion})`);
      setState('active');
    } catch (error) {
      warn('activation failed, continuing on Vulkan/CPU:', error.message);
      setState('failed');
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

  async function install() {
    const controller = new AbortController();
    pack.controller = controller;
    try {
      const assetUrl = `${testOrigin || releaseBase}/${release}/${packAssetName(packVersion)}`;
      fs.mkdirSync(root, { recursive: true });
      setState('downloading');
      const sha256 = await fetchSha256(`${assetUrl}.sha256`, controller.signal);
      const zipSize = await fetchSize(assetUrl, controller.signal);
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
        isCancelled: () => controller.signal.aborted,
        retryLimit: 3,
      });
      setState('extracting');
      fs.rmSync(paths.staging, { recursive: true, force: true });
      fs.mkdirSync(paths.staging);
      await extractZip(paths.zip, paths.staging, controller.signal);
      setState('verifying');
      const problems = await verifyTree(paths.staging, manifest, controller.signal);
      if (problems.length) {
        // A zip that extracts to something else is not worth resuming: drop it and download again next time.
        fs.rmSync(paths.zip, { force: true });
        throw new Error(`downloaded pack does not match the manifest: ${problems.slice(0, 3).join('; ')}`);
      }
      await writeStamp(paths.staging);
      fs.rmSync(packDir, { recursive: true, force: true });
      fs.renameSync(paths.staging, packDir);
      fs.rmSync(paths.zip, { force: true });
      await activateInstalled();
    } catch (error) {
      fs.rmSync(paths.staging, { recursive: true, force: true });
      if (controller.signal.aborted) {
        // The partial zip stays for a resumed download.
        setState('paused');
      } else {
        warn('install failed, continuing on Vulkan/CPU (retried at the next start):', error.message);
        setState('failed');
      }
    } finally {
      pack.controller = null;
    }
  }

  // 'ok' | 'invalid' | 'aborted'. The folder exists without a valid stamp (copied by hand, interrupted, or changed
  // files), so every file is checked.
  async function verifyExisting() {
    const controller = new AbortController();
    pack.controller = controller;
    setState('verifying');
    try {
      const problems = await verifyTree(packDir, manifest, controller.signal, [STAMP_NAME, COPIES_NAME]);
      if (problems.length) {
        warn('installed pack is not valid, downloading it again:', problems.slice(0, 3).join('; '));
        fs.rmSync(packDir, { recursive: true, force: true });
        return 'invalid';
      }
      await writeStamp(packDir);
      return 'ok';
    } catch (error) {
      if (!controller.signal.aborted) {
        warn('could not verify the installed pack:', error.message);
        return 'invalid';
      }
      setState('paused');
      return 'aborted';
    } finally {
      pack.controller = null;
    }
  }

  async function run() {
    if (pack.running || !enabled || pack.busyJobs > 0) return;
    pack.running = true;
    try {
      if (fs.existsSync(packDir)) {
        const checked = stampMatches() ? 'ok' : await verifyExisting();
        if (checked === 'aborted') return;
        if (checked === 'ok') return await activateInstalled();
      }
      if (!hasNvidia()) return setState('inactive');
      await install();
    } finally {
      pack.running = false;
      if (pack.state === 'paused') schedule(idleDelayMs);
    }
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
    // Installed and linked packs activate at once (an app update only needs the links again); a missing pack is
    // downloaded in the background shortly after start, but only when an NVIDIA GPU is present.
    start() {
      if (!enabled) return;
      if (fs.existsSync(packDir) && stampMatches() && linksOk()) {
        log(`active (${packVersion}, already linked)`);
        setState('active');
        return;
      }
      schedule(fs.existsSync(packDir) ? 0 : startDelayMs);
    },
    // Manual "retry" from the device card.
    retry() {
      if (['failed', 'disk-space', 'missing'].includes(pack.state)) {
        setState('missing');
        schedule(0);
      }
    },
    // A transcription, translation or model download pauses the pack download until the app is idle again.
    async runJob(job) {
      pack.busyJobs++;
      abort();
      try {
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
  configure,
  createCudaPack,
  isActive: () => (current ? current.isActive() : true),
  retry: () => current?.retry(),
  getStatus: () => (current ? current.getStatus() : { enabled: false, state: 'inactive', percent: 0, needGB: 0 }),
  listFiles,
  verifyTree,
};
