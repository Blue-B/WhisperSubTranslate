# Cueaxis

> Cueaxis는 2.6.0 전까지 **WhisperSubTranslate**라는 이름이었습니다. 설정, 모델, 기록은 그대로 이어집니다. 처음 실행할 때 데이터 폴더가 `%APPDATA%\WhisperSubTranslate`에서 `%APPDATA%\Cueaxis`로 저절로 옮겨집니다.

[English](../README.md) | 한국어 | [日本語](./README.ja.md) | [中文](./README.zh.md) | [Polski](./README.pl.md)

영상이나 오디오를 내 PC에서 받아써 SRT 자막을 만듭니다. 음성 인식 모델은 Whisper와 Cohere Transcribe 2(Windows 전용) 중에서 고릅니다. 원문만 저장하거나 Hy-MT3로 오프라인 번역할 수 있습니다. 온라인 번역기도 지원합니다.

[시작하기](#시작하기) | [다운로드 용량과 디스크 공간](#다운로드-용량과-디스크-공간) | [음성 인식 모델](#음성-인식-모델) | [번역 엔진](#번역-엔진) | [변경 이력](CHANGELOG.md)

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
- MP4, MKV, WebM 같은 영상과 MP3, M4A, FLAC, WAV 같은 오디오를 지원합니다. 기존 SRT 자막도 번역할 수 있습니다.
- 모델 다운로드 후 Hy-MT3로 오프라인 번역하거나, 필요한 경우 본인 키로 온라인 엔진을 씁니다.
- Windows에서 조용한 말이나 음악에 묻힌 말 등 놓친 음성을 복구합니다.
- Windows x64에서는 **설정 → 음성 인식**에서 화자 표시를 켜면 말하는 사람이 바뀔 때 자막 앞에 `-`를 붙입니다. 이름은 표시하지 않으며, 처음 켤 때 약 276 MB를 받는 실험 기능입니다.
- 자막을 자연스럽게 나누고 한국어·일본어·중국어 자막의 끝 마침표를 없앱니다(말줄임표, `?`, `!` 유지).
- 모델 자동 다운로드, 작업 큐, 실시간 진행률, 로컬 작업 이력.
- 싱크 교정 모델, 자동 업데이트, 선택 가능한 익명 사용 통계.

## 시작하기

### 사용자

**[최신 Windows x64 ZIP 다운로드 (약 0.26 GB)](https://github.com/Blue-B/Cueaxis/releases/latest)**

릴리스의 Assets에서 소스 코드가 아닌 `Cueaxis-v<버전>-win-x64.zip`을 받으세요. 새 폴더에 압축을 전부 풀고 그 안의 `Cueaxis.exe`를 실행합니다. Python이나 CUDA Toolkit은 따로 설치할 필요가 없습니다. NVIDIA 그래픽카드가 있으면 앱이 가속 팩을 백그라운드에서 한 번 받아 검증합니다. Linux에서는 아래 안내에 따라 소스에서 실행하세요.

1. 처음 실행하면 PC 사양에 맞는 음성 인식 모델과 오프라인 번역 모델을 추천합니다. 추천 모델은 바꿀 수 있습니다. **나중에 받기**를 선택하면 번역기를 고르기 전까지 번역은 꺼져 있습니다. 작업에 필요한 모델이 없으면 다운로드할지 먼저 묻습니다.
2. 영상이나 오디오 파일을 창에 끌어다 놓거나 **파일 고르기**로 추가합니다. **받아쓰기 언어**는 **자동**으로 두거나 영상에서 들리는 언어를 고르세요.
3. 오른쪽 **엔진**에서 **음성 인식**이나 **번역**을 누르면 모델을 바로 바꿀 수 있습니다. 설치된 모델만 보이면 **설치됨** 대신 **전체**를 선택하세요. 모델을 받거나 지울 때는 **모델 관리**를 엽니다.
4. 원문 자막만 만들려면 **엔진 → 번역 → 번역 안 함**을 선택합니다. 번역하려면 번역기를 고른 뒤 **번역할 언어**에서 원하는 언어를 하나 이상 선택하세요.
5. **자막 만들기**를 누릅니다. 작업이 끝나면 **결과 파일**에서 **폴더에서 보기**를 눌러 `.srt` 파일을 확인하세요.

이미 SRT 파일이 있다면 파일을 추가하고 번역기와 번역할 언어만 고르면 됩니다. 음성 인식 모델은 필요 없습니다. 번역을 끄면 SRT 파일은 건너뜁니다.

#### 출력 파일 이름

영상과 오디오 모두 번역하지 않으면 `video.srt`로 저장합니다. 번역하면 목록에서 체크된 언어 중 맨 위 언어가 `video.srt`가 됩니다. 예를 들어 영어 음성을 한국어와 일본어로 번역하면 한국어는 `video.srt`, 일본어는 `video.ja.srt`, 영어 원문은 `video.en.srt`입니다. 원본 언어를 모르거나 번역할 언어에 원본 언어도 포함되면 원문은 `video.srt`로 남고 모든 번역에 언어 코드가 붙습니다. 기존 `movie.en.srt`를 한국어로 번역하면 `movie.ko.srt`가 됩니다.

번역할 때는 **원문 자막도 저장**이 기본으로 켜져 있습니다. 이 옵션을 끄면 모든 언어의 번역이 성공한 뒤에만 앱이 만든 원문 자막을 지웁니다. 직접 추가한 SRT 파일은 지우지 않습니다.

기본 저장 위치는 원본 파일과 같은 폴더입니다. 같은 이름의 파일이 있으면 새 이름으로 저장합니다. **설정 → 출력과 모델 받기**에서 저장 폴더를 바꾸거나 기존 파일을 건너뛸지 덮어쓸지 정할 수 있습니다.

#### 다운로드 용량과 디스크 공간

모델을 전부 받을 필요는 없습니다. 원문 자막을 만들 때는 음성 인식 모델 하나만, 오프라인으로 번역할 때는 Hy-MT3 모델 하나를 추가로 받으면 됩니다. 아래는 메모리 사용량이 아니라 다운로드 용량입니다(10진 단위, 근삿값). 압축을 풀 공간과 임시 파일을 저장할 공간도 남겨 두세요.

| 앱과 선택 기능             |    용량 |
| -------------------------- | ------: |
| Windows x64 ZIP (2.6.0)    | 0.26 GB |
| NVIDIA GPU 가속 팩 (한 번) | 0.97 GB |
| 화자 표시 (Windows x64)    |  276 MB |

장치를 자동으로 두면 GPU 가속을 먼저 시도합니다. NVIDIA 가속 팩을 받는 동안에도 Whisper와 로컬 번역은 Vulkan이나 CPU로 실행할 수 있습니다.

| 음성 인식                                             |    용량 |
| ----------------------------------------------------- | ------: |
| Whisper tiny                                          | 77.7 MB |
| Whisper base                                          |  148 MB |
| Whisper small                                         |  488 MB |
| Whisper medium                                        | 1.53 GB |
| Whisper large-v3-turbo                                | 1.62 GB |
| Whisper large-v3                                      | 3.10 GB |
| Cohere Transcribe 2 Nano                              |  339 MB |
| Cohere Transcribe 2                                   | 1.52 GB |
| CrispASR (Cohere 두 모델 공용)                        |   38 MB |
| Faster-Whisper-XXL + Whisper large-v2 (정밀 / 라이트) | 4.51 GB |

**Windows 전용:** Cohere Transcribe 2 / Nano (CrispASR), 싱크 특화 (Faster-Whisper-XXL).

| 오프라인 번역      |     용량 |
| ------------------ | -------: |
| Hy-MT3 1.8B Q4     |  1.35 GB |
| Hy-MT3 1.8B Q8     |  1.91 GB |
| Hy-MT3 7B Q4       |  4.62 GB |
| Hy-MT3 7B Q6       |  6.16 GB |
| Hy-MT3 7B Q8       |  8.73 GB |
| Hy-MT3 30B-A3B IQ2 | 13.08 GB |
| Hy-MT3 30B-A3B Q4  | 19.50 GB |
| Hy-MT3 30B-A3B Q8  | 32.79 GB |

[음성 인식 모델](#음성-인식-모델) | [번역 엔진](#번역-엔진) | [포터블 데이터 구성](#포터블-데이터-구성)

### 개발자

```bash
npm ci
npm start
```

- Node.js 22.12.0 이상 (`package.json`의 `engines` 참고). 저장소의 잠금 파일을 사용합니다
- 의존성 설치 시 whisper.cpp도 준비합니다 (Windows는 CUDA와 Vulkan 빌드). 디스크 공간을 수 GB 이상 확보하세요
- FFmpeg는 npm으로 설치합니다. 음성 인식 모델은 필요할 때 받습니다.

애플리케이션 코드는 `src/main/`(Electron 메인 프로세스와 서비스), `src/preload/`(렌더러 브리지), `src/renderer/`(UI), `src/shared/`(공용 IPC 채널)로 구성됩니다.

### Linux

```bash
sudo apt install cmake build-essential git ffmpeg   # Ubuntu/Debian
npm ci
npm start
```

CUDA 가속이 필요하면 `npm ci` 전에 NVIDIA CUDA Toolkit을 설치하세요. whisper.cpp 수동 빌드 방법은 [CONTRIBUTING.md](../CONTRIBUTING.md)에 있습니다.

- **Linux 키링**: API 키는 Electron safeStorage(libsecret)로 저장됩니다. 키링 데몬이 없는 환경(헤드리스 SSH 세션, 최소 데스크톱/WM)에서는 하드코딩된 키를 쓰는 기존 AES 방식으로 폴백되며, 앱은 명시적인 보안 경고를 기록하고 저장을 `insecure`로 표시합니다. 이 저장 방식은 **안전하지 않습니다**. 안전한 저장을 사용하려면 `gnome-keyring`을 설치하거나 키링이 실행되는 데스크톱 세션에서 앱을 실행하세요.

### Windows 빌드

```bash
npm run build-win -- --publish never   # 결과물은 dist2/에 생성됩니다
```

일반적인 Windows 의존성 설치를 위해서는 Windows에서 빌드하세요. Linux에서 교차 빌드하면 npm이 Windows 전용 선택적 패키지를 생략할 수 있습니다. 빌드 작업 공간에는 잠금 파일에 고정된 `@node-llama-cpp/win-x64`, `win-x64-cuda`, `win-x64-cuda-ext`, `win-x64-vulkan` 패키지와 각 패키지의 JS/JSON 메타데이터 및 네이티브 바이너리가 모두 있어야 합니다. 빌드 성공만으로는 로컬 번역 백엔드가 Windows에서 로드된다는 사실을 확인할 수 없습니다.

## 음성 인식 모델

### Whisper (whisper.cpp)

Whisper는 whisper.cpp로 실행하며, 설치 환경에 따라 CUDA, Vulkan 또는 CPU를 씁니다. 처음 설정할 때 전용 그래픽 메모리에서 화면 표시용 1 GB를 빼고 2 GB 이상 남으면 `large-v3-turbo`를 추천합니다. 그보다 적으면 RAM이 8 GB 미만인 PC에는 `base`, 그 외에는 `small`을 추천합니다.

| 모델                   | 다운로드 | 권장 VRAM | 속도      | 비고                                  |
| ---------------------- | -------- | --------- | --------- | ------------------------------------- |
| Whisper tiny           | 77.7 MB  | 1 GB      | 가장 빠름 | 기본                                  |
| Whisper base           | 148 MB   | 1 GB      | 빠름      | 양호                                  |
| Whisper small          | 488 MB   | 1 GB      | 보통      | 더 좋음                               |
| Whisper medium         | 1.53 GB  | 2 GB      | 보통      | 우수                                  |
| Whisper large-v3-turbo | 1.62 GB  | 2 GB      | 빠름      | 전반적으로 가장 무난                  |
| Whisper large-v3       | 3.10 GB  | 4 GB      | 느림      | large-v3-turbo보다 느리지만 더 정확함 |

### Cohere Transcribe 2 (Windows 전용)

두 모델 모두 [14개 언어](#언어-지원)를 인식합니다. 두 모델은 CrispASR 엔진(38 MB)을 한 번 받아 함께 씁니다. 장치를 자동으로 두면 Vulkan을 먼저 시도하고, 실행되지 않으면 CPU로 전환합니다. Cohere를 선택하면 설정에서 ‘반복되거나 지어낸 자막 억제’가 비활성화됩니다.

| 모델                     | 다운로드 | 권장 VRAM | 속도      | 비고                    |
| ------------------------ | -------- | --------- | --------- | ----------------------- |
| Cohere Transcribe 2 Nano | 339 MB   | 1 GB      | 매우 빠름 | 메모리가 적은 PC용      |
| Cohere Transcribe 2      | 1.52 GB  | 3 GB      | 빠름      | 작은 목소리를 인식할 때 |

### 싱크 특화 / Faster-Whisper-XXL (Windows 전용)

자막 시간이 밀리면 싱크 특화 모델로 다시 받아써 보세요. 정밀과 라이트는 Faster-Whisper-XXL 엔진(1.42 GB)과 Whisper large-v2 모델(3.09 GB)을 함께 씁니다. 라이트는 그래픽 메모리를 덜 쓰고, CPU에서는 둘 다 int8로 실행합니다.

| 모델                      | 다운로드 | 권장 VRAM | 속도 | 비고                  |
| ------------------------- | -------- | --------- | ---- | --------------------- |
| Whisper large-v2 (정밀)   | 4.51 GB  | 4.5 GB    | 느림 | 엔진 포함 첫 다운로드 |
| Whisper large-v2 (라이트) | 공용     | 3 GB      | 느림 | 정밀과 파일 공유      |

싱크 엔진은 CUDA와 CPU만 지원합니다. CUDA를 쓸 수 없는 PC와 RTX 50 시리즈에서는 CPU로 실행합니다. RTX 50 시리즈에서 GPU로 받아쓰려면 Whisper `large-v3-turbo`를 선택하세요.

크기와 메모리 요구량은 대략적인 값입니다. 실제 RAM과 VRAM 사용량은 백엔드, 모델과 설정에 따라 달라지며, 다운로드 크기와 실행 중 메모리 사용량은 다릅니다.

## 번역 엔진

Hy-MT3는 내 PC에서 앞뒤 자막을 참고해 번역합니다. 처음 설정할 때 그래픽 메모리에 따라 1.8B Q4부터 30B-A3B Q8까지 알맞은 모델을 추천합니다. 기존에 Hy-MT2를 썼다면 해당 설정을 Hy-MT3로 옮기고 처음 쓸 때 새 모델을 받습니다. 아래 표에서 온라인 번역기도 비교할 수 있습니다.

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

모델을 받기 전에 PC 메모리가 부족할 수 있으면 알려 줍니다. 설치 전에는 파일 크기와 SHA-256을 확인합니다. 파일이 바뀌지 않았다면 앱을 다시 실행해도 이전 검사 결과를 쓸 수 있습니다. 다운로드에 실패해도 기존 모델은 그대로 남습니다. 설치된 모델이 해시 검사를 통과하지 못하면 해당 파일을 지우고 다음에 쓸 때 다시 받습니다.

로컬 번역은 음성 인식과 별개로 사용 가능한 CUDA·Vulkan·Metal·CPU를 선택합니다. 다른 GPU 작업 때문에 느려질 수 있습니다. 모델이 GPU에 일부만 올라간 상태에서 응답 시간이 초과되면 재시작할 때까지 CPU로 전환할 수 있습니다.

기본값인 **하나씩 번역**도 GPU를 사용할 수 있습니다. **자동 조절**은 직접 켜서 사용하는 실험 기능으로, 모델 전체가 CUDA GPU에 올라가고 메모리가 충분할 때 병렬 처리를 조절합니다. 특히 짧은 작업은 오히려 느려질 수 있습니다. 문제가 있으면 하나씩 번역을 선택하세요. 복구 가능한 병렬 준비 실패나 메모리 부족이 발생하면 같은 GPU에서 하나씩 재시도한다는 안내를 표시하고, 원인은 `errors.log`에 남깁니다. 장치 자동 선택의 CPU 재시도와는 별개이며, 재시도 성공을 보장하지는 않습니다.

### 번역 품질 (오프라인 엔진)

로컬 엔진은 Tencent Hy-MT3입니다(기본 1.8B, 선택 7B·30B-A3B). Tencent의 [Hy-MT3 보고서](https://arxiv.org/abs/2611.27673)에 표준 기계번역 벤치마크 결과가 있으며, 이는 모델 자체의 결과이고 Cueaxis 앱을 측정한 것은 아닙니다.

![Tencent Hy-MT3 공식 벤치마크 결과](../assets/hy-mt3-benchmark.ko.png)

출처: [Tencent 공식 Hy-MT3 보고서 표 2·3](https://arxiv.org/html/2611.27673v2#S3.T2). 모델 자체의 점수이며 앱을 재측정한 결과가 아닙니다.

MyMemory에는 일일 한도가 있습니다. 긴 작업에는 다른 엔진도 고려하세요.

## 언어 지원

- UI: 한국어, 영어, 일본어, 중국어, 폴란드어
- 번역할 수 있는 언어 15개: ko, en, ja, zh, es, fr, de, it, pt, ru, hu, ar, pl, tr, fa
- Whisper는 언어를 자동으로 감지합니다. 직접 지정할 수 있는 언어는 우크라이나어(`uk`)를 포함해 14개이며, 목록에 없는 언어도 자동으로 감지할 수 있습니다.
- Cohere Transcribe 2와 Nano가 지원하는 음성 언어 14개: 한국어, 영어, 일본어, 중국어, 베트남어, 아랍어, 프랑스어, 독일어, 스페인어, 포르투갈어, 이탈리아어, 네덜란드어, 그리스어, 폴란드어

그리스어, 네덜란드어, 베트남어는 **받아쓰기 언어**를 **자동**으로 두세요. 위 14개 언어 이외에는 Whisper를 사용하세요.

## 데이터 저장

설정, 모델 파일, 로그와 작업 이력은 로컬에 저장합니다. 온라인 번역을 사용하면 자막 텍스트를 선택한 서비스로 보내며, 로컬 Hy-MT 번역은 보내지 않습니다.

**업데이트와 익명 사용 통계(2.6.0).** 시작할 때 새 버전을 확인합니다. **익명 사용 통계 보내기**가 켜져 있으면(기본값) UTC 기준 하루 첫 성공한 확인 때 다음 항목만 프로젝트 업데이트 서버로 보냅니다: 앱 버전, 화면 언어, 무작위 설치 ID, 그래픽카드 종류(`nvidia`, `amd`, `intel`, `none`)와 NVIDIA일 때 단계로 내림한 그래픽 메모리(예: 6GB, 8GB), 쓰는 음성 인식 모델 ID, 번역 방식(`local`, `deepl`, `openai`, `gemini`, `claude`, `custom`, `mymemory`, `none`)과 로컬 번역 모델 ID, 지난번 이후 성공한 작업 수, 짧은 오류 코드별 실패 횟수. 그날 이후 확인이나 서버를 사용할 수 없을 때는 ID 없이 GitHub에서 직접 확인합니다. 파일 이름, 경로, 자막, API 키, 클라우드 모델 이름, 프롬프트는 보내지 않습니다. **설정 → 업데이트와 개인정보**에서 끄면 ID 없이 GitHub에서 직접 확인합니다. **업데이트 자동 내려받기**(Windows 포터블 버전에서 기본 켜짐)는 앱이 쉬는 동안 업데이트를 받고 SHA-256을 확인한 뒤 재시작할 때 앱 폴더를 교체합니다. 사용자 데이터는 그대로 둡니다. 이전 2.5.2 버전은 수동으로 업데이트해야 합니다.

**오류 보고(2.6.0).** 작업이 실패하면 **문제 보고**를 누를 수 있습니다. 앱이 먼저 공유될 내용을 그대로 보여 줍니다: 앱 버전, OS, CPU, GPU/VRAM, RAM, 사용한 엔진·모델·장치, 오류 코드와 이유, 그리고 파일 이름·폴더 경로·자막 글자를 `<file>`, `<path>`, `<text>`로 바꾼 마지막 200줄의 로그. **개발자에게 보내기**를 누르기 전에는 아무것도 전송되지 않으며(한 번에 한 건, 하루 최대 10건), 내용을 복사하거나 미리 채워진 GitHub 이슈를 열 수도 있습니다. 보고에는 무작위 설치 ID가 함께 전송되며, 하루 한 번 보내는 사용 통계와 같은 ID라서 그 설치의 사용 기록과 연결될 수 있습니다. 서버는 보고를 30일 동안 보관하고, 전송 횟수 제한을 위해 네트워크 주소 자체가 아니라 솔트를 넣은 해시만 이틀 동안 보관합니다. 설정 > 정보의 진단 정보 복사도 같은 방식으로 가립니다.

| 데이터         | 위치                                                                        |
| -------------- | --------------------------------------------------------------------------- |
| 설정 및 API 키 | `%APPDATA%\Cueaxis\translation-config-safe.json`                            |
| 작업 히스토리  | `%APPDATA%\Cueaxis\history.json` (최대 200개)                               |
| 에러 로그      | `%APPDATA%\Cueaxis\logs\errors.log`                                         |
| 음성 인식 모델 | `%APPDATA%\Cueaxis\models\speech` (`whisper`, `cohere`, `sync`, `speakers`) |

Windows 계정 이름에 한글 등 영문 이외의 문자가 있으면 Whisper와 화자 표시 파일 일부는 별도 경로를 쓸 수 있습니다: `C:\Users\Public\Cueaxis-<SID>\models\speech`

로컬 번역 모델은 `%APPDATA%\Cueaxis\models\translation`에 저장합니다. 위 경로는 Windows 기본값이며, 포터블 모드에서는 사용자 데이터 폴더가 달라집니다.

설정의 **진단 정보 복사**는 API 키, 경로와 자막 내용을 제외합니다. **오류 로그 위치 열기**는 포터블 모드를 포함한 실제 로그 위치를 보여 줍니다. 오류 로그가 없으면 빈 파일을 만들지 않고 폴더만 엽니다. 원본 로그를 공유하기 전에는 개인 경로나 내용이 들어 있는지 확인하세요.

API 키는 사용 가능한 경우 OS 보안 저장소를 이용합니다 (위 Linux 키링 주의사항 참고). 설정 파일을 Git에 올리거나 배포물에 포함하지 마세요. 작업 히스토리는 선택이고(설정에서 토글) 최대 200개까지 보관됩니다.

### 포터블 데이터 구성

Windows에서는 기본적으로 `%APPDATA%\Cueaxis`에 설정, 기록, 모델을 저장합니다. 앱과 함께 보관하려면 실행 전에 `Cueaxis.exe` 옆에 `portable-data/` 폴더를 만드세요. `WHISPER_PORTABLE_DATA` 환경 변수를 설정했다면 그 경로를 우선 사용합니다.

### 삭제와 정리

앱을 지우기 전에 **설정 → 정보 → 앱 데이터 위치**에서 저장 경로를 확인하세요. **`portable-data/`를 쓴다면 먼저 백업하세요. 앱 폴더를 지우면 그 안의 데이터도 함께 지워집니다.** Cueaxis를 종료하고 압축을 푼 폴더를 지우면 앱이 삭제됩니다. 다른 경로의 데이터까지 지우려면 위 화면에 표시된 앱 데이터 폴더와 별도 음성 인식 모델 폴더가 있는지 확인한 뒤 삭제하세요.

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
- Cohere Transcribe 2 / Nano: [CrispASR](https://github.com/CrispStrobe/CrispASR), [GGUF 2B](https://huggingface.co/cstr/cohere-transcribe-2.0-GGUF), [GGUF Nano](https://huggingface.co/cstr/cohere-transcribe-2.0-nano-GGUF)
- Faster-Whisper-XXL: [Purfview/whisper-standalone-win](https://github.com/Purfview/whisper-standalone-win)
- Silero VAD, `deepl-node`, `node-llama-cpp`, `axios` 등 npm 의존성

번들/다운로드 구성요소 전체 목록과 라이선스는 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)를 보세요.

## 라이선스

Copyright (C) 2024-2026 Blue-B. GNU GPL v3.0 이상으로 배포합니다([LICENSE](../LICENSE)). 외부 API와 서비스(DeepL, OpenAI, Gemini 등)는 각자의 약관을 따릅니다.
