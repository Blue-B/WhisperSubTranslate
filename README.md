# Cueaxis

> Cueaxis was called **WhisperSubTranslate** until 2.6.0. Your settings, models and history carry over: on first start the data folder moves from `%APPDATA%\WhisperSubTranslate` to `%APPDATA%\Cueaxis` by itself.

English | [한국어](./docs/README.ko.md) | [日本語](./docs/README.ja.md) | [中文](./docs/README.zh.md) | [Polski](./docs/README.pl.md)

Turn video or audio into multilingual subtitles, locally. Generate an SRT with whisper.cpp, then translate it offline with Hy-MT3 or with an online engine.

> This app creates new subtitles from your video's audio (speech to text). It does not extract embedded subtitle tracks or read on-screen text (no OCR).

## Preview

[![30-second real app demo](assets/demo/demo-30s.webp)](assets/demo/demo-30s.mp4)

<details>
<summary>Static app screenshot</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero/hero-dark.png">
  <img src="assets/hero/hero.png" alt="Cueaxis main UI">
</picture>

</details>

## Features

- Local speech recognition for video and audio; no account or media upload.
- Offline Hy-MT3 translation after model download, or online engines with your own keys where required.
- Missed-speech recovery on Windows, including quiet speech and speech over music.
- Natural cue splitting; Korean, Japanese and Chinese cues omit the final period (ellipses, `?` and `!` stay).
- Automatic model downloads, queue, live progress and local job history.
- Sync repair models for timing drift; automatic updates and optional anonymous usage statistics.

## Getting started

### Users

