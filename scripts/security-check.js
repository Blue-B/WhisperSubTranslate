'use strict';

// Local security check (npm run security:check). Runs every step even if one fails and
// exits non-zero when any step fails, so one run shows the whole picture.
//   1. npm audit for shipped (non-dev) dependencies at high severity and above
//   2. osv-scanner on package-lock.json, only if it is installed on PATH
//   3. Electronegativity (Electron misconfiguration lint) on src/, pinned version via npx
const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ELECTRONEGATIVITY = '@doyensec/electronegativity@1.10.3';

function run(label, command, args) {
  console.log(`\n=== ${label}: ${command} ${args.join(' ')}`);
  // shell is needed on Windows to resolve npm/npx .cmd shims; arguments are fixed strings.
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  return result.status === 0;
}

function isOnPath(command) {
  const finder = process.platform === 'win32' ? 'where' : 'which';
  return spawnSync(finder, [command], { stdio: 'ignore' }).status === 0;
}

const results = [];
results.push(['npm audit (prod, high+)', run('npm audit', 'npm', ['audit', '--omit=dev', '--audit-level=high'])]);

results.push([
  'osv-scanner',
  isOnPath('osv-scanner')
    ? run('osv-scanner', 'osv-scanner', ['scan', '--lockfile=package-lock.json'])
    : 'skipped (not installed)',
]);

results.push(['electronegativity', run('electronegativity', 'npx', ['--yes', ELECTRONEGATIVITY, '-i', 'src', '-r'])]);

console.log('\n=== Summary');
let failed = false;
for (const [label, ok] of results) {
  if (ok === false) failed = true;
  console.log(`  ${ok === true ? 'PASS' : ok === false ? 'FAIL' : ok.toUpperCase()}  ${label}`);
}
process.exitCode = failed ? 1 : 0;
