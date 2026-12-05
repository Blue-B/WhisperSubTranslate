'use strict';

// CUDA pack: install, verification, linking, update reuse and every failure path, with tiny fixture files and a
// local HTTP server standing in for the GitHub release.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const { acquireLock, createCudaPack } = require('../src/main/services/cuda-pack');
const {
  PACK_WHISPER_FILES,
  PACK_LLAMA_PACKAGES,
  PACK_RELEASES,
  packAssetName,
} = require('../src/main/services/cuda-pack-layout');

const PACK_VERSION = Object.keys(PACK_RELEASES)[0];
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const wait = (condition, ms = 5000) =>
  new Promise((resolve, reject) => {
    const started = Date.now();
    const poll = () => {
      if (condition()) resolve();
      else if (Date.now() - started > ms) reject(new Error('timed out waiting for the CUDA pack'));
      else setTimeout(poll, 10);
    };
    poll();
  });

function fixtureFiles() {
  const files = {};
  for (const entry of PACK_WHISPER_FILES) files[entry] = `whisper:${entry}`;
  for (const directory of PACK_LLAMA_PACKAGES) {
    files[`${directory}/package.json`] = `{"name":"${directory}"}`;
    files[`${directory}/bins/backend.dll`] = `backend:${directory}`;
  }
  return files;
}

