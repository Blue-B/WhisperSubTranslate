// `npm start`: launch Electron as a GUI app on every platform.
// A shell that exports ELECTRON_RUN_AS_NODE=1 would make the electron binary behave as plain Node, so it is removed.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const electronBinary = require('electron');
// Without a setuid chrome-sandbox (or with none), Electron on Linux crashes at start unless the sandbox is turned off.
const sandboxMode = () => {
  try {
    return fs.statSync(path.join(path.dirname(electronBinary), 'chrome-sandbox')).mode;
  } catch (_error) {
    return 0;
  }
};
const sandboxUnavailable = process.platform === 'linux' && !(sandboxMode() & 0o4000);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const launchArgs = [...(sandboxUnavailable ? ['--no-sandbox'] : []), '--expose-gc', '.', ...process.argv.slice(2)];
if (sandboxUnavailable)
  console.warn(
    '[start] chrome-sandbox lacks setuid bit — launching with --no-sandbox (reduced security). To fix: sudo chown root:root <electron>/chrome-sandbox && sudo chmod 4755 <electron>/chrome-sandbox'
  );
const electronProcess = spawn(electronBinary, launchArgs, { stdio: 'inherit', env });
// Pass Electron's end on: the same signal, or its exit code (0 when it has none).
electronProcess.on('exit', (exitCode, exitSignal) =>
  exitSignal ? process.kill(process.pid, exitSignal) : process.exit(exitCode ?? 0)
);
