# Trying the NVIDIA acceleration pack without a published release (development only)

The packaged Windows app downloads the NVIDIA pack from the GitHub release of the same version. Before that release
exists (or offline), the first-run setup shows "내려받을 곳에서 가속 파일을 찾지 못했어요" / "Couldn't connect to the
download address" with _Try again_ and _Start without GPU acceleration for now_. The app keeps working on Vulkan/CPU.

To test the real download against a local server:

1. Build the app (`npm run build-win`). `afterPack` moves the CUDA files to `dist2/cuda-pack`.
2. Zip it the way the release does (checks it against `cuda-pack-manifest.json`):
   `node scripts/build-cuda-pack.js dist2/cuda-pack mock-pack/v2.6.0/WhisperSubTranslate-cuda-pack-<packVersion>.zip`
   (`<packVersion>` and the `v2.6.0` folder come from `src/main/services/cuda-pack-layout.js` / `cuda-pack-manifest.json`;
   the script also writes the `.sha256` next to the zip).
3. Serve it: `node scripts/dev-cuda-pack-server.js mock-pack 8765`
4. Start the app with `WST_DEV_PACK=1` and `WST_CUDA_PACK_ORIGIN=http://127.0.0.1:8765`.

`WST_CUDA_PACK_ORIGIN` is honoured only when `WST_DEV_PACK=1` is also set, and only for a loopback `http://` address
(`127.0.0.1`, `localhost`, `[::1]`); any other value is ignored, so it cannot redirect the download of a release build to another host. The downloaded files are still
verified against the manifest (size and SHA-256) before anything is linked.
