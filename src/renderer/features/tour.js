/* eslint-disable no-unused-vars -- classic renderer globals are shared across feature scripts */
// Guided tour: a dimmed window with a cut-out around one area at a time and a small card (title, one sentence, n/N,
// Back / Next / Skip). It runs once after the first-run setup and again from Settings > General. Finishing or
// skipping saves 'tourDone'. Users who had the app before the redesign get a one-line offer once instead.

// The steps follow the first job: get a speech model (and a translation model when wanted) on the Models page, pick
// them in the Engine group, add a video, start, watch it run. A step names the view (and Models tab) it is on; the tour
// switches there. An area that is not on screen (hidden, collapsed, zero size) is skipped.
// A step with a door is pressed by the user: the highlighted sidebar item or tab is the real control, and pressing it
// (or Next / Enter) opens the next page the way it always does. Watching a page change on its own was hard to follow.
const TOUR_STEPS = [
  { id: 'models', door: '#navModels', target: () => _tourVisible('#navModels') },
  { id: 'speech', view: 'models', tab: 'asr', target: () => _tourVisible('#modelsGrid .model-family[data-cat="asr"]') },
  {
    id: 'mtTab',
    view: 'models',
    tab: 'asr',
    door: '#modelsTabs [data-models-tab="mt"]',
    target: () => _tourVisible('#modelsTabs [data-models-tab="mt"]'),
  },
  {
    id: 'translation',
    view: 'models',
    tab: 'mt',
    target: () => _tourVisible('#modelsGrid .model-family[data-cat="mt"]'),
  },
  { id: 'back', view: 'models', tab: 'mt', door: '#navWorkspace', target: () => _tourVisible('#navWorkspace') },
  { id: 'engine', target: () => _tourVisible('#groupEngine') },
  { id: 'drop', target: () => _tourVisible('#dropZone') },
  { id: 'run', target: () => _tourVisible('#runBtn') },
  { id: 'progress', target: () => _tourVisible('#sbProgress') || _tourProgressSlot() },
];
const TOUR_WAIT_TRIES = 20; // a Models card that is still being drawn is looked for again, 100 ms apart

const TOUR_PAD = 6; // room between an area and the edge of its cut-out
const TOUR_GAP = 14; // room between the cut-out and the card

let _tour = null; // { index: position in TOUR_STEPS, previousFocus }

function isTourOpen() {
  return !!_tour;
}

