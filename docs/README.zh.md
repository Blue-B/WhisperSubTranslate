# Cueaxis

> Cueaxis 在 2.6.0 之前名为 **WhisperSubTranslate**。设置、模型和历史记录会保留：首次启动时，数据文件夹会自动从 `%APPDATA%\WhisperSubTranslate` 移到 `%APPDATA%\Cueaxis`。

[English](../README.md) | [한국어](./README.ko.md) | [日本語](./README.ja.md) | 中文 | [Polski](./README.pl.md)

在电脑上将视频或音频转写为 SRT 字幕。语音识别可用 Whisper，Windows 上还可选 Cohere Transcribe 2。你可以只保存原文，也可以用 Hy-MT3 离线翻译或使用在线翻译服务。

[快速开始](#快速开始) | [下载大小](#下载大小) | [语音识别模型](#语音识别模型) | [翻译引擎](#翻译引擎) | [更新日志](CHANGELOG.md)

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
- 支持 MP4、MKV、WebM 等视频和 MP3、M4A、FLAC、WAV 等音频，也可翻译已有的 SRT 字幕。
- 下载模型后用 Hy-MT3 离线翻译，或按需使用自己的密钥调用在线引擎。
- Windows 上可恢复漏识别的语音，包括轻声和音乐中的讲话。
- 在 Windows x64 的 **设置 → 语音转写** 中，可以开启说话人切换标记。说话人变化时行首会加上 `-`，不显示姓名。此实验功能首次开启时需下载约 276 MB。
- 自然拆分字幕；韩语、日语和中文字幕去掉末尾句号(保留省略号、`?` 和 `!`)。
- 自动下载模型、任务队列、实时进度、本地历史。
- 同步修复模型、自动更新、可选的匿名使用统计。

## 快速开始

### 用户

**[下载最新版 Windows x64 ZIP（约 0.26 GB）](https://github.com/Blue-B/Cueaxis/releases/latest)**

在发布页的 Assets 中选择 `Cueaxis-v<版本>-win-x64.zip`，不要下载源代码。将整个 ZIP 解压到新文件夹，运行其中的 `Cueaxis.exe`。无需另装 Python 或 CUDA Toolkit。配有 NVIDIA 显卡的电脑首次启动时会在后台下载并校验 GPU 加速包，之后无需重复下载。Linux 用户请按下方说明从源码运行。

1. 首次启动时，应用会根据电脑配置推荐语音识别模型和离线翻译模型，你也可以更换模型。选择 **稍后下载** 后，翻译会保持关闭，直到你选择翻译引擎。任务需要尚未安装的模型时，应用会先询问是否下载。
2. 拖入视频或音频，或点击 **选择文件**。将 **转写语言** 保持为 **自动**，或指定音频中的语言。
3. 在右侧 **引擎** 中点击 **语音识别** 或 **翻译** 即可切换模型。如果列表只显示已安装的模型，请从 **已安装** 切换到 **全部**。在 **模型** 页面可以下载或删除模型。
4. 只要原文字幕时，选择 **引擎 → 翻译 → 不翻译**。需要翻译时，先选翻译引擎，再在 **翻译成** 中选择一种或多种语言。
5. 点击 **生成字幕**。完成后，在 **输出** 中点击 **在文件夹中显示** 查看 `.srt` 文件。

已有 SRT 文件时，直接添加文件并选择翻译引擎和目标语言即可，不需要语音识别模型。关闭翻译时会跳过 SRT 文件。

#### 输出文件名

视频和音频使用相同的命名规则。不翻译时生成 `video.srt`。翻译时，列表中勾选的第一个语言对应 `video.srt`。例如，将英语音频翻译成中文和法语时，中文字幕为 `video.srt`，法语字幕为 `video.fr.srt`，英语原文为 `video.en.srt`。如果原文语言未知或也在目标语言中，原文仍为 `video.srt`，所有译文都加语言代码。将已有的 `movie.en.srt` 翻译成中文会生成 `movie.zh.srt`。

翻译时默认勾选 **同时保存原文字幕**。如果取消勾选，只有在所有语言都翻译成功后，应用才会删除本次生成的原文字幕。手动添加的 SRT 文件不会被删除。

默认保存在原文件所在的文件夹中，遇到同名文件时会另存为新文件。可在 **设置 → 输出与下载** 中更改保存位置，或选择跳过、覆盖已有文件。

#### 下载大小

不必下载所有模型。生成原文字幕只需一个语音识别模型，离线翻译再选一个 Hy-MT3 模型即可。下表为下载大小的估算值（十进制），不是运行时的内存占用。还需为解压后的应用和临时文件预留空间。

| 应用和可选组件                |    大小 |
| ----------------------------- | ------: |
| Windows x64 ZIP (2.6.0)       | 0.26 GB |
| NVIDIA GPU 加速包(仅下载一次) | 0.97 GB |
| 说话人切换标记 (Windows x64)  |  276 MB |

将设备设为自动时，应用会先尝试 GPU 加速。下载 NVIDIA 加速包期间，Whisper 和本地翻译仍可使用 Vulkan 或 CPU。

| 语音识别                                            |    大小 |
| --------------------------------------------------- | ------: |
| Whisper tiny                                        | 77.7 MB |
| Whisper base                                        |  148 MB |
| Whisper small                                       |  488 MB |
| Whisper medium                                      | 1.53 GB |
| Whisper large-v3-turbo                              | 1.62 GB |
| Whisper large-v3                                    | 3.10 GB |
| Cohere Transcribe 2 Nano                            |  339 MB |
| Cohere Transcribe 2                                 | 1.52 GB |
| CrispASR (两个 Cohere 模型共用)                     |   38 MB |
| Faster-Whisper-XXL + Whisper large-v2 (精确 / 轻量) | 4.51 GB |

**仅限 Windows:** Cohere Transcribe 2 / Nano (CrispASR), 同步专用 (Faster-Whisper-XXL).

| 离线翻译           |     大小 |
| ------------------ | -------: |
| Hy-MT3 1.8B Q4     |  1.35 GB |
| Hy-MT3 1.8B Q8     |  1.91 GB |
| Hy-MT3 7B Q4       |  4.62 GB |
| Hy-MT3 7B Q6       |  6.16 GB |
| Hy-MT3 7B Q8       |  8.73 GB |
| Hy-MT3 30B-A3B IQ2 | 13.08 GB |
| Hy-MT3 30B-A3B Q4  | 19.50 GB |
| Hy-MT3 30B-A3B Q8  | 32.79 GB |

[语音识别模型](#语音识别模型) | [翻译引擎](#翻译引擎) | [便携数据布局](#便携数据布局)

### 开发者

```bash
npm ci
npm start
```

- Node.js 22.12.0 或更高版本 (参见 `package.json` 中的 `engines`)，使用仓库中的锁文件
- 安装依赖时也会准备 whisper.cpp (Windows 为 CUDA 和 Vulkan 版本)，请预留数 GB 以上的磁盘空间
- FFmpeg 随 npm 依赖安装，语音识别模型按需下载。

应用代码位于 `src/main/` (Electron 主进程和服务)、`src/preload/` (渲染器桥接)、`src/renderer/` (UI)和 `src/shared/` (共享 IPC 通道)。

### Linux

```bash
sudo apt install cmake build-essential git ffmpeg   # Ubuntu/Debian
npm ci
npm start
```

如需 CUDA 加速，请在 `npm ci` 前安装 NVIDIA CUDA Toolkit。whisper.cpp 的手动构建步骤见 [CONTRIBUTING.md](../CONTRIBUTING.md)。

- **Linux 密钥环**: API 密钥通过 Electron safeStorage (libsecret) 保存。没有密钥环守护进程时(无头 SSH 会话、最小桌面/WM)，保存会回退到使用硬编码密钥的旧版 AES，应用会记录明确的安全警告，并将该保存标记为 `insecure`。这种存储方式**并不安全**。请安装 `gnome-keyring`，或在运行密钥环的桌面会话中使用应用，以启用安全存储。

### Windows 构建

```bash
npm run build-win -- --publish never   # 产物输出到 dist2/
```

请在 Windows 上构建，以正常安装 Windows 依赖项。从 Linux 交叉构建时，npm 可能省略仅限 Windows 的可选包。构建工作区必须包含锁文件固定版本的 `@node-llama-cpp/win-x64`、`win-x64-cuda`、`win-x64-cuda-ext` 和 `win-x64-vulkan` 包，包括各自的 JS/JSON 元数据和原生二进制文件。仅构建成功并不能证明本地翻译后端能在 Windows 上加载。

## 语音识别模型

### Whisper (whisper.cpp)

Whisper 通过 whisper.cpp 运行，根据构建版本和硬件使用 CUDA、Vulkan 或 CPU。首次设置时，扣除桌面预留的 1 GB 后，如果专用显存还剩至少 2 GB，应用会推荐 `large-v3-turbo`。否则推荐 `small`，若内存也不足 8 GB 则推荐 `base`。

| 模型                   | 下载大小 | 建议显存 | 速度 | 备注                           |
| ---------------------- | -------- | -------- | ---- | ------------------------------ |
| Whisper tiny           | 77.7 MB  | 1 GB     | 最快 | 基础                           |
| Whisper base           | 148 MB   | 1 GB     | 快   | 良好                           |
| Whisper small          | 488 MB   | 1 GB     | 中等 | 更好                           |
| Whisper medium         | 1.53 GB  | 2 GB     | 中等 | 优秀                           |
| Whisper large-v3-turbo | 1.62 GB  | 2 GB     | 快   | 综合最均衡                     |
| Whisper large-v3       | 3.10 GB  | 4 GB     | 慢   | 比 large-v3-turbo 慢，但更准确 |

### Cohere Transcribe 2 (仅限 Windows)

两个模型都支持[14 种语言](#语言支持)。两个模型共用 CrispASR 引擎（38 MB，只下载一次）。自动模式下先尝试 Vulkan，失败后改用 CPU。选择 Cohere 时，抑制重复或虚构字幕的选项会变灰。

| 模型                     | 下载大小 | 建议显存 | 速度 | 备注               |
| ------------------------ | -------- | -------- | ---- | ------------------ |
| Cohere Transcribe 2 Nano | 339 MB   | 1 GB     | 很快 | 适合内存较小的电脑 |
| Cohere Transcribe 2      | 1.52 GB  | 3 GB     | 快   | 适合轻声对白       |

### 同步专用 / Faster-Whisper-XXL (仅限 Windows)

字幕时间偏移时，可以用同步专用模型重新转写。精确和轻量模式共用 Faster-Whisper-XXL 引擎（1.42 GB）和 Whisper large-v2 模型（3.09 GB）。轻量模式占用的显存更少，在 CPU 上两者都使用 int8。

| 模型                    | 下载大小 | 建议显存 | 速度 | 备注               |
| ----------------------- | -------- | -------- | ---- | ------------------ |
| Whisper large-v2 (精确) | 4.51 GB  | 4.5 GB   | 慢   | 首次下载含引擎     |
| Whisper large-v2 (轻量) | 共用     | 3 GB     | 慢   | 与精确模式共用文件 |

同步引擎仅支持 CUDA 和 CPU。无法使用 CUDA 的电脑和 RTX 50 系列显卡会使用 CPU。要在 RTX 50 系列上用 GPU 转写，请选 Whisper `large-v3-turbo`。

大小和内存需求均为估计值。实际 RAM/显存占用取决于后端、模型及设置，下载大小不等于运行时内存占用。

## 翻译引擎

Hy-MT3 在本机翻译，可参考相邻字幕的上下文。首次设置时，应用会根据显存推荐合适的模型，范围从 1.8B Q4 到 30B-A3B Q8。原来使用 Hy-MT2 的用户会自动迁移到对应的 Hy-MT3 设置，首次使用时下载新模型。下表也列出了在线翻译服务。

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

如果电脑内存或显存可能不足，应用会在下载前提示。安装前会核对文件大小和 SHA-256。文件没有变化时，重启应用后仍可复用验证结果。下载失败不会替换已安装的模型。如果已安装的模型未通过哈希校验，应用会删除该文件，下次使用时重新下载。

本地翻译独立于语音识别，按可用性选择 CUDA、Vulkan、Metal 或 CPU。其他 GPU 任务可能使其变慢。模型只有部分载入 GPU 且响应超时时，可能转用 CPU，直到重启应用。

默认的**逐条翻译**也可以使用 GPU。**自动调整**是需要主动启用的实验功能，在模型完全加载到 CUDA GPU 且内存充足时调整并行处理。它可能更慢，尤其是短任务。遇到问题时请选择逐条翻译。出现可恢复的并行准备错误或内存不足时，会提示在同一 GPU 上逐条重试，并将原因写入 `errors.log`。这与设备自动选择时的 CPU 重试不同，也不保证重试成功。

### 翻译质量 (离线引擎)

本地引擎为 Tencent Hy-MT3(默认 1.8B，可选 7B、30B-A3B)。Tencent 的 [Hy-MT3 报告](https://arxiv.org/abs/2611.27673) 给出了标准机器翻译基准上的结果；这些是模型本身的结果，并非对 Cueaxis 应用的测量。

![Tencent Hy-MT3 官方基准结果](../assets/hy-mt3-benchmark.zh.png)

来源：[Tencent 官方 Hy-MT3 报告表2和表3](https://arxiv.org/html/2611.27673v2#S3.T2)。数值衡量模型本身，并非应用的重新测试结果。

MyMemory 有每日限额，较长任务可考虑其他引擎。

## 语言支持

- 界面: 韩语、英语、日语、中文、波兰语
- 可翻译成的 15 种语言: ko, en, ja, zh, es, fr, de, it, pt, ru, hu, ar, pl, tr, fa
- Whisper 可以自动检测语言。手动可选的 14 种语言包括乌克兰语（`uk`），自动检测还支持列表以外的语言。
- Cohere Transcribe 2 和 Nano 支持的 14 种语音语言: 韩语、英语、日语、中文、越南语、阿拉伯语、法语、德语、西班牙语、葡萄牙语、意大利语、荷兰语、希腊语、波兰语

识别希腊语、荷兰语或越南语时，请将 **转写语言** 设为 **自动**。识别这 14 种语言以外的语言请用 Whisper。

## 数据存储

设置、模型文件、日志和任务历史保存在本地。在线翻译会将字幕文本发送给所选服务，本地 Hy-MT 翻译则不会。

**更新和匿名使用统计(2.6.0)。** 应用启动时检查更新。**发送匿名使用统计**开启时(默认)，每天(UTC)首次成功的检查会只向项目更新服务器发送以下内容：应用版本、界面语言、随机安装 ID、显卡类别(`nvidia`、`amd`、`intel`、`none`)以及 NVIDIA 显卡按档位向下取整的显存(例如 6GB、8GB)、使用的语音识别模型 ID、翻译方式(`local`、`deepl`、`openai`、`gemini`、`claude`、`custom`、`mymemory`、`none`)和本地翻译模型 ID、自上次以来成功的任务数，以及各短错误代码的失败次数。当天后续检查或服务器不可用时，不带 ID 直接从 GitHub 检查。不发送文件名、路径、字幕、API 密钥、云端模型名称或提示词。在**设置 → 更新与隐私**中关闭后，不带 ID 直接从 GitHub 检查。**自动下载更新**(Windows 便携版默认开启)会在空闲时下载并验证 SHA-256，重启时替换应用文件夹，保留用户数据。旧版 2.5.2 需要手动更新。

**错误报告(2.6.0)。** 任务失败后可以点击 **报告问题**。应用会先原样显示将要分享的内容：应用版本、系统、CPU、GPU/显存、内存、所用的引擎、模型和设备、错误代码与原因，以及最近 200 行日志（文件名、文件夹路径和字幕文字已替换为 `<file>`、`<path>`、`<text>`）。只有点击 **发送给开发者** 才会发送（每次一份，每天最多 10 份）；也可以复制内容或打开已预填的 GitHub Issue。每份报告都会附带随机安装 ID，它与每日使用统计用的是同一个 ID，因此报告可以与该安装的使用记录关联。服务器会保留报告 30 天；为了限制发送次数，只保存网络地址的加盐哈希(而不是地址本身)，保存两天。设置 > 关于中的复制诊断信息使用同样的遮盖方式。

| 数据            | 位置                                                                        |
| --------------- | --------------------------------------------------------------------------- |
| 设置与 API 密钥 | `%APPDATA%\Cueaxis\translation-config-safe.json`                            |
| 任务历史        | `%APPDATA%\Cueaxis\history.json` (最多200条)                                |
| 错误日志        | `%APPDATA%\Cueaxis\logs\errors.log`                                         |
| 语音识别模型    | `%APPDATA%\Cueaxis\models\speech` (`whisper`, `cohere`, `sync`, `speakers`) |

如果 Windows 用户名含有中文等非 ASCII 字符，部分 Whisper 和说话人切换检测文件可能保存在单独的目录中: `C:\Users\Public\Cueaxis-<SID>\models\speech`

本地翻译模型保存在 `%APPDATA%\Cueaxis\models\translation`。以上是 Windows 默认路径，便携模式会更改用户数据文件夹。

设置中的诊断信息复制不包含 API 密钥、路径或字幕内容。打开错误日志位置的按钮会显示实际保存位置，包括便携模式的路径。尚无日志时只打开文件夹，不创建空文件。分享原始日志前，请检查其中是否含有私人路径或内容。

API 密钥在可用时使用操作系统安全存储 (见上方 Linux 密钥环提示)。请勿将配置文件提交到 Git 或打包到发行文件中。任务历史为可选(在设置中开关),最多保留200条。

### 便携数据布局

Windows 默认将设置、历史记录和模型保存在 `%APPDATA%\Cueaxis`。要随应用一起携带这些数据，请在启动前在 `Cueaxis.exe` 旁创建 `portable-data/` 文件夹。若设置了环境变量 `WHISPER_PORTABLE_DATA`，其路径优先。

### 卸载与清理

删除前请在 **设置 → 关于 → 应用数据位置** 查看保存路径。**如果使用 `portable-data/`，请先备份。删除应用文件夹也会删除其中的数据。** 退出 Cueaxis 后删除解压出来的文件夹即可卸载。保存在其他位置的数据会保留。如需一并清除，请核对应用显示的路径，包括可能单独存放的语音模型文件夹。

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
- Cohere Transcribe 2 / Nano: [CrispASR](https://github.com/CrispStrobe/CrispASR), [GGUF 2B](https://huggingface.co/cstr/cohere-transcribe-2.0-GGUF), [GGUF Nano](https://huggingface.co/cstr/cohere-transcribe-2.0-nano-GGUF)
- Faster-Whisper-XXL: [Purfview/whisper-standalone-win](https://github.com/Purfview/whisper-standalone-win)
- Silero VAD、`deepl-node`、`node-llama-cpp`、`axios` 等 npm 依赖

捆绑/下载组件的完整列表及许可请参阅 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。

## 许可证

Copyright (C) 2024-2026 Blue-B。以 GNU GPL v3.0 或更高版本发布([LICENSE](../LICENSE))。外部 API 与服务(DeepL、OpenAI、Gemini 等)需遵守各自条款。
