/*
 * appearance — the two little switches in the footer.
 *
 *   ☂ rain on/off   -> <html data-rain="on|off">     (rain.js watches this)
 *   ☾ calm eyes     -> <html data-theme="dark|light"> ("calm eyes" = light)
 *
 * Choices are remembered in localStorage; the tiny inline script in <head>
 * applies them before first paint so there is no flash. Reduced motion parks
 * the rain switch (the light/dark switch still works).
 */
(function () {
  'use strict';

  var root = document.documentElement;
  var rainBtn = document.getElementById('rain-toggle');
  var themeBtn = document.getElementById('theme-toggle');
  var meta = document.getElementById('theme-color');
  if (!rainBtn || !themeBtn) return;

  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  var THEME_COLOR = { dark: '#040806', light: '#edf1e8' };

  var rainText = rainBtn.querySelector('.amb-text');
  var themeIcon = themeBtn.querySelector('.amb-icon');

  function store(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (e) { /* private mode / file:// — the switch still works for this visit */ }
  }

  function rainOn() {
    return root.dataset.rain !== 'off' && !reduced.matches;
  }

  function calmEyes() {
    return root.dataset.theme === 'light';
  }

  function paint() {
    var rain = rainOn();
    var light = calmEyes();

    rainBtn.disabled = !!reduced.matches;
    rainBtn.setAttribute('aria-checked', rain ? 'true' : 'false');
    rainBtn.title = reduced.matches
      ? 'Reduced motion is on — rain is parked'
      : rain ? 'Turn rain off' : 'Turn rain on';
    if (rainText) rainText.textContent = rain ? 'rain on' : 'rain off';

    themeBtn.setAttribute('aria-checked', light ? 'true' : 'false');
    themeBtn.title = light ? 'Switch to dark mode' : 'Switch to light mode';
    if (themeIcon) themeIcon.textContent = light ? '☀' : '☾';

    if (meta) meta.setAttribute('content', light ? THEME_COLOR.light : THEME_COLOR.dark);
  }

  rainBtn.addEventListener('click', function () {
    if (reduced.matches) return;
    var next = root.dataset.rain === 'off' ? 'on' : 'off';
    root.dataset.rain = next;
    store('hub-rain', next);
    paint();
  });

  themeBtn.addEventListener('click', function () {
    var next = calmEyes() ? 'dark' : 'light';
    root.dataset.theme = next;
    store('hub-theme', next);
    paint();
  });

  if (reduced.addEventListener) reduced.addEventListener('change', paint);
  else if (reduced.addListener) reduced.addListener(paint);

  paint();
})();
