#!/usr/bin/env node
'use strict';

// Development only: serves a locally built NVIDIA pack to a packaged build, so the first-run download and the
// "GPU acceleration" states can be tried without a published release. See docs/CUDA-PACK-DEV.md.
//
//   node scripts/dev-cuda-pack-server.js <root> [port]     (default port 8765)
//
// <root>/<release>/WhisperSubTranslate-cuda-pack-<packVersion>.zip and the same name with ".sha256" are served with
// Range support, e.g. <root>/v2.6.0/... (the release tag in src/main/services/cuda-pack-layout.js).
const fs = require('fs');
const http = require('http');
const path = require('path');

const root = path.resolve(process.argv[2] || '.');
const port = Number(process.argv[3] || 8765);

http
  .createServer((request, response) => {
    const file = path.join(root, decodeURIComponent(new URL(request.url, 'http://x').pathname));
    if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      response.writeHead(404);
      return response.end();
    }
    const size = fs.statSync(file).size;
    const range = /bytes=(\d+)-(\d*)/.exec(request.headers.range || '');
    const start = range ? Number(range[1]) : 0;
    const end = range && range[2] ? Number(range[2]) : size - 1;
    response.writeHead(range ? 206 : 200, {
      'content-length': end - start + 1,
      'accept-ranges': 'bytes',
      ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
    });
    if (request.method === 'HEAD') return response.end();
    fs.createReadStream(file, { start, end }).pipe(response);
  })
  .listen(port, '127.0.0.1', () => console.log(`pack server on http://127.0.0.1:${port} serving ${root}`));
