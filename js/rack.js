/*
 * The Rack — a tiny datacenter that happens to spell ebin.alex.
 *
 * 2,000 LEDs exactly, one per server in the fleet:
 *   1,760 for the wordmark (110 base cells x 4 x 4) + 240 for the cursor.
 *
 * The fleet breathes (slow wave + sporadic disk-activity blinks). Every few
 * seconds one to three LEDs drift amber -> red; a playbook sweep crosses the
 * wordmark and flips everything behind it back to green. Click anywhere (or
 * type `fix` in the terminal) to dispatch a sweep yourself.
 *
 * Rendering is a low-res 2D canvas (one LED = one pixel, or a 2x2 dot with a
 * dark corner for the dot-matrix look on big screens), scaled with CSS
 * `image-rendering: pixelated`. No dependencies, no images, no webfonts.
 */
(function () {
  'use strict';

  var FONT = window.PIXEL_FONT;
  if (!FONT || !FONT.wordmarkInfo) return;

  var info = FONT.wordmarkInfo();
  var SCALE = FONT.wordmark.scale;
  var COLS = info.cols; // 232 LED columns
  var ROWS = info.rows; // 36 LED rows
  var STEP = 1 / 60;
  var LEVELS = 32;

  var wordmark = document.querySelector('.wordmark');
  var stack = document.querySelector('.stack');
  var canvas = document.getElementById('rack-canvas');
  var footer = document.getElementById('contact');
  var statusText = document.getElementById('status-text');
  var alertCount = document.getElementById('alert-count');
  var resolvedCount = document.getElementById('resolved-count');
  var favicon = document.getElementById('favicon');
  if (!wordmark || !stack || !canvas || !footer) return;

  var ctx = canvas.getContext('2d');
  if (!ctx) return;

  var BASE_TITLE = 'ebin.alex';
  var TAU = Math.PI * 2;

  /* ---------- the fleet ---------- */

  function makeLed(x, y, cursor) {
    return {
      x: x,
      y: y,
      cursor: cursor,
      phase: Math.random() * TAU,
      speed: 0.45 + Math.random() * 1.15,
      bias: 0.7 + Math.random() * 0.6,
      state: 0, // 0 = up, 1 = warning (amber), 2 = alert (red)
      flash: 0 // 1 -> 0 after a heal, lifts the LED to hot green
    };
  }

  var leds = [];
  var fleet = []; // non-cursor LEDs, the ones that can raise alerts
  var base = FONT.layout(FONT.wordmark.text, FONT.wordmark.gap).cells;
  var i, dx, dy, x, y, led;

  for (i = 0; i < base.length; i++) {
    for (dy = 0; dy < SCALE; dy++) {
      for (dx = 0; dx < SCALE; dx++) {
        led = makeLed(base[i].x * SCALE + dx, base[i].y * SCALE + dy, false);
        leds.push(led);
        fleet.push(led);
      }
    }
  }

  var cur = info.cursor;
  for (y = cur.y; y < cur.y + cur.h; y++) {
    for (x = cur.x; x < cur.x + cur.w; x++) {
      leds.push(makeLed(x, y, true));
    }
  }

  /* ---------- colour ramps (level 0..31 -> rgb) ---------- */

  function ramp(stops) {
    var out = new Array(LEVELS);
    for (var n = 0; n < LEVELS; n++) {
      var t = n / (LEVELS - 1);
      var a = stops[0];
      var b = stops[stops.length - 1];
      for (var k = 0; k < stops.length - 1; k++) {
        if (t >= stops[k][0] && t <= stops[k + 1][0]) {
          a = stops[k];
          b = stops[k + 1];
          break;
        }
      }
      var span = b[0] - a[0] || 1;
      var f = (t - a[0]) / span;
      out[n] = 'rgb(' +
        Math.round(a[1] + (b[1] - a[1]) * f) + ',' +
        Math.round(a[2] + (b[2] - a[2]) * f) + ',' +
        Math.round(a[3] + (b[3] - a[3]) * f) + ')';
    }
    return out;
  }

  var RAMP_OK = ramp([
    [0, 9, 26, 18],
    [0.28, 15, 58, 39],
    [0.55, 38, 138, 88],
    [0.78, 92, 228, 155],
    [1, 206, 255, 226]
  ]);
  var RAMP_WARN = ramp([
    [0, 26, 18, 4],
    [0.35, 92, 58, 6],
    [0.72, 214, 138, 10],
    [1, 255, 226, 163]
  ]);
  var RAMP_ALERT = ramp([
    [0, 30, 8, 8],
    [0.35, 110, 16, 16],
    [0.72, 218, 40, 40],
    [1, 255, 201, 201]
  ]);

  // "calm eyes" (light theme): the rack is dark ink on paper, so brightness
  // runs the other way — dim LEDs are pale, hot LEDs are deep green.
  var RAMP_OK_LIGHT = ramp([
    [0, 205, 217, 205],
    [0.28, 150, 181, 158],
    [0.55, 72, 146, 104],
    [0.78, 20, 112, 66],
    [1, 4, 58, 32]
  ]);
  var RAMP_WARN_LIGHT = ramp([
    [0, 232, 220, 200],
    [0.35, 205, 170, 95],
    [0.72, 158, 100, 8],
    [1, 96, 54, 0]
  ]);
  var RAMP_ALERT_LIGHT = ramp([
    [0, 238, 214, 214],
    [0.35, 214, 140, 140],
    [0.72, 184, 44, 44],
    [1, 112, 14, 14]
  ]);

  /* ---------- state ---------- */

  var alerts = []; // { led, age, crit }
  var resolved = 0;
  var elapsed = 0;
  var nextAlertAt = 4 + Math.random() * 3;
  var nextSweepAt = 9 + Math.random() * 5;
  var sweep = null; // { x, speed }
  var lastCategory = 'ok';
  var raf = 0;
  var lastFrame = 0;
  var acc = 0;
  var sub = 0; // canvas pixels per LED: 2 = dot-matrix, 1 = solid
  var running = false;
  var theme = 'dark'; // 'dark' | 'light' — mirrors <html data-theme>

  /* ---------- pointer hover over the wordmark ---------- */

  // A warm glow that follows the pointer across the LEDs, plus a soft ripple
  // ring expanding from where it enters. Pure simulation state: no DOM work
  // per move, and it fades out smoothly on pointerleave (touch gets a brief
  // flare that decays after pointer-up). With prefers-reduced-motion the loop
  // is parked, so nothing animates.
  var hoverOn = false;
  var hoverX = -999;
  var hoverY = -999;
  var hoverAmp = 0;
  var ripples = []; // { x, y, r, age }

  /* ---------- status (footer, tab title, favicon) ---------- */

  var iconCanvas = document.createElement('canvas');
  iconCanvas.width = 64;
  iconCanvas.height = 64;

  function updateFavicon(category) {
    var c = iconCanvas.getContext('2d');
    if (!c) return;
    var col = category === 'alert' ? '#ff4d4d' : category === 'warn' ? '#ffb000' : '#3ddc84';
    c.clearRect(0, 0, 64, 64);
    c.fillStyle = '#040806';
    c.fillRect(0, 0, 64, 64);
    c.fillStyle = '#12241b';
    c.fillRect(6, 6, 52, 52);
    c.save();
    c.shadowColor = col;
    c.shadowBlur = 12;
    c.fillStyle = col;
    c.fillRect(16, 16, 32, 32);
    c.restore();
    c.fillStyle = 'rgba(255,255,255,0.32)';
    c.fillRect(20, 20, 12, 6);
    if (favicon) {
      favicon.type = 'image/png';
      favicon.href = iconCanvas.toDataURL('image/png');
    }
  }

  function category() {
    if (!alerts.length) return 'ok';
    for (var k = 0; k < alerts.length; k++) {
      if (alerts[k].crit) return 'alert';
    }
    return 'warn';
  }

  function refreshStatus() {
    var n = alerts.length;
    var cat = category();
    var titleState = n === 0 ? 'all systems operational' : n + ' alert' + (n === 1 ? '' : 's');
    var label = n === 0
      ? 'all systems operational'
      : cat === 'warn' ? 'degraded — warning' : 'degraded — playbook en route';
    if (alertCount) alertCount.textContent = String(n);
    if (statusText) statusText.textContent = label;
    footer.dataset.state = cat;
    document.title = BASE_TITLE + ' — ' + titleState;
    if (cat !== lastCategory) {
      lastCategory = cat;
      updateFavicon(cat);
    }
  }

  /* ---------- simulation ---------- */

  function spawnAlert() {
    for (var tries = 0; tries < 24; tries++) {
      var led = fleet[(Math.random() * fleet.length) | 0];
      if (led.state !== 0) continue;
      if (sweep && led.x <= sweep.x + 6) continue; // not behind the playbook front
      led.state = 1;
      alerts.push({ led: led, age: 0, crit: false });
      refreshStatus();
      return;
    }
  }

  function heal(entry) {
    entry.led.state = 0;
    entry.led.flash = 1;
    var idx = alerts.indexOf(entry);
    if (idx !== -1) alerts.splice(idx, 1);
    resolved++;
    if (resolvedCount) resolvedCount.textContent = String(resolved);
    refreshStatus();
  }

  function startSweep(fast) {
    if (sweep) return false;
    sweep = { x: -6, speed: COLS / (fast ? 1.05 : 1.85) };
    return true;
  }

  function step(dt) {
    elapsed += dt;
    var i, a;

    // amber -> red after a beat
    for (i = 0; i < alerts.length; i++) {
      a = alerts[i];
      a.age += dt;
      if (!a.crit && a.age > 0.85) {
        a.crit = true;
        a.led.state = 2;
        refreshStatus();
      }
    }

    // a little drift every few seconds (up to 3 alerts at once)
    if (elapsed >= nextAlertAt) {
      if (alerts.length < 3) spawnAlert();
      nextAlertAt = elapsed + 5 + Math.random() * 4.5;
    }

    // periodic health-check sweep, even when everything is clean
    if (!sweep && elapsed >= nextSweepAt) {
      startSweep(false);
      nextSweepAt = elapsed + 11 + Math.random() * 7;
    }

    // the playbook front: everything behind it is back to green
    if (sweep) {
      sweep.x += sweep.speed * dt;
      for (i = alerts.length - 1; i >= 0; i--) {
        if (alerts[i].led.x <= sweep.x) heal(alerts[i]);
      }
      if (sweep.x > COLS + 8) sweep = null;
    }

    // heal flash decay
    for (i = 0; i < leds.length; i++) {
      if (leds[i].flash > 0) {
        leds[i].flash -= dt * 1.9;
        if (leds[i].flash < 0) leds[i].flash = 0;
      }
    }

    // hover glow eases in/out; ripple rings expand, fade, then retire
    hoverAmp += ((hoverOn && !reduced.matches ? 1 : 0) - hoverAmp) * Math.min(1, dt * 7);
    for (i = ripples.length - 1; i >= 0; i--) {
      var rp = ripples[i];
      rp.age += dt;
      rp.r += dt * 46;
      if (rp.age > 1.15) ripples.splice(i, 1);
    }
  }

  function runPlaybook() {
    if (reduced.matches || !running || sweep) return false;
    var ok = startSweep(true);
    if (ok) nextSweepAt = elapsed + 11 + Math.random() * 7;
    return ok;
  }

  /* ---------- drawing ---------- */

  function render() {
    var t = elapsed;
    ctx.clearRect(0, 0, COLS * sub, ROWS * sub);

    // the cursor is a terminal cursor: it blinks only while nothing is wrong
    var cursorOn = 1;
    if (!alerts.length) {
      var ph = (t % 1.04) / 1.04;
      cursorOn = ph < 0.6 ? 1 : 0.18;
    }

    var sweepX = sweep ? sweep.x : -999;
    var light = theme === 'light';
    var rampOk = light ? RAMP_OK_LIGHT : RAMP_OK;
    var rampWarn = light ? RAMP_WARN_LIGHT : RAMP_WARN;
    var rampAlert = light ? RAMP_ALERT_LIGHT : RAMP_ALERT;

    for (var n = 0; n < leds.length; n++) {
      var l = leds[n];
      var palette = rampOk;
      var b;

      if (l.state === 2) {
        palette = rampAlert;
        b = 0.62 + 0.26 * (0.5 + 0.5 * Math.sin(t * 7.5 + l.phase));
      } else if (l.state === 1) {
        palette = rampWarn;
        b = 0.62 + 0.2 * (0.5 + 0.5 * Math.sin(t * 11 + l.phase));
      } else if (l.cursor) {
        b = (0.68 + 0.06 * Math.sin(t * 2.2)) * cursorOn;
      } else {
        // calm field + sporadic disk-activity blink + hot heal flash
        var wave = 0.5 + 0.5 * Math.sin(t * 0.55 + l.x * 0.11 + l.y * 0.19);
        var s = Math.sin(t * l.speed + l.phase);
        var blink = s > 0 ? Math.pow(s, 26) : 0;
        b = 0.33 + 0.15 * wave + 0.44 * blink * l.bias + l.flash * 0.75;
      }

      // playbook sweep: tight glow ahead of the front, soft tail behind it
      if (sweep) {
        var d = sweepX - l.x;
        var band = d >= 0 ? Math.exp(-(d * d) / 12.5) : Math.exp(-(d * d) / 190);
        b += band * (l.state === 0 ? 0.5 : 0.12);
      }

      // pointer hover: glow under the cursor + expanding ripple rings
      if (hoverAmp > 0.01) {
        var hx = l.x - hoverX;
        var hy = l.y - hoverY;
        var hd2 = hx * hx + hy * hy;
        if (hd2 < 40000) {
          b += Math.exp(-hd2 / 110) * hoverAmp * (l.state === 0 ? 0.5 : 0.08);
          for (var q = 0; q < ripples.length; q++) {
            var ring = Math.sqrt(hd2) - ripples[q].r;
            b += Math.exp(-(ring * ring) / 9) * (1 - ripples[q].age / 1.15) * 0.45;
          }
        }
      }

      if (b > 1) b = 1;
      else if (b < 0) b = 0;
      ctx.fillStyle = palette[(b * (LEVELS - 1) + 0.5) | 0];

      if (sub === 2) {
        // 2x2 LED with the bottom-right corner left dark: dot-matrix look.
        // A warning/alert LED is drawn as a full block so it reads bigger.
        var px = l.x * 2;
        var py = l.y * 2;
        if (l.state !== 0) {
          ctx.fillRect(px, py, 2, 2);
        } else {
          ctx.fillRect(px, py, 2, 1);
          ctx.fillRect(px, py + 1, 1, 1);
        }
      } else {
        ctx.fillRect(l.x, l.y, 1, 1);
      }
    }
  }

  /* ---------- loop / lifecycle ---------- */

  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    if (!lastFrame) lastFrame = now;
    var dt = (now - lastFrame) / 1000;
    lastFrame = now;
    if (dt > 0.1) dt = 0.1; // tab-switch / hiccup guard
    acc += dt;
    var steps = 0;
    while (acc >= STEP && steps < 6) {
      step(STEP);
      acc -= STEP;
      steps++;
    }
    if (acc > STEP) acc = 0;
    if (steps) render();
  }

  function start() {
    if (running) return;
    running = true;
    wordmark.classList.add('is-live');
    measure();
    lastFrame = 0;
    acc = 0;
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  // The footer's "calm eyes" switch flips <html data-theme>; repaint in the
  // matching LED ramps (SVG fallback colours come from CSS variables).
  function syncTheme() {
    var next = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    if (next === theme) return;
    theme = next;
    if (running) render();
  }

  if (window.MutationObserver) {
    new MutationObserver(syncTheme).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });
  }

  function sync() {
    if (reduced.matches) {
      stop();
      wordmark.classList.remove('is-live');
      return;
    }
    if (document.hidden) {
      stop();
    } else if (!running) {
      start();
    }
  }

  /* ---------- sizing: LED size decides dot-matrix vs solid ---------- */

  function measure() {
    var width = stack.getBoundingClientRect().width;
    if (!width) return;
    var ledPx = width / COLS;
    var want = ledPx >= 2.6 ? 2 : 1;
    if (want === sub && canvas.width === COLS * want) return;
    sub = want;
    canvas.width = COLS * sub;
    canvas.height = ROWS * sub;
    ctx.imageSmoothingEnabled = false;
    if (running) render();
  }

  wordmark.addEventListener('click', function () {
    runPlaybook();
  });

  // hover glow + ripple; reduced motion parks the loop, so nothing animates
  wordmark.addEventListener('pointerenter', function (e) {
    var rect = stack.getBoundingClientRect();
    if (!rect.width) return;
    hoverOn = true;
    hoverX = ((e.clientX - rect.left) / rect.width) * COLS;
    hoverY = ((e.clientY - rect.top) / rect.height) * ROWS;
    if (ripples.length < 3) ripples.push({ x: hoverX, y: hoverY, r: 0, age: 0 });
  });
  wordmark.addEventListener('pointermove', function (e) {
    var rect = stack.getBoundingClientRect();
    if (!rect.width) return;
    hoverOn = true;
    hoverX = ((e.clientX - rect.left) / rect.width) * COLS;
    hoverY = ((e.clientY - rect.top) / rect.height) * ROWS;
  });
  wordmark.addEventListener('pointerleave', function () {
    hoverOn = false;
  });

  document.addEventListener('visibilitychange', sync);
  if (reduced.addEventListener) reduced.addEventListener('change', sync);
  else if (reduced.addListener) reduced.addListener(sync);

  if (window.ResizeObserver) {
    new ResizeObserver(measure).observe(stack);
  } else {
    window.addEventListener('resize', measure);
  }

  // go
  syncTheme();
  measure();
  refreshStatus();
  sync();

  window.RACK = {
    runPlaybook: runPlaybook,
    status: function () {
      var crit = 0;
      for (var k = 0; k < alerts.length; k++) if (alerts[k].crit) crit++;
      return {
        fleet: leds.length,
        alerts: alerts.length,
        critical: crit,
        resolved: resolved,
        elapsed: elapsed,
        sweeping: !!sweep,
        live: running,
        reduced: reduced.matches,
        theme: theme,
        hover: Math.round(hoverAmp * 100) / 100,
        ripples: ripples.length
      };
    }
  };
})();
