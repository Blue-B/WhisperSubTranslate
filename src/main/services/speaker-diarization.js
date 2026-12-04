'use strict';

// 실험 기능: 화자가 바뀐 자막 줄 앞에 '-'를 붙인다(이름/라벨 없음).
// sherpa-onnx 화자 분리 exe(Apache-2.0) + pyannote segmentation-3.0(MIT) + 3D-Speaker CAM++(Apache-2.0)를
// CPU로 돌린다. 30분 조각, 군집 임계값 1.1.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { sha256File } = require('./verified-downloader');

const CLUSTER_THRESHOLD = 1.1;
const NEAREST_TURN_SEC = 1;
const SPEAKER_DASH_RE = /^-\s*/;

// 공식 업스트림 주소만 쓴다(자체 호스팅 없음). 아카이브는 크기+SHA-256을 고정해 받고 필요한 파일 하나만 꺼낸다.
const SPEAKER_DIARIZATION_ASSETS = Object.freeze([
  Object.freeze({
    // shortcut: 공식 배포 중 단일 exe로 동작하는 건 241MB static 아카이브뿐이다. shared 빌드(25MB)는
    // Windows 11이 System32에 둔 onnxruntime.dll 1.17을 강제로 불러 "API version 28" 오류로 실패한다.
    // 업스트림이 exe 단독 자산을 내면 그걸로 바꾼다.
    file: 'sherpa-onnx-offline-speaker-diarization.exe',
    size: 17411072,
    sha256: '40ba794e09d49d896ae8034a896cf589c17a4706677f678082f67ea533c433b6',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.1/sherpa-onnx-v2.0.1-win-x64-static-MT-Release-no-tts.tar.bz2',
    archive: Object.freeze({
      size: 241200903,
      sha256: '8e3a59fde5be843058f158cb166222a9722c44ec0ea20589768a459e39a24a9c',
      member: 'sherpa-onnx-v2.0.1-win-x64-static-MT-Release-no-tts/bin/sherpa-onnx-offline-speaker-diarization.exe',
    }),
  }),
  Object.freeze({
    file: 'pyannote-segmentation-3-0.onnx',
    size: 5992913,
    sha256: '220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2',
    archive: Object.freeze({
      size: 6958444,
      sha256: '24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488',
      member: 'sherpa-onnx-pyannote-segmentation-3-0/model.onnx',
    }),
  }),
  Object.freeze({
    file: '3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
    size: 28281164,
    sha256: 'aa3cfc16963a10586a9393f5035d6d6b57e98d358b347f80c2a30bf4f00ceba2',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
  }),
]);
const [ENGINE_ASSET, SEGMENTATION_ASSET, EMBEDDING_ASSET] = SPEAKER_DIARIZATION_ASSETS;
const SPEAKER_DIARIZATION_DOWNLOAD_BYTES = SPEAKER_DIARIZATION_ASSETS.reduce(
  (sum, asset) => sum + (asset.archive || asset).size,
  0
);

function isSpeakerDiarizationSupported(platform = process.platform, arch = process.arch) {
  return platform === 'win32' && arch === 'x64';
}

// exe는 engineDir(이 사용자만 쓰는 폴더: 다른 계정이 exe를 바꾸거나 옆에 DLL을 심지 못한다),
// onnx 모델은 인자로 넘기므로 ASCII 경로인 modelDir에 둔다. 둘이 같은 폴더일 수도 있다.
function assetPath(dirs, asset) {
  return path.join(asset === ENGINE_ASSET ? dirs.engineDir : dirs.modelDir, asset.file);
}

async function hasPinnedFile(filePath, asset) {
  return hasSize(filePath, asset.size) && (await sha256File(filePath).catch(() => null)) === asset.sha256;
}

// 크기나 mtime만 맞춘 파일은 믿지 않는다. 실행 직전마다 exe와 모델 둘의 SHA-256을 다시 계산한다(약 51MB, 1초 미만).
async function isSpeakerDiarizationInstalled(dirs) {
  for (const asset of SPEAKER_DIARIZATION_ASSETS) {
    if (!(await hasPinnedFile(assetPath(dirs, asset), asset))) return false;
  }
  return true;
}

