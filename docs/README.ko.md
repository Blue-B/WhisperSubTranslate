# Cueaxis

> Cueaxis는 2.6.0 전까지 **WhisperSubTranslate**라는 이름이었습니다. 설정, 모델, 기록은 그대로 이어집니다. 처음 실행할 때 데이터 폴더가 `%APPDATA%\WhisperSubTranslate`에서 `%APPDATA%\Cueaxis`로 저절로 옮겨집니다.

[English](../README.md) | 한국어 | [日本語](./README.ja.md) | [中文](./README.zh.md) | [Polski](./README.pl.md)

영상이나 오디오를 내 PC에서 다국어 자막으로 만듭니다. whisper.cpp로 SRT를 생성한 뒤 Hy-MT3로 오프라인 번역하거나 온라인 엔진으로 번역합니다.

> 이 앱은 영상의 음성을 받아써서 새 자막을 만듭니다. 영상에 들어 있는 자막 트랙을 추출하거나 화면의 글자를 읽지 않습니다(OCR 아님).

## 미리보기

[![실제 앱 실행 30초 데모](../assets/demo/demo-30s.ko.webp)](../assets/demo/demo-30s.ko.mp4)

<details>
<summary>정적 앱 스크린샷</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/hero/hero-dark.png">
  <img src="../assets/hero/hero.png" alt="Cueaxis 메인 화면">
</picture>

</details>

## 주요 기능

- 영상·오디오 음성을 로컬에서 인식합니다. 계정이나 미디어 업로드가 필요 없습니다.
- 모델 다운로드 후 Hy-MT3로 오프라인 번역하거나, 필요한 경우 본인 키로 온라인 엔진을 씁니다.
- Windows에서 조용한 말이나 음악에 묻힌 말 등 놓친 음성을 복구합니다.
- 자막을 자연스럽게 나누고 한국어·일본어·중국어 자막의 끝 마침표를 없앱니다(말줄임표, `?`, `!` 유지).
- 모델 자동 다운로드, 작업 큐, 실시간 진행률, 로컬 작업 이력.
- 싱크 교정 모델, 자동 업데이트, 선택 가능한 익명 사용 통계.

## 시작하기

### 사용자

