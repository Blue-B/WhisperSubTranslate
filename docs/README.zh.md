# Cueaxis

> Cueaxis 在 2.6.0 之前名为 **WhisperSubTranslate**。设置、模型和历史记录会保留：首次启动时，数据文件夹会自动从 `%APPDATA%\WhisperSubTranslate` 移到 `%APPDATA%\Cueaxis`。

[English](../README.md) | [한국어](./README.ko.md) | [日本語](./README.ja.md) | 中文 | [Polski](./README.pl.md)

在本机把视频或音频转换为多语言字幕。使用 whisper.cpp 生成 SRT，再用 Hy-MT3 离线翻译或使用在线引擎。

> 本应用从视频音频生成新字幕(语音转文字)。不提取内嵌字幕轨道，也不读取画面文字(非 OCR)。

## 预览

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/hero/hero-dark.png">
    <img src="../assets/hero/hero.png" alt="Cueaxis 主界面" width="100%">
  </picture>
</p>

## 主要功能

- 本地识别视频和音频中的语音，无需账号或上传媒体。
- 下载模型后用 Hy-MT3 离线翻译，或按需使用自己的密钥调用在线引擎。
- Windows 上可恢复漏识别的语音，包括轻声和音乐中的讲话。
- 自然拆分字幕；韩语、日语和中文字幕去掉末尾句号(保留省略号、`?` 和 `!`)。
- 自动下载模型、任务队列、实时进度、本地历史。
- 同步修复模型、自动更新、可选的匿名使用统计。

## 快速开始

### 用户

