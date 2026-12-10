'use strict';

// The app was called WhisperSubTranslate until 2.6.0. Its data folder (settings, models, history, logs) moves once
// from <appData>/WhisperSubTranslate to <appData>/Cueaxis. If the move fails (an older version still has files open,
// no permission), the old folder keeps being used for this run and the move is tried again on the next start, so
// nothing is lost either way.
const fs = require('fs');
const path = require('path');

const DATA_FOLDER = 'Cueaxis';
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

// Model files live under <data>/models, speech and translation apart, each engine in its own folder. Before 2.6.0
// they were top-level folders named after the engine (_models, _faster-whisper, hy-mt-models, ...).
const MODEL_DIRS = Object.freeze({
  whisper: ['models', 'speech', 'whisper'],
  sync: ['models', 'speech', 'sync'],
  cohere: ['models', 'speech', 'cohere'],
  speakers: ['models', 'speech', 'speakers'],
  translation: ['models', 'translation'],
});
const LEGACY_MODEL_DIRS = Object.freeze({
  whisper: '_models',
  sync: '_faster-whisper',
  cohere: '_crispasr',
  speakers: '_speaker-diarization',
  translation: 'hy-mt-models',
});

function modelDir(base, kind) {
  return path.join(base, ...MODEL_DIRS[kind]);
}

// Moves an old folder into its new place. When both exist, entries the new folder lacks are moved one by one and
// the old folder is removed once empty. A failure leaves the files where they are (logged, retried next start).
function moveFolder(from, to, fsApi) {
  if (!fsApi.existsSync(from)) return false;
  try {
    fsApi.mkdirSync(path.dirname(to), { recursive: true });
    if (!fsApi.existsSync(to)) {
      fsApi.renameSync(from, to);
      return true;
    }
    for (const name of fsApi.readdirSync(from)) {
      if (!fsApi.existsSync(path.join(to, name))) fsApi.renameSync(path.join(from, name), path.join(to, name));
    }
    if (!fsApi.readdirSync(from).length) fsApi.rmdirSync(from);
    return true;
  } catch (error) {
    console.warn(`[Data] Could not move ${from} to ${to}: ${error.message}`);
    return false;
  }
}

// Once per start, for the data folder and for a separate ASCII model folder (non-ASCII Windows accounts).
// verifiedDir: where verified-model-files.json is (the data folder).
function migrateModelFolders(base, verifiedDir = base, fsApi = fs) {
  for (const [kind, legacy] of Object.entries(LEGACY_MODEL_DIRS)) {
    const from = path.join(base, legacy);
    const to = modelDir(base, kind);
    if (moveFolder(from, to, fsApi)) rebaseVerifiedFiles(verifiedDir, from, to, fsApi);
  }
}

module.exports = {
  resolveDataFolder,
  migrateModelFolders,
  modelDir,
  DATA_FOLDER,
  LEGACY_DATA_FOLDER,
  LEGACY_MODEL_DIRS,
};