**[Download the latest Windows x64 ZIP · about 0.26 GB](https://github.com/Blue-B/Cueaxis/releases/latest)**

On the release page, choose `Cueaxis-v<version>-win-x64.zip` under Assets, not GitHub's “Source code” archives. No Python or separate CUDA Toolkit installation is needed for this Windows package. On a PC with an NVIDIA graphics card the app downloads the NVIDIA GPU acceleration pack (about 0.97 GB) once in the background on its first start, checks every file, and keeps it in the user data folder, so app updates do not download it again. Until it is installed, and without an NVIDIA card, transcription and local translation use Vulkan or the CPU. Linux users should follow the source setup below.

1. Extract the **entire ZIP into a new folder**, then run `Cueaxis.exe` inside it. Do not run the EXE from inside the ZIP or move it away from its bundled files.
2. On first start, a short setup asks for the app language, checks this PC and picks a speech model and an offline translation model that fit it (with a graphics card, usually `large-v3-turbo` and Hy-MT3 1.8B Q4). Select a row to pick another model (`tiny`/`base` download less, with lower accuracy) or choose an online translator instead. Keep the internet connected until the downloads finish. Models download once; this is separate from transcription time. A model you skip downloads when a job first needs it.
3. For a first check, add a short video (about 10–30 seconds) with clear speech: drop it on the window or use **Choose files**. Under **Spoken language**, pick the language heard in the video or leave **Detect automatically**; under **Translate into**, pick the subtitle languages. The **Engine** rows show the speech model, the translation and the device (Auto by default); click one to change it in Settings. For the original subtitles only, set **Settings → Translation → Translation** to **No translation**.
4. Click **Create subtitles**. The subtitle lines appear on screen while the job runs.
5. When the job completes, the **Output** card lists the `.srt` files and **Show in folder** opens their folder. By default they are saved beside the source video; existing files are saved under a new name. Check a few lines and their timing in your video player. After the required models are downloaded, local extraction and local translation work offline without an API key. You can also add an existing SRT to translate it.

#### Output names

Without translation: `video.srt`. With translation: the first target gets `video.srt`, the transcript gets `video.<source-lang>.srt`, and other targets get `video.<lang>.srt`. If the source language is unknown or also selected as a target, the transcript keeps `video.srt` and all translations use language suffixes. Translating an existing SRT creates `name.<lang>.srt` without replacing the input. Existing outputs get a new name unless overwrite is enabled. Audio inputs follow the same rules.

#### Download size and disk space

Approximate decimal download sizes from the pinned model manifests. The ZIP sizes below are measured on the 2.6.0 build. Models download separately; allow extra disk space for the unpacked app and temporary files.

| Download                   |             Size |
| -------------------------- | ---------------: |
| Windows x64 ZIP (2.6.0)    |          0.26 GB |
| NVIDIA GPU pack (once)     |          0.97 GB |
| `large-v3-turbo` (default) |          1.62 GB |
| `tiny` / `base`            | 77.7 MB / 148 MB |
| Hy-MT3 1.8B Q4 (default)   |          1.35 GB |
| Hy-MT3 1.8B Q8             |          1.91 GB |
| Hy-MT3 7B Q4               |          4.62 GB |
| Hy-MT3 7B Q6               |          6.16 GB |
| Hy-MT3 7B Q8               |          8.73 GB |
| Hy-MT3 30B-A3B IQ2         |         13.08 GB |
| Hy-MT3 30B-A3B Q4          |         19.50 GB |
| Hy-MT3 30B-A3B Q8          |         32.79 GB |

Sync downloads are listed under [Speech recognition models](#speech-recognition-models). Models use the user data folder; see [Portable data layout](#portable-data-layout).

### Developers

```bash
npm ci
npm start
```

- Node.js >= 22.12.0 (see `engines` in `package.json`); use the committed lockfile
- Dependency installation also provisions whisper.cpp (CUDA and Vulkan builds on Windows); allow several GB of disk space
- FFmpeg is included via npm; the selected GGML model downloads on first use

Application code is organized under `src/main/` (Electron main process and services), `src/preload/` (renderer bridge), `src/renderer/` (UI), and `src/shared/` (shared IPC channels).

### Linux

```bash
sudo apt install cmake build-essential git ffmpeg   # Ubuntu/Debian
npm ci   # whisper.cpp is built from source
npm start
```

For CUDA acceleration, install the NVIDIA CUDA Toolkit before `npm ci`. Manual whisper.cpp build steps are in [CONTRIBUTING.md](CONTRIBUTING.md).

- **Linux keyring**: API keys are stored via Electron safeStorage (libsecret). Without a keyring daemon (headless SSH session, minimal desktop/WM), saving falls back to legacy AES with a hardcoded key: the app logs an explicit security warning and marks the save as `insecure`. That storage is **not secure** - install `gnome-keyring` (or run in a desktop session with a keyring) to enable secure storage.

### Build (Windows)

```bash
npm run build-win -- --publish never   # artifacts are emitted to dist2/
```

Build on Windows for normal Windows dependency installation. When cross-building from Linux, npm may omit Windows-only optional packages. The build workspace must include the lockfile-pinned `@node-llama-cpp/win-x64`, `win-x64-cuda`, `win-x64-cuda-ext`, and `win-x64-vulkan` packages, including their JS/JSON metadata and native binaries. A successful build alone does not verify that local translation can load its backend on Windows.

## Translation engines

Download a Tencent Hy-MT3 model once to translate subtitles offline, or use free/paid online engines (API keys required where applicable).

Notes list recommended VRAM / RAM. Download size is not runtime memory use.

| Engine                             | Offline | API key | Cost            | Notes                                                                                        |
| ---------------------------------- | :-----: | :-----: | --------------- | -------------------------------------------------------------------------------------------- |
| Hy-MT3 1.8B Q4 (local, default)    |   Yes   |   No    | Free            | ~1.35GB, VRAM 2GB / RAM 4GB, on-device                                                       |
| Hy-MT3 1.8B Q8 (local)             |   Yes   |   No    | Free            | ~1.91GB, VRAM 4GB / RAM 4GB, higher precision                                                |
| Hy-MT3 7B Q4 (local)               |   Yes   |   No    | Free            | ~4.62GB, VRAM 6GB / RAM 8GB, for 6 GB graphics cards                                         |
| Hy-MT3 7B Q6 (local)               |   Yes   |   No    | Free            | ~6.16GB, VRAM 8GB / RAM 12GB, for 8 GB+ graphics cards                                       |
| Hy-MT3 7B Q8 (local)               |   Yes   |   No    | Free            | ~8.73GB, VRAM 12GB / RAM 16GB, for 12 GB+ graphics cards                                     |
| Hy-MT3 30B-A3B IQ2 (local)         |   Yes   |   No    | Free            | ~13.1GB, VRAM 16GB / RAM 16GB, largest model                                                 |
| Hy-MT3 30B-A3B Q4 (local)          |   Yes   |   No    | Free            | ~19.5GB, VRAM 24GB / RAM 32GB (Mac: 32GB memory)                                             |
| Hy-MT3 30B-A3B Q8 (local)          |   Yes   |   No    | Free            | ~32.8GB, VRAM 36GB / RAM 48GB, practically the original quality                              |
| MyMemory                           |   No    |   No    | Free            | Daily limits apply                                                                           |
| DeepL                              |   No    |   Yes   | Varies by plan  | Check your account's current API limits                                                      |
| OpenAI (configurable model)        |   No    |   Yes   | Paid            | Select or enter a model in Settings                                                          |
| Gemini (configurable model)        |   No    |   Yes   | Varies by model | Account limits apply ([get key](https://aistudio.google.com/app/apikey))                     |
| Claude (configurable model)        |   No    |   Yes   | Paid            | Select or enter a model in Settings ([get key](https://console.anthropic.com/settings/keys)) |
| Custom OpenAI-compatible providers |   No    |   Yes   | Varies          | Bring your own endpoint (OpenRouter, Ollama, vLLM, …)                                        |

Local Hy-MT translation needs no API key or network connection after the model download, and has no per-use cost. Subtitle text stays on your machine when using this engine.

Before a local model downloads, the app compares its recommended VRAM and RAM with this PC (on NVIDIA cards the graphics memory nvidia-smi reports, otherwise what node-llama-cpp reports for Vulkan or Metal, and the PC's RAM) and warns if the model is likely to run much slower or not load. You can still continue. Hy-MT downloads use pinned model revisions and are checked against exact file sizes and SHA-256 digests before installation. Existing models are also hash-checked before loading, with successful checks cached for unchanged files during the app session. A download that fails the check never replaces an installed model; an installed model that fails the check before loading is removed and downloaded again on next use.

Local translation selects CUDA, Vulkan, Metal or CPU according to availability, separately from speech recognition. Other GPU workloads can slow it down. A timed-out, partly offloaded model can fall back to CPU until restart.

**One at a time** is the default and can still use the GPU. **Automatic** is an opt-in experimental mode that adjusts parallel translation when the model is fully loaded on CUDA and memory permits. It can be slower, especially on short jobs. If problems occur, select One at a time. Recoverable parallel setup or memory failures announce a one-at-a-time retry on the same GPU and record the original cause in `errors.log`; this is separate from device-auto CPU fallback and does not guarantee success.

### Translation quality (offline engine)

The local engine is Tencent's Hy-MT3 (1.8B default; 7B and 30B-A3B optional). Tencent's [Hy-MT3 report](https://arxiv.org/abs/2611.27673) gives its results on standard machine translation benchmarks; those measure the model itself, not WhisperSubTranslate.

![Tencent Hy-MT3 official benchmark figures](assets/hy-mt3-benchmark.png)

Source: [Tencent’s official Hy-MT3 report, Tables 2 and 3](https://arxiv.org/html/2611.27673v2#S3.T2); underlying model scores, not an app re-benchmark.

MyMemory has daily limits; for longer jobs, consider another engine.

## Speech recognition models

Models download on demand into `models/speech/`. NVIDIA GPUs use CUDA, other Vulkan-capable GPUs (AMD, Intel) use Vulkan, and CPU is the fallback. Pick a size that fits your GPU.

| Model                    | Size    | VRAM   | Speed   | Notes                                        |
| ------------------------ | ------- | ------ | ------- | -------------------------------------------- |
| tiny                     | 77.7 MB | ~1GB   | Fastest | Basic                                        |
| base                     | 148 MB  | ~1GB   | Fast    | Good                                         |
| small                    | 488 MB  | ~1GB   | Medium  | Better                                       |
| medium                   | 1.53 GB | ~2GB   | Medium  | Great                                        |
| large-v3                 | 3.10 GB | ~4GB   | Slow    | Slower than large-v3-turbo but more accurate |
| large-v3-turbo (default) | ~1.62GB | ~2GB   | Fast    | Best all-round                               |
| large-v2 Sync            | 4.51 GB | ~4.5GB | Slow    | Separate engine; fixes subtitle sync         |
| large-v2 Sync Lite       | shared  | ~3GB   | Slow    | Same file as Sync, int8, lower VRAM          |

Sync and Sync Lite share one model download and use a separate Faster-Whisper engine: about 1.42 GB for the engine archive plus 3.09 GB for the model (about 4.51 GB total). Use these models when normal recognition drifts out of sync.

The Sync engine does not yet support RTX 50 series GPUs: Sync models run on CPU on these cards. Use `large-v3-turbo` for GPU recognition.

Sizes and memory requirements are approximate. Actual RAM/VRAM use depends on the backend, model and settings; download size is not runtime memory usage.

## Language support

- UI: Korean, English, Japanese, Chinese, Polish
- 15 target languages for translation: ko, en, ja, zh, es, fr, de, it, pt, ru, hu, ar, pl, tr, fa
- Audio recognition: 100+ languages via whisper.cpp

## Data storage

Settings, model files, logs and history are stored locally. Online translation sends subtitle text to the selected service; local Hy-MT translation does not.

**Updates and anonymous usage statistics (2.6.0).** The app checks for updates at startup. With **Send anonymous usage statistics** enabled (default), the first successful update check each UTC day sends exactly these fields to the project update server: app version, UI language, a random install ID, the graphics card class (`nvidia`, `amd`, `intel` or `none`) and, for NVIDIA, its graphics memory rounded down to a size step (such as 6 or 8 GB), the speech model ID in use, the translation method (`local`, `deepl`, `openai`, `gemini`, `claude`, `custom`, `mymemory` or `none`) and the local translation model ID, the number of jobs that succeeded since the last ping, and the number of failures per short error code. Later checks that day, or checks when the server is unavailable, use GitHub directly without an ID. No file names, paths, subtitles, API keys, cloud model names or prompts are sent. Turn it off in **Settings → Updates & privacy** to check GitHub directly without an ID. **Automatically download updates** (default on for Windows portable builds) downloads updates while idle, verifies SHA-256 and replaces the app folder on restart, leaving user data intact. Older 2.5.2 builds must be updated manually.

**Error reports (2.6.0).** After a failed job you can press **Report a problem**. The app shows the exact text first: app version, OS, CPU, GPU/VRAM and RAM, the engine, model and device, the error code and reason, and the last 200 log lines with file names, folder paths and subtitle text replaced by `<file>`, `<path>` and `<text>`. Nothing is sent unless you press **Send to the developer** (one report at a time, at most 10 per day); you can also copy the text or open a prefilled GitHub issue. Each report is sent with the random install ID, the same ID as the daily usage check, so a report can be matched to that install's usage rows. The server keeps a report for 30 days; for rate limiting it keeps only a salted hash of the network address (never the address itself), for two days. Settings > About > Copy diagnostics uses the same redaction.

| Data                | Location                                                                                                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings & API keys | `%APPDATA%\Cueaxis\translation-config-safe.json`                                                                                                                                                      |
| Job history         | `%APPDATA%\Cueaxis\history.json` (up to 200 entries)                                                                                                                                                  |
| Error logs          | `%APPDATA%\Cueaxis\logs\errors.log`                                                                                                                                                                   |
| Models              | `%APPDATA%\Cueaxis\models\speech` (user data folder; non-ASCII Windows accounts use the folder's 8.3 short path, or a per-user `C:\Users\Public\Cueaxis-<SID>\models\speech` limited to that account) |

Local translation models are stored in `%APPDATA%\Cueaxis\models\translation`. The paths above are Windows defaults; portable mode redirects the user data folder.

In Settings, **Copy diagnostics** omits API keys, paths and subtitle text. **Show error log in folder** reveals the actual log location, including portable mode. If no error log exists, it opens the folder without creating an empty log. Review raw logs for private paths or content before sharing them.

API keys use OS-level safe storage where available (see the Linux keyring warning above), and the config must never be committed or bundled. Job history is optional (toggle in Settings) and capped at 200 entries.

### Portable data layout

By default models, caches, and settings live under `%APPDATA%` (system SSD). To keep everything on a USB stick / external drive, create a `portable-data/` folder next to the executable (or set the `WHISPER_PORTABLE_DATA` environment variable to a folder path) — the app then redirects its `userData` there.

### Uninstall and cleanup

Cueaxis has no installer: to remove the app, delete the folder you unzipped. Models, settings, history and logs are not in that folder; they are in the app data folder, `%APPDATA%\Cueaxis` by default, or the `portable-data` folder next to `Cueaxis.exe` when that folder exists. **Settings → About → App data location** shows the real path, how much space it uses and an **Open folder** button. Deleting the app folder leaves the models there; to remove everything, delete the app data folder too. On a Windows account with non-ASCII letters in its name, the speech models can be in a separate folder (see the table above); the same row names it.

## Contributing

Read the [contributor terms](CONTRIBUTING.md#contributor-terms) before submitting a contribution.

Pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for branch
naming, commit style, the manual test checklist, and the manual whisper.cpp
build. To add a UI language or translation target, see the
[Translation Guide](docs/TRANSLATION.md).

The UI translations in [`locales/*.json`](locales/) are maintained by the
project maintainer.

## Contributors

Thanks to everyone who helps make Cueaxis better.

<a href="https://github.com/Blue-B"><img src="https://github.com/Blue-B.png?size=80" width="80" alt="Blue-B" title="Blue-B" /></a>
<a href="https://github.com/matbgn"><img src="https://github.com/matbgn.png?size=80" width="80" alt="matbgn" title="matbgn" /></a>
<a href="https://github.com/AtillaTahak" title="AtillaTahak"><img src="https://github.com/AtillaTahak.png?size=80" width="80" alt="AtillaTahak" /></a>

## Support

If this project saves you time, supporting it directly helps with bug fixes, model reliability, and new translation options.

[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-GitHub-EA4AAA?style=for-the-badge&logo=github-sponsors&logoColor=white)](https://github.com/sponsors/Blue-B) [![Buy Me A Coffee](https://img.shields.io/badge/Buy_Me_A_Coffee-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000)](https://buymeacoffee.com/beckycode7h) [![PayPal](https://img.shields.io/badge/Donate-PayPal-00457C?style=for-the-badge&logo=paypal&logoColor=white)](https://www.paypal.com/ncp/payment/ZEWFKDX595ESJ)

## Acknowledgments

- whisper.cpp by Georgi Gerganov: [ggml-org/whisper.cpp](https://github.com/ggml-org/whisper.cpp)
- Hy-MT3 by Tencent: [Tencent-Hunyuan/Hy-MT3](https://github.com/Tencent-Hunyuan/Hy-MT3); Hy-MT3 7B Q4/Q6 quantisation by [Xylolabs](https://huggingface.co/Xylolabs/Hy-MT3-7B-GGUF)
- FFmpeg: [ffmpeg.org](https://ffmpeg.org/)
- Faster-Whisper-XXL: [Purfview/whisper-standalone-win](https://github.com/Purfview/whisper-standalone-win)
- Silero VAD, `deepl-node`, `node-llama-cpp`, `axios`, and other npm dependencies

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the full list of bundled/downloaded components and their licenses.

## License

Copyright (C) 2024-2026 Blue-B. Licensed under the GNU General Public License v3.0 or later ([LICENSE](LICENSE)). External APIs and services (DeepL, OpenAI, Gemini, etc.) require compliance with their own terms.
