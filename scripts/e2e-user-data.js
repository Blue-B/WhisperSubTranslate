'use strict';

// Every Electron e2e script boots the app from source with a throwaway userData (WHISPER_PORTABLE_DATA),
// so a test run never reads, changes or clears the developer's real app data.
const fs = require('fs');
const os = require('os');
const path = require('path');

// models/ since 2.6.0; the older top-level folders are moved there when the app starts.
const MODEL_FOLDERS = ['models', '_models', '_faster-whisper', 'hy-mt-models'];

// Real folders with hard-linked files: deleting or replacing a file in the copy leaves the source intact.
function hardLinkTree(source, target) {
  fs.mkdirSync(target);
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) hardLinkTree(from, to);
    else if (entry.isFile()) fs.linkSync(from, to);
  }
}

function removeE2eUserData(userData) {
  if (path.dirname(userData) !== os.tmpdir() || !path.basename(userData).startsWith('wst-e2e-')) {
    throw new Error(`Refusing to delete a folder outside the e2e temp area: ${userData}`);
  }
  try {
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (error) {
    console.warn(`[e2e] Could not remove temporary userData ${userData}: ${error.message}`);
  }
}

// WST_E2E_MODELS_FROM=<a userData folder> lets the model e2e scripts use already installed models.
function createE2eUserData(name, { withModels = false } = {}) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), `wst-e2e-${name}-`));
  process.on('exit', () => removeE2eUserData(userData));
  const modelsFrom = withModels ? process.env.WST_E2E_MODELS_FROM : '';
  for (const folder of modelsFrom ? MODEL_FOLDERS : []) {
    const source = path.join(path.resolve(modelsFrom), folder);
    if (!fs.existsSync(source)) continue;
    try {
      hardLinkTree(source, path.join(userData, folder));
    } catch (error) {
      throw new Error(
        `Could not hard-link ${source} into ${userData} (${error.code}); the temp folder must be on the same drive`
      );
    }
  }
  return userData;
}

module.exports = { createE2eUserData, removeE2eUserData };
