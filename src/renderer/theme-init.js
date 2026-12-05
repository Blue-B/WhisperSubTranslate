// Applies the saved appearance (light | dark | system) before the first paint so the theme never flashes.
// Light is the default. shell.js owns later changes and calls the same resolver.
(function () {
  var mode = 'light';
  try {
    mode = localStorage.getItem('appearance') || 'light';
  } catch (_e) {
    /* storage unavailable: keep the default */
  }
  var dark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  var root = document.documentElement;
  root.setAttribute('data-theme', dark ? 'dark' : 'light');
  try {
    var lang = localStorage.getItem('uiLang');
    if (lang) root.setAttribute('lang', lang);
  } catch (_e) {
    /* ignore */
  }
})();
