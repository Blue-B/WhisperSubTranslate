# Demo recording notes

The English README uses `assets/demo/demo-30s.mp4` / `.webp`; the Korean README uses `demo-30s.ko.mp4` / `.webp`. The main UI screenshots are `assets/hero/hero.png` (light theme) and `assets/hero/hero-dark.png` (dark theme, shown by the READMEs when the reader's browser prefers dark).

## Conditions

- Cueaxis 2.6.0 release candidate (December 11, 2026), with tracked files synchronized to the Windows verification copy before capture. No application source changes for recording.
- Real Electron app on Windows with an NVIDIA GPU. Speech recognition: whisper.cpp `large-v3-turbo`; local translation: Hy-MT3 1.8B Q4, English → Korean, one at a time. The screenshots use the same settings and show the empty New subtitles screen; the throwaway profile has the first-run setup and the guided tour marked done, so no sheet or tour offer covers it.
- Input: the short [public whisper.cpp speech sample](https://github.com/ggml-org/whisper.cpp/tree/master/samples), converted to a plain-background video (the full 11-second sample in both recordings). No private media or online translation service.
- Both models were hard-linked read-only from an existing model cache that had been hash-verified against the pinned manifests. The profile records the translation model as verified, as the app does after its own download, so the one-time hash of a model copied in from elsewhere is not part of the recording. Model downloads are not shown. Both recordings start from a fresh app without a warm-up job, so model loading is part of the recorded time. The recorded job runs real extraction and translation, and both output SRT files are checked.
- The owner profile was never launched; its Local Storage LevelDB file sizes and UTC modification times were unchanged before and after capture.
- Both clips show 30 seconds at normal speed, including idle time after completion. No captions, overlays, title cards, result cards or fabricated progress. These demonstrate the workflow, not general speed or translation quality.

## Reproduction

1. Synchronize tracked files to a Windows source checkout with dependencies installed. Use only a public sample in a neutral folder, with a generic file name.
2. Record the owner's Local Storage LevelDB file sizes and UTC modification times without launching that profile. Set `TEMP` / `TMP` to a disposable area. Use `scripts/e2e-user-data.js` to create throwaway profiles and pass each as `WHISPER_PORTABLE_DATA`. Expose the test hooks with `E2E_SMOKE=1`. Do not copy settings or history from the owner's profile.
3. Hash-verify an existing `large-v3-turbo` model against the pinned manifest and hard-link it into temporary data without modifying the source. Use the app's download IPC to install `mt3-1.8b` there. For subsequent profiles, `WST_E2E_MODELS_FROM` may point to that disposable cache on the same drive; the helper hard-links model files only.
4. Before GPU processing, check that `Get-Process DeadByDaylight*,blender,blender-launcher` returns nothing. Acquire the shared GPU lock with an owner marker; release it after both runs.
5. Launch through Playwright's Electron driver with `--force-device-scale-factor=2`. In the throwaway profile, mark the first-run setup and the tour as done (`firstRunDone`, `tourDone`, `tourOffered`), select the light theme and reload. Set the content area to 1280×900 and select English or Korean UI. Select `large-v3-turbo`, English speech, Automatic device, Local (Hy-MT3), 1.8B Q4, Korean target and one-at-a-time translation.
6. Supply only the file-picker response. Use a fresh app without a warm-up job and record a job through the real Choose files and Create subtitles controls. Leave actual transcription, translation, progress and result handling untouched.
7. Capture PNG frames about eight times a second with wall-clock timestamps (back-to-back captures starve the app's progress animation). Encode with FFmpeg using those timestamps, not a fixed duration per captured frame: slow snapshot collection must not speed up the app. Frames are captured at twice the window size (2560×1800); the MP4 is 1920×1350, the animated WebP 1920px wide at 8fps. Capture the light hero before adding the sample, and the dark hero in a separate fresh app with the dark theme and the same settings.
8. Verify completion and the source-language and translated SRT files. Close the app, compare the owner's LevelDB snapshot with the baseline (unchanged), and delete temporary profiles, model downloads, input media and frames. Keep only the published assets and external verification logs.

## 한국어

Windows의 실제 앱(Cueaxis 2.6.0 출시 후보, 2026년 12월 11일)에서 기본 `large-v3-turbo` 음성 모델과 Hy-MT3 1.8B Q4 번역 모델로 영어 → 한국어 작업을 촬영했습니다. 공개 음성 샘플을 단색 배경 영상으로 바꿨으며 개인 영상은 쓰지 않았습니다. 두 영상 모두 약 11초 원본 전체를 썼습니다. 모델은 미리 검증한 사본을 읽기 전용으로 연결했고, 앱이 직접 받은 뒤처럼 번역 모델을 검증된 것으로 기록해 한 번만 하는 해시 검사가 녹화에 들어가지 않게 했습니다. 두 영상 모두 앱을 새로 시작해 준비 작업 없이 촬영했고 모델을 불러오는 시간도 녹화에 포함됩니다. 녹화 중 추출, 번역, 진행률, 결과는 모두 실제 처리입니다. 스크린샷은 첫 실행 설정과 둘러보기를 마친 임시 프로필에서 찍어 가리는 창이 없으며, 밝은 테마(`hero.png`)와 어두운 테마(`hero-dark.png`) 두 장입니다.

영어·한국어 영상은 각각 정상 속도 30초이며 완료 후 대기도 포함합니다. 별도 자막이나 오버레이는 없습니다. 임시 사용자 데이터만 사용했고, 촬영 전후 소유자의 Local Storage 파일 크기와 수정 시각이 그대로임을 확인했습니다. 속도나 품질을 일반화하는 자료는 아닙니다.
