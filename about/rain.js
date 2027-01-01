/*
 * rain — heavy pixel downpour for /about/ (a fork of the rack's rain.js).
 *
 * Two low-res canvases (one rain pixel = 2–4 CSS px): the back canvas sits
 * behind the page and carries the downpour; the front canvas sits over the
 * content with a handful of near drops and the light splashes where rain
 * lands on text. Text elements marked [data-rain-text] are measured line by
 * line with Range rects. Text is not a wall: drops pass straight through a
 * line box (so the rain stays even, with no gap or dry shadow upwind of the
 * text) and only flick a small splash off it once per line.
 *
 * Density and motion follow vaxry.net's storm: one drop per ~650 low-res
 * pixels (clamped 65–430), and speeds are in low-res pixels per second scaled
 * by the rain pixel size (wind ≈ -403, fall ≈ 195 low-res px/s → roughly
 * 1200 / 585 CSS px/s at 1440×900, about 1.2 s to cross the screen).
 *
 * Colours come from CSS custom properties so the theme owns the look:
 *   --rain-dim, --rain-mid, --rain-bright, --rain-highlight
 *
 * Continuity: live drops are handed off between reloads and page loads
 * through sessionStorage (see ../js/rain-handoff.js, shared with the rack's
 * rain.js), so switching between /about/ and the rest of the site keeps the
 * same storm going.
 *
 * Parks itself when <html data-rain="off">, under prefers-reduced-motion,
 * and in hidden tabs. No dependencies.
 */
