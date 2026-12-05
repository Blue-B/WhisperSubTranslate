'use strict';

/**
 * Electron E2E smoke test.
 *
 * Boots the actual Electron app, waits for the main window, asserts that:
 *   1. The window opens without crashing.
 *   2. No console errors are emitted during boot/idle.
 *   3. Key IPC channels are registered and respond.
 *   4. Renderer can reach the preload bridge (`window.electronAPI`).
 *
 * Does NOT exercise whisper-cli / network / translation backends — those are
 * environment-dependent. This catches the class of "main / preload / renderer
 * wiring is broken" bugs that the unit-level smoke-test.js misses.
 *
 * Usage: node scripts/e2e-smoke.js
 * Requires: playwright (devDependency). Falls back to graceful skip if missing.
 */

const path = require('path');

// Opens the target list with MyMemory, toggles one target off and on, and leaves the engine and its state as they were.
async function checkTargetSelectable(page, code) {
  const engine = page.locator('#translationSelect');
  const engineBefore = await engine.inputValue();
  await engine.selectOption('mymemory', { force: true });
  await page.locator('#targetLanguageGroup').waitFor({ state: 'visible' });
  await page.locator('#langMsTrigger').click();
  const box = page.locator(`#targetLanguageList input[value="${code}"]`);
  const found = await box.count();
  if (found !== 1) throw new Error(`Target ${code}: expected one checkbox, found ${found}`);
  const label = (await box.locator('xpath=..').textContent()) || '';
  if (!label.includes(`(${code})`)) throw new Error(`Target ${code}: label "${label}" lacks (${code})`);
  const checkedBefore = await box.isChecked();
  await box.uncheck();
  await box.check();
  if (!(await box.isChecked())) throw new Error(`Target ${code}: checkbox cannot be checked`);
  if (!checkedBefore) await box.uncheck();
  await engine.selectOption(engineBefore, { force: true });
}
const { createE2eUserData } = require('./e2e-user-data');

const ROOT = path.resolve(__dirname, '..');
const BOOT_TIMEOUT_MS = 30_000;
const IDLE_WATCH_MS = 2_000;

let playwright;
try {
  playwright = require('playwright');
} catch (_) {
  // CI(E2E_REQUIRED=1)에서는 playwright 부재가 테스트 실패로 간주된다.
  // 로컬에서 편하게 돌릴 때는 경고 후 skip(기본 동작 유지).
  if (process.env.E2E_REQUIRED === '1') {
    console.error('[e2e-smoke] playwright not installed — E2E_REQUIRED=1, failing.');
    process.exit(1);
  }
  console.log('[e2e-smoke] playwright not installed — skipping (run `npm i -D playwright`).');
  process.exit(0);
}

const { _electron: electron } = playwright;

async function run() {
  const consoleErrors = [];
  const pageErrors = [];
  const userData = createE2eUserData('smoke');

  const electronApp = await electron.launch({
    args: ['.'],
    cwd: ROOT,
    timeout: BOOT_TIMEOUT_MS,
    env: { ...process.env, ELECTRON_DISABLE_SANDBOX: '1', E2E_SMOKE: '1', WHISPER_PORTABLE_DATA: userData },
  });

  // App-level events.
  electronApp.on('close', () => {});

  // Wait for first BrowserWindow.
  const window = await electronApp.firstWindow({ timeout: BOOT_TIMEOUT_MS });

  window.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  window.on('pageerror', (err) => pageErrors.push(String((err && err.stack) || err)));

  await window.waitForLoadState('domcontentloaded', { timeout: BOOT_TIMEOUT_MS });

  // 1. Preload bridge reachable.
  const hasAPI = await window.evaluate(() => typeof window.electronAPI === 'object' && window.electronAPI !== null);
  if (!hasAPI) throw new Error('window.electronAPI not exposed by the preload bridge');

  // 2. A no-side-effect IPC handler responds (get-current-version is pure).
  const version = await window.evaluate(async () => {
    if (typeof window.electronAPI?.getCurrentVersion === 'function') {
      return await window.electronAPI.getCurrentVersion();
    }
    return null;
  });
  if (typeof version !== 'string' || version.length === 0) {
    throw new Error('IPC get-current-version did not return a string: ' + JSON.stringify(version));
  }

  // 3. Drop zone / main UI is present (any of these selectors).
  const uiPresent = await window.evaluate(() => {
    const sel = ['.drop-zone', '.drop-stack', '#dropZone', '[data-testid="main"]'];
    return sel.some((s) => document.querySelector(s));
  });
  if (!uiPresent) throw new Error('No main UI element found in DOM');

  // A fresh profile opens the first-run setup at once; close it through the test hook to reach the main window.
  if (await window.waitForSelector('#firstRunSheet:not([hidden])', { timeout: 15000 }).catch(() => null)) {
    await window.evaluate(() => window.__E2E_HOOK__.skipFirstRun());
    await window.waitForSelector('#sheetLayer', { state: 'hidden' });
  }

  // 4. The Turkish target can be picked with an online engine.
  await checkTargetSelectable(window, 'tr');

  // 5. Idle window: let any async errors surface.
  await window.waitForTimeout(IDLE_WATCH_MS);

  await electronApp.close();

  if (consoleErrors.length || pageErrors.length) {
    console.error('[e2e-smoke] Errors observed during boot:');
    for (const e of consoleErrors) console.error('  console.error:', e);
    for (const e of pageErrors) console.error('  pageerror:', e);
    throw new Error(`E2E smoke failed: ${consoleErrors.length} console errors, ${pageErrors.length} page errors`);
  }

  console.log(`[e2e-smoke] passed. version=${version}, no console errors, no page errors.`);
}

run().catch((err) => {
  console.error('[e2e-smoke] FAILED:', (err && err.stack) || err);
  process.exit(1);
});
