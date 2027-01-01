/*
 * rain-handoff — keep the rain going across reloads and page switches.
 *
 * Both rain engines (js/rain.js on the hub + writing pages, about/rain.js on
 * the about page) snapshot their live drops to sessionStorage on pagehide
 * (plus a periodic save as a fallback) and adopt the snapshot on the next
 * page load when it is fresh. Same-tab only, no network, no cookies.
 *
 * Everything is wrapped in try/catch so blocked storage (private mode,
 * disabled site data) simply returns null and the engine falls back to its
 * warm start.
 */
(function () {
  'use strict';

  var KEY = 'hub-rain-handoff';
  var MAX_AGE = 4000; // ms — a stale snapshot is ignored

  function save(snap) {
    if (!snap) return;
    snap.v = 1;
    snap.savedAt = Date.now();
    try {
      window.sessionStorage.setItem(KEY, JSON.stringify(snap));
    } catch (e) { /* storage unavailable or full: skip, warm start covers it */ }
  }

  function load() {
    var raw;
    try {
      raw = window.sessionStorage.getItem(KEY);
    } catch (e) {
      return null;
    }
    if (!raw) return null;
    var snap;
    try {
      snap = JSON.parse(raw);
    } catch (e) {
      return null;
    }
    if (!snap || snap.v !== 1 || !Array.isArray(snap.drops)) return null;
    var age = Date.now() - snap.savedAt;
    if (!isFinite(age) || age < 0 || age > MAX_AGE) return null;
    snap.age = age;
    return snap;
  }

  function clear() {
    try {
      window.sessionStorage.removeItem(KEY);
    } catch (e) { /* ignore */ }
  }

  window.RAIN_HANDOFF = { save: save, load: load, clear: clear, MAX_AGE: MAX_AGE };
})();
