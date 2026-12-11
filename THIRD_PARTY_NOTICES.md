# Third-Party Notices

Cueaxis (formerly WhisperSubTranslate), Copyright (C) 2024-2026 Blue-B, is licensed under the
GNU General Public License v3.0 or later (see LICENSE), but it bundles, downloads, or links to
several third-party components with their own licenses. This document lists
them for attribution. Each component remains the property of its respective
copyright holder; their licenses apply to their own code and models, not to
Cueaxis itself.

## Bundled / downloaded at install time

| Component                                                     | Version / artifact                                                                                                                                                                                                                                         | License                                                                                                           | Source                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| whisper.cpp                                                   | downloaded CLI + runtime DLLs (`whisper-cli.exe`, `whisper-vad-speech-segments.exe`, `whisper.dll`, `ggml*.dll`, CUDA build ~700MB)                                                                                                                        | MIT                                                                                                               | [ggml-org/whisper.cpp](https://github.com/ggml-org/whisper.cpp)                                                                                                                                                                                                                                                                                                       |
| Silero VAD models                                             | `ggml-silero-v5.1.2.bin`, `ggml-silero-v6.2.0.bin` (~0.9MB each)                                                                                                                                                                                           | MIT (model weights)                                                                                               | [ggml-org/whisper-vad](https://huggingface.co/ggml-org/whisper-vad)                                                                                                                                                                                                                                                                                                   |
| Faster-Whisper-XXL (Sync engine)                              | `faster-whisper-xxl.exe` archive (~1.4GB, cuBLAS/cuDNN bundled)                                                                                                                                                                                            | MIT (engine license.txt); Reverb diarization models carry a non-commercial limitation and are not used by the app | [Purfview/whisper-standalone-win](https://github.com/Purfview/whisper-standalone-win)                                                                                                                                                                                                                                                                                 |
| Whisper GGML models                                           | `ggml-*.bin` (tiny…large-v3, downloaded on demand into `_models/`)                                                                                                                                                                                         | MIT                                                                                                               | [ggml-org/whisper.cpp](https://github.com/ggml-org/whisper.cpp)                                                                                                                                                                                                                                                                                                       |
| CrispASR (Cohere Transcribe engine, Windows x64)              | `crispasr-windows-x86_64-vulkan.zip` v0.8.57 (downloaded on demand, ~38MB)                                                                                                                                                                                 | MIT                                                                                                               | [CrispStrobe/CrispASR](https://github.com/CrispStrobe/CrispASR)                                                                                                                                                                                                                                                                                                       |
| Cohere Transcribe 2 model                                     | `cohere-transcribe-2-q5_k.gguf` (GGUF conversion by cstr, ~1.5GB, downloaded on demand)                                                                                                                                                                    | Apache-2.0 (Cohere Labs)                                                                                          | [CohereLabs/cohere-transcribe-2.0](https://huggingface.co/CohereLabs/cohere-transcribe-2.0), [cstr/cohere-transcribe-2.0-GGUF](https://huggingface.co/cstr/cohere-transcribe-2.0-GGUF)                                                                                                                                                                                |
| Cohere Transcribe 2 Nano model                                | `cohere-transcribe-2-nano-q5_k.gguf` (GGUF conversion by cstr, ~0.34GB, downloaded on demand)                                                                                                                                                              | Apache-2.0 (Cohere Labs)                                                                                          | [CohereLabs/cohere-transcribe-2.0-nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano), [cstr/cohere-transcribe-2.0-nano-GGUF](https://huggingface.co/cstr/cohere-transcribe-2.0-nano-GGUF)                                                                                                                                                            |
| Hy-MT3 models                                                 | `Hy-MT3-1.8B-Q4_K_M.gguf` / `Hy-MT3-1.8B-Q8_0.gguf` / `Hy-MT3-7B-Q8_0.gguf` / `Hy-MT3-30B-A3B-IQ2.gguf` / `Hy-MT3-30B-A3B-Q4_K_M.gguf` (Tencent); `Hy-MT3-7B-Q4_K_M.gguf` / `Hy-MT3-7B-Q6_K.gguf` (imatrix quantisations of Tencent Hy-MT3-7B by Xylolabs) | Apache-2.0                                                                                                        | [tencent/Hy-MT3-1.8B-GGUF](https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF), [tencent/Hy-MT3-7B-GGUF](https://huggingface.co/tencent/Hy-MT3-7B-GGUF), [tencent/Hy-MT3-30B-A3B-GGUF](https://huggingface.co/tencent/Hy-MT3-30B-A3B-GGUF), [Xylolabs/Hy-MT3-7B-GGUF](https://huggingface.co/Xylolabs/Hy-MT3-7B-GGUF), [repo](https://github.com/Tencent-Hunyuan/Hy-MT3) |
| sherpa-onnx (speaker change marks, experimental, Windows x64) | `sherpa-onnx-offline-speaker-diarization.exe` v2.0.1, extracted from the official `sherpa-onnx-v2.0.1-win-x64-static-MT-Release-no-tts.tar.bz2` (downloaded on demand, ~241MB archive)                                                                     | Apache-2.0; statically links ONNX Runtime (MIT)                                                                   | [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)                                                                                                                                                                                                                                                                                                           |
| pyannote segmentation-3.0 (ONNX export)                       | `model.onnx` from `sherpa-onnx-pyannote-segmentation-3-0.tar.bz2` (downloaded on demand)                                                                                                                                                                   | MIT                                                                                                               | [pyannote/segmentation-3.0](https://huggingface.co/pyannote/segmentation-3.0), [k2-fsa export](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-segmentation-models)                                                                                                                                                                                        |
| 3D-Speaker CAM++ speaker embedding                            | `3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx` (downloaded on demand)                                                                                                                                                                       | Apache-2.0                                                                                                        | [modelscope/3D-Speaker](https://github.com/modelscope/3D-Speaker), [k2-fsa export](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models)                                                                                                                                                                                                     |

## Fonts and icons (bundled into the app, `src/renderer/`)

| Component                            | Version / artifact                                                                                                    | License                                      | Source                                                                    |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------- |
| Figtree (Latin UI font)              | `fonts/Figtree-latin.woff2`, `fonts/Figtree-latin-ext.woff2` (variable 300-900, Google Fonts subsets)                 | OFL-1.1                                      | [erikdkennedy/figtree](https://github.com/erikdkennedy/figtree)           |
| Red Hat Mono (timecodes, sizes)      | `fonts/RedHatMono-latin.woff2`, `fonts/RedHatMono-latin-ext.woff2` (variable 300-700, Google Fonts subsets)           | OFL-1.1                                      | [RedHatOfficial/RedHatFont](https://github.com/RedHatOfficial/RedHatFont) |
| Pretendard Variable (Korean UI font) | `fonts/PretendardVariable-Hangul.woff2` v1.3.9, subset to Hangul syllables, compatibility jamo and common punctuation | SIL OFL 1.1 (`fonts/LICENSE-Pretendard.txt`) | [orioncactus/pretendard](https://github.com/orioncactus/pretendard)       |
| Lucide (line icons)                  | selected icons inlined as an SVG sprite in `index.html`                                                               | ISC                                          | [lucide-icons/lucide](https://github.com/lucide-icons/lucide)             |

Japanese and Chinese text uses the system fonts (Yu Gothic UI, Microsoft YaHei UI).

## npm dependencies (bundled into the app)

| Package        | Version | License                                                  |
| -------------- | ------- | -------------------------------------------------------- |
| 7zip-bin       | 5.2.0   | MIT                                                      |
| axios          | 1.21.0  | MIT                                                      |
| deepl-node     | 1.29.0  | MIT                                                      |
| ffmpeg-static  | 5.3.0   | GPL-3.0-or-later (bundles FFmpeg build)                  |
| ffprobe-static | 3.1.0   | MIT                                                      |
| node-llama-cpp | 3.22.3  | MIT (LLM inference backend)                              |
| electron       | 43.8.7  | MIT (runtime; Chromium/Node.js under their own licenses) |

## Notes

- **FFmpeg**: distributed by `ffmpeg-static` under GPL-3.0-or-later. The app
  uses FFmpeg for audio conversion only (no re-broadcasting of FFmpeg
  functionality), invoked as a separate process.
- **Hy-MT3**: Apache-2.0; Tencent's LICENSE.txt adds no restrictions beyond
  it. The 7B Q4 and Q6 files are Xylolabs' GGUF conversion and quantisation of
  Tencent Hy-MT3-7B, under the same licence (its NOTICE names Tencent as the
  source). Tencent's technical report: <https://arxiv.org/abs/2611.27673>.
- **whisper.cpp models**: distributed under the MIT license by the ggml-org
  project; the model files themselves are made available under that license.
- **Faster-Whisper-XXL**: a standalone repackaging of
  [faster-whisper](https://github.com/SYSTRAN/faster-whisper) (MIT) with
  CUDA runtime libraries bundled; see its repository for the exact terms of
  the distributed archive.
- **Speaker change marks (experimental, off by default)**: the files are not
  shipped with the app. When you turn the setting on, the app downloads them
  from the official k2-fsa/sherpa-onnx GitHub releases, checks the pinned size
  and SHA-256, and keeps only the three files it runs. sherpa-onnx and the
  3D-Speaker CAM++ model are licensed under the Apache License 2.0
  (<https://www.apache.org/licenses/LICENSE-2.0>). The exe statically links
  ONNX Runtime, Copyright (c) Microsoft Corporation, MIT License. The
  pyannote segmentation model carries this license:

  ```
  MIT License

  Copyright (c) 2022 CNRS

  Permission is hereby granted, free of charge, to any person obtaining a copy
  of this software and associated documentation files (the "Software"), to deal
  in the Software without restriction, including without limitation the rights
  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all
  copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.
  ```

- External APIs and services used only when you configure your own keys
  (DeepL, OpenAI, Google Gemini, Anthropic Claude, custom OpenAI-compatible
  endpoints, MyMemory) are governed by their own terms of service and are not
  redistributed by this app.
