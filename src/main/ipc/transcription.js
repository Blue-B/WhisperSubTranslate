const path = require('path');
const fs = require('fs');
const C = require('../../shared/ipc-channels');
const { applySrtCleanup, removeTrailingPeriods, wrapCuesForDisplay } = require('../services/srt-cleanup');
const { outputDestination, writeFileAtomic } = require('../services/file-safety');

function registerTranscriptionHandlers(ipcMain, transcription) {
  ipcMain.handle(C.EXTRACT_SUBTITLES, async (event, payload = {}) => {
    const { filePaths, filePath, model, language, device, cleanup, outputOptions } = payload;
    const filesToProcess = filePaths || (filePath ? [filePath] : []);
    if (!filesToProcess.length) return { success: true, results: [] };
    transcription.configureExtraction(payload);
    transcription.resetStop();
    const send = (channel, message) => {
      if (!event.sender.isDestroyed()) event.sender.send(channel, message);
    };
    const results = [];
    const failures = [];
    let userStopped = false;
    for (const currentFile of filesToProcess) {
      if (transcription.isStopped()) {
        userStopped = true;
        break;
      }
      let staging;
      try {
        const destination = outputDestination(currentFile, outputOptions);
        if (destination.policy === 'skip' && fs.existsSync(destination.path)) {
          results.push({ source: currentFile, skipped: true });
          continue;
        }
        // Every invocation owns a fresh output directory. Old subtitles can never satisfy this run.
        staging = fs.mkdtempSync(path.join(path.dirname(destination.path), '.wst-extract-'));
        const srtPath = await transcription.extractSingleFile(
          currentFile,
          model,
          language,
          device,
          path.join(staging, 'subtitle.srt')
        );
        const raw = fs.readFileSync(srtPath, 'utf8');
        let content = raw;
        if (cleanup && (cleanup.removeSpeakerTags || cleanup.removeSDH)) {
          const cleaned = applySrtCleanup(raw, { ...cleanup, speakerDashes: payload.speakerDashes === true });
          if (!cleaned.trim() && raw.trim())
            send(C.OUTPUT_UPDATE, 'Output cleanup skipped (would remove all lines).\n');
          else content = cleaned;
        }
        // Language of the transcript: the user's choice, or what whisper detected with Auto (null if unknown).
        const transcriptLang =
          language && language !== 'auto' ? language : transcription.getDetectedLanguage?.() || null;
        content = removeTrailingPeriods(content, transcriptLang);
        content = wrapCuesForDisplay(content) || content;
        if (transcription.isStopped()) throw new Error('Stopped by user');
        const saved = writeFileAtomic(destination.path, content, destination.policy);
        results.push({ source: currentFile, srtPath: saved, skipped: !saved, language: transcriptLang });
        if (saved) send(C.OUTPUT_UPDATE, `Completed: ${path.basename(currentFile)}\n`);
      } catch (error) {
        const message = error?.message || String(error);
        // A killed engine can fail with its own message after Stop; the stop flag decides, not the wording.
        userStopped = message === 'Stopped by user' || !!transcription.isStopped?.();
        failures.push({ source: currentFile, error: message, userStopped });
        if (userStopped) break;
      } finally {
        if (staging) fs.rmSync(staging, { recursive: true, force: true });
      }
    }
    const successCount = results.filter((result) => !result.skipped).length;
    // A stop is not a failure: the log already says the job is stopping, so no red summary line.
    if (!userStopped)
      send(C.OUTPUT_UPDATE, `\nExtraction stage finished (success: ${successCount}, failed: ${failures.length})`);
    return {
      success: failures.length === 0 && !userStopped,
      results,
      srtFile: results.length === 1 ? results[0].srtPath : undefined,
      skipped: results.length > 0 && results.every((result) => result.skipped),
      failures,
      error: failures[0]?.error,
      userStopped,
    };
  });
  ipcMain.handle(C.STOP_CURRENT_PROCESS, async () => {
    transcription.stop();
    return { success: true };
  });
}

module.exports = { registerTranscriptionHandlers };
