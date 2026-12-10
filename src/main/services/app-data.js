'use strict';

// Where the app keeps its data (settings, models, history, logs): Settings > About shows it so users know what to
// delete for a full cleanup. That is %APPDATA%\Cueaxis (moved from WhisperSubTranslate, see data-folder.js), or the 'portable-data' folder next to the exe.
const fs = require('fs');
const path = require('path');

async function folderBytes(dir) {
  let total = 0;
  let entries = [];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (_error) {
    return 0; // a missing or unreadable folder holds nothing we can count
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) total += await folderBytes(full);
      else if (entry.isFile()) total += (await fs.promises.stat(full)).size;
    } catch (_error) {
      /* a file removed while counting */
    }
  }
  return total;
}

// A folder that does not exist yet (models not downloaded) is resolved through its nearest existing parent, so an 8.3
// short name (C:\Users\KIMCHU~1) or a link in its path compares equal to the long one.
function realPath(target) {
  const resolved = path.resolve(target);
  try {
    return fs.realpathSync.native(resolved);
  } catch (_error) {
    const parent = path.dirname(resolved);
    return parent === resolved ? resolved : path.join(realPath(parent), path.basename(resolved));
  }
}

function isInside(child, parent) {
  const relative = path.relative(realPath(parent), realPath(child));
  return relative === '' || (!!relative && !relative.startsWith('..') && !path.isAbsolute(relative));
}

// dir: the app data folder; portable: it is the 'portable-data' folder; modelsDir: set only when the speech models live
// outside it (a Windows account name with non-ASCII letters can need a separate ASCII folder); bytes covers both.
async function getAppDataInfo({ userDataDir, speechModelsDir }) {
  const modelsOutside = speechModelsDir && !isInside(speechModelsDir, userDataDir) ? speechModelsDir : null;
  const bytes = (await folderBytes(userDataDir)) + (modelsOutside ? await folderBytes(modelsOutside) : 0);
  return {
    dir: userDataDir,
    portable: path.basename(userDataDir).toLowerCase() === 'portable-data',
    modelsDir: modelsOutside,
    bytes,
  };
}

module.exports = { getAppDataInfo };