function _tourRectOf(el) {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

// While the current step is drawn its area is scrolled into view (rows inside the inspector's own scroll area);
// counting the steps only asks whether an area is shown at all.
let _tourDrawing = false;

// The area's rectangle when it is shown, otherwise null.
function _tourVisible(selector) {
  const el = document.querySelector(selector);
  if (!el || el.hidden || !el.getClientRects().length) return null;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return null;
  if (!_tourDrawing) return _tourRectOf(el);
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const r = _tourRectOf(el);
  if (r.width < 4 || r.height < 4) return null;
  if (r.left >= window.innerWidth || r.top >= window.innerHeight || r.left + r.width <= 0 || r.top + r.height <= 0)
    return null;
  return r;
}

// Before any file is added the "In progress" list is hidden: the tour points at the empty place in the sidebar where
// it will appear.
function _tourProgressSlot() {
  const above = _tourVisible('#sbRecent') || _tourVisible('.sb-nav');
  const below = _tourVisible('#sbStatus') || _tourVisible('.sb-bottom');
  const sidebar = _tourVisible('#sidebar');
  if (!above || !below || !sidebar) return null;
  const top = above.top + above.height + 12;
  const height = Math.min(96, below.top - 12 - top);
  if (height < 40) return null;
  return { left: sidebar.left + 12, top, width: sidebar.width - 24, height };
}

// Before any file is added the "In progress" list is empty. While the tour points at it, it shows two sample rows
// drawn like real ones (one translating, one waiting), so the step explains something visible; they go after it.
function _tourSampleProgress(on) {
  const section = document.getElementById('sbProgress');
  const list = document.getElementById('progressFileList');
  if (!section || !list) return;
  if (!on) {
    if (section.dataset.sample) {
      delete section.dataset.sample;
      list.replaceChildren();
      section.hidden = true;
    }
    return;
  }
  if (!section.hidden || fileQueue.length) return;
  const samples = [
    { path: 'interview.mp4', status: 'translating', progress: 42 },
    { path: 'lecture.mp4', status: 'pending', progress: 0 },
  ];
  list.replaceChildren(
    ...samples.map((file, index) => {
      const li = document.createElement('li');
      const row = document.createElement('div');
      row.className = `sb-file${index === 0 ? ' active' : ''}`;
      const text = document.createElement('span');
      text.className = 'sb-file-text';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = _fileLabel(file);
      const sub = document.createElement('span');
      sub.className = 'sub';
      sub.textContent = _runFileSteps(file);
      text.append(name, sub);
      row.append(text, _fileState(file));
      const line = _fileLine(file);
      if (line) row.appendChild(line);
      li.appendChild(row);
      return li;
    })
  );
  const heading = document.getElementById('sbProgressTitle');
  const d = I18N[currentUiLang] || I18N.ko;
  if (heading) heading.textContent = d.sbInProgress;
  section.dataset.sample = '1';
  section.hidden = false;
}

// Whether the view (and Models tab) a step is on is the one shown.
function _tourOnScreen(step) {
  return (step.view || 'workspace') === currentView() && (!step.tab || step.tab === _modelsTab);
}

// A step on another view or tab than the one shown counts as there; it is drawn after the switch. So does a
// Models-page step whose card is not drawn yet (the page reads the hardware first): the tour waits for it.
function _tourVisibleSteps() {
  return TOUR_STEPS.map((step, index) => ({
    step,
    index,
    rect: step.view || !_tourOnScreen(step) ? {} : step.target(),
  })).filter((s) => s.rect);
}

// Shows the view (and Models tab) a step is on.
function _tourShowView(step) {
  const view = step.view || 'workspace';
  if (step.tab && _modelsTab !== step.tab) {
    _modelsTab = step.tab;
    if (currentView() === 'models') renderModels();
  }
  if (currentView() !== view) setView(view);
}

function _tourText(step) {
  const d = I18N[currentUiLang] || I18N.ko;
  const key = step.id[0].toUpperCase() + step.id.slice(1);
  return { title: d[`tour${key}Title`] || '', text: d[`tour${key}Text`] || '' };
}

// The card goes beside the cut-out where it fits (right, left, below, above), inside the window.
function _tourPlaceCard(card, hole) {
  const w = card.offsetWidth;
  const h = card.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clampX = (x) => Math.max(12, Math.min(x, vw - w - 12));
  const clampY = (y) => Math.max(12, Math.min(y, vh - h - 12));
  const right = hole.left + hole.width + TOUR_GAP;
  const below = hole.top + hole.height + TOUR_GAP;
  let x;
  let y;
  if (right + w <= vw - 12) {
    x = right;
    y = clampY(hole.top);
  } else if (hole.left - TOUR_GAP - w >= 12) {
    x = hole.left - TOUR_GAP - w;
    y = clampY(hole.top);
  } else if (below + h <= vh - 12) {
    x = clampX(hole.left + hole.width / 2 - w / 2);
    y = below;
  } else if (hole.top - TOUR_GAP - h >= 12) {
    x = clampX(hole.left + hole.width / 2 - w / 2);
    y = hole.top - TOUR_GAP - h;
  } else {
    // A very large area: the card sits inside it, at its top right, clear of the buttons at its centre and bottom.
    x = clampX(hole.left + hole.width - w - 16);
    y = clampY(hole.top + 16);
  }
  card.style.left = `${Math.round(x)}px`;
  card.style.top = `${Math.round(y)}px`;
}

function _renderTour() {
  if (!_tour) return;
  const steps = _tourVisibleSteps();
  if (!steps.length) return endTour();
  // The current area left the screen (a resize): go on with the next one that is there, else the last one.
  let pos = steps.findIndex((s) => s.index === _tour.index);
  if (pos < 0) {
    pos = steps.findIndex((s) => s.index > _tour.index);
    if (pos < 0) pos = steps.length - 1;
    _tour.index = steps[pos].index;
  }
  const { step } = steps[pos];
  _tourShowView(step);
  _tourSampleProgress(step.id === 'progress');
  _tourDrawing = true;
  let rect = step.target();
  _tourDrawing = false;
  clearTimeout(_tour.wait);
  if (!rect && step.view && (_tour.tries || 0) < TOUR_WAIT_TRIES) {
    // The Models page is still drawing its cards: the cut-out and the card stay where they are (on the sidebar item
    // just pressed) and it looks again, so nothing jumps to the middle and back.
    _tour.tries = (_tour.tries || 0) + 1;
    _tour.wait = setTimeout(_renderTour, 100);
    if (_tour.placed) return;
    rect = { left: window.innerWidth / 2, top: window.innerHeight / 3, width: 0, height: 0 };
  } else {
    _tour.tries = 0;
  }
  if (!rect) return _tourMove(1);
  const d = I18N[currentUiLang] || I18N.ko;
  // The cut-out keeps its ring inside the window (areas at the window's edge, like Settings at the bottom).
  const left = Math.max(3, rect.left - TOUR_PAD);
  const top = Math.max(3, rect.top - TOUR_PAD);
  const right = Math.min(window.innerWidth - 3, rect.left + rect.width + TOUR_PAD);
  const bottom = Math.min(window.innerHeight - 3, rect.top + rect.height + TOUR_PAD);
  const hole = { left, top, width: right - left, height: bottom - top };
  const holeEl = _tourSetHole(hole);
  // A step the user presses: the highlighted control itself goes on (like Next), and a pointer taps it so the card's
  // only button (Skip) is not taken for the way on.
  holeEl.classList.toggle('is-door', !!step.door);
  const tap = document.getElementById('tourTap');
  tap.toggleAttribute('hidden', !step.door); // an <svg> has no .hidden property
  if (step.door) {
    tap.style.left = `${Math.round(rect.left + Math.min(rect.width * 0.6, rect.width - 8))}px`;
    tap.style.top = `${Math.round(rect.top + rect.height * 0.55)}px`;
  }
  const { title, text } = _tourText(step);
  document.getElementById('tourTitle').textContent = title;
  document.getElementById('tourText').textContent = text;
  document.getElementById('tourCount').textContent = `${pos + 1}/${steps.length}`;
  const card = document.getElementById('tourCard');
  card.dataset.step = step.id;
  // The character appears small on the first card only.
  document.getElementById('tourWispy').hidden = pos !== 0;
  const prev = document.getElementById('tourPrev');
  prev.hidden = pos === 0;
  prev.textContent = d.tourPrev || '이전';
  const next = document.getElementById('tourNext');
  next.textContent = pos === steps.length - 1 ? d.tourDone || '마치기' : d.tourNext || '다음';
  next.hidden = !!step.door; // the user presses the highlighted control instead
  const skip = document.getElementById('tourSkip');
  skip.textContent = d.tourSkip || '건너뛰기';
  skip.hidden = pos === steps.length - 1;
  _tourPlaceCard(card, hole);
  // From the second card on, the cut-out and the card slide from one area to the next.
  if (!_tour.placed) {
    _tour.placed = true;
    requestAnimationFrame(() => _tour && document.getElementById('tourLayer').classList.add('is-gliding'));
  }
}

function _tourSetHole(hole) {
  const holeEl = document.getElementById('tourHole');
  Object.assign(holeEl.style, {
    left: `${hole.left}px`,
    top: `${hole.top}px`,
    width: `${hole.width}px`,
    height: `${hole.height}px`,
  });
  return holeEl;
}

function _tourFocus() {
  const next = document.getElementById('tourNext');
  (next.hidden ? document.getElementById('tourCard') : next).focus();
}

function _tourMove(delta) {
  if (!_tour) return;
  // Going on from a door step presses the door itself, so the page opens the way the user's own click opens it.
  const door = delta > 0 && TOUR_STEPS[_tour.index].door;
  if (door) document.querySelector(door)?.click();
  const steps = _tourVisibleSteps();
  const pos = steps.findIndex((s) => s.index === _tour.index);
  const target = pos + delta;
  if (target >= steps.length) return endTour();
  if (target < 0) return;
  _tour.index = steps[target].index;
  _renderTour();
  _tourFocus();
}

function _tourKeydown(event) {
  if (!_tour) return;
  // The tour owns the keyboard while it shows: the app's own shortcuts wait.
  event.stopPropagation();
  if (event.key === 'Escape') {
    event.preventDefault();
    endTour({ skipped: true });
  } else if (event.key === 'ArrowRight' || (event.key === 'Enter' && TOUR_STEPS[_tour.index].door)) {
    event.preventDefault();
    _tourMove(1);
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    _tourMove(-1);
  } else if (event.key === 'Tab') {
    const buttons = [...document.querySelectorAll('#tourCard button')].filter((b) => !b.hidden);
    const at = buttons.indexOf(document.activeElement);
    event.preventDefault();
    const nextAt = at < 0 ? 0 : (at + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
    buttons[nextAt]?.focus();
  }
}

function _tourResize() {
  if (_tour) _renderTour();
}

// at: the step to open on (the "Continue" of the toast after Skip).
function startTour(at = 0) {
  if (_tour) return true;
  if (_isSheetOpen()) return false;
  if (currentView() === 'settings' && !requestHideSettingsView(() => startTour(at))) return false;
  setView('workspace');
  if (!isProcessing && !translationSessionActive) setWorkspaceMode('compose');
  closeLanguageMenu();
  closeRunMoreMenu();
  hideReportCoach();
  hideTourOffer();
  _tour = { index: at, previousFocus: document.activeElement };
  const layer = document.getElementById('tourLayer');
  layer.hidden = false;
  document.addEventListener('keydown', _tourKeydown, true);
  window.addEventListener('resize', _tourResize);
  _renderTour();
  _tourFocus();
  return true;
}

// skipped: closed with Skip or Esc before the end. A toast offers to go on from the same step, since Skip can be
// pressed by mistake when the next step waits for a click elsewhere.
function endTour({ skipped = false } = {}) {
  if (!_tour) return;
  const { previousFocus, index } = _tour;
  clearTimeout(_tour.wait);
  document.getElementById('tourLayer').classList.remove('is-gliding');
  _tour = null;
  _tourSampleProgress(false);
  document.getElementById('tourLayer').hidden = true;
  document.removeEventListener('keydown', _tourKeydown, true);
  window.removeEventListener('resize', _tourResize);
  try {
    localStorage.setItem('tourDone', '1');
  } catch (_e) {
    /* shown again next time */
  }
  if (previousFocus?.isConnected) previousFocus.focus();
  if (skipped) {
    const d = I18N[currentUiLang] || I18N.ko;
    showToast(d.tourClosed, { label: d.tourContinue, onClick: () => startTour(index) });
  }
}

// After the first-run setup: the tour starts by itself once.
function startFirstTour() {
  if (localStorage.getItem('tourDone') === '1') return;
  startTour();
}

// Users who had the app before: a one-line offer, once.
function maybeOfferTour() {
  if (localStorage.getItem('tourDone') === '1' || localStorage.getItem('tourOffered') === '1') return;
  localStorage.setItem('tourOffered', '1');
  document.getElementById('tourOffer').hidden = false;
}

function hideTourOffer() {
  const offer = document.getElementById('tourOffer');
  if (offer) offer.hidden = true;
}

function initTour() {
  const layer = document.getElementById('tourLayer');
  if (!layer || layer.dataset.wired) return;
  layer.dataset.wired = '1';
  document.getElementById('tourNext').addEventListener('click', () => _tourMove(1));
  document.getElementById('tourHole').addEventListener('click', () => {
    if (_tour && TOUR_STEPS[_tour.index].door) _tourMove(1);
  });
  document.getElementById('tourPrev').addEventListener('click', () => _tourMove(-1));
  document.getElementById('tourSkip').addEventListener('click', () => endTour({ skipped: true }));
  document.getElementById('startTourBtn')?.addEventListener('click', () => startTour());
  document.getElementById('tourOfferStart')?.addEventListener('click', () => startTour());
  document.getElementById('tourOfferClose')?.addEventListener('click', () => hideTourOffer());
}
