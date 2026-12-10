#!/usr/bin/env node
/**
 * build-cuda-pack.js - the NVIDIA CUDA pack that is not part of the Windows app zip.
 *
 * afterPack moves the pack files out of win-unpacked into dist2/cuda-pack (same layout, relative to `resources`).
 * This script checks that folder against src/main/services/cuda-pack-manifest.json (exact file set, size, SHA-256)
 * and zips it. The app verifies every downloaded file against the same manifest before it links anything.
 *
 *   node scripts/build-cuda-pack.js <packDir> [<out.zip>]        verify, then zip (writes <out.zip>.sha256)
 *   node scripts/build-cuda-pack.js --write-manifest <packDir>   rewrite the manifest after bumping a component
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { spawnSync } = require('child_process');
const { WHISPER_CPP_VERSION } = require('./postinstall');
const {
  PACK_WHISPER_FILES,
  PACK_LLAMA_PACKAGES,
  PACK_RELEASES,
  packAssetName,
} = require('../src/main/services/cuda-pack-layout');

const { listFiles, verifyTree } = require('../src/main/services/cuda-pack');

const ROOT = path.join(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT, 'src', 'main', 'services', 'cuda-pack-manifest.json');
const GITHUB_ASSET_LIMIT = 2 * 1024 ** 3;

// cuda-wc<whisper.cpp>-nlc<node-llama-cpp>-cu12: the component versions this pack's binaries come from.
function derivePackVersion(lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'))) {
  const versionOf = (name) => lock.packages?.[`node_modules/${name}`]?.version;
  const nodeLlama = versionOf('node-llama-cpp');
  for (const name of PACK_LLAMA_PACKAGES.map((entry) => entry.split('/').pop())) {
    if (versionOf(`@node-llama-cpp/${name}`) !== nodeLlama) {
      throw new Error(`@node-llama-cpp/${name} must be locked to node-llama-cpp ${nodeLlama}`);
    }
  }
  return `cuda-wc${WHISPER_CPP_VERSION.replace(/^v/, '')}-nlc${nodeLlama}-cu12`;
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    fs.createReadStream(file)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')));
  });
}

async function buildManifestFromTree(dir, packVersion) {
  const files = [];
  for (const entry of listFiles(dir)) files.push({ ...entry, sha256: await sha256File(path.join(dir, entry.path)) });
  return { packVersion, files };
}

// The manifest must describe exactly the layout the app links: the four whisper-cpp files and both llama packages.
function layoutProblems(manifest) {
  const files = manifest.files.map((entry) => entry.path);
  const problems = files
    .filter(
      (file) =>
        !PACK_WHISPER_FILES.includes(file) && !PACK_LLAMA_PACKAGES.some((directory) => file.startsWith(`${directory}/`))
    )
    .map((file) => `manifest path outside the pack layout ${file}`);
  for (const file of PACK_WHISPER_FILES) if (!files.includes(file)) problems.push(`manifest lacks ${file}`);
  for (const directory of PACK_LLAMA_PACKAGES) {
    if (!files.some((file) => file.startsWith(`${directory}/`))) problems.push(`manifest lacks ${directory}`);
  }
  return problems;
}

function readManifest() {
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
}

function zipPack(dir, zipPath) {
  const sevenZip = require('7zip-bin').path7za;
  fs.rmSync(zipPath, { force: true });
  const result = spawnSync(sevenZip, ['a', '-tzip', '-mm=Deflate', '-mx=9', '-mmt=on', path.resolve(zipPath), '*'], {
    cwd: dir,
    stdio: 'inherit',
  });
  if (result.status !== 0) throw new Error(`7za failed (${result.status ?? result.error?.message})`);
}

async function main(argv) {
  const writeManifest = argv[0] === '--write-manifest';
  const [packDir, zipPath] = writeManifest ? [argv[1]] : argv;
  if (!packDir || !fs.existsSync(packDir))
    throw new Error('usage: build-cuda-pack.js [--write-manifest] <packDir> [out.zip]');
  const packVersion = derivePackVersion();
  if (writeManifest) {
    const manifest = await buildManifestFromTree(packDir, packVersion);
    fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`Wrote ${path.relative(ROOT, MANIFEST_PATH)} (${manifest.files.length} files, ${packVersion})`);
    return;
  }
  const manifest = readManifest();
  if (manifest.packVersion !== packVersion) {
    throw new Error(`Manifest is for ${manifest.packVersion}, the locked components are ${packVersion}`);
  }
  if (!PACK_RELEASES[packVersion])
    throw new Error(`No release is registered for ${packVersion} in cuda-pack-layout.js`);
  const problems = [...layoutProblems(manifest), ...(await verifyTree(packDir, manifest))];
  if (problems.length) throw new Error(`CUDA pack does not match its manifest:\n  ${problems.join('\n  ')}`);
  console.log(`CUDA pack ${packVersion}: ${manifest.files.length} files match the manifest`);
  if (!zipPath) return;
  zipPack(packDir, zipPath);
  const size = fs.statSync(zipPath).size;
  if (size >= GITHUB_ASSET_LIMIT) throw new Error(`pack zip is ${size} bytes (limit 2 GiB)`);
  const digest = await sha256File(zipPath);
  fs.writeFileSync(`${zipPath}.sha256`, `${digest}  ${path.basename(zipPath)}\n`);
  if (path.basename(zipPath) !== packAssetName(packVersion)) {
    console.warn(`Note: the app downloads the asset named ${packAssetName(packVersion)}`);
  }
  console.log(`Created ${zipPath} (${size} bytes, sha256 ${digest})`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = { derivePackVersion, layoutProblems, buildManifestFromTree, readManifest, MANIFEST_PATH };