// downloadFile(url, partialPath, label, onPercent, { size, sha256 })는 검증 다운로더,
// extractArchiveMember(archivePath, member, destDir)는 tar 추출이다(transcription.js가 넘긴다).
async function installSpeakerDiarization(dirs, { downloadFile, extractArchiveMember, onProgress = () => {} }) {
  fs.mkdirSync(dirs.engineDir, { recursive: true });
  fs.mkdirSync(dirs.modelDir, { recursive: true });
  // 추출 중 앱이 꺼지면 .extract-* 폴더가 남는다. 설치는 한 번에 하나만 도니 시작할 때 지운다.
  for (const dir of new Set([dirs.engineDir, dirs.modelDir])) {
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith('.extract-')) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
    }
  }
  const partials = [];
  try {
    await installAssets(dirs, partials, { downloadFile, extractArchiveMember, onProgress });
  } catch (error) {
    // 취소·실패하면 받던 아카이브(최대 241MB)를 지운다. 앱 안에는 따로 지울 방법이 없다.
    for (const partial of partials) {
      try {
        fs.rmSync(partial, { force: true, maxRetries: 3 }); // Windows may still hold the handle briefly
      } catch (_error) {}
    }
    throw error;
  }
}

async function installAssets(dirs, partials, { downloadFile, extractArchiveMember, onProgress }) {
  let doneBytes = 0;
  for (const asset of SPEAKER_DIARIZATION_ASSETS) {
    const target = assetPath(dirs, asset);
    const dir = path.dirname(target);
    const download = asset.archive || asset;
    if (!(await hasPinnedFile(target, asset))) {
      const partial = path.join(dir, `${path.posix.basename(new URL(asset.url).pathname)}.partial`);
      partials.push(partial);
      await downloadFile(
        asset.url,
        partial,
        asset.file,
        (percent) =>
          onProgress(((doneBytes + (percent / 100) * download.size) / SPEAKER_DIARIZATION_DOWNLOAD_BYTES) * 100),
        { size: download.size, sha256: download.sha256 }
      );
      if (asset.archive) {
        const staging = fs.mkdtempSync(path.join(dir, '.extract-'));
        try {
          // 압축 풀기(약 50초) 동안 퍼센트가 멈춰 보이지 않게 단계 이름을 보낸다.
          onProgress(((doneBytes + download.size) / SPEAKER_DIARIZATION_DOWNLOAD_BYTES) * 100, 'extracting');
          await extractArchiveMember(partial, asset.archive.member, staging);
          const extracted = path.join(staging, ...asset.archive.member.split('/'));
          if ((await sha256File(extracted)) !== asset.sha256) {
            throw new Error(`${asset.file}: SHA-256 verification failed after extraction`);
          }
          fs.renameSync(extracted, target);
        } finally {
          fs.rmSync(staging, { recursive: true, force: true });
        }
        fs.rmSync(partial, { force: true });
      } else {
        fs.renameSync(partial, target);
      }
    }
    doneBytes += download.size;
    onProgress((doneBytes / SPEAKER_DIARIZATION_DOWNLOAD_BYTES) * 100);
  }
}

function hasSize(filePath, size) {
  try {
    return fs.statSync(filePath).size === size;
  } catch (_error) {
    return false;
  }
}

// stdout 줄 형식: "12.345 -- 15.678 speaker_01". 설정/진행 줄은 무시한다.
function parseDiarizationOutput(text) {
  const turns = [];
  for (const line of String(text).split(/\r?\n/)) {
    const match = line.match(/^\s*(\d+(?:\.\d+)?) -- (\d+(?:\.\d+)?) (speaker_\d+)\s*$/);
    if (match) turns.push({ start: Number(match[1]), end: Number(match[2]), speaker: match[3] });
  }
  return turns;
}

// onSpawn(child)으로 호출자가 중지 시 죽일 수 있게 프로세스를 넘긴다. 0이 아닌 종료는 reject.
// 호출자가 바로 전에 isSpeakerDiarizationInstalled(dirs)로 해시를 확인한다.
function runSpeakerDiarization(wavPath, { dirs, threads, timeoutMs, onSpawn = () => {}, onProgress = () => {} }) {
  return new Promise((resolve, reject) => {
    const args = [
      `--segmentation.pyannote-model=${assetPath(dirs, SEGMENTATION_ASSET)}`,
      `--embedding.model=${assetPath(dirs, EMBEDDING_ASSET)}`,
      `--segmentation.num-threads=${threads}`,
      `--embedding.num-threads=${threads}`,
      `--clustering.cluster-threshold=${CLUSTER_THRESHOLD}`,
      wavPath,
    ];
    let child;
    try {
      child = spawn(assetPath(dirs, ENGINE_ASSET), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      reject(error);
      return;
    }
    onSpawn(child);
    let stdout = '';
    let stderrTail = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stderrTail = (stderrTail + text).slice(-2000);
      const matches = [...text.matchAll(/progress (\d+(?:\.\d+)?)%/g)];
      if (matches.length) onProgress(Number(matches[matches.length - 1][1]));
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) return resolve(parseDiarizationOutput(stdout));
      const lastLine = stderrTail.trim().split(/\r?\n/).pop() || '';
      reject(new Error(timedOut ? 'speaker diarization timed out' : `exit ${code ?? signal}: ${lastLine}`));
    });
  });
}

