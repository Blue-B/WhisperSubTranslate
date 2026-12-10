#!/usr/bin/env node
/**
 * update-manifest.js - the files the in-app updater needs to download only what changed.
 *
 *   node scripts/update-manifest.js <app folder> <release zip>
 *
 * Writes, beside the zip:
 *   <zip>.files.json   every file of the app: size, SHA-256, and where its bytes sit in the zip
 *   <zip base>.exe.bin the raw Cueaxis.exe, read in 1 MiB blocks (its version info changes every release, the
 *                      rest of its 230 MB does not), with the block hashes in the file list
 *
 * Every entry is inflated from the zip and checked against the folder, so a wrong offset fails the release here
 * instead of an update on a user's PC.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const BLOCK = 1024 * 1024;
const RAW_FILE = 'Cueaxis.exe';
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

// The zip's table of contents: [{ name, at (first data byte), packed, size, deflate }]. ZIP64 is not expected (the
// release zip stays under 2 GiB and holds about 600 files) and fails loudly.
function zipEntries(zip) {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('not a zip (no end of central directory)');
  const count = zip.readUInt16LE(eocd + 10);
  let at = zip.readUInt32LE(eocd + 16);
  if (count === 0xffff || at === 0xffffffff) throw new Error('ZIP64 is not supported');
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error(`bad central directory entry ${i}`);
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const next = at + 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength).replace(/\\/g, '/');
    at = next;
    if (name.endsWith('/')) continue;
    if (method !== 0 && method !== 8) throw new Error(`${name}: compression method ${method}`);
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error(`${name}: bad local header`);
    const data = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    entries.push({ name, at: data, packed, size, deflate: method === 8 });
  }
  return entries;
}

function listFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  });
}

function buildManifest(appDir, zip) {
  const entries = zipEntries(zip);
  const onDisk = listFiles(appDir).sort();
  const inZip = entries.map((entry) => entry.name).sort();
  if (onDisk.join('\n') !== inZip.join('\n')) throw new Error('the zip and the app folder hold different files');
  const files = entries.map((entry) => {
    const disk = fs.readFileSync(path.join(appDir, ...entry.name.split('/')));
    const packed = zip.subarray(entry.at, entry.at + entry.packed);
    const data = entry.deflate ? zlib.inflateRawSync(packed) : packed;
    if (data.length !== entry.size || !data.equals(disk))
      throw new Error(`${entry.name}: zip data differs from the file`);
    const file = { path: entry.name, size: entry.size, sha256: sha256(disk), at: entry.at, packed: entry.packed };
    if (entry.deflate) file.deflate = true;
    if (entry.name === RAW_FILE) {
      file.blocks = [];
      for (let start = 0; start < disk.length; start += BLOCK)
        file.blocks.push(sha256(disk.subarray(start, start + BLOCK)));
    }
    return file;
  });
  if (!files.some((file) => file.blocks)) throw new Error(`${RAW_FILE} is not in the zip`);
  return { block: BLOCK, files };
}

if (require.main === module) {
  const [appDir, zipPath] = process.argv.slice(2);
  if (!appDir || !zipPath) {
    console.error('usage: node scripts/update-manifest.js <app folder> <release zip>');
    process.exit(2);
  }
  const manifest = buildManifest(appDir, fs.readFileSync(zipPath));
  fs.writeFileSync(`${zipPath}.files.json`, JSON.stringify(manifest));
  fs.copyFileSync(path.join(appDir, RAW_FILE), zipPath.replace(/\.zip$/, '.exe.bin'));
  console.log(`[update-manifest] ${manifest.files.length} files -> ${zipPath}.files.json`);
}

module.exports = { buildManifest, zipEntries, BLOCK };
