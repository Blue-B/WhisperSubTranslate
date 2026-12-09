'use strict';

// The app was called WhisperSubTranslate until 2.6.0. Its data folder (settings, models, history, logs) moves once
// from <appData>/WhisperSubTranslate to <appData>/Ariora. If the move fails (an older version still has files open,
// no permission), the old folder keeps being used for this run and the move is tried again on the next start, so
// nothing is lost either way.
const fs = require('fs');
const path = require('path');

const DATA_FOLDER = 'Ariora';
const LEGACY_DATA_FOLDER = 'WhisperSubTranslate';
const VERIFIED_FILES_NAME = 'verified-model-files.json';

// Model hash results are kept per absolute file path; after the move they point into the new folder.
function rebaseVerifiedFiles(dir, from, to, fsApi) {
  const file = path.join(dir, VERIFIED_FILES_NAME);
  let saved;
  try {
    saved = JSON.parse(fsApi.readFileSync(file, 'utf8'));
  } catch (_error) {
    return;
  }
  const prefix = from.toLowerCase() + path.sep;
  const rebased = {};
  for (const [key, value] of Object.entries(saved)) {
    rebased[key.toLowerCase().startsWith(prefix) ? to + key.slice(from.length) : key] = value;
  }
  try {
    fsApi.writeFileSync(file, JSON.stringify(rebased));
  } catch (_error) {
    /* the models are then hashed once more */
  }
}

// Returns the folder to use as userData.
function resolveDataFolder(appData, fsApi = fs) {
  const current = path.join(appData, DATA_FOLDER);
  const legacy = path.join(appData, LEGACY_DATA_FOLDER);
  if (fsApi.existsSync(current) || !fsApi.existsSync(legacy)) return current;
  try {
    fsApi.renameSync(legacy, current);
  } catch (error) {
    console.warn(`[Data] Could not move ${legacy} to ${current}, using it as is: ${error.message}`);
    return legacy;
  }
  rebaseVerifiedFiles(current, legacy, current, fsApi);
  return current;
}

module.exports = { resolveDataFolder, DATA_FOLDER, LEGACY_DATA_FOLDER };
