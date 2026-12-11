# Cueaxis

> Cueaxis は 2.6.0 まで **WhisperSubTranslate** という名前でした。設定、モデル、履歴はそのまま引き継がれます。初回起動時にデータフォルダーが `%APPDATA%\WhisperSubTranslate` から `%APPDATA%\Cueaxis` へ自動で移動します。

[English](../README.md) | [한국어](./README.ko.md) | 日本語 | [中文](./README.zh.md) | [Polski](./README.pl.md)

動画や音声をローカルで多言語字幕にします。whisper.cpp で SRT を生成し、Hy-MT3 でオフライン翻訳するか、オンラインエンジンで翻訳します。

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
- モデル取得後は Hy-MT3 でオフライン翻訳。オンラインエンジンでは必要に応じて自分のキーを使用。
- Windows では小さな声や音楽に埋もれた声など、認識から漏れた発話を再処理。
- 自然な字幕分割。韓国語・日本語・中国語の字幕末尾の句点を省略(三点リーダー、`?`、`!` は維持)。
- モデル自動ダウンロード、キュー、リアルタイム進捗、ローカル履歴。
- 同期補正モデル、自動更新、任意の匿名利用統計。

## はじめに

### ユーザー

[Releases](https://github.com/Blue-B/Cueaxis/releases) から最新のポータブル版をダウンロードし、展開して `Cueaxis.exe` を実行します。選択した音声認識モデルのダウンロード後は、字幕抽出が PC 上で完全オフラインで動作します。翻訳は任意です。NVIDIA グラフィックカードのある PC では、初回起動時に NVIDIA GPU アクセラレーションパック(約 0.97GB)をバックグラウンドで一度だけダウンロードし、すべてのファイルを検証してユーザーデータフォルダーに保存します(アプリを更新しても再ダウンロードされません)。インストールが終わるまで、または NVIDIA カードがない場合は Vulkan か CPU で実行します。

#### 出力ファイル名

翻訳なしは `video.srt`。翻訳ありは最初の翻訳先が `video.srt`、原文が `video.<元言語>.srt`、ほかの翻訳が `video.<言語>.srt` です。元言語が不明、または翻訳先にも含まれる場合は原文を `video.srt` に残し、すべての翻訳に言語コードを付けます。既存 SRT の翻訳は入力を変更せず `name.<言語>.srt` を作ります。上書きを有効にしない限り、既存の出力とは別名で保存します。音声入力も同じ規則です。

#### ダウンロード容量

固定されたモデル一覧に基づく概算のダウンロード容量(10進単位)。ZIP の容量は 2.6.0 ビルドの実測値です。モデルは別途取得します。展開後のアプリと一時ファイルの空き容量も必要です。

| ダウンロード                                   |             容量 |
| ---------------------------------------------- | ---------------: |
| Windows x64 ZIP (2.6.0)                        |          0.26 GB |
| NVIDIA GPU アクセラレーションパック (初回のみ) |          0.97 GB |
| `large-v3-turbo` (既定)                        |          1.62 GB |
| `tiny` / `base`                                | 77.7 MB / 148 MB |
| Hy-MT3 1.8B Q4 (既定)                          |          1.35 GB |
| Hy-MT3 1.8B Q8                                 |          1.91 GB |
| Hy-MT3 7B Q4                                   |          4.62 GB |
| Hy-MT3 7B Q6                                   |          6.16 GB |
| Hy-MT3 7B Q8                                   |          8.73 GB |
| Hy-MT3 30B-A3B IQ2                             |         13.08 GB |
| Hy-MT3 30B-A3B Q4                              |         19.50 GB |
| Hy-MT3 30B-A3B Q8                              |         32.79 GB |

同期モデルの追加ダウンロードは[音声認識モデル](#音声認識モデル)、保存先は[ポータブルデータレイアウト](#ポータブルデータレイアウト)を参照。

### 開発者

```bash
npm ci
npm start
```

- Node.js 22.12.0 以上 (`package.json` の `engines` を参照)。リポジトリのロックファイルを使用します
- 依存関係のインストール時に whisper.cpp も用意されます (Windows は CUDA と Vulkan ビルド)。数 GB 以上の空き容量を確保してください
- FFmpeg は npm で同梱。選択した GGML モデルは初回使用時にダウンロード

アプリケーションコードは `src/main/` (Electron のメインプロセスとサービス)、`src/preload/` (レンダラーブリッジ)、`src/renderer/` (UI)、`src/shared/` (共有 IPC チャンネル)で構成されています。

### Linux

```bash
sudo apt install cmake build-essential git ffmpeg   # Ubuntu/Debian
npm ci   # whisper.cpp をソースからビルド
npm start
```

CUDA 高速化が必要な場合は `npm ci` の前に NVIDIA CUDA Toolkit を入れてください。whisper.cpp の手動ビルド手順は [CONTRIBUTING.md](../CONTRIBUTING.md) にあります。

- **Linux キーリング**: API キーは Electron safeStorage (libsecret) で保存されます。キーリングデーモンがない環境(ヘッドレス SSH セッション、最小構成のデスクトップ/WM)では、ハードコードされたキーを使う従来の AES 方式にフォールバックし、アプリは明示的なセキュリティ警告を記録して保存を `insecure` と表示します。この保存方式は **安全ではありません**。安全な保存を有効にするには `gnome-keyring` をインストールするか、キーリングが動作するデスクトップセッションで実行してください。

### Windows ビルド

```bash
npm run build-win -- --publish never   # 成果物は dist2/ に出力されます
```

通常の Windows 依存関係をインストールするには Windows 上でビルドしてください。Linux からクロスビルドすると、npm が Windows 専用の optional パッケージを省略する場合があります。ビルドワークスペースには、ロックファイルで固定された `@node-llama-cpp/win-x64`、`win-x64-cuda`、`win-x64-cuda-ext`、`win-x64-vulkan` の各パッケージと、その JS/JSON メタデータおよびネイティブバイナリがすべて必要です。ビルドが成功しただけでは、ローカル翻訳のバックエンドが Windows で読み込めることを確認できません。

## 翻訳エンジン

Tencent Hy-MT3 モデルを一度ダウンロードして字幕をオフライン翻訳するか、必要に応じて API キーを使って無料/有料のオンラインエンジンを利用できます。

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

ローカルモデルをダウンロードする前に、アプリはモデルの推奨 VRAM・RAM をこの PC と比較し(NVIDIA カードは nvidia-smi が示すグラフィックスメモリ、それ以外は node-llama-cpp が Vulkan・Metal で読み取るグラフィックスメモリ、および PC の RAM)、大幅に遅くなるか読み込めない可能性があれば警告します。そのまま続けることもできます。Hy-MT モデルは固定されたモデルリビジョンからダウンロードされ、インストール前に正確なファイルサイズと SHA-256 ダイジェストが検証されます。既存モデルも読み込み前にハッシュ検証され、アプリのセッション中に変更されていないファイルについては成功した検証結果がキャッシュされます。検証に失敗したダウンロードがインストール済みモデルを置き換えることはありません。読み込み前の検証に失敗したインストール済みモデルは削除され、次に使うときに再ダウンロードされます。

ローカル翻訳は音声認識とは別に、利用可能な CUDA・Vulkan・Metal・CPU を選びます。他の GPU 処理で遅くなる場合があります。モデルの一部しか GPU に載らず応答がタイムアウトした場合、再起動まで CPU に切り替わることがあります。

既定の **1件ずつ翻訳** でも GPU を利用できます。**自動調整** は任意で有効にする試験的機能です。モデル全体を CUDA GPU に配置でき、メモリに余裕がある場合に並列処理を調整します。特に短い処理では、かえって遅くなる場合があります。問題があれば 1件ずつ翻訳を選択してください。復旧可能な並列処理の準備エラーやメモリ不足では、同じ GPU で1件ずつ再試行する案内を表示し、原因を `errors.log` に記録します。デバイス自動選択による CPU での再試行とは別で、成功を保証するものではありません。

### 翻訳品質 (オフラインエンジン)

ローカルエンジンは Tencent Hy-MT3 です(既定 1.8B、オプション 7B・30B-A3B)。Tencent の [Hy-MT3 レポート](https://arxiv.org/abs/2611.27673) に標準的な機械翻訳ベンチマークの結果があります。これはモデル自体の結果で、Cueaxis アプリを測定したものではありません。

![Tencent Hy-MT3 公式ベンチマーク結果](../assets/hy-mt3-benchmark.ja.png)

出典: [Tencent 公式 Hy-MT3 レポートの表2・3](https://arxiv.org/html/2611.27673v2#S3.T2)。モデル自体のスコアであり、アプリの再測定ではありません。

MyMemory には日ごとの上限があります。長い処理には別のエンジンも検討してください。

## 音声認識モデル

モデルは必要に応じて `models/speech/` にダウンロードされます。NVIDIA は CUDA、Vulkan 対応の他の GPU (AMD, Intel) は Vulkan、どちらも使えない場合は CPU で動作します。GPU に合うサイズを選んでください。

| モデル                | サイズ   | VRAM    | 速度 | 備考                                |
| --------------------- | -------- | ------- | ---- | ----------------------------------- |
| tiny                  | 77.7 MB  | 約1GB   | 最速 | 基本                                |
| base                  | 148 MB   | 約1GB   | 高速 | 良好                                |
| small                 | 488 MB   | 約1GB   | 中速 | より良い                            |
| medium                | 1.53 GB  | 約2GB   | 中速 | 優秀                                |
| large-v3              | 3.10 GB  | 約4GB   | 低速 | large-v3-turbo より遅いが、より正確 |
| large-v3-turbo (既定) | 約1.62GB | 約2GB   | 高速 | 総合的に最も無難                    |
| large-v2 同期         | 4.51 GB  | 約4.5GB | 低速 | 別エンジン、字幕同期を補正          |
| large-v2 同期ライト   | 共用     | 約3GB   | 低速 | 同期と同じファイル、int8、低VRAM    |

同期と同期ライトは同じモデルファイルと別の Faster-Whisper エンジンを使います。エンジンのアーカイブ約 1.42 GB + モデル約 3.09 GB、合計約 4.51 GB のダウンロードです。通常モデルで同期がずれるときに使ってください。

同期エンジンはまだ RTX 50 シリーズ GPU に対応していないため、これらのカードでは CPU で動きます。GPU 音声認識には `large-v3-turbo` を使ってください。

サイズと必要メモリは目安です。実際の RAM/VRAM 使用量はバックエンド、モデル、設定によって異なり、ダウンロードサイズとは一致しません。

## 言語サポート

- UI: 韓国語、英語、日本語、中国語、ポーランド語
- 翻訳先として選べる15言語: ko, en, ja, zh, es, fr, de, it, pt, ru, hu, ar, pl, tr, fa
- 音声認識: whisper.cpp で100言語以上

## データ保存

設定、モデルファイル、ログ、処理履歴はローカルに保存されます。オンライン翻訳では字幕テキストを選択したサービスに送信しますが、ローカル Hy-MT 翻訳では送信しません。

**更新と匿名利用統計(2.6.0)。** 起動時に更新を確認します。**匿名の利用統計を送信**がオン(既定)の場合、UTC 基準で毎日最初に成功した確認で次の項目だけをプロジェクトの更新サーバーに送ります: アプリのバージョン、表示言語、ランダムなインストール ID、グラフィックカードの種類(`nvidia`、`amd`、`intel`、`none`)と NVIDIA の場合は段階で切り捨てたグラフィックメモリ(例: 6GB、8GB)、使用中の音声認識モデル ID、翻訳方式(`local`、`deepl`、`openai`、`gemini`、`claude`、`custom`、`mymemory`、`none`)とローカル翻訳モデル ID、前回から成功した作業数、短いエラーコードごとの失敗回数。同日の以後の確認やサーバーを利用できない場合は、ID なしで GitHub に直接確認します。ファイル名、パス、字幕、API キー、クラウドモデル名、プロンプトは送りません。**設定 → 更新とプライバシー**でオフにすると、ID なしで GitHub に直接確認します。**アップデートを自動でダウンロード**(Windows ポータブル版では既定でオン)は待機中に更新を取得して SHA-256 を検証し、再起動時にアプリのフォルダーを入れ替えます。ユーザーデータはそのままです。旧 2.5.2 版は手動更新が必要です。

**エラー報告(2.6.0)。** 処理に失敗したら **問題を報告** を押せます。共有される内容は先にそのまま表示されます: アプリのバージョン、OS、CPU、GPU/VRAM、RAM、使用したエンジン・モデル・デバイス、エラーコードと理由、そしてファイル名・フォルダのパス・字幕テキストを `<file>`、`<path>`、`<text>` に置き換えた直近200行のログ。**開発者に送信** を押さない限り何も送られず(1件ずつ、1日最大10件)、内容のコピーや入力済みのGitHub Issueを開くこともできます。報告にはランダムなインストール ID が一緒に送られます。毎日の利用統計と同じ ID なので、そのインストールの利用記録と結び付けられます。サーバーは報告を30日間保管し、送信回数の制限のためにネットワークアドレスそのものではなくソルト付きハッシュだけを2日間保持します。設定 > 情報の診断情報のコピーも同じ方法で伏せ字にします。

| データ          | 場所                                                                                                                                                                                                 |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 設定と API キー | `%APPDATA%\Cueaxis\translation-config-safe.json`                                                                                                                                                     |
| 処理履歴        | `%APPDATA%\Cueaxis\history.json` (最大200件)                                                                                                                                                         |
| エラーログ      | `%APPDATA%\Cueaxis\logs\errors.log`                                                                                                                                                                  |
| モデル          | `%APPDATA%\Cueaxis\models\speech` (ユーザーデータフォルダ; 非ASCII Windows アカウントはこのフォルダの 8.3 短縮パス、またはそのアカウント専用の `C:\Users\Public\Cueaxis-<SID>\models\speech` を使用) |

ローカル翻訳モデルは `%APPDATA%\Cueaxis\models\translation` に保存されます。上記は Windows の既定のパスで、ポータブルモードではユーザーデータフォルダーが変わります。

設定の診断情報コピーには API キー、パス、字幕本文を含みません。エラーログの場所を開くボタンは、ポータブルモードを含めた実際の保存先を表示します。ログがまだない場合は空のファイルを作らず、フォルダーのみを開きます。ログを共有する前に、個人情報を含むパスや内容がないか確認してください。

API キーは利用可能な場合に OS のセキュア保存を使います (上記 Linux キーリングの注意事項を参照)。設定ファイルを Git や配布物に含めないでください。処理履歴は任意で(設定で切替)、最大200件まで保持されます。

### ポータブルデータレイアウト

既定ではモデル・キャッシュ・設定は `%APPDATA%`(システム SSD)に保存されます。USB/外付けドライブにまとめて置きたい場合は、実行ファイルの隣に `portable-data/` フォルダを作るか(または `WHISPER_PORTABLE_DATA` 環境変数をフォルダパスに設定)、アプリは `userData` をそこへリダイレクトします。

### アンインストールと後片付け

Cueaxis にはインストーラーがありません。アプリを削除するには、展開したフォルダーを削除してください。モデル、設定、履歴、ログはそのフォルダーではなくアプリのデータフォルダーにあります。既定は `%APPDATA%\Cueaxis` で、`Cueaxis.exe` の隣に `portable-data` フォルダーがあればそのフォルダーです。**設定 → 情報 → アプリのデータの場所**で、実際のパス、使用中の容量、**フォルダーを開く**ボタンを確認できます。アプリのフォルダーを消してもモデルは残ります。すべて消すには、アプリのデータフォルダーも削除してください。名前に ASCII 以外の文字を含む Windows アカウントでは、音声認識モデルが別のフォルダーにあることがあり（上の表を参照）、同じ行にその場所も表示されます。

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
- Faster-Whisper-XXL: [Purfview/whisper-standalone-win](https://github.com/Purfview/whisper-standalone-win)
- Silero VAD、`deepl-node`、`node-llama-cpp`、`axios` などの npm 依存関係

バンドル/ダウンロードされるコンポーネントの完全な一覧とライセンスは [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) を参照してください。

## ライセンス

Copyright (C) 2024-2026 Blue-B. GNU GPL v3.0 以降で配布しています([LICENSE](../LICENSE))。外部 API とサービス(DeepL, OpenAI, Gemini など)は各自の規約に従います。
