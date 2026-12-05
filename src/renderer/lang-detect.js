// The language the interface starts in when the user has not picked one: the first of the system's preferred
// languages that the app has strings for (any Chinese variant counts as zh), otherwise English.
// A saved choice always wins over this; state.js and the first-run setup call it.
const UI_LANGUAGES = ['ko', 'en', 'ja', 'zh', 'pl'];

function detectUiLanguage(tags) {
  for (const tag of Array.isArray(tags) ? tags : [tags]) {
    const base = String(tag || '')
      .toLowerCase()
      .split(/[-_]/)[0];
    if (UI_LANGUAGES.includes(base)) return base;
  }
  return 'en';
}

function systemLanguageTags() {
  if (typeof navigator === 'undefined') return [];
  return navigator.languages && navigator.languages.length ? [...navigator.languages] : [navigator.language];
}