**[최신 Windows x64 ZIP 다운로드 · 약 0.26 GB](https://github.com/Blue-B/Cueaxis/releases/latest)**

릴리스 페이지의 Assets에서 GitHub의 “Source code”가 아닌 `Cueaxis-v<버전>-win-x64.zip`을 받으세요. 이 Windows 배포본은 Python이나 CUDA Toolkit을 별도로 설치할 필요가 없습니다. NVIDIA 그래픽카드가 있는 PC에서는 첫 실행 때 NVIDIA GPU 가속 팩(약 0.97GB)을 백그라운드로 한 번 내려받아 모든 파일을 확인하고 사용자 데이터 폴더에 보관하므로, 앱을 업데이트해도 다시 받지 않습니다. 설치가 끝나기 전이나 NVIDIA 카드가 없을 때는 Vulkan 또는 CPU로 실행됩니다. Linux 사용자는 아래 소스 실행 안내를 따라 주세요.

1. **새 폴더에 ZIP 전체를 압축 해제**한 뒤 그 안의 `Cueaxis.exe`를 실행합니다. ZIP 안에서 바로 실행하거나 EXE만 다른 폴더로 옮기지 마세요.
2. 처음 실행하면 짧은 설정 화면이 앱 언어를 묻고 이 PC를 확인한 뒤, 맞는 음성 인식 모델과 오프라인 번역 모델을 골라 줍니다(그래픽카드가 있으면 보통 `large-v3-turbo`와 Hy-MT3 1.8B Q4). 줄을 눌러 다른 모델을 고르거나(`tiny`/`base`는 다운로드가 작지만 정확도가 낮음) 온라인 번역기를 선택할 수도 있습니다. 다운로드가 끝날 때까지 인터넷 연결을 유지하세요. 모델은 처음 한 번만 받으며, 다운로드 시간과 실제 자막 추출 시간은 별개입니다. 건너뛴 모델은 작업에 처음 필요할 때 받습니다.
3. 처음에는 말소리가 또렷한 짧은 영상(약 10~30초)을 창에 끌어다 놓거나 **파일 고르기**로 추가합니다. **영상 속 언어**에서 영상에서 말하는 언어를 고르거나 **자동으로 알아내기**로 두고, **번역할 언어**에서 자막 언어를 고르세요. **엔진**에는 음성 인식 모델, 번역, 장치(기본 자동)가 표시되며, 누르면 설정에서 바꿀 수 있습니다. 원문 자막만 만들려면 **설정 → 번역 → 번역 설정**을 **번역 안함**으로 바꾸세요.
4. **자막 만들기**를 누릅니다. 작업하는 동안 자막 줄이 화면에 나타납니다.
5. 완료되면 **결과 파일**에 `.srt` 파일이 표시되고, **폴더에서 보기**로 그 폴더를 엽니다. 기본 저장 위치는 원본 영상 옆이며, 같은 이름의 파일이 있으면 새 이름으로 저장합니다. 동영상 플레이어에서 몇 줄의 내용과 싱크를 확인하세요. 필요한 모델을 받은 뒤에는 API 키 없이 로컬 추출·번역을 오프라인으로 쓸 수 있습니다. 기존 SRT를 추가해 번역할 수도 있습니다.

#### 출력 파일 이름

번역하지 않으면 `video.srt`입니다. 번역하면 첫 대상 언어는 `video.srt`, 원문은 `video.<원본언어>.srt`, 나머지 번역은 `video.<언어>.srt`로 저장합니다. 원본 언어를 모르거나 대상 언어에도 포함되면 원문이 `video.srt`로 남고 모든 번역에 언어 코드가 붙습니다. 기존 SRT 번역은 원본을 바꾸지 않고 `name.<언어>.srt`를 만듭니다. 기존 출력이 있으면 덮어쓰기를 켜지 않은 한 새 이름을 씁니다. 오디오도 같은 규칙입니다.

#### 다운로드 용량과 디스크 공간

고정된 모델 목록 기준 대략적인 다운로드 용량(10진 단위)입니다. ZIP 용량은 2.6.0 빌드 실측값입니다. 모델은 별도로 받으며 압축 해제된 앱과 임시 파일을 위한 여유 공간도 필요합니다.

| 다운로드                   |             용량 |
| -------------------------- | ---------------: |
| Windows x64 ZIP (2.6.0)    |          0.26 GB |
| NVIDIA GPU 가속 팩 (한 번) |          0.97 GB |
| `large-v3-turbo` (기본)    |          1.62 GB |
| `tiny` / `base`            | 77.7 MB / 148 MB |
| Hy-MT3 1.8B Q4 (기본)      |          1.35 GB |
| Hy-MT3 1.8B Q8             |          1.91 GB |
| Hy-MT3 7B Q4               |          4.62 GB |
| Hy-MT3 7B Q6               |          6.16 GB |
| Hy-MT3 7B Q8               |          8.73 GB |
| Hy-MT3 30B-A3B IQ2         |         13.08 GB |
| Hy-MT3 30B-A3B Q4          |         19.50 GB |
| Hy-MT3 30B-A3B Q8          |         32.79 GB |

싱크 다운로드는 [음성 인식 모델](#음성-인식-모델), 모델 저장 위치는 [포터블 데이터 구성](#포터블-데이터-구성)을 보세요.

### 개발자

```bash
npm ci
npm start
```

- Node.js 22.12.0 이상 (`package.json`의 `engines` 참고). 저장소의 잠금 파일을 사용합니다
- 의존성 설치 시 whisper.cpp도 준비합니다 (Windows는 CUDA와 Vulkan 빌드). 디스크 공간을 수 GB 이상 확보하세요
- FFmpeg는 npm으로 포함되며, 선택한 GGML 모델은 처음 쓸 때 받습니다

애플리케이션 코드는 `src/main/`(Electron 메인 프로세스와 서비스), `src/preload/`(렌더러 브리지), `src/renderer/`(UI), `src/shared/`(공용 IPC 채널)로 구성됩니다.

### Linux

```bash
sudo apt install cmake build-essential git ffmpeg   # Ubuntu/Debian
npm ci   # whisper.cpp를 소스에서 빌드
npm start
```

CUDA 가속이 필요하면 `npm ci` 전에 NVIDIA CUDA Toolkit을 설치하세요. whisper.cpp 수동 빌드 방법은 [CONTRIBUTING.md](../CONTRIBUTING.md)에 있습니다.

- **Linux 키링**: API 키는 Electron safeStorage(libsecret)로 저장됩니다. 키링 데몬이 없는 환경(헤드리스 SSH 세션, 최소 데스크톱/WM)에서는 하드코딩된 키를 쓰는 기존 AES 방식으로 폴백되며, 앱은 명시적인 보안 경고를 기록하고 저장을 `insecure`로 표시합니다. 이 저장 방식은 **안전하지 않습니다**. 안전한 저장을 사용하려면 `gnome-keyring`을 설치하거나 키링이 실행되는 데스크톱 세션에서 앱을 실행하세요.

### Windows 빌드

```bash
npm run build-win -- --publish never   # 결과물은 dist2/에 생성됩니다
```

일반적인 Windows 의존성 설치를 위해서는 Windows에서 빌드하세요. Linux에서 교차 빌드하면 npm이 Windows 전용 선택적 패키지를 생략할 수 있습니다. 빌드 작업 공간에는 잠금 파일에 고정된 `@node-llama-cpp/win-x64`, `win-x64-cuda`, `win-x64-cuda-ext`, `win-x64-vulkan` 패키지와 각 패키지의 JS/JSON 메타데이터 및 네이티브 바이너리가 모두 있어야 합니다. 빌드 성공만으로는 로컬 번역 백엔드가 Windows에서 로드된다는 사실을 확인할 수 없습니다.

## 번역 엔진

Tencent Hy-MT3 모델을 한 번 다운로드해 자막을 오프라인으로 번역하거나, 필요한 경우 API 키를 사용해 무료/유료 온라인 엔진을 씁니다.

비고의 VRAM·RAM은 권장값입니다. 다운로드 용량과 실행 중 메모리 사용량은 다릅니다.

| 엔진                        | 오프라인 | API 키 | 비용          | 비고                                                                                       |
| --------------------------- | :------: | :----: | ------------- | ------------------------------------------------------------------------------------------ |
| Hy-MT3 1.8B Q4 (로컬, 기본) |    예    | 불필요 | 무료          | 약 1.35GB, VRAM 2GB / RAM 4GB, 온디바이스                                                  |
| Hy-MT3 1.8B Q8 (로컬)       |    예    | 불필요 | 무료          | 약 1.91GB, VRAM 4GB / RAM 4GB, 고정밀                                                      |
| Hy-MT3 7B Q4 (로컬)         |    예    | 불필요 | 무료          | 약 4.62GB, VRAM 6GB / RAM 8GB, 6 GB 그래픽 카드용                                          |
| Hy-MT3 7B Q6 (로컬)         |    예    | 불필요 | 무료          | 약 6.16GB, VRAM 8GB / RAM 12GB, 8 GB 이상 그래픽 카드용                                    |
| Hy-MT3 7B Q8 (로컬)         |    예    | 불필요 | 무료          | 약 8.73GB, VRAM 12GB / RAM 16GB, 12 GB 이상 그래픽 카드용                                  |
| Hy-MT3 30B-A3B IQ2 (로컬)   |    예    | 불필요 | 무료          | 약 13.1GB, VRAM 16GB / RAM 16GB, 가장 큰 모델                                              |
| Hy-MT3 30B-A3B Q4 (로컬)    |    예    | 불필요 | 무료          | 약 19.5GB, VRAM 24GB / RAM 32GB (Mac: 메모리 32GB)                                         |
| Hy-MT3 30B-A3B Q8 (로컬)    |    예    | 불필요 | 무료          | 약 32.8GB, VRAM 36GB / RAM 48GB, 원본과 거의 같은 품질                                     |
| MyMemory                    |  아니오  | 불필요 | 무료          | 일일 사용 한도 적용                                                                        |
| DeepL                       |  아니오  |  필요  | 요금제별 상이 | 계정의 현재 API 한도 확인                                                                  |
| OpenAI (모델 설정 가능)     |  아니오  |  필요  | 유료          | 설정에서 모델 선택 또는 직접 입력                                                          |
| Gemini (모델 설정 가능)     |  아니오  |  필요  | 모델별 상이   | 계정별 한도 적용 ([키 받기](https://aistudio.google.com/app/apikey))                       |
| Claude (모델 설정 가능)     |  아니오  |  필요  | 유료          | 설정에서 모델 선택 또는 직접 입력 ([키 받기](https://console.anthropic.com/settings/keys)) |
| 커스텀 OpenAI 호환 공급자   |  아니오  |  필요  | 상이          | 자체 엔드포인트 사용 (OpenRouter, Ollama, vLLM 등)                                         |

로컬 Hy-MT 번역은 모델 다운로드 후 API 키나 네트워크 연결이 필요 없고, 사용당 비용도 없습니다. 이 엔진을 사용하면 자막 텍스트가 PC를 벗어나지 않습니다.

로컬 모델을 받기 전에 앱은 모델의 권장 VRAM·RAM을 이 PC와 비교해(NVIDIA 그래픽카드는 nvidia-smi가 알려 주는 그래픽 메모리, 그 밖에는 node-llama-cpp가 Vulkan·Metal에서 읽은 그래픽 메모리, 그리고 PC의 RAM) 훨씬 느리거나 불러오지 못할 것 같으면 경고합니다. 그래도 계속할 수 있습니다. Hy-MT 모델은 고정된 모델 리비전에서 다운로드되며, 설치 전에 정확한 파일 크기와 SHA-256 다이제스트를 확인합니다. 기존 모델도 로드 전에 해시를 확인하고, 앱 세션 중 변경되지 않은 파일은 성공한 검사 결과를 캐시합니다. 검사에 실패한 다운로드는 설치된 모델을 바꾸지 않습니다. 로드 전 검사에 실패한 설치 모델은 지우고, 다음에 쓸 때 다시 받습니다.

로컬 번역은 음성 인식과 별개로 사용 가능한 CUDA·Vulkan·Metal·CPU를 선택합니다. 다른 GPU 작업 때문에 느려질 수 있습니다. 모델이 GPU에 일부만 올라간 상태에서 응답 시간이 초과되면 재시작할 때까지 CPU로 전환할 수 있습니다.

기본값인 **하나씩 번역**도 GPU를 사용할 수 있습니다. **자동 조절**은 직접 켜서 사용하는 실험 기능으로, 모델 전체가 CUDA GPU에 올라가고 메모리가 충분할 때 병렬 처리를 조절합니다. 특히 짧은 작업은 오히려 느려질 수 있습니다. 문제가 있으면 하나씩 번역을 선택하세요. 복구 가능한 병렬 준비 실패나 메모리 부족이 발생하면 같은 GPU에서 하나씩 재시도한다는 안내를 표시하고, 원인은 `errors.log`에 남깁니다. 장치 자동 선택의 CPU 재시도와는 별개이며, 재시도 성공을 보장하지는 않습니다.

### 번역 품질 (오프라인 엔진)

로컬 엔진은 Tencent Hy-MT3입니다(기본 1.8B, 선택 7B·30B-A3B). Tencent의 [Hy-MT3 보고서](https://arxiv.org/abs/2611.27673)에 표준 기계번역 벤치마크 결과가 있으며, 이는 모델 자체의 결과이고 Cueaxis 앱을 측정한 것은 아닙니다.

![Tencent Hy-MT3 공식 벤치마크 결과](../assets/hy-mt3-benchmark.ko.png)

출처: [Tencent 공식 Hy-MT3 보고서 표 2·3](https://arxiv.org/html/2611.27673v2#S3.T2). 모델 자체의 점수이며 앱을 재측정한 결과가 아닙니다.

MyMemory에는 일일 한도가 있습니다. 긴 작업에는 다른 엔진도 고려하세요.

## 음성 인식 모델

모델은 필요할 때 `models/speech/`로 받아집니다. NVIDIA는 CUDA, Vulkan을 지원하는 다른 GPU(AMD, Intel)는 Vulkan, 둘 다 안 되면 CPU로 돌아갑니다. GPU에 맞는 크기를 고르세요.

| 모델                  | 크기      | VRAM     | 속도      | 비고                                  |
| --------------------- | --------- | -------- | --------- | ------------------------------------- |
| tiny                  | 77.7 MB   | 약 1GB   | 가장 빠름 | 기본                                  |
| base                  | 148 MB    | 약 1GB   | 빠름      | 양호                                  |
| small                 | 488 MB    | 약 1GB   | 보통      | 더 좋음                               |
| medium                | 1.53 GB   | 약 2GB   | 보통      | 우수                                  |
| large-v3              | 3.10 GB   | 약 4GB   | 느림      | large-v3-turbo보다 느리지만 더 정확함 |
| large-v3-turbo (기본) | 약 1.62GB | 약 2GB   | 빠름      | 전반적으로 가장 무난                  |
| large-v2 싱크         | 4.51 GB   | 약 4.5GB | 느림      | 별도 엔진, 자막 싱크 교정             |
| large-v2 싱크 라이트  | 공용      | 약 3GB   | 느림      | 싱크와 같은 파일, int8, 저VRAM        |

싱크와 싱크 라이트는 같은 모델 파일과 별도 Faster-Whisper 엔진을 씁니다. 엔진 아카이브 약 1.42 GB + 모델 약 3.09 GB로, 다운로드는 합계 약 4.51 GB입니다. 일반 모델로 싱크가 밀릴 때 쓰세요.

싱크 엔진은 아직 RTX 50 시리즈 GPU를 지원하지 않아 이 카드에서는 CPU로 실행합니다. GPU 음성 인식에는 `large-v3-turbo`를 쓰세요.

크기와 메모리 요구량은 대략적인 값입니다. 실제 RAM과 VRAM 사용량은 백엔드, 모델과 설정에 따라 달라지며, 다운로드 크기와 실행 중 메모리 사용량은 다릅니다.

## 언어 지원

- UI: 한국어, 영어, 일본어, 중국어, 폴란드어
- 번역할 수 있는 언어 15개: ko, en, ja, zh, es, fr, de, it, pt, ru, hu, ar, pl, tr, fa
- 음성 인식: whisper.cpp로 100개 이상 언어

## 데이터 저장

설정, 모델 파일, 로그와 작업 이력은 로컬에 저장합니다. 온라인 번역을 사용하면 자막 텍스트를 선택한 서비스로 보내며, 로컬 Hy-MT 번역은 보내지 않습니다.

**업데이트와 익명 사용 통계(2.6.0).** 시작할 때 새 버전을 확인합니다. **익명 사용 통계 보내기**가 켜져 있으면(기본값) UTC 기준 하루 첫 성공한 확인 때 다음 항목만 프로젝트 업데이트 서버로 보냅니다: 앱 버전, 화면 언어, 무작위 설치 ID, 그래픽카드 종류(`nvidia`, `amd`, `intel`, `none`)와 NVIDIA일 때 단계로 내림한 그래픽 메모리(예: 6GB, 8GB), 쓰는 음성 인식 모델 ID, 번역 방식(`local`, `deepl`, `openai`, `gemini`, `claude`, `custom`, `mymemory`, `none`)과 로컬 번역 모델 ID, 지난번 이후 성공한 작업 수, 짧은 오류 코드별 실패 횟수. 그날 이후 확인이나 서버를 사용할 수 없을 때는 ID 없이 GitHub에서 직접 확인합니다. 파일 이름, 경로, 자막, API 키, 클라우드 모델 이름, 프롬프트는 보내지 않습니다. **설정 → 업데이트와 개인정보**에서 끄면 ID 없이 GitHub에서 직접 확인합니다. **업데이트 자동 내려받기**(Windows 포터블 버전에서 기본 켜짐)는 앱이 쉬는 동안 업데이트를 받고 SHA-256을 확인한 뒤 재시작할 때 앱 폴더를 교체합니다. 사용자 데이터는 그대로 둡니다. 이전 2.5.2 버전은 수동으로 업데이트해야 합니다.

**오류 보고(2.6.0).** 작업이 실패하면 **문제 보고**를 누를 수 있습니다. 앱이 먼저 공유될 내용을 그대로 보여 줍니다: 앱 버전, OS, CPU, GPU/VRAM, RAM, 사용한 엔진·모델·장치, 오류 코드와 이유, 그리고 파일 이름·폴더 경로·자막 글자를 `<file>`, `<path>`, `<text>`로 바꾼 마지막 200줄의 로그. **개발자에게 보내기**를 누르기 전에는 아무것도 전송되지 않으며(한 번에 한 건, 하루 최대 10건), 내용을 복사하거나 미리 채워진 GitHub 이슈를 열 수도 있습니다. 보고에는 무작위 설치 ID가 함께 전송되며, 하루 한 번 보내는 사용 통계와 같은 ID라서 그 설치의 사용 기록과 연결될 수 있습니다. 서버는 보고를 30일 동안 보관하고, 전송 횟수 제한을 위해 네트워크 주소 자체가 아니라 솔트를 넣은 해시만 이틀 동안 보관합니다. 설정 > 정보의 진단 정보 복사도 같은 방식으로 가립니다.

| 데이터         | 위치                                                                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 설정 및 API 키 | `%APPDATA%\Cueaxis\translation-config-safe.json`                                                                                                                                     |
| 작업 히스토리  | `%APPDATA%\Cueaxis\history.json` (최대 200개)                                                                                                                                        |
| 에러 로그      | `%APPDATA%\Cueaxis\logs\errors.log`                                                                                                                                                  |
| 모델           | `%APPDATA%\Cueaxis\models\speech` (사용자 데이터 폴더; 비ASCII Windows 계정은 이 폴더의 8.3 짧은 경로, 또는 그 계정만 쓸 수 있는 `C:\Users\Public\Cueaxis-<SID>\models\speech` 사용) |

로컬 번역 모델은 `%APPDATA%\Cueaxis\models\translation`에 저장합니다. 위 경로는 Windows 기본값이며, 포터블 모드에서는 사용자 데이터 폴더가 달라집니다.

설정의 **진단 정보 복사**는 API 키, 경로와 자막 내용을 제외합니다. **오류 로그 위치 열기**는 포터블 모드를 포함한 실제 로그 위치를 보여 줍니다. 오류 로그가 없으면 빈 파일을 만들지 않고 폴더만 엽니다. 원본 로그를 공유하기 전에는 개인 경로나 내용이 들어 있는지 확인하세요.

API 키는 사용 가능한 경우 OS 보안 저장소를 이용합니다 (위 Linux 키링 주의사항 참고). 설정 파일을 Git에 올리거나 배포물에 포함하지 마세요. 작업 히스토리는 선택이고(설정에서 토글) 최대 200개까지 보관됩니다.

### 포터블 데이터 구성

기본적으로 모델, 캐시와 설정은 `%APPDATA%`(시스템 SSD)에 저장됩니다. USB나 외장 드라이브에 모두 두고 싶다면 실행 파일 옆에 `portable-data/` 폴더를 만들거나(또는 `WHISPER_PORTABLE_DATA` 환경 변수를 폴더 경로로 설정) 앱이 `userData`를 그곳으로 리다이렉션합니다.

### 삭제와 정리

Cueaxis는 설치 프로그램이 없습니다. 앱을 지우려면 압축을 푼 폴더를 지우세요. 모델, 설정, 기록, 로그는 그 폴더가 아니라 앱 데이터 폴더에 있습니다. 기본은 `%APPDATA%\Cueaxis`이고, `Cueaxis.exe` 옆에 `portable-data` 폴더가 있으면 그 폴더입니다. **설정 → 정보 → 앱 데이터 위치**에서 실제 경로, 차지하는 용량, **폴더 열기** 버튼을 볼 수 있습니다. 앱 폴더를 지워도 모델은 남아요. 완전히 지우려면 앱 데이터 폴더도 지우세요. 이름에 ASCII가 아닌 글자가 있는 Windows 계정에서는 음성 인식 모델이 따로 있는 폴더에 있을 수 있으며(위 표 참고), 같은 줄에 그 위치도 표시합니다.

## 기여

기여 전에 [기여자 약관](../CONTRIBUTING.md#contributor-terms)을 읽어 주세요.

Pull Request를 환영합니다. 브랜치 네이밍, 커밋 규칙, 수동 테스트 체크리스트,
whisper.cpp 수동 빌드는 [CONTRIBUTING.md](../CONTRIBUTING.md)를 보세요.
UI 언어나 번역 대상 추가는 [번역 가이드](./TRANSLATION.md)를 참고하세요.

[`locales/*.json`](../locales/)의 UI 번역은 메인테이너가 관리합니다.

## 기여자

Cueaxis를 함께 만들어주는 모든 분께 감사합니다.

<a href="https://github.com/Blue-B"><img src="https://github.com/Blue-B.png?size=80" width="80" alt="Blue-B" title="Blue-B" /></a>
<a href="https://github.com/matbgn"><img src="https://github.com/matbgn.png?size=80" width="80" alt="matbgn" title="matbgn" /></a>
<a href="https://github.com/AtillaTahak" title="AtillaTahak"><img src="https://github.com/AtillaTahak.png?size=80" width="80" alt="AtillaTahak" /></a>

## 후원

이 프로젝트가 시간을 아껴줬다면, 후원은 버그 수정과 모델 안정화, 새 번역 옵션 작업에 직접 도움이 됩니다.

[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-GitHub-EA4AAA?style=for-the-badge&logo=github-sponsors&logoColor=white)](https://github.com/sponsors/Blue-B) [![Buy Me A Coffee](https://img.shields.io/badge/Buy_Me_A_Coffee-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000)](https://buymeacoffee.com/beckycode7h) [![PayPal](https://img.shields.io/badge/Donate-PayPal-00457C?style=for-the-badge&logo=paypal&logoColor=white)](https://www.paypal.com/ncp/payment/ZEWFKDX595ESJ)

## 감사의 말

- whisper.cpp: Georgi Gerganov [ggml-org/whisper.cpp](https://github.com/ggml-org/whisper.cpp)
- Hy-MT3: Tencent [Tencent-Hunyuan/Hy-MT3](https://github.com/Tencent-Hunyuan/Hy-MT3); Hy-MT3 7B Q4/Q6 양자화: [Xylolabs](https://huggingface.co/Xylolabs/Hy-MT3-7B-GGUF)
- FFmpeg: [ffmpeg.org](https://ffmpeg.org/)
- Faster-Whisper-XXL: [Purfview/whisper-standalone-win](https://github.com/Purfview/whisper-standalone-win)
- Silero VAD, `deepl-node`, `node-llama-cpp`, `axios` 등 npm 의존성

번들/다운로드 구성요소 전체 목록과 라이선스는 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)를 보세요.

## 라이선스

Copyright (C) 2024-2026 Blue-B. GNU GPL v3.0 이상으로 배포합니다([LICENSE](../LICENSE)). 외부 API와 서비스(DeepL, OpenAI, Gemini 등)는 각자의 약관을 따릅니다.