function writeTree(dir, files) {
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(dir, ...relative.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

function manifestFor(files) {
  return {
    packVersion: PACK_VERSION,
    files: Object.entries(files)
      .map(([file, content]) => ({ path: file, size: Buffer.byteLength(content), sha256: sha256(content) }))
      .sort((a, b) => (a.path < b.path ? -1 : 1)),
  };
}

async function startServer(handlers) {
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    handlers(request, response);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close() };
}

function serveAsset(body, { sidecarDigest = sha256(body), status = 200 } = {}) {
  const asset = `/${PACK_RELEASES[PACK_VERSION]}/${packAssetName(PACK_VERSION)}`;
  return (request, response) => {
    if (status !== 200) return response.writeHead(status).end();
    if (request.url === `${asset}.sha256`) return response.end(`${sidecarDigest}  ${packAssetName(PACK_VERSION)}\n`);
    if (request.url !== asset) return response.writeHead(404).end();
    const range = /bytes=(\d+)-(\d*)/.exec(request.headers.range || '');
    if (!range) return response.writeHead(200, { 'content-length': body.length }).end(body);
    const start = Number(range[1]);
    const end = range[2] ? Number(range[2]) : body.length - 1;
    response
      .writeHead(206, { 'content-range': `bytes ${start}-${end}/${body.length}`, 'content-length': end - start + 1 })
      .end(body.subarray(start, end + 1));
  };
}

async function runCudaPackTests() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-cuda-pack-'));
  const files = fixtureFiles();
  const manifest = manifestFor(files);
  const payload = Buffer.from('pretend this is the downloaded zip');
  const goodTree = path.join(root, 'good-tree');
  writeTree(goodTree, files);
  const makeApp = (name) => {
    const resourcesDir = path.join(root, name, 'resources');
    fs.mkdirSync(path.join(resourcesDir, 'whisper-cpp'), { recursive: true });
    fs.mkdirSync(path.join(resourcesDir, 'app.asar.unpacked', 'node_modules', '@node-llama-cpp', 'win-x64'), {
      recursive: true,
    });
    fs.writeFileSync(path.join(resourcesDir, 'whisper-cpp', 'whisper-cli.exe'), 'cpu capable');
    return resourcesDir;
  };
  // The extractor stands in for tar.exe: it unpacks a prepared tree, or one with a tampered file.
  const extractorFor = (tree) => async (_zip, destination) => fs.cpSync(tree, destination, { recursive: true });
  const options = (userDataDir, resourcesDir, origin, extra = {}) => ({
    enabled: true,
    manifest,
    resourcesDir,
    userDataDir,
    testOrigin: origin,
    hasNvidia: () => true,
    startDelayMs: 0,
    idleDelayMs: 20,
    extractZip: extractorFor(goodTree),
    ...extra,
  });
  const expectLinked = (resourcesDir) => {
    for (const entry of PACK_WHISPER_FILES) {
      assert.strictEqual(fs.readFileSync(path.join(resourcesDir, ...entry.split('/')), 'utf8'), files[entry]);
    }
    for (const directory of PACK_LLAMA_PACKAGES) {
      assert.strictEqual(
        fs.readFileSync(path.join(resourcesDir, ...directory.split('/'), 'bins', 'backend.dll'), 'utf8'),
        files[`${directory}/bins/backend.dll`]
      );
    }
  };
  const expectUnlinked = (resourcesDir) => {
    for (const entry of PACK_WHISPER_FILES) assert.ok(!fs.existsSync(path.join(resourcesDir, ...entry.split('/'))));
    for (const directory of PACK_LLAMA_PACKAGES) {
      assert.ok(!fs.existsSync(path.join(resourcesDir, ...directory.split('/'))));
    }
  };

  try {
    // Not a packaged Windows build, or no pack managed: nothing is ever required.
    assert.strictEqual(createCudaPack({ enabled: false }).isActive(), true);

    // (a) fresh start: missing pack -> background download -> verified -> linked -> active.
    {
      const server = await startServer(serveAsset(payload));
      const userData = path.join(root, 'ud-a');
      const app1 = makeApp('app-a1');
      const states = [];
      const pack = createCudaPack(options(userData, app1, server.origin));
      pack.onStatus((status) => states.push(status.state));
      assert.strictEqual(pack.isActive(), false, 'inactive until installed');
      pack.start();
      await wait(() => pack.isActive());
      assert.deepStrictEqual(
        states.filter((state, index) => state !== states[index - 1]),
        ['downloading', 'extracting', 'verifying', 'activating', 'active']
      );
      expectLinked(app1);
      assert.ok(!fs.existsSync(path.join(userData, '_cuda', `${PACK_VERSION}.zip`)), 'zip removed after install');
      assert.ok(fs.existsSync(path.join(userData, '_cuda', PACK_VERSION, '.verified.json')));
      assert.ok(
        server.requests.some((line) => line === `GET /${PACK_RELEASES[PACK_VERSION]}/${packAssetName(PACK_VERSION)}`)
      );
      // The app's own files are untouched.
      assert.strictEqual(fs.readFileSync(path.join(app1, 'whisper-cpp', 'whisper-cli.exe'), 'utf8'), 'cpu capable');

      // (c) an app update swaps the folder: the same pack links again without a download.
      const before = server.requests.length;
      const app2 = makeApp('app-a2');
      const reused = createCudaPack(options(userData, app2, server.origin));
      assert.strictEqual(reused.isActive(), false);
      reused.start();
      await wait(() => reused.isActive());
      expectLinked(app2);
      assert.strictEqual(server.requests.length, before, 'no request for an already installed pack');
      // Removing the old folder (what the updater does) must not touch the pack.
      fs.rmSync(path.join(root, 'app-a1'), { recursive: true, force: true });
      assert.ok(fs.existsSync(path.join(userData, '_cuda', PACK_VERSION, ...PACK_WHISPER_FILES[0].split('/'))));
      // Dropping another hard link of the files (the old folder) changes their ctime: the next start hashes them again
      // before CUDA counts as active (not at once), without any download, and records the new identity.
      const again = createCudaPack(options(userData, app2, server.origin));
      again.start();
      assert.strictEqual(again.isActive(), false, 'changed file identity: rehash before active');
      await wait(() => again.isActive());
      assert.strictEqual(server.requests.length, before, 'rehashing in place needs no request');
      const instant = createCudaPack(options(userData, app2, server.origin));
      instant.start();
      assert.strictEqual(instant.isActive(), true, 'unchanged since the last hash: active at once');

      // Damaged linked file (size changed) -> not trusted: verified/re-fetched instead of loaded.
      fs.rmSync(path.join(userData, '_cuda', PACK_VERSION, ...PACK_WHISPER_FILES[0].split('/')));
      fs.writeFileSync(path.join(userData, '_cuda', PACK_VERSION, ...PACK_WHISPER_FILES[0].split('/')), 'damaged!!');
      const repaired = createCudaPack(options(userData, makeApp('app-a3'), server.origin));
      repaired.start();
      assert.strictEqual(repaired.isActive(), false);
      await wait(() => repaired.isActive());
      assert.ok(server.requests.length > before, 'a damaged pack is downloaded again');
      server.close();
    }

    // (b) corrupted download, wrong content, offline, 404: never active, no links, retried later.
    for (const [name, handlers, extra] of [
      ['checksum mismatch', serveAsset(payload, { sidecarDigest: sha256('other') }), {}],
      ['not found', serveAsset(payload, { status: 404 }), {}],
      [
        'tampered file',
        serveAsset(payload),
        (() => {
          const tampered = path.join(root, 'tampered-tree');
          writeTree(tampered, { ...files, [PACK_WHISPER_FILES[1]]: 'tampered cublas' });
          return { extractZip: extractorFor(tampered) };
        })(),
      ],
      [
        'extra file',
        serveAsset(payload),
        (() => {
          const extra = path.join(root, 'extra-tree');
          writeTree(extra, { ...files, 'whisper-cpp/evil.dll': 'x' });
          return { extractZip: extractorFor(extra) };
        })(),
      ],
      [
        'missing file',
        serveAsset(payload),
        (() => {
          const partial = { ...files };
          delete partial[PACK_WHISPER_FILES[0]];
          const missing = path.join(root, 'missing-tree');
          writeTree(missing, partial);
          return { extractZip: extractorFor(missing) };
        })(),
      ],
    ]) {
      const server = await startServer(handlers);
      const userData = path.join(root, `ud-b-${name.replace(/ /g, '-')}`);
      const app = makeApp(`app-b-${name.replace(/ /g, '-')}`);
      const pack = createCudaPack(options(userData, app, server.origin, extra));
      pack.start();
      await wait(() => pack.getStatus().state === 'failed');
      assert.strictEqual(pack.isActive(), false, name);
      expectUnlinked(app);
      assert.ok(!fs.existsSync(path.join(userData, '_cuda', PACK_VERSION)), `${name}: nothing installed`);
      // Retry (device card button) goes through the same path again.
      pack.retry();
      await wait(() => pack.getStatus().state === 'failed' && server.requests.length >= 2);
      server.close();
    }
    {
      // Offline: the server is gone.
      const server = await startServer(serveAsset(payload));
      const origin = server.origin;
      server.close();
      const userData = path.join(root, 'ud-offline');
      const app = makeApp('app-offline');
      const pack = createCudaPack(options(userData, app, origin));
      pack.start();
      await wait(() => pack.getStatus().state === 'failed');
      assert.strictEqual(pack.isActive(), false);
      expectUnlinked(app);
    }
    {
      // A server that works the second time: the next start installs it.
      let failing = true;
      const good = serveAsset(payload);
      const server = await startServer((request, response) =>
        failing ? response.writeHead(503).end() : good(request, response)
      );
      const userData = path.join(root, 'ud-retry');
      const app = makeApp('app-retry');
      const first = createCudaPack(options(userData, app, server.origin));
      first.start();
      await wait(() => first.getStatus().state === 'failed');
      failing = false;
      const second = createCudaPack(options(userData, app, server.origin));
      second.start();
      await wait(() => second.isActive());
      expectLinked(app);
      server.close();
    }

    // (e) no NVIDIA GPU: no request at all, and the pack is not required by anything.
    {
      const server = await startServer(serveAsset(payload));
      const app = makeApp('app-e');
      const pack = createCudaPack(options(path.join(root, 'ud-e'), app, server.origin, { hasNvidia: () => false }));
      pack.start();
      await wait(() => pack.getStatus().state === 'inactive');
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.deepStrictEqual(server.requests, []);
      assert.ok(!fs.existsSync(path.join(root, 'ud-e', '_cuda')));
      server.close();
    }

    // A running job pauses the download; the download resumes when the app is idle.
    {
      const gate = { release: null };
      const good = serveAsset(payload);
      const server = await startServer((request, response) => {
        if (request.url.endsWith('.zip') && request.headers.range?.startsWith('bytes=0-0'))
          return good(request, response);
        if (request.url.endsWith('.zip'))
          return new Promise((resolve) => (gate.release = resolve)).then(() => good(request, response));
        return good(request, response);
      });
      const userData = path.join(root, 'ud-pause');
      const app = makeApp('app-pause');
      const pack = createCudaPack(options(userData, app, server.origin));
      let finishJob;
      const job = pack.runJob(() => new Promise((resolve) => (finishJob = resolve)));
      pack.start();
      await new Promise((resolve) => setTimeout(resolve, 80));
      assert.strictEqual(pack.getStatus().state, 'missing', 'no download while a job runs');
      assert.strictEqual(server.requests.length, 0);
      finishJob();
      await job;
      await wait(() => gate.release);
      gate.release();
      await wait(() => pack.isActive());
      expectLinked(app);
      server.close();
    }

    // An existing real file/folder where a pack file belongs (older full install merged over the app) is replaced.
    {
      const server = await startServer(serveAsset(payload));
      const userData = path.join(root, 'ud-stale');
      const app = makeApp('app-stale');
      fs.writeFileSync(path.join(app, 'whisper-cpp', 'ggml-cuda.dll'), 'unverified old backend');
      const stale = path.join(app, 'app.asar.unpacked', 'node_modules', '@node-llama-cpp', 'win-x64-cuda');
      fs.mkdirSync(stale, { recursive: true });
      fs.writeFileSync(path.join(stale, 'package.json'), 'unverified old package');
      fs.writeFileSync(path.join(stale, 'old-extra.dll'), 'a stray file the manifest does not know');
      const pack = createCudaPack(options(userData, app, server.origin));
      pack.start();
      await wait(() => pack.isActive());
      expectLinked(app);
      assert.ok(!fs.existsSync(path.join(stale, 'old-extra.dll')), 'stray files in a package folder are removed');
      // Deleting the whole app folder (what an update does) leaves the pack untouched.
      fs.rmSync(path.join(root, 'app-stale'), { recursive: true, force: true });
      assert.ok(fs.existsSync(path.join(userData, '_cuda', PACK_VERSION, ...PACK_WHISPER_FILES[0].split('/'))));
      assert.ok(
        fs.existsSync(path.join(userData, '_cuda', PACK_VERSION, ...PACK_LLAMA_PACKAGES[0].split('/'), 'package.json'))
      );
      server.close();
    }

    // (P0) A link (junction/symlink) anywhere below the known pack paths aborts activation: nothing outside is written
    // or deleted, nothing is linked, and the app stays on Vulkan/CPU.
    for (const [name, where] of [
      ['package folder', ['app.asar.unpacked', 'node_modules', '@node-llama-cpp', 'win-x64-cuda-ext']],
      ['nested folder', ['app.asar.unpacked', 'node_modules', '@node-llama-cpp', 'win-x64-cuda', 'bins']],
      ['whisper-cpp folder', ['whisper-cpp']],
    ]) {
      const server = await startServer(serveAsset(payload));
      const userData = path.join(root, `ud-link-${name.replace(/ /g, '-')}`);
      const app = makeApp(`app-link-${name.replace(/ /g, '-')}`);
      const outside = path.join(root, `outside-${name.replace(/ /g, '-')}`);
      fs.mkdirSync(path.join(outside, 'bins'), { recursive: true });
      for (const keep of ['keep.txt', 'ggml-cuda.dll', 'backend.dll', 'package.json']) {
        fs.writeFileSync(path.join(outside, keep), 'must survive');
        fs.writeFileSync(path.join(outside, 'bins', keep), 'must survive');
      }
      const linkPath = path.join(app, ...where);
      fs.rmSync(linkPath, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(linkPath), { recursive: true });
      fs.symlinkSync(outside, linkPath, 'junction');
      const pack = createCudaPack(options(userData, app, server.origin));
      pack.start();
      await wait(() => pack.getStatus().state === 'failed');
      assert.strictEqual(pack.getStatus().reason, 'unsafe', name);
      assert.deepStrictEqual(server.requests, [], `${name}: nothing is downloaded for an unsafe app folder`);
      assert.strictEqual(pack.isActive(), false, name);
      const surviving = [];
      const walk = (directory) => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
          const full = path.join(directory, entry.name);
          if (entry.isDirectory()) walk(full);
          else surviving.push(full);
        }
      };
      walk(outside);
      assert.strictEqual(surviving.length, 8, `${name}: nothing created or removed through the link`);
      for (const file of surviving) assert.strictEqual(fs.readFileSync(file, 'utf8'), 'must survive', name);
      assert.ok(fs.lstatSync(linkPath).isSymbolicLink(), `${name}: the link itself is left alone`);
      server.close();
    }

    // (P0) Bytes are what counts. A corrupted app-folder file (same length, same timestamp) is replaced from the
    // verified pack when a new app version first activates it; bytes that do not match after linking fail the
    // activation and take every file out of the app folder again.
    {
      const server = await startServer(serveAsset(payload));
      const exdev = () => {
        throw Object.assign(new Error('cross-device'), { code: 'EXDEV' });
      };
      const userData = path.join(root, 'ud-bytes');
      const app1 = makeApp('app-bytes1');
      const first = createCudaPack(options(userData, app1, server.origin, { appVersion: '1.0.0', linkSync: exdev }));
      first.start();
      await wait(() => first.isActive());
      const victim = path.join(app1, ...PACK_WHISPER_FILES[2].split('/'));
      const before = fs.statSync(victim);
      fs.writeFileSync(victim, Buffer.alloc(before.size, 0x58));
      fs.utimesSync(victim, before.atime, before.mtime);
      const next = createCudaPack(options(userData, app1, server.origin, { appVersion: '1.0.1', linkSync: exdev }));
      next.start();
      assert.strictEqual(next.isActive(), false, 'a corrupted file is never trusted');
      await wait(() => next.isActive());
      assert.strictEqual(
        fs.readFileSync(victim, 'utf8'),
        files[PACK_WHISPER_FILES[2]],
        'replaced by the verified bytes'
      );
      // A link step that produces other bytes (a scanner or a bad disk) never activates.
      const userData2 = path.join(root, 'ud-bytes2');
      const app2 = makeApp('app-bytes2');
      const wrongBytes = (_source, destination) => fs.writeFileSync(destination, 'not the manifest bytes');
      const bad = createCudaPack(options(userData2, app2, server.origin, { linkSync: wrongBytes }));
      bad.start();
      await wait(() => bad.getStatus().state === 'failed');
      assert.strictEqual(bad.getStatus().reason, 'bytes');
      assert.strictEqual(bad.isActive(), false);
      expectUnlinked(app2);
      server.close();
    }

    // (P0) Files left in the app folder with no activation record (pack deleted, stale links) are removed at start.
    {
      const server = await startServer(serveAsset(payload));
      const userData = path.join(root, 'ud-leftover');
      const app = makeApp('app-leftover');
      fs.writeFileSync(path.join(app, 'whisper-cpp', 'ggml-cuda.dll'), 'old backend');
      fs.mkdirSync(path.join(app, ...PACK_LLAMA_PACKAGES[0].split('/')), { recursive: true });
      fs.writeFileSync(path.join(app, ...PACK_LLAMA_PACKAGES[0].split('/'), 'package.json'), 'old');
      const pack = createCudaPack(options(userData, app, server.origin, { hasNvidia: () => false }));
      pack.start();
      // Startup itself touches nothing (cleanup belongs under the installation lock); CUDA is simply not active.
      assert.ok(fs.existsSync(path.join(app, 'whisper-cpp', 'ggml-cuda.dll')), 'start() does not delete');
      assert.strictEqual(pack.isActive(), false);
      await wait(() => !fs.existsSync(path.join(app, 'whisper-cpp', 'ggml-cuda.dll')));
      assert.ok(!fs.existsSync(path.join(app, ...PACK_LLAMA_PACKAGES[0].split('/'), 'package.json')));
      assert.strictEqual(pack.isActive(), false);
      server.close();
    }

    // (P1) Two app instances share the user data: only the lock holder installs; a dead holder's lock is taken over.
    {
      const server = await startServer(serveAsset(payload));
      const userData = path.join(root, 'ud-lock');
      const appA = makeApp('app-lock-a');
      const appB = makeApp('app-lock-b');
      const a = createCudaPack(options(userData, appA, server.origin, { startDelayMs: 0 }));
      const b = createCudaPack(options(userData, appB, server.origin, { startDelayMs: 0 }));
      a.start();
      b.start();
      await wait(() => a.isActive() && b.isActive(), 15000);
      expectLinked(appA);
      expectLinked(appB);
      assert.strictEqual(
        server.requests.filter((line) => line.endsWith('.zip')).length,
        2,
        'one size probe and one download, not two downloads'
      );
      const lockRoot = path.join(userData, '_cuda');
      assert.ok(!fs.existsSync(path.join(lockRoot, '.lock')), 'the lock is released');
      // A lock held by a live process blocks; one left by a dead process (or an unreadable one) is taken over.
      fs.writeFileSync(path.join(lockRoot, '.lock'), JSON.stringify({ pid: process.ppid, startedAt: Date.now() }));
      assert.strictEqual(acquireLock(lockRoot), null, 'live holder');
      fs.writeFileSync(path.join(lockRoot, '.lock'), JSON.stringify({ pid: 2 ** 22 + 12345, startedAt: 1 }));
      const release = acquireLock(lockRoot);
      assert.ok(release, 'dead holder is taken over');
      assert.strictEqual(acquireLock(lockRoot), null, 'we hold it now');
      release();
      assert.ok(!fs.existsSync(path.join(lockRoot, '.lock')));
      server.close();
    }

    // (P1) Lock rules: a live owner never expires; a reused PID, a dead owner and an old unreadable file do;
    // reclaiming never unlinks a replacement lock.
    {
      const lockRoot = path.join(root, 'locks');
      const lockFile = path.join(lockRoot, '.lock');
      fs.mkdirSync(lockRoot, { recursive: true });
      const write = (content) =>
        fs.writeFileSync(lockFile, typeof content === 'string' ? content : JSON.stringify(content));
      const age = (ms) => {
        const time = new Date(Date.now() - ms);
        fs.utimesSync(lockFile, time, time);
      };
      const live = { isAlive: () => true, startOf: () => 'S1' };
      write({ pid: 4242, token: 'a', start: 'S1', startedAt: 1 });
      age(24 * 60 * 60 * 1000);
      assert.strictEqual(acquireLock(lockRoot, live), null, 'a confirmed-live owner never expires, however old');
      assert.strictEqual(
        acquireLock(lockRoot, { isAlive: () => true, startOf: () => null }),
        null,
        'start unknown: live'
      );
      const reused = acquireLock(lockRoot, { isAlive: () => true, startOf: (pid) => (pid === 4242 ? 'OTHER' : 'S1') });
      assert.ok(reused, 'same PID, other start time: the PID was reused');
      reused();
      write({ pid: 4242, token: 'a', start: 'S1', startedAt: 1 });
      const dead = acquireLock(lockRoot, { isAlive: (pid) => pid !== 4242, startOf: () => 'S2' });
      assert.ok(dead, 'dead owner');
      dead();
      // Half-written lock: held during the initialization grace, reclaimable afterwards.
      write('{"pid":');
      assert.strictEqual(acquireLock(lockRoot, live), null, 'being written: grace period');
      age(60 * 1000);
      const stale = acquireLock(lockRoot, live);
      assert.ok(stale, 'unreadable for longer than the grace period');
      stale();
      // A replacement lock that appears while reclaiming is left alone (and the contender gives up).
      write({ pid: 4242, token: 'old', start: 'S1', startedAt: 1 });
      const replacement = JSON.stringify({ pid: process.pid, token: 'fresh', start: 'S1', startedAt: Date.now() });
      const result = acquireLock(lockRoot, {
        isAlive: (pid) => pid !== 4242,
        startOf: () => 'S1',
        onReclaim: () => fs.writeFileSync(lockFile, replacement),
      });
      assert.strictEqual(result, null, 'the replacement holds the lock');
      assert.strictEqual(fs.readFileSync(lockFile, 'utf8'), replacement, 'replacement lock not unlinked');
      assert.ok(!fs.existsSync(`${lockFile}.takeover`), 'takeover marker released');
      // Two reclaimers: the one holding the takeover marker wins, the other backs off.
      fs.writeFileSync(lockFile, JSON.stringify({ pid: 4242, token: 'old', start: 'S1', startedAt: 1 }));
      let nested = 'unset';
      const winner = acquireLock(lockRoot, {
        isAlive: (pid) => pid !== 4242,
        startOf: () => 'S1',
        onReclaim: () => {
          nested = acquireLock(lockRoot, { isAlive: (pid) => pid !== 4242, startOf: () => 'S1', pid: process.pid + 1 });
        },
      });
      assert.ok(winner, 'marker holder reclaims');
      assert.strictEqual(nested, null, 'a second reclaimer backs off');
      winner();
      assert.ok(!fs.existsSync(lockFile) && !fs.existsSync(`${lockFile}.takeover`));
    }

    // (P1) Two instances on the SAME app folder: the second one must not delete files the first is activating.
    {
      const server = await startServer(serveAsset(payload));
      const userData = path.join(root, 'ud-same-app');
      const app = makeApp('app-same');
      const first = createCudaPack(options(userData, app, server.origin, { appVersion: '1.0.0' }));
      first.start();
      await wait(() => first.isActive());
      const requests = server.requests.length;
      // A new app version has to activate (hash) again; start both instances on the same folder at once.
      const a = createCudaPack(options(userData, app, server.origin, { appVersion: '2.0.0', startDelayMs: 0 }));
      const b = createCudaPack(options(userData, app, server.origin, { appVersion: '2.0.0', startDelayMs: 0 }));
      const seen = new Set();
      a.onStatus((status) => seen.add(`a:${status.state}`));
      b.onStatus((status) => seen.add(`b:${status.state}`));
      a.start();
      b.start();
      assert.ok(fs.existsSync(path.join(app, ...PACK_WHISPER_FILES[0].split('/'))), 'start() deleted nothing');
      await wait(() => a.isActive() && b.isActive(), 15000);
      expectLinked(app);
      assert.ok(
        ![...seen].some((entry) => entry.endsWith(':failed')),
        `no failure on a shared app folder: ${[...seen]}`
      );
      assert.strictEqual(server.requests.length, requests, 'no download');
      server.close();
    }

    // (P1) Same app version, same inode, same length, restored mtime: only ctime shows it. Never trusted.
    {
      const server = await startServer(serveAsset(payload));
      const userData = path.join(root, 'ud-ctime');
      const app = makeApp('app-ctime');
      const pack = createCudaPack(options(userData, app, server.origin));
      pack.start();
      await wait(() => pack.isActive());
      const victim = path.join(app, ...PACK_WHISPER_FILES[1].split('/'));
      const before = fs.statSync(victim, { bigint: true });
      fs.writeFileSync(victim, Buffer.alloc(Number(before.size), 0x5a));
      fs.utimesSync(victim, before.atime, before.mtime);
      const after = fs.statSync(victim, { bigint: true });
      assert.strictEqual(after.ino, before.ino, 'same inode');
      assert.strictEqual(after.size, before.size, 'same length');
      assert.notStrictEqual(after.ctimeNs, before.ctimeNs, 'ctime moved');
      const next = createCudaPack(options(userData, app, server.origin));
      next.start();
      assert.strictEqual(next.isActive(), false, 'ctime changed: not trusted from metadata');
      await wait(() => next.getStatus().state === 'failed');
      assert.strictEqual(next.getStatus().reason, 'bytes');
      assert.strictEqual(next.isActive(), false);
      expectUnlinked(app);
      server.close();
    }

    // (P1) A job waits until the installer has stopped and rolled back; nothing is linked while the job runs.
    {
      let releaseExtract;
      const gate = new Promise((resolve) => (releaseExtract = resolve));
      const server = await startServer(serveAsset(payload));
      const userData = path.join(root, 'ud-quiesce');
      const app = makeApp('app-quiesce');
      let extracting = false;
      const pack = createCudaPack(
        options(userData, app, server.origin, {
          extractZip: async (_zip, destination, signal) => {
            extracting = true;
            await new Promise((resolve, reject) => {
              signal.addEventListener('abort', () => reject(new Error('aborted')));
              gate.then(resolve);
            });
            fs.cpSync(goodTree, destination, { recursive: true });
          },
        })
      );
      pack.start();
      await wait(() => extracting);
      const order = [];
      const job = pack.runJob(async () => {
        order.push(`job-start:${pack.getStatus().state}`);
        expectUnlinked(app);
      });
      await job;
      releaseExtract();
      assert.deepStrictEqual(order, ['job-start:paused'], 'the installer was cancelled before the job started');
      assert.ok(!fs.existsSync(path.join(userData, '_cuda', PACK_VERSION)), 'cancelled install leaves no pack');
      // Idle again: the installer resumes (resumable zip) and activates.
      await wait(() => pack.isActive(), 15000);
      expectLinked(app);
      server.close();
    }

    // (P1) A job also waits for a running activation: a copy in progress is cancelled and rolled back.
    {
      const server = await startServer(serveAsset(payload));
      const userData = path.join(root, 'ud-activating');
      const app = makeApp('app-activating');
      const first = createCudaPack(options(userData, app, server.origin));
      first.start();
      await wait(() => first.isActive());
      fs.rmSync(path.join(root, 'app-activating'), { recursive: true, force: true });
      const appNew = makeApp('app-activating-new');
      const pack = createCudaPack(options(userData, appNew, server.origin, { appVersion: '9.9.9' }));
      pack.start();
      await wait(() => ['verifying', 'activating'].includes(pack.getStatus().state), 5000).catch(() => {});
      const seen = [];
      await pack.runJob(async () => {
        seen.push(pack.getStatus().state);
        // Settled either way: a cancelled activation left nothing behind; a finished one is fully linked.
        if (pack.getStatus().state === 'paused') expectUnlinked(appNew);
        else expectLinked(appNew);
      });
      assert.ok(['paused', 'active'].includes(seen[0]), `job started on a settled installer (${seen[0]})`);
      server.close();
    }

    // (P1) Read-only app folder: clear diagnostic before anything is downloaded, Vulkan/CPU stay in use.
    if (process.getuid && process.getuid() !== 0) {
      const server = await startServer(serveAsset(payload));
      const userData = path.join(root, 'ud-readonly');
      const app = makeApp('app-readonly');
      fs.chmodSync(path.join(app, 'whisper-cpp'), 0o555);
      const pack = createCudaPack(options(userData, app, server.origin));
      pack.start();
      await wait(() => pack.getStatus().state === 'failed');
      assert.strictEqual(pack.getStatus().reason, 'readonly');
      assert.strictEqual(pack.isActive(), false);
      assert.deepStrictEqual(server.requests, [], 'nothing is downloaded for a folder that cannot take it');
      fs.chmodSync(path.join(app, 'whisper-cpp'), 0o755);
      server.close();
    }

    // (P1) App on another volume (hard links impossible): copy needs space on the app drive; not enough -> diagnostic.
    for (const [name, space] of [
      ['enough space copies and verifies', () => {}],
      [
        'not enough space',
        () => {
          throw new Error('Not enough disk space');
        },
      ],
    ]) {
      const server = await startServer(serveAsset(payload));
      const userData = path.join(root, `ud-xvol-${name.replace(/ /g, '-')}`);
      const app = makeApp(`app-xvol-${name.replace(/ /g, '-')}`);
      const exdev = () => {
        throw Object.assign(new Error('cross-device'), { code: 'EXDEV' });
      };
      const pack = createCudaPack(options(userData, app, server.origin, { linkSync: exdev, assertSpace: space }));
      pack.start();
      if (name === 'not enough space') {
        // The probe says "other volume" only when device ids differ; the copy decision itself is at link time.
        await wait(() => ['disk-space', 'failed', 'active'].includes(pack.getStatus().state));
        assert.ok(['disk-space', 'active'].includes(pack.getStatus().state));
        if (pack.getStatus().state === 'disk-space') {
          assert.strictEqual(pack.getStatus().reason, 'app-drive');
          expectUnlinked(app);
        }
      } else {
        await wait(() => pack.isActive());
        expectLinked(app);
        // Copies are separate files (not the pack's inode).
        const copy = fs.statSync(path.join(app, ...PACK_WHISPER_FILES[0].split('/')));
        const source = fs.statSync(path.join(userData, '_cuda', PACK_VERSION, ...PACK_WHISPER_FILES[0].split('/')));
        assert.notStrictEqual(copy.ino, source.ino);
        // A later start accepts them from the recorded identity without hashing again.
        const next = createCudaPack(options(userData, app, server.origin, { linkSync: exdev }));
        next.start();
        assert.strictEqual(next.isActive(), true);
      }
      server.close();
    }

    // Activation failure rolls back every link it created.
    {
      const server = await startServer(serveAsset(payload));
      const userData = path.join(root, 'ud-rollback');
      const app = makeApp('app-rollback');
      // A file where the package scope folder must be makes the last link fail.
      fs.rmSync(path.join(app, 'app.asar.unpacked', 'node_modules', '@node-llama-cpp'), {
        recursive: true,
        force: true,
      });
      fs.writeFileSync(path.join(app, 'app.asar.unpacked', 'node_modules', '@node-llama-cpp'), 'not a folder');
      const pack = createCudaPack(options(userData, app, server.origin));
      pack.start();
      await wait(() => pack.getStatus().state === 'failed');
      assert.strictEqual(pack.isActive(), false);
      for (const entry of PACK_WHISPER_FILES) assert.ok(!fs.existsSync(path.join(app, ...entry.split('/'))));
      server.close();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log('[CudaPack] install, verification, linking, update reuse, pause and failure paths (ok)');
}

module.exports = runCudaPackTests;

if (require.main === module) {
  runCudaPackTests().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
