'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function runLogLocalizationTests() {
  // Execute the complete renderer script, not a copy of its implementation.
  const source = fs.readFileSync(path.join(__dirname, '../src/renderer/features/logs.js'), 'utf8');
  const context = vm.createContext({ currentUiLang: 'ko' });
  vm.runInContext(source, context);
  const subtitle = '[00:00:01.000 --> 00:00:03.000]   Starting translation... 오류가 발생했습니다';
  const reasons = '(Translation failed: CUDA error; /videos/번역 시작.mkv)';
  const notices = [
    '로컬 번역: GPU를 사용할 수 없어 CPU로 진행합니다',
    '로컬 번역: GPU 메모리가 부족해 CPU로 진행합니다',
    '로컬 번역: 실행 정보',
    '로컬 번역: 처리 완료',
    '로컬 번역: 동시 처리를 사용할 수 없어 개별 처리로 전환합니다',
    '로컬 번역: 메모리가 부족해 같은 GPU에서 하나씩 번역으로 다시 시도합니다',
    '로컬 번역: 병렬 실행 준비에 실패해 같은 GPU에서 하나씩 번역으로 다시 시도합니다',
    '로컬 번역: 번역하지 못한 줄은 원문 그대로 둡니다',
  ];
  const translatedNotices = {
    ko: notices,
    en: [
      'Local translation: using CPU because the GPU is unavailable',
      'Local translation: using CPU because of insufficient GPU memory',
      'Local translation: runtime',
      'Local translation: completed',
      'Local translation: parallel processing unavailable; switching to one at a time',
      'Local translation: insufficient memory; retrying one at a time on the same GPU',
      'Local translation: parallel setup failed; retrying one at a time on the same GPU',
      'Local translation: kept the source text for a line that could not be translated',
    ],
    ja: [
      'ローカル翻訳: GPUを使用できないためCPUで続行します',
      'ローカル翻訳: GPUメモリが不足しているためCPUで続行します',
      'ローカル翻訳: 実行情報',
      'ローカル翻訳: 処理完了',
      'ローカル翻訳: 同時処理を利用できないため個別処理に切り替えます',
      'ローカル翻訳: メモリ不足のため、同じGPUで1件ずつ再試行します',
      'ローカル翻訳: 並列処理の準備に失敗したため、同じGPUで1件ずつ再試行します',
      'ローカル翻訳: 翻訳できなかった行は原文のまま残します',
    ],
    zh: [
      '本地翻译：GPU 不可用，改用 CPU 继续',
      '本地翻译：GPU 内存不足，改用 CPU 继续',
      '本地翻译：运行信息',
      '本地翻译：处理完成',
      '本地翻译：无法并行处理，切换为逐条处理',
      '本地翻译：内存不足，将在同一 GPU 上逐条重试',
      '本地翻译：并行处理准备失败，将在同一 GPU 上逐条重试',
      '本地翻译：无法翻译的行保留原文',
    ],
    pl: [
      'Tłumaczenie lokalne: używam CPU, ponieważ GPU jest niedostępne',
      'Tłumaczenie lokalne: używam CPU z powodu braku pamięci GPU',
      'Tłumaczenie lokalne: informacje o wykonaniu',
      'Tłumaczenie lokalne: ukończono',
      'Tłumaczenie lokalne: przetwarzanie równoległe niedostępne; przełączam na tryb pojedynczy',
      'Tłumaczenie lokalne: za mało pamięci; ponawiam pojedynczo na tym samym GPU',
      'Tłumaczenie lokalne: przygotowanie pracy równoległej nie powiodło się; ponawiam pojedynczo na tym samym GPU',
      'Tłumaczenie lokalne: wiersz, którego nie udało się przetłumaczyć, pozostaje w oryginale',
    ],
  };
  for (const lang of Object.keys(translatedNotices)) {
    context.currentUiLang = lang;
    const localize = (text) => context.localizeLog(text);
    assert.strictEqual(localize(subtitle), subtitle, lang);
    assert.strictEqual(localize(null), null);
    for (const filename of [
      '번역 시작.mkv',
      '오류.srt',
      'Starting translation....mkv',
      'Translation failed: sample.srt',
    ]) {
      // The English status prefix is shown in the interface language; the file name after it is never touched.
      const log = `Completed: /videos/${filename}`;
      const shown = localize(log);
      assert.ok(shown.endsWith(`/videos/${filename}`), `${lang}: preserve filenames: ${shown}`);
      if (lang !== 'en') assert.ok(!shown.startsWith('Completed:'), `${lang}: localized prefix: ${shown}`);
    }
    for (const newline of ['\n', '\r\n', '\r']) {
      for (let i = 0; i < notices.length; i++) {
        const input = `${notices[i]} ${reasons}${newline}${subtitle}${newline}${notices[i]} ${reasons}${newline}`;
        const expectedNotice = `${translatedNotices[lang][i]} ${reasons}`;
        const expected = `${expectedNotice}${newline}${subtitle}${newline}${expectedNotice}${newline}`;
        assert.strictEqual(localize(input), expected, `${lang}: mixed chunks and raw error reason`);
        assert.strictEqual(localize(expected), expected, `${lang}: double-localization must be harmless`);
      }
    }
  }
  const I18N = require('vm').runInNewContext(
    `${fs.readFileSync(path.join(__dirname, '../locales/i18n.js'), 'utf8')}; I18N`
  );
  for (const lang of ['ko', 'en', 'ja', 'zh', 'pl']) {
    context.currentUiLang = lang;
    context.I18N = I18N;
    const text = context.getLocalizedError('LOCAL_UNSUPPORTED_LANGUAGE: hu, xx');
    assert.ok(!text.includes('LOCAL_UNSUPPORTED') && !text.includes('{langs}'), `${lang}: localized`);
    assert.ok(text.includes(`${I18N[lang].langNames.hu} (hu)`) && text.includes('xx (xx)'), `${lang}: language names`);
  }
  const output = {
    children: [],
    appendChild(node) {
      node.isConnected = true;
      this.children.push(node);
    },
  };
  // A small stand-in for DOM elements: rows hold time/icon/text spans; textContent joins them like the DOM does.
  const fakeElement = () => {
    const el = {
      parts: [],
      text: '',
      replaceChildren(...parts) {
        this.parts = parts;
      },
      get textContent() {
        return this.parts.length ? this.parts.map((part) => part.textContent).join('') : this.text;
      },
      set textContent(value) {
        this.parts = [];
        this.text = value;
      },
    };
    return el;
  };
  context.document = { createElement: fakeElement };
  context.I18N = {};
  for (const [lang, localized] of Object.entries(translatedNotices)) {
    context.currentUiLang = lang;
    for (const notice of localized) {
      output.children = [];
      vm.runInContext('_lastLog = { fold: null, count: 0, groupEl: null }', context);
      for (let i = 0; i < 3; i++) context._appendLogLine(output, notice);
      assert.strictEqual(
        output.children.filter((node) => node.textContent.includes(notice)).length,
        3,
        `${lang}: keep local runtime/fallback/completion notices visible`
      );
    }
  }
  // 인용한 자막 원문 속 fail/중지/停止는 줄 아이콘을 바꾸지 않는다. 따옴표 밖의 상태 낱말은 그대로 분류한다.
  for (const quoted of ['fail', '중지', '停止']) {
    const line = `로컬 번역: 번역하지 못한 줄은 원문 그대로 둡니다 (3/9 "${quoted}")`;
    assert.strictEqual(context._classifyLog(line).id, 'translate', quoted);
  }
  assert.strictEqual(context._classifyLog('Translation failed: "a.srt"').id, 'error');
  assert.strictEqual(context._classifyLog('Stopped by user "a.mkv"').id, 'stop');
  assert.strictEqual(context._classifyLog('Extraction stage finished (success: 1, failed: 0)').id, 'success');
  assert.strictEqual(context._classifyLog('Extraction stage finished (success: 0, failed: 1)').id, 'error');
  // Only runs of transcript lines (and of "name 40%" download steps) fold; status lines always stay visible.
  output.children = [];
  vm.runInContext('_lastLog = { fold: null, count: 0, groupEl: null }', context);
  for (let i = 0; i < 4; i++) context._appendLogLine(output, 'Ordinary diagnostic line');
  assert.strictEqual(output.children.length, 4, 'status lines are not folded');
  output.children = [];
  vm.runInContext('_lastLog = { fold: null, count: 0, groupEl: null }', context);
  for (let i = 0; i < 5; i++) context._appendLogLine(output, `[00:00:0${i}.000 --> 00:00:0${i + 1}.000]  words ${i}`);
  assert.strictEqual(output.children.length, 3, 'transcript lines fold');
  assert.ok(output.children.at(-1).className.includes('log-group'));
  assert.ok(output.children[0].title.includes('words 0'), 'a row keeps its raw line as title');
  // A zero count is no event: summaries in every language keep the success colour.
  for (const summary of [
    '전체 작업 완료! (성공: 1개, 실패: 0개, 중지: 0개)',
    'All tasks complete! (Success: 1, Failed: 0, Stopped: 0)',
    '全作業完了！ (成功: 1件, 失敗: 0件, 停止: 0件)',
    '全部任务完成！ (成功: 1个, 失败: 0个, 停止: 0个)',
    'Wszystkie zadania zakończone! (Sukces: 1, Błędy: 0, Zatrzymane: 0)',
    '자막 추출 단계 완료 (성공: 1, 실패: 0)',
  ]) {
    assert.strictEqual(context._classifyLog(summary).id, 'success', summary);
  }
  assert.strictEqual(context._classifyLog('전체 작업 완료! (성공: 0개, 실패: 0개, 중지: 1개)').id, 'stop');
  assert.strictEqual(context._classifyLog('전체 작업 완료! (성공: 0개, 실패: 2개, 중지: 0개)').id, 'error');
  // English main-process lines are shown in Korean (and the other languages); English stays as it is.
  context.currentUiLang = 'ko';
  for (const [from, to] of [
    ['Converting audio to WAV format...', '오디오를 WAV로 바꾸는 중…'],
    ['Extraction stage finished (success: 1, failed: 0)', '자막 추출 단계 완료 (성공: 1, 실패: 0)'],
    ['Starting extraction with whisper.cpp (CPU mode)...', '자막 추출을 시작해요 (whisper.cpp, CPU)'],
    ['Auto device: using CPU', '처리 장치 자동 선택: CPU'],
    ['Starting Cohere Transcribe 2 (GPU)', 'Cohere Transcribe 2로 받아쓰기를 시작해요 (GPU)'],
    ['SRT saved: C:\\clips\\a.srt', '자막 저장: C:\\clips\\a.srt'],
    ['Sync-first SRT saved: C:\\clips\\a.srt', '자막 저장: C:\\clips\\a.srt'],
    ['GPU run failed (out of memory). Falling back to CPU...', 'GPU 실행이 실패해 CPU로 다시 시도해요 (out of memory)'],
    ['Transcribing (sync-first large-v2 lite, CPU)... 40%', '받아쓰는 중 (싱크 특화 large-v2 lite, CPU)… 40%'],
    ["Speaker change marks: 12 of 80 lines start with '-'", "화자 표시: 80줄 중 12줄 앞에 '-'를 붙였어요"],
  ]) {
    assert.strictEqual(context.localizeLog(`${from}\n`), `${to}\n`, from);
  }
  context.currentUiLang = 'en';
  assert.strictEqual(context.localizeLog('Converting audio to WAV format...'), 'Converting audio to WAV format...');
  const engineMessages = [
    [
      'Standalone Faster-Whisper-XXL r245.4 running on: CUDA',
      'Standalone Faster-Whisper-XXL 実行環境: CUDA',
      'Standalone Faster-Whisper-XXL 运行于: CUDA',
    ],
    [
      'Starting to process: /videos/Starting translation....mkv',
      '処理開始: /videos/Starting translation....mkv',
      '开始处理: /videos/Starting translation....mkv',
    ],
    ['Starting translation...', '翻訳を開始します...', '开始翻译...'],
    ['Translating... 2/3', '翻訳中... 2/3', '翻译中... 2/3'],
    ['Translation completed. Finalizing...', '翻訳が完了しました。最終処理中...', '翻译完成。正在收尾...'],
    [
      'Translation failed: Starting translation...',
      '翻訳に失敗しました: Starting translation...',
      '翻译失败: Starting translation...',
    ],
  ];
  // 긴 무음 확인 줄(시작·결과)은 네 언어로 바뀌고 숫자는 그대로 남는다.
  const gapCheck = ['긴 무음을 건너는 3줄 확인 중…', '긴 무음을 건너는 줄 확인 완료: 2줄 시작을 옮김 (3/3줄 확인)'];
  const gapCheckLocalized = {
    en: [
      'Long-silence check: checking 3 cues that span a long silence…',
      'Long-silence check completed: moved the start of 2 cues (3/3 checked)',
    ],
    ja: ['長い無音の確認: 長い無音をまたぐ3行を確認中…', '長い無音の確認完了: 2行の開始を移動 (3/3行を確認)'],
    pl: [
      'Sprawdzanie długiej ciszy: sprawdzam 3 wierszy obejmujących długą ciszę…',
      'Sprawdzanie długiej ciszy zakończone: przesunięto początek 2 wierszy (sprawdzono 3/3)',
    ],
    zh: ['长静音检查：正在检查跨越长静音的 3 行…', '长静音检查完成：已移动 2 行的开始时间（已检查 3/3 行）'],
    ko: gapCheck,
  };
  for (const [lang, expected] of Object.entries(gapCheckLocalized)) {
    context.currentUiLang = lang;
    assert.deepStrictEqual(
      gapCheck.map((line) => context.localizeLog(`${line}\n`)),
      expected.map((line) => `${line}\n`),
      lang
    );
  }
  // 빠진 말 다시 받아쓰기 줄(시작·결과)도 네 언어로 바뀌고, 결과 줄은 '건너뜀'이 아니라 완료로 분류된다.
  const skipped = [
    '받아쓰기에서 빠진 말 2곳 다시 받아쓰는 중…',
    '빠진 말 다시 받아쓰기 완료: 14줄 되찾음 (2/2곳 확인)',
  ];
  const skippedLocalized = {
    en: [
      'Missed-speech check: re-transcribing 2 stretches of speech missing from the transcription…',
      'Missed-speech check completed: recovered 14 cues (2/2 stretches checked)',
    ],
    ja: [
      '抜けた音声の確認: 文字起こしから抜けた2か所をもう一度文字起こし中…',
      '抜けた音声の確認完了: 14行を復元 (2/2か所を確認)',
    ],
    pl: [
      'Sprawdzanie brakującej mowy: ponownie transkrybuję 2 fragmentów, których brakuje w transkrypcji…',
      'Sprawdzanie brakującej mowy zakończone: odzyskano 14 wierszy (sprawdzono 2/2 fragmentów)',
    ],
    zh: ['漏识别检查：正在重新识别转写中漏掉的 2 处语音…', '漏识别检查完成：找回 14 行（已检查 2/2 处）'],
    ko: skipped,
  };
  for (const [lang, expected] of Object.entries(skippedLocalized)) {
    context.currentUiLang = lang;
    const shown = skipped.map((line) => context.localizeLog(`${line}\n`));
    assert.deepStrictEqual(
      shown,
      expected.map((line) => `${line}\n`),
      lang
    );
    assert.deepStrictEqual(
      shown.map((line) => context._classifyLog(line.trim()).id),
      ['info', 'success'],
      lang
    );
  }
  for (const [index, lang] of ['ja', 'zh'].entries()) {
    context.currentUiLang = lang;
    for (const row of engineMessages) {
      assert.strictEqual(context.localizeLog(`${row[0]}\n${subtitle}`), `${row[index + 1]}\n${subtitle}`);
    }
  }
  // Copy all: plain lines with their time, one per row; a folded row gives back each line it holds.
  const row = (time, text) => ({
    querySelector: (selector) => ({ '.log-ts': { textContent: time }, '.log-tx': { textContent: text } })[selector],
  });
  const folded = {
    foldedLines: ['10:00:03 [00:00:04.000 --> 00:00:05.000] c', '10:00:04 [00:00:05.000 --> 00:00:06.000] d'],
  };
  assert.strictEqual(
    context.activityLogText([
      row('10:00:01', 'Processing a.mp4'),
      folded,
      row('10:00:05', 'Done'),
      row('10:00:06', '  '),
    ]),
    [
      '10:00:01 Processing a.mp4',
      '10:00:03 [00:00:04.000 --> 00:00:05.000] c',
      '10:00:04 [00:00:05.000 --> 00:00:06.000] d',
      '10:00:05 Done',
    ].join('\n')
  );
  console.log(
    '[LogLocalization] actual function: mixed chunks, subtitles, filenames, raw reasons and five locales; Copy all lines (ok)'
  );
}

if (require.main === module) runLogLocalizationTests();
module.exports = runLogLocalizationTests;
