'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');

const MiB = 1024 ** 2;
const translated = (text) => `번역문 ${[...text].reduce((sum, char) => sum + char.charCodeAt(0), 0)}`;

function fixture(options = {}) {
  const filename = path.join(__dirname, '../src/main/services/local-translator.js');
  const source = fs
    .readFileSync(filename, 'utf8')
    .replaceAll("await import('node-llama-cpp')", "require('node-llama-cpp')");
  const realRequire = createRequire(filename);
  const state = {
    active: 0,
    maxActive: 0,
    loads: [],
    contexts: new Set(),
    attempts: 0,
    starts: [],
    unsafeDisposals: 0,
    notices: [],
    fallbacks: [],
    clock: 0,
    prompts: [],
    maxTokens: [],
    smiCalls: [],
  };
  const native = {
    async getLlama({ gpu }) {
      const cpu = gpu === false;
      return {
        gpu: cpu ? false : options.backend || 'cuda',
        vramPaddingSize: 491 * MiB,
        async setVramCap(bytes) {
          state.vramCap = bytes;
        },
        async dispose() {},
        async getVramState() {
          if (options.queryFailure) throw new Error('VRAM query failed');
          return { free: options.free ?? (options.lowMemory ? 128 * MiB : 2048 * MiB) };
        },
        async loadModel(loadOptions) {
          state.loads.push(cpu ? 'cpu' : 'gpu');
          state.capAtLoad = state.vramCap;
          // node-llama-cpp 3.22 defaults this to "auto"; the evals were measured with it off.
          assert.strictEqual(loadOptions.defaultContextFlashAttention, false, 'pin flash attention off');
          return {
            gpuLayers: cpu ? 0 : options.partial ? 12 : 33,
            fileInsights: {
              totalLayers: 33,
              estimateContextResourceRequirements({ flashAttention }) {
                assert.strictEqual(typeof flashAttention, 'boolean', 'the V1 estimator reads "auto" as enabled');
                if (options.estimateFailure) throw new Error('Unknown model architecture');
                return { gpuVram: options.contextVram ?? 128 * MiB, cpuRam: 32 * MiB };
              },
            },
            async dispose() {
              if (state.active) state.unsafeDisposals++;
              assert.strictEqual(state.active, 0, 'model must outlive all evaluations');
            },
            async createContext({ sequences = 1, createSignal }) {
              state.attempts++;
              state.clock += options.setupCost || 0;
              assert.strictEqual(sequences, 1, 'never share a native context between concurrent cues');
              if (options.waitForAllocationAbort && state.contexts.size) {
                await new Promise((_resolve, reject) =>
                  createSignal.addEventListener('abort', () => reject(createSignal.reason), { once: true })
                );
              }
              if ((options.allocationFailure || options.allocationError) && state.contexts.size) {
                throw new Error(options.allocationError || 'Insufficient memory for context');
              }
              let assigned = false;
              const context = {
                id: state.attempts,
                batchSize: 512,
                flashAttention: options.flashAttention ?? false,
                busy: false,
                getSequence() {
                  assert.strictEqual(assigned, false, 'one sequence per independent context');
                  assigned = true;
                  return context;
                },
                async dispose() {
                  if (state.active) state.unsafeDisposals++;
                  assert.strictEqual(state.active, 0, 'drain every evaluation before disposing contexts');
                  state.contexts.delete(context);
                },
              };
              state.contexts.add(context);
              return context;
            },
          };
        },
      };
    },
    LlamaChatSession: class {
      constructor({ contextSequence }) {
        this.sequence = contextSequence;
      }
      resetChatHistory() {
        assert.strictEqual(this.sequence.busy, false, 'never reset a running prompt');
      }
      async prompt(prompt, { signal, maxTokens }) {
        const context = this.sequence;
        assert.strictEqual(context.busy, false);
        context.busy = true;
        state.active++;
        state.maxActive = Math.max(state.maxActive, state.active);
        const text = prompt.includes('[Source Text]\n')
          ? prompt.split('[Source Text]\n')[1]
          : prompt.slice(prompt.indexOf('\n\n') + 2);
        state.starts.push(text);
        state.prompts.push(prompt);
        state.maxTokens.push(maxTokens);
        try {
          if (options.waitForAbort) {
            await new Promise((_resolve, reject) => {
              if (signal.aborted) reject(signal.reason);
              else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
            });
          } else {
            await new Promise((resolve) => setTimeout(resolve, context.id % 4 === 1 ? 5 : 1));
          }
          if (options.cost) state.clock += options.cost(state.contexts.size) / state.contexts.size;
          // `stall(text, n)`: the n-th prompt for this source outlasts the prompt timeout (a GPU stall).
          if (options.stall?.(text, state.starts.filter((start) => start === text).length)) {
            throw new Error('LOCAL_TIMEOUT: local model operation exceeded 180000ms');
          }
          if (options.promptFailure && state.contexts.size > 1) throw new Error('CUDA OOM');
          if (options.mixedFailure && state.contexts.size > 1) {
            throw new Error(context.id % 2 ? 'LOCAL_UNTRANSLATED: test' : 'Unexpected native failure');
          }
          if (options.genericFailure) throw new Error('Unexpected native failure');
          if (options.echo) return text;
          if (options.leftover) return text === '関西' ? '간사이.' : `${translated(text)} 関西`;
          // 1.8B: a sound left half in kana ('카ンドー'), and the kana alone comes back unchanged.
          if (options.kanaLeftover) return text === 'ンドー' ? 'ンドー' : `카ンドー ${translated(text)}`;
          // `answers`: what the model says for a cue alone and in a group; `groupAnswers`: only in a group.
          if (!prompt.includes('delimiters')) return options.answers?.[text] ?? translated(text);
          if (options.groupTimeout) throw new Error('LOCAL_TIMEOUT: local model operation exceeded 180000ms');
          // A repetition loop runs until the token cap (one character per token here).
          if (options.runaway) return `${translated(text.split(' | ')[0])} | ${'아'.repeat(maxTokens)}`;
          const parts = text.split(' | ');
          // Output as long as its source, so only a moved delimiter changes a part's length share.
          const sized = parts.map((part) => '말'.repeat(part.length));
          if (options.proportional) return sized.join(' | ');
          if (options.swap) return [sized[0], sized[2], sized[1], sized[3]].join(' | ');
          if (options.split) {
            const half = sized[2].length >> 1;
            return [sized[0] + sized[1], sized[2].slice(0, half), sized[2].slice(half), sized[3]].join(' | ');
          }
          if (options.drift) return translated(text); // delimiters lost
          if (options.residue) return parts.map((part) => `${translated(part)}の`).join(' | ');
          if (options.fullwidth) return parts.map(translated).join(' ｜ ');
          if (options.leak) return `Keep the delimiters.\n\n${parts.map(translated).join(' | ')}`;
          if (options.inlineLeak) return `Keep the delimiters.\n${parts.map(translated).join(' | ')}`;
          // 7B ja→ko: 'はい' came back as the particle '은' alone.
          if (options.loneParticle) return ['은', ...parts.slice(1).map(translated)].join(' | ');
          // The style instruction translated back into Korean instead of one cue's text.
          if (options.styleEcho)
            return ['드라마 자막처럼 자연스러운 구어체로', ...parts.slice(1).map(translated)].join(' | ');
          // 1.8B ja→ko: a part came back as the instruction itself, every other check passed.
          if (options.instructionEcho)
            return ['모두들 정확히 같은 구분 기호를 유지해야 해요', ...parts.slice(1).map(translated)].join(' | ');
          return parts
            .map((part) => options.groupAnswers?.[part] ?? options.answers?.[part] ?? translated(part))
            .join(' | ');
        } finally {
          state.active--;
          context.busy = false;
        }
      }
    },
  };
  const context = vm.createContext({
    module: { exports: {} },
    __dirname: path.dirname(filename),
    // `smi` runs the module as on Windows with a scripted nvidia-smi answer (a string, or an Error);
    // without it the module must not see the host platform, or a Windows host would call the real nvidia-smi.
    process: Object.create(process, {
      platform: { value: options.smi === undefined ? 'linux' : 'win32' },
      env: { value: { ...process.env, SystemRoot: 'C:\\Windows', WST_LOCAL_STYLE: options.style } },
    }),
    console: { log() {}, warn() {} },
    setTimeout,
    clearTimeout,
    AbortController,
    performance: options.cost ? { now: () => state.clock } : performance,
    require(name) {
      if (name === './error-logger')
        return {
          logError(scope, message, error) {
            state.fallbacks.push({ scope, message, error });
            options.logger?.logError(scope, message, error);
          },
        };
      if (name === 'node-llama-cpp') return native;
      if (name === 'electron') return { app: { getPath: () => '/fixture' } };
      if (name === 'child_process')
        return {
          execFile(file, args, _options, callback) {
            state.smiCalls.push([file, ...args]);
            if (options.smi instanceof Error) callback(options.smi);
            else callback(null, { stdout: options.smi, stderr: '' });
          },
        };
      if (name === 'os') return { ...realRequire(name), freemem: () => (options.lowRam ? 128 * MiB : 4096 * MiB) };
      return realRequire(name);
    },
  });
  vm.runInContext(source, context);
  vm.runInContext(
    'ensureModelIntegrity = async () => {}; isModelInstalled = () => true; _maybeCleanupLegacy = () => {};',
    context
  );
  const api = context.module.exports;
  api.setMainWindow({
    isDestroyed: () => false,
    webContents: { send: (_channel, notice) => state.notices.push(notice) },
  });
  return { api, state, context };
}

