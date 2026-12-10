# Changelog

All notable changes to Cueaxis (called WhisperSubTranslate until 2.6.0) are documented here. This project adheres to [Semantic Versioning](https://semver.org/).

## [2.6.0] - 2026-12-11

Update with a new interface, local translation with Hy-MT3, local translation context, held or repeated vocal sounds, subtitle timing, speaker-change marks, and download integrity.

### Added

- **New name, Cueaxis:** the app is now called Cueaxis; the ghost with the red scarf stays as its mark. The exe is now `Cueaxis.exe`, and on first start the data folder (settings, models, history, logs) moves by itself from `%APPDATA%\WhisperSubTranslate` to `%APPDATA%\Cueaxis`; if the move is blocked (for example, an older version still open), the old folder keeps working and the move is retried on the next start. Unzip 2.6.0 into a new folder as usual; shortcuts to the old `WhisperSubTranslate.exe` need to be recreated.
- **Cohere Transcribe 2 (optional speech model, Windows):** a second speech engine you can pick in the first-run chooser and on the Models page (about 1.5 GB, Apache-2.0, run by the CrispASR engine, MIT). On the public FLEURS test it made fewer errors than Large v3 Turbo in Korean, Japanese, Chinese and English, and it hears quiet speech better. It supports 14 languages; Large v3 Turbo stays the default.
- **Cohere Transcribe 2 Nano:** a small Cohere size (about 0.34 GB) on the same card as the full model, for PCs without a strong graphics card; the same 14 languages.
- **Model folders by kind:** model files now live under `models\speech` (Whisper, Sync, Cohere, speaker marks, each in its own folder) and `models\translation`, instead of top-level folders named after one engine (`_models`, `hy-mt-models`, ...). The old folders move there by themselves on first start.
- **One click to change the engine:** the Speech, Translation and Device rows on the right open one list right where you click (installed or not, size, whether it is slow on this PC); one click chooses. When some models are installed, Installed / All at the top of the list shows only the installed ones (remembered). This is the only place they are chosen: Settings shows the model and translation method in use and keeps the detail settings (output cleanup, local processing, API keys), and the first API key saved after choosing "Use an online translator" in the first-run setup turns that translator on. The Models page only downloads and deletes: each level of a card shows a check when its file is installed and is grey when not, and the Get / Delete button names the level. After the first-run Download later nothing counts as chosen: speech shows a Recommended model, translation stays off.
- **First-run Download later:** the setup can end without downloading the models (they download on the Models page or at the first job); with an NVIDIA card the acceleration pack is still downloaded.
- **New interface:** the window is redesigned around one page for new subtitles: a sidebar (New subtitles, History, Models, Settings), the files in the middle and an inspector on the right with the spoken language, the languages to translate into, the engine rows (speech recognition, translation, device) and the Create subtitles button. While a job runs, the middle shows the subtitles as they are written, one line at a time, with the Activity log below them; a finished batch shows its counts in the header. Settings is a page with categories and a search field instead of a dialog. The app uses its own fonts (Figtree, Red Hat Mono and a Pretendard Hangul subset, OFL) and one coral accent colour.
- **Light and dark:** Settings → General → Appearance offers Light (the default), Dark and Match Windows. The choice is applied before the window is drawn, so it does not flash.
- **First-run setup:** a fresh install opens a four-step setup: interface language (the PC's language is preselected), a check of the graphics card, memory and free space with a speech model and a local translation model picked for this PC and the reason for each pick (every model can be changed, or the translation model replaced by an online translator), one download step for the NVIDIA acceleration files and both models with progress and time left, and a final step. A setup closed during the downloads returns to them at the next start. Users of earlier versions do not see it.
- **Guided tour:** after the first-run setup a short tour walks through the first job: get a speech model (and a translation model) on the Models page, pick them in the Engine group, add a video, start and watch it run, with Back, Next, Skip and the arrow and Esc keys. Where the next step is on another page, the tour asks the user to press the real control (Models in the sidebar, the Translation tab, New subtitles) with a pointer that taps it and a ring that spreads on each tap, and goes on when they do (Skip or Esc shows a toast with Continue, in case it was pressed by mistake); the highlight and the card then slide to the new area. Settings → General → Show the tour again runs it again; users of earlier versions get a one-line offer once instead of the tour.
- **Text size:** Settings → General → Text size (Small, Normal, Large, Extra large). Normal is larger than in 2.5.2 (15 px body text instead of 13 px). The choice is saved and applied before the window is drawn.
- **Models page:** speech and translation models are on one page with two tabs: the model in use at the top, the rest grouped by size, each row with its size, whether it fits this PC and a Get or Delete button. A row above the lists shows the models folder with one Open folder button and a bar of that whole drive: the space Cueaxis takes (models and the NVIDIA acceleration files), other files and free space, each with its size. The NVIDIA acceleration files are listed at the bottom.
- **Problem report:** a failed file offers Report a problem next to Retry, with a one-time hint after the first failure of a session (never while a job runs). The report sheet shows exactly what would be shared, with file names, paths and subtitle text removed, and offers Copy, Open a GitHub issue and Send to the developer; nothing is sent until that button is pressed. Settings → About has the same report without a failed file.
- **Original subtitles toggle:** with translation on, the inspector has "Also save the original subtitles" (also in Settings → Output and downloads). Off, the original subtitle file is removed after every translation has succeeded.
- **GPU status in the sidebar:** the bottom of the sidebar shows whether graphics card acceleration is in use and the card's name, the NVIDIA files' download progress, or the reason they could not be installed with a Retry button. Clicking it opens the device settings.
- **System interface language:** until a language is chosen, the interface follows the system language (Korean, English, Japanese, Chinese or Polish; English for any other). The globe next to Settings switches it at any time.
- **Activity log copying:** besides selecting lines and pressing Ctrl+C, the log has Copy all in its header and a right-click menu with Copy and Copy all. Copied lines are plain text with their time, one per line; folded subtitle lines are copied in full.
- **App data location:** Settings → About shows the app data folder (settings, models, history, logs) with its real path, the space it uses and an Open folder button: `%APPDATA%\Cueaxis`, or the `portable-data` folder next to the exe when it exists. Deleting the app folder leaves the models there; to remove everything, delete this folder too. The README has an uninstall section with the same facts.
- **Neighbouring-line translation:** local translation sends up to 4 neighbouring subtitle lines per request, so the model sees the surrounding context, and splits the answer back into lines. The code path for Thai, which the app's target list does not offer, translates one line at a time. Lines that are empty, multi-line, or fixed interjections are not grouped.
- **Speaker-change marks (experimental, off by default):** the setting "mark speaker changes with '-'" adds a leading `-` to a subtitle line when the speaker changes. Windows x64 only. The first use downloads about 276 MB (sherpa-onnx, a pyannote segmentation model and a 3D-Speaker embedding model) from the official sources and checks size and SHA-256. A `-` already at the start of a cue is set aside before translation and put back after it, for every engine and whether or not the setting is on; a cue with a `-` on a later line too is handled as before. Audio longer than about 31 minutes is processed in 30-minute parts.
- **Ukrainian source language:** Ukrainian (`uk`) can be selected as the source language, for audio that automatic detection mistakes for another language.
- **In-app update (Windows portable build):** when a newer release exists, the app downloads its zip and `.sha256` from GitHub in the background while no job runs (a job pauses the download; it resumes when idle), checks free space first, verifies the SHA-256, and extracts it with `tar.exe` into `<app folder>.update-<version>` beside the app folder. The banner then offers "Restart to update"; with "Later" the update is applied at the next normal exit. A hidden PowerShell helper waits for the app to exit, renames the app folder to `<app folder>.old-<version>`, moves the new folder into place and starts it, and deletes the old folder once the new version runs; if a step fails it puts the old folder back. The user data folder is never touched. An app folder that is not writable (such as Program Files) or holds portable data, and Linux/macOS, keep the banner that opens the release page. From the next release on, only what changed is downloaded: the release publishes a file list (size, SHA-256 and place in the zip of every file) and the raw exe; the app reuses every file it already has with the same hash, takes only the changed 1 MiB blocks of `Cueaxis.exe` (its version info changes every release) and fetches each other changed file from the zip with a range request, checks every file against the list, and drops files the new version no longer has. A test update between two builds fetched 4.98 MB instead of the 247 MB zip. Without a file list, or when most of the app changed, it downloads the whole zip as before. The NVIDIA CUDA pack lives in the user data folder and is kept across app updates; it downloads again only when a release changes its version. New setting "Automatically download updates" (on by default). 2.5.2 has no updater, so it cannot update itself to this version.
- **Anonymous usage count:** with the new setting "Send anonymous usage statistics" (on by default), the first update check of each UTC day goes to the project's update worker (`infra/update-worker`, Cloudflare Worker + D1) with the app version, UI language and a random install ID kept in `usage-id.json` in the user data folder, plus the graphics card class (and for NVIDIA its graphics memory rounded down to a size step), the speech model, the translation method and local translation model, the number of jobs that succeeded since the last ping and the number of failures per short error code. No file names, paths, subtitle text, API keys, cloud model names or prompts. The worker stores one row per install per day, no IP address, and returns the latest release. Off, or when the worker fails or is not configured, the app asks the GitHub API directly without an ID.
- **Audio input:** audio files can be added like videos, through the file dialog (new `Audio Files` filter) or drag and drop: MP3, M4A, AAC, Opus, OGG, FLAC, WAV, AC3, E-AC3, MKA and WMA. ffmpeg converts them the same way as a video's audio, so output naming, queue, progress, history, the sync engine and speaker-change marks work as for videos. For a file with several audio tracks (such as MKA), ffmpeg's default choice is used: the track with the most channels, or the first one if they are equal.
- **Missed speech:** a second voice detector (Silero v6.2.0, about 0.9 MB, downloaded at install with a pinned SHA-256) looks for speech of 1.5 seconds or more that the main detector left out, such as quiet speech or speech over music or crowd noise. Those stretches are transcribed once more with the same model and device, and lines that are new are inserted. The detector runs on the CPU while the main pass runs. Processing takes somewhat longer. Windows only: the Linux and macOS builds do not include the detector tool and skip this step.

### Changed

- **Local translation uses Hy-MT3; Hy-MT2 removed:** the local models are Tencent Hy-MT3 1.8B Q4_K_M (1.35 GB, the default), 1.8B Q8_0 (1.91 GB, 4 GB+ graphics cards), 7B Q4_K_M (4.62 GB, 6 GB) and 7B Q6_K (6.16 GB, 8 GB+) as imatrix quantisations by Xylolabs, Tencent's 7B Q8_0 (8.73 GB, 12 GB+), and the 30B-A3B mixture-of-experts model as IQ2 (13.1 GB, 16 GB+) and Q4_K_M (19.5 GB, 24 GB+ or a Mac with 32 GB+), which use Tencent's 30B sampling settings (top_p 1.0, top_k off, no repetition penalty). The 1.8B default is Q4 because Q8 could stall on 6 GB cards with part of the memory already used by the desktop. A saved Hy-MT2 choice moves to the matching Hy-MT3 model (1.8B to 1.8B Q4, 7B Q4 to 7B Q4, 7B Q6 to 7B Q6), which is downloaded on first use like any missing model. Hy-MT2 files are not deleted automatically; when they are on disk, the Models page offers one button to remove them. Model cards show the recommended VRAM, and before a local model downloads the app compares its recommended VRAM and RAM with the PC's graphics memory (from nvidia-smi on NVIDIA cards, otherwise as node-llama-cpp reports it for Vulkan or Metal) and RAM, and warns, without blocking, when it is likely to run much slower or not load. Every file is pinned to a revision and checked against its size and SHA-256. Prompts, line grouping and checks are unchanged. The large-v3 speech model is now described as slower than large-v3-turbo but more accurate.
- **Subtitle file names:** video players load `video.srt` and list `video.<lang>.srt` as a language track, but not `video_ko.srt`. When a video or audio file is translated, the translation into the first selected target language is now `video.srt` and the transcript is `video.<source>.srt`, where the source is the language chosen or, with Auto, the language whisper detected (for example `video.ja.srt`). Other target languages are `video.<lang>.srt`. In 2.5.2 the transcript was `video.srt` and translations were `video_<lang>.srt`. Without translation the transcript is still `video.srt`. Translating an SRT file writes `name.<lang>.srt` and never overwrites the input; a language code the app offers is dropped from the input name first (`movie.en.srt` gives `movie.ko.srt`, `movie.ko.srt` translated to Korean gives `movie.ko.ko.srt`). If the source language is unknown or is also a target language, the transcript stays `video.srt` and every translation is `video.<lang>.srt`. The transcript keeps `video.srt` until the first translation is saved, so a failed translation leaves a playable `video.srt`; retrying failed languages reads the transcript under its new name. Codes are the app's own (`ko`, `en`, `ja`, `zh`, ...); Chinese is `zh` (Simplified), and a detected language outside the app's list is written with whisper's code. Files named the 2.5.2 way are left alone.
- **Shorter subtitle lines (whisper.cpp models):** long lines are cut at sentence ends and pauses using whisper's word timings, never inside a word. Japanese and Chinese lines are cut to about 32 characters, Korean to about 30, other languages to about two 42-character lines, and each line to about 6.5 seconds; a stretch with no place to cut (such as a long web address) stays as it is. Each line still starts where its speech starts. Lines whose word timings do not match the text are kept as before. The Sync engine splits its own lines as before.
- **No final period in Korean, Japanese and Chinese:** one period at the end of a subtitle line is removed in transcripts in these languages and in translations into them. "...", "…", "?" and "!" stay, and other languages keep their periods.
- **Cloud model choices:** the model lists and empty-setting defaults follow the official documentation checked on December 5, 2026. OpenAI: GPT-6.2 Astra and Sol, GPT-6.1 Terra and Sol, GPT-6 Luna and Sol, GPT-5.6 Sol (default GPT-6.2 Sol). Gemini: Gemini 4 Carbon, Neon and Hydrogen, 3.8, 3.6 and 3.5 Flash-Lite, and the 3.1 Pro preview (default Gemini 4 Hydrogen). Claude: Fable 5.2 and 5.1, Opus 5.5 and 5, Sonnet 5.5 and 5, Haiku 5.5 (default Sonnet 5.5). Requests stay valid for every listed model: GPT-6.2 uses reasoning effort `low` (it rejects `none`), and Claude 5.5 is asked for low effort without a `thinking` field. Saved ids that were retired move to their successor when settings load (`claude-opus-4-5` → `claude-opus-5-5`, `claude-haiku-4-5` → `claude-haiku-5-5`, `gemini-3.7-flash` → `gemini-3.8-flash`, `gemini-3.5-flash` → `gemini-3.6-flash`); any other saved or typed id is left as it is. The DeepL key help describes the API Developer plan (1,000,000 characters in total) and keeps the older API Free plan (500,000 per month). Account access still depends on the provider; automated checks use mocked responses, not paid API calls.
- **Windows package size:** the release zip is about 0.26 GB instead of 2.1 GB. The NVIDIA CUDA files (whisper.cpp's CUDA backend, cuBLAS/cudart, and node-llama-cpp's two CUDA packages) are no longer in the zip: on a PC with an NVIDIA graphics card the app downloads them once (about 0.97 GB, the same files as before) in the background on first start, verifies every file against a manifest built into the app, and keeps them in the user data folder, so app updates do not download them again. Until they are installed, and without an NVIDIA card, whisper.cpp and local translation use Vulkan or the CPU. CUDA is only ever loaded from a pack whose files were hashed against that manifest (again after every app update); a failed check removes the files from the app folder. If the app folder is read-only or its drive has no room for the files, the device card says so and asks to move the app folder; the app stays on Vulkan or the CPU. The cuBLAS libraries ship once and are shared by speech recognition and local translation instead of three identical copies. The 32-bit `ffprobe`, the duplicate `resources/ffprobe.exe`, and whisper.cpp demo and test executables that the app never runs are no longer bundled.
- **Compression levels on the Models page:** each translation model size (1.8B, 7B, 30B-A3B) is one card with a dial from the lightest file to the most precise one. The level it points at shows its download size, whether it fits this PC, Get or Delete, and its translation score against the uncompressed model from Tencent's Hy-MT3 report (Table 8; the 7B Q4 and Q6 files, which the report did not test, are marked as an estimate). Hy-MT3 30B-A3B Q8 (32.8 GB, the largest file Tencent publishes in the GGUF format the app reads) is new; the uncompressed original is not offered, because it is not published in that format and scores the same as Q8.
- **This PC at a glance:** the first-run setup and the Models page show, in one row, the graphics memory, RAM and disk space the chosen models need against what this PC has. Model descriptions no longer name a specific graphics card.
- **Hy-MT3 7B Q4 and Q6 download again:** the third-party repository that hosts them rewrote its history and re-quantized the files on December 7, 2026, which removed the pinned revision; the app now pins the new revision, sizes and SHA-256.
- **Local translation in its own process:** node-llama-cpp (model loading, GPU memory reads and translation) runs in a separate Electron utility process instead of the main process. Loading its GPU backend in the main process could freeze the window for up to 5 seconds when a job started soon after launch, and for shorter moments between files and while models loaded. Outputs, prompts, cancel, CPU fallback and the CUDA pack choice are unchanged; if that process stops unexpectedly, the current job fails with the model-load error and the next job starts a new one. Changing the GPU in Settings restarts it when it is idle.
- **Unchanged:** whisper.cpp stays at v1.9.1, and the pinned whisper.cpp files and Whisper model files are the same as in 2.5.2. The Windows package now also includes whisper.cpp's `whisper-vad-speech-segments.exe` for the missed-speech check.
- **Maintenance:** added `npm run security:check` and `npm run sbom` scripts, `SECURITY.md`, and more automated tests. None of these change app behavior.

### Fixed

- **Long queues:** the sidebar's file list scrolls by itself (it used to run under the Settings row) and keeps the file being worked on in view; on the main page the title, file count and Clear completed / Clear queue stay at the top while the list scrolls.
- **Small windows:** the third subtitle card of the empty-page picture is no longer hidden behind the second at 1040x680.
- **Job log:** Korean, Japanese and Chinese in the log use the app's fonts instead of the system's old fallback (GulimChe).
- **Create subtitles:** with no file added, the line under the disabled button says to add a file.
- **Settings:** closing with unsaved API settings asks in the app's own dialog instead of the system one.
- **Diagnostics report:** a report without an error no longer prints empty Error / Reason lines.
- **macOS and Linux:** Cohere Transcribe 2 and the Sync engine are no longer offered, since their engines download as Windows builds only.
- **Startup:** the graphics-card checks (`nvidia-smi` and the Vulkan probe) run without blocking the app. A virus scanner holding the probe no longer freezes the window.
- **Local translation start:** a translation model is hash-checked once and remembered (size, time and pinned hash), instead of being read through before the first translation of every session.
- **Activity log:** sync-engine, Cohere, speaker-mark and model-check lines are shown in the interface language.
- **Local models bigger than a Vulkan graphics card:** on Windows, Vulkan counts shared system memory as graphics memory, so a model larger than the card was put on it entirely and failed to load. The app now limits it to the card's own free memory and keeps the rest on the CPU. If a model fails on the GPU and also on the CPU, one error names both causes.
- **Model cards:** the Models page shows each model's whole description and size text (`Shared with Large v2 Sync`) instead of cutting them off after two lines or with "…". The size/VRAM/speed row and the buttons of cards in one row stay level.
- **Log scrolling:** the processing log can be scrolled up while a job runs. It follows new lines only while it is scrolled to the bottom, and follows again after scrolling back down; dropping the oldest lines at the 500-line limit does not move a scrolled-up view unless the lines in view are the ones dropped.
- **Local model choice:** the selected local model is saved and restored after a restart. In 2.5.2 the saved id was dropped when settings were loaded, so the selector went back to 1.8B on every start. A Hy-MT2 id moves to the matching Hy-MT3 model; any other unknown id falls back to 1.8B.
- **Local translation alignment:** a translation that shifted onto the neighbouring line, or whose output contained the instruction text (including a translated copy of the delimiter instruction), is detected and redone one line at a time. Each request's output length is capped by its source length, so a repetition loop ends sooner.
- **Local translation timeouts:** a line that times out is retried once; if it still fails, the source text is kept for that line and the log says so, instead of the whole file failing. Three such lines in a row still stop the file.
- **7B on 6 GB cards:** on Windows with a single NVIDIA GPU using CUDA, the app measures free graphics memory with `nvidia-smi` before loading a local model and caps the layers placed on the GPU at that amount. This removes a stall at the first line seen with 7B Q4 when another program was using graphics memory. If a line still gets no answer for 180 s while the model is only partly on the GPU, the app switches to the CPU and that model stays on the CPU until the app is restarted.
- **Held or repeated vocal sounds:** held or repeated vocal sounds are not dialogue and are removed before translation for every translation engine, local and online, in every source language: Japanese and Korean (ああああ, 아아아아), Chinese (啊啊啊啊), Latin-script languages (ahhh, ah ah ah ah), Cyrillic (а-а-а-а) and Arabic (آآآه). A sound is removed only when it is held or repeated (4 or more letters, syllables or sounds); in a line with other words only the sound is removed. A translated file can therefore have fewer cues than the source SRT (cues are renumbered, timings kept); the source SRT keeps them. If only such sounds remain, no translated file is written and a message says so. Stutters (お、お、おはよう), laughs and short interjections or answers such as ええ, うん, 응, 아, 그래?, Oh no, Hmm., uh-huh, 嗯 and Ах, вот как are kept.
- **Korean output from the local model:** lines where the model only spelled the Japanese sound in Hangul are translated again, and sound-only kana lines are written in Hangul. Japanese punctuation (。、) becomes Korean punctuation. Whole-line よいしょ and ふふふ get fixed Korean text (영차, 후후후). A line the model could not translate keeps its source text and is reported in the log.
- **Cue start times:** cue starts are aligned to where speech starts in the voice-detection result. A cue that begins after a silence of 10 seconds or more is checked by transcribing the speech on each side, and moved only when the text matches the later speech clearly better.
- **30-minute parts:** long files are cut into parts of about 30 minutes at the quietest point within 30 seconds of the mark instead of at a fixed time. Near-duplicate lines are removed only across a cut, so repeated short lines inside a part are kept, and a cue no longer overlaps the next one across a cut.
- **Skipped speech:** after each whisper pass, stretches of 3 seconds or more where speech was detected but whisper returned no line are transcribed again with the same model, device and language, and the lines found are inserted in time order. Very quiet speech that the voice detector does not flag can still be missing, as in 2.5.2; the sync engine usually picks those lines up. With the language set to Auto, short re-check clips are transcribed in the language detected for the main pass.
- **First line of a file:** when the first line starts on a short sound followed by a silence of 2 seconds or more and its words come after the silence, it now starts after the silence.
- **Sync engine on RTX 50 graphics cards:** the Sync engine (Faster-Whisper-XXL r245.4) does not support RTX 50 series cards. On such a card the Sync models now run on the CPU, and the device card says so and suggests large-v3-turbo.
- **Sync engine output:** spaces the engine leaves inside Japanese and Chinese words are removed from its SRT. The start message no longer says a model may be downloaded when it is already installed.
- **Messages and labels:** model downloads show "Extracting…" and "Verifying files…" instead of a frozen percentage; the model speed labels "Slow" and "Very slow" are localized in all five languages; there are clearer messages for "nothing to translate" and for a local model file that was damaged and removed. A damaged local model file is now deleted so the next run downloads it again, and the speaker-change setting turns itself off if its files fail verification. The sync engine card shows "Extracting…" while its archive is unpacked, the 7B Q6 model card says "Slow" like the model dropdown, the list-button tooltips in the provider settings follow the UI language, and a target language the selected engine cannot translate is removed from the saved target list as well as hidden.

### Security

- **Update folder:** a downloaded update is swapped in only when this copy of the app downloaded and verified it (it leaves a note in the user data folder). A folder with the update's name that something else put next to the app is removed, not started.
- **Error log:** when an online translator returns an empty answer, `errors.log` records lengths only, not the start of the subtitle line or the provider's raw answer.
- **Dependencies (patch):** cross-spawn 7.0.6 to 7.1.2 and tar 7.5.22 to 7.5.24.
- **Hash verification:** installed Whisper models and sync-engine model files must match their pinned SHA-256 before they count as installed, not only their size. The bundled `ffmpeg-static` binaries are pinned by size and SHA-256 at install and checked again in the release workflow.
- **Non-ASCII account folder:** accounts with non-ASCII names no longer use a shared `C:\Users\Public\WhisperSubTranslate` folder. The app uses the 8.3 short path of the user data folder, or a per-user `C:\Users\Public\Cueaxis-<SID>` folder limited to that account, and saves the result. Models that 2.5.2 downloaded into the shared folder are still listed and are copied with hash verification on first use; the old copy is not deleted.
- **Window-only commands:** the main process accepts internal commands (IPC) only from the app's own window. The renderer has a meta Content-Security-Policy, and API key test results are shown as text.
- **System tools:** `nvidia-smi`, `tar.exe` and `taskkill` are run from `System32`. A model id is validated before a local model is unloaded or deleted.
- **Dependencies:** Electron 43.3.0 to 43.8.7, axios 1.19.0 to 1.21.0, deepl-node 1.27.0 to 1.29.0, node-llama-cpp 3.18.1 to 3.22.3 (with matching `@node-llama-cpp/*` packages), follow-redirects 1.16.0 to 1.16.2, and electron-builder 26.15.3 to 26.18.1, to clear reported advisories. The release workflow now splits jobs that hold a write token from jobs that run downloaded or repository code.

## [2.5.2] - 2026-10-10

Patch for multi-GPU systems and screen scaling on exit.

### Added

- **GPU selection:** on systems with two or more CUDA GPUs, the device list shows each GPU by its `nvidia-smi` number and name. Selecting one limits whisper.cpp, faster-whisper and local translation to that GPU through `CUDA_VISIBLE_DEVICES` with PCI bus ordering. The choice is saved and restored at startup. If local translation has already loaded a model, restart the app for the new GPU to apply to translation. Automatic, GPU and CPU keep their previous behavior, and single-GPU systems see no new options. Vulkan device selection is not included.

### Fixed

- **Screen scaling on exit:** removed the `nvidia-smi --gpu-reset` call that ran when the window closed or the app quit. On Windows this command restarts the NVIDIA display driver for every GPU, which could briefly enlarge all windows as if text scaling had changed. Ending the app's child processes already releases CUDA memory.

### Changed

- **Windows package size:** README demo media under `assets/demo/` is no longer bundled into the app. The app never loads it, and including it pushed the Windows zip over GitHub's 2 GiB release asset limit.

## [2.5.1] - 2026-09-27

Update for output-file protection, translation retries, local-model download integrity, and application packaging.

### Added

- Local translation offers an experimental Automatic mode alongside the existing One at a time default. With full CUDA offload and sufficient RAM/VRAM, Automatic compares resource-admitted candidates on a length-stratified sample without a fixed two-worker limit for short jobs. Baseline sample translations are reused in the output. Probes that cannot repay their cost even with ideal scaling are skipped, and sufficiently small jobs stay sequential. The same policy applies to 1.8B and 7B. Calibration adds startup work; candidates need a measured gain of at least 5% and estimated remaining-work savings above the candidate's setup/probe cost. Already-spent probe time is reported rather than used to discard a faster selection. This is a bounded estimate, not a global performance optimum. Extra-context allocation failures or parallel memory errors fall back to one context on the same GPU. The screen explains the cause and same-GPU sequential retry; errors.log retains the original error, failure stage, model, backend, GPU layers and before/attempted/retry worker counts. This records a retry attempt, not guaranteed recovery. Runtime logs show the backend, GPU layers, worker count, and elapsed time. This does not combine subtitles into one prompt or guarantee a speedup on every workload.
- Choose an output folder and an existing-file policy: save under a new name (default), skip, or replace after successful processing.
- Retry only failed target languages, reusing the extracted SRT and preserving successful translations. Show partial completion in the queue and history, and update the same history entry after a retry.
- Copy diagnostic information containing app/engine versions, backend availability, and the latest error category in the current session. Keys, paths, and subtitle text are excluded. A neighboring action reveals the existing error log in the file manager, or opens its folder if no log exists, without creating a placeholder or uploading it. A reminder asks users to check private information before attaching raw logs.

### Fixed

- **Cloud model choices:** refresh presets and empty-setting defaults from official documentation checked on September 27, 2026: GPT-6 Sol/Luna/Astra, Gemini 3.8/3.7 Flash, Claude Opus 5.5 and Fable 5.1. Existing saved model IDs remain unchanged. Omit unsupported sampling parameters, budget for always-on reasoning, and exclude Gemini thought parts from subtitle text. Account access still depends on the provider; automated checks use mocked responses, not paid API calls.
- **Settings autosave:** save only the selection fields owned by the autosave handler. A delayed save no longer overwrites a newer local processing mode or provider model with a stale full-config snapshot.
- **Settings controls:** make diagnostics copying an outlined button with an icon, and place the output path, ellipsis picker, and same-folder action in one row. Keep Automatic guidance concise in all five languages: experimental parallel processing, no guarantee of the fastest setting, and One at a time as the fallback.
- **Numeric subtitle text:** keep number-only lines inside dialogue with the surrounding sentence instead of treating them as cue indices. Cues containing only numbers remain untranslated; cue indices and timestamps are preserved.
- **Output safety:** isolate each extraction attempt so an old SRT cannot turn a failed native process into a success. Save subtitles and encrypted settings through temporary files, preserving the previous destination if writing fails. Separate queue invocations no longer overwrite same-name results under the default policy.
- **Translation completion:** reject empty or missing translated dialogue, cancel supported HTTP requests on stop, and check cancellation again before saving. An immediate retry waits for the cancelled invocation to settle.
- **Download cancellation:** keep separate cancellation controllers for concurrent local-model downloads, so completing one does not disable cancellation of another.
- **Retry history:** keep independent entries for files completed in the same millisecond and replace the original failure entry when its retry succeeds.

- **Local model integrity:** Hy-MT2 1.8B and 7B downloads now use pinned revisions, exact sizes, and SHA-256 digests. Existing files are checked before loading; integrity results are cached until the file's size or modification time changes.
- **Local download recovery:** use the shared verified downloader for resume, retry, and mirror fallback. Preserve the previous model until a verified replacement is ready, restore it if installation fails, and wait for a cancelled transfer to settle before an immediate retry.
- **MyMemory errors:** permanent input errors are no longer retried as quota failures when returned with status 403. The final MyMemory fallback now receives the requested source language.
- **Windows packaging:** copy CUDA 12 runtime DLLs beside both installed node-llama-cpp CUDA backend locations. Add the complete bundled runtime directory to the app process's search path before local-model loading so automatic CUDA detection works without a system CUDA installation.
- **Small-window layout:** keep file selection and supported-format labels visible at the minimum window height, including when local translation is enabled. Local model/mode controls share a row, and model details and automatic-mode guidance can be expanded when needed. Long settings remain accessible by scrolling.
- **Language switching:** refresh engine-specific target-language guidance when changing the UI language.
- **Interface wording:** corrected five-language file input, stop, history, and shared-model guidance. Restored quiet-speech warnings in Japanese, Chinese, and Polish, fixed Korean typos and English/Polish model descriptions, and replaced model-count suffixes with complete localized messages.
- **Window lifecycle:** clear service window references on close and bind reopened windows again. Late transcription output and progress notifications are dropped when their window is absent or destroyed, without interrupting completion/error handling. This does not add background queue processing: closing the last Windows/Linux window still quits the app and stops work.
- **Log display:** preserve timestamped transcript lines while localizing status lines in the same output chunk. Restrict retained status rules to line starts and replace only one status prefix, so matching phrases inside displayed paths or error details are not translated again. Saved SRT content and actual filenames are not changed by log localization.
- **Removed obsolete log rules:** removed 35 distinct Korean patterns (123 language-specific entries) with no identified intended status producer. They could still match user content accidentally; this is not a project-wide dead-code audit.
- **Whisper child-process cleanup:** capture the spawned process in PID cleanup listeners instead of reading a shared reference that may already be null. This prevents the reproduced late-callback exception; it does not change normal app-exit behavior.
- **Local device fallback:** with device-auto, GPU-related model-load or first-context failures can retry on CPU. Remember failed models until explicit unload or app restart to avoid repeating GPU attempts for each cue. This is separate from same-GPU sequential recovery after parallel failures. Show the reason in all five interface languages while a window is open; notices without a live window are not queued for replay. This does not establish physical 7B/6GB performance.

### Changed

- Updated all five READMEs with experimental local processing, diagnostics, actual model storage and online-text disclosure. Removed stale cloud-model examples and fixed quota claims; corrected the large-v3-turbo download size. Speech and local translation models still require an initial download before offline use.
- Documented module ownership, sandboxed IPC, classic renderer script ordering, isolated development profiles and validation commands in CONTRIBUTING. Corrected the translation guide's selector and README paths. Ignore root-level user configs, profiles and models to reduce accidental commits.
- Excluded Linux shared libraries from Windows packages and removed the installer-only `scripts/postinstall.js` from the app archive. The install script remains in the repository and still runs during dependency installation.

### Internal

- Split the application into `src/main/`, `src/preload/`, `src/renderer/`, and `src/shared/`. Centralized translation configuration and error logging, and removed unused preload methods.
- Moved the sample audio to `assets/nya.wav` while retaining `resources/nya.wav` in packaged builds. Updated development tests and release checks for these paths.
- Added regression coverage for configuration encryption and migration, failed saves, local-model integrity and cancellation, MyMemory fallback, CUDA DLL destinations, and UI navigation. Log localization, late transcription callbacks and GPU fallback now also execute production functions with synthetic inputs or mocked native dependencies; these tests do not replace hardware and packaged-app checks.
- Completed the shared diagnostic-channel registry and added bidirectional request/handler parity and renderer load-order checks. Removed five unused service export entries without deleting their internally used implementations.
- Kept whisper.cpp pinned to v1.9.1. No dependency versions were changed for this release.

## [2.5.0] - 2026-08-26

Feature release adding Vulkan acceleration for compatible Windows GPUs, verified resumable downloads, and stronger release checks.

### Added

- **Vulkan GPU acceleration:** normal Whisper GGML models can use compatible AMD, Intel, and NVIDIA GPUs. Automatic mode tries CUDA first, then Vulkan, then CPU. Sync and Sync Lite remain CUDA or CPU only.
- **Model-folder shortcut:** Settings can open the exact folder used for Whisper models, including the portable and non-ASCII Windows-path fallbacks. Manually placed model files are detected there.
- **Backend status:** the device panel reports whether CUDA, Vulkan, or CPU will be used in the current environment.

### Changed

- **Verified downloads:** Whisper models, Sync files, VAD, whisper.cpp executables, the Vulkan runtime, and the Faster-Whisper archive are pinned to immutable revisions, expected sizes, and SHA-256 digests where available.
- **Download recovery:** interrupted model and Sync downloads resume from `.partial` files, switch to the configured mirror when the official endpoint is blocked, and restart safely when a server ignores or rejects the requested byte range.
- **GPU selection:** the existing GPU option now represents CUDA or Vulkan, so users do not need to know which backend their graphics card supports.

### Fixed

- **Sync disk preflight:** existing partial downloads and a verified engine archive count toward installation progress. Oversized or invalid files are removed before available space is calculated.
- **Silent input results:** a successful transcription with no speech now creates a real empty SRT file instead of returning a path that does not exist.
- **Download integrity failures:** wrong-size, oversized, truncated, or hash-mismatched files cannot be promoted to installed models or executable assets.

### Internal

- The Windows release workflow validates the CPU engine with a real sample and validates the Vulkan engine with a real sample whenever the runner exposes a Vulkan device. It requires valid SRT timings and proof that the Vulkan backend was used.
- Release archives include the project license and third-party notices, publish a SHA-256 checksum, and verify the packaged CPU and Vulkan binary layout.
- Tag values are passed to PowerShell through environment variables instead of direct expression interpolation.
- Added regression coverage for CUDA to Vulkan to CPU fallback, verified download resume and cancellation, Sync recovery-space calculations, empty SRT creation, package notices, and release gates.

## [2.4.6] - 2026-08-09

### Fixed

- **Whisper launch diagnostics:** a blocked or quarantined `whisper-cli` is no longer reported as "whisper-cli not found". The app now distinguishes a genuinely missing binary from one that exists but cannot start, reports the exact folder involved, and points at antivirus quarantine — the usual cause for packaged builds, whose binaries are unsigned. Exit code 127 on Windows is no longer mistaken for the POSIX "command not found" status.
- **Recovery guidance:** packaged installations are told to restore the shipped binary and exclude its folder from scanning instead of being sent to download whisper.cpp manually, which never applied to a build that already contains it.

### Internal

- A monthly `engine-update-check` workflow compares the pinned whisper.cpp version with the upstream latest and, when a new release exists, opens a pull request carrying a real transcription test result and a VirusTotal report, so engine upgrades become a reviewed one-click decision.
- The release workflow scans the bundled `whisper-cli.exe` and `whisper.dll` on VirusTotal before building and refuses to publish when Microsoft flags them, preventing a repeat of the v2.4.4 Defender false-positive incident. The scan is skipped when no `VIRUSTOTAL_API_KEY` secret is configured.
- The bundled whisper.cpp version is pinned to `v1.9.1` instead of following `releases/latest`. Builds were silently adopting whatever upstream had published most recently, which swapped the entire engine between 2.4.3 and 2.4.4 without review and made builds unreproducible. Upgrading is now a deliberate edit.
- The release workflow transcribes `nya.wav` with the bundled `whisper-cli` and refuses to publish unless a valid SRT comes back. The previous gate only checked that files existed, so a broken engine could ship undetected.
- The release workflow now requires `whisper-cpp/whisper-cli.exe` together with its `whisper.dll`, and rejects a CPU fallback shipped without its runtime DLL. Previously either binary alone satisfied the gate, even though CUDA mode only uses the top-level one.

## [2.4.5] - 2026-08-09

Patch follow-up for reliability issues found during a post-release full-diff audit.

### Fixed

- **Settings-load recovery:** provider inputs remain protected from stale values after a failed load, while a visible Retry action restores the editable settings once loading succeeds.
- **Settings layout:** model-list scrolling no longer moves the settings behind it. Queue actions now wrap onto a second row at narrow panel widths so the queue title and count remain visible.
- **Queue clearing:** clearing the queue while idle no longer reveals the progress panel stuck on "Preparing extraction...".
- **Local model labels:** the translation-method entry no longer claims "1.8B Q4 ~1.1 GB" for every case; it now reads "Hy-MT2 1.8B/7B" and the description lists both model sizes, matching the model sub-selector.
- **Gemini model list:** the picker now shows only general Flash and Pro models that support `generateContent`, excluding AQA, Robotics, image, audio, embedding, and managed-agent entries.
- **Large WAV handling:** RIFF and RF64 files are validated from a fixed 64-byte header instead of loading the entire WAV into Electron's main process. Invalid or outdated sibling WAV files stay untouched while conversion uses temporary storage.
- **Sync installation safety:** first-time disk checks include the extracted engine and model together, and failed Sync downloads remove partial files.
- **Model download recovery:** the first caller receives progress updates, interrupted local-model downloads retain resumable data, and cancellation state no longer leaks between processing and download flows.
- **Translation cancellation:** stopping a translation interrupts an active retry delay instead of waiting through the remaining backoff.
- **Installer failure reporting:** llama and whisper installation failures are tracked independently, redirect handoffs ignore retired-request errors, and cross-platform binary installs run through the declared sequential path.

### Internal

- Dependabot now opens only grouped security updates; scheduled version-update PRs are disabled.
- Added regression coverage for settings recovery, bounded WAV validation, complete Sync disk calculations, partial download cleanup, resumable downloads, retry cancellation, redirect races, and installer failure scopes.

## [2.4.4] - 2026-08-08

Stability patch release for translation correctness, data preservation, download safety, and Windows packaging.

### Fixed

- **Source-language forwarding** — the selected source language now reaches direct-SRT and post-extraction translation API paths. (#44)
- **DeepL context and cache isolation** — neighbouring cues are sent as context, with collision-resistant context-aware cache keys. (#49)
- **Provider error handling** — improved `:fx` key hints, rate-limit classification, and protection against writing provider error messages into subtitle files. (#41, #42, #43, #48)
- **Subtitle and VAD edge cases** — strengthened duplicate/1 ms cue merging and maximum VAD speech-duration handling. (#46, #47)
- **Sync model compatibility** — stabilized compute-type selection and CUDA/CPU fallback behavior. (#45)
- **Portable data layout** — models, settings, and caches can use `portable-data/` or `WHISPER_PORTABLE_DATA`. (#50)
- **Data preservation** — failed WAV backups preserve the source, settings edits survive asynchronous save/load races, and download cancellation/partial-file paths are safe.
- **Installation safety** — API-key and aggregate Sync peak-disk preflights run before expensive work, and Windows postinstall redirects are drained correctly.

### Internal

- Added regression coverage for WAV backup rollback, settings close/save races, Sync disk calculations, postinstall redirects, and real Windows model flows.
- Verified Windows native GGML CPU and large-v2 Sync extraction, CUDA runtime packaging, ffprobe staging, and ASAR/source synchronization.

## [2.4.3] - 2026-07-20

Patch release for the Turkish translation target, macOS whisper runtime detection, and local Hy-MT2 reliability.

### Added

- **Turkish translation target** - Turkish (`tr`) is available in the target picker, provider mappings, localized labels, documentation, and UI tests.

### Fixed

- **Local translation hanging after a device or model change** - switching between Auto and CPU could deadlock because model loading tried to acquire a lock already held by the current translation. Model load, translation, and unload now share one serialized operation queue without nested locking.
- **Stop and timeout handling for local translation** - stopping a job now aborts active Hy-MT2 inference or model download, and model operations fail with a clear error after three minutes instead of waiting indefinitely.
- **Untranslated local output detection** - comparisons now ignore case, Unicode width, spacing, and punctuation, catch short labeled echoes such as `Original: ...`, and reject files when at least 80% of cues are effectively unchanged.
- **macOS whisper runtime detection** - the installer validates the downloaded CLI by launching it and only applies the `dyld` fallback when the runtime error actually matches a missing shared library.
- **Korean drop-zone hint** - restored the functional file-selection text after an unrelated translation update replaced it.

### Internal

- Renderer status markup is built with DOM nodes, and translated HTML used by model and queue views is filtered before insertion.
- Pull requests now verify that generated locale output matches the source JSON files.

## [2.4.2] — 2026-06-24

Sync accuracy release: a dedicated Faster-Whisper engine repairs subtitle drift, the unreliable SenseVoice timing path is gone, and local translation no longer fails silently or shows misleading API errors.

### Added

- **large-v2 Sync model** — a separate Faster-Whisper-XXL engine, selectable from the model dropdown, that fixes subtitle timing drift on videos where the normal models slip out of sync. It is most accurate on non-English video (Japanese, Korean, Chinese); English is usually fine with `large-v3-turbo`. The engine downloads automatically on first use (~4.4GB) with no Python or manual setup. Device behavior is consistent: CPU runs CPU only, GPU runs GPU only, Auto tries GPU first then falls back to CPU.
- **large-v2 Sync Lite model** — runs the same Sync model file with int8 compute for lower VRAM (~3GB vs ~4.5GB), for lower-end GPUs. No extra download: Sync and Sync Lite share one model file, so installing or deleting either covers both. Both appear in the model dropdown and Model Manager, localized in all 5 UI languages.

### Changed

- **Model Manager wording and VRAM figures** — sync model cards spell out what each mode is for and list realistic VRAM (Sync ~4.5GB, Sync Lite ~3GB) from the Faster-Whisper benchmark; `large-v3-turbo` ~2GB and `large-v3` ~4GB corrected from measured runs. Device-lock note clarified so "Auto" no longer reads as GPU-only.
- **README and translated docs** — trimmed and corrected (settings file name, build output path, model tables), Contributing split into `CONTRIBUTING.md`, and all four translations synced.

### Fixed

- **Silent untranslated output safety net** — if local translation leaves most segments untranslated (the local model crashed mid-run), the job now fails with a clear message instead of saving a subtitle file identical to the source.
- **Misleading "check API key/quota" error on local translation** — failures are now reported by method: a local-model failure suggests trying CPU, only online-engine failures mention API keys. Local translation no longer falls back to online engines, respecting the offline choice.
- **Completion sound** — no longer hangs waiting on a media event that may never fire; plays reliably on job completion.

### Removed

- **SenseVoice timing refinement** — the onset-correction path could shift dialogue out of place and is replaced by the large-v2 Sync engine. The bundled SenseVoice model and the `sherpa-onnx` dependencies are removed, reducing install size.
- **Dead code** — unused ETA/formatting helpers, an unused optimal-settings probe, and orphaned split/wrap utilities removed.

## [2.4.1] — 2026-06-21

Feature + fix release on top of 2.4.0: translate to several target languages in one run, an honest real-time extraction progress bar, and always-on natural sentence segmentation for better translation quality.

### Added

- **Multi-language target selection** — pick several target languages at once and get one SRT per language from a single extraction pass. The single target dropdown is replaced by a compact multi-select list (collapsed so it does not shift the layout); selections persist across restarts, and the translation start log lists every selected target.
- **Real-time extraction progress** — the progress bar now follows Whisper's own `--print-progress` (`-pp`) output instead of an indeterminate creep, and over-long cues are split so subtitle timing tracks the actual speech.

### Changed

- **Natural sentence-level transcription is always on** — the old 50-character forced split (`-ml 50 -sow`) that garbled code-switched English terms and chopped sentences mid-clause is gone, improving translation quality. The per-feature toggle was removed.
- **Model picker wording** — the recommended `large-v3-turbo` now leads with its strength (fastest, good enough for most videos) and states plainly that `large-v3` is a bit more accurate, instead of tagging the recommended model with "may miss speech". Updated in all 5 UI languages.

### Fixed

- **Over-long cue splitting no longer chops short words apart** — a short line stretched over a long span (e.g. a sung "감사합니다" held across ~27 s) was split purely by duration, so a CJK line with no spaces was cut character-by-character into "감사 / 합니 / 다." (and spaced text along word boundaries). Splitting now requires each piece to be at least a sensible minimum length, so genuinely long sentences are still split while short held lines stay intact.
- **Progress bar pinned at 50%** — on a slow model load the pseudo-progress reached the extraction ceiling (50% when translation follows, 95% otherwise) before the first real percentage arrived; because the bar only moves forward it stayed stuck there while only the log timeline advanced. Extraction now warms up to a low cap and then resumes from the real `-pp` percentage up to that ceiling.
- **Transcript lines containing the word "error" are no longer flagged as errors** in the log view.
- **Action bar stays visible when the update banner is shown.**

### Internal

- Removed dead references to the old single-target language `<select>`, fully replaced by the multi-target list (`getSelectedTargetLangs` / `restoreTargetLangs`, persisted via localStorage `targetLangs`).

## [2.4.0] — 2026-06-10

Reliability release: the local Hy-MT2 engine no longer silently saves untranslated text (reported on Reddit: a Japanese video "translated" to English produced a Japanese SRT), failed queue items can retry themselves on long unattended runs, and the Gemini API key no longer travels in request URLs.

### Added

- **Auto-retry failed items (opt-in)** — new "Processing → Auto-retry failed items" toggle in Settings. When the queue finishes, failed files are automatically re-queued for up to 2 attempts each, so a transient extraction/translation failure no longer stalls a long unattended batch; attempt counters reset on every manual start, and manually stopped items are never auto-retried. Requested in a community comment. Localized in all 5 UI languages.
- **Target language in the start log** — the translation start line now reads "Starting translation (Hy-MT2 Local → English)..." instead of naming only the engine, so a wrong target (e.g. the Korean default) is visible immediately rather than after the whole job finishes.

### Fixed

- **Local Hy-MT2 returning untranslated text (echo)** — the local model occasionally echoes the source line unchanged, and the app saved that echo as the "translation" (the Reddit JA→EN report). The local engine now uses the official Hunyuan-MT prompt templates verbatim (English template for non-Chinese targets, Chinese template for zh/zh-Hant/yue), samples deterministically first (temperature 0) and retries once at the official 0.7, and a CJK-ratio heuristic (`looksUntranslated`, guarded against false positives on symbol-only cues and CJK targets) verifies the output. If both passes still echo, the line is handed to the existing MyMemory → ChatGPT fallback chain instead of being written out untranslated. Verified against the real 1.8B GGUF (8/8 tricky JA→EN cues, JA→KO unaffected); the 7B model shares the same code path.
- **Gemini API key in request URLs** — the key was sent as a `?key=` query parameter in three call sites, where proxies and request logs could record it. It now travels in the `x-goog-api-key` header; behavior is unchanged.

## [2.3.0] — 2026-06-09

Feature release: stops Whisper's repeated/hallucinated subtitles on silent and music sections (the most common quality complaint), adds opt-in subtitle cleanup, and improves queue/history management. Closes #27.

### Added

- **Repetition & hallucination suppression (on by default)** — videos with long non-speech stretches (music, silence, ambient/sound-effect parts) made Whisper loop the previous line over and over, or invent unrelated text. A new "Output cleanup → Suppress repeated/hallucinated lines" toggle runs the transcription through Silero **VAD (Voice Activity Detection)**, so only actual speech segments are transcribed. On a real test clip this took a 39-line repeated block (`1840年アヘン戦争` over and over) down to 5 clean dialogue lines. The Silero VAD model is downloaded automatically by `postinstall.js` (~0.9 MB); if it is missing, extraction still works and simply skips VAD. Whisper is additionally run with `--max-context 0` and `--suppress-nst` to break repetition loops.
- **Remove speaker-change markers (`>>`)** — optional toggle that strips the leading `>>` / `>>>` markers Whisper adds when it thinks the speaker changed. Dialogue text is preserved. (issue #27)
- **Remove SDH (deaf/hard-of-hearing) tags** — optional toggle that deletes sound-description lines such as `[music]`, `(applause)`, `♪`. Conservative by design: a cue is removed only when the **entire** line is a sound description, so parentheses inside real dialogue (e.g. `(sighs) I can't believe it`) are kept. Off by default. (issue #27)
- **"Clear completed" queue button** — removes only finished items from the processing queue, leaving in-progress and pending items untouched. (issue #27)
- **Per-item history deletion** — each history row now has a Delete button that removes just that entry (the log record only — the actual subtitle/video files are never touched), alongside the existing "Clear all".

### Fixed

- **Renderer crash hardening** — the app could close silently if the renderer hit an unhandled error right after transcription. `main.js` now logs `render-process-gone` / `child-process-gone` to `errors.log` and auto-reloads the renderer, with a backoff (stops after 3 reloads in 30s and shows a dialog) so a persistently crashing renderer can't loop forever.

### Internal

- New `srt-cleanup.js` — a pure (no Electron/fs) module for the speaker-tag and SDH cleanup, unit-tested via `scripts/smoke-test.js`.
- `package.json` `build.files` now includes `srt-cleanup.js` (a missing-from-package bug caught during build verification that would have crashed the packaged app on startup).
- Subtitle cleanup is applied to the extracted `.srt` before the translation stage reads it, so tags never reach the translator.

## [2.2.2] — 2026-05-30

Patch release: fixes two long-standing Windows portable issues — the CPU whisper.cpp build failing to launch on GPU-less machines (issue #26), and Korean/Japanese/Chinese Windows account names breaking subtitle extraction (issue #22).

### Fixed

- **CPU whisper.cpp build missing runtime DLLs (issue #26)** — the CPU fallback in `scripts/postinstall.js` only copied `whisper-cli.exe` into `whisper-cpp/cpu/`, leaving its dependent runtime libraries (`whisper.dll`, `ggml.dll`, `ggml-base.dll`, `ggml-cpu.dll`) behind. On a CPU-only Windows machine, Windows could not resolve those imports and Node `spawn()` surfaced the dependent-DLL failure as `ENOENT`, which the app then reported as "whisper-cli not found" even though the file was sitting right there in `resources/whisper-cpp/cpu/`. The postinstall script now copies the CLI binary AND every `.dll` next to it from the upstream `whisper-bin-x64.zip` into `whisper-cpp/cpu/`, so the portable build's CPU fallback actually launches on GPU-less machines.
- **Defensive runtime check** — `main.js` now verifies that `cpu/whisper.dll` is present before electing the CPU build at runtime; broken installs (where DLLs were never extracted) auto-fall back to the top-level binary instead of failing with a misleading "not found" message.
- **Clearer launch-failure message** — on Windows, the `ENOENT` error from `spawn()` now mentions that the failure can also mean a dependent DLL such as `whisper.dll` / `ggml*.dll` could not be loaded from the same folder, not only that the binary itself is missing.
- **Non-ASCII Windows account names breaking extraction (issue #22)** — Korean/Japanese/Chinese Windows user names produce non-ASCII paths in `%APPDATA%\whispersubtranslate\_models\...` (the GGML model location passed to whisper-cli via `-m`) and in user file paths handed to ffmpeg. whisper-cli and ffmpeg on Windows did not always survive the argv code-page round-trip, which surfaced as misleading errors like "GPU memory shortage or driver issue". Two new safeguards close the gap so non-Latin Windows accounts work without a separate English profile:
  - `getGgmlModelsDir()` now detects when the resolved userData path contains non-ASCII characters on Windows and falls back to `C:\Users\Public\WhisperSubTranslate\_models`, an ASCII path every user account can write to. All downloads, lookups, and the `-m` argument to whisper-cli automatically use the safe location.
  - `convertToWav()` now stages a non-ASCII input media file into the ASCII safe-temp directory before invoking ffmpeg — via `fs.linkSync` (instant, no extra disk on the same NTFS volume) with a `fs.copyFileSync` fallback for cross-volume cases. The hardlink/copy is cleaned up on every exit path (success, failure, user-stop).

## [2.2.1] — 2026-05-29

Patch release: fixes local GPU/CUDA translation silently falling back to CPU because the bundled `node-llama-cpp` CUDA backend shipped without its CUDA runtime DLLs.

### Fixed

- **CUDA local translation** — `scripts/postinstall.js` installs the cross-platform `node-llama-cpp` binaries with `--ignore-scripts`, so `@node-llama-cpp/win-x64-cuda-ext` never downloaded its CUDA runtime DLLs (`cudart64_12` / `cublas64_12` / `cublasLt64_12`). The packaged `ggml-cuda.dll` could not resolve its imports at runtime and CUDA acceleration silently fell back to Vulkan/CPU, even when the user selected GPU (CUDA). A new electron-builder `afterPack` hook (`scripts/afterPack.js`) copies the CUDA 12 runtime DLLs already bundled with whisper-cpp next to `ggml-cuda.dll` in the packaged app so the CUDA backend can initialize. Windows-only, idempotent, never fails the build.

## [2.1.0] — 2026-05-28

Minor release: upgrades the local translation engine to **Tencent Hy-MT2** (Apache-2.0) and tidies the repository layout.

### Added

- **Hy-MT2 local translation engine** — replaces HY-MT1.5. Default **1.8B (Q4_K_M, ~1.13 GB)**; the high-quality tier is upgraded to **7B (Q6_K, ~6.16 GB)**. Same `hunyuan-dense` GGUF architecture (drop-in via `node-llama-cpp`), now **Apache-2.0** licensed with **33+ supported languages**.
- **Automatic cleanup of legacy HY-MT1.5 model files** — orphaned `HY-MT1.5-*.gguf` downloads are removed once on first model listing/translation.

### Changed

- Prompt aligned to Hy-MT2's official default template; `LANG_NAMES` expanded from 24 to 38; app-side `maxTokens` raised 256 → 1024 for long subtitle lines.
- UI strings rebranded HY-MT → Hy-MT2 across all 5 locales (`i18n.js` regenerated).

### Internal

- Repository layout tidied: localized READMEs, `TRANSLATION.md`, and `CHANGELOG.md` moved into `docs/`; app icons moved into `build/`; the generated `log-preview.png` is no longer tracked; local-only tooling (`.playwright-cli/`, `release-kit/`) is now ignored. Root tracked files reduced 27 → 18.

## [2.0.2] — 2026-05-27

Patch release: better local (HY-MT) translation quality and broader Linux compatibility. Thanks to community contributor [@matbgn](https://github.com/matbgn).

### Fixed

- **Local translation (HY-MT) hallucinations & runaway generation** — chat history is now reset before every segment so context no longer accumulates across an SRT file, and `chatWrapper: 'auto'` lets Hunyuan-MT select the correct chat template. Adopts Tencent's recommended sampling (`temperature 0.7`, `topK 20`, `topP 0.6`, `repeatPenalty 1.05`) and adds `maxTokens: 256` as an app-side safety cap (not a Tencent recommendation) to curb runaway output.

### Improvements

- **Linux build fallback** — when no prebuilt whisper.cpp binary is available, the installer attempts a CUDA build and only retries a CPU-only build when a CUDA build was actually attempted (e.g. unsupported GPU architectures such as RTX 5090 with nvcc 12.0).
- **Cross-platform Electron launcher (`scripts/start.js`)** — `npm start` now runs a Node launcher that unsets a leaked `ELECTRON_RUN_AS_NODE` so the app always starts in GUI mode. On Linux, when `chrome-sandbox` lacks the setuid bit it injects `--no-sandbox` to prevent SIGILL crashes and prints a `console.warn` noting the sandbox is reduced. Extra CLI args are forwarded to Electron.

### Internal

- **Translations are now Generated UI translations** — UI strings were split into per-language `locales/*.json` (interpolation/plural helpers kept in `locales/i18n.functions.js`). The bundled `locales/i18n.js` is now generated via `npm run i18n:build` and verified in CI with `npm run i18n:check`; no runtime/behaviour change (the generated object is equivalent to the previous hand-written one).

## [2.0.1] — 2026-05-25

### Fixed

- **Premature "Complete!" title during translation** — the progress title flipped to "Complete!" while the job was still translating. The final batch reported `progress: 100` on the `translating` stage, pushing the overall bar to 100% before subtitle assembly and file writing finished. Translation-stage progress is now capped at 99%; 100% is only reached on the genuine `completed` stage. Most visible in high-quality (context-aware) mode, where post-translation processing takes longer.
- **Stale "Translating…" text at 100%** — on the completed stage the progress text now reads "Translation completed!" instead of leaving the stale "Translating…" label next to a 100% bar.

## [2.0.0] — 2026-05-21

Major release: context-aware translation, local HY-MT translation engine, durable file-based history, safer downloads, polished UI, and a cleaner contributor-friendly codebase.

### Added

- **Local HY-MT translation engine** — fully offline translation via `node-llama-cpp` (HY-MT 1.5 1.8B Q4, ~1.13 GB; HY-MT 7B optional). GPU/CPU selectable.
- **Job history (up to 200 entries)** — stored in `%APPDATA%\whispersubtranslate\history.json` (file-based, portable across builds/origins). Each row has **Open** (play result file) and **Folder** (reveal in Explorer) actions.
- **History toggle** — Settings → History to switch logging on/off. Turning it off only stops _new_ entries; existing data is preserved.
- **Forensic-safe Clear All** — overwrites the history file with zeros, deletes it, and pads out any legacy `localStorage` residue to encourage compaction. (SSD wear-leveling means software cannot guarantee 100% unrecoverability — use full-disk encryption for hard guarantees.)
- **Cancel button while downloading a model** — both Whisper GGML and local HY-MT.
- **Safe download interruption** — closing the window mid-download aborts the transfer; `before-quit` cancels active downloads.
- **`.partial` rename pattern for Whisper GGML** — downloads go to `ggml-*.bin.partial` and are renamed to `ggml-*.bin` only on success. Half-downloaded files are never mistaken for installed models on next launch.
- **Persian (fa) translation target language**.
- **Unified error log** — `%APPDATA%\whispersubtranslate\logs\errors.log` with rotation (2 MB / 1000 lines).
- 5-locale README updates (en/ko/ja/zh/pl) covering data storage, history, and download safety.

### Changed

- **Default window size raised to 1280×900** (min 1000×760). The drop zone is roomier and the file-select button sits naturally above the format chips.
- **History is now file-based, not localStorage.** Legacy `wst_history_v1` / `wst_history` keys are auto-migrated on first run.
- Settings & API keys remain in `%APPDATA%\whispersubtranslate\translation-config-encrypted.json` (never touched by history operations).
- Models page: the active downloading card shows a disabled "Downloading…" button paired with a ghost **Cancel** button; duplicate clicks are blocked.

### Fixed

- History entries surviving across exe relocations / new builds (file:// origin churn no longer wipes them).
- SRT-only translation runs now record the translated output path in history.
- Stop button enlarged; progress no longer stalls at the end of long jobs.
- Duplicate log lines and Gemini engine label corrected.

### Removed

- GitHub Pages site (`docs/`) and the `pages.yml` workflow. The marketing/blog pages were superseded by the in-app docs and the README. Disable Pages in repo Settings → Pages after this release.
- `CONTRIBUTING.md` standalone file — its content is now folded into the README.

### Notes

- App name and `userData` folder name are unchanged (`whispersubtranslate`) so existing settings carry over.
- Tested on Windows 10/11 x64. Linux/macOS source builds remain supported per the README.
