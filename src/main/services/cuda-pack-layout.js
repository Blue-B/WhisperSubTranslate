'use strict';

// What the NVIDIA CUDA pack contains and where it belongs, shared by the app (cuda-pack.js), afterPack and the pack
// build script. Paths are relative to the packaged app's `resources` folder and use '/'.

// The CUDA 12 backend of whisper.cpp plus the cuBLAS/cudart it shares with node-llama-cpp's CUDA backends.
const PACK_WHISPER_FILES = ['ggml-cuda.dll', 'cublas64_12.dll', 'cublasLt64_12.dll', 'cudart64_12.dll'].map(
  (name) => `whisper-cpp/${name}`
);

// node-llama-cpp's CUDA 13 build and its CUDA 12 fallback ("-ext"); both are resolved by import('@node-llama-cpp/<name>').
const LLAMA_SCOPE_DIR = 'app.asar.unpacked/node_modules/@node-llama-cpp';
const PACK_LLAMA_PACKAGES = ['win-x64-cuda', 'win-x64-cuda-ext'].map((name) => `${LLAMA_SCOPE_DIR}/${name}`);

// Release (tag) whose assets carry the pack with this packVersion: the first release that shipped it.
const PACK_RELEASES = Object.freeze({
  'cuda-wc1.9.1-nlc3.22.3-cu12': 'v2.6.0',
});

const PACK_ASSET_PREFIX = 'WhisperSubTranslate-cuda-pack-';

function packAssetName(packVersion) {
  return `${PACK_ASSET_PREFIX}${packVersion}.zip`;
}

module.exports = { PACK_WHISPER_FILES, PACK_LLAMA_PACKAGES, PACK_RELEASES, packAssetName };
