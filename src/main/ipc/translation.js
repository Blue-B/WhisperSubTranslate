const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const C = require('../../shared/ipc-channels');
const { outputDestination, writeFileAtomic } = require('../services/file-safety');
const localTranslator = require('../services/local-translator');
const TARGET_LANG_RE = /^[a-z]{2,8}$/i;
// Source and target languages offered in the app. Only these are taken for a language suffix in an input name.
const APP_LANGS = new Set('ko en ja zh es fr de it pt ru hu ar pl uk tr fa'.split(' '));
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

// Players load name.srt and list name.<lang>.srt as a language track. Video runs name every file after the
// transcript the extraction wrote (playerPath); an SRT input drops a known .<lang> suffix (movie.en.srt -> movie).
function subtitleBase(filePath, playerPath) {
  const name = playerPath || filePath;
  const base = name.slice(0, name.length - path.extname(name).length);
  const lang = path.extname(base).slice(1).toLowerCase();
  return !playerPath && APP_LANGS.has(lang) ? base.slice(0, -lang.length - 1) : base;
}

// destination: where the translation into lang goes. transcriptDestination: set when this translation takes the
// transcript's name (name.srt) and the transcript moves to name.<source>.srt. Until that translation is saved
// the transcript keeps its name, so a failed run still leaves name.srt.
function subtitleDestinations(filePath, lang, outputOptions, { playerPath, playerLang, transcriptLang } = {}) {
  const base = subtitleBase(filePath, playerPath);
  let destination = outputDestination(`${base}.srt`, outputOptions, `.${lang}`);
  // Never write over the input: name.ko.srt translated to Korean becomes name.ko.ko.srt.
  if (samePath(destination.path, filePath)) destination = outputDestination(filePath, outputOptions, `.${lang}`);
  const takesTranscriptName = lang === playerLang && transcriptLang && playerPath && samePath(filePath, playerPath);
  const directory = path.dirname(filePath);
  const transcriptDestination = takesTranscriptName
    ? outputDestination(`${base}.srt`, { ...outputOptions, directory }, `.${transcriptLang}`)
    : null;
  return { destination, transcriptDestination };
}