从 [Releases](https://github.com/Blue-B/Cueaxis/releases) 下载最新便携版，解压后运行 `Cueaxis.exe`。所选语音模型下载完成后，字幕提取可在本机完全离线运行。翻译为可选。在有 NVIDIA 显卡的电脑上，应用首次启动时会在后台一次性下载 NVIDIA GPU 加速包(约 0.97GB)，校验每个文件后保存在用户数据文件夹中，应用更新不会重复下载。安装完成前，或没有 NVIDIA 显卡时，使用 Vulkan 或 CPU 运行。

#### 输出文件名

不翻译时输出 `video.srt`。翻译时第一个目标语言保存为 `video.srt`，原文保存为 `video.<原语言>.srt`，其余译文保存为 `video.<语言>.srt`。原语言未知或也是目标语言时，原文保留为 `video.srt`，所有译文加语言代码。翻译已有 SRT 会生成 `name.<语言>.srt`，不替换输入文件。除非启用覆盖，否则已有输出会另起名称。音频输入也使用相同规则。

#### 下载大小

以下是固定模型清单中的近似下载大小(十进制单位)。ZIP 大小为 2.6.0 构建的实测值。模型单独下载；还需为解压后的应用和临时文件预留空间。

| 下载项                        |             大小 |
| ----------------------------- | ---------------: |
| Windows x64 ZIP (2.6.0)       |          0.26 GB |
| NVIDIA GPU 加速包(仅下载一次) |          0.97 GB |
| `large-v3-turbo` (默认)       |          1.62 GB |
| `tiny` / `base`               | 77.7 MB / 148 MB |
| Hy-MT3 1.8B Q4 (默认)         |          1.35 GB |
| Hy-MT3 1.8B Q8                |          1.91 GB |
| Hy-MT3 7B Q4                  |          4.62 GB |
| Hy-MT3 7B Q6                  |          6.16 GB |
| Hy-MT3 7B Q8                  |          8.73 GB |
| Hy-MT3 30B-A3B IQ2            |         13.08 GB |
| Hy-MT3 30B-A3B Q4             |         19.50 GB |
| Hy-MT3 30B-A3B Q8             |         32.79 GB |

同步模型下载见[语音识别模型](#语音识别模型)，保存位置见[便携数据布局](#便携数据布局)。

### 开发者

```bash
npm ci
npm start
```

- Node.js 22.12.0 或更高版本 (参见 `package.json` 中的 `engines`)，使用仓库中的锁文件
- 安装依赖时也会准备 whisper.cpp (Windows 为 CUDA 和 Vulkan 版本)，请预留数 GB 以上的磁盘空间
- FFmpeg 通过 npm 自带；所选 GGML 模型在首次使用时下载

应用代码位于 `src/main/` (Electron 主进程和服务)、`src/preload/` (渲染器桥接)、`src/renderer/` (UI)和 `src/shared/` (共享 IPC 通道)。

### Linux

```bash
sudo apt install cmake build-essential git ffmpeg   # Ubuntu/Debian
npm ci   # whisper.cpp 从源码构建
npm start
```

如需 CUDA 加速，请在 `npm ci` 前安装 NVIDIA CUDA Toolkit。whisper.cpp 的手动构建步骤见 [CONTRIBUTING.md](../CONTRIBUTING.md)。

- **Linux 密钥环**: API 密钥通过 Electron safeStorage (libsecret) 保存。没有密钥环守护进程时(无头 SSH 会话、最小桌面/WM)，保存会回退到使用硬编码密钥的旧版 AES，应用会记录明确的安全警告，并将该保存标记为 `insecure`。这种存储方式**并不安全**。请安装 `gnome-keyring`，或在运行密钥环的桌面会话中使用应用，以启用安全存储。

### Windows 构建

```bash
npm run build-win -- --publish never   # 产物输出到 dist2/
```

请在 Windows 上构建，以正常安装 Windows 依赖项。从 Linux 交叉构建时，npm 可能省略仅限 Windows 的可选包。构建工作区必须包含锁文件固定版本的 `@node-llama-cpp/win-x64`、`win-x64-cuda`、`win-x64-cuda-ext` 和 `win-x64-vulkan` 包，包括各自的 JS/JSON 元数据和原生二进制文件。仅构建成功并不能证明本地翻译后端能在 Windows 上加载。

## 翻译引擎

下载一次 Tencent Hy-MT3 模型即可离线翻译字幕，也可使用免费/付费在线引擎(适用时需要 API 密钥)。

备注中的显存和内存为建议值。下载大小不等于运行时内存用量。

| 引擎                        | 离线 | API 密钥 | 费用       | 备注                                                                                 |
| --------------------------- | :--: | :------: | ---------- | ------------------------------------------------------------------------------------ |
| Hy-MT3 1.8B Q4 (本地，默认) |  是  |  不需要  | 免费       | 约1.35GB，显存 2GB / 内存 4GB，端侧                                                  |
| Hy-MT3 1.8B Q8 (本地)       |  是  |  不需要  | 免费       | 约1.91GB，显存 4GB / 内存 4GB，高精度                                                |
| Hy-MT3 7B Q4 (本地)         |  是  |  不需要  | 免费       | 约4.62GB，显存 6GB / 内存 8GB，适用于 6 GB 显卡                                      |
| Hy-MT3 7B Q6 (本地)         |  是  |  不需要  | 免费       | 约6.16GB，显存 8GB / 内存 12GB，适用于 8 GB 以上显卡                                 |
| Hy-MT3 7B Q8 (本地)         |  是  |  不需要  | 免费       | 约8.73GB，显存 12GB / 内存 16GB，适用于 12 GB 以上显卡                               |
| Hy-MT3 30B-A3B IQ2 (本地)   |  是  |  不需要  | 免费       | 约13.1GB，显存 16GB / 内存 16GB，最大的模型                                          |
| Hy-MT3 30B-A3B Q4 (本地)    |  是  |  不需要  | 免费       | 约19.5GB，显存 24GB / 内存 32GB (Mac：内存 32GB)                                     |
| Hy-MT3 30B-A3B Q8 (本地)    |  是  |  不需要  | 免费       | 约32.8GB，显存 36GB / 内存 48GB，质量接近原始模型                                    |
| MyMemory                    |  否  |  不需要  | 免费       | 有每日用量限制                                                                       |
| DeepL                       |  否  |   需要   | 因套餐而异 | 请查看账户当前的 API 限额                                                            |
| OpenAI (模型可配置)         |  否  |   需要   | 付费       | 在设置中选择或直接输入模型                                                           |
| Gemini (模型可配置)         |  否  |   需要   | 因模型而异 | 受账户用量限制 ([获取密钥](https://aistudio.google.com/app/apikey))                  |
| Claude (模型可配置)         |  否  |   需要   | 付费       | 在设置中选择或直接输入模型 ([获取密钥](https://console.anthropic.com/settings/keys)) |
| 自定义 OpenAI 兼容提供商    |  否  |   需要   | 各异       | 自带端点 (OpenRouter、Ollama、vLLM 等)                                               |

本地 Hy-MT 翻译在模型下载完成后无需 API 密钥或网络连接，也没有按次使用费用。使用此引擎时，字幕文本不会离开你的电脑。

下载本地模型之前，应用会把模型推荐的显存和内存与这台电脑比较(NVIDIA 显卡使用 nvidia-smi 报告的显存，其他情况使用 node-llama-cpp 在 Vulkan 或 Metal 上读取的显存，以及电脑内存)，如果可能慢很多或无法加载，会给出警告。仍可继续下载。Hy-MT 模型从固定的模型修订版本下载，并在安装前核对准确的文件大小和 SHA-256 摘要。现有模型也会在加载前接受哈希校验；应用会在当前会话中缓存未更改文件的成功校验结果。校验失败的下载绝不会替换已安装的模型；加载前校验失败的已安装模型会被删除，并在下次使用时重新下载。

本地翻译独立于语音识别，按可用性选择 CUDA、Vulkan、Metal 或 CPU。其他 GPU 任务可能使其变慢。模型只有部分载入 GPU 且响应超时时，可能转用 CPU，直到重启应用。

默认的**逐条翻译**也可以使用 GPU。**自动调整**是需要主动启用的实验功能，在模型完全加载到 CUDA GPU 且内存充足时调整并行处理。它可能更慢，尤其是短任务。遇到问题时请选择逐条翻译。出现可恢复的并行准备错误或内存不足时，会提示在同一 GPU 上逐条重试，并将原因写入 `errors.log`。这与设备自动选择时的 CPU 重试不同，也不保证重试成功。

### 翻译质量 (离线引擎)

本地引擎为 Tencent Hy-MT3(默认 1.8B，可选 7B、30B-A3B)。Tencent 的 [Hy-MT3 报告](https://arxiv.org/abs/2611.27673) 给出了标准机器翻译基准上的结果；这些是模型本身的结果，并非对 Cueaxis 应用的测量。

![Tencent Hy-MT3 官方基准结果](../assets/hy-mt3-benchmark.zh.png)

来源：[Tencent 官方 Hy-MT3 报告表2和表3](https://arxiv.org/html/2611.27673v2#S3.T2)。数值衡量模型本身，并非应用的重新测试结果。

MyMemory 有每日限额，较长任务可考虑其他引擎。

## 语音识别模型

模型按需下载到 `models/speech/`。NVIDIA 使用 CUDA，其他支持 Vulkan 的 GPU (AMD、Intel) 使用 Vulkan，都不可用时回退到 CPU。请选择适合你 GPU 的大小。

| 模型                  | 大小     | 显存    | 速度 | 备注                           |
| --------------------- | -------- | ------- | ---- | ------------------------------ |
| tiny                  | 77.7 MB  | 约1GB   | 最快 | 基础                           |
| base                  | 148 MB   | 约1GB   | 快   | 良好                           |
| small                 | 488 MB   | 约1GB   | 中等 | 更好                           |
| medium                | 1.53 GB  | 约2GB   | 中等 | 优秀                           |
| large-v3              | 3.10 GB  | 约4GB   | 慢   | 比 large-v3-turbo 慢，但更准确 |
| large-v3-turbo (默认) | 约1.62GB | 约2GB   | 快   | 综合最均衡                     |
| large-v2 同步         | 4.51 GB  | 约4.5GB | 慢   | 独立引擎，修复字幕同步         |
| large-v2 同步轻量     | 共用     | 约3GB   | 慢   | 与同步同一文件，int8，低显存   |

同步和同步轻量共用同一模型文件，并使用独立的 Faster-Whisper 引擎：引擎压缩包约 1.42 GB + 模型约 3.09 GB，下载合计约 4.51 GB。普通模型字幕错位时可选用。

同步引擎暂不支持 RTX 50 系列 GPU，这些显卡上会使用 CPU。GPU 语音识别请使用 `large-v3-turbo`。

大小和内存需求均为估计值。实际 RAM/显存占用取决于后端、模型及设置，下载大小不等于运行时内存占用。

## 语言支持

- 界面: 韩语、英语、日语、中文、波兰语
- 可翻译成的 15 种语言: ko, en, ja, zh, es, fr, de, it, pt, ru, hu, ar, pl, tr, fa
- 语音识别: whisper.cpp 支持100多种语言

## 数据存储

设置、模型文件、日志和任务历史保存在本地。在线翻译会将字幕文本发送给所选服务，本地 Hy-MT 翻译则不会。

**更新和匿名使用统计(2.6.0)。** 应用启动时检查更新。**发送匿名使用统计**开启时(默认)，每天(UTC)首次成功的检查会只向项目更新服务器发送以下内容：应用版本、界面语言、随机安装 ID、显卡类别(`nvidia`、`amd`、`intel`、`none`)以及 NVIDIA 显卡按档位向下取整的显存(例如 6GB、8GB)、使用的语音识别模型 ID、翻译方式(`local`、`deepl`、`openai`、`gemini`、`claude`、`custom`、`mymemory`、`none`)和本地翻译模型 ID、自上次以来成功的任务数，以及各短错误代码的失败次数。当天后续检查或服务器不可用时，不带 ID 直接从 GitHub 检查。不发送文件名、路径、字幕、API 密钥、云端模型名称或提示词。在**设置 → 更新与隐私**中关闭后，不带 ID 直接从 GitHub 检查。**自动下载更新**(Windows 便携版默认开启)会在空闲时下载并验证 SHA-256，重启时替换应用文件夹，保留用户数据。旧版 2.5.2 需要手动更新。

**错误报告(2.6.0)。** 任务失败后可以点击 **报告问题**。应用会先原样显示将要分享的内容：应用版本、系统、CPU、GPU/显存、内存、所用的引擎、模型和设备、错误代码与原因，以及最近 200 行日志（文件名、文件夹路径和字幕文字已替换为 `<file>`、`<path>`、`<text>`）。只有点击 **发送给开发者** 才会发送（每次一份，每天最多 10 份）；也可以复制内容或打开已预填的 GitHub Issue。每份报告都会附带随机安装 ID，它与每日使用统计用的是同一个 ID，因此报告可以与该安装的使用记录关联。服务器会保留报告 30 天；为了限制发送次数，只保存网络地址的加盐哈希(而不是地址本身)，保存两天。设置 > 关于中的复制诊断信息使用同样的遮盖方式。

| 数据            | 位置                                                                                                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 设置与 API 密钥 | `%APPDATA%\Cueaxis\translation-config-safe.json`                                                                                                                        |
| 任务历史        | `%APPDATA%\Cueaxis\history.json` (最多200条)                                                                                                                            |
| 错误日志        | `%APPDATA%\Cueaxis\logs\errors.log`                                                                                                                                     |
| 模型            | `%APPDATA%\Cueaxis\models\speech` (用户数据文件夹; 非 ASCII 的 Windows 账户使用该文件夹的 8.3 短路径，或仅该账户可访问的 `C:\Users\Public\Cueaxis-<SID>\models\speech`) |

本地翻译模型保存在 `%APPDATA%\Cueaxis\models\translation`。以上是 Windows 默认路径，便携模式会更改用户数据文件夹。

设置中的诊断信息复制不包含 API 密钥、路径或字幕内容。打开错误日志位置的按钮会显示实际保存位置，包括便携模式的路径。尚无日志时只打开文件夹，不创建空文件。分享原始日志前，请检查其中是否含有私人路径或内容。

API 密钥在可用时使用操作系统安全存储 (见上方 Linux 密钥环提示)。请勿将配置文件提交到 Git 或打包到发行文件中。任务历史为可选(在设置中开关),最多保留200条。

### 便携数据布局

默认情况下，模型、缓存和设置位于 `%APPDATA%`(系统 SSD)。若想全部放在 U 盘/外置驱动器上，请在可执行文件旁创建 `portable-data/` 文件夹(或设置 `WHISPER_PORTABLE_DATA` 环境变量为文件夹路径)，应用就会把 `userData` 重定向到那里。

### 卸载与清理

Cueaxis 没有安装程序：要删除应用，删除解压出来的文件夹即可。模型、设置、历史和日志不在那个文件夹里，而是在应用数据文件夹中。默认是 `%APPDATA%\Cueaxis`；如果 `Cueaxis.exe` 旁边有 `portable-data` 文件夹，则使用该文件夹。**设置 → 关于 → 应用数据位置**会显示实际路径、占用空间和**打开文件夹**按钮。删除应用文件夹后模型仍会保留；如需彻底删除，请把应用数据文件夹也删掉。用户名含非 ASCII 字符的 Windows 账户，语音识别模型可能位于单独的文件夹（见上表），同一行也会显示该位置。

## 贡献

提交贡献前请阅读[贡献者条款](../CONTRIBUTING.md#contributor-terms)。

欢迎 Pull Request。分支命名、提交规范、手动测试清单、whisper.cpp 手动构建见
[CONTRIBUTING.md](../CONTRIBUTING.md)。添加界面语言或翻译目标请参阅
[翻译指南](./TRANSLATION.md)。

[`locales/*.json`](../locales/) 中的界面翻译由维护者负责。

## 贡献者

感谢所有让 Cueaxis 变得更好的人。

<a href="https://github.com/Blue-B"><img src="https://github.com/Blue-B.png?size=80" width="80" alt="Blue-B" title="Blue-B" /></a>
<a href="https://github.com/matbgn"><img src="https://github.com/matbgn.png?size=80" width="80" alt="matbgn" title="matbgn" /></a>
<a href="https://github.com/AtillaTahak" title="AtillaTahak"><img src="https://github.com/AtillaTahak.png?size=80" width="80" alt="AtillaTahak" /></a>

## 支持

如果本项目为你节省了时间，直接支持有助于修复 bug、提升模型可靠性和增加新的翻译选项。

[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-GitHub-EA4AAA?style=for-the-badge&logo=github-sponsors&logoColor=white)](https://github.com/sponsors/Blue-B) [![Buy Me A Coffee](https://img.shields.io/badge/Buy_Me_A_Coffee-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000)](https://buymeacoffee.com/beckycode7h) [![PayPal](https://img.shields.io/badge/Donate-PayPal-00457C?style=for-the-badge&logo=paypal&logoColor=white)](https://www.paypal.com/ncp/payment/ZEWFKDX595ESJ)

## 致谢

- whisper.cpp: Georgi Gerganov [ggml-org/whisper.cpp](https://github.com/ggml-org/whisper.cpp)
- Hy-MT3: Tencent [Tencent-Hunyuan/Hy-MT3](https://github.com/Tencent-Hunyuan/Hy-MT3); Hy-MT3 7B Q4/Q6 量化: [Xylolabs](https://huggingface.co/Xylolabs/Hy-MT3-7B-GGUF)
- FFmpeg: [ffmpeg.org](https://ffmpeg.org/)
- Faster-Whisper-XXL: [Purfview/whisper-standalone-win](https://github.com/Purfview/whisper-standalone-win)
- Silero VAD、`deepl-node`、`node-llama-cpp`、`axios` 等 npm 依赖

捆绑/下载组件的完整列表及许可请参阅 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。

## 许可证

Copyright (C) 2024-2026 Blue-B。以 GNU GPL v3.0 或更高版本发布([LICENSE](../LICENSE))。外部 API 与服务(DeepL、OpenAI、Gemini 等)需遵守各自条款。
