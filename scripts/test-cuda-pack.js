'use strict';

// CUDA pack: install, verification, linking, update reuse and every failure path, with tiny fixture files and a
// local HTTP server standing in for the GitHub release.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const { createCudaPack } = require('../src/main/services/cuda-pack');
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
      // Next start with everything linked is active at once.
      const again = createCudaPack(options(userData, app2, server.origin));
      again.start();
      assert.strictEqual(again.isActive(), true);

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

    // An existing real folder/file where a link belongs (older full install merged over the app) is replaced.
    {
      const server = await startServer(serveAsset(payload));
      const userData = path.join(root, 'ud-stale');
      const app = makeApp('app-stale');
      fs.writeFileSync(path.join(app, 'whisper-cpp', 'ggml-cuda.dll'), 'unverified old backend');
      const stale = path.join(app, 'app.asar.unpacked', 'node_modules', '@node-llama-cpp', 'win-x64-cuda');
      fs.mkdirSync(stale, { recursive: true });
      fs.writeFileSync(path.join(stale, 'package.json'), 'unverified old package');
      fs.writeFileSync(path.join(stale, 'old-extra.dll'), 'a stray file the manifest does not know');
      // A junction left at the other package folder must be unlinked, not written through into the pack.
      const strayTarget = path.join(root, 'junction-target');
      fs.mkdirSync(strayTarget, { recursive: true });
      fs.writeFileSync(path.join(strayTarget, 'keep.txt'), 'must survive');
      fs.symlinkSync(
        strayTarget,
        path.join(app, 'app.asar.unpacked', 'node_modules', '@node-llama-cpp', 'win-x64-cuda-ext'),
        'junction'
      );
      const pack = createCudaPack(options(userData, app, server.origin));
      pack.start();
      await wait(() => pack.isActive());
      expectLinked(app);
      assert.ok(!fs.existsSync(path.join(stale, 'old-extra.dll')), 'stray files in a package folder are removed');
      assert.strictEqual(fs.readFileSync(path.join(strayTarget, 'keep.txt'), 'utf8'), 'must survive');
      assert.deepStrictEqual(fs.readdirSync(strayTarget), ['keep.txt'], 'nothing written through the old junction');
      // Deleting the whole app folder (what an update does) leaves the pack untouched.
      fs.rmSync(path.join(root, 'app-stale'), { recursive: true, force: true });
      assert.ok(fs.existsSync(path.join(userData, '_cuda', PACK_VERSION, ...PACK_WHISPER_FILES[0].split('/'))));
      assert.ok(
        fs.existsSync(path.join(userData, '_cuda', PACK_VERSION, ...PACK_LLAMA_PACKAGES[0].split('/'), 'package.json'))
      );
      server.close();
    }

    // Activation failure rolls back every link it created.
    {
      const server = await startServer(serveAsset(payload));
      const userData = path.join(root, 'ud-rollback');
      const app = makeApp('app-rollback');
      // A file where the junction's parent folder must be makes the last link fail.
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