// Resource tests count one prompt per cue, so they opt out of cue grouping.
async function collect(api, texts, device = 'auto', concurrency, groupSize = 1) {
  const results = [];
  for await (const result of api.translateLocalBatch(texts, 'ko', device, 'mt3-1.8b', concurrency, groupSize)) {
    results.push(result);
  }
  return results;
}

async function until(predicate) {
  const deadline = Date.now() + 2000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, 'fixture did not reach its expected state');
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function runLocalBatchTests() {
  const texts = Array.from({ length: 32 }, (_, index) => `sentence number ${index}`);
  for (const [options, expected] of [
    [{}, 2],
    [{ device: 'cpu' }, 1],
    [{ partial: true }, 1],
    [{ backend: 'vulkan' }, 1],
    [{ lowMemory: true }, 1],
    [{ lowRam: true }, 1],
    [{ queryFailure: true }, 1],
    [{ estimateFailure: true }, 1],
    [{ contextVram: NaN }, 1],
    [{ concurrency: 1 }, 1],
    [{ free: 640 * MiB }, 2],
    [{ free: 768 * MiB }, 2],
    [{ concurrency: 4 }, 4],
  ]) {
    const { api, state } = fixture(options);
    const results = await collect(api, texts, options.device, options.concurrency ?? 2);
    assert.deepStrictEqual(
      results.map((r) => r.index),
      texts.map((_, index) => index)
    );
    assert.deepStrictEqual(
      results.map((r) => r.translation),
      texts.map(translated)
    );
    assert.strictEqual(state.maxActive, expected, JSON.stringify(options));
    assert.strictEqual(state.loads.length, 1, 'share one model, not one model per request');
    assert.strictEqual(state.fallbacks.length, 0, 'normal resource admission is not a runtime failure');
    assert.ok(
      state.notices.some((n) => n.includes(`workers=${expected}`)),
      'show actual concurrency'
    );
    assert.ok(
      state.notices.some((n) => n.includes('seconds=')),
      'show elapsed time'
    );
    await api.unloadModel();
    assert.strictEqual(state.contexts.size, 0);
  }
  // Identical policy for short/medium/long jobs: no 32/256-cue cap of two.
  // Virtual timings exercise selection without host scheduler noise.
  for (const count of [31, 50, 255, 512])
    for (const [options, expected] of [
      [{ cost: () => 10 }, 8],
      [{ cost: (workers) => workers * 10 }, 1],
      [{ cost: (workers) => (workers <= 2 ? 10 : workers * 10) }, 2],
      [{ cost: () => 10, free: 768 * MiB }, 3],
      [{ cost: () => 10, device: 'cpu' }, 1],
      [{ cost: () => 10, promptFailure: true }, 1],
      [{ cost: () => 10, allocationFailure: true }, 1],
    ]) {
      const { api, state } = fixture(options);
      const long = Array.from({ length: count }, (_, i) => `Sample ${i} ${'word '.repeat(i % 10)}`);
      const results = await collect(api, long, options.device);
      assert.strictEqual(state.contexts.size, expected, `selected concurrency: ${JSON.stringify(options)}`);
      assert.deepStrictEqual(
        results.map((r) => r.index),
        long.map((_, i) => i)
      );
      assert.deepStrictEqual(
        results.map((r) => r.translation),
        long.map((text) => translated(text.trim()))
      );
      assert.strictEqual(state.unsafeDisposals, 0);
      assert.strictEqual(state.fallbacks.length, options.promptFailure || options.allocationFailure ? 1 : 0);
      if (expected === 8) {
        assert.strictEqual(state.starts.length, count + 1 + 8 * 3, 'reuse baseline results in ordered output');
      }
      await api.unloadModel();
    }
  {
    const { api, state } = fixture({ cost: () => 10 });
    const long = Array(512).fill('A sentence to translate');
    const results = [];
    for await (const r of api.translateLocalBatch(long, 'ko', 'auto', 'mt3-7b-q6')) results.push(r);
    assert.strictEqual(results.length, 512);
    assert.strictEqual(state.contexts.size, 8, '7B uses the same admission and speed policy');
    await api.unloadModel();
  }
  {
    const { api, state } = fixture({ mixedFailure: true });
    await assert.rejects(collect(api, Array(512).fill('Calibration fatal error')), /Unexpected native failure/);
    assert.strictEqual(state.unsafeDisposals, 0);
    assert.strictEqual(state.contexts.size, 0);
    await api.unloadModel();
  }
  {
    const { api, state } = fixture({ waitForAbort: true });
    const work = collect(api, Array(512).fill('Calibration cancellation'));
    await until(() => state.active === 1);
    api.abortTranslation();
    await assert.rejects(work, /ABORTED/);
    assert.strictEqual(state.contexts.size, 0);
    assert.strictEqual(state.unsafeDisposals, 0);
    await api.unloadModel();
  }
  {
    const { api, state } = fixture({ cost: () => 10 });
    const sparse = ['', ...Array(300).fill('x'.repeat(4000)), ...texts.slice(0, 8)];
    await collect(api, sparse);
    assert.strictEqual(state.maxActive, 1, 'count valid translatable cues, not input array length');
    await api.unloadModel();
  }
  {
    const { api, state } = fixture({ cost: (workers) => 5.5 * workers + 4.5, setupCost: 10 });
    await collect(
      api,
      Array.from({ length: 50 }, (_, i) => `Short job ${i}`)
    );
    assert.strictEqual(state.contexts.size, 2);
    assert.strictEqual(state.maxActive, 2, 'weak measured scaling cannot repay a four-context probe');
    assert.strictEqual(state.starts.length, 59, 'only warmup and the two-context probe add work');
    await api.unloadModel();
  }
  {
    const { api, state } = fixture({ cost: () => 10 });
    const sparse = ['', 'x'.repeat(4000), ...texts];
    const results = await collect(api, sparse);
    assert.strictEqual(results[0].translation, '');
    assert.match(results[1].error.message, /LOCAL_TEXT_TOO_LONG/);
    assert.deepStrictEqual(
      results.slice(2).map((r) => r.translation),
      texts.map(translated)
    );
    assert.strictEqual(state.contexts.size, 8, 'reused samples retain original indices after invalid cues');
    await api.unloadModel();
  }
  for (const count of [1, 8, 9, 16]) {
    const { api, state } = fixture({ cost: () => 10 });
    await collect(api, texts.slice(0, count));
    assert.strictEqual(state.maxActive, 1, 'skip probes that cannot repay even ideal scaling');
    assert.strictEqual(state.starts.length, count + (count > 8 ? 1 : 0), 'do not translate the baseline twice');
    await api.unloadModel();
  }
  for (const options of [
    { allocationFailure: true },
    { allocationError: 'Failed to create context' },
    { promptFailure: true },
  ]) {
    const { api, state } = fixture(options);
    assert.strictEqual((await collect(api, texts)).length, texts.length);
    assert.deepStrictEqual(state.loads, ['gpu'], 'memory downshift must keep the same GPU model');
    assert.strictEqual(state.contexts.size, 1);
    assert.strictEqual(state.fallbacks.length, 1);
    const report = state.fallbacks[0];
    assert.strictEqual(report.scope, 'local:parallel-fallback');
    assert.ok(report.message.includes(`stage=${options.promptFailure ? 'calibration' : 'context-creation'}`));
    assert.ok(report.message.includes('model=mt3-1.8b, backend=cuda, gpuLayers=33'));
    assert.ok(report.message.includes('attemptedWorkers=2, retryWorkers=1'));
    assert.strictEqual(
      report.error.message,
      options.allocationError || (options.promptFailure ? 'CUDA OOM' : 'Insufficient memory for context')
    );
    const reason = options.allocationError ? '병렬 실행 준비에 실패해' : '메모리가 부족해';
    assert.ok(state.notices.some((n) => n.includes(reason) && n.includes('같은 GPU에서 하나씩 번역으로 다시 시도')));
    const attempts = state.attempts;
    await collect(api, texts);
    assert.strictEqual(state.fallbacks.length, 1, 'do not repeat a past error on each next job');
    assert.strictEqual(state.attempts, attempts, 'remember a failed parallel attempt until explicit unload');
    await api.unloadModel();
    await collect(api, texts);
    assert.ok(state.attempts > attempts + 1, 'explicit unload allows a new parallel attempt');
    assert.strictEqual(state.unsafeDisposals, 0);
    await api.unloadModel();
  }
  {
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'wst-fallback-log-'));
    const loggerPath = path.join(__dirname, '../src/main/services/error-logger.js');
    const loggerModule = { exports: {} };
    vm.runInNewContext(fs.readFileSync(loggerPath, 'utf8'), {
      require: createRequire(loggerPath),
      module: loggerModule,
      __dirname: path.dirname(loggerPath),
    });
    const logger = loggerModule.exports;
    logger.setElectronApp({ getPath: () => dir });
    const { api, state } = fixture({ promptFailure: true, logger });
    try {
      const results = await collect(api, texts, 'auto', 2);
      assert.deepStrictEqual(
        results.map((r) => r.translation),
        texts.map(translated)
      );
      assert.strictEqual(state.fallbacks.length, 1);
      const saved = fs.readFileSync(logger.getLogPath(), 'utf8');
      assert.match(saved, /\[local:parallel-fallback\]/);
      assert.match(
        saved,
        /stage=translation, model=mt3-1\.8b, backend=cuda, gpuLayers=33, workersBefore=2, attemptedWorkers=2, retryWorkers=1/
      );
      assert.match(saved, /Error: CUDA OOM\n\s+at/);
      assert.ok(saved.includes('같은 GPU에서 하나씩 번역으로 다시 시도합니다'));
      assert.strictEqual(logger.getDiagnosticSummary().lastFailure, 'gpu');
      assert.strictEqual(state.contexts.size, 1);
      assert.strictEqual(state.unsafeDisposals, 0);
    } finally {
      await api.unloadModel();
      fs.rmSync(dir, { recursive: true, force: true }); // Only this test's mkdtemp fixture.
    }
  }
  {
    const { api, state } = fixture({ cost: () => 10 });
    await collect(api, texts);
    await collect(api, texts, 'auto', 1);
    assert.strictEqual(state.contexts.size, 1, 'switching to sequential frees extra contexts');
    await collect(api, texts);
    assert.strictEqual(state.contexts.size, 8, 'switching back restores eligible contexts');
    assert.strictEqual(state.loads.length, 1);
    await api.unloadModel();
  }
  {
    const { api, state } = fixture({ waitForAbort: true });
    const first = collect(api, texts, 'auto', 2);
    await until(() => state.active === 2);
    const waiting = collect(api, texts, 'auto', 2);
    const unloading = api.unloadModel();
    const finished = Promise.allSettled([first, waiting, unloading]);
    api.abortTranslation();
    const outcomes = await finished;
    assert.deepStrictEqual(
      outcomes.map((o) => o.status),
      ['rejected', 'rejected', 'fulfilled']
    );
    assert.strictEqual(state.active, 0);
    assert.strictEqual(state.starts.length, 2, 'cancel must not launch the next window or waiting job');
    assert.strictEqual(state.unsafeDisposals, 0);
  }
  {
    const { api, state } = fixture({ waitForAllocationAbort: true });
    const work = collect(api, texts, 'auto', 2);
    await until(() => state.attempts === 2);
    api.abortTranslation();
    await assert.rejects(work, /ABORTED/);
    assert.strictEqual(state.starts.length, 0);
    assert.strictEqual(state.contexts.size, 0);
    assert.strictEqual(state.fallbacks.length, 0, 'cancellation is not a recovered failure');
    await api.unloadModel();
  }
  {
    const { api, state } = fixture({ allocationError: 'Unexpected native failure' });
    await assert.rejects(collect(api, texts), /Unexpected native failure/);
    assert.strictEqual(state.attempts, 2, 'unrelated setup errors must still propagate');
    assert.strictEqual(state.fallbacks.length, 0);
    assert.strictEqual(state.contexts.size, 0);
    await api.unloadModel();
  }
  {
    const { api, state } = fixture({ genericFailure: true });
    await assert.rejects(collect(api, texts, 'auto', 2), /Unexpected native failure/);
    assert.strictEqual(state.attempts, 2, 'do not hide unrelated failures as a memory downshift');
    assert.strictEqual(state.fallbacks.length, 0);
    assert.strictEqual(state.active, 0);
    assert.strictEqual(state.unsafeDisposals, 0);
    await api.unloadModel();
  }
  {
    const { api, state } = fixture();
    for await (const result of api.translateLocalBatch(texts, 'ko', 'auto', 'mt3-1.8b', 2)) {
      assert.strictEqual(result.index, 0);
      break;
    }
    assert.strictEqual(state.active, 0);
    assert.strictEqual(state.starts.length, 2, 'bounded window, not background prefetch of the whole file');
    assert.strictEqual(await api.translateLocal('after early return', 'ko'), translated('after early return'));
    await api.unloadModel();
  }
  {
    const { api, state } = fixture();
    await assert.rejects(api.translateLocal('x'.repeat(4000), 'ko'), /LOCAL_TEXT_TOO_LONG/);
    assert.strictEqual(state.loads.length, 0, 'reject oversized input before downloading/loading');
    const results = await collect(api, ['', 'x'.repeat(4000), 'valid sentence']);
    assert.strictEqual(results[0].translation, '');
    assert.match(results[1].error.message, /LOCAL_TEXT_TOO_LONG/);
    assert.strictEqual(results[2].translation, translated('valid sentence'));
    assert.strictEqual(state.maxActive, 1, 'only one remaining valid cue needs a context');
    await api.unloadModel();
  }
  {
    const { api, state } = fixture({ echo: true });
    const results = await collect(api, texts, 'auto', 2);
    assert.ok(results.every((r) => /LOCAL_UNTRANSLATED/.test(r.error?.message)));
    assert.strictEqual(state.starts.length, texts.length * 2, 'one retry per cue in the same independent context');
    // A kana-only sound the model echoes twice (1.8B: 'ちょちょちょちょ') is written in Hangul for Korean, not kept.
    const sounds = await collect(api, ['-ちょちょちょちょ', 'キッ', 'うふふ', '-え?']);
    assert.deepStrictEqual(
      sounds.map((r) => r.translation),
      ['-초초초초', '킷', '우후후', '-에?']
    );
    // Real kana words are not sounds: they stay LOCAL_UNTRANSLATED (kept in the source and reported by translator.js).
    const words = await collect(api, ['そうですね', 'ありがとう', 'だめ', 'いいよ']);
    assert.ok(
      words.every((r) => /LOCAL_UNTRANSLATED/.test(r.error?.message)),
      JSON.stringify(words)
    );
    for (const sound of ['ああ', 'あははは', 'まあまあまあ', 'はぁ', 'きゃっ', 'ちょ、ちょ、ちょ'])
      assert.ok(api.isKanaSound(sound), sound);
    for (const word of ['そうですね', 'ありがとう', 'だめ', 'いいよ', 'もしもし', 'いろいろ', 'うちくい', '食べる'])
      assert.ok(!api.isKanaSound(word), word);
    await api.unloadModel();
  }
  {
    // A cue that is only a Japanese interjection gets fixed Korean text without a prompt (the models gave 'よいしょ' → '요이쇼',
    // 'ふふふ' → '푸푸푸'); ambiguous words and cues with any real word stay with the model.
    const { api } = fixture();
    for (const [source, korean] of [
      ['よいしょ', '영차'],
      ['よっこいしょ', '영차'],
      ['よいしょっと', '영차'],
      ['ヨイショ', '영차'],
      ['よいしょ。', '영차。'],
      ['-よいしょ', '-영차'],
      ['- よいしょ！', '- 영차！'],
      ['ふふ', '후후'],
      ['ふふふ', '후후후'],
      ['-ふふふふふ', '-후후후후후'],
      ['ふふふ…', '후후후…'],
    ])
      assert.strictEqual(api.fixedKoreanInterjection(source, 'ko'), korean, source);
    for (const source of [
      'よし行こう',
      'よし',
      'うん',
      'はい',
      'ああ',
      'あはは',
      'うふふ',
      'ふ',
      'え?',
      'いやいや',
      'まあまあまあまあまあまあ',
      'ちょっと',
      'ちょちょちょちょ',
      'よいしょ、じゃあ行きますね',
      'よいしょ、よいしょ',
      'よいしょ 行く',
      '-よいしょ、ふふふ',
      '',
    ])
      assert.strictEqual(api.fixedKoreanInterjection(source, 'ko'), null, source);
    for (const targetLang of ['en', 'ja', 'zh', 'th', 'vi'])
      assert.strictEqual(api.fixedKoreanInterjection('よいしょ', targetLang), null, targetLang);
    await api.unloadModel();
  }
  {
    // The style instruction is off by default: every prompt stays byte-identical to the one shipped before it existed.
    const { api } = fixture();
    const group = ['a', 'b'];
    assert.strictEqual(
      api.buildTranslationPrompt('x', 'ko'),
      'Translate the following segment into Korean, without additional explanation.\n\nx'
    );
    assert.strictEqual(api.buildTranslationPrompt('x', 'zh'), '把下面的文本翻译成中文，不要额外解释。\n\nx');
    assert.strictEqual(
      api.buildGroupPrompt(group, 'ko'),
      'Please accurately translate the following text into Korean.\n' +
        'You must retain the exact same number of delimiters in the translation. Strictly do not omit, escape, ' +
        'or translate these symbols, and pay close attention to their placement.\n\na | b'
    );
    assert.strictEqual(
      api.buildGroupPrompt(group, 'zh'),
      '请将以下文本准确翻译为中文。\n你必须在译文中保留等量的分隔符，绝对不可遗漏、转义或翻译该符号，并注意分隔符的位置。\n\na | b'
    );
    // Even with the override switched off nothing changes; 'all' turns it on for every target.
    const off = fixture({ style: 'off' }).api;
    for (const lang of ['ko', 'ja', 'zh', 'th']) {
      assert.strictEqual(off.buildTranslationPrompt('x', lang), api.buildTranslationPrompt('x', lang), lang);
      assert.strictEqual(off.buildGroupPrompt(group, lang), api.buildGroupPrompt(group, lang), lang);
    }
    const style =
      'natural spoken Korean as in drama subtitles, not literal, keeping the same politeness level as the source';
    const on = fixture({ style: 'all' }).api;
    assert.strictEqual(
      on.buildGroupPrompt(['はい', 'そうですね'], 'ko'),
      `Please accurately translate the following text into Korean. Note that the translation style must strictly conform to [${style}].\n` +
        'You must retain the exact same number of delimiters in the translation. Strictly do not omit, escape, ' +
        'or translate these symbols, and pay close attention to their placement.\n\nはい | そうですね'
    );
    assert.strictEqual(
      on.buildGroupPrompt(['Hi', 'Bye'], 'ja'),
      'Please accurately translate the following text into Japanese. Note that the translation style must strictly conform to ' +
        '[natural spoken Japanese as in drama subtitles, not literal, keeping the same politeness level as the source].\n' +
        'You must retain the exact same number of delimiters in the translation. Strictly do not omit, escape, ' +
        'or translate these symbols, and pay close attention to their placement.\n\nHi | Bye'
    );
    assert.strictEqual(
      on.buildTranslationPrompt('Hello', 'zh'),
      '请将以下文本翻译为中文。\n注意翻译的风格要严格符合【natural spoken Chinese as in drama subtitles, not literal, keeping the same politeness level as the source】\n\nHello'
    );
    assert.strictEqual(
      on.buildTranslationPrompt('Hello', 'th'),
      'Please translate the following text into Thai. Note that the translation style must strictly conform to ' +
        '[natural spoken Thai as in drama subtitles, not literal, keeping the same politeness level as the source]:\n\nHello'
    );
    assert.match(
      on.buildGroupPrompt(['Hi', 'Bye'], 'zh'),
      /^请将以下文本准确翻译为中文。\n注意翻译的风格要严格符合【natural spoken Chinese .*】。\n你必须在译文中保留等量的分隔符/
    );
    // The allowlist applies per target; 'off' beats it.
    for (const [options, koStyled, jaStyled] of [
      [{}, true, false],
      [{ style: 'off' }, false, false],
      [{ style: 'all' }, true, true],
    ]) {
      const { api: listed, context } = fixture(options);
      vm.runInContext("STYLE_TARGETS.add('ko')", context);
      assert.strictEqual(listed.buildTranslationPrompt('x', 'ko').includes('drama subtitles'), koStyled);
      assert.strictEqual(listed.buildTranslationPrompt('x', 'ja').includes('drama subtitles'), jaStyled);
    }
    // The group checks still hold with the instruction in the prompt: delimiters stay 1:1, and a part that is the
    // instruction echoed back (ko rendering) marks its group suspect, but only while the instruction is in use.
    const cues = ['line a', 'line b', 'line c', 'line d'];
    for (const [options, starts] of [
      [{ style: 'all' }, 1],
      [{ style: 'all', styleEcho: true }, 1 + 4],
      [{ styleEcho: true }, 1],
    ]) {
      const { api: styled, state } = fixture(options);
      const results = await collect(styled, cues, 'auto', 1, 4);
      assert.deepStrictEqual(
        results.map((r) => r.translation),
        options.styleEcho && !options.style
          ? ['드라마 자막처럼 자연스러운 구어체로', ...cues.slice(1).map(translated)]
          : cues.map(translated)
      );
      assert.strictEqual(state.starts.length, starts, JSON.stringify(options));
      assert.strictEqual(state.prompts[0].includes('drama subtitles'), Boolean(options.style));
      await styled.unloadModel();
    }
  }
  for (const groupSize of [1, 4]) {
    const cues = ['line a', 'よいしょ。', 'line b', '-ふふふ', 'よし行こう', 'うん', 'よいしょ、じゃあ行きますね'];
    const { api, state } = fixture();
    const results = await collect(api, cues, 'auto', 1, groupSize);
    assert.deepStrictEqual(
      results.map((r) => r.translation),
      ['line a', '영차.', 'line b', '-후후후', 'よし行こう', 'うん', 'よいしょ、じゃあ行きますね'].map((text, i) =>
        [1, 3].includes(i) ? text : translated(text)
      )
    );
    assert.ok(
      !state.starts.some((start) => /よいしょ。|ふふふ/.test(start) && !start.includes('じゃあ')),
      `no prompt for a fixed interjection: ${groupSize}`
    );
    await api.unloadModel();
  }
  {
    // Other targets keep asking the model.
    const { api, state } = fixture();
    const results = [];
    for await (const r of api.translateLocalBatch(['よいしょ', 'ふふふ'], 'en', 'auto', 'mt3-1.8b', 1, 1))
      results.push(r);
    assert.deepStrictEqual(
      results.map((r) => r.translation),
      ['よいしょ', 'ふふふ'].map(translated)
    );
    assert.ok(['よいしょ', 'ふふふ'].every((source) => state.starts.includes(source)));
    await api.unloadModel();
  }
  {
    // Neighbouring cues share one delimiter prompt; empty, multi-line and pipe cues stay single.
    const cues = [
      'line a',
      'line b',
      '',
      'line c',
      'two\nlines',
      'pipe | cue',
      'line d',
      'line e',
      'line f',
      'line g',
      'line h',
    ];
    const expected = cues.map((cue) => (cue.trim() ? translated(cue.trim()) : cue));
    for (const [options, starts] of [
      [{}, 6], // [a b] '' [c] [two] [pipe] [d e f g] [h]
      [{ drift: true }, 6 + 6],
      [{ residue: true }, 6 + 6],
      [{ leak: true }, 6], // echoed instruction before a blank line is dropped, cues kept
      [{ inlineLeak: true }, 6 + 6],
      [{ instructionEcho: true }, 6 + 6], // a part that is the delimiter instruction marks its group suspect
      [{ loneParticle: true }, 6 + 6], // a part that is only a Korean particle marks its group suspect
      [{ fullwidth: true }, 6], // zh/ja answers may use the fullwidth delimiter
      [{ groupTimeout: true }, 6 + 6], // a group that outlasts the prompt timeout is redone per cue
      [{ runaway: true }, 6 + 6], // a repetition loop stops at the source-sized cap and the group is redone per cue
    ]) {
      const { api, state } = fixture(options);
      const results = await collect(api, cues, 'auto', 1, 4);
      assert.deepStrictEqual(
        results.map((r) => r.index),
        cues.map((_, i) => i)
      );
      assert.deepStrictEqual(
        results.map((r) => r.translation),
        expected,
        JSON.stringify(options)
      );
      assert.strictEqual(
        state.starts.length,
        starts,
        `grouped prompts, then per-cue retry: ${JSON.stringify(options)}`
      );
      await api.unloadModel();
    }
  }
  {
    // One stalled cue is retried once, then kept as a per-cue failure; only a run of stalled cues stops the file.
    const cues = texts.slice(0, 6);
    const stalled =
      (...indexes) =>
      (text) =>
        indexes.some((i) => text === cues[i]);
    for (const [options, groupSize, failed, starts] of [
      [{ stall: (text, n) => text === cues[1] && n === 1 }, 1, [], 6 + 1],
      [{ stall: stalled(1, 2, 4) }, 1, [1, 2, 4], 6 + 3],
      [{ stall: stalled(1), groupTimeout: true }, 4, [1], 2 + 6 + 1],
    ]) {
      const { api, state } = fixture(options);
      const results = await collect(api, cues, 'auto', 1, groupSize);
      assert.deepStrictEqual(
        results.map((r) => r.index),
        cues.map((_, i) => i)
      );
      cues.forEach((cue, i) => {
        if (failed.includes(i)) assert.match(results[i].error.message, /^LOCAL_UNTRANSLATED: timed out twice/);
        else assert.strictEqual(results[i].translation, translated(cue), JSON.stringify(results[i]));
      });
      assert.strictEqual(state.starts.length, starts, `one retry per stalled cue: ${groupSize}`);
      await api.unloadModel();
    }
    {
      // A stalled speed-probe sample does not fail the job either: it falls back to one worker and is redone in order.
      let prompts = 0;
      const { api, state } = fixture({ cost: () => 10, stall: () => ++prompts === 1 });
      const long = Array.from({ length: 64 }, (_, i) => `Sample ${i}`);
      const results = await collect(api, long);
      assert.deepStrictEqual(
        results.map((r) => r.translation),
        long.map(translated)
      );
      assert.strictEqual(state.contexts.size, 1);
      await api.unloadModel();
    }
    const { api, state } = fixture({ stall: stalled(1, 2, 3) });
    await assert.rejects(collect(api, cues, 'auto', 1), /LOCAL_TIMEOUT: 3 cues in a row timed out twice/);
    assert.strictEqual(state.contexts.size, 0, 'a stopped job releases its contexts');
    assert.strictEqual(state.starts.length, 1 + 3 * 2, 'nothing runs after the third stalled cue');
    await api.unloadModel();
  }
  {
    // A partly offloaded model whose prompt outlasts the timeout is stalled by another program using the GPU
    // (a partly offloaded 7B): the job moves to the CPU after the first timeout and redoes the same cues.
    const cues = texts.slice(0, 6);
    for (const [groupSize, cpuPrompts] of [
      [4, 2], // [a b c d] [e f]
      [1, 6],
    ]) {
      const stalledGpu = fixture({ partial: true, stall: () => stalledGpu.state.loads.at(-1) === 'gpu' });
      const { api, state } = stalledGpu;
      const results = await collect(api, cues, 'auto', 1, groupSize);
      assert.deepStrictEqual(
        results.map((r) => r.translation),
        cues.map(translated),
        `every cue is translated on the CPU: group${groupSize}`
      );
      assert.deepStrictEqual(state.loads, ['gpu', 'cpu']);
      assert.strictEqual(state.starts.length, 1 + cpuPrompts, 'one stalled prompt, no retry on the stalled GPU');
      assert.strictEqual(
        state.notices.filter((notice) => /GPU 메모리가 부족해 CPU로 진행합니다/.test(notice)).length,
        1
      );
      assert.strictEqual(state.contexts.size, 1, 'the stalled GPU context is released');
      // Like the other CPU fallbacks, the next job stays on the CPU until the model is unloaded.
      await collect(api, cues.slice(0, 2), 'auto', 1, groupSize);
      assert.deepStrictEqual(state.loads, ['gpu', 'cpu']);
      await api.unloadModel();
    }
    // A fully offloaded model keeps the per-cue retry: its timeout is not a layer-fit problem.
    const { api, state } = fixture({ stall: (text, n) => text === cues[1] && n === 1 });
    await collect(api, cues, 'auto', 1);
    assert.deepStrictEqual(state.loads, ['gpu']);
    await api.unloadModel();
  }
  {
    // The output cap follows the source: 2 * (3 * chars + 15) tokens per cue, at most the 1024 safety cap.
    const { api, state } = fixture();
    await collect(api, ['line d', 'line e', 'line f', 'line g', 'x'.repeat(400)], 'auto', 1, 4);
    assert.deepStrictEqual(state.maxTokens, [4 * 2 * (6 * 3 + 15), 1024]);
    await api.unloadModel();
  }
  {
    // Delimiters moved with the count intact still put text on the wrong cue; the group is redone per cue.
    const cues = [
      "Just didn't work out, Walter.",
      'Well, it would have worked out',
      "if you'd been satisfied with just being editor and reporter,",
      'but not you.',
    ];
    for (const [options, starts] of [
      [{ proportional: true }, 1],
      [{ swap: true }, 1 + 4],
      [{ split: true }, 1 + 4],
    ]) {
      const { api, state } = fixture(options);
      const results = await collect(api, cues, 'auto', 1, 4);
      assert.deepStrictEqual(
        results.map((r) => r.index),
        [0, 1, 2, 3]
      );
      assert.deepStrictEqual(
        results.map((r) => r.translation),
        options.proportional ? cues.map((cue) => '말'.repeat(cue.length)) : cues.map(translated),
        `1:1 alignment: ${JSON.stringify(options)}`
      );
      assert.strictEqual(state.starts.length, starts, JSON.stringify(options));
      await api.unloadModel();
    }
  }
  {
    {
      // An empty cue in a non-first worker slot must stay empty, not take the previous cue's translation.
      const { api, state } = fixture({ flashAttention: 'auto' });
      const results = [];
      for await (const r of api.translateLocalBatch(['a', '', 'b'], 'ko', 'auto', 'mt3-7b-q4', 2)) results.push(r);
      assert.strictEqual(state.contexts.size, 2, 'the empty cue runs in the second slot');
      assert.deepStrictEqual(
        results.map((r) => r.translation),
        [translated('a'), '', translated('b')]
      );
      assert.ok(!state.starts.includes(''), 'no prompt with an empty source');
      await api.unloadModel();
    }
    for (const modelId of ['mt3-1.8b', 'mt3-7b-q4']) {
      const { api, state } = fixture();
      for await (const _r of api.translateLocalBatch(texts.slice(0, 8), 'ko', 'auto', modelId, 1));
      assert.ok(
        state.notices.some((n) => n.includes('cues=group4')),
        `${modelId} groups cues`
      );
      assert.strictEqual(state.starts.length, 2);
      await api.unloadModel();
    }
    for (const [targetLang, prompts, notice] of [
      ['th', 8, 'cues=group1'], // Thai: grouping lowered COMET on TED talks, so one cue per prompt
      ['ko', 2, 'cues=group4'],
    ]) {
      const { api, state } = fixture();
      for await (const _r of api.translateLocalBatch(texts.slice(0, 8), targetLang, 'auto', 'mt3-1.8b', 1));
      // The fixture answers in Hangul, so non-Korean targets also get residue prompts; count the cue prompts only.
      assert.strictEqual(
        state.prompts.filter((prompt) => prompt.includes('sentence number')).length,
        prompts,
        targetLang
      );
      assert.strictEqual(
        state.prompts.some((prompt) => prompt.includes('delimiters')),
        targetLang !== 'th'
      );
      assert.ok(
        state.notices.some((n) => n.includes(notice)),
        `${targetLang}: ${notice}`
      );
      await api.unloadModel();
    }
    // Interview dialogue changes speaker almost every line; a group spans the changes and each '-' comes back,
    // also for an SRT that already has the marks when the speaker setting is off.
    for (const speakerDashes of [true, false]) {
      const { api, state } = fixture();
      const local = require('../src/main/services/local-translator');
      const realBatch = local.translateLocalBatch;
      local.translateLocalBatch = api.translateLocalBatch;
      try {
        const Translator = require('../src/main/services/translator');
        const translator = new Translator();
        translator.speakerDashes = speakerDashes;
        translator.localProcessingMode = 'sequential';
        const cues = texts.slice(0, 8).map((text, i) => (i % 2 ? `-${text}` : text));
        const srt = cues.map((text, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i},900\n${text}`).join('\n\n') + '\n';
        const out = await translator.translateSRTContent(srt, 'local', 'ko');
        assert.deepStrictEqual(
          state.starts.map((start) => start.split(' | ').length),
          [4, 4],
          'groups cross speaker changes'
        );
        assert.ok(!state.starts.some((start) => /(^|\| )-/.test(start)), "the '-' is not sent to the model");
        assert.deepStrictEqual(
          out.split('\n\n').map((block) => block.split('\n')[2]),
          texts.slice(0, 8).map((text, i) => (i % 2 ? `-${translated(text)}` : translated(text)))
        );
      } finally {
        local.translateLocalBatch = realBatch;
        await api.unloadModel();
      }
    }
  }
  {
    const { api, state } = fixture({ echo: true });
    const results = await collect(api, texts.slice(0, 4), 'auto', 1, 4);
    assert.ok(
      results.every((r) => /LOCAL_UNTRANSLATED/.test(r.error?.message)),
      'per-cue errors survive grouping'
    );
    assert.strictEqual(state.starts.length, 1 + 4 * 2);
    await api.unloadModel();
  }
  {
    const { api } = fixture({ genericFailure: true });
    await assert.rejects(collect(api, texts.slice(0, 4), 'auto', 1, 4), /Unexpected native failure/);
    await api.unloadModel();
  }
  {
    // A leftover source word is translated alone and swapped in; Japanese/Chinese targets keep kanji.
    const { api, state } = fixture({ leftover: true });
    const results = await collect(api, texts.slice(0, 3));
    assert.deepStrictEqual(
      results.map((r) => r.translation),
      texts.slice(0, 3).map((text) => `${translated(text)} 간사이`)
    );
    assert.strictEqual(state.starts.length, 3 * 2);
    const ja = [];
    for await (const r of api.translateLocalBatch(texts.slice(0, 1), 'ja', 'auto', 'mt3-1.8b', 1, 1)) ja.push(r);
    assert.strictEqual(ja[0].translation, `${translated(texts[0])} 関西`);
    await api.unloadModel();
  }
  {
    // 1.8B ja→ko: kana spelled in Hangul passed every group check. The group is redone
    // per cue; a cue still spelled alone is kept in the source and reported, but a sound cue spelled in Hangul is meant.
    const cues = ['どうっていう', '制しちゃったじゃないですか', 'まあまあまあ', 'そうですね'];
    const spelled = {
      どうっていう: '도우테이우',
      制しちゃったじゃないですか: '제시치타타자니데스카',
      まあまあまあ: '마아마아마아',
    };
    {
      const { api, state } = fixture({ groupAnswers: spelled });
      const results = await collect(api, cues, 'auto', 1, 4);
      assert.deepStrictEqual(
        results.map((r) => r.translation),
        cues.map(translated)
      );
      assert.strictEqual(state.starts.length, 1 + 4, 'one group prompt, then one prompt per cue');
      await api.unloadModel();
    }
    {
      const { api, state } = fixture({ answers: spelled });
      const results = await collect(api, cues, 'auto', 1, 4);
      assert.match(results[0].error.message, /^LOCAL_UNTRANSLATED/);
      assert.match(results[1].error.message, /^LOCAL_UNTRANSLATED/);
      assert.deepStrictEqual(
        results.slice(2).map((r) => r.translation),
        ['마아마아마아', translated('そうですね')]
      );
      assert.strictEqual(state.starts.length, 1 + 2 * 2 + 1 + 1, 'a spelled cue is asked twice alone');
      await api.unloadModel();
    }
    // Calibration lines (13,567 past ja→ko pairs): real translations, loanwords, names and short answers are not spelling.
    const { isTransliteration } = fixture().api;
    assert.ok(isTransliteration('도우테이우', 'どうっていう', 'ko'));
    assert.ok(isTransliteration('제시치타타자니데스카', '制しちゃったじゃないですか', 'ko'));
    assert.ok(!isTransliteration('도우테이우', 'どうっていう', 'ja'));
    for (const [source, output] of [
      ['なみさんいます?', '나미 씨 있나요?'],
      ['やきんやけとかじゃないですか', '야킨야케가 아닌가요?'], // a misheard 夜勤明け, half translated (score 0.71)
      ['はい', '네'],
      ['うん', '응'],
      ['もちろん', '물론'],
      ['どうですか?', '어떻습니까?'],
      ['カメラとかおしゃべりして', '카메라로 이야기하면서'],
      ['まあまあまあまあまあまあ', '마아마아마아마아마아'],
      ['あ、いや、ちょ、あ', '아, 아니, 조, 아'],
    ])
      assert.ok(!isTransliteration(output, source, 'ko'), source);
  }
  {
    // 1.8B ja→ko: inside a group a です/ます line came back as 반말 and a spoken line as a memo-style noun ending.
    // Only that cue is asked again alone; the answer is kept if it no longer slips, otherwise the grouped one stays.
    const cues = ['あ、僕は大丈夫です', '女性経験がない', '好みですね', 'そうですね'];
    const groupAnswers = {
      'あ、僕は大丈夫です': '아, 나는 괜찮아',
      女性経験がない: '여성 경험이 없음',
      好みですね: '마음에 드네',
    };
    {
      const answers = {
        'あ、僕は大丈夫です': '아, 저는 괜찮아요',
        女性経験がない: '여성 경험이 없어요',
        好みですね: '취향이네',
      };
      const { api, state } = fixture({ groupAnswers, answers });
      const results = await collect(api, cues, 'auto', 1, 4);
      assert.deepStrictEqual(
        results.map((r) => r.translation),
        ['아, 저는 괜찮아요', '여성 경험이 없어요', '마음에 드네', translated('そうですね')]
      );
      assert.deepStrictEqual(state.starts, [cues.join(' | '), ...cues.slice(0, 3)], 'only the slipped cues are redone');
      await api.unloadModel();
    }
    {
      // A redo that fails (the cue echoed twice) keeps the grouped answer instead of the source line.
      const { api, state } = fixture({ groupAnswers, answers: Object.fromEntries(cues.map((cue) => [cue, cue])) });
      const results = await collect(api, cues.slice(0, 2), 'auto', 1, 4);
      assert.deepStrictEqual(
        results.map((r) => r.translation),
        ['아, 나는 괜찮아', '여성 경험이 없음']
      );
      assert.strictEqual(state.starts.length, 1 + 2 * 2);
      await api.unloadModel();
    }
    {
      // The same answers for another target language are not Korean endings.
      const { api, state } = fixture({ groupAnswers });
      const results = [];
      for await (const r of api.translateLocalBatch(cues, 'ja', 'auto', 'mt3-1.8b', 1)) results.push(r);
      assert.strictEqual(results[0].translation, '아, 나는 괜찮아');
      assert.strictEqual(state.starts.length, 1);
      await api.unloadModel();
    }
    const { isRegisterSlip } = fixture().context;
    for (const [output, source] of [
      ['여성 경험이 없음', '女性経験がない'],
      ['전혀 할 수 없을 것 같음.', '全然できそう'],
      ['이미 했음', 'もうやった'],
      ['20분간 중단됨', '２０分間中断する'],
      ['경기에서 같은 행동을 함', '同じことをした'],
      ['아, 나는 괜찮아', 'あ、僕は大丈夫です'],
      ['마음에 드네', '好みですね'],
      ['한쪽 구석에서 해보겠어?', '一角なんでやってみますか?'],
      ['그는 확신에 차 있었다.', '彼は確信に満ちていました。'],
      ['"괜찮아."', '「大丈夫です」'], // quoted speech: the closing quote is not the ending
      ['봐 줘', '見てください'],
    ])
      assert.ok(isRegisterSlip(output, source, 'ko'), output);
    for (const [output, source] of [
      ['그 사람의 마음', 'あの人の心です'], // nouns ending in 음/함/임
      ['이번이 처음', '今回が初めてです'],
      ['(웃음)', '(笑)'],
      ['죽음', '死'],
      ['얼음', '氷です'],
      ['솔직함', '率直さ'],
      ['명함', '名刺です'],
      ['함', '箱'],
      ['책임', '責任です'],
      ['아, 저는 괜찮아요', 'あ、僕は大丈夫です'],
      ['괜찮습니다.', '大丈夫です。'],
      ['네', 'そうです'], // the polite yes, not the ending -네
      ['해 봅시다', 'やってみましょう'],
      ['아, 나는 괜찮아', 'あ、俺は大丈夫'], // a plain source line may be 반말
      ['차이인데', '違いですが'], // the sentence runs on into the next cue
      ['"괜찮아요"라고 했어', '「大丈夫です」と言った'], // polite only inside the quote
      ['그는 "괜찮아"라고 말했어요', '彼は「大丈夫」と言いました'],
      ['It is fine', '大丈夫です'],
    ])
      assert.ok(!isRegisterSlip(output, source, 'ko'), output);
    assert.ok(!isRegisterSlip('아, 나는 괜찮아', 'あ、僕は大丈夫です', 'ja'), 'Korean target only');
  }
  {
    // Hy-MT keeps Japanese punctuation in Korean; other targets keep theirs.
    const answers = {
      こんにちは: '안녕하세요。',
      'ど、ど、どうすれば': '어、어、어떻게 해야 하나요？',
      '4。': '4。',
      本当: '정말？그래，좋아！',
      'あ、': '아、',
    };
    const { api } = fixture({ answers });
    const ko = await collect(api, Object.keys(answers), 'auto', 1, 4);
    assert.deepStrictEqual(
      ko.map((r) => r.translation),
      ['안녕하세요.', '어, 어, 어떻게 해야 하나요?', '4.', '정말? 그래, 좋아!', '아,']
    );
    const zh = [];
    for await (const r of api.translateLocalBatch(['こんにちは'], 'zh', 'auto', 'mt3-1.8b', 1, 1)) zh.push(r);
    assert.strictEqual(zh[0].translation, '안녕하세요。');
    await api.unloadModel();
  }
  {
    // Kana the model keeps even alone is written in Hangul (ン/ッ as final consonants, ー dropped) for Korean only.
    const { api } = fixture({ kanaLeftover: true });
    const results = await collect(api, texts.slice(0, 1));
    assert.strictEqual(results[0].translation, `칸도 ${translated(texts[0])}`);
    assert.strictEqual(
      api.kanaToHangul('키ッ / -헤ー, / -え, / ちょっと / シャワー / 관西'),
      '킷 / -헤, / -에, / 촛토 / 샤와 / 관西'
    );
    // Standard spellings for ふ/う/し + small vowel; a stretched vowel (はぁ, せぇ) stays one syllable.
    assert.strictEqual(
      api.kanaToHangul(
        'ファン / フォーク / ウィンドウ / ウェブ / ウォーター / シェア / ジェット / ヵ / ヶ / はぁ / せぇ'
      ),
      '판 / 포쿠 / 윈도우 / 웨부 / 워타 / 셰아 / 젯토 / 카 / 케 / 하 / 세'
    );
    await api.unloadModel();
  }
  {
    // Windows CUDA counts VRAM other apps hold as free; the layer fit must use what nvidia-smi measures.
    const { api, state } = fixture({ smi: '2202, 6144\r\n' });
    await collect(api, texts.slice(0, 2), 'auto', 1);
    assert.deepStrictEqual(state.smiCalls, [
      [
        path.join('C:\\Windows', 'System32', 'nvidia-smi.exe'),
        '--query-gpu=memory.used,memory.total',
        '--format=csv,noheader,nounits',
      ],
    ]);
    assert.strictEqual(state.capAtLoad, (6144 - 2202 - 491) * MiB, 'cap the fit before the model loads');
    await api.unloadModel();
  }
  for (const smi of [new Error('nvidia-smi not found'), '1000, 6144\n1000, 8192', 'N/A, N/A']) {
    // No reading, several GPUs or an unparsable answer keep node-llama-cpp's own estimate.
    const { api, state } = fixture({ smi });
    const results = await collect(api, texts.slice(0, 2), 'auto', 1);
    assert.deepStrictEqual(
      results.map((r) => r.translation),
      texts.slice(0, 2).map(translated)
    );
    assert.strictEqual(state.vramCap, undefined, String(smi));
    await api.unloadModel();
  }
  {
    const { api, state } = fixture();
    await collect(api, texts.slice(0, 2), 'auto', 1);
    assert.deepStrictEqual(state.smiCalls, [], 'only Windows CUDA is measured');
    await api.unloadModel();
  }
  console.log(
    '[LocalBatch] resource/speed selection, Windows VRAM cap, independent contexts, short-job guard, order, fallback, cancellation, cue grouping and lifecycle (ok)'
  );
}

if (require.main === module)
  runLocalBatchTests().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
module.exports = runLocalBatchTests;