(function () {
  'use strict';

  var root = document.documentElement;
  var canvas = document.getElementById('rain-canvas');
  if (!canvas) return;
  var ctx = canvas.getContext('2d');
  if (!ctx) return;
  var front = document.getElementById('rain-front');
  var fctx = front ? front.getContext('2d') : null;

  var STEP = 1 / 60;
  var MAX_SPLASHES = 180;
  var PALETTE_VARS = ['--rain-dim', '--rain-mid', '--rain-bright', '--rain-highlight'];
  var PALETTE_FALLBACK = ['#0a2e1f', '#145239', '#2a8f5e', '#7fe3ad'];

  // Continuity: while running, a handoff snapshot is saved every SAVE_EVERY
  // frames (and on pagehide). A cold start already fills the sky in place
  // (place(d, true)), so there is nothing to pre-roll.
  var SAVE_EVERY = 60;

  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  var view = { x: 0, y: 0, w: 1, h: 1 };
  var pixel = 2;            // CSS px per rain pixel
  var drops = [];
  var splashes = [];        // { x, y, vx, vy, life, kind: splash|bead|drip, edge?, rect? }
  var rects = [];           // every obstacle (text line boxes), document coords
  var solids = [];          // only solid [data-rain-obstacle] blocks (not text)
  var near = [];            // obstacles close to the viewport
  var nextRectId = 1;
  var palette = PALETTE_FALLBACK.slice();
  var time = 0;             // simulation clock (wind gusts)
  var wind = -403;          // horizontal wind, low-res px/s; blows right -> left
  var acc = 0;
  var raf = 0;
  var running = false;
  var last = 0;
  var dirty = true;         // layout / palette need a refresh
  var frames = 0;
  var warmed = false;       // first layout done (handoff adopted or warm start)
  var restored = false;     // that first layout adopted a fresh handoff
  var restoredCount = 0;    // how many drops came from that snapshot
  var savedFrame = 0;       // frame count at the last periodic snapshot

  /* ---------- geometry ---------- */

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function pixelSize(w, h) {
    return Math.max(2, Math.ceil(w / 640), Math.ceil(h / 540));
  }

  // Heavy downpour, like vaxry.net's storm: one drop per ~650 pixels of the
  // low-res simulation, clamped 65–430. (The rack uses a calmer 45–320.)
  function dropCount(w, h) {
    var p = pixelSize(w, h);
    var gw = Math.ceil(w / p);
    var gh = Math.ceil(h / p);
    return Math.min(430, Math.max(65, Math.floor((gw * gh) / 650)));
  }

  // Wind gets stronger toward the bottom of the screen (perspective) and
  // wobbles a little across space, so neighbouring drops never move in lockstep.
  function windAt(x, y, h, base, t) {
    return base * (1 + 0.9 * clamp01(y / Math.max(1, h))) *
      (1 + 0.025 * Math.sin(x * 0.009 + y * 0.013 + t * 0.6));
  }

  // First obstacle hit by the segment (x,y) -> (x+dx, y+dy), within t in [0, maxT].
  // Returns null, or { rect, t, x, y, nx, ny } with the normal of the hit face.
  function raycast(list, x, y, dx, dy, maxT) {
    if (!isFinite(x) || !isFinite(y) || !isFinite(dx) || !isFinite(dy)) return null;
    var best = null;
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      var tMin = 0;
      var tMax = best ? best.t : maxT;
      var nx = 0;
      var ny = 0;
      var miss = false;
      for (var axis = 0; axis < 2; axis++) {
        var o = axis === 0 ? x : y;
        var d = axis === 0 ? dx : dy;
        var lo = axis === 0 ? r.left : r.top;
        var hi = axis === 0 ? r.right : r.bottom;
        if (d === 0) {
          if (o < lo || o > hi) { miss = true; break; }
          continue;
        }
        var t1 = (lo - o) / d;
        var t2 = (hi - o) / d;
        var enter = Math.min(t1, t2);
        if (enter >= tMin) {
          tMin = enter;
          nx = axis === 0 ? -Math.sign(d) : 0;
          ny = axis === 1 ? -Math.sign(d) : 0;
        }
        tMax = Math.min(tMax, Math.max(t1, t2));
      }
      if (miss || tMin > tMax) continue;
      if (best && tMin >= best.t) continue;
      best = { rect: r, t: tMin, x: x + dx * tMin, y: y + dy * tMin, nx: nx, ny: ny };
    }
    return best;
  }

  function hitSegment(x0, y0, x1, y1) {
    return raycast(near, x0, y0, x1 - x0, y1 - y0, 1);
  }

  // Is there a solid ledge upwind of (x, y)? If so, a drop cannot spawn
  // there. Text line boxes never block drops: rain falls straight through
  // words and only flicks a splash off them, so there are no dry shadows
  // or gaps around text.
  function hitUpstream(x, y, vx, vy) {
    if (!solids.length) return false;
    return raycast(solids, x, y, -vx, -vy, Infinity) !== null;
  }

  function insideSolid(x, y) {
    for (var i = 0; i < solids.length; i++) {
      var r = solids[i];
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
    }
    return false;
  }

  function outOfView(x, y, margin) {
    var m = margin === undefined ? 64 : margin;
    return x < view.x - m || x > view.x + view.w + m || y < view.y - m || y > view.y + view.h + m;
  }

  /* ---------- obstacles ---------- */

  function measureObstacles() {
    var out = [];
    var els = document.querySelectorAll('[data-rain-text], [data-rain-obstacle]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (typeof el.checkVisibility === 'function' &&
          !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;

      // Text: measure each text node line-by-line, so drops land on the words
      // themselves rather than on an invisible full-width block.
      if (el.hasAttribute('data-rain-text')) {
        var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
        var node;
        while ((node = walker.nextNode())) {
          if (!node.nodeValue || !node.nodeValue.trim()) continue;
          var range = document.createRange();
          range.selectNodeContents(node);
          var list = range.getClientRects();
          for (var j = 0; j < list.length; j++) {
            var b = list[j];
            if (b.width < 2 || b.height < 2) continue;
            // Trim the line-box leading so impacts sit on the glyphs.
            var trim = Math.min(b.height * 0.2, 4);
            out.push({
              id: nextRectId++,
              left: b.left + view.x,
              top: b.top + view.y + trim,
              right: b.right + view.x,
              bottom: b.bottom + view.y - trim,
              text: true
            });
          }
        }
        continue;
      }

      // Solid panels: the whole box is an obstacle.
      var r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      out.push({
        id: nextRectId++,
        left: r.left + view.x,
        top: r.top + view.y,
        right: r.right + view.x,
        bottom: r.bottom + view.y,
        text: false
      });
    }
    return out;
  }

  function readPalette() {
    var cs = getComputedStyle(root);
    var supports = window.CSS && typeof window.CSS.supports === 'function';
    for (var i = 0; i < PALETTE_VARS.length; i++) {
      var v = cs.getPropertyValue(PALETTE_VARS[i]).trim();
      palette[i] = v && (!supports || window.CSS.supports('color', v)) ? v : PALETTE_FALLBACK[i];
    }
  }

  /* ---------- layout ---------- */

  function layout() {
    view.x = window.scrollX || 0;
    view.y = window.scrollY || 0;
    view.w = Math.max(1, window.innerWidth || root.clientWidth || 1);
    view.h = Math.max(1, window.innerHeight || root.clientHeight || 1);
    pixel = pixelSize(view.w, view.h);

    var gw = Math.max(1, Math.floor(view.w / pixel));
    var gh = Math.max(1, Math.floor(view.h / pixel));
    if (canvas.width !== gw || canvas.height !== gh) {
      canvas.width = gw;
      canvas.height = gh;
      ctx.imageSmoothingEnabled = false;
    }
    canvas.style.width = (gw * pixel) + 'px';
    canvas.style.height = (gh * pixel) + 'px';

    if (front && fctx) {
      if (front.width !== gw || front.height !== gh) {
        front.width = gw;
        front.height = gh;
        fctx.imageSmoothingEnabled = false;
      }
      front.style.width = (gw * pixel) + 'px';
      front.style.height = (gh * pixel) + 'px';
    }

    var oldRects = rects;
    rects = measureObstacles();
    solids = rects.filter(function (r) { return !r.text; });
    var pad = 64;
    var box = {
      left: view.x - pad,
      top: view.y - pad,
      right: view.x + view.w + pad,
      bottom: view.y + view.h + pad
    };
    near = rects.filter(function (r) {
      return r.right >= box.left && r.left <= box.right && r.bottom >= box.top && r.top <= box.bottom;
    });

    // A bead whose ledge moved or vanished is gone.
    for (var i = splashes.length - 1; i >= 0; i--) {
      var s = splashes[i];
      if (!s.rect) continue;
      var match = null;
      for (var k = 0; k < rects.length; k++) {
        var r = rects[k];
        if (r.id === s.rect.id && r.left === s.rect.left && r.top === s.rect.top &&
            r.right === s.rect.right && r.bottom === s.rect.bottom) {
          match = r;
          break;
        }
      }
      if (!match || insideSolid(s.x, s.y)) splashes.splice(i, 1);
      else s.rect = match;
    }

    var moved = oldRects.length !== rects.length;
    for (i = 0; i < rects.length && !moved; i++) {
      var a = rects[i];
      var found = false;
      for (k = 0; k < oldRects.length; k++) {
        var b = oldRects[k];
        if (b.id === a.id && b.left === a.left && b.top === a.top &&
            b.right === a.right && b.bottom === a.bottom) {
          found = true;
          break;
        }
      }
      if (!found) moved = true;
    }

    // Keep the population proportional to the viewport area.
    var want = dropCount(view.w, view.h);
    while (drops.length > want) drops.pop();
    while (drops.length < want) {
      var roll = Math.random();
      drops.push({
        x: 0, y: 0, vx: 0, vy: 0,
        speed: 0.7 + Math.random() * 0.6,
        length: 5 + Math.random() * 17,
        layer: roll < 0.23 ? 0 : roll > 0.96 ? 2 : 1,
        alive: false
      });
    }
    if (!warmed) {
      // First layout: adopt the previous page's storm if it is fresh, or
      // fill the sky in place. Respawns and resizes take the normal path.
      warmed = true;
      hydrate();
    } else {
      for (i = 0; i < drops.length; i++) {
        var d = drops[i];
        steer(d);
        if (!d.alive || outOfView(d.x, d.y) || insideSolid(d.x, d.y) ||
            (moved && hitUpstream(d.x, d.y, d.vx, d.vy))) {
          place(d, true);
        }
      }
    }

    readPalette();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (fctx) fctx.clearRect(0, 0, front.width, front.height);
  }

  /* ---------- drops ---------- */

  // Wind and fall speed for one drop. Same constants as vaxry.net's storm
  // (wind -310*1.3, fall 150*1.3 low-res px/s), scaled by pixel so the speed
  // on screen stays proportional to the low-res grid at every viewport size.
  function steer(d) {
    var k = (d.layer === 0 ? 0.65 : d.layer === 2 ? 1.3 : 1) * pixel;
    d.vx = windAt(d.x - view.x, d.y - view.y, view.h, wind, time) * d.speed * k;
    d.vy = (150 + Math.sin(time * 0.43) * 12) * 1.3 * d.speed * k;
  }

  // Put a dead drop back into the world. `anywhere` is used on first layout
  // and resize; otherwise drops enter from the top edge or the right edge.
  function place(d, anywhere) {
    d.alive = false;
    for (var attempt = 0; attempt < 2; attempt++) {
      if (anywhere) {
        d.x = view.x + Math.random() * view.w;
        d.y = view.y + Math.random() * view.h;
      } else if (Math.random() < (view.w * 195) /
          (view.w * 195 + view.h * (-windAt(view.w * 0.5, view.h * 0.5, view.h, wind, time)))) {
        d.x = view.x + Math.random() * (view.w + 64);
        d.y = view.y - 64;
      } else {
        d.x = view.x + view.w + 64;
        d.y = view.y + view.h * (Math.sqrt(1 + 2 * 0.9 * 1.45 * Math.random()) - 1) / 0.9;
      }
      steer(d);
      d.hitId = 0;
      if (!hitUpstream(d.x, d.y, d.vx, d.vy)) {
        d.alive = true;
        return;
      }
    }
  }

  /* ---------- warm start / handoff ---------- */

  // Snapshot the live drops for the next page (viewport-relative CSS px).
  function capture() {
    // Also called while parked (tab hidden / navigating away), when `running`
    // is already false but the frozen drops are still the right state to hand
    // over.
    if (!warmed || !view.w) return null;
    var list = [];
    for (var i = 0; i < drops.length; i++) {
      var d = drops[i];
      if (!d.alive) continue;
      var rx = d.x - view.x;
      var ry = d.y - view.y;
      if (rx < -80 || rx > view.w + 80 || ry < -80 || ry > view.h + 80) continue;
      list.push([
        Math.round(rx * 10) / 10,
        Math.round(ry * 10) / 10,
        Math.round(d.speed * 100) / 100,
        Math.round(d.length * 10) / 10,
        d.layer,
        0
      ]);
    }
    if (!list.length) return null;
    return { time: Math.round(time * 100) / 100, w: view.w, h: view.h, drops: list };
  }

  function saveHandoff() {
    if (!window.RAIN_HANDOFF) return;
    var snap = capture();
    if (snap) window.RAIN_HANDOFF.save(snap);
  }

  // First layout only. Adopt a fresh handoff from the previous page and
  // fast-forward by the navigation delay; otherwise fill the sky in place,
  // like the original first-layout behaviour.
  function hydrate() {
    restored = false;
    restoredCount = 0;
    var snap = window.RAIN_HANDOFF ? window.RAIN_HANDOFF.load() : null;
    var i, k;
    if (snap) {
      var stepBack = Math.min(1.5, snap.age / 1000);
      if (typeof snap.time === 'number' && isFinite(snap.time) &&
          snap.time >= 0 && snap.time < 1e7) {
        time = snap.time;
      }
      var di = 0;
      for (i = 0; i < snap.drops.length && di < drops.length; i++) {
        var s = snap.drops[i];
        if (!Array.isArray(s) || s.length < 5) continue;
        var x = view.x + (+s[0]);
        var y = view.y + (+s[1]);
        if (!isFinite(x) || !isFinite(y)) continue;
        if (insideSolid(x, y) || outOfView(x, y)) continue;
        var d = drops[di++];
        d.x = x;
        d.y = y;
        d.speed = Math.min(1.3, Math.max(0.7, (+s[2]) || 0.85));
        d.length = Math.min(22, Math.max(5, (+s[3]) || 10));
        d.layer = s[4] === 0 || s[4] === 2 ? s[4] : 1;
        d.hitId = 0;
        d.alive = true;
        steer(d);
      }
      if (di > 0) {
        restored = true;
        restoredCount = di;
        for (i = di; i < drops.length; i++) place(drops[i], true);
        var steps = Math.round(stepBack / STEP);
        for (i = 0; i < steps; i++) step();
        return;
      }
    }
    for (k = 0; k < drops.length; k++) place(drops[k], true);
  }

  /* ---------- splashes, beads, drips ---------- */

  function addSplash(p) {
    if (splashes.length < MAX_SPLASHES) splashes.push(p);
  }

  function splash(hit) {
    if ((!hit.nx && !hit.ny) || outOfView(hit.x, hit.y, 8)) return;
    var text = hit.rect && hit.rect.text;
    var r = pixel * (text ? 1 : 1.5);
    var ox = hit.x + hit.nx * r;
    var oy = hit.y + hit.ny * r;
    var k;

    if (text) {
      // Light splashes on text: two short, small droplets drawn on the front
      // canvas so they sit lightly over the glyphs. No beads on words.
      for (k = 0; k < 2; k++) {
        addSplash({
          x: ox, y: oy,
          vx: (hit.nx * 36 - 20 + Math.random() * 44) * pixel,
          vy: (hit.ny * 28 - 8 - Math.random() * 40) * pixel,
          life: 0.1 + Math.random() * 0.14,
          kind: 'splash',
          front: true
        });
      }
      return;
    }

    for (k = 0; k < 2; k++) {
      addSplash({
        x: ox, y: oy,
        vx: (hit.nx * 65 - 40 + Math.random() * 80) * pixel,
        vy: (hit.ny * 50 - 20 - Math.random() * 70) * pixel,
        life: 0.18 + Math.random() * 0.2,
        kind: 'splash'
      });
    }
    // Beads are rarer: the drop sticks to the ledge, slides along the top
    // edge (wind pushes it left) and then drips off the side.
    if (Math.random() < 0.6) {
      addSplash({
        x: ox, y: oy,
        vx: 0, vy: 0,
        life: 1.4 + Math.random(),
        kind: 'bead',
        edge: hit.ny < 0 ? 'top' : hit.nx < 0 ? 'left' : 'right',
        rect: hit.rect
      });
    }
  }

  function slide(b) {
    var r = pixel * 1.5;
    if (b.edge === 'top') {
      b.x -= 35 * STEP;
      if (b.x <= b.rect.left - r) {
        b.x = b.rect.left - r;
        b.edge = 'left';
      }
    } else {
      b.y += 55 * STEP;
    }
    if (b.y > b.rect.bottom + r || b.life < 0.5) {
      b.kind = 'drip';
      b.rect = null;
      b.vx = -12;
      b.vy = 30;
    }
  }

  /* ---------- simulation ---------- */

  function step() {
    time += STEP;
    // Layered gusts, same curve as vaxry.net; the wind blows right -> left.
    // Low-res px/s: ~-403 ± 97.
    wind = (-310 - (Math.sin(time * 0.71) * 0.5 + Math.sin(time * 1.73) * 0.25) * 75) * 1.3;

    for (var i = 0; i < drops.length; i++) {
      var d = drops[i];
      if (!d.alive || outOfView(d.x, d.y)) place(d, false);
      if (!d.alive) continue;
      steer(d);
      var nx = d.x + d.vx * STEP;
      var ny = d.y + d.vy * STEP;
      var hit = hitSegment(d.x, d.y, nx, ny);
      if (hit && hit.rect.text) {
        // Text is not a wall: the drop keeps falling so the downpour stays
        // even, and only leaves a light splash the first time it crosses
        // each line box (hitId stops a multi-frame crossing double-firing).
        if (d.hitId !== hit.rect.id) {
          d.hitId = hit.rect.id;
          splash(hit);
        }
        d.x = nx;
        d.y = ny;
      } else if (hit) {
        d.alive = false;
        splash(hit);
      } else {
        d.hitId = 0;
        d.x = nx;
        d.y = ny;
      }
    }

    for (var j = splashes.length - 1; j >= 0; j--) {
      var p = splashes[j];
      p.life -= STEP;
      if (p.kind === 'bead') {
        slide(p);
      } else {
        p.vx += (wind * 0.32 * pixel - p.vx) * STEP * 1.5;
        p.vy += 170 * pixel * STEP;
        p.x += p.vx * STEP;
        p.y += p.vy * STEP;
        // Splash droplets are tiny and short-lived; they are allowed to
        // arc over the text they came from instead of dying on the glyphs.
        if (p.kind !== 'splash' && hitSegment(p.x, p.y, p.x - p.vx * STEP, p.y - p.vy * STEP)) {
          p.life = 0;
        }
      }
      if (p.life <= 0 || outOfView(p.x, p.y) ||
          (p.kind === 'bead' && insideSolid(p.x, p.y))) splashes.splice(j, 1);
    }
  }

  /* ---------- drawing ---------- */

  // One rain pixel is `pixel` CSS px. Streaks are drawn in low-res pixels so
  // the canvas upscales with image-rendering: pixelated.
  function plot(c, x0, y0, dx, dy, dashed) {
    var hit = raycast(near, x0, y0, dx, dy, 1);
    if (hit) {
      dx *= hit.t;
      dy *= hit.t;
    }
    x0 = (x0 - view.x) / pixel;
    y0 = (y0 - view.y) / pixel;
    dx /= pixel;
    dy /= pixel;
    var steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
    for (var i = 0; i <= steps; i++) {
      if (dashed && i % 5 > 1) continue; // far, slow drops read as dashed
      c.fillRect(Math.floor(x0 + (dx * i) / steps), Math.floor(y0 + (dy * i) / steps), 1, 1);
    }
  }

  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (fctx) fctx.clearRect(0, 0, front.width, front.height);
    var i;

    // Back canvas: the downpour (far + mid layers) and its splashes.
    for (i = 0; i < drops.length; i++) {
      var d = drops[i];
      if (!d.alive || d.layer === 2) continue;
      ctx.fillStyle = palette[d.layer === 0 ? 0 : 2];
      var len = d.length * pixel;
      plot(ctx, d.x, d.y, len, (len * d.vy) / d.vx, d.speed < 1);
    }

    for (i = 0; i < splashes.length; i++) {
      var p = splashes[i];
      if (p.front) continue;
      // Splash droplets fade bright → dark over their short life, like vaxry.
      var span = p.kind === 'splash' ? 0.12 : 0.5;
      ctx.fillStyle = palette[Math.min(3, Math.max(0, Math.floor((p.life / span) * 4)))];
      var drip = p.kind === 'drip';
      plot(ctx, p.x, p.y, drip ? -p.vx * 0.025 : 0, drip ? -p.vy * 0.025 : 0, false);
    }

    // Front canvas: a few near drops and the light splashes on text. The
    // canvas itself is translucent (see CSS), so this reads as "lightly on
    // text" rather than a second layer of rain over the words.
    if (fctx) {
      for (i = 0; i < drops.length; i++) {
        var f = drops[i];
        if (!f.alive || f.layer !== 2) continue;
        fctx.fillStyle = palette[3];
        var flen = f.length * pixel;
        plot(fctx, f.x, f.y, flen, (flen * f.vy) / f.vx, false);
      }
      for (i = 0; i < splashes.length; i++) {
        var s = splashes[i];
        if (!s.front) continue;
        fctx.fillStyle = palette[Math.min(3, Math.max(0, Math.floor((s.life / 0.12) * 4)))];
        plot(fctx, s.x, s.y, 0, 0, false);
      }
    }
  }

  /* ---------- loop / lifecycle ---------- */

  function shouldRun() {
    return root.dataset.rain !== 'off' && !reduced.matches && !document.hidden;
  }

  function frame(now) {
    raf = 0;
    if (!running) return;
    if (dirty) {
      layout();
      dirty = false;
    }
    var dt = last ? (now - last) / 1000 : 0;
    last = now;
    acc += Math.min(Math.max(dt, 0), STEP * 3);
    while (acc >= STEP) {
      step();
      acc -= STEP;
    }
    render();
    frames++;
    if (warmed && frames - savedFrame >= SAVE_EVERY) {
      savedFrame = frames;
      saveHandoff();
    }
    raf = requestAnimationFrame(frame);
  }

  function sync() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (shouldRun()) {
      if (!running) {
        running = true;
        dirty = true;
        last = 0;
        acc = 0;
        raf = requestAnimationFrame(frame);
      }
    } else {
      running = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (fctx) fctx.clearRect(0, 0, front.width, front.height);
      saveHandoff(); // tab hidden / navigating away: freeze the storm for the next page
    }
  }

  function markDirty() {
    dirty = true;
  }

  document.addEventListener('visibilitychange', sync);
  if (reduced.addEventListener) reduced.addEventListener('change', sync);
  else if (reduced.addListener) reduced.addListener(sync);

  window.addEventListener('resize', markDirty);
  window.addEventListener('orientationchange', markDirty);
  window.addEventListener('load', markDirty);
  window.addEventListener('pagehide', saveHandoff);
  if (window.ResizeObserver) {
    var ro = new ResizeObserver(markDirty);
    ro.observe(document.documentElement);
    if (document.body) ro.observe(document.body);
  }

  if (window.MutationObserver) {
    new MutationObserver(function (records) {
      var rerun = false;
      for (var i = 0; i < records.length; i++) {
        if (records[i].attributeName === 'data-rain') rerun = true;
      }
      if (rerun) sync();
      markDirty(); // palette (data-theme) and layout may have changed
    }).observe(root, { attributes: true, attributeFilter: ['data-rain', 'data-theme'] });
  }

  window.RAIN = {
    status: function () {
      var alive = 0;
      var sample = [];
      for (var i = 0; i < drops.length; i++) {
        if (!drops[i].alive) continue;
        alive++;
        if (sample.length < 5) {
          sample.push([Math.round(drops[i].x - view.x), Math.round(drops[i].y - view.y)]);
        }
      }
      return {
        running: running,
        enabled: shouldRun(),
        frames: frames,
        drops: drops.length,
        alive: alive,
        sample: sample,
        splashes: splashes.length,
        frontSplashes: splashes.filter(function (p) { return p.front; }).length,
        frontDrops: drops.filter(function (d) { return d.layer === 2; }).length,
        front: !!fctx,
        pixel: pixel,
        obstacles: rects.length,
        palette: palette.slice(),
        warmed: warmed,
        restored: restored,
        restoredCount: restoredCount,
        reduced: reduced.matches
      };
    }
  };

  sync();
})();