function registerTranslationHandlers(ipcMain, translator) {
  // Finish cancellation before resetting the shared translator for an immediate retry.
  let pending = Promise.resolve();
  ipcMain.handle(C.TRANSLATE_SUBTITLE, (event, payload) => {
    const epoch = translator._abortEpoch || 0;
    const job = pending.then(() => translate(event, payload, epoch));
    pending = job.catch(() => {});
    return job;
  });

  async function translate(
    event,
    {
      filePath,
      method,
      targetLang,
      targetLangs,
      sourceLang,
      device,
      localModelId,
      localProcessingMode,
      speakerDashes,
      sessionId,
      outputOptions,
      playerPath,
      playerLang,
      transcriptLang,
      removeOriginal,
    },
    epoch
  ) {
    const outputPaths = [];
    const failedLangs = [];
    const skippedLangs = [];
    const unsupportedLangs = [];
    const outputs = {};
    let transcriptPath = null; // where the transcript moved to, so a retry reads it from there
    const send = (payload) => {
      if (!event.sender.isDestroyed()) event.sender.send(C.TRANSLATION_PROGRESS, { ...payload, sessionId });
    };
    try {
      if ((translator._abortEpoch || 0) !== epoch) throw new Error('ABORTED: Translation stopped by user');
      translator.resetAbort();
      let langs = (Array.isArray(targetLangs) && targetLangs.length ? targetLangs : [targetLang])
        .map((lang) => (typeof lang === 'string' ? lang.trim() : ''))
        .filter(Boolean);
      langs = [...new Set(langs.length ? langs : ['ko'])];
      if ([...langs, playerLang || 'ko', transcriptLang || 'ko'].some((lang) => !TARGET_LANG_RE.test(lang)))
        throw new Error('Invalid target language code');
      if (playerPath != null && typeof playerPath !== 'string') throw new Error('Invalid subtitle path');
      translator.setCurrentFile(filePath);
      translator.localDevice = device === 'cpu' ? 'cpu' : 'auto';
      translator.localModelId = localTranslator.resolveModelId(localModelId);
      translator.localProcessingMode = localProcessingMode === 'auto' ? 'auto' : 'sequential';
      translator.speakerDashes = speakerDashes === true;
      send({ stage: 'starting' });
      for (let index = 0; index < langs.length; index++) {
        const lang = langs[index];
        if (translator._aborted) throw new Error('ABORTED: Translation stopped by user');
        try {
          const { destination, transcriptDestination } = subtitleDestinations(filePath, lang, outputOptions, {
            playerPath,
            playerLang,
            transcriptLang,
          });
          const swap =
            !!transcriptDestination && !(destination.policy === 'skip' && fs.existsSync(transcriptDestination.path));
          if (!swap && destination.policy === 'skip' && fs.existsSync(destination.path)) {
            skippedLangs.push(lang);
            outputs[lang] = destination.path;
            continue;
          }
          const target = swap ? path.join(path.dirname(filePath), `.wst-${randomUUID()}.srt`) : destination.path;
          let result;
          try {
            result = await translator.translateSRTFile(
              filePath,
              target,
              method,
              lang,
              (progress) => {
                const within = progress?.total ? progress.current / progress.total : 0;
                send({
                  stage: progress?.stage || 'translating',
                  current: progress?.current,
                  total: progress?.total,
                  progress: Math.round(((index + within) / langs.length) * 100),
                  currentText: progress?.text,
                  lang,
                  langIndex: index + 1,
                  langTotal: langs.length,
                });
              },
              sourceLang,
              { policy: swap ? 'overwrite' : destination.policy }
            );
            if (translator._aborted) throw new Error('ABORTED: Translation stopped by user');
            if (swap) {
              // Copy the transcript first: name.srt is replaced only once its text is safe under the new name.
              const previous =
                destination.policy === 'overwrite' && fs.existsSync(transcriptDestination.path)
                  ? fs.readFileSync(transcriptDestination.path)
                  : null;
              const moved = writeFileAtomic(transcriptDestination.path, fs.readFileSync(filePath), destination.policy);
              if (moved) {
                try {
                  fs.renameSync(target, filePath);
                } catch (error) {
                  // name.srt is held open (a player): it still has the transcript, so undo the copy for a clean retry.
                  if (previous) writeFileAtomic(moved, previous);
                  else fs.rmSync(moved, { force: true });
                  throw error;
                }
                result = filePath;
                transcriptPath = filePath = moved;
              } else {
                // Skip policy and the transcript's new name appeared meanwhile: keep name.srt, save as name.<lang>.srt.
                result = writeFileAtomic(destination.path, fs.readFileSync(target), destination.policy);
              }
            }
          } finally {
            if (swap) fs.rmSync(target, { force: true });
          }
          if (translator._aborted) throw new Error('ABORTED: Translation stopped by user');
          if (result) {
            outputPaths.push(result);
            outputs[lang] = result;
          } else {
            skippedLangs.push(lang);
            outputs[lang] = destination.path;
          }
        } catch (error) {
          if (translator._aborted || String(error?.message || '').includes('ABORTED'))
            throw new Error('ABORTED: Translation stopped by user');
          if (String(error?.message || '').startsWith('NO_DIALOGUE')) throw error; // same source for every language
          console.error(`[Translate] Language ${lang} failed: ${error.message}`);
          failedLangs.push(lang);
          if (String(error?.message || '').startsWith('LOCAL_UNSUPPORTED_LANGUAGE')) unsupportedLangs.push(lang);
        }
      }
      translator.clearFileCache();
      if (!outputPaths.length && !skippedLangs.length) {
        if (unsupportedLangs.length === failedLangs.length)
          throw new Error(`LOCAL_UNSUPPORTED_LANGUAGE: ${unsupportedLangs.join(', ')}`);
        throw new Error(`All target languages failed: ${failedLangs.join(', ')}`);
      }
      // "Also save the original subtitles" off: the transcript this run wrote goes once every language is saved.
      // Never on a failed or partial run, and never when the transcript is itself one of the saved files.
      let originalRemoved = false;
      if (
        removeOriginal === true &&
        playerPath &&
        !failedLangs.length &&
        outputPaths.length &&
        !outputPaths.some((saved) => samePath(saved, filePath))
      ) {
        try {
          fs.rmSync(filePath, { force: true });
          originalRemoved = true;
        } catch (error) {
          console.warn(`[Translate] Could not remove the original subtitles: ${error.message}`);
        }
      }
      const result = {
        success: true,
        originalRemoved,
        outputPath: outputPaths[0] || Object.values(outputs)[0],
        outputPaths,
        outputs,
        failedLangs,
        unsupportedLangs,
        skippedLangs,
        partial: failedLangs.length > 0,
        skipped: !outputPaths.length && !failedLangs.length,
        transcriptPath,
      };
      send({ stage: 'completed', progress: 100, ...result });
      return result;
    } catch (error) {
      try {
        translator.clearFileCache();
      } catch (_error) {}
      const userStopped = String(error?.message || '').includes('ABORTED');
      const message = userStopped ? 'Stopped by user' : error.message;
      const result = {
        success: false,
        error: message,
        userStopped,
        outputPaths,
        outputs,
        failedLangs,
        skippedLangs,
        transcriptPath,
      };
      send({ stage: 'error', errorMessage: message, ...result });
      return result;
    }
  }
}
module.exports = { registerTranslationHandlers };