// 조각(30분 WAV)의 상대 시각을 절대 시각으로 옮기고 [from, to)로 자른다. 조각마다 화자 번호가
// 따로 매겨지므로 prefix로 구분한다(조각 경계의 첫 줄은 화자 변화로 표시될 수 있다).
function offsetSpeakerTurns(turns, offsetSec, fromSec, toSec, prefix) {
  const out = [];
  for (const turn of turns) {
    const start = Math.max(turn.start + offsetSec, fromSec);
    const end = Math.min(turn.end + offsetSec, toSec);
    if (end > start) out.push({ start, end, speaker: `${prefix}${turn.speaker}` });
  }
  return out;
}

// 줄마다 겹치는 시간이 가장 긴 화자. 겹침이 없으면 1초 안의 가장 가까운 구간, 그것도 없으면 앞 줄 화자를 잇는다.
function assignCueSpeakers(cues, turns) {
  const speakers = [];
  for (const cue of cues) {
    const overlap = new Map();
    for (const turn of turns) {
      const seconds = Math.min(cue.end, turn.end) - Math.max(cue.start, turn.start);
      if (seconds > 0) overlap.set(turn.speaker, (overlap.get(turn.speaker) || 0) + seconds);
    }
    let speaker = null;
    let best = 0;
    for (const [candidate, seconds] of overlap) {
      if (seconds > best) [speaker, best] = [candidate, seconds];
    }
    if (!speaker) {
      let nearest = NEAREST_TURN_SEC;
      for (const turn of turns) {
        const distance = Math.max(turn.start - cue.end, cue.start - turn.end);
        if (distance < nearest) [speaker, nearest] = [turn.speaker, distance];
      }
    }
    speakers.push(speaker || speakers[speakers.length - 1] || null);
  }
  return speakers;
}

const SRT_TIME_RE = /(\d+):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{3})/;
const toSeconds = (h, m, s, ms) => Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;

// 스타일 (b): 앞 줄과 화자가 다르면 줄 앞에 '-'. 첫 줄과 화자를 모르는 줄에는 붙이지 않는다.
function markSpeakerChanges(srtText, turns) {
  const blocks = String(srtText)
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/);
  const cues = [];
  blocks.forEach((block, blockIndex) => {
    const lines = block.split('\n');
    const timeIndex = lines.findIndex((line) => line.includes('-->'));
    const match = timeIndex >= 0 ? lines[timeIndex].match(SRT_TIME_RE) : null;
    if (match && lines[timeIndex + 1]?.trim()) {
      cues.push({
        blockIndex,
        textIndex: timeIndex + 1,
        start: toSeconds(match[1], match[2], match[3], match[4]),
        end: toSeconds(match[5], match[6], match[7], match[8]),
      });
    }
  });
  const speakers = assignCueSpeakers(cues, turns);
  let marked = 0;
  for (let i = 1; i < cues.length; i++) {
    if (!speakers[i] || !speakers[i - 1] || speakers[i] === speakers[i - 1]) continue;
    const lines = blocks[cues[i].blockIndex].split('\n');
    if (!splitSpeakerDash(lines[cues[i].textIndex]).dash) lines[cues[i].textIndex] = `-${lines[cues[i].textIndex]}`;
    blocks[cues[i].blockIndex] = lines.join('\n');
    marked++;
  }
  return { text: blocks.join('\n\n'), marked, cues: cues.length };
}

// 번역 전 줄 앞 '-' 하나를 떼고, 번역 뒤 다시 붙인다.
function splitSpeakerDash(text) {
  const value = String(text);
  return SPEAKER_DASH_RE.test(value)
    ? { dash: true, text: value.replace(SPEAKER_DASH_RE, '') }
    : { dash: false, text: value };
}

module.exports = {
  SPEAKER_DIARIZATION_ASSETS,
  SPEAKER_DIARIZATION_DOWNLOAD_BYTES,
  assignCueSpeakers,
  installSpeakerDiarization,
  isSpeakerDiarizationInstalled,
  isSpeakerDiarizationSupported,
  markSpeakerChanges,
  offsetSpeakerTurns,
  parseDiarizationOutput,
  runSpeakerDiarization,
  splitSpeakerDash,
};
