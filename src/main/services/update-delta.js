'use strict';
// Partial app update. The release's file list (<zip>.files.json, scripts/update-manifest.js) gives the size, SHA-256
// and place in the zip of every file of the new version. Into the new folder:
//   - a file already here with the same hash is hard-linked (copied if linking fails): nothing to download;
//   - Cueaxis.exe, whose version info changes every release, gets only its changed 1 MiB blocks from the raw copy
//     published beside the zip;
//   - any other changed or new file is fetched from the zip with an HTTP Range request and inflated.
// Files the new version no longer has are simply not carried over. Every written file is checked against the list.
// Anything unexpected throws, and the caller downloads the whole zip as before.

// original-fs: Electron's fs reads app.asar as a folder; here it is a file to hash, copy and write.
const fs = process.versions.electron ? require('original-fs') : require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');

async function sha256File(file, signal) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash, { signal });
  return hash.digest('hex');
}

// Past this share of the zip, the whole zip downloads as fast and is one request instead of many.
const WORTH_IT = 0.6;
// Each changed file is one request (through GitHub's redirect); a release that rebuilt most of the folder is cheaper
// as one zip.
const MAX_REQUESTS = 150;
const TIMEOUT_MS = 60000;

function checkEntry(file) {
  const rel = file?.path;
  const ok =
    typeof rel === 'string' &&
    rel.split('/').every((part) => part && part !== '.' && part !== '..' && !/[\\:]/.test(part)) &&
    /^[a-f0-9]{64}$/.test(file.sha256) &&
    [file.size, file.at, file.packed].every((n) => Number.isSafeInteger(n) && n >= 0) &&
    (!file.blocks || (Array.isArray(file.blocks) && file.blocks.every((h) => /^[a-f0-9]{64}$/.test(h))));
  if (!ok) throw new Error(`Bad entry in the file list: ${JSON.stringify(rel)}`);
}

async function blockHashes(file, block, signal) {
  const handle = await fs.promises.open(file, 'r');
  const buffer = Buffer.alloc(block);
  const hashes = [];
  try {
    for (let read; (read = (await handle.read(buffer, 0, block, null)).bytesRead) > 0; ) {
      if (signal?.aborted) throw signal.reason || new Error('Update cancelled');
      hashes.push(crypto.createHash('sha256').update(buffer.subarray(0, read)).digest('hex'));
    }
  } finally {
    await handle.close();
  }
  return hashes;
}

// One byte range of a release asset. get is the caller's guarded axios (allowed hosts only, also on redirects).
async function getRange(get, url, start, end, signal, responseType) {
  const response = await get({
    url,
    headers: { Range: `bytes=${start}-${end}` },
    responseType,
    timeout: TIMEOUT_MS,
    signal,
  });
  if (response.status !== 206) {
    response.data?.destroy?.();
    throw new Error(`Range request answered with ${response.status}`);
  }
  return response.data;
}

async function deltaUpdate({ appDir, dir, manifest, zipUrl, zipSize, rawUrl, get, signal, onProgress, assertSpace }) {
  const files = manifest?.files;
  const block = manifest?.block;
  if (!Array.isArray(files) || !files.length || !Number.isSafeInteger(block) || block <= 0)
    throw new Error('The file list is not valid');
  const plan = [];
  let fetchBytes = 0;
  let writeBytes = 0;
  for (const file of files) {
    checkEntry(file);
    const local = path.join(appDir, ...file.path.split('/'));
    let size = -1;
    try {
      const stat = fs.statSync(local);
      if (stat.isFile()) size = stat.size;
    } catch (_error) {}
    if (size === file.size && (await sha256File(local, signal)) === file.sha256) {
      plan.push({ file, local, keep: true });
    } else if (file.blocks && size === file.size) {
      const have = await blockHashes(local, block, signal);
      const changed = file.blocks.flatMap((hash, index) => (hash === have[index] ? [] : [index]));
      plan.push({ file, local, changed });
      fetchBytes += changed.length * block;
      writeBytes += file.size;
    } else {
      plan.push({ file });
      fetchBytes += file.packed;
      writeBytes += file.size;
    }
  }
  if (fetchBytes > zipSize * WORTH_IT) throw new Error(`${fetchBytes} of ${zipSize} bytes changed`);
  const requests = plan.reduce((n, step) => n + (step.keep ? 0 : step.changed ? step.changed.length : 1), 0);
  if (requests > MAX_REQUESTS) throw new Error(`${requests} pieces changed`);
  assertSpace(writeBytes);

  let fetched = 0;
  const progress = (bytes) => {
    fetched += bytes;
    onProgress(Math.min(99, Math.floor((fetched / Math.max(1, fetchBytes)) * 100)));
  };
  fs.mkdirSync(dir, { recursive: true });
  for (const { file, local, keep, changed } of plan) {
    const out = path.join(dir, ...file.path.split('/'));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    if (keep) {
      try {
        fs.linkSync(local, out);
      } catch (_error) {
        fs.copyFileSync(local, out);
      }
      continue;
    }
    if (changed) {
      fs.copyFileSync(local, out);
      const handle = await fs.promises.open(out, 'r+');
      try {
        for (const index of changed) {
          const start = index * block;
          const end = Math.min(file.size, start + block) - 1;
          const data = Buffer.from(await getRange(get, rawUrl, start, end, signal, 'arraybuffer'));
          if (data.length !== end - start + 1) throw new Error(`${file.path}: short block`);
          await handle.write(data, 0, data.length, start);
          progress(data.length);
        }
      } finally {
        await handle.close();
      }
    } else if (file.size === 0) {
      fs.writeFileSync(out, '');
    } else {
      const body = await getRange(get, zipUrl, file.at, file.at + file.packed - 1, signal, 'stream');
      body.on('data', (chunk) => progress(chunk.length));
      await pipeline(body, ...(file.deflate ? [zlib.createInflateRaw()] : []), fs.createWriteStream(out), { signal });
    }
    if ((await sha256File(out, signal)) !== file.sha256) throw new Error(`${file.path} does not match the file list`);
  }
  return { fetchBytes, files: plan.length, kept: plan.filter((step) => step.keep).length };
}

module.exports = { deltaUpdate };
