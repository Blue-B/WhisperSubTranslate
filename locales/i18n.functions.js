// Interpolation / plural helpers for Ariora i18n.
// Merged with locales/<lang>.json by scripts/build-i18n.js to produce locales/i18n.js.
// Translatable plain strings live in the JSON files; these are dev-managed.
/* global module */
module.exports = {
  ko: {
    removedFromQueue: (name) => `대기열에서 제거됨: ${name}`,
    pendingFilesRemoved: (n) => `대기 중인 ${n}개 파일이 삭제되었습니다.`,
    completedFilesRemoved: (n) => `완료된 ${n}개 항목을 큐에서 제거했어요.`,
    unsupportedFormat: (name) => `지원되지 않는 파일 형식: ${name}`,
    processingFile: (idx, total, name) => `[${idx}/${total}] 처리 중: ${name}`,
    extractionComplete: (idx, total, name) => `[${idx}/${total}] 자막 추출 완료: ${name}`,
    fileProcessed: (name) => `파일 처리 완료: ${name}`,
    allTasksComplete: (success, error, stopped) =>
      `전체 작업 완료! (성공: ${success}개, 실패: ${error}개, 중지: ${stopped}개)`,
    // The header after a finished batch: how many files were done, failed and skipped (zero failed/skipped left out).
    batchSummaryCounts: (done, failed, skipped) =>
      [`완료 ${done}개`, failed && `실패 ${failed}개`, skipped && `건너뜀 ${skipped}개`].filter(Boolean).join(', '),
    translationTranslatingProgress: (current, total) => `번역 중... ${current}/${total}`,
    filesAddedToQueue: (count) => `${count}개 파일이 대기열에 추가되었습니다.`,
    fileSelectError: (msg) => `파일 선택 중 오류 발생: ${msg}`,
    alreadyInQueue: (name) => `이미 대기열에 있는 파일입니다: ${name}`,
    cannotExtractPath: (name) => `파일 경로를 추출할 수 없습니다: ${name}`,
    processingStart: (count) => `${count}개 파일 순차 처리 시작`,
    processingInfo: (model, lang, device) => `모델: ${model} | 언어: ${lang} | 장치: ${device}`,
    translationStarting2: (info) => `번역 시작 (${info})...`,
    translationDone: (names) => `번역 완료: ${names}`,
    autoProcessError: (msg) => `자동 처리 중 오류: ${msg}`,
    modelStatusText: (count) => `${count}개 모델 사용 가능 | 없는 모델은 자동으로 받아요`,
    gpuIncompatibleHtml: (name, cc) =>
      `<strong style="color:#e74c3c;">⚠ ${name} (Compute ${cc})</strong><br>CUDA 12는 Compute 5.0 이상 필요합니다. GPU 모드를 사용할 수 없어 CPU 모드로 자동 전환됩니다.`,
    gpuDetectedHtml: (name, backend) =>
      backend === 'cpu'
        ? '<strong>현재 장치: GPU 가속을 쓸 수 없어 CPU로 실행</strong><br>CPU: GPU가 없거나 메모리 부족 시 안정적'
        : `<strong>현재 장치: ${name}, ${backend === 'cuda' ? 'CUDA' : 'Vulkan'} 가속</strong><br>CPU: GPU가 없거나 메모리 부족 시 안정적`,
    processingNext: (n) => `다음 파일 처리 중... (남은 파일: ${n}개)`,
    engineCardSends: (provider) => `자막 글자가 ${provider}(으)로 전송돼요. 영상과 소리는 보내지 않아요.`,
    chipNoAccel: (backend) => `NVIDIA 가속 없음, ${backend === 'vulkan' ? 'Vulkan으로' : 'CPU로'} 작동 중`,
    chipAccelPreparing: (backend) => `NVIDIA 가속 준비 중, ${backend === 'vulkan' ? 'Vulkan으로' : 'CPU로'} 작동 중`,
    packFailReason: (reason) =>
      ((r) => r[reason === 'app-drive' || reason === 'disk-space' ? 'disk' : reason] || r.failed)({
        network: '내려받을 곳에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.',
        'not-found': '내려받을 곳에서 가속 파일을 찾지 못했어요. 아직 공개되지 않았을 수 있어요.',
        disk: '디스크 공간이 부족해요.',
        readonly: '앱 폴더에 쓸 수 없어요.',
        failed: '설치 중에 문제가 생겼어요.',
      }),
    wizLowDisk: (free, need) => `디스크 여유 공간이 부족할 수 있어요 (여유 ${free}, 필요 ${need}).`,
    wizTotalLeft: (pct, min) =>
      min == null ? `전체 ${pct}%` : min < 1 ? `전체 ${pct}%, 1분 미만 남음` : `전체 ${pct}%, ${min}분 남음`,
    wizItemPct: (pct) => `${pct}% 받는 중`,
    modelsStoreDrive: (drive, total) => `${drive} 드라이브 전체 ${total}`,
    quantScoreMeasured: (full, pct) => `압축 안 한 원본 ${full}의 ${pct}%, Tencent 측정`,
    quantScoreEstimate: (full, pct) => `압축 안 한 원본 ${full}의 약 ${pct}%, 추정`,
    fitWhyShort: (need, ram) => `권장 RAM ${need}GB, 이 PC ${ram}GB: 불러오지 못하거나 아주 느릴 수 있어요`,
    fitWhySlow: (have, ram) => `VRAM ${have}GB에 다 안 들어가 약 ${ram}GB를 RAM에서 실행해요: 느려요`,
    fitWhyTight: (have, ram, total) =>
      `VRAM ${have}GB를 채우고 RAM을 약 ${ram}GB 더 써요(이 PC RAM ${total}GB): 다른 프로그램을 닫고 쓰세요`,
    fitWhySpeechSlow: (have, need) => `쓸 수 있는 VRAM ${have}GB, 권장 ${need}GB: 느려질 수 있어요`,
    quantReq: (vram, ram) => `권장 VRAM ${vram}, RAM ${ram}GB`,
    quantReqVram: (vram) => `권장 VRAM ${vram}`,
    resOf: (need, total) => `${need}GB 필요 (이 PC ${total}GB)`,
    placeGpu: (gb) => `그래픽카드에 ${gb}GB`,
    placeRamSlow: (gb) => `RAM에 ${gb}GB (느려짐)`,
    placeCpu: (gb) => `RAM에 ${gb}GB (CPU로 실행)`,
    placeReserve: (total, usable) => `그래픽카드 ${total}GB 중 ${usable}GB만 쓸 수 있어요 (화면용 1GB 제외)`,
    placeFreeNow: (free) => `다른 프로그램이 그래픽카드 메모리를 쓰고 있어 지금은 ${free}GB만 비어 있어요`,
    placeRamTight: (free) => `RAM도 지금 ${free}GB만 비어 있어 빠듯해요. 다른 프로그램을 닫고 쓰세요`,
    resDiskOf: (need, free) => `남은 ${free}GB 중 ${need}GB`,
    modelEta: (min) => (min < 1 ? '1분 미만 남음' : `${min}분 남음`),
    chipLanguages: (n) => `${n}개 언어`,
    chipGpuDownloading: (p) => `GPU 가속 받는 중 ${p}%`,
    modelNeedsDownload: (name, size) =>
      `${name}, 처음 한 번만 내려받으면 돼요 (${size}). 다운로드하고 바로 시작할까요?`,
    modelDownloadDeclined: (name) => `${name} 다운로드를 취소해서 작업을 시작하지 않았어요`,
    dlDone: (name) => `다운로드 완료: ${name}`,
    dlSpeechModel: (percent, size) => `음성 인식 모델 내려받는 중 ${percent}%${size ? `, ${size}` : ''}`,
    dlTranslationModel: (percent, size) => `번역 모델 내려받는 중 ${percent}%${size ? `, ${size}` : ''}`,
    filesCount: (n) => `파일 ${n}개`,
    frTotal: (size) => `총 ${size}, 다음 단계에서 한 번에 내려받아요`,
    gpuSbNoSpace: (gb) => `${gb}GB 공간 필요`,
    updateMessage: (version) => `v${version} 업데이트가 있습니다`,
    updateDownloading: (version, percent) => `v${version} 업데이트 내려받는 중… ${percent}%`,
    updatePaused: (version) => `v${version} 내려받기를 작업이 끝날 때까지 멈췄어요`,
    updateReady: (version) => `v${version} 업데이트가 준비됐어요`,
    updateNoSpace: (version, gb) =>
      `v${version}을 자동으로 받을 디스크 공간이 부족해요 (앱 폴더가 있는 드라이브에 ${gb}GB 필요)`,
    cudaPackStatus: (state, percent, gb, reason) =>
      state === 'waiting'
        ? `다른 Ariora 창이 NVIDIA GPU 가속(CUDA)을 설치하고 있어요. 끝날 때까지 기다리는 동안에도 Vulkan/CPU로 계속 쓸 수 있어요`
        : reason === 'readonly'
          ? `앱 폴더에 쓸 수 없어 NVIDIA GPU 가속(CUDA)을 설치할 수 없어요. 앱 폴더를 쓸 수 있는 위치(예: 문서 폴더)로 옮긴 뒤 다시 실행하세요. 그동안은 Vulkan/CPU로 실행돼요`
          : reason === 'app-drive'
            ? `앱이 있는 드라이브에 NVIDIA GPU 가속(CUDA)을 둘 공간이 부족해요 (${gb}GB 필요). 공간을 확보하거나 앱 폴더를 여유 있는 드라이브로 옮기세요. 그동안은 Vulkan/CPU로 실행돼요`
            : state === 'downloading'
              ? `NVIDIA GPU 가속(CUDA, 970 MB)을 내려받는 중… ${percent}%, 그동안은 Vulkan/CPU로 실행돼요`
              : state === 'disk-space'
                ? `NVIDIA GPU 가속(CUDA)을 받을 디스크 공간이 부족해요 (${gb}GB 필요). Vulkan/CPU로 실행돼요`
                : state === 'paused'
                  ? `NVIDIA GPU 가속(CUDA) 내려받기를 작업이 끝날 때까지 멈췄어요. 작업이 끝나면 이어서 받아요`
                  : state === 'failed'
                    ? `NVIDIA GPU 가속(CUDA)을 설치하지 못했어요. Vulkan/CPU로 계속 실행돼요. 다시 시도를 눌러 보세요`
                    : state === 'extracting'
                      ? `NVIDIA GPU 가속(CUDA) 파일을 푸는 중… 그동안은 Vulkan/CPU로 실행돼요`
                      : state === 'verifying'
                        ? `NVIDIA GPU 가속(CUDA) 파일을 확인하는 중… 그동안은 Vulkan/CPU로 실행돼요`
                        : `NVIDIA GPU 가속(CUDA)을 켜는 중… 그동안은 Vulkan/CPU로 실행돼요`,
    langMoreSummary: (name, n) => `${name} 외 ${n}개`,
    logGroupMoreItems: (n) => `외 ${n}개 항목`,
  },
  en: {
    removedFromQueue: (name) => `Removed from queue: ${name}`,
    pendingFilesRemoved: (n) => `${n} pending file(s) removed.`,
    completedFilesRemoved: (n) => `${n} completed item(s) removed from the queue.`,
    unsupportedFormat: (name) => `Unsupported file format: ${name}`,
    processingFile: (idx, total, name) => `[${idx}/${total}] Processing: ${name}`,
    extractionComplete: (idx, total, name) => `[${idx}/${total}] Extraction complete: ${name}`,
    fileProcessed: (name) => `File processed: ${name}`,
    allTasksComplete: (success, error, stopped) =>
      `All tasks complete! (Success: ${success}, Failed: ${error}, Stopped: ${stopped})`,
    // The header after a finished batch: how many files were done, failed and skipped (zero failed/skipped left out).
    batchSummaryCounts: (done, failed, skipped) =>
      [`${done} done`, failed && `${failed} failed`, skipped && `${skipped} skipped`].filter(Boolean).join(', '),
    translationTranslatingProgress: (current, total) => `Translating... ${current}/${total}`,
    filesAddedToQueue: (count) => `${count} file(s) added to queue.`,
    fileSelectError: (msg) => `Error selecting file: ${msg}`,
    alreadyInQueue: (name) => `File already in queue: ${name}`,
    cannotExtractPath: (name) => `Cannot extract file path: ${name}`,
    processingStart: (count) => `Starting sequential processing of ${count} file(s)`,
    processingInfo: (model, lang, device) => `Model: ${model} | Language: ${lang} | Device: ${device}`,
    translationStarting2: (info) => `Starting translation (${info})...`,
    translationDone: (names) => `Translation complete: ${names}`,
    autoProcessError: (msg) => `Auto-process error: ${msg}`,
    modelStatusText: (count) =>
      `${count} ${count === 1 ? 'model' : 'models'} available | Missing models will be downloaded automatically`,
    gpuIncompatibleHtml: (name, cc) =>
      `<strong style="color:#e74c3c;">⚠ ${name} (Compute ${cc})</strong><br>CUDA 12 requires Compute 5.0+. GPU mode unavailable. CPU mode will be used automatically.`,
    gpuDetectedHtml: (name, backend) =>
      backend === 'cpu'
        ? '<strong>Detected: no usable GPU acceleration, running on CPU</strong><br>CPU: stable when there is no GPU or memory is limited'
        : `<strong>Detected: ${name}, ${backend === 'cuda' ? 'CUDA' : 'Vulkan'} acceleration</strong><br>CPU: stable when there is no GPU or memory is limited`,
    processingNext: (n) => `Processing next file... (${n} remaining)`,
    engineCardSends: (provider) => `Subtitle text is sent to ${provider}. The video and audio are not sent.`,
    chipNoAccel: (backend) => `No NVIDIA acceleration, running on ${backend === 'vulkan' ? 'Vulkan' : 'CPU'}`,
    chipAccelPreparing: (backend) =>
      `NVIDIA acceleration getting ready, running on ${backend === 'vulkan' ? 'Vulkan' : 'CPU'}`,
    packFailReason: (reason) =>
      ((r) => r[reason === 'app-drive' || reason === 'disk-space' ? 'disk' : reason] || r.failed)({
        network: "Couldn't connect to the download address. Check your internet connection.",
        'not-found': 'The download address has no acceleration file for this version yet.',
        disk: 'Not enough disk space.',
        readonly: 'The app folder is read-only.',
        failed: 'Something went wrong during installation.',
      }),
    wizLowDisk: (free, need) => `Free disk space may run short (${free} free, ${need} needed).`,
    wizTotalLeft: (pct, min) =>
      min == null
        ? `${pct}% overall`
        : min < 1
          ? `${pct}% overall, under 1 min left`
          : `${pct}% overall, ${min} min left`,
    wizItemPct: (pct) => `Downloading ${pct}%`,
    modelsStoreDrive: (drive, total) => `Drive ${drive}, ${total} in total`,
    quantScoreMeasured: (full, pct) => `${pct}% of the uncompressed original (${full}), measured by Tencent`,
    quantScoreEstimate: (full, pct) => `about ${pct}% of the uncompressed original (${full}), estimate`,
    fitWhyShort: (need, ram) => `${need} GB of RAM recommended, this PC has ${ram} GB: it may not load or be very slow`,
    fitWhySlow: (have, ram) => `Does not fit in ${have} GB of VRAM, about ${ram} GB runs from RAM: slow`,
    fitWhyTight: (have, ram, total) =>
      `Fills ${have} GB of VRAM and uses about ${ram} GB of RAM (this PC: ${total} GB): close other programs first`,
    fitWhySpeechSlow: (have, need) => `${have} GB of VRAM usable, ${need} GB recommended: it may be slow`,
    quantReq: (vram, ram) => `Recommended: VRAM ${vram}, RAM ${ram} GB`,
    quantReqVram: (vram) => `Recommended: VRAM ${vram}`,
    resOf: (need, total) => `${need} GB needed (this PC ${total} GB)`,
    placeGpu: (gb) => `${gb} GB on the graphics card`,
    placeRamSlow: (gb) => `${gb} GB in RAM (slower)`,
    placeCpu: (gb) => `${gb} GB in RAM (runs on the CPU)`,
    placeReserve: (total, usable) => `Only ${usable} of the card's ${total} GB is usable (1 GB stays with the screen)`,
    placeFreeNow: (free) => `Other programs are using graphics memory; only ${free} GB is free right now`,
    placeRamTight: (free) => `Only ${free} GB of RAM is free right now, so it is tight; close other programs first`,
    resDiskOf: (need, free) => `${need} of ${free} GB free`,
    modelEta: (min) => (min < 1 ? 'under 1 min left' : `${min} min left`),
    chipLanguages: (n) => `${n} languages`,
    chipGpuDownloading: (p) => `GPU pack ${p}%`,
    modelNeedsDownload: (name, size) => `${name} needs a one-time download (${size}). Download and start?`,
    modelDownloadDeclined: (name) => `Download of ${name} was cancelled, so the job did not start`,
    dlDone: (name) => `Download complete: ${name}`,
    dlSpeechModel: (percent, size) => `Downloading speech model ${percent}%${size ? `, ${size}` : ''}`,
    dlTranslationModel: (percent, size) => `Downloading translation model ${percent}%${size ? `, ${size}` : ''}`,
    filesCount: (n) => (n === 1 ? '1 file' : `${n} files`),
    frTotal: (size) => `Total ${size}, Downloaded together in the next step`,
    gpuSbNoSpace: (gb) => `needs ${gb} GB`,
    updateMessage: (version) => `v${version} is available`,
    updateDownloading: (version, percent) => `Downloading v${version}… ${percent}%`,
    updatePaused: (version) => `v${version} download paused until the current job finishes`,
    updateReady: (version) => `v${version} is ready to install`,
    updateNoSpace: (version, gb) =>
      `Not enough disk space to download v${version} automatically (${gb} GB needed on the app folder's drive)`,
    cudaPackStatus: (state, percent, gb, reason) =>
      state === 'waiting'
        ? `Another Ariora window is installing NVIDIA GPU acceleration (CUDA). Waiting for it; Vulkan/CPU remain usable meanwhile`
        : reason === 'readonly'
          ? `The app folder is read-only, so NVIDIA GPU acceleration (CUDA) cannot be installed. Move the app folder to a writable place (for example a folder in Documents) and start it again. Running on Vulkan/CPU meanwhile`
          : reason === 'app-drive'
            ? `Not enough free space on the app's drive for NVIDIA GPU acceleration (CUDA): ${gb} GB needed. Free some space or move the app folder to a drive with room. Running on Vulkan/CPU meanwhile`
            : state === 'downloading'
              ? `Downloading NVIDIA GPU acceleration (CUDA, 970 MB)… ${percent}%, running on Vulkan/CPU meanwhile`
              : state === 'disk-space'
                ? `Not enough disk space for NVIDIA GPU acceleration (CUDA): ${gb} GB needed. Running on Vulkan/CPU`
                : state === 'paused'
                  ? `NVIDIA GPU acceleration (CUDA) download paused until the current job finishes, then it resumes`
                  : state === 'failed'
                    ? `Could not install NVIDIA GPU acceleration (CUDA). Continuing on Vulkan/CPU. Press Retry to try again`
                    : state === 'extracting'
                      ? `Unpacking NVIDIA GPU acceleration (CUDA)… running on Vulkan/CPU meanwhile`
                      : state === 'verifying'
                        ? `Verifying NVIDIA GPU acceleration (CUDA) files… running on Vulkan/CPU meanwhile`
                        : `Activating NVIDIA GPU acceleration (CUDA)… running on Vulkan/CPU meanwhile`,
    langMoreSummary: (name, n) => `${name} +${n}`,
    logGroupMoreItems: (n) => `${n} more items`,
  },
  ja: {
    removedFromQueue: (name) => `キューから削除: ${name}`,
    pendingFilesRemoved: (n) => `待機中の${n}件のファイルを削除しました。`,
    completedFilesRemoved: (n) => `完了した${n}件をキューから削除しました。`,
    unsupportedFormat: (name) => `未対応のファイル形式: ${name}`,
    processingFile: (idx, total, name) => `[${idx}/${total}] 処理中: ${name}`,
    extractionComplete: (idx, total, name) => `[${idx}/${total}] 抽出完了: ${name}`,
    fileProcessed: (name) => `ファイル処理完了: ${name}`,
    allTasksComplete: (success, error, stopped) =>
      `全作業完了！ (成功: ${success}件, 失敗: ${error}件, 停止: ${stopped}件)`,
    // The header after a finished batch: how many files were done, failed and skipped (zero failed/skipped left out).
    batchSummaryCounts: (done, failed, skipped) =>
      [`完了 ${done}件`, failed && `失敗 ${failed}件`, skipped && `スキップ ${skipped}件`].filter(Boolean).join(', '),
    translationTranslatingProgress: (current, total) => `翻訳中... ${current}/${total}`,
    filesAddedToQueue: (count) => `${count}件のファイルがキューに追加されました。`,
    fileSelectError: (msg) => `ファイル選択中にエラーが発生: ${msg}`,
    alreadyInQueue: (name) => `すでにキューにあるファイルです: ${name}`,
    cannotExtractPath: (name) => `ファイルパスを取得できません: ${name}`,
    processingStart: (count) => `${count}件のファイルを順次処理開始`,
    processingInfo: (model, lang, device) => `モデル: ${model} | 言語: ${lang} | デバイス: ${device}`,
    translationStarting2: (info) => `翻訳開始 (${info})...`,
    translationDone: (names) => `翻訳完了: ${names}`,
    autoProcessError: (msg) => `自動処理中のエラー: ${msg}`,
    modelStatusText: (count) => `${count}件のモデルが利用可能 | 不足分は自動でダウンロードされます`,
    gpuIncompatibleHtml: (name, cc) =>
      `<strong style="color:#e74c3c;">⚠ ${name} (Compute ${cc})</strong><br>CUDA 12にはCompute 5.0以上が必要です。GPUモードは使用できません。CPUモードに自動切替されます。`,
    gpuDetectedHtml: (name, backend) =>
      backend === 'cpu'
        ? '<strong>現在のデバイス: GPU 高速化が使えないため CPU で実行</strong><br>CPU: GPU がない場合やメモリ不足時に安定'
        : `<strong>現在のデバイス: ${name}, ${backend === 'cuda' ? 'CUDA' : 'Vulkan'} 高速化</strong><br>CPU: GPU がない場合やメモリ不足時に安定`,
    processingNext: (n) => `次のファイルを処理中... (残り${n}件)`,
    engineCardSends: (provider) => `字幕のテキストが ${provider} に送信されます。映像と音声は送信しません。`,
    chipNoAccel: (backend) => `NVIDIA高速化なし, ${backend === 'vulkan' ? 'Vulkan' : 'CPU'}で動作中`,
    chipAccelPreparing: (backend) => `NVIDIA高速化を準備中, ${backend === 'vulkan' ? 'Vulkan' : 'CPU'}で動作中`,
    packFailReason: (reason) =>
      ((r) => r[reason === 'app-drive' || reason === 'disk-space' ? 'disk' : reason] || r.failed)({
        network: 'ダウンロード先に接続できませんでした。インターネット接続を確認してください。',
        'not-found': 'ダウンロード先に高速化ファイルが見つかりません。まだ公開されていない可能性があります。',
        disk: 'ディスクの空き容量が足りません。',
        readonly: 'アプリのフォルダに書き込めません。',
        failed: 'インストール中に問題が発生しました。',
      }),
    wizLowDisk: (free, need) => `ディスクの空き容量が足りない可能性があります（空き ${free}、必要 ${need}）。`,
    wizTotalLeft: (pct, min) =>
      min == null ? `全体 ${pct}%` : min < 1 ? `全体 ${pct}%, 残り1分未満` : `全体 ${pct}%, 残り${min}分`,
    wizItemPct: (pct) => `${pct}% ダウンロード中`,
    modelsStoreDrive: (drive, total) => `${drive} ドライブ 全体 ${total}`,
    quantScoreMeasured: (full, pct) => `圧縮していない元のモデル ${full} の ${pct}%, Tencent 測定`,
    quantScoreEstimate: (full, pct) => `圧縮していない元のモデル ${full} の約 ${pct}%, 推定`,
    fitWhyShort: (need, ram) => `推奨RAM ${need}GB、このPC ${ram}GB: 読み込めないか、とても遅くなることがあります`,
    fitWhySlow: (have, ram) => `VRAM ${have}GB に収まらず約 ${ram}GB をRAMで実行します: 遅くなります`,
    fitWhyTight: (have, ram, total) =>
      `VRAM ${have}GB を使い切り、RAMを約 ${ram}GB 使います(このPCのRAM ${total}GB): 他のプログラムを閉じてください`,
    fitWhySpeechSlow: (have, need) => `使えるVRAM ${have}GB、推奨 ${need}GB: 遅くなることがあります`,
    quantReq: (vram, ram) => `推奨 VRAM ${vram}, RAM ${ram}GB`,
    quantReqVram: (vram) => `推奨 VRAM ${vram}`,
    resOf: (need, total) => `${need}GB 必要 (このPC ${total}GB)`,
    placeGpu: (gb) => `グラフィックカード ${gb}GB`,
    placeRamSlow: (gb) => `RAM ${gb}GB (遅くなる)`,
    placeCpu: (gb) => `RAM ${gb}GB (CPUで実行)`,
    placeReserve: (total, usable) => `グラフィックカード ${total}GB のうち使えるのは ${usable}GB (画面用に1GB残す)`,
    placeFreeNow: (free) => `他のプログラムがグラフィックメモリを使っているため、いま空きは ${free}GB です`,
    placeRamTight: (free) =>
      `RAMもいま ${free}GB しか空いていないため余裕がありません。他のプログラムを閉じてから使ってください`,
    resDiskOf: (need, free) => `空き ${free}GB 中 ${need}GB`,
    modelEta: (min) => (min < 1 ? '残り1分未満' : `残り${min}分`),
    chipLanguages: (n) => `${n}言語`,
    chipGpuDownloading: (p) => `GPU パック ${p}%`,
    modelNeedsDownload: (name, size) =>
      `${name} は一度だけダウンロードが必要です (${size})。ダウンロードして開始しますか？`,
    modelDownloadDeclined: (name) => `${name} のダウンロードをキャンセルしたため、作業を開始しませんでした`,
    dlDone: (name) => `ダウンロード完了: ${name}`,
    dlSpeechModel: (percent, size) => `音声認識モデルをダウンロード中 ${percent}%${size ? `, ${size}` : ''}`,
    dlTranslationModel: (percent, size) => `翻訳モデルをダウンロード中 ${percent}%${size ? `, ${size}` : ''}`,
    filesCount: (n) => `${n}件のファイル`,
    frTotal: (size) => `合計 ${size}, 次のステップでまとめてダウンロードします`,
    gpuSbNoSpace: (gb) => `${gb}GB 必要`,
    updateMessage: (version) => `v${version} が利用可能です`,
    updateDownloading: (version, percent) => `v${version} をダウンロード中… ${percent}%`,
    updatePaused: (version) => `作業が終わるまで v${version} のダウンロードを一時停止しています`,
    updateReady: (version) => `v${version} をインストールする準備ができました`,
    updateNoSpace: (version, gb) =>
      `v${version} を自動でダウンロードするディスク容量が足りません (アプリのフォルダーがあるドライブに ${gb}GB 必要)`,
    cudaPackStatus: (state, percent, gb, reason) =>
      state === 'waiting'
        ? `別の Ariora ウィンドウが NVIDIA GPU アクセラレーション (CUDA) をインストール中です。完了を待つ間も Vulkan/CPU は引き続き使えます`
        : reason === 'readonly'
          ? `アプリのフォルダーが書き込み不可のため、NVIDIA GPU アクセラレーション (CUDA) をインストールできません。アプリのフォルダーを書き込み可能な場所(例: ドキュメント内)に移動して再起動してください。それまでは Vulkan/CPU で実行します`
          : reason === 'app-drive'
            ? `アプリのあるドライブに NVIDIA GPU アクセラレーション (CUDA) の空き容量が足りません (${gb}GB 必要)。空きを作るか、余裕のあるドライブにアプリのフォルダーを移動してください。それまでは Vulkan/CPU で実行します`
            : state === 'downloading'
              ? `NVIDIA GPU アクセラレーション (CUDA、970 MB) をダウンロード中… ${percent}%, それまでは Vulkan/CPU で実行します`
              : state === 'disk-space'
                ? `NVIDIA GPU アクセラレーション (CUDA) 用のディスク容量が足りません (${gb}GB 必要)。Vulkan/CPU で実行します`
                : state === 'paused'
                  ? `作業が終わるまで NVIDIA GPU アクセラレーション (CUDA) のダウンロードを一時停止しています。終わったら再開します`
                  : state === 'failed'
                    ? `NVIDIA GPU アクセラレーション (CUDA) をインストールできませんでした。Vulkan/CPU で続行します。「再試行」を押してください`
                    : state === 'extracting'
                      ? `NVIDIA GPU アクセラレーション (CUDA) を展開中… それまでは Vulkan/CPU で実行します`
                      : state === 'verifying'
                        ? `NVIDIA GPU アクセラレーション (CUDA) のファイルを確認中… それまでは Vulkan/CPU で実行します`
                        : `NVIDIA GPU アクセラレーション (CUDA) を有効にしています… それまでは Vulkan/CPU で実行します`,
    langMoreSummary: (name, n) => `${name} 他${n}件`,
    logGroupMoreItems: (n) => `他 ${n} 件`,
  },
  zh: {
    removedFromQueue: (name) => `已从队列中删除: ${name}`,
    pendingFilesRemoved: (n) => `已删除${n}个等待中的文件。`,
    completedFilesRemoved: (n) => `已从队列中删除${n}个已完成项。`,
    unsupportedFormat: (name) => `不支持的文件格式: ${name}`,
    processingFile: (idx, total, name) => `[${idx}/${total}] 处理中: ${name}`,
    extractionComplete: (idx, total, name) => `[${idx}/${total}] 提取完成: ${name}`,
    fileProcessed: (name) => `文件处理完成: ${name}`,
    allTasksComplete: (success, error, stopped) =>
      `全部任务完成！ (成功: ${success}个, 失败: ${error}个, 停止: ${stopped}个)`,
    // The header after a finished batch: how many files were done, failed and skipped (zero failed/skipped left out).
    batchSummaryCounts: (done, failed, skipped) =>
      [`完成 ${done} 个`, failed && `失败 ${failed} 个`, skipped && `跳过 ${skipped} 个`].filter(Boolean).join(', '),
    translationTranslatingProgress: (current, total) => `翻译中... ${current}/${total}`,
    filesAddedToQueue: (count) => `已添加 ${count} 个文件到队列。`,
    fileSelectError: (msg) => `选择文件时出错: ${msg}`,
    alreadyInQueue: (name) => `文件已在队列中: ${name}`,
    cannotExtractPath: (name) => `无法提取文件路径: ${name}`,
    processingStart: (count) => `开始顺序处理 ${count} 个文件`,
    processingInfo: (model, lang, device) => `模型: ${model} | 语言: ${lang} | 设备: ${device}`,
    translationStarting2: (info) => `开始翻译 (${info})...`,
    translationDone: (names) => `翻译完成: ${names}`,
    autoProcessError: (msg) => `自动处理错误: ${msg}`,
    modelStatusText: (count) => `可用模型 ${count} 个 | 缺失模型将自动下载`,
    gpuIncompatibleHtml: (name, cc) =>
      `<strong style="color:#e74c3c;">⚠ ${name} (Compute ${cc})</strong><br>CUDA 12 需要 Compute 5.0 以上。GPU 模式不可用，将自动使用 CPU 模式。`,
    gpuDetectedHtml: (name, backend) =>
      backend === 'cpu'
        ? '<strong>当前设备: 无可用 GPU 加速，使用 CPU 运行</strong><br>CPU: 没有 GPU 或显存不足时更稳定'
        : `<strong>当前设备: ${name}, ${backend === 'cuda' ? 'CUDA' : 'Vulkan'} 加速</strong><br>CPU: 没有 GPU 或显存不足时更稳定`,
    processingNext: (n) => `正在处理下一个文件... (剩余${n}个)`,
    engineCardSends: (provider) => `字幕文字会发送到 ${provider}，视频和音频不会发送。`,
    chipNoAccel: (backend) => `无 NVIDIA 加速, 正在使用 ${backend === 'vulkan' ? 'Vulkan' : 'CPU'}`,
    chipAccelPreparing: (backend) => `NVIDIA 加速准备中, 正在使用 ${backend === 'vulkan' ? 'Vulkan' : 'CPU'}`,
    packFailReason: (reason) =>
      ((r) => r[reason === 'app-drive' || reason === 'disk-space' ? 'disk' : reason] || r.failed)({
        network: '无法连接到下载地址，请检查网络。',
        'not-found': '下载地址上找不到加速文件，可能尚未发布。',
        disk: '磁盘空间不足。',
        readonly: '应用文件夹不可写。',
        failed: '安装过程中出现问题。',
      }),
    wizLowDisk: (free, need) => `磁盘剩余空间可能不足（剩余 ${free}，需要 ${need}）。`,
    wizTotalLeft: (pct, min) =>
      min == null ? `总进度 ${pct}%` : min < 1 ? `总进度 ${pct}%, 剩余不到 1 分钟` : `总进度 ${pct}%, 剩余 ${min} 分钟`,
    wizItemPct: (pct) => `下载中 ${pct}%`,
    modelsStoreDrive: (drive, total) => `${drive} 盘 共 ${total}`,
    quantScoreMeasured: (full, pct) => `未压缩原始模型 ${full} 的 ${pct}%, Tencent 实测`,
    quantScoreEstimate: (full, pct) => `约为未压缩原始模型 ${full} 的 ${pct}%, 估计`,
    fitWhyShort: (need, ram) => `建议内存 ${need}GB，这台电脑 ${ram}GB：可能无法加载或非常慢`,
    fitWhySlow: (have, ram) => `${have}GB 显存放不下，约 ${ram}GB 在内存中运行：较慢`,
    fitWhyTight: (have, ram, total) =>
      `占满 ${have}GB 显存，另用约 ${ram}GB 内存（这台电脑 ${total}GB）：请先关闭其他程序`,
    fitWhySpeechSlow: (have, need) => `可用显存 ${have}GB，建议 ${need}GB：可能较慢`,
    quantReq: (vram, ram) => `建议 显存 ${vram}, 内存 ${ram}GB`,
    quantReqVram: (vram) => `建议 显存 ${vram}`,
    resOf: (need, total) => `需要 ${need}GB（本机 ${total}GB）`,
    placeGpu: (gb) => `显卡 ${gb}GB`,
    placeRamSlow: (gb) => `内存 ${gb}GB (变慢)`,
    placeCpu: (gb) => `内存 ${gb}GB (用 CPU 运行)`,
    placeReserve: (total, usable) => `显卡 ${total}GB 中只能用 ${usable}GB (留 1GB 给屏幕显示)`,
    placeFreeNow: (free) => `其他程序正在占用显存，目前只空闲 ${free}GB`,
    placeRamTight: (free) => `内存目前只空闲 ${free}GB，比较紧张，请先关闭其他程序`,
    resDiskOf: (need, free) => `剩余 ${free}GB 中的 ${need}GB`,
    modelEta: (min) => (min < 1 ? '剩余不到 1 分钟' : `剩余 ${min} 分钟`),
    chipLanguages: (n) => `${n} 种语言`,
    chipGpuDownloading: (p) => `GPU 加速包 ${p}%`,
    modelNeedsDownload: (name, size) => `${name} 需要一次性下载（${size}）。下载并开始吗？`,
    modelDownloadDeclined: (name) => `已取消下载 ${name}，任务未开始`,
    dlDone: (name) => `下载完成：${name}`,
    dlSpeechModel: (percent, size) => `正在下载语音识别模型 ${percent}%${size ? `, ${size}` : ''}`,
    dlTranslationModel: (percent, size) => `正在下载翻译模型 ${percent}%${size ? `, ${size}` : ''}`,
    filesCount: (n) => `${n} 个文件`,
    frTotal: (size) => `共 ${size}, 将在下一步一起下载`,
    gpuSbNoSpace: (gb) => `需要 ${gb}GB`,
    updateMessage: (version) => `v${version} 已发布`,
    updateDownloading: (version, percent) => `正在下载 v${version}… ${percent}%`,
    updatePaused: (version) => `v${version} 的下载已暂停，当前任务结束后继续`,
    updateReady: (version) => `v${version} 已准备好安装`,
    updateNoSpace: (version, gb) => `磁盘空间不足，无法自动下载 v${version}（应用文件夹所在的驱动器需要 ${gb}GB）`,
    cudaPackStatus: (state, percent, gb, reason) =>
      state === 'waiting'
        ? `另一个 Ariora 窗口正在安装 NVIDIA GPU 加速（CUDA）。等待期间仍可使用 Vulkan/CPU`
        : reason === 'readonly'
          ? `应用文件夹不可写，无法安装 NVIDIA GPU 加速（CUDA）。请把应用文件夹移到可写的位置（例如“文档”中的文件夹）后重新启动。期间使用 Vulkan/CPU 运行`
          : reason === 'app-drive'
            ? `应用所在驱动器空间不足，无法安装 NVIDIA GPU 加速（CUDA）（需要 ${gb}GB）。请释放空间，或把应用文件夹移到空间充足的驱动器。期间使用 Vulkan/CPU 运行`
            : state === 'downloading'
              ? `正在下载 NVIDIA GPU 加速（CUDA，970 MB）… ${percent}%, 期间使用 Vulkan/CPU 运行`
              : state === 'disk-space'
                ? `磁盘空间不足，无法下载 NVIDIA GPU 加速（CUDA）（需要 ${gb}GB）。将使用 Vulkan/CPU 运行`
                : state === 'paused'
                  ? `NVIDIA GPU 加速（CUDA）的下载已暂停，当前任务结束后继续`
                  : state === 'failed'
                    ? `无法安装 NVIDIA GPU 加速（CUDA）。将继续使用 Vulkan/CPU。可点击“重试”再试一次`
                    : state === 'extracting'
                      ? `正在解压 NVIDIA GPU 加速（CUDA）… 期间使用 Vulkan/CPU 运行`
                      : state === 'verifying'
                        ? `正在校验 NVIDIA GPU 加速（CUDA）文件… 期间使用 Vulkan/CPU 运行`
                        : `正在启用 NVIDIA GPU 加速（CUDA）… 期间使用 Vulkan/CPU 运行`,
    langMoreSummary: (name, n) => `${name} 等${n}个`,
    logGroupMoreItems: (n) => `另 ${n} 项`,
  },
  pl: {
    removedFromQueue: (name) => `Usunięto z kolejki: ${name}`,
    pendingFilesRemoved: (n) => `Usunięto ${n} oczekujących plików.`,
    completedFilesRemoved: (n) => `Usunięto ${n} ukończonych elementów z kolejki.`,
    unsupportedFormat: (name) => `Nieobsługiwany format pliku: ${name}`,
    processingFile: (idx, total, name) => `[${idx}/${total}] Przetwarzanie: ${name}`,
    extractionComplete: (idx, total, name) => `[${idx}/${total}] Ekstrakcja zakończona: ${name}`,
    fileProcessed: (name) => `Plik przetworzony: ${name}`,
    allTasksComplete: (success, error, stopped) =>
      `Wszystkie zadania zakończone! (Sukces: ${success}, Błędy: ${error}, Zatrzymane: ${stopped})`,
    // The header after a finished batch: how many files were done, failed and skipped (zero failed/skipped left out).
    batchSummaryCounts: (done, failed, skipped) =>
      [`Gotowe: ${done}`, failed && `Błędy: ${failed}`, skipped && `Pominięte: ${skipped}`].filter(Boolean).join(', '),
    translationTranslatingProgress: (current, total) => `Tłumaczenie... ${current}/${total}`,
    filesAddedToQueue: (count) => `Dodano ${count} plik(ów) do kolejki.`,
    fileSelectError: (msg) => `Błąd wyboru pliku: ${msg}`,
    alreadyInQueue: (name) => `Plik już w kolejce: ${name}`,
    cannotExtractPath: (name) => `Nie można wyodrębnić ścieżki pliku: ${name}`,
    processingStart: (count) => `Rozpoczęcie przetwarzania ${count} plik(ów)`,
    processingInfo: (model, lang, device) => `Model: ${model} | Język: ${lang} | Urządzenie: ${device}`,
    translationStarting2: (info) => `Rozpoczynanie tłumaczenia (${info})...`,
    translationDone: (names) => `Tłumaczenie zakończone: ${names}`,
    autoProcessError: (msg) => `Błąd automatycznego przetwarzania: ${msg}`,
    modelStatusText: (count) => `${count} modeli dostępnych | Brakujące modele zostaną pobrane automatycznie`,
    gpuIncompatibleHtml: (name, cc) =>
      `<strong style="color:#e74c3c;">⚠ ${name} (Compute ${cc})</strong><br>CUDA 12 wymaga Compute 5.0+. Tryb GPU niedostępny. Automatyczne przełączenie na CPU.`,
    gpuDetectedHtml: (name, backend) =>
      backend === 'cpu'
        ? '<strong>Wykryto: brak dostępnej akceleracji GPU, praca na CPU</strong><br>CPU: stabilny gdy brak GPU lub mało pamięci'
        : `<strong>Wykryto: ${name}, ${backend === 'cuda' ? 'CUDA' : 'Vulkan'} akceleracja</strong><br>CPU: stabilny gdy brak GPU lub mało pamięci`,
    processingNext: (n) => `Przetwarzanie następnego pliku... (pozostało ${n})`,
    engineCardSends: (provider) => `Tekst napisów jest wysyłany do ${provider}. Wideo i dźwięk nie są wysyłane.`,
    chipNoAccel: (backend) => `Brak przyspieszenia NVIDIA, działa na ${backend === 'vulkan' ? 'Vulkan' : 'CPU'}`,
    chipAccelPreparing: (backend) =>
      `Przyspieszenie NVIDIA w przygotowaniu, działa na ${backend === 'vulkan' ? 'Vulkan' : 'CPU'}`,
    packFailReason: (reason) =>
      ((r) => r[reason === 'app-drive' || reason === 'disk-space' ? 'disk' : reason] || r.failed)({
        network: 'Nie można połączyć się z adresem pobierania. Sprawdź połączenie z internetem.',
        'not-found': 'Pod adresem pobierania nie ma pliku przyspieszenia. Może jeszcze nie został opublikowany.',
        disk: 'Za mało miejsca na dysku.',
        readonly: 'Folder aplikacji jest tylko do odczytu.',
        failed: 'Podczas instalacji wystąpił problem.',
      }),
    wizLowDisk: (free, need) => `Może zabraknąć miejsca na dysku (wolne ${free}, potrzebne ${need}).`,
    wizTotalLeft: (pct, min) =>
      min == null
        ? `Łącznie ${pct}%`
        : min < 1
          ? `Łącznie ${pct}%, zostało mniej niż 1 min`
          : `Łącznie ${pct}%, zostało ${min} min`,
    wizItemPct: (pct) => `Pobieranie ${pct}%`,
    modelsStoreDrive: (drive, total) => `Dysk ${drive}, łącznie ${total}`,
    quantScoreMeasured: (full, pct) => `${pct}% nieskompresowanego oryginału (${full}), pomiar Tencent`,
    quantScoreEstimate: (full, pct) => `około ${pct}% nieskompresowanego oryginału (${full}), szacunek`,
    fitWhyShort: (need, ram) =>
      `Zalecane ${need} GB RAM, ten komputer ma ${ram} GB: może się nie wczytać albo działać bardzo wolno`,
    fitWhySlow: (have, ram) => `Nie mieści się w ${have} GB VRAM, ok. ${ram} GB działa w RAM: wolno`,
    fitWhyTight: (have, ram, total) =>
      `Zajmuje ${have} GB VRAM i ok. ${ram} GB RAM (ten komputer: ${total} GB): najpierw zamknij inne programy`,
    fitWhySpeechSlow: (have, need) => `Dostępne ${have} GB VRAM, zalecane ${need} GB: może działać wolno`,
    quantReq: (vram, ram) => `Zalecane: VRAM ${vram}, RAM ${ram} GB`,
    quantReqVram: (vram) => `Zalecane: VRAM ${vram}`,
    resOf: (need, total) => `potrzeba ${need} GB (ten komputer ${total} GB)`,
    placeGpu: (gb) => `Karta graficzna ${gb} GB`,
    placeRamSlow: (gb) => `RAM ${gb} GB (wolniej)`,
    placeCpu: (gb) => `RAM ${gb} GB (na CPU)`,
    placeReserve: (total, usable) => `Z ${total} GB karty można użyć tylko ${usable} GB (1 GB zostaje dla ekranu)`,
    placeFreeNow: (free) => `Inne programy używają pamięci graficznej; teraz wolne jest tylko ${free} GB`,
    placeRamTight: (free) => `Teraz wolne jest tylko ${free} GB RAM, więc jest ciasno; najpierw zamknij inne programy`,
    resDiskOf: (need, free) => `${need} z ${free} GB wolnych`,
    modelEta: (min) => (min < 1 ? 'zostało mniej niż 1 min' : `zostało ${min} min`),
    chipLanguages: (n) => `${n} języków`,
    chipGpuDownloading: (p) => `Pakiet GPU ${p}%`,
    modelNeedsDownload: (name, size) => `${name} wymaga jednorazowego pobrania (${size}). Pobrać i zacząć?`,
    modelDownloadDeclined: (name) => `Anulowano pobieranie ${name}, więc zadanie nie ruszyło`,
    dlDone: (name) => `Pobieranie zakończone: ${name}`,
    dlSpeechModel: (percent, size) => `Pobieranie modelu mowy ${percent}%${size ? `, ${size}` : ''}`,
    dlTranslationModel: (percent, size) => `Pobieranie modelu tłumaczenia ${percent}%${size ? `, ${size}` : ''}`,
    filesCount: (n) => (n === 1 ? '1 plik' : `${n} plików`),
    frTotal: (size) => `Razem ${size}, Wszystko pobierze się w następnym kroku`,
    gpuSbNoSpace: (gb) => `potrzeba ${gb} GB`,
    updateMessage: (version) => `v${version} jest dostępna`,
    updateDownloading: (version, percent) => `Pobieranie v${version}… ${percent}%`,
    updatePaused: (version) => `Pobieranie v${version} wstrzymane do końca bieżącego zadania`,
    updateReady: (version) => `v${version} jest gotowa do instalacji`,
    updateNoSpace: (version, gb) =>
      `Za mało miejsca na dysku, aby automatycznie pobrać v${version} (potrzeba ${gb} GB na dysku z folderem aplikacji)`,
    cudaPackStatus: (state, percent, gb, reason) =>
      state === 'waiting'
        ? `Inne okno Ariora instaluje przyspieszenie GPU NVIDIA (CUDA). Czekam na nie; w międzyczasie nadal działa Vulkan/CPU`
        : reason === 'readonly'
          ? `Folder aplikacji jest tylko do odczytu, więc nie można zainstalować przyspieszenia GPU NVIDIA (CUDA). Przenieś folder aplikacji w miejsce z możliwością zapisu (np. folder w Dokumentach) i uruchom ją ponownie. W międzyczasie działa Vulkan/CPU`
          : reason === 'app-drive'
            ? `Za mało wolnego miejsca na dysku z aplikacją na przyspieszenie GPU NVIDIA (CUDA): potrzeba ${gb} GB. Zwolnij miejsce lub przenieś folder aplikacji na dysk z miejscem. W międzyczasie działa Vulkan/CPU`
            : state === 'downloading'
              ? `Pobieranie przyspieszenia GPU NVIDIA (CUDA, 970 MB)… ${percent}%, w międzyczasie działa Vulkan/CPU`
              : state === 'disk-space'
                ? `Za mało miejsca na dysku na przyspieszenie GPU NVIDIA (CUDA): potrzeba ${gb} GB. Działa Vulkan/CPU`
                : state === 'paused'
                  ? `Pobieranie przyspieszenia GPU NVIDIA (CUDA) wstrzymane do końca bieżącego zadania, potem zostanie wznowione`
                  : state === 'failed'
                    ? `Nie udało się zainstalować przyspieszenia GPU NVIDIA (CUDA). Działa Vulkan/CPU. Naciśnij „Ponów”, aby spróbować ponownie`
                    : state === 'extracting'
                      ? `Rozpakowywanie przyspieszenia GPU NVIDIA (CUDA)… w międzyczasie działa Vulkan/CPU`
                      : state === 'verifying'
                        ? `Sprawdzanie plików przyspieszenia GPU NVIDIA (CUDA)… w międzyczasie działa Vulkan/CPU`
                        : `Włączanie przyspieszenia GPU NVIDIA (CUDA)… w międzyczasie działa Vulkan/CPU`,
    logGroupMoreItems: (n) => `${n} więcej`,
    langMoreSummary: (name, n) => `${name} +${n}`,
  },
};
