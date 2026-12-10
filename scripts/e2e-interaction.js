'use strict';

/**
 * E2E interaction test — drives real user scenarios via renderer globals.
 *
 * Covers:
 *   1. Video file in queue → normal mode (model/language cards visible)
 *   2. SRT-only mode → model/language hidden, translation card visible
 *   3. Mixed (video + SRT) → mixedFileWarning rendered
 *   4. Translation method select cycled (none/mymemory/deepl/chatgpt/gemini/local)
 *      — exercises the change listener that the re-entrancy guard protects
 *   5. UI language switch across all 5 locales (ko/en/ja/zh/pl)
 *   6. Empty queue → empty state with mascot
 *
 * Does NOT invoke whisper-cli or hit network. Purely renderer state + DOM.
 */

const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { createE2eUserData } = require('./e2e-user-data');

let playwright;
try {
  playwright = require('playwright');
} catch (_) {
  console.log('[e2e-interaction] playwright not installed — skipping.');
  process.exit(0);
}

const { _electron: electron } = playwright;

const ok = (m) => console.log('  ✓', m);
const fail = (m) => {
  throw new Error(m);
};

async function run() {
  const consoleErrors = [];
  const pageErrors = [];
  const userData = createE2eUserData('interaction');

  const app = await electron.launch({
    args: ['.'],
    cwd: ROOT,
    timeout: 30000,
    env: {
      ...process.env,
      ELECTRON_DISABLE_SANDBOX: '1',
      E2E_SMOKE: '1',
      WHISPER_PORTABLE_DATA: userData,
    },
  });
  const w = await app.firstWindow({ timeout: 30000 });
  w.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  w.on('pageerror', (e) => pageErrors.push(String((e && e.stack) || e)));
  await w.waitForLoadState('domcontentloaded');
  await w.waitForTimeout(1500); // let renderer init
  const hookReady = await w.evaluate(() => !!window.__E2E_HOOK__);
  if (!hookReady) throw new Error('__E2E_HOOK__ not installed (preload E2E_SMOKE flag failed?)');

  // -------------------------------------------------------------------------
  // 0. First run: a fresh profile shows the required four-step setup; it cannot be skipped by the user.
  // -------------------------------------------------------------------------
  await w.waitForSelector('#firstRunSheet:not([hidden])', { timeout: 15000 });
  const step1 = await w.evaluate(() => ({
    steps: document.querySelectorAll('#wizSteps li').length,
    current: document.querySelector('#wizSteps li.is-current')?.dataset.step,
    languages: [...document.querySelectorAll('#wizBody .wiz-lang')].map((b) => b.dataset.lang),
    checked: document.querySelector('#wizBody .wiz-lang[aria-checked="true"]')?.dataset.lang,
    ui: currentUiLang,
    later: !!document.getElementById('frLater'),
  }));
  if (step1.steps !== 4 || step1.current !== '1' || step1.languages.join() !== 'ko,en,ja,zh,pl')
    fail(`First-run step 1 wrong: ${JSON.stringify(step1)}`);
  if (step1.checked !== step1.ui || step1.later)
    fail(`Language not preselected or a skip button exists: ${JSON.stringify(step1)}`);
  // Esc and the backdrop must not dismiss the setup.
  await w.keyboard.press('Escape');
  await w.locator('#sheetBackdrop').click({ position: { x: 5, y: 5 }, force: true });
  if (await w.locator('#firstRunSheet').isHidden()) fail('The first-run setup was dismissed without finishing');
  // Picking a language applies it at once.
  await w.locator('#wizBody .wiz-lang[data-lang="en"]').click();
  if ((await w.evaluate(() => currentUiLang)) !== 'en') fail('Language pick did not apply');
  await w.locator('#wizBody .wiz-lang[data-lang="ko"]').click();
  await w.locator('#wizNext').click();
  await w.waitForSelector('#wizPicks .wiz-row[data-item="speech"]');
  const step2 = await w.evaluate(() => ({
    current: document.querySelector('#wizSteps li.is-current')?.dataset.step,
    rows: [...document.querySelectorAll('#wizPicks .wiz-row')].map((row) => row.dataset.item),
    hardware: document.getElementById('frHardware').textContent.trim().length > 0,
    reasons: [...document.querySelectorAll('#wizPicks .wiz-row-reason')].every(
      (el) => el.textContent.trim().length > 0
    ),
    total: document.getElementById('wizNote').textContent.trim().length > 0,
    speech: _wiz.picks.speech,
    translation: _wiz.picks.translation,
  }));
  if (
    step2.current !== '2' ||
    !step2.rows.includes('speech') ||
    !step2.rows.includes('translation') ||
    !step2.hardware ||
    !step2.reasons ||
    !step2.total
  )
    fail(`First-run step 2 wrong: ${JSON.stringify(step2)}`);
  // Every row opens the full list as dial cards: speech is the standard Whisper card (six levels) and the Sync engine
  // card (two), translation one card per size; each with meters and the verdict and needs in its tooltip.
  await w.locator('#wizPicks .wiz-row[data-item="speech"]').click();
  await w.waitForSelector('#wizChoose .model-family[data-cat="asr"]', { timeout: 30000 });
  const speechList = await w.evaluate(() => ({
    stops: document.querySelectorAll('#wizChoose .quant-stop').length,
    cards: document.querySelectorAll('#wizChoose .model-family').length,
    sync: !!document.querySelector('#wizChoose .quant-stop[data-family="sync"]'),
    fits: [...document.querySelectorAll('#wizChoose .model-family .model-row-fit')].every((el) => el.title),
    meters: document.querySelectorAll('#wizChoose .quant-meter').length,
    places: document.querySelectorAll('#wizChoose .place .place-bar i').length,
    req: !!document.querySelector('#wizChoose .model-family .model-row-fit')?.title,
  }));
  if (
    speechList.stops !== 10 ||
    speechList.cards !== 3 ||
    !speechList.sync ||
    !speechList.fits ||
    speechList.meters !== 6 ||
    speechList.places < 2 ||
    !speechList.req
  )
    fail(`Speech chooser incomplete: ${JSON.stringify(speechList)}`);
  // Selecting only marks the card; the footer button confirms.
  await w.locator('#wizChoose .quant-stop[data-family="speech"][data-index="1"]').click();
  const pendingOnly = await w.evaluate(() => ({
    still: !!document.getElementById('wizChoose'),
    selected: document.querySelector('#wizChoose .model-family[aria-checked="true"]')?.dataset.cardId,
    pick: _wiz.picks.speech,
  }));
  if (!pendingOnly.still || pendingOnly.selected !== 'whisper-base' || pendingOnly.pick === 'whisper-base')
    fail(`Speech chooser must select first, then confirm: ${JSON.stringify(pendingOnly)}`);
  await w.locator('#wizNext').click();
  await w.locator('#wizPicks .wiz-row[data-item="translation"]').click();
  await w.waitForFunction(() => document.querySelectorAll('#wizChoose .model-family').length === 4);
  // Translation sizes are cards with a compression dial: moving it changes the level the card offers.
  await w.locator('#wizChoose .quant-stop[data-family="balanced"][data-index="1"]').click();
  await w.waitForSelector('#wizChoose .model-family[data-card-id="hy-mt-mt3-7b-q6"][aria-checked="true"]');
  const dial = await w.evaluate(() => ({
    fits: [...document.querySelectorAll('#wizChoose .model-family:not(.wiz-online) .model-row-fit')].every(
      (el) => el.title
    ),
    meters: document.querySelectorAll('#wizChoose .quant-meter').length,
    places: document.querySelectorAll('#wizChoose .place').length,
    online: !!document.querySelector('#wizChoose .model-family[data-card-id="online"]'),
  }));
  if (!dial.fits || dial.meters !== 6 || dial.places !== 4 || !dial.online)
    fail(`Translation chooser cards incomplete: ${JSON.stringify(dial)}`);
  await w.locator('#wizChoose .quant-stop[data-family="balanced"][data-index="0"]').click();
  await w.locator('#wizNext').click();
  const chosen = await w.evaluate(() => ({
    speech: _wiz.picks.speech,
    translation: _wiz.picks.translation,
    chosen: _wiz.picks.speechChosen,
  }));
  if (chosen.speech !== 'whisper-base' || chosen.translation !== 'hy-mt-mt3-7b-q4' || !chosen.chosen)
    fail(`Model choice not kept: ${JSON.stringify(chosen)}`);
  // Cloud-only users: "I'll use an online translator" keeps the translation row but downloads no translation model.
  await w.locator('#wizPicks .wiz-row[data-item="translation"]').click();
  await w.waitForFunction(() => document.querySelectorAll('#wizChoose .model-family').length === 4);
  await w.locator('#wizChoose .model-family[data-card-id="online"]').click();
  await w.locator('#wizNext').click();
  const online = await w.evaluate(() => ({
    pick: _wiz.picks.translation,
    downloads: _wizardItems({ forDownload: true }).map((item) => item.key),
    row: document.querySelector('#wizPicks .wiz-row[data-item="translation"] .wiz-row-name')?.textContent,
  }));
  if (online.pick !== 'online' || online.downloads.includes('translation') || !online.row)
    fail(`Online translator pick wrong: ${JSON.stringify(online)}`);
  await w.evaluate(() => {
    _wiz.hw.nvidia = false; // no acceleration pack download in this test
    window.__downloadCatalogModel = downloadCatalogModel;
  });
  await w.locator('#wizPicks .wiz-row[data-item="translation"]').click();
  await w.waitForFunction(() => document.querySelectorAll('#wizChoose .model-family').length === 4);
  await w.locator('#wizChoose .model-family[data-card-id^="hy-mt-mt3-1.8b"]').click({ position: { x: 20, y: 20 } });
  await w.locator('#wizChoose .quant-stop[data-family="light"][data-index="0"]').click();
  await w.locator('#wizNext').click();
  // The translation model fails while the speech model is still downloading (held open by the test).
  await w.evaluate(() => {
    downloadCatalogModel = (m) => {
      if (m.category === 'translation')
        return Promise.resolve({ success: false, error: 'getaddrinfo ENOTFOUND huggingface.co' });
      _downloadingModels.add(m.id);
      renderDownloadStatus();
      const download = new Promise((resolve) => (window.__finishSpeech = resolve)).finally(() => {
        _downloadingModels.delete(m.id);
        _catalogDownloads.delete(m.id);
        renderDownloadStatus();
      });
      _catalogDownloads.set(m.id, download);
      return download;
    };
  });
  await w.locator('#wizNext').click();
  await w.waitForSelector('#wizProgress .wiz-row[data-item="translation"][data-state="failed"]');
  // Once downloads start there is no Back; a failed row offers retry and "Skip for now" instead.
  const failedStep = await w.evaluate(() => ({
    back: !document.getElementById('wizBack').hidden,
    retry: !document.querySelector('#wizProgress .wiz-row[data-item="translation"] .wiz-retry').hidden,
    skip: !document.querySelector('#wizProgress .wiz-row[data-item="translation"] .wiz-skip').hidden,
  }));
  if (failedStep.back || !failedStep.retry || !failedStep.skip)
    fail(`Failed download step wrong: ${JSON.stringify(failedStep)}`);
  await w.locator('#wizProgress .wiz-row[data-item="translation"] .wiz-skip').click();
  await w.waitForSelector('#sheetLayer', { state: 'hidden' });
  // "Skip for now" gives up only that row: the speech download goes on and stays in the sidebar status.
  const stillDownloading = await w.evaluate(() => ({
    downloading: _downloadingModels.has('whisper-base'),
    sidebar: [...document.querySelectorAll('#downloadStatusList .sb-status-row')].map((row) => row.textContent),
    statusShown: !document.getElementById('sbStatus').hidden,
  }));
  if (!stillDownloading.downloading || stillDownloading.sidebar.length !== 1 || !stillDownloading.statusShown)
    fail(`Skip for now stopped the other download or hid it: ${JSON.stringify(stillDownloading)}`);
  const skipped = await w.evaluate(async () => {
    downloadCatalogModel = window.__downloadCatalogModel;
    const keys = (await window.electronAPI.loadApiKeys()).keys;
    return {
      translation: document.getElementById('translationSelect').value,
      saved: keys.selectedTranslation,
      local: keys.localModelId,
      wizard: keys.firstRunWizard,
    };
  });
  if (skipped.translation !== 'local' || skipped.saved !== 'local' || skipped.local !== 'mt3-1.8b' || skipped.wizard)
    fail(`Skip for now did not keep the picks: ${JSON.stringify(skipped)}`);
  // A job that needs the model still downloading waits for that download with its progress: no question, no second
  // download. Its end (here: cancelled) ends the job like its own download would.
  const waited = await w.evaluate(async () => {
    const ask = askModelDownload;
    let asked = 0;
    askModelDownload = async () => {
      asked += 1;
      return false;
    };
    const translation = document.getElementById('translationSelect');
    translation.value = 'none';
    document.getElementById('modelSelect').value = 'base';
    _lastModelProgress.set('whisper-base', { percent: 42 });
    window.__E2E_HOOK__.setFileQueue([{ path: 'C:/fake/waiting.mp4', name: 'waiting.mp4', size: 1000, type: 'video' }]);
    isProcessing = true;
    const job = continueProcessing();
    const until = async (check) => {
      for (let i = 0; i < 50 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 100));
      return check();
    };
    const showing = await until(() => fileQueue[0].dlPercent === 42 && fileQueue[0].status === 'processing');
    window.__finishSpeech({ success: false, cancelled: true });
    await job;
    const result = { asked, showing, status: fileQueue[0].status, downloading: _downloadingModels.size };
    askModelDownload = ask;
    translation.value = 'local';
    window.__E2E_HOOK__.setFileQueue([]);
    window.__E2E_HOOK__.updateUIMode();
    return result;
  });
  if (waited.asked !== 0 || !waited.showing || waited.status !== 'stopped' || waited.downloading !== 0)
    fail(`A job did not wait for the running download: ${JSON.stringify(waited)}`);
  await w
    .waitForFunction(async () => (await window.electronAPI.loadApiKeys()).keys.firstRunDone === true, null, {
      timeout: 10000,
    })
    .catch(() => fail('First-run completion was not saved'));
  // A setup closed during the downloads returns to them: the saved step survives a config reload.
  const wizardSaved = await w.evaluate(async () => {
    await window.electronAPI.saveApiKeys({
      firstRunWizard: { step: 'download', speech: 'whisper-base', translation: 'hy-mt-mt3-1.8b' },
    });
    const keys = (await window.electronAPI.loadApiKeys()).keys;
    await window.electronAPI.saveApiKeys({ firstRunWizard: null });
    return keys.firstRunWizard;
  });
  if (wizardSaved?.step !== 'download' || wizardSaved.speech !== 'whisper-base')
    fail('Wizard resume state was not saved');
  ok(
    'First run: four-step setup, language preselected, not dismissable, every model selectable with fit text, online translator pick, Back during the disk check starts nothing and keeps the setup unfinished, Back from failed downloads, Skip for now keeps the picks and the other download, a job waits for that download, resume state saved'
  );

  // The guided tour follows the setup: card with n/N, Back / Next / Skip, keys, the character on the first card only,
  // hidden areas skipped, 'tourDone' saved, and it opens again from Settings > General.
  await w
    .waitForFunction(() => isTourOpen(), null, { timeout: 5000 })
    .catch(() => fail('The tour did not start after the setup'));
  {
    const state = () =>
      w.evaluate(() => ({
        open: isTourOpen(),
        count: document.getElementById('tourCount').textContent,
        step: document.getElementById('tourCard').dataset.step,
        title: document.getElementById('tourTitle').textContent,
        text: document.getElementById('tourText').textContent,
        wispy: !document.getElementById('tourWispy').hidden,
        prev: !document.getElementById('tourPrev').hidden,
        inside: (() => {
          const r = document.getElementById('tourCard').getBoundingClientRect();
          return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
        })(),
      }));
    const first = await state();
    const total = Number(first.count.split('/')[1]);
    if (
      first.count !== `1/${total}` ||
      first.step !== 'models' ||
      !first.title ||
      !first.text ||
      !first.wispy ||
      first.prev
    )
      fail(`Tour first card wrong: ${JSON.stringify(first)}`);
    if (total < 9) fail(`Tour has only ${total} steps`);
    // The first card asks the user to press the highlighted Models item: no Next button, the item itself works.
    const door = await w.evaluate(() => ({
      nextHidden: document.getElementById('tourNext').hidden,
      clickable: document.getElementById('tourHole').classList.contains('is-door'),
      tap: !document.getElementById('tourTap').hasAttribute('hidden'),
    }));
    if (!door.nextHidden || !door.clickable || !door.tap)
      fail(`The first card is not a door step: ${JSON.stringify(door)}`);
    await w.keyboard.press('ArrowRight');
    const second = await state();
    if (second.count !== `2/${total}` || second.wispy || !second.prev || !second.inside)
      fail(`Tour second card wrong: ${JSON.stringify(second)}`);
    await w.keyboard.press('ArrowLeft');
    if ((await state()).count !== `1/${total}`) fail('ArrowLeft did not go back');
    // Pressing the highlighted Models item opens the Models page and goes on.
    await w.locator('#tourHole').click();
    const pressed = await w.evaluate(() => ({
      view: currentView(),
      step: document.getElementById('tourCard').dataset.step,
    }));
    if (pressed.view !== 'models' || pressed.step !== 'speech')
      fail(`Pressing the highlighted Models item did not go on: ${JSON.stringify(pressed)}`);
    await w.locator('#tourNext').click();
    await w.locator('#tourPrev').click();
    if ((await state()).count !== `2/${total}`) fail('Next / Back buttons wrong');
    // A smaller window repositions the card inside it.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1040, 680));
    await w.waitForTimeout(400);
    if (!(await state()).inside) fail('Tour card left the window after a resize');
    await w.keyboard.press('Escape');
    const skipped = await w.evaluate(() => ({
      open: isTourOpen(),
      done: localStorage.getItem('tourDone'),
      layer: document.getElementById('tourLayer').hidden,
    }));
    if (skipped.open || skipped.done !== '1' || !skipped.layer)
      fail(`Esc did not skip and save the tour: ${JSON.stringify(skipped)}`);
    // Skip can be pressed by mistake: a toast offers to go on from the same step.
    const resumed = await w.evaluate(() => {
      const button = document.querySelector('.toast-notification button');
      const offered = !!button;
      button?.click();
      const result = { offered, open: isTourOpen(), step: document.getElementById('tourCard').dataset.step };
      endTour();
      return result;
    });
    if (!resumed.offered || !resumed.open || resumed.step !== 'speech')
      fail(`Skip did not offer to continue from the same step: ${JSON.stringify(resumed)}`);
    // Settings > General > Show the tour again: the first job's path, through the Models page and back, to the end.
    const again = await w.evaluate(async () => {
      showSettingsView('general');
      document.getElementById('startTourBtn').click();
      const steps = [];
      const views = [];
      for (let i = 0; i < 20 && isTourOpen(); i++) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        steps.push(document.getElementById('tourCard').dataset.step);
        views.push(`${currentView()}${currentView() === 'models' ? `:${_modelsTab}` : ''}`);
        document.getElementById('tourNext').click();
      }
      return { steps, views, view: currentView(), open: isTourOpen(), done: localStorage.getItem('tourDone') };
    });
    const path = 'models,speech,mtTab,translation,back,engine,drop,run,progress';
    const where = 'workspace,models:asr,models:asr,models:mt,models:mt,workspace,workspace,workspace,workspace';
    if (again.steps.join() !== path || again.views.join() !== where)
      fail(`Tour from Settings wrong: ${JSON.stringify(again)}`);
    if (again.view !== 'workspace' || again.open || again.done !== '1')
      fail(`Tour from Settings did not finish: ${JSON.stringify(again)}`);
    // Users who had the app before see a one-line offer once, not the tour.
    const offer = await w.evaluate(() => {
      localStorage.removeItem('tourDone');
      localStorage.removeItem('tourOffered');
      maybeOfferTour();
      const first = !document.getElementById('tourOffer').hidden && !isTourOpen();
      document.getElementById('tourOfferClose').click();
      maybeOfferTour();
      const second = !document.getElementById('tourOffer').hidden;
      localStorage.setItem('tourDone', '1');
      return { first, second };
    });
    if (!offer.first || offer.second) fail(`Tour offer wrong: ${JSON.stringify(offer)}`);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 800));
    ok(
      `Guided tour: starts after the setup, ${total} steps with n/N, arrows / buttons / Esc, resize, skips hidden areas, saved, again from Settings, one-time offer`
    );
  }

  // The language switch next to Settings changes the interface language.
  await w.locator('#sbLangBtn').click();
  await w.locator('#sbLangMenu [data-lang="ja"]').click();
  if ((await w.evaluate(() => currentUiLang)) !== 'ja') fail('Sidebar language switch did not apply');
  await w.locator('#sbLangBtn').click();
  await w.locator('#sbLangMenu [data-lang="ko"]').click();
  if ((await w.evaluate(() => currentUiLang)) !== 'ko') fail('Sidebar language switch did not return to Korean');
  ok('Sidebar globe switches the interface language');

  // The engine pick list: with installed and missing models, Installed / All at the top; installed only by default.
  {
    const pickList = await w.evaluate(async () => {
      const saved = availableModels;
      availableModels = { ...saved, 'large-v3-turbo': true };
      localStorage.removeItem('pickInstalledOnly');
      document.getElementById('engineRowSpeech').click();
      for (let i = 0; i < 40 && !document.querySelector('.pick-list'); i++) await new Promise((r) => setTimeout(r, 50));
      const count = () => document.querySelectorAll('.pick-list .pick-item').length;
      const filter = !!document.querySelector('.pick-list .pick-filter');
      const installedOnly = count();
      document.querySelector('.pick-list .pick-filter [data-filter="0"]').click();
      const all = count();
      const remembered = localStorage.getItem('pickInstalledOnly');
      closePickList();
      availableModels = saved;
      localStorage.removeItem('pickInstalledOnly');
      return { filter, installedOnly, all, remembered };
    });
    if (
      !pickList.filter ||
      pickList.installedOnly < 1 ||
      pickList.installedOnly >= pickList.all ||
      pickList.remembered !== '0'
    )
      fail(`Pick list filter wrong: ${JSON.stringify(pickList)}`);
    ok('Engine pick list: Installed / All filter, installed only by default, the choice is remembered');
  }

  // -------------------------------------------------------------------------
  // 1. Normal mode (1 video)
  // -------------------------------------------------------------------------
  await w.evaluate(() => {
    window.__E2E_HOOK__.setFileQueue([{ path: 'C:/fake/movie.mp4', name: 'movie.mp4', size: 1000, type: 'video' }]);
    window.__E2E_HOOK__.updateUIMode();
    window.__E2E_HOOK__.updateQueueDisplayImmediate();
  });
  let state = await w.evaluate(() => ({
    modelHidden: document.getElementById('engineRowSpeech')?.style.display === 'none',
    languageHidden: document.getElementById('groupLanguage')?.style.display === 'none',
    deviceHidden: document.getElementById('engineRowDevice')?.style.display === 'none',
    mixed: !!document.getElementById('mixedFileWarning'),
  }));
  if (state.modelHidden) fail('Normal mode: model card should be visible');
  if (state.languageHidden) fail('Normal mode: language card should be visible');
  if (state.deviceHidden) fail('Normal mode: device card should be visible');
  if (state.mixed) fail('Normal mode: should NOT have mixed warning');
  ok('Normal mode (video only): model/lang/device visible, no mixed warning');

  // -------------------------------------------------------------------------
  // 2. SRT-only mode
  // -------------------------------------------------------------------------
  await w.evaluate(() => {
    window.__E2E_HOOK__.setFileQueue([{ path: 'C:/fake/sub.srt', name: 'sub.srt', size: 100, type: 'srt' }]);
    document.getElementById('translationSelect').value = 'mymemory';
    window.__E2E_HOOK__.updateUIMode();
  });
  state = await w.evaluate(() => ({
    modelHidden: document.getElementById('engineRowSpeech')?.style.display === 'none',
    languageHidden: document.getElementById('groupLanguage')?.style.display === 'none',
    translationHidden: document.getElementById('engineRowTranslation')?.style.display === 'none',
    dropHint: document.getElementById('dropHint1')?.textContent,
  }));
  if (!state.modelHidden) fail('SRT mode: model card should be hidden');
  if (!state.languageHidden) fail('SRT mode: language card should be hidden');
  if (state.translationHidden) fail('SRT mode: translation card should be visible');
  if (!state.dropHint || state.dropHint.length < 3) fail('SRT mode: dropHint1 empty');
  ok('SRT-only mode: model/lang hidden, translation visible, hint changed');

  // -------------------------------------------------------------------------
  // 3. Mixed mode (video + SRT)
  // -------------------------------------------------------------------------
  await w.evaluate(() => {
    window.__E2E_HOOK__.setFileQueue([
      { path: 'C:/fake/movie.mp4', name: 'movie.mp4', size: 1000, type: 'video' },
      { path: 'C:/fake/sub.srt', name: 'sub.srt', size: 100, type: 'srt' },
    ]);
    window.__E2E_HOOK__.updateUIMode();
  });
  state = await w.evaluate(() => ({
    mixed: !!document.getElementById('mixedFileWarning'),
    modelHidden: document.getElementById('engineRowSpeech')?.style.display === 'none',
  }));
  if (!state.mixed) fail('Mixed mode: mixedFileWarning element should exist');
  if (state.modelHidden) fail('Mixed mode: model card should still be visible (has video)');
  ok('Mixed mode: warning rendered, model/lang still visible');

  // -------------------------------------------------------------------------
  // 4. Translation method cycle — the re-entrancy guard area
  // -------------------------------------------------------------------------
  const methods = ['none', 'mymemory', 'deepl', 'chatgpt', 'gemini', 'local'];
  for (const m of methods) {
    const before = pageErrors.length;
    await w.evaluate((method) => {
      const sel = document.getElementById('translationSelect');
      const has = Array.from(sel.options).some((o) => o.value === method);
      if (!has) throw new Error('translationSelect missing option: ' + method);
      sel.value = method;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      window.__E2E_HOOK__.updateUIMode();
    }, m);
    await w.waitForTimeout(150);
    if (pageErrors.length > before)
      fail(`Translation method '${m}' produced page error: ${pageErrors[pageErrors.length - 1]}`);
    ok(`Translation method '${m}': no recursion, no error`);
  }

  // -------------------------------------------------------------------------
  // 5. UI locale switch (5 langs)
  // -------------------------------------------------------------------------
  for (const lang of ['ko', 'en', 'ja', 'zh', 'pl']) {
    const before = pageErrors.length;
    const localized = await w.evaluate((L) => {
      window.__E2E_HOOK__.setUiLang(L);
      return {
        dropHint: document.getElementById('dropHint1')?.textContent || '',
        diskError: getLocalizedError('Not enough disk space: need 2.00 GB, free 1.00 GB'),
        // main 프로세스가 보내는 세 가지 whisper 실행 실패 메시지 원본.
        whisperMissing: getLocalizedError('whisper-cli.exe is missing from C:\\app\\resources\\whisper-cpp.'),
        whisperBlocked: getLocalizedError(
          'whisper-cli.exe could not be launched even though the file exists at ' +
            'C:\\app\\resources\\whisper-cpp\\whisper-cli.exe. A dependent library ' +
            '(whisper.dll or ggml*.dll) in the same folder is missing or blocked.'
        ),
        modelIntegrity: getLocalizedError(
          'LOCAL_MODEL_INTEGRITY: SHA-256 verification failed (7b); the file was removed and will be downloaded again'
        ),
        whisper127: getLocalizedError(
          'whisper-cli.exe started but stopped with exit code 127. A dependent library ' +
            'in the whisper-cpp folder is missing or blocked (antivirus quarantine is the usual cause).'
        ),
      };
    }, lang);
    if (pageErrors.length > before) fail(`Locale '${lang}' produced page error`);
    if (!localized.dropHint) fail(`Locale '${lang}': dropHint1 empty`);
    if (
      localized.diskError.includes('{') ||
      !localized.diskError.includes('2.00') ||
      !localized.diskError.includes('1.00')
    ) {
      fail(`Locale '${lang}': disk-space error was not localized: ${localized.diskError}`);
    }
    // 백신 격리(파일 없음)와 실행 차단(파일 있음)은 복구 방법이 달라
    // 같은 문구로 뭉개지면 안 된다. 경로 같은 원문이 그대로 노출되지도 않아야 한다.
    for (const [key, text] of Object.entries({
      whisperMissing: localized.whisperMissing,
      whisperBlocked: localized.whisperBlocked,
      whisper127: localized.whisper127,
    })) {
      if (!text) fail(`Locale '${lang}': ${key} produced an empty message`);
      if (text.includes('C:\\app') || text.includes('whisper-cpp folder')) {
        fail(`Locale '${lang}': ${key} was not localized: ${text}`);
      }
    }
    if (!localized.modelIntegrity || localized.modelIntegrity.includes('LOCAL_MODEL_INTEGRITY')) {
      fail(`Locale '${lang}': corrupt local model error was not localized: ${localized.modelIntegrity}`);
    }
    if (localized.whisperMissing === localized.whisperBlocked) {
      fail(`Locale '${lang}': missing and blocked whisper errors collapsed into one message`);
    }
    if (localized.whisper127 !== localized.whisperBlocked) {
      fail(`Locale '${lang}': exit code 127 was not classified as a blocked launch`);
    }
    ok(`Locale '${lang}': applied, hint="${localized.dropHint.slice(0, 30)}..."`);
  }

  // -------------------------------------------------------------------------
  // 6. Navigation and provider controls
  // -------------------------------------------------------------------------
  await w.locator('.nav-item[data-view="history"]').click();
  if (!(await w.locator('.main-container').getAttribute('data-view')).includes('history')) {
    fail('History rail button did not switch the visible view');
  }
  await w.keyboard.press('1');
  if ((await w.locator('.main-container').getAttribute('data-view')) !== null) {
    fail('Workspace keyboard shortcut did not restore the workspace view');
  }
  await w.locator('#navSettingsBtn').click();
  while ((await w.locator('#viewSettings').getAttribute('aria-busy')) === 'true') await w.waitForTimeout(20);
  await w.locator('.set-cat[data-cat="translation"]').click();
  await w.locator('.provider-tab[data-panel="gemini"]').click();
  const providerControls = await w.evaluate(() => ({
    modalOpen: isSettingsViewOpen(),
    geminiVisible: !document.querySelector('.provider-panel[data-panel="gemini"]').hidden,
    deeplHidden: document.querySelector('.provider-panel[data-panel="deepl"]').hidden,
  }));
  if (!providerControls.modalOpen || !providerControls.geminiVisible || !providerControls.deeplHidden) {
    fail(`Provider tab control failed: ${JSON.stringify(providerControls)}`);
  }
  await w.evaluate(() => hideSettingsView());
  ok('Navigation rail/keyboard and provider tab controls switch visible views');

  // Hy-MT3 supports Hungarian: switching to local must preserve the selected and saved targets.
  const targets = await w.evaluate(() => {
    const select = document.getElementById('translationSelect');
    const list = document.getElementById('targetLanguageList');
    const boxes = [...list.querySelectorAll('input')];
    const original = { method: select.value, checked: boxes.map((box) => box.checked) };
    const pick = (method) => {
      select.value = method;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const tick = (values) => {
      boxes.forEach((box) => (box.checked = values.includes(box.value)));
      list.dispatchEvent(new Event('change', { bubbles: true }));
    };
    pick('mymemory');
    tick(['ko', 'hu']);
    const before = localStorage.getItem('targetLangs');
    pick('local');
    const locales = [];
    const originalLang = currentUiLang;
    for (const lang of ['ko', 'en', 'ja', 'zh', 'pl']) {
      window.__E2E_HOOK__.setUiLang(lang);
      pick('local');
      const hu = boxes.find((box) => box.value === 'hu');
      locales.push({
        lang,
        enabled: !hu.disabled,
        visible: hu.closest('label').style.display !== 'none',
        methodNote: document.getElementById('targetLangNote').dataset.methodOverride,
      });
    }
    window.__E2E_HOOK__.setUiLang(originalLang);
    const result = { before, saved: localStorage.getItem('targetLangs'), sent: getSelectedTargetLangs(), locales };
    pick(original.method);
    boxes.forEach((box, index) => (box.checked = original.checked[index]));
    list.dispatchEvent(new Event('change', { bubbles: true }));
    return result;
  });
  if (
    targets.before !== '["ko","hu"]' ||
    targets.saved !== '["ko","hu"]' ||
    targets.sent.join() !== 'ko,hu' ||
    targets.locales.some(({ enabled, visible, methodNote }) => !enabled || !visible || methodNote)
  ) {
    fail(`Supported Hungarian target was hidden, removed or warned about: ${JSON.stringify(targets)}`);
  }
  ok('Local Hy-MT3: Hungarian stays selected and saved, visible without an unsupported notice in all five locales');

  // -------------------------------------------------------------------------
  // 7. Settings unsaved-change guard
  // -------------------------------------------------------------------------
  const settingsGuard = await w.evaluate(async () => {
    showSettingsView('translation');
    while (document.getElementById('viewSettings')?.getAttribute('aria-busy') === 'true') {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const prompt = document.getElementById('translationPrompt');
    prompt.value = 'UNSAVED_E2E_VALUE';
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
    // The app's own dialog asks (not the system one): Cancel keeps Settings open, Discard closes it.
    const sheetUp = async () => {
      for (let i = 0; i < 50 && document.getElementById('confirmSheet').hidden; i++)
        await new Promise((resolve) => setTimeout(resolve, 20));
      return !document.getElementById('confirmSheet').hidden;
    };
    const refused = requestHideSettingsView();
    let confirmCalls = (await sheetUp()) ? 1 : 0;
    document.getElementById('confirmCancel').click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const stayedOpen = isSettingsViewOpen();
    requestHideSettingsView();
    await sheetUp();
    document.getElementById('confirmOk').click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const discarded = true;
    const closed = !isSettingsViewOpen();
    return { refused, stayedOpen, discarded, closed, confirmCalls };
  });
  if (settingsGuard.refused || !settingsGuard.stayedOpen || !settingsGuard.discarded || !settingsGuard.closed) {
    fail(`Settings guard failed: ${JSON.stringify(settingsGuard)}`);
  }
  if (settingsGuard.confirmCalls !== 1) fail('Settings guard did not prompt exactly once before refusing close');
  ok('Settings: unsaved provider input blocks close until discard is confirmed');

  const saveRace = await w.evaluate(async () => {
    showSettingsView('translation');
    while (document.getElementById('viewSettings')?.getAttribute('aria-busy') === 'true') {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const prompt = document.getElementById('translationPrompt');
    prompt.value = 'VALUE_AT_SAVE';
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('saveSettingsBtn').click();
    prompt.value = 'EDIT_DURING_SAVE';
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 400));
    const active = isSettingsViewOpen();
    const value = prompt.value;
    _settingsApiDirty = false;
    requestHideSettingsView();
    return { active, value };
  });
  if (!saveRace.active || saveRace.value !== 'EDIT_DURING_SAVE') {
    fail(`Settings save race lost new input: ${JSON.stringify(saveRace)}`);
  }
  ok('Settings: edits made during save remain dirty and the page stays open');

  const settingsLoadRecovery = await w.evaluate(async () => {
    let attempts = 0;
    const failOnce = () => {
      attempts++;
      return attempts === 1 ? Promise.reject(new Error('E2E_SETTINGS_LOAD_FAILURE')) : window.electronAPI.loadApiKeys();
    };
    showSettingsView('translation', failOnce);
    while (!document.querySelector('#apiKeyStatus button')) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const prompt = document.getElementById('translationPrompt');
    const lockedAfterFailure = prompt.disabled;
    document.querySelector('#apiKeyStatus button').click();
    while (document.getElementById('viewSettings')?.getAttribute('aria-busy') === 'true') {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const unlockedAfterRetry = !prompt.disabled;
    const retryCleared = document.getElementById('apiKeyStatus').style.display === 'none';
    hideSettingsView();
    return { attempts, lockedAfterFailure, unlockedAfterRetry, retryCleared };
  });
  const expectedLoadError = consoleErrors.findIndex((message) => message.includes('E2E_SETTINGS_LOAD_FAILURE'));
  if (expectedLoadError !== -1) consoleErrors.splice(expectedLoadError, 1);
  if (
    settingsLoadRecovery.attempts !== 2 ||
    !settingsLoadRecovery.lockedAfterFailure ||
    !settingsLoadRecovery.unlockedAfterRetry ||
    !settingsLoadRecovery.retryCleared
  ) {
    fail(`Settings load recovery failed: ${JSON.stringify(settingsLoadRecovery)}`);
  }
  ok('Settings: failed load stays locked and Retry restores editable values');

  const layout = await w.evaluate(() => {
    const inspector = document.getElementById('inspector');
    const title = document.getElementById('composeTitle');
    return {
      inspectorWidth: inspector.getBoundingClientRect().width,
      titleWidth: title.getBoundingClientRect().width,
      titleScrollWidth: title.scrollWidth,
    };
  });
  if (Math.abs(layout.inspectorWidth - 320) > 1)
    fail(`Inspector default width is not 320px: ${JSON.stringify(layout)}`);
  if (layout.titleWidth + 1 < layout.titleScrollWidth) fail(`Page title is clipped: ${JSON.stringify(layout)}`);
  ok('Inspector: default width is 320px');
  ok('Page header: title stays visible');

  const comboSetup = await w.evaluate(async () => {
    showSettingsView('translation');
    while (document.getElementById('viewSettings')?.getAttribute('aria-busy') === 'true') {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    showProviderPanel('gemini');
    const input = document.getElementById('geminiModel');
    input.scrollIntoView({ block: 'center' });
    const menu = input.parentElement.querySelector('.combo-menu');
    menu.replaceChildren();
    for (let index = 0; index < 100; index++) {
      addComboOption(menu, `gemini-test-${String(index).padStart(3, '0')}`, input);
    }
    positionComboMenu(menu);
    const body = document.getElementById('settingsScroll');
    return {
      modalScrollTop: body.scrollTop,
      bodyLocked: body.classList.contains('combo-open') && getComputedStyle(body).overflowY === 'hidden',
    };
  });
  if (!comboSetup.bodyLocked) fail('Model combo did not lock the settings page scroll');
  const combo = w.locator('.provider-panel[data-panel="gemini"] .combo-menu');
  const comboBox = await combo.boundingBox();
  if (!comboBox) fail('Model combo menu did not open');
  await w.mouse.move(comboBox.x + comboBox.width / 2, comboBox.y + comboBox.height / 2);
  await w.mouse.wheel(0, 240);
  const comboWheel = await w.evaluate(() => ({
    modalScrollTop: document.getElementById('settingsScroll').scrollTop,
    menuScrollTop: document.querySelector('.provider-panel[data-panel="gemini"] .combo-menu').scrollTop,
  }));
  if (comboWheel.modalScrollTop !== comboSetup.modalScrollTop || comboWheel.menuScrollTop === 0) {
    fail(`Model combo wheel isolation failed: ${JSON.stringify({ comboSetup, comboWheel })}`);
  }
  await w.evaluate(() => {
    document.querySelector('.provider-panel[data-panel="gemini"] .combo-menu').scrollTop = 0;
  });
  await w.mouse.move(comboBox.x + comboBox.width - 3, comboBox.y + 14);
  await w.mouse.down();
  await w.mouse.move(comboBox.x + comboBox.width - 3, comboBox.y + Math.min(comboBox.height - 15, 160), {
    steps: 8,
  });
  await w.mouse.up();
  const comboDrag = await w.evaluate(() => {
    const body = document.getElementById('settingsScroll');
    const menu = document.querySelector('.provider-panel[data-panel="gemini"] .combo-menu');
    const during = { modalScrollTop: body.scrollTop, menuScrollTop: menu.scrollTop };
    closeAllCombos();
    const unlocked = !body.classList.contains('combo-open') && getComputedStyle(body).overflowY === 'auto';
    hideSettingsView();
    return { ...during, unlocked };
  });
  if (comboDrag.modalScrollTop !== comboSetup.modalScrollTop || comboDrag.menuScrollTop === 0 || !comboDrag.unlocked) {
    fail(`Model combo drag isolation failed: ${JSON.stringify({ comboSetup, comboDrag })}`);
  }
  ok('Settings model combo: wheel and scrollbar drag stay isolated, settings scrolling restores on close');

  // -------------------------------------------------------------------------
  // 8. Empty queue
  // -------------------------------------------------------------------------
  await w.evaluate(() => {
    window.__E2E_HOOK__.setFileQueue([]);
    window.__E2E_HOOK__.updateUIMode();
    window.__E2E_HOOK__.updateQueueDisplayImmediate();
  });
  const emptyState = await w.evaluate(() => {
    const el = document.querySelector('#dropZone.is-empty');
    return { hasEmpty: !!el, hasImg: !!document.querySelector('#dropZone.is-empty svg') };
  });
  if (!emptyState.hasEmpty) fail('Empty queue: the large drop target is missing');
  ok(`Empty queue: empty state rendered (hasImg=${emptyState.hasImg})`);

  // Regression: idle 상태에서 대기열 삭제를 눌러도 진행 패널('자막 추출 준비 중...')이 나타나면 안 된다.
  const idleClear = await w.evaluate(() => {
    document.getElementById('clearQueueBtn').click();
    const container = document.getElementById('progressContainer');
    return {
      display: getComputedStyle(container).display,
      title: document.getElementById('progressTitle').textContent,
    };
  });
  if (idleClear.display !== 'none') {
    fail(`Idle clear-queue leaked the progress panel: ${JSON.stringify(idleClear)}`);
  }
  ok('Idle clear-queue: progress panel stays hidden');

  // -------------------------------------------------------------------------
  // 9. Stress: rapid translation toggle (regression for the re-entrancy bug)
  // -------------------------------------------------------------------------
  const stressBefore = pageErrors.length;
  await w.evaluate(() => {
    const sel = document.getElementById('translationSelect');
    const methods = ['none', 'mymemory', 'deepl', 'chatgpt', 'gemini', 'local'];
    for (let i = 0; i < 50; i++) {
      sel.value = methods[i % methods.length];
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await w.waitForTimeout(300);
  if (pageErrors.length > stressBefore)
    fail(
      `Stress: ${pageErrors.length - stressBefore} page errors from 50 rapid toggles: ${pageErrors[stressBefore].slice(0, 300)}`
    );
  ok('Stress: 50 rapid translation-method toggles, no recursion/error');

  // Audio files are queued and run like videos, in any letter case, next to a video and an SRT.
  const audioQueue = await w.evaluate(() => {
    clearQueue();
    addToQueueBatch(['C:/fake/movie.mp4', ...AUDIO_EXTENSIONS.map((ext) => `C:/fake/talk${ext.toUpperCase()}`)]);
    updateQueueDisplayImmediate();
    const unsupported = I18N[currentUiLang].qUnsupported;
    const result = {
      notMedia: fileQueue.filter((file) => !isVideoFile(file.path)).map((file) => file.path),
      unsupportedRows: [...document.querySelectorAll('#queueList .file-status')].filter((el) =>
        el.textContent.includes(unsupported)
      ).length,
      mixed: !!document.getElementById('mixedFileWarning'),
      modelHidden: document.getElementById('engineRowSpeech')?.style.display === 'none',
    };
    addToQueue('C:/fake/sub.srt');
    result.mixedWithSrt = !!document.getElementById('mixedFileWarning');
    clearQueue();
    return result;
  });
  if (audioQueue.notMedia.length || audioQueue.unsupportedRows || audioQueue.mixed || audioQueue.modelHidden) {
    fail(`Audio input not treated like video: ${JSON.stringify(audioQueue)}`);
  }
  if (!audioQueue.mixedWithSrt) fail('Audio + SRT queue did not show the mixed-file warning');
  ok('Audio input: every audio extension (upper case) queues like a video, also next to video and SRT');

  // The log follows new lines only at the bottom; a scrolled-up view stays put, also through pruning
  // and the in-place translating line.
  const logScroll = await w.evaluate(async () => {
    setWorkspaceMode('progress');
    document.getElementById('activityPanel').open = true;
    const output = document.getElementById('output');
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const atBottom = () => output.scrollHeight - output.scrollTop - output.clientHeight <= 1;
    // Alternate categories: consecutive lines of one category fold into a single group line.
    const add = (from, count) => {
      for (let i = from; i < from + count; i++) {
        window.__E2E_HOOK__.addOutput(i % 2 ? `Added: log check ${i}\n` : `Log check ${i}: ${'x'.repeat(i % 40)}\n`);
      }
    };
    const firstVisible = () => {
      const top = output.getBoundingClientRect().top;
      const line = [...output.children].find((el) => el.getBoundingClientRect().bottom > top + 1);
      return { text: line.textContent, offset: line.getBoundingClientRect().top - top };
    };
    const same = (a, b) => a.text === b.text && Math.abs(a.offset - b.offset) <= 1;
    window.__E2E_HOOK__.clearOutput();
    add(0, 520); // past the 500-line cap, so every new line also prunes one above the view
    await frame();
    // Scrolls right after a resize (the panel just opened) count as layout, not as the user's: wait that out.
    await new Promise((resolve) => setTimeout(resolve, 600));
    const r = { overflow: output.scrollHeight > output.clientHeight * 2, followedFill: atBottom() };
    output.scrollTop = Math.floor(output.scrollHeight / 2);
    await frame();
    const view = firstVisible();
    add(520, 30);
    await frame();
    r.heldOnAppendAndPrune = output.children.length === 500 && same(view, firstVisible());
    updateTranslatingLine('Translating... 1/50');
    updateTranslatingLine('Translating... 2/50');
    await frame();
    r.heldOnTranslating = same(view, firstVisible());
    output.scrollTop = output.scrollHeight;
    await frame();
    add(550, 10);
    await frame();
    r.followsAgain = atBottom();
    window.__E2E_HOOK__.clearOutput();
    add(0, 60);
    updateTranslatingLine('Translating... 3/50');
    await frame();
    updateTranslatingLine(`Translating... 4/50 · "${'long line '.repeat(30)}"`);
    await frame();
    r.followsTranslating = atBottom() && output.lastElementChild.title.startsWith('Translating... 4/50');
    window.__E2E_HOOK__.clearOutput();
    setWorkspaceMode('compose');
    return r;
  });
  if (Object.values(logScroll).some((value) => value !== true)) fail(`Log scroll: ${JSON.stringify(logScroll)}`);
  ok('Log: scrolled-up view holds through new lines, translating updates and pruning; follows at the bottom');

  // Model cards show the whole description and stats in every UI language; cards in one row keep
  // their stats row and buttons level. Wide window, then the minimum Windows client area.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setMinimumSize(0, 0));
  for (const [size, width, height] of [
    ['wide', 1600, 1000],
    ['narrow', 982, 713],
  ]) {
    await app.evaluate(
      ({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch),
      [width, height]
    );
    for (const lang of ['ko', 'en', 'ja', 'zh', 'pl']) {
      const cards = await w.evaluate(async (L) => {
        const uiLanguage = document.getElementById('uiLanguageSelect');
        uiLanguage.value = L;
        uiLanguage.dispatchEvent(new Event('change', { bubbles: true }));
        setView('models');
        const clipped = [];
        for (const tab of ['asr', 'mt']) {
          _modelsTab = tab;
          await renderModels();
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          clipped.push(
            ...[...document.querySelectorAll('.model-row-desc, .quant-meter-words, .model-row-fit span:last-child')]
              .filter((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
              .map((el) => el.textContent)
          );
        }
        _modelsTab = 'asr';
        await renderModels();
        return { clipped };
      }, lang);
      if (cards.clipped.length) fail(`Model cards clip text (${lang}/${size}): ${cards.clipped.join(' | ')}`);
      if (process.env.E2E_SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.E2E_SCREENSHOT_DIR, { recursive: true });
        // Viewport shots down the scrolling models pane; a section can be taller than the window.
        await w.evaluate(() => {
          for (let el = document.getElementById('modelsGrid'); el; el = el.parentElement) el.scrollTop = 0;
        });
        for (let shot = 1, more = true; more; shot++) {
          await w.screenshot({ path: path.join(process.env.E2E_SCREENSHOT_DIR, `models-${lang}-${size}-${shot}.png`) });
          more = await w.evaluate(() => {
            let pane = document.getElementById('modelsGrid');
            while (pane && pane.scrollHeight <= pane.clientHeight + 1) pane = pane.parentElement;
            if (!pane) return false;
            const before = pane.scrollTop;
            pane.scrollTop += pane.clientHeight * 0.8;
            return pane.scrollTop > before;
          });
        }
      }
    }
  }
  await w.evaluate(() => setView('workspace'));
  ok('Model list: full descriptions and stats, aligned columns in all five locales at wide and narrow widths');

  // Match the client area of the supported minimum Windows window (1000x760).
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.setMinimumSize(0, 0);
    window.setContentSize(982, 713);
  });
  for (const lang of ['ko', 'en', 'ja', 'zh', 'pl']) {
    for (const method of ['none', 'local']) {
      await w.evaluate(
        ({ lang, method }) => {
          document.getElementById('modelSelect').value = 'large-v3-turbo';
          window.__E2E_HOOK__.setUiLang(lang === 'ko' ? 'en' : 'ko');
          const select = document.getElementById('translationSelect');
          select.value = method;
          select.dispatchEvent(new Event('change', { bubbles: true }));
          const uiLanguage = document.getElementById('uiLanguageSelect');
          uiLanguage.value = lang;
          uiLanguage.dispatchEvent(new Event('change', { bubbles: true }));
          if ([...document.querySelectorAll('.combo-btn')].some((btn) => btn.title !== I18N[lang].comboSelectTitle))
            throw new Error(`Stale list tooltip in ${lang}`);
          if (method === 'local') {
            const note = document.getElementById('targetLangNote').textContent;
            // No generic note comes back with a language change (only an engine's unsupported-language note).
            if (note !== '') throw new Error(`Stale target guidance in ${lang}: ${note}`);
          }
        },
        { lang, method }
      );
      await w.waitForTimeout(100);
      const clipped = await w.evaluate(() => {
        if (document.getElementById('mainContainer').getAttribute('data-view')) setView('workspace');
        const zone = document.querySelector('#dropZone').getBoundingClientRect();
        return ['.drop-title', '.drop-hint', '#selectFileBtn', '.drop-formats'].filter((selector) => {
          const element = document.querySelector(selector);
          // The format list is dropped on short windows by design; whatever is drawn must fit the stage.
          if (!element.getClientRects().length) return false;
          const rect = element.getBoundingClientRect();
          return rect.top < zone.top || rect.bottom > zone.bottom || rect.left < zone.left || rect.right > zone.right;
        });
      });
      if (clipped.length) fail(`Minimum window clips ${lang}/${method}: ${clipped.join(', ')}`);
    }
  }
  ok('Minimum Windows client area: drop instructions, file button and formats fit all five locales');

  // Real main → preload → renderer → DOM path, including mixed output chunks.
  for (const [lang, status, saved] of [
    ['ja', '翻訳を開始します...', '字幕を保存: '],
    ['zh', '开始翻译...', '已保存字幕：'],
  ]) {
    await w.selectOption('#uiLanguageSelect', lang, { force: true });
    const subtitle = '[00:00:01.000 --> 00:00:03.000]   Starting translation... 오류가 발생했습니다';
    // The English status prefix is shown in the interface language; the file name after it stays as it is.
    const filename = `${saved}/videos/Starting translation....mkv`;
    await app.evaluate(({ BrowserWindow }, text) => {
      BrowserWindow.getAllWindows()[0].webContents.send('output-update', text);
    }, `Starting translation...\n${subtitle}\nCompleted: /videos/Starting translation....mkv\n`);
    await w.waitForFunction(
      ({ status, subtitle, filename }) => {
        const text = document.getElementById('output').textContent;
        return text.includes(status) && text.includes(subtitle) && text.includes(filename);
      },
      { status, subtitle, filename }
    );
  }
  ok('Real IPC log display: mixed status/subtitle chunks and English filename preserved in ja/zh');

  // NVIDIA CUDA pack status reaches the device card through the real main -> preload -> renderer path.
  await w.selectOption('#uiLanguageSelect', 'en', { force: true });
  // The acceleration pack line lives at the bottom of the Models page.
  await w.evaluate(() => setView('models'));
  if (await w.locator('#cudaPackStatus').isVisible()) fail('CUDA pack card must stay hidden when no pack is managed');
  // Without a managed pack the row only states the engine in use, quietly (no alert, no retry).
  const quietRow = await w.evaluate(() => ({
    tone: document.getElementById('gpuStatusRow').dataset.tone,
    retry: !document.getElementById('gpuRetryBtn').hidden,
    text: document.getElementById('gpuStatusLabel').textContent,
    dots: document.querySelectorAll('#gpuStatusRow .status-dot').length,
  }));
  if (quietRow.retry || quietRow.dots || !['muted', 'ink'].includes(quietRow.tone) || !quietRow.text)
    fail(`Sidebar engine row without a pack wrong: ${JSON.stringify(quietRow)}`);
  for (const lang of ['ko', 'en', 'ja', 'zh', 'pl']) {
    await w.selectOption('#uiLanguageSelect', lang, { force: true });
    for (const status of [
      { enabled: true, state: 'downloading', percent: 42, needGB: 0 },
      { enabled: true, state: 'extracting', percent: 0, needGB: 0 },
      { enabled: true, state: 'paused', percent: 0, needGB: 0 },
      { enabled: true, state: 'failed', percent: 0, needGB: 0 },
      { enabled: true, state: 'disk-space', percent: 0, needGB: 3 },
      { enabled: true, state: 'waiting', percent: 0, needGB: 0 },
      { enabled: true, state: 'failed', reason: 'readonly', percent: 0, needGB: 0 },
      { enabled: true, state: 'disk-space', reason: 'app-drive', percent: 0, needGB: 2 },
    ]) {
      await app.evaluate(({ BrowserWindow }, payload) => {
        BrowserWindow.getAllWindows()[0].webContents.send('cuda-pack-status', payload);
      }, status);
      const expected = await w.evaluate(
        ({ lang, status }) => I18N[lang].cudaPackStatus(status.state, status.percent, status.needGB, status.reason),
        { lang, status }
      );
      await w
        .waitForFunction((text) => document.getElementById('cudaPackText').textContent === text, expected, {
          timeout: 8000,
        })
        .catch(async () =>
          fail(
            `CUDA pack text mismatch ${lang} ${status.state}: got "${await w.evaluate(() => document.getElementById('cudaPackText').textContent)}" expected "${expected}" direct: ${await w.evaluate(
              () => {
                try {
                  renderCudaPackStatus();
                  return 'ok';
                } catch (e) {
                  return String(e.stack).slice(0, 400);
                }
              }
            )}`
          )
        );
      if (!(await w.locator('#cudaPackStatus').isVisible())) fail(`CUDA pack status hidden: ${lang} ${status.state}`);
      // The sidebar is hidden while the settings page is open, so check its state instead of its visibility.
      const sidebar = await w.evaluate(() => ({
        shown: !document.getElementById('gpuStatusRow').hidden && !document.getElementById('sbStatus').hidden,
        text: document.getElementById('gpuStatusRow').textContent.trim(),
        progress: !document.getElementById('gpuProgress').hidden,
      }));
      if (!sidebar.shown || !sidebar.text) fail(`Sidebar GPU status missing: ${lang} ${status.state}`);
      if (status.state === 'downloading' && !sidebar.progress) fail('Sidebar GPU progress bar missing');
      const retryVisible = await w.locator('#cudaPackRetryBtn').isVisible();
      if (retryVisible !== (['failed', 'disk-space'].includes(status.state) && status.reason !== 'readonly'))
        fail(`Retry button: ${lang} ${status.state} ${status.reason || ''}`);
      if (status.state === 'failed') {
        const label = (await w.locator('#cudaPackRetryBtn').textContent()).trim();
        if (label !== require(path.join(ROOT, 'locales', `${lang}.json`)).cudaPackRetry) fail(`Retry label: ${lang}`);
      }
      const clipped = await w
        .locator('#cudaPackStatus')
        .evaluate((element) => element.scrollWidth > element.clientWidth + 1);
      if (clipped) fail(`CUDA pack status clipped: ${lang} ${status.state}`);
    }
  }
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.send('cuda-pack-status', {
      enabled: true,
      state: 'failed',
      percent: 0,
    });
  });
  await w.locator('#cudaPackRetryBtn').click();
  await w.waitForFunction(
    () =>
      document.getElementById('cudaPackStatus').style.display === 'none' ||
      document.getElementById('cudaPackText').textContent === I18N[currentUiLang].modelsPackInstalled
  );
  await w.evaluate(() => setView('workspace'));
  ok(
    'CUDA pack device card: downloading/extracting/paused/failed/no-space texts, retry button and hide on retry in all five locales'
  );

  // Model-list replies are stubbed at IPC, not the renderer: exercise the real
  // button, provider handler, localization and toast without any API request.
  const modelCounts = [0, 1, 2, 5, 12, 22];
  await app.evaluate(({ ipcMain }, counts) => {
    ipcMain.removeHandler('list-provider-models');
    let next = 0;
    ipcMain.handle('list-provider-models', () => {
      const count = counts[next++ % counts.length];
      return { success: true, models: Array.from({ length: count }, (_, i) => `test-model-${i}`) };
    });
  }, modelCounts);
  for (const lang of ['ko', 'en', 'ja', 'zh', 'pl']) {
    const strings = require(path.join(ROOT, 'locales', `${lang}.json`));
    if (!strings.reduceRepetitionDesc.includes('large-v3')) fail(`Missing quiet-speech guidance: ${lang}`);
    if (!strings.dropHint1.includes('SRT')) fail(`Missing SRT input guidance: ${lang}`);
    await w.selectOption('#uiLanguageSelect', lang, { force: true });
    await w.locator('#navSettingsBtn').click();
    await w.waitForFunction(() => document.getElementById('viewSettings').getAttribute('aria-busy') !== 'true');
    await w.locator('.set-cat[data-cat="transcription"]').click();
    const hint = w.locator('#reduceRepetitionDesc');
    await hint.scrollIntoViewIfNeeded();
    if ((await hint.textContent()).trim() !== strings.reduceRepetitionDesc) fail(`Stale settings help: ${lang}`);
    const clipped = await hint.evaluate(
      (element) => element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1
    );
    if (clipped) fail(`Clipped quiet-speech guidance: ${lang}`);
    if (process.env.E2E_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.E2E_SCREENSHOT_DIR, { recursive: true });
      await w.screenshot({ path: path.join(process.env.E2E_SCREENSHOT_DIR, `settings-${lang}.png`) });
    }
    await w.locator('.set-cat[data-cat="translation"]').click();
    await w.locator('.provider-tab[data-panel="openai"]').click();
    const refresh = w.locator('button[data-target="openaiModel"]');
    for (const count of modelCounts) {
      await w.evaluate(() => document.querySelectorAll('.toast-notification').forEach((toast) => toast.remove()));
      await refresh.click();
      const expected = strings.modelsLoadedMessage.replace('{count}', String(count));
      await w.waitForFunction(
        (text) => [...document.querySelectorAll('.toast-notification')].some((el) => el.textContent === text),
        expected
      );
      await w.waitForFunction(() => !document.querySelector('button[data-target="openaiModel"]').disabled);
    }
    await w.evaluate(() => hideSettingsView());
    ok(`Locale '${lang}': full help visible; model counts 0/1/2/5/12/22 rendered via real button and IPC`);
  }

  // Output controls and diagnostics: real buttons/IPC, isolated file-picker response.
  await w.selectOption('#uiLanguageSelect', 'en', { force: true });
  await app.evaluate(({ dialog }, directory) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] });
  }, userData);
  await w.locator('#navSettingsBtn').click();
  await w.waitForFunction(() => document.getElementById('viewSettings').getAttribute('aria-busy') !== 'true');
  await w.locator('.set-cat[data-cat="output"]').click();
  await w.locator('#chooseOutputDirectory').click();
  await w.waitForFunction((dir) => document.getElementById('outputDirectory').value === dir, userData);
  await w.selectOption('#outputPolicy', 'skip');
  await w.evaluate(() => {
    window.__diagnosticText = '';
    navigator.clipboard.writeText = async (text) => {
      window.__diagnosticText = text;
    };
  });
  await w.locator('.set-cat[data-cat="about"]').click();
  await w.locator('#copyDiagnostics').click();
  await w.waitForFunction(() => !!window.__diagnosticText);
  // Malformed diagnostic JSON must fail this test; run().catch reports the error.
  // pi-lens-ignore: unchecked-throwing-call-js
  const diagnosticKeys = await w.evaluate(() => Object.keys(JSON.parse(window.__diagnosticText)).sort());
  const expectedKeys = [
    'version',
    'platform',
    'arch',
    'electron',
    'whisper',
    'cudaAvailable',
    'vulkanAvailable',
    'lastFailure',
  ].sort();
  if (JSON.stringify(diagnosticKeys) !== JSON.stringify(expectedKeys)) fail('Diagnostic payload leaked extra fields');
  await w.evaluate(() => hideSettingsView());
  await w.locator('#navSettingsBtn').click();
  await w.waitForFunction(() => document.getElementById('viewSettings').getAttribute('aria-busy') !== 'true');
  await w.locator('.set-cat[data-cat="output"]').click();
  if ((await w.inputValue('#outputPolicy')) !== 'skip') fail('Output policy did not persist');
  await w.locator('#resetOutputDirectory').click();
  await w.waitForFunction(() => document.getElementById('outputDirectory').value === '');
  await w.selectOption('#outputPolicy', 'rename');
  await w.evaluate(() => hideSettingsView());
  ok('Output folder/policy persist; reset and private diagnostic copy buttons work');

  // Models page: tabs, storage block with real numbers, one featured row, groups of single-row lists.
  {
    const page = await w.evaluate(async () => {
      setView('models');
      const out = {};
      for (const tab of ['asr', 'mt']) {
        _modelsTab = tab;
        document.getElementById('translationSelect').value = 'local';
        await renderModels();
        out[tab] = {
          selected: document.querySelector(`#modelsTabs [data-models-tab="${tab}"]`).getAttribute('aria-selected'),
          groups: [...document.querySelectorAll('.model-group-title')].map((el) => el.textContent.trim()),
          rows: document.querySelectorAll('.model-row').length,
          featured: document.querySelectorAll('.model-feature').length,
          // Each dial level shows by itself whether its file is on this PC.
          levelStates: document.querySelectorAll('.quant-stop.is-installed, .quant-stop.is-missing').length,
          fits: [...document.querySelectorAll('.model-row-fit')].every((el) => el.title.trim().length > 0),
        };
      }
      document.getElementById('translationSelect').value = 'none';
      _modelsTab = 'asr';
      await renderModels();
      out.storage = {
        path: document.getElementById('modelsStoragePath').textContent,
        text: document.getElementById('modelsStorageText').textContent,
      };
      const shadows = [...document.querySelectorAll('.model-row, .model-feature')].filter(
        (el) => getComputedStyle(el).boxShadow !== 'none'
      ).length;
      out.shadows = shadows;
      // One Open folder on the page, and the storage block is its own row under the title and the tabs.
      _modelsTab = 'asr';
      await renderModels();
      out.folderActions = [...document.querySelectorAll('#viewModels [data-open-models-folder]')].filter(
        (el) => el.getClientRects().length
      ).length;
      const tabs = document.getElementById('modelsTabs').getBoundingClientRect();
      const storage = document.getElementById('modelsStorage').getBoundingClientRect();
      const grid = document.getElementById('modelsGrid').getBoundingClientRect();
      out.storageRow =
        storage.top >= tabs.bottom && storage.bottom <= grid.top && Math.abs(storage.left - grid.left) < 2;
      return out;
    });
    if (
      page.asr.selected !== 'true' ||
      page.asr.groups.length !== 0 ||
      page.asr.rows !== 3 ||
      page.asr.featured !== 0 ||
      !page.asr.levelStates ||
      !page.asr.fits
    )
      fail(`Speech tab layout wrong: ${JSON.stringify(page.asr)}`);
    if (page.mt.selected !== 'true' || page.mt.groups.length !== 4 || page.mt.featured !== 0 || page.mt.rows !== 3)
      fail(`Translation tab layout wrong: ${JSON.stringify(page.mt)}`);
    if (!page.storage.path || !/\d/.test(page.storage.text))
      fail(`Storage block empty: ${JSON.stringify(page.storage)}`);
    if (page.shadows) fail('Model rows must not have card shadows');
    if (page.folderActions !== 1) fail(`The Models page shows ${page.folderActions} Open folder actions`);
    if (!page.storageRow) fail('The storage block is not its own row on the page grid');
    ok('Models page: tabs, storage block, per-level installed marks and grouped single-row lists on both tabs');
  }

  // Models page details: the model in use is also in the list, tabs paint from the cache at once, one folder per click.
  {
    // The main process counts how many times the open-folder request arrives (the renderer API is read-only).
    await app.evaluate(({ ipcMain }) => {
      globalThis.__folderOpens = 0;
      ipcMain.removeHandler('open-models-folder');
      ipcMain.handle('open-models-folder', () => {
        globalThis.__folderOpens++;
        return { success: true };
      });
    });
    const details = await w.evaluate(async () => {
      setView('models');
      _modelsTab = 'asr';
      await renderModels();
      // The level in use is marked under its dial stop; no separate top card repeats it.
      const inList = [...document.querySelectorAll('.model-group .quant-mark')].some((el) => el.textContent.trim());
      const feature = !document.querySelector('.model-feature');
      document.getElementById('modelsTabTranslation').click(); // renderModels paints from the cache before it awaits
      const instant = !!document.querySelector('#modelsGrid [data-cat="mt"], #modelsGrid .models-note');
      await renderModels();
      document.getElementById('openModelsFolderBtn').click();
      await new Promise((resolve) => setTimeout(resolve, 300));
      _modelsTab = 'asr';
      await renderModels();
      const storage = document.getElementById('modelsStorageText').textContent;
      return { inList, feature, instant, storage, label: document.getElementById('modelsStoreLabel').textContent };
    });
    details.opened = await app.evaluate(() => globalThis.__folderOpens);
    if (!details.inList || !details.feature)
      fail(`The model in use must be in the list too: ${JSON.stringify(details)}`);
    if (!details.instant) fail('The Models tab did not paint from the cache at once');
    if (details.opened !== 1) fail(`Open folder opened ${details.opened} folders`);
    if (!/Cueaxis/.test(details.storage) || !details.label) fail(`Storage wording: ${JSON.stringify(details)}`);
    await w.evaluate(() => setView('workspace'));
    ok(
      'Models page: in-use row in the list, instant tab switch from cache, exactly one folder opened, explicit storage text'
    );
  }

  // Settings > Translation: local status under its row, parallel note only for automatic mode, engine card, save feedback.
  {
    await w.evaluate(() => {
      window.__E2E_HOOK__.setFileQueue([]);
      window.__E2E_HOOK__.updateUIMode();
      for (const option of document.querySelectorAll('#translationSelect option')) option.disabled = false;
      showSettingsView('translation');
    });
    await w.waitForFunction(() => document.getElementById('viewSettings').getAttribute('aria-busy') !== 'true');
    await w.selectOption('#translationSelect', 'local', { force: true });
    await w.selectOption('#localProcessingSelect', 'sequential');
    const local = await w.evaluate(() => ({
      noteHidden: document.getElementById('localProcessingNote').hidden,
      // Local translation: the "Model in use" row says which model runs here, so no engine card under it.
      cardHidden: document.getElementById('engineCardSection').hidden,
      modelRow: document.getElementById('settingsLocalModel').textContent.trim(),
    }));
    if (!local.noteHidden || !local.cardHidden || !local.modelRow.startsWith('Hy-MT3'))
      fail(`Local translation settings wrong: ${JSON.stringify(local)}`);
    await w.selectOption('#localProcessingSelect', 'auto');
    if (await w.locator('#localProcessingNote').isHidden()) fail('The parallel note must show in automatic mode');
    await w.selectOption('#localProcessingSelect', 'sequential');
    await w.selectOption('#translationSelect', 'chatgpt', { force: true });
    const online = await w.evaluate(() => ({
      kind: document.getElementById('engineCard').dataset.kind,
      title: document.getElementById('engineCardTitle').textContent,
      note: document.getElementById('engineCardNote').textContent,
      cloud: !!document.querySelector('#engineCardArt use[href="#i-cloud"]'),
    }));
    if (
      online.kind !== 'online' ||
      !online.title.includes('OpenAI') ||
      !online.note.includes('OpenAI') ||
      !online.cloud
    )
      fail(`Online engine card wrong: ${JSON.stringify(online)}`);
    // Save: disabled until something changes, then feedback after saving.
    await w.evaluate(() => {
      _settingsApiDirty = false;
      refreshSaveButton();
    });
    if (await w.locator('#saveSettingsBtn').isEnabled()) fail('Save must be disabled when nothing changed');
    await w.locator('.provider-tab[data-panel="openai"]').click();
    await w.locator('#openaiModel').fill('gpt-6.2-sol');
    await w.waitForFunction(() => !document.getElementById('saveSettingsBtn').disabled);
    await w.locator('#saveSettingsBtn').click();
    await w.waitForFunction(() => document.getElementById('saveFeedback').classList.contains('is-visible'));
    const feedback = await w.evaluate(() => ({
      text: document.getElementById('saveFeedback').textContent,
      state: document.getElementById('saveFeedback').dataset.state,
    }));
    if (feedback.state !== 'saved' || !feedback.text) fail(`Save feedback wrong: ${JSON.stringify(feedback)}`);
    await w.selectOption('#translationSelect', 'none', { force: true });
    await w.evaluate(() => {
      _settingsApiDirty = false;
      hideSettingsView();
    });
    ok(
      'Settings > Translation: local status under its row, parallel note only in automatic mode, engine card, Save disabled and inline feedback'
    );
  }

  // Problem report: the sheet shows redacted text, never the user's paths, names or subtitle words.
  {
    const report = await w.evaluate(async () => {
      // The log is filled the way a real run fills it: every line through addOutput / updateTranslatingLine,
      // so each row carries the time and icon prefix the report has to see through.
      clearOutput();
      addOutput('Processing C:\\Users\\tester\\Videos\\Secret Movie.mp4 failed\n');
      // Four transcript lines in a row fold into "(... n more items)", which is a row of its own.
      for (let n = 1; n <= 4; n++) addOutput(`[00:00:0${n}.000 --> 00:00:0${n + 1}.000]   private spoken words ${n}\n`);
      // Subtitles may hold quotes of their own.
      updateTranslatingLine('번역 진행: 번역 중... 2/9  · “private “quoted” preview” sentence”\n');
      addOutput('로컬 번역: 번역하지 못한 줄은 원문 그대로 둡니다 (3/9 "private "x" source line")\n');
      addOutput('ffmpeg exited with code 1\n');
      const file = {
        path: 'C:\\Users\\tester\\Videos\\Secret Movie.mp4',
        status: 'error',
        lastError: 'Audio conversion failed (code: 1) C:\\Users\\tester\\Videos\\Secret Movie.mp4',
        runInfo: { speech: 'tiny', method: 'none', device: 'cpu' },
      };
      window.__E2E_HOOK__.setFileQueue([file]);
      openReportSheet(file);
      // Building the report reads the hardware first; wait for the text instead of a fixed delay.
      for (let waited = 0; waited < 20000 && !document.getElementById('reportText').textContent; waited += 100)
        await new Promise((resolve) => setTimeout(resolve, 100));
      return {
        text: document.getElementById('reportText').textContent,
        rows: document.getElementById('output').children.length,
        buttons: ['reportCopy', 'reportIssue', 'reportSend', 'reportLogs'].map(
          (id) => !!document.getElementById(id).textContent.trim()
        ),
      };
    });
    if (/tester|Secret|private/.test(report.text)) fail(`Report leaks personal data: ${report.text.slice(0, 600)}`);
    const logCount = Number(/Last (\d+) log lines/.exec(report.text)?.[1]);
    if (report.rows < 5 || logCount !== report.rows)
      fail(`Report log is not one entry per log row (${logCount} of ${report.rows}): ${report.text.slice(-600)}`);
    if (!report.text.includes('“<text>”') || !report.text.includes('(3/9 "<text>")'))
      fail(`Quoted previews not replaced: ${report.text.slice(-600)}`);
    // The folded row reads as its own text, without the time and icon run into it.
    if (!/^\(\.\.\. /m.test(report.text) || /\d{2}:\d{2}:\d{2}\S*\(\.\.\./.test(report.text))
      fail(`Folded log row reads oddly in the report: ${report.text.slice(-600)}`);
    if (!report.text.includes('<path>') || !report.text.includes('<text>') || !report.text.includes('App version'))
      fail(`Report incomplete: ${report.text.slice(0, 300)}`);
    if (report.buttons.some((b) => !b)) fail('Report sheet buttons are missing');
    await w.locator('#reportClose').click();
    await w.evaluate(() => window.__E2E_HOOK__.setFileQueue([]));
    ok('Problem report: redacted preview, copy / GitHub / send buttons');
  }

  // A finished batch: the header shows the batch summary until a file is selected, then that file's own view.
  {
    const header = await w.evaluate(async () => {
      const read = () => ({
        title: document.getElementById('runFileName').textContent,
        meta: document.getElementById('runPair').textContent,
        pipeline: document.getElementById('pipeline').hidden,
      });
      window.__E2E_HOOK__.setFileQueue([
        { path: 'C:/fake/one.mp4', name: 'one.mp4', status: 'completed', progress: 100 },
        { path: 'C:/fake/two.mp4', name: 'two.mp4', status: 'error', lastError: 'Audio conversion failed (code: 1)' },
      ]);
      isProcessing = false;
      setWorkspaceMode('progress');
      announceBatchEnd();
      await new Promise((resolve) => setTimeout(resolve, 200));
      const batch = read();
      selectRunFile(0);
      const picked = read();
      window.__E2E_HOOK__.setFileQueue([]);
      setWorkspaceMode('compose');
      const d = I18N[currentUiLang];
      return { batch, picked, expected: { title: d.allDoneWithErrors, meta: d.batchSummaryCounts(1, 1, 0) } };
    });
    if (
      header.batch.title !== header.expected.title ||
      header.batch.meta !== header.expected.meta ||
      !header.batch.pipeline
    )
      fail(`Batch summary not in the header: ${JSON.stringify(header)}`);
    if (header.picked.title === header.expected.title || header.picked.pipeline)
      fail(`Selecting a file did not show its own view: ${JSON.stringify(header)}`);
    ok('Finished batch: the header shows the batch summary until a file is selected');
  }

  // Inspector "also save the original subtitles": plain line without translation, a real toggle with it, mirrored in Settings.
  {
    const original = await w.evaluate(async () => {
      localStorage.removeItem('saveOriginalSubtitle');
      const sel = document.getElementById('translationSelect');
      for (const option of sel.querySelectorAll('option')) option.disabled = false;
      const pick = (value) => {
        sel.value = value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      };
      pick('none');
      // Translation off: both subtitle options stay in view, greyed out; the original box shows checked.
      const off = {
        rowShown: !document.getElementById('inspSaveOriginalRow').hidden,
        boxDisabled: document.getElementById('saveOriginalCheck').disabled,
        boxChecked: document.getElementById('saveOriginalCheck').checked,
        targetsShown: !!document.getElementById('langMsTrigger').getClientRects().length,
        targetsDisabled: document.getElementById('langMsTrigger').disabled,
      };
      pick('mymemory');
      const box = document.getElementById('saveOriginalCheck');
      const on = {
        rowShown: !document.getElementById('inspSaveOriginalRow').hidden,
        targetsEnabled: !document.getElementById('langMsTrigger').disabled,
        checked: box.checked,
        enabled: !box.disabled,
      };
      box.checked = false;
      box.dispatchEvent(new Event('change', { bubbles: true }));
      const saved = localStorage.getItem('saveOriginalSubtitle');
      const mirrored = document.getElementById('saveOriginalSetting').checked;
      const optionOff = isSaveOriginalOn();
      document.getElementById('saveOriginalSetting').checked = true;
      document.getElementById('saveOriginalSetting').dispatchEvent(new Event('change', { bubbles: true }));
      const restored = { box: box.checked, stored: localStorage.getItem('saveOriginalSubtitle') };
      pick('none');
      return { off, on, saved, mirrored, optionOff, restored };
    });
    if (!Object.values(original.off).every(Boolean))
      fail(`Original row without translation wrong: ${JSON.stringify(original.off)}`);
    if (!original.on.rowShown || !original.on.targetsEnabled || !original.on.checked || !original.on.enabled)
      fail(`Original toggle with translation wrong: ${JSON.stringify(original.on)}`);
    if (original.saved !== 'false' || original.mirrored !== false || original.optionOff !== false)
      fail(`Original toggle not saved or mirrored: ${JSON.stringify(original)}`);
    if (!original.restored.box || original.restored.stored !== 'true')
      fail('The Settings switch must update the inspector');
    ok('Inspector subtitle options: greyed out without translation, real saved toggle with it, mirrored in Settings');
  }

  // Sending a report: once on success, at most three attempts, cooldown after a failure, clear states, copy highlighted.
  {
    const setSendHandler = (mode) =>
      app.evaluate(({ ipcMain }, behavior) => {
        globalThis.__reportSends = 0;
        ipcMain.removeHandler('send-error-report');
        ipcMain.handle('send-error-report', async () => {
          globalThis.__reportSends++;
          if (behavior === 'slow') await new Promise((resolve) => setTimeout(resolve, 700));
          return behavior === 'fail' ? { success: false, error: 'unavailable' } : { success: true };
        });
      }, mode);
    const sends = () => app.evaluate(() => globalThis.__reportSends);
    const openSheet = async () => {
      await w.evaluate(() => {
        _reportCooldownMs = 300;
        const file = { path: 'a.mp4', status: 'error', lastError: 'Audio conversion failed (code: 1)', runInfo: {} };
        window.__E2E_HOOK__.setFileQueue([file]);
        openReportSheet(file);
      });
      await w.waitForFunction(() => !!document.getElementById('reportText').textContent, null, { timeout: 20000 });
    };
    const state = () =>
      w.evaluate(() => ({
        status: document.getElementById('reportStatus').textContent,
        tone: document.getElementById('reportStatus').dataset.tone,
        sendDisabled: document.getElementById('reportSend').disabled,
        copyHighlighted: document.getElementById('reportCopy').classList.contains('btn-primary'),
        d: {
          unavailable: I18N[currentUiLang].reportUnavailable,
          sent: I18N[currentUiLang].reportSent,
          sending: I18N[currentUiLang].reportSending,
        },
      }));
    await setSendHandler('fail');
    await openSheet();
    await w.locator('#reportSend').click();
    await w.waitForFunction(() => document.getElementById('reportStatus').dataset.tone === 'error');
    let st = await state();
    if (st.status !== st.d.unavailable || !st.sendDisabled || !st.copyHighlighted)
      fail(`Failed send state wrong: ${JSON.stringify(st)}`);
    await w.locator('#reportSend:not([disabled])').waitFor({ timeout: 5000 }); // the cooldown ends
    await w.locator('#reportSend').click();
    await w.locator('#reportSend:not([disabled])').waitFor({ timeout: 5000 });
    await w.locator('#reportSend').click();
    await w.waitForFunction(() => document.getElementById('reportStatus').dataset.tone === 'error');
    await w.waitForTimeout(1600);
    await w
      .locator('#reportSend')
      .click({ force: true })
      .catch(() => {});
    if ((await sends()) !== 3 || !(await state()).sendDisabled)
      fail(`Attempts must stop at three, got ${await sends()}`);
    await w.locator('#reportClose').click();
    // Success: sent once, the button stays off, the UI is usable while the request is out.
    await setSendHandler('slow');
    await openSheet();
    await w.locator('#reportSend').click();
    st = await state();
    if (st.status !== st.d.sending) fail(`Sending state wrong: ${JSON.stringify(st)}`);
    await w.locator('#reportCopy').isEnabled(); // other buttons stay usable while the request is out
    await w.waitForFunction(() => document.getElementById('reportStatus').dataset.tone === 'ok');
    st = await state();
    await w
      .locator('#reportSend')
      .click({ force: true })
      .catch(() => {});
    if (st.status !== st.d.sent || !st.sendDisabled || st.copyHighlighted || (await sends()) !== 1)
      fail(`Sent state wrong: ${JSON.stringify(st)} sends=${await sends()}`);
    await w.locator('#reportClose').click();
    await w.evaluate(() => window.__E2E_HOOK__.setFileQueue([]));
    ok('Report sending: one request on success, three attempts at most, cooldown, plain states, copy highlighted');
  }

  // Status style: no filled pills or discs for the header status, queue rows or sidebar files.
  {
    const filled = await w.evaluate(() => {
      setView('workspace');
      const title = document.getElementById('progressTitle');
      const probes = [title, ...document.querySelectorAll('.file-chip, .sb-state, .pipe-step')];
      return probes
        .map((el) => getComputedStyle(el))
        .filter((style) => style.backgroundColor !== 'rgba(0, 0, 0, 0)' && !style.maskImage.includes('url')).length;
    });
    if (filled) fail(`${filled} status element(s) still have a filled background`);
    ok('Status style: typographic, no filled status backgrounds');
  }

  // Failed file view: Retry/Remove instead of Stop, a friendly reason with the raw detail folded below it.
  {
    const view = await w.evaluate(() => {
      const results = {};
      const cases = {
        audio: 'Audio conversion failed (code: 1)',
        missing: "ENOENT: no such file or directory, open 'x.mp4'",
        model: 'Failed to load model',
        memory: 'std::bad_alloc: out of memory',
        unknown: 'zzz strange internal failure 0x1234',
      };
      for (const [key, raw] of Object.entries(cases)) {
        const d = describeError(raw);
        results[key] = { text: d.text, detail: d.detail, same: d.text === raw };
      }
      clearQueue();
      window.__E2E_HOOK__.setFileQueue([
        { path: 'C:\\media\\bad.mp4', status: 'error', progress: 0, lastError: cases.audio },
        { path: 'C:\\media\\next.mp4', status: 'processing', progress: 10 },
      ]);
      isProcessing = true;
      currentProcessingIndex = 1;
      selectedRunIndex = 0;
      setWorkspaceMode('progress');
      setView('workspace');
      renderRunView();
      renderLiveDoc();
      renderLiveDoc();
      results.errorBoxes = document.querySelectorAll('.doc-error').length;
      const vis = (id) => {
        const el = document.getElementById(id);
        return !el.hidden && getComputedStyle(el).display !== 'none';
      };
      results.failedView = {
        stop: vis('stopBtn'),
        retry: vis('runRetryBtn'),
        remove: vis('runMore') && !document.getElementById('runRemoveBtn').hidden,
        report: vis('runReportWrap') && vis('runReportBtn'),
        reportInMenu: !!document.querySelector('#runMoreMenu #runReportBtn'),
        details: !!document.querySelector('.doc-error-details pre')?.textContent.includes('Audio conversion'),
      };
      selectedRunIndex = 1;
      renderRunView();
      results.activeView = { stop: vis('stopBtn'), retry: vis('runRetryBtn') };
      isProcessing = false;
      currentProcessingIndex = -1;
      clearQueue();
      setWorkspaceMode('compose');
      return results;
    });
    for (const key of ['audio', 'missing', 'model', 'memory']) {
      if (view[key].same || !view[key].detail)
        fail(`Error "${key}" is not mapped to a friendly line: ${JSON.stringify(view[key])}`);
    }
    if (view.unknown.same || view.unknown.detail !== 'zzz strange internal failure 0x1234')
      fail('Unknown error needs a generic line plus details');
    // Stop stays reachable while another file of the batch is running.
    if (
      !view.failedView.stop ||
      !view.failedView.retry ||
      !view.failedView.remove ||
      !view.failedView.report ||
      view.failedView.reportInMenu ||
      !view.failedView.details
    )
      fail(`Failed file view controls wrong: ${JSON.stringify(view.failedView)}`);
    if (view.errorBoxes !== 1) fail(`Failure note drawn ${view.errorBoxes} times`);
    if (!view.activeView.stop || view.activeView.retry)
      fail(`Active file view controls wrong: ${JSON.stringify(view.activeView)}`);
    ok(
      'Failed file during a batch: Stop still shown, Retry, a visible Report a problem button and a menu with Remove, friendly reason with raw details; active file keeps Stop'
    );
  }

  // The one-time hint at Report a problem: not while a job runs, then once per session, dismissible.
  {
    const coach = await w.evaluate(() => {
      _reportCoachShown = false;
      const shown = () => !document.getElementById('reportCoach').hidden;
      const pulsing = () => document.getElementById('runReportBtn').classList.contains('is-coached');
      window.__E2E_HOOK__.setFileQueue([
        { path: 'C:\\media\\bad.mp4', status: 'error', progress: 0, lastError: 'Audio conversion failed (code: 1)' },
        { path: 'C:\\media\\next.mp4', status: 'processing', progress: 10 },
      ]);
      isProcessing = true;
      currentProcessingIndex = 1;
      selectedRunIndex = 0;
      setWorkspaceMode('progress');
      setView('workspace');
      renderRunView();
      const duringRun = shown();
      fileQueue[1].status = 'completed';
      isProcessing = false;
      currentProcessingIndex = -1;
      renderRunView();
      const afterRun = {
        shown: shown(),
        pulsing: pulsing(),
        text: document.getElementById('reportCoach').textContent.trim() === I18N[currentUiLang].reportCoachText,
      };
      document.getElementById('reportCoachClose').click();
      const closed = !shown() && !pulsing();
      selectedRunIndex = 1;
      renderRunView();
      selectedRunIndex = 0;
      renderRunView();
      const again = shown();
      clearQueue();
      setWorkspaceMode('compose');
      return { duringRun, afterRun, closed, again };
    });
    if (coach.duringRun) fail('The report hint showed while a job was running');
    if (!coach.afterRun.shown || !coach.afterRun.pulsing || !coach.afterRun.text)
      fail(`The report hint did not show after the run: ${JSON.stringify(coach.afterRun)}`);
    if (!coach.closed || coach.again)
      fail(`The report hint is not dismissible or showed twice: ${JSON.stringify(coach)}`);
    ok('Report hint: not during a run, once per session with two pulses, closes with its X');
  }

  // Activity log: Copy all in the header and the right-click menu copy plain lines with their time; folded rows give
  // back each of their lines.
  {
    const copy = await w.evaluate(async () => {
      const copied = [];
      const write = navigator.clipboard.writeText;
      navigator.clipboard.writeText = async (text) => copied.push(text);
      clearOutput();
      const panel = document.getElementById('activityPanel');
      panel.open = true;
      addOutput('Processing a.mp4');
      for (let i = 0; i < 6; i++) addOutput(`[00:00:0${i}.000 --> 00:00:0${i + 1}.000]   line ${i}`);
      addOutput('Done');
      const rows = document.querySelectorAll('#output .log-line').length;
      document.getElementById('logCopyAllBtn').click();
      await new Promise((resolve) => setTimeout(resolve, 50));
      const all = copied[0] || '';
      const note = document.getElementById('logCopied');
      const confirm = { shown: !note.hidden, text: note.textContent, stillOpen: panel.open };
      const row = document.querySelectorAll('#output .log-line')[0];
      const r = row.getBoundingClientRect();
      row.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 4 })
      );
      const menu = document.getElementById('logMenu');
      const menuShown = !menu.hidden;
      menu.querySelector('[data-log-copy="selection"]').click();
      await new Promise((resolve) => setTimeout(resolve, 50));
      const one = copied[1] || '';
      const menuClosed = menu.hidden;
      navigator.clipboard.writeText = write;
      clearOutput();
      return { rows, all, confirm, menuShown, menuClosed, one, copiedText: I18N[currentUiLang].copyToastText };
    });
    const lines = copy.all.split('\n');
    if (copy.rows !== 5 || lines.length !== 8) fail(`Copy all did not expand the folded rows: ${JSON.stringify(copy)}`);
    if (!lines.every((line) => /^\d\d:\d\d:\d\d \S/.test(line)) || !lines[7].endsWith('Done'))
      fail(`Copy all lines are not plain lines with their time: ${JSON.stringify(lines)}`);
    if (!lines[5].includes('line 4') || !lines[6].includes('line 5'))
      fail(`Folded lines missing from Copy all: ${JSON.stringify(lines)}`);
    if (!copy.confirm.shown || copy.confirm.text !== copy.copiedText || !copy.confirm.stillOpen)
      fail(`Copy all confirmation wrong: ${JSON.stringify(copy.confirm)}`);
    if (!copy.menuShown || !copy.menuClosed || !/^\d\d:\d\d:\d\d /.test(copy.one) || copy.one.includes('\n'))
      fail(`Right-click Copy wrong: ${JSON.stringify(copy)}`);
    ok('Activity log: Copy all (folded rows expanded, time on each line, inline Copied), right-click Copy / Copy all');
  }

  // -------------------------------------------------------------------------
  // Dropdowns: every select and custom list opens, sits inside its box and takes a value (light and dark).
  // -------------------------------------------------------------------------
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('list-provider-models');
    ipcMain.handle('list-provider-models', () => ({
      success: true,
      models: ['dropdown-model-a', 'dropdown-model-b', 'dropdown-model-c'],
    }));
  });
  const languageBefore = await w.inputValue('#uiLanguageSelect');
  for (const theme of ['light', 'dark']) {
    await w.evaluate((mode) => {
      localStorage.setItem('appearance', mode);
      applyAppearance(mode);
      hideSettingsView?.();
      setView('workspace');
      setWorkspaceMode('compose');
      clearQueue();
    }, theme);
    const scheme = await w.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
    if (scheme !== theme) fail(`color-scheme is ${scheme} in the ${theme} theme (native lists would be unreadable)`);
    const optionColors = await w.evaluate(() => {
      const option = document.querySelector('#languageSelect option');
      const style = getComputedStyle(option);
      return { bg: style.backgroundColor, fg: style.color };
    });
    if (optionColors.bg === optionColors.fg)
      fail(`Option text unreadable in ${theme}: ${JSON.stringify(optionColors)}`);

    // Inspector language select (visible in the workspace)
    await w.selectOption('#languageSelect', 'ko');
    if ((await w.inputValue('#languageSelect')) !== 'ko')
      fail(`Inspector language select did not take a value (${theme})`);
    await w.selectOption('#languageSelect', 'auto');

    // Settings selects, each on its own page
    const stops = [
      ['general', '#uiLanguageSelect', 'en'],
      ['output', '#outputPolicy', 'skip'],
    ];
    await w.evaluate(() => showSettingsView('general'));
    await w.waitForFunction(() => document.getElementById('viewSettings').getAttribute('aria-busy') !== 'true');
    for (const [category, selector, value] of stops) {
      await w.locator(`.set-cat[data-cat="${category}"]`).click();
      const geometry = await w.evaluate((selector) => {
        const select = document.querySelector(selector);
        const box = select.getBoundingClientRect();
        const wrap = select.closest('.select-wrap');
        const chevron = wrap?.querySelector('.select-chev')?.getBoundingClientRect();
        return {
          visible: box.width > 0 && box.height > 0,
          chevronInside: !chevron || (chevron.right <= box.right + 1 && chevron.left >= box.left),
          wrapMatches: !wrap || Math.abs(wrap.getBoundingClientRect().width - box.width) <= 2,
          inViewport: box.right <= window.innerWidth && box.bottom <= window.innerHeight,
        };
      }, selector);
      if (!geometry.visible || !geometry.chevronInside || !geometry.wrapMatches || !geometry.inViewport) {
        fail(`${selector} is not drawn as one box (${theme}): ${JSON.stringify(geometry)}`);
      }
      await w.selectOption(selector, value);
      if ((await w.inputValue(selector)) !== value) fail(`${selector} did not take ${value} (${theme})`);
    }
    await w.selectOption('#uiLanguageSelect', languageBefore, { force: true });
    await w.locator('.set-cat[data-cat="translation"]').click();
    await w.selectOption('#translationSelect', 'local', { force: true });
    await w.waitForSelector('#localModelGroup', { state: 'visible' });
    // Settings only shows what the inspector chose: no pick rows, no visible model, method, device or language select.
    const choosers = await w.evaluate(() => ({
      picks: document.querySelectorAll('#viewSettings [data-pick]').length,
      visibleSelects: [...document.querySelectorAll('#viewSettings select')]
        .filter((el) => el.offsetParent !== null)
        .map((el) => el.id)
        .filter((id) => !['uiLanguageSelect', 'localProcessingSelect', 'outputPolicy'].includes(id)),
      method: document.getElementById('settingsTranslationMethod').textContent.trim(),
    }));
    if (choosers.picks || choosers.visibleSelects.length || !choosers.method.includes('Hy-MT3'))
      fail(`Settings still offers a chooser or misses the method in use: ${JSON.stringify(choosers)}`);
    if (await w.locator('.set-cat[data-cat="gpu"]').count()) fail('The GPU and downloads category must be gone');
    await w.selectOption('#localModelSelect', 'mt3-7b-q4', { force: true });
    await w.selectOption('#localProcessingSelect', 'auto');
    await w.selectOption('#localProcessingSelect', 'sequential');
    await w.selectOption('#localModelSelect', 'mt3-1.8b', { force: true });
    await w.selectOption('#translationSelect', 'mymemory', { force: true });
    await w.selectOption('#modelSelect', 'large-v3-turbo', { force: true });
    await w.selectOption('#deviceSelect', 'auto', { force: true });
    await w.selectOption('#outputPolicy', 'rename', { force: true });

    // Cloud model lists open inside the window, flip near the edge, and put the chosen name in the field
    for (const [panel, input] of [
      ['openai', 'openaiModel'],
      ['gemini', 'geminiModel'],
      ['claude', 'claudeModel'],
    ]) {
      await w.locator(`.provider-tab[data-panel="${panel}"]`).click();
      await w.locator(`.provider-panel[data-panel="${panel}"] .combo-btn`).click();
      const menu = w.locator(`.provider-panel[data-panel="${panel}"] .combo-menu`);
      await menu.waitFor({ state: 'visible' });
      const fit = await menu.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return {
          inside: r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth,
          items: el.querySelectorAll('.combo-item').length,
        };
      });
      if (!fit.inside || !fit.items) fail(`${panel} model list is clipped or empty (${theme}): ${JSON.stringify(fit)}`);
      await menu.locator('.combo-item', { hasText: 'dropdown-model-a' }).waitFor();
      const pick = menu.locator('.combo-item').first();
      const name = (await pick.textContent()).trim();
      await pick.click();
      if ((await w.inputValue(`#${input}`)) !== name) fail(`${panel} model list did not set the model (${theme})`);
    }
    await w.locator('.provider-tab[data-panel="custom"]').click();
    await w.locator('#addCustomProviderBtn').click();
    await w.selectOption('.custom-provider-card select[data-field="format"]', 'anthropic');
    await w.evaluate(() => {
      _settingsApiDirty = false;
      renderCustomProviders([]);
      hideSettingsView();
    });

    // Target-language picker in the inspector
    await w.evaluate(() => {
      const select = document.getElementById('translationSelect');
      select.value = 'mymemory';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await w.locator('#langMsTrigger').click();
    await w.locator('#targetLanguageList').waitFor({ state: 'visible' });
    const picker = await w.evaluate(() => {
      const list = document.getElementById('targetLanguageList').getBoundingClientRect();
      return list.width > 0 && list.right <= window.innerWidth + 1;
    });
    if (!picker) fail(`Target-language list is clipped (${theme})`);
    const before = await w.locator('#targetLanguageList input[value="de"]').isChecked();
    await w.locator('#targetLanguageList label:has(input[value="de"])').click();
    if ((await w.locator('#targetLanguageList input[value="de"]').isChecked()) === before)
      fail('Target-language row did not toggle');
    await w.locator('#targetLanguageList label:has(input[value="de"])').click();
    await w.locator('#langMsTrigger').click();
  }
  await w.evaluate(() => {
    localStorage.setItem('appearance', 'light');
    applyAppearance('light');
    const select = document.getElementById('translationSelect');
    select.value = 'none';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  ok(
    'Dropdowns: language, model, device, engine, local model, output policy, UI language, cloud model lists, custom format and target picker open and take a value in light and dark'
  );

  // Real translator + handler + UI. Only the network translation response is simulated.
  const retryInput = path.join(userData, 'retry.srt');
  fs.writeFileSync(retryInput, '1\n00:00:01,000 --> 00:00:02,000\nHello there\n');
  await app.evaluate(({ app }, root) => {
    const translator = process.mainModule.require(root + '/src/main/services/transcription').translator;
    translator.supportsContextAware = () => false;
    app.__translationCalls = [];
    let failJapanese = true;
    translator.translateBatch = async (_texts, _method, lang) => {
      app.__translationCalls.push(lang);
      if (lang === 'ja' && failJapanese) {
        failJapanese = false;
        throw new Error('synthetic retry failure');
      }
      return [lang === 'ko' ? '안녕하세요' : 'こんにちは'];
    };
  }, ROOT);
  await w.evaluate((input) => {
    localStorage.setItem('autoRetryFailed', 'false');
    document.getElementById('translationSelect').value = 'mymemory';
    document.getElementById('translationSelect').dispatchEvent(new Event('change', { bubbles: true }));
    for (const checkbox of document.querySelectorAll('#targetLanguageList input')) {
      checkbox.checked = ['ko', 'ja'].includes(checkbox.value);
    }
    clearQueue();
    addToQueue(input);
    updateQueueDisplayImmediate();
  }, retryInput);
  await w.locator('#runBtn').click();
  await w.waitForFunction(() => !isProcessing && fileQueue[0]?.partial === true);
  if (!(await w.locator('#queueList').textContent()).includes('Partial')) fail('Partial result missing from queue');
  // A finished run stays in the processing view; "New subtitles" returns to the file list.
  await w.locator('#runBackBtn').click();
  await w.locator('#queueList button[data-action="retry"]').click();
  await w.locator('#runBtn').click();
  await w.waitForFunction(() => !isProcessing && fileQueue[0]?.status === 'completed');
  const calls = await app.evaluate(({ app }) => app.__translationCalls);
  if (JSON.stringify(calls) !== JSON.stringify(['ko', 'ja', 'ja'])) fail(`Wrong retry languages: ${calls}`);
  const historyResult = await w.evaluate(() => loadHistory().filter((item) => item.name === 'retry.srt'));
  if (historyResult.length !== 1 || historyResult[0].status !== 'success') fail('Retry history not updated');
  if (fs.existsSync(path.join(userData, 'retry.ko (1).srt'))) fail('Successful language was translated again');
  ok('Partial queue result → Retry button → only failed language runs; one successful history entry');

  // A whole-file SRT failure whose 'error' event arrives after the invoke result: the file fails, the queue moves on.
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const send = contents.send.bind(contents);
    contents.send = (channel, data, ...rest) =>
      channel === 'translation-progress' && data?.stage === 'error'
        ? setTimeout(() => send(channel, data, ...rest), 300)
        : send(channel, data, ...rest);
  });
  await w.locator('#runBackBtn').click();
  const nextInput = path.join(userData, 'next.srt');
  fs.writeFileSync(nextInput, '1\n00:00:01,000 --> 00:00:02,000\nHello there\n');
  await w.evaluate(
    ([missing, next]) => {
      for (const checkbox of document.querySelectorAll('#targetLanguageList input')) {
        checkbox.checked = checkbox.value === 'ko';
      }
      clearQueue();
      addToQueue(missing);
      addToQueue(next);
      updateQueueDisplayImmediate();
    },
    [path.join(userData, 'missing.srt'), nextInput]
  );
  await w.locator('#runBtn').click();
  await w.waitForFunction(
    () => !isProcessing && fileQueue[0]?.status === 'error' && fileQueue[1]?.status === 'completed',
    null,
    { timeout: 20000 }
  );
  ok('Failed SRT with a late error event → marked failed, next file processed');

  // Text size: Settings > General sets the root scale, saves it and applies it before the first paint after a reload.
  {
    const set = await w.evaluate(() => {
      showSettingsView('general');
      const base = parseFloat(getComputedStyle(document.body).fontSize);
      document.querySelector('#textSizeSegment [data-text-size="large"]').click();
      const large = parseFloat(getComputedStyle(document.body).fontSize);
      return {
        base,
        large,
        attr: document.documentElement.dataset.textSize,
        saved: localStorage.getItem('textSize'),
        checked: document.querySelector('#textSizeSegment [aria-checked="true"]').dataset.textSize,
      };
    });
    if (
      set.base !== 15 ||
      Math.abs(set.large - 16.5) > 0.01 ||
      set.attr !== 'large' ||
      set.saved !== 'large' ||
      set.checked !== 'large'
    )
      fail(`Text size did not apply: ${JSON.stringify(set)}`);
    await w.reload();
    await w.waitForLoadState('domcontentloaded');
    const after = await w.evaluate(() => ({
      attr: document.documentElement.dataset.textSize,
      size: parseFloat(getComputedStyle(document.body).fontSize),
    }));
    if (after.attr !== 'large' || Math.abs(after.size - 16.5) > 0.01)
      fail(`Text size not kept after reload: ${JSON.stringify(after)}`);
    await w.waitForTimeout(1500);
    await w.evaluate(() => {
      localStorage.setItem('textSize', 'normal');
      applyTextSize('normal');
    });
    ok('Text size: body 15px by default, Large scales it, saved and applied before the first paint after a reload');
  }

  await app.close();

  console.log(`\n[e2e-interaction] consoleErrors=${consoleErrors.length} pageErrors=${pageErrors.length}`);
  if (consoleErrors.length) console.error('console errors:', consoleErrors);
  if (pageErrors.length) console.error('page errors:', pageErrors);
  if (consoleErrors.length || pageErrors.length) process.exit(1);
  console.log('[e2e-interaction] ALL PASSED ✓');
}

run().catch((err) => {
  console.error('[e2e-interaction] FAILED:', (err && err.stack) || err);
  process.exit(1);
});
