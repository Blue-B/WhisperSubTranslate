#!/usr/bin/env node
/**
 * check-cuda-pack-release.js - a release that does not own its CUDA pack still depends on it: the app downloads the
 * pack from the release that first shipped this packVersion (PACK_RELEASES). This fails unless that release
 * really carries the pack zip and its .sha256, consistent with each other.
 *
 *   node scripts/check-cuda-pack-release.js <ownerTag>     (needs the gh CLI; GH_TOKEN/GH_REPO from the workflow)
 */
'use strict';

const { execFileSync } = require('child_process');
const { PACK_RELEASES, packAssetName } = require('../src/main/services/cuda-pack-layout');

const GITHUB_ASSET_LIMIT = 2 * 1024 ** 3;

// Problems (empty = the owner release carries a usable pack for this packVersion).
// assets: [{ name, size, digest? }] as printed by `gh release view --json assets`; shaText: the .sha256 file.
function checkOwnerRelease({ packVersion, ownerTag, assets, shaText }) {
  const problems = [];
  if (PACK_RELEASES[packVersion] !== ownerTag) {
    problems.push(`${packVersion} is owned by ${PACK_RELEASES[packVersion] || 'no release'}, not ${ownerTag}`);
  }
  const zipName = packAssetName(packVersion);
  const zip = (assets || []).find((asset) => asset.name === zipName);
  const sum = (assets || []).find((asset) => asset.name === `${zipName}.sha256`);
  if (!zip) problems.push(`release ${ownerTag} has no asset ${zipName}`);
  else if (!(zip.size > 0 && zip.size < GITHUB_ASSET_LIMIT))
    problems.push(`${zipName} has an invalid size (${zip.size})`);
  if (!sum) problems.push(`release ${ownerTag} has no asset ${zipName}.sha256`);
  const match = /^([a-f0-9]{64})\s+\*?(\S+)\s*$/i.exec(String(shaText || '').trim());
  if (sum && !match) problems.push(`${zipName}.sha256 is not "<sha256>  <name>"`);
  else if (match) {
    if (match[2] !== zipName) problems.push(`${zipName}.sha256 names ${match[2]}`);
    const digest = /^sha256:([a-f0-9]{64})$/i.exec(zip?.digest || '');
    if (digest && digest[1].toLowerCase() !== match[1].toLowerCase()) {
      problems.push(`${zipName}.sha256 (${match[1]}) differs from the uploaded zip digest (${digest[1]})`);
    }
  }
  return problems;
}

function gh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

function main(ownerTag) {
  const manifest = require('../src/main/services/cuda-pack-manifest.json');
  const { packVersion } = manifest;
  const assets = JSON.parse(gh(['release', 'view', ownerTag, '--json', 'assets'])).assets;
  const zipName = packAssetName(packVersion);
  let shaText = '';
  try {
    shaText = gh(['release', 'download', ownerTag, '--pattern', `${zipName}.sha256`, '--output', '-']);
  } catch (_error) {
    shaText = '';
  }
  const problems = checkOwnerRelease({ packVersion, ownerTag, assets, shaText });
  if (problems.length)
    throw new Error(`CUDA pack ${packVersion} is not usable from ${ownerTag}:\n  ${problems.join('\n  ')}`);
  console.log(`CUDA pack ${packVersion} is published with ${ownerTag} (${zipName} + .sha256)`);
}

if (require.main === module) {
  try {
    if (!process.argv[2]) throw new Error('usage: check-cuda-pack-release.js <ownerTag>');
    main(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { checkOwnerRelease };
