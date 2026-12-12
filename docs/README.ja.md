# Cueaxis

> Cueaxis は 2.6.0 まで **WhisperSubTranslate** という名前でした。設定、モデル、履歴はそのまま引き継がれます。初回起動時にデータフォルダーが `%APPDATA%\WhisperSubTranslate` から `%APPDATA%\Cueaxis` へ自動で移動します。

[English](../README.md) | [한국어](./README.ko.md) | 日本語 | [中文](./README.zh.md) | [Polski](./README.pl.md)

動画や音声を PC 上で文字起こしし、SRT 字幕を作成します。音声認識には Whisper を使い、Windows では Cohere Transcribe 2 も選べます。原文のまま保存するほか、Hy-MT3 でオフライン翻訳したり、オンライン翻訳サービスを使ったりできます。

[はじめに](#はじめに) | [ダウンロード容量](#ダウンロード容量) | [音声認識モデル](#音声認識モデル) | [翻訳エンジン](#翻訳エンジン) | [変更履歴](CHANGELOG.md)

> このアプリは動画の音声から新しい字幕を作成します(音声認識)。埋め込み字幕トラックの抽出や画面文字の読み取り(OCR)は行いません。

## プレビュー

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/hero/hero-dark.png">
    <img src="../assets/hero/hero.png" alt="Cueaxis メイン画面" width="100%">
  </picture>
</p>

## 主な機能

- 動画・音声のローカル音声認識。アカウントもメディアのアップロードも不要。
- MP4、MKV、WebM などの動画や MP3、M4A、FLAC、WAV などの音声に対応。既存の SRT も翻訳できます。
- モデル取得後は Hy-MT3 でオフライン翻訳。オンラインエンジンでは必要に応じて自分のキーを使用。
- Windows では小さな声や音楽に埋もれた声など、認識から漏れた発話を再処理。
- Windows x64 の **設定 → 文字起こし** では、話者が変わると字幕の先頭に `-` を付けられます。話者名は表示しません。初回に約 276 MB をダウンロードする実験的な機能です。
- 自然な字幕分割。韓国語・日本語・中国語の字幕末尾の句点を省略(三点リーダー、`?`、`!` は維持)。
- モデル自動ダウンロード、キュー、リアルタイム進捗、ローカル履歴。
- 同期補正モデル、自動更新、任意の匿名利用統計。

## はじめに

### ユーザー

**[最新版の Windows x64 ZIP をダウンロード (約 0.26 GB)](https://github.com/Blue-B/Cueaxis/releases/latest)**

リリースの Assets からソースコードではなく `Cueaxis-v<バージョン>-win-x64.zip` を選びます。新しいフォルダーにすべて展開し、中の `Cueaxis.exe` を実行します。Python や CUDA Toolkit のインストールは不要です。NVIDIA 搭載機では初回に GPU 高速化パックをバックグラウンドでダウンロードし、検証します。Linux では下記の手順でソースから実行してください。

1. 初回設定では PC に合った音声認識モデルとオフライン翻訳モデルが提案され、別のモデルにも変更できます。**あとでダウンロード** を選ぶと、翻訳は翻訳エンジンを選ぶまでオフです。必要なモデルがなければ、ダウンロード前に確認が出ます。
2. 動画や音声をドロップするか、**ファイルを選ぶ** で追加します。**文字起こしの言語** は **自動** のままにするか、音声の言語を選びます。
3. 右側の **エンジン** で **音声認識** または **翻訳** をクリックしてモデルを選びます。候補が少ない場合は **インストール済み** から **すべて** に切り替えてください。ダウンロードと削除は **モデル** で行います。
4. 原文だけなら **エンジン → 翻訳 → 翻訳しない** を選びます。翻訳する場合は翻訳エンジンを選び、**翻訳先の言語** で言語を一つ以上選びます。
5. **字幕を作成** をクリックします。完了後、**出力** の **フォルダーで表示** から `.srt` ファイルを確認できます。

SRT ファイルを追加して翻訳エンジンと翻訳先を選べば、音声認識モデルなしで翻訳できます。翻訳をオフにすると SRT はスキップされます。

#### 出力ファイル名

動画と音声で命名規則は同じです。翻訳なしなら `video.srt` です。翻訳すると、一覧でチェックした言語のうち一番上の言語が `video.srt` になります。英語から日本語と中国語に翻訳すると、日本語は `video.srt`、中国語は `video.zh.srt`、原文は `video.en.srt` になります。原文の言語が不明な場合や翻訳先にも含まれる場合は、原文が `video.srt` のままで、全翻訳に言語コードが付きます。既存の `movie.en.srt` を日本語に翻訳すると `movie.ja.srt` ができます。

翻訳時は **原文の字幕も保存** が初期設定でオンです。オフにすると、すべての翻訳が成功した場合に限り、アプリが作成した原文字幕を削除します。追加した SRT は削除しません。

既定では入力と同じフォルダーに保存し、同名ファイルがあれば別名で保存します。**設定 → 出力とダウンロード** で保存先を変更したり、既存ファイルをスキップまたは上書きしたりできます。

#### ダウンロード容量

すべてのモデルをダウンロードする必要はありません。原文字幕には音声認識モデルを一つ、オフライン翻訳にはさらに Hy-MT3 を一つ選びます。以下はメモリ使用量ではなく、ダウンロード容量の目安です (10 進単位)。展開後のアプリと一時ファイル用の空き容量も必要です。

| アプリとオプション                             |    容量 |
| ---------------------------------------------- | ------: |
| Windows x64 ZIP (2.6.0)                        | 0.26 GB |
| NVIDIA GPU アクセラレーションパック (初回のみ) | 0.97 GB |
| 話者交代の表示 (Windows x64)                   |  276 MB |

デバイスの自動設定では GPU を優先します。NVIDIA 高速化パックのダウンロード中も、Whisper とローカル翻訳は Vulkan または CPU で実行できます。

| 音声認識                                              |    容量 |
| ----------------------------------------------------- | ------: |
| Whisper tiny                                          | 77.7 MB |
| Whisper base                                          |  148 MB |
| Whisper small                                         |  488 MB |
| Whisper medium                                        | 1.53 GB |
| Whisper large-v3-turbo                                | 1.62 GB |
| Whisper large-v3                                      | 3.10 GB |
| Cohere Transcribe 2 Nano                              |  339 MB |
| Cohere Transcribe 2                                   | 1.52 GB |
| CrispASR (Cohere 両モデル共通)                        |   38 MB |
| Faster-Whisper-XXL + Whisper large-v2 (精密 / ライト) | 4.51 GB |

**Windows のみ:** Cohere Transcribe 2 / Nano (CrispASR), 同期特化 (Faster-Whisper-XXL).

| オフライン翻訳     |     容量 |
| ------------------ | -------: |
| Hy-MT3 1.8B Q4     |  1.35 GB |
| Hy-MT3 1.8B Q8     |  1.91 GB |
| Hy-MT3 7B Q4       |  4.62 GB |
| Hy-MT3 7B Q6       |  6.16 GB |
| Hy-MT3 7B Q8       |  8.73 GB |
| Hy-MT3 30B-A3B IQ2 | 13.08 GB |
| Hy-MT3 30B-A3B Q4  | 19.50 GB |
| Hy-MT3 30B-A3B Q8  | 32.79 GB |

[音声認識モデル](#音声認識モデル) | [翻訳エンジン](#翻訳エンジン) | [ポータブルデータレイアウト](#ポータブルデータレイアウト)

### 開発者

```bash
npm ci
npm start
```

- Node.js 22.12.0 以上 (`package.json` の `engines` を参照)。リポジトリのロックファイルを使用します
- 依存関係のインストール時に whisper.cpp も用意されます (Windows は CUDA と Vulkan ビルド)。数 GB 以上の空き容量を確保してください
- FFmpeg は npm でインストールされます。音声認識モデルは必要なときにダウンロードします。

アプリケーションコードは `src/main/` (Electron のメインプロセスとサービス)、`src/preload/` (レンダラーブリッジ)、`src/renderer/` (UI)、`src/shared/` (共有 IPC チャンネル)で構成されています。

### Linux

```bash
sudo apt install cmake build-essential git ffmpeg   # Ubuntu/Debian
npm ci
npm start
```

CUDA 高速化が必要な場合は `npm ci` の前に NVIDIA CUDA Toolkit を入れてください。whisper.cpp の手動ビルド手順は [CONTRIBUTING.md](../CONTRIBUTING.md) にあります。

- **Linux キーリング**: API キーは Electron safeStorage (libsecret) で保存されます。キーリングデーモンがない環境(ヘッドレス SSH セッション、最小構成のデスクトップ/WM)では、ハードコードされたキーを使う従来の AES 方式にフォールバックし、アプリは明示的なセキュリティ警告を記録して保存を `insecure` と表示します。この保存方式は **安全ではありません**。安全な保存を有効にするには `gnome-keyring` をインストールするか、キーリングが動作するデスクトップセッションで実行してください。

### Windows ビルド

```bash
npm run build-win -- --publish never   # 成果物は dist2/ に出力されます
```

通常の Windows 依存関係をインストールするには Windows 上でビルドしてください。Linux からクロスビルドすると、npm が Windows 専用の optional パッケージを省略する場合があります。ビルドワークスペースには、ロックファイルで固定された `@node-llama-cpp/win-x64`、`win-x64-cuda`、`win-x64-cuda-ext`、`win-x64-vulkan` の各パッケージと、その JS/JSON メタデータおよびネイティブバイナリがすべて必要です。ビルドが成功しただけでは、ローカル翻訳のバックエンドが Windows で読み込めることを確認できません。

## 音声認識モデル

### Whisper (whisper.cpp)

Whisper は whisper.cpp で動作します。ビルドと環境に応じて CUDA、Vulkan または CPU を使います。初回設定では画面表示用に 1 GB を引いた専用 VRAM が 2 GB 以上なら `large-v3-turbo` を推奨します。それ以外は `small`、さらに RAM が 8 GB 未満なら `base` を推奨します。

| モデル                 | ダウンロード | 推奨 VRAM | 速度 | 備考                                |
| ---------------------- | ------------ | --------- | ---- | ----------------------------------- |
| Whisper tiny           | 77.7 MB      | 1 GB      | 最速 | 基本                                |
| Whisper base           | 148 MB       | 1 GB      | 高速 | 良好                                |
| Whisper small          | 488 MB       | 1 GB      | 中速 | より良い                            |
| Whisper medium         | 1.53 GB      | 2 GB      | 中速 | 優秀                                |
| Whisper large-v3-turbo | 1.62 GB      | 2 GB      | 高速 | 総合的に最も無難                    |
| Whisper large-v3       | 3.10 GB      | 4 GB      | 低速 | large-v3-turbo より遅いが、より正確 |

### Cohere Transcribe 2 (Windows のみ)

どちらも[14 言語](#言語サポート)に対応します。どちらも CrispASR エンジン (初回のみ 38 MB) を使います。自動設定では Vulkan を試し、動作しない場合は CPU に切り替えます。Cohere では繰り返しや誤生成を抑える設定は無効です。

| モデル                   | ダウンロード | 推奨 VRAM | 速度       | 備考                   |
| ------------------------ | ------------ | --------- | ---------- | ---------------------- |
| Cohere Transcribe 2 Nano | 339 MB       | 1 GB      | 非常に高速 | メモリの少ない PC 向け |
| Cohere Transcribe 2      | 1.52 GB      | 3 GB      | 高速       | 小さな声に             |

### 同期特化 / Faster-Whisper-XXL (Windows のみ)

字幕のタイミングがずれる場合は同期特化モデルで文字起こしをやり直せます。精密とライトは Faster-Whisper-XXL エンジン (1.42 GB) と Whisper large-v2 モデル (3.09 GB) を共有します。ライトは VRAM の使用量を抑えます。CPU では両方とも int8 で動作します。

| モデル                    | ダウンロード | 推奨 VRAM | 速度 | 備考                 |
| ------------------------- | ------------ | --------- | ---- | -------------------- |
| Whisper large-v2 (精密)   | 4.51 GB      | 4.5 GB    | 低速 | 初回はエンジン込み   |
| Whisper large-v2 (ライト) | 共用         | 3 GB      | 低速 | 精密とファイルを共有 |

同期エンジンは CUDA と CPU のみに対応します。CUDA が使えない環境や RTX 50 シリーズでは CPU で実行します。RTX 50 で GPU を使うには Whisper `large-v3-turbo` を選んでください。

サイズと必要メモリは目安です。実際の RAM/VRAM 使用量はバックエンド、モデル、設定によって異なり、ダウンロードサイズとは一致しません。

## 翻訳エンジン

Hy-MT3 は前後の字幕も参考にして PC 上で翻訳します。初回設定では VRAM に応じて 1.8B Q4 から 30B-A3B Q8 までのモデルを提案します。以前 Hy-MT2 を使っていた場合、設定は Hy-MT3 に移行し、初回使用時に新しいモデルをダウンロードします。オンライン翻訳サービスも以下の表に記載しています。

備考の VRAM・RAM は推奨値です。ダウンロード容量と実行時のメモリ使用量は異なります。

| エンジン                         | オフライン | API キー | 費用         | 備考                                                                                       |
| -------------------------------- | :--------: | :------: | ------------ | ------------------------------------------------------------------------------------------ |
| Hy-MT3 1.8B Q4 (ローカル、既定)  |    はい    |   不要   | 無料         | 約1.35GB、VRAM 2GB / RAM 4GB、オンデバイス                                                 |
| Hy-MT3 1.8B Q8 (ローカル)        |    はい    |   不要   | 無料         | 約1.91GB、VRAM 4GB / RAM 4GB、高精度                                                       |
| Hy-MT3 7B Q4 (ローカル)          |    はい    |   不要   | 無料         | 約4.62GB、VRAM 6GB / RAM 8GB、6 GB グラフィックカード向け                                  |
| Hy-MT3 7B Q6 (ローカル)          |    はい    |   不要   | 無料         | 約6.16GB、VRAM 8GB / RAM 12GB、8 GB 以上のグラフィックカード向け                           |
| Hy-MT3 7B Q8 (ローカル)          |    はい    |   不要   | 無料         | 約8.73GB、VRAM 12GB / RAM 16GB、12 GB 以上のグラフィックカード向け                         |
| Hy-MT3 30B-A3B IQ2 (ローカル)    |    はい    |   不要   | 無料         | 約13.1GB、VRAM 16GB / RAM 16GB、最大のモデル                                               |
| Hy-MT3 30B-A3B Q4 (ローカル)     |    はい    |   不要   | 無料         | 約19.5GB、VRAM 24GB / RAM 32GB (Mac: メモリ32GB)                                           |
| Hy-MT3 30B-A3B Q8 (ローカル)     |    はい    |   不要   | 無料         | 約32.8GB、VRAM 36GB / RAM 48GB、元のモデルとほぼ同じ品質                                   |
| MyMemory                         |   いいえ   |   不要   | 無料         | 1 日の利用上限あり                                                                         |
| DeepL                            |   いいえ   |   必要   | プランによる | アカウントの現在の API 上限を確認                                                          |
| OpenAI (モデル設定可能)          |   いいえ   |   必要   | 有料         | 設定でモデルを選択または直接入力                                                           |
| Gemini (モデル設定可能)          |   いいえ   |   必要   | モデルによる | アカウントごとの上限あり ([キー取得](https://aistudio.google.com/app/apikey))              |
| Claude (モデル設定可能)          |   いいえ   |   必要   | 有料         | 設定でモデルを選択または直接入力 ([キー取得](https://console.anthropic.com/settings/keys)) |
| カスタム OpenAI 互換プロバイダー |   いいえ   |   必要   | 各種         | 自前エンドポイント (OpenRouter、Ollama、vLLM など)                                         |

ローカル Hy-MT 翻訳は、モデルのダウンロード後は API キーもネットワーク接続も不要で、使用ごとの費用もかかりません。このエンジンを使う場合、字幕テキストは PC の外に出ません。

メモリが足りない可能性がある場合はダウンロード前に警告します。インストール前にファイルサイズと SHA-256 を検証し、変更のないファイルは再起動後も検証結果を再利用できます。ダウンロードに失敗しても既存のモデルは置き換えません。インストール済みモデルがハッシュ検証に失敗した場合は削除し、次回使用時に再ダウンロードします。

ローカル翻訳は音声認識とは別に、利用可能な CUDA・Vulkan・Metal・CPU を選びます。他の GPU 処理で遅くなる場合があります。モデルの一部しか GPU に載らず応答がタイムアウトした場合、再起動まで CPU に切り替わることがあります。

既定の **1件ずつ翻訳** でも GPU を利用できます。**自動調整** は任意で有効にする試験的機能です。モデル全体を CUDA GPU に配置でき、メモリに余裕がある場合に並列処理を調整します。特に短い処理では、かえって遅くなる場合があります。問題があれば 1件ずつ翻訳を選択してください。復旧可能な並列処理の準備エラーやメモリ不足では、同じ GPU で1件ずつ再試行する案内を表示し、原因を `errors.log` に記録します。デバイス自動選択による CPU での再試行とは別で、成功を保証するものではありません。

### 翻訳品質 (オフラインエンジン)

ローカルエンジンは Tencent Hy-MT3 です(既定 1.8B、オプション 7B・30B-A3B)。Tencent の [Hy-MT3 レポート](https://arxiv.org/abs/2611.27673) に標準的な機械翻訳ベンチマークの結果があります。これはモデル自体の結果で、Cueaxis アプリを測定したものではありません。

![Tencent Hy-MT3 公式ベンチマーク結果](../assets/hy-mt3-benchmark.ja.png)

出典: [Tencent 公式 Hy-MT3 レポートの表2・3](https://arxiv.org/html/2611.27673v2#S3.T2)。モデル自体のスコアであり、アプリの再測定ではありません。

MyMemory には日ごとの上限があります。長い処理には別のエンジンも検討してください。

## 言語サポート

- UI: 韓国語、英語、日本語、中国語、ポーランド語
- 翻訳先として選べる15言語: ko, en, ja, zh, es, fr, de, it, pt, ru, hu, ar, pl, tr, fa
- Whisper は言語を自動検出します。手動で選べるのはウクライナ語 (`uk`) を含む 14 言語ですが、自動検出の対象はそれ以外にもあります。
- Cohere Transcribe 2 と Nano の対応言語 (14 言語): 韓国語、英語、日本語、中国語、ベトナム語、アラビア語、フランス語、ドイツ語、スペイン語、ポルトガル語、イタリア語、オランダ語、ギリシャ語、ポーランド語

ギリシャ語、オランダ語、ベトナム語では **文字起こしの言語** を **自動** にしてください。この 14 言語以外は Whisper を使ってください。

## データ保存

設定、モデルファイル、ログ、処理履歴はローカルに保存されます。オンライン翻訳では字幕テキストを選択したサービスに送信しますが、ローカル Hy-MT 翻訳では送信しません。

**更新と匿名利用統計(2.6.0)。** 起動時に更新を確認します。**匿名の利用統計を送信**がオン(既定)の場合、UTC 基準で毎日最初に成功した確認で次の項目だけをプロジェクトの更新サーバーに送ります: アプリのバージョン、表示言語、ランダムなインストール ID、グラフィックカードの種類(`nvidia`、`amd`、`intel`、`none`)と NVIDIA の場合は段階で切り捨てたグラフィックメモリ(例: 6GB、8GB)、使用中の音声認識モデル ID、翻訳方式(`local`、`deepl`、`openai`、`gemini`、`claude`、`custom`、`mymemory`、`none`)とローカル翻訳モデル ID、前回から成功した作業数、短いエラーコードごとの失敗回数。同日の以後の確認やサーバーを利用できない場合は、ID なしで GitHub に直接確認します。ファイル名、パス、字幕、API キー、クラウドモデル名、プロンプトは送りません。**設定 → 更新とプライバシー**でオフにすると、ID なしで GitHub に直接確認します。**アップデートを自動でダウンロード**(Windows ポータブル版では既定でオン)は待機中に更新を取得して SHA-256 を検証し、再起動時にアプリのフォルダーを入れ替えます。ユーザーデータはそのままです。旧 2.5.2 版は手動更新が必要です。

**エラー報告(2.6.0)。** 処理に失敗したら **問題を報告** を押せます。共有される内容は先にそのまま表示されます: アプリのバージョン、OS、CPU、GPU/VRAM、RAM、使用したエンジン・モデル・デバイス、エラーコードと理由、そしてファイル名・フォルダのパス・字幕テキストを `<file>`、`<path>`、`<text>` に置き換えた直近200行のログ。**開発者に送信** を押さない限り何も送られず(1件ずつ、1日最大10件)、内容のコピーや入力済みのGitHub Issueを開くこともできます。報告にはランダムなインストール ID が一緒に送られます。毎日の利用統計と同じ ID なので、そのインストールの利用記録と結び付けられます。サーバーは報告を30日間保管し、送信回数の制限のためにネットワークアドレスそのものではなくソルト付きハッシュだけを2日間保持します。設定 > 情報の診断情報のコピーも同じ方法で伏せ字にします。

| データ          | 場所                                                                        |
| --------------- | --------------------------------------------------------------------------- |
| 設定と API キー | `%APPDATA%\Cueaxis\translation-config-safe.json`                            |
| 処理履歴        | `%APPDATA%\Cueaxis\history.json` (最大200件)                                |
| エラーログ      | `%APPDATA%\Cueaxis\logs\errors.log`                                         |
| 音声認識モデル  | `%APPDATA%\Cueaxis\models\speech` (`whisper`, `cohere`, `sync`, `speakers`) |

Windows のユーザー名に日本語などの非 ASCII 文字がある場合、Whisper や話者交代の表示に使う一部のファイルは別の場所に保存されることがあります: `C:\Users\Public\Cueaxis-<SID>\models\speech`

ローカル翻訳モデルは `%APPDATA%\Cueaxis\models\translation` に保存されます。上記は Windows の既定のパスで、ポータブルモードではユーザーデータフォルダーが変わります。

設定の診断情報コピーには API キー、パス、字幕本文を含みません。エラーログの場所を開くボタンは、ポータブルモードを含めた実際の保存先を表示します。ログがまだない場合は空のファイルを作らず、フォルダーのみを開きます。ログを共有する前に、個人情報を含むパスや内容がないか確認してください。

API キーは利用可能な場合に OS のセキュア保存を使います (上記 Linux キーリングの注意事項を参照)。設定ファイルを Git や配布物に含めないでください。処理履歴は任意で(設定で切替)、最大200件まで保持されます。

### ポータブルデータレイアウト

Windows の既定の保存先は `%APPDATA%\Cueaxis` です。設定、履歴、モデルをアプリと一緒に持ち運ぶには、起動前に `Cueaxis.exe` の隣に `portable-data/` を作成します。環境変数 `WHISPER_PORTABLE_DATA` を設定している場合はそちらが優先されます。

### アンインストールと後片付け

削除前に **設定 → 情報 → アプリのデータの場所** で保存先を確認してください。**`portable-data/` を使っている場合は先にバックアップしてください。アプリのフォルダーを削除すると、中のデータも消えます。** Cueaxis を終了し、展開したフォルダーを削除します。別の場所にあるデータは残ります。すべて消す場合は、別の音声認識モデル用フォルダーも含め、アプリに表示された保存先を確認してください。

## 貢献

投稿前に[貢献者の条件](../CONTRIBUTING.md#contributor-terms)をお読みください。

Pull Request を歓迎します。ブランチ命名、コミット規約、手動テストチェックリスト、
whisper.cpp の手動ビルドは [CONTRIBUTING.md](../CONTRIBUTING.md) を参照してください。
UI 言語または翻訳対象の追加は [翻訳ガイド](./TRANSLATION.md) を参照してください。

[`locales/*.json`](../locales/) の UI 翻訳はメンテナーが管理しています。

## 貢献者

Cueaxis をより良くしてくれるすべての方に感謝します。

<a href="https://github.com/Blue-B"><img src="https://github.com/Blue-B.png?size=80" width="80" alt="Blue-B" title="Blue-B" /></a>
<a href="https://github.com/matbgn"><img src="https://github.com/matbgn.png?size=80" width="80" alt="matbgn" title="matbgn" /></a>
<a href="https://github.com/AtillaTahak" title="AtillaTahak"><img src="https://github.com/AtillaTahak.png?size=80" width="80" alt="AtillaTahak" /></a>

## 支援

このプロジェクトが時間の節約になったら、支援はバグ修正やモデルの安定化、新しい翻訳オプションの開発に直接役立ちます。

[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-GitHub-EA4AAA?style=for-the-badge&logo=github-sponsors&logoColor=white)](https://github.com/sponsors/Blue-B) [![Buy Me A Coffee](https://img.shields.io/badge/Buy_Me_A_Coffee-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000)](https://buymeacoffee.com/beckycode7h) [![PayPal](https://img.shields.io/badge/Donate-PayPal-00457C?style=for-the-badge&logo=paypal&logoColor=white)](https://www.paypal.com/ncp/payment/ZEWFKDX595ESJ)

## 謝辞

- whisper.cpp: Georgi Gerganov [ggml-org/whisper.cpp](https://github.com/ggml-org/whisper.cpp)
- Hy-MT3: Tencent [Tencent-Hunyuan/Hy-MT3](https://github.com/Tencent-Hunyuan/Hy-MT3); Hy-MT3 7B Q4/Q6 の量子化: [Xylolabs](https://huggingface.co/Xylolabs/Hy-MT3-7B-GGUF)
- FFmpeg: [ffmpeg.org](https://ffmpeg.org/)
- Cohere Transcribe 2 / Nano: [CrispASR](https://github.com/CrispStrobe/CrispASR), [GGUF 2B](https://huggingface.co/cstr/cohere-transcribe-2.0-GGUF), [GGUF Nano](https://huggingface.co/cstr/cohere-transcribe-2.0-nano-GGUF)
- Faster-Whisper-XXL: [Purfview/whisper-standalone-win](https://github.com/Purfview/whisper-standalone-win)
- Silero VAD、`deepl-node`、`node-llama-cpp`、`axios` などの npm 依存関係

バンドル/ダウンロードされるコンポーネントの完全な一覧とライセンスは [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) を参照してください。

## ライセンス

Copyright (C) 2024-2026 Blue-B. GNU GPL v3.0 以降で配布しています([LICENSE](../LICENSE))。外部 API とサービス(DeepL, OpenAI, Gemini など)は各自の規約に従います。
