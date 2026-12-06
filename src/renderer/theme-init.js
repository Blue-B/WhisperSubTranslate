// Applies the saved appearance (light | dark | system) and text size before the first paint so neither flashes.
// Light and the normal text size are the defaults. shell.js owns later changes and calls the same resolvers.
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
    var size = localStorage.getItem('textSize');
    if (size === 'small' || size === 'large' || size === 'xlarge') root.setAttribute('data-text-size', size);
  } catch (_e) {
    /* storage unavailable: normal size */
  }
  try {
    // Text size (Settings > General): small | normal | large | xlarge sets --text-scale in styles.css.
    var size = localStorage.getItem('textSize');
    if (size === 'small' || size === 'large' || size === 'xlarge') root.setAttribute('data-text-size', size);
  } catch (_e) {
    /* keep the normal size */
  }
  try {
    var lang = localStorage.getItem('uiLang');
    if (lang) root.setAttribute('lang', lang);
  } catch (_e) {
    /* ignore */
  }
})();
