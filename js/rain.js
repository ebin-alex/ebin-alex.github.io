/*
 * rain — pixel rain on the rack.
 *
 * A low-resolution canvas behind the page (one rain pixel = 2–4 CSS px).
 * Drops blow in from the top and the right, lean with a slow gusting wind,
 * and splash on the wordmark's actual letters: the glyph bitmap from
 * PIXEL_FONT (mapped through [data-rain-letters]) is the collision surface,
 * so rain falls through the gaps and letter counters and only hides behind
 * the opaque LEDs.
 *
 * Letter runoff is drawn on the *same* canvas, behind the rack: beads run
 * down the exposed left/right edges of each stroke (one rain pixel outside
 * the lit cells), hang at the bottom corner and detach as drips. Because the
 * rack canvas paints the opaque LED blocks on top, water never covers a
 * letter — it runs through the gutters, and slips behind a lower stroke as
 * it falls, like a layered 2D scene.
 *
 * Only a portion of the drops (GHOST_SHARE) may pass behind the wordmark
 * glyphs without splashing — they keep the lower half of the screen wet. The
 * rest hit the letters, splash and die there, feeding the runoff.
 *
 * Rain intensity is a cycle button in the footer (`[data-drips]` on
 * <html>: calm | normal | busy), read live via dripCfg(): it sets both the
 * drop density and how much the letters drip.
 *
 * Colours come from CSS custom properties so the theme owns the look:
 *   --rain-dim, --rain-mid, --rain-bright, --rain-highlight
 *
 * Continuity: live drops are handed off between reloads and page loads
 * through sessionStorage (see js/rain-handoff.js), and a cold start places
 * the whole sky on screen before the first frame so the rain is already
 * mid-fall instead of filling in from the entry edges.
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

  var STEP = 1 / 60;
  var MAX_SPLASHES = 128;
  var PALETTE_VARS = ['--rain-dim', '--rain-mid', '--rain-bright', '--rain-highlight'];
  var PALETTE_FALLBACK = ['#0a2e1f', '#145239', '#2a8f5e', '#7fe3ad'];

  // Rain intensity levels, cycled by the footer button
  // (`[data-drips]` on <html>: calm | normal | busy), read live via dripCfg().
  // `density` scales how many drops are in the air, the rest is the letter
  // runoff: live beads, gap between spontaneous corner drips, and the chance
  // a drop hitting a letter starts a bead down an edge. More rain, more
  // dripping — one control moves both together.
  var DRIP_LEVELS = {
    calm:   { density: 0.65, maxBeads: 8,  waitMin: 0.5,  waitMax: 1.2,  hitChance: 0.25 },
    normal: { density: 1,    maxBeads: 14, waitMin: 0.26, waitMax: 0.81, hitChance: 0.38 },
    busy:   { density: 1.35, maxBeads: 20, waitMin: 0.15, waitMax: 0.5,  hitChance: 0.5 }
  };

  // Portion of drops allowed to pass behind the wordmark glyphs without
  // splashing ("ghost" drops): they keep the lower half of the screen wet.
  // The other drops hit the letters, splash and die there, feeding the beads
  // and drips — so the wordmark is visibly rained on, not transparent.
  var GHOST_SHARE = 0.4;

  // Continuity: while running, a handoff snapshot is saved every SAVE_EVERY
  // frames (and on pagehide); a cold start places the whole sky on screen
  // before the first frame instead of filling in from the entry edges.
  var SAVE_EVERY = 60;

  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  var view = { x: 0, y: 0, w: 1, h: 1 };
  var pixel = 2;            // CSS px per rain pixel
  var drops = [];
  var splashes = [];        // { kind: splash|bead|drip, ... }
  var rects = [];           // solid obstacles, document coords
  var near = [];            // solid obstacles close to the viewport
  var letters = null;       // wordmark glyph surface (see measureLetters)
  var dropRects = [];       // solid near + letter rects: what falling drops hit
  var rectIds = new WeakMap();
  var nextRectId = 1;
  var palette = PALETTE_FALLBACK.slice();
  var time = 0;             // simulation clock (wind gusts)
  var wind = -410;          // horizontal wind, px/s; the rain blows right -> left
  var lipTimer = 0.35;      // countdown to the next spontaneous corner drip
  var lastLevel = '';
  var dripsMade = 0;        // total drips detached (beads -> falling drops)
  var acc = 0;
  var raf = 0;
  var running = false;
  var last = 0;
  var dirty = true;         // layout / palette need a refresh
  var frames = 0;
  var targets = null;       // viewport coverage targets (see buildTargets)
  var targetW = 0;          // viewport size the targets were built for
  var targetH = 0;
  var aimed = 0;            // drops spawned on a coverage target
  var warmed = false;       // first layout done (handoff adopted or warm start)
  var restored = false;     // that first layout adopted a fresh handoff
  var restoredCount = 0;    // how many drops came from that snapshot
  var savedFrame = 0;       // frame count at the last periodic snapshot

  function dripCfg() {
    return DRIP_LEVELS[root.dataset.drips] || DRIP_LEVELS.normal;
  }

  /* ---------- geometry ---------- */

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function pixelSize(w, h) {
    return Math.max(2, Math.ceil(w / 640), Math.ceil(h / 540));
  }

  function dropCount(w, h) {
    var base = Math.min(320, Math.max(45, Math.floor((w * h) / 9000)));
    // Scale the population with the intensity level, but never below a
    // light drizzle floor and never above the global cap.
    return Math.max(28, Math.min(320, Math.round(base * dripCfg().density)));
  }

  function layerScale(layer) {
    return layer === 0 ? 0.65 : layer === 2 ? 1.3 : 1;
  }

  function fallSpeed() {
    return 260 + Math.sin(time * 0.43) * 18;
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

  // Splash particles and drips only collide with solid obstacles.
  function hitSegment(x0, y0, x1, y1) {
    return raycast(near, x0, y0, x1 - x0, y1 - y0, 1);
  }

  // Falling drops collide with solid obstacles and with the letter glyphs.
  function dropHit(x0, y0, x1, y1) {
    return raycast(dropRects, x0, y0, x1 - x0, y1 - y0, 1);
  }

  // Is there a ledge upwind of (x, y)? If so, a drop cannot spawn there:
  // it would have been blocked before reaching that point.
  function hitUpstream(x, y, vx, vy) {
    return raycast(rects, x, y, -vx, -vy, Infinity) !== null;
  }

  function insideAny(x, y) {
    for (var i = 0; i < near.length; i++) {
      var r = near[i];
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
    var els = document.querySelectorAll('[data-rain-obstacle]');
    var out = [];
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (typeof el.checkVisibility === 'function' &&
          !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      var b = el.getBoundingClientRect();
      var left = b.left + view.x;
      var top = b.top + view.y;
      var right = b.right + view.x;
      var bottom = b.bottom + view.y;
      if (!isFinite(left) || !isFinite(top) || !isFinite(right) || !isFinite(bottom)) continue;
      if (right <= left || bottom <= top) continue;
      var id = rectIds.get(el);
      if (id === undefined) {
        id = nextRectId++;
        rectIds.set(el, id);
      }
      out.push({ id: id, left: left, top: top, right: right, bottom: bottom });
    }
    return out;
  }

  // Build the letter surface from the same glyph bitmap the LED wordmark
  // uses. One base cell is one chunky pixel block (4x4 LEDs); horizontal runs
  // of lit blocks become collision rects. Side edges are vertical runs along
  // a stroke's exposed left/right boundary (one rain pixel outside the lit
  // cells is where beads slide); every edge that ends over open space gets a
  // "corner" where a drip can form and let go.
  function measureLetters() {
    var el = document.querySelector('[data-rain-letters]');
    var F = window.PIXEL_FONT;
    if (!el || !F || !F.wordmarkInfo || !F.layout || !F.wordmark) return null;
    if (typeof el.checkVisibility === 'function' &&
        !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
    var b = el.getBoundingClientRect();
    if (!isFinite(b.width) || !isFinite(b.height) || b.width <= 0 || b.height <= 0) return null;
    var info = F.wordmarkInfo();
    var scale = F.wordmark.scale || 4;
    var cols = Math.round(info.cols / scale);
    var rows = Math.round(info.rows / scale);
    if (!(cols > 0 && rows > 0)) return null;

    var grid = new Uint8Array(cols * rows);
    var base = F.layout(F.wordmark.text, F.wordmark.gap).cells;
    var i, x, y;
    for (i = 0; i < base.length; i++) {
      x = base[i].x; y = base[i].y;
      if (x >= 0 && x < cols && y >= 0 && y < rows) grid[y * cols + x] = 1;
    }
    var cur = info.cursor;
    if (cur) {
      for (y = Math.round(cur.y / scale); y < Math.round((cur.y + cur.h) / scale); y++) {
        for (x = Math.round(cur.x / scale); x < Math.round((cur.x + cur.w) / scale); x++) {
          if (x >= 0 && x < cols && y >= 0 && y < rows) grid[y * cols + x] = 1;
        }
      }
    }

    var left = b.left + view.x;
    var top = b.top + view.y;
    var cw = b.width / cols;
    var ch = b.height / rows;
    var rectsOut = [];
    for (var r = 0; r < rows; r++) {
      var c = 0;
      while (c < cols) {
        if (!grid[r * cols + c]) { c++; continue; }
        var s = c;
        while (c < cols && grid[r * cols + c]) c++;
        rectsOut.push({
          letter: true,
          left: left + s * cw,
          top: top + r * ch,
          right: left + c * cw,
          bottom: top + (r + 1) * ch
        });
      }
    }

    // Exposed side edges: for each column and side, merge consecutive rows
    // where the cell is lit and the neighbour on that side is empty.
    var edges = [];
    var corners = [];
    var edgeL = new Array(cols * rows).fill(null);
    var edgeR = new Array(cols * rows).fill(null);
    function exposed(rr, cc, side) {
      if (!grid[rr * cols + cc]) return false;
      if (side < 0) return cc === 0 || !grid[rr * cols + cc - 1];
      return cc === cols - 1 || !grid[rr * cols + cc + 1];
    }
    for (var sc = 0; sc < cols; sc++) {
      for (var si = 0; si < 2; si++) {
        var side = si === 0 ? -1 : 1;
        var rr = 0;
        while (rr < rows) {
          if (!exposed(rr, sc, side)) { rr++; continue; }
          var r0 = rr;
          while (rr + 1 < rows && exposed(rr + 1, sc, side)) rr++;
          var run = {
            side: side, col: sc, r0: r0, r1: rr,
            x: left + (side < 0 ? sc : sc + 1) * cw,
            y0: top + r0 * ch,
            y1: top + (rr + 1) * ch
          };
          edges.push(run);
          for (var k = r0; k <= rr; k++) (side < 0 ? edgeL : edgeR)[k * cols + sc] = run;
          // Corner drip point: only where the gutter below the run is open
          // (the cell straight below the run's column is unlit or off-grid).
          if (rr === rows - 1 || !grid[(rr + 1) * cols + sc]) {
            corners.push({ x: run.x, y: run.y1, side: side });
          }
          rr++;
        }
      }
    }

    return {
      left: left, top: top,
      right: left + cols * cw, bottom: top + rows * ch,
      cw: cw, ch: ch, cols: cols, rows: rows,
      grid: grid, rects: rectsOut,
      edges: edges, corners: corners, edgeL: edgeL, edgeR: edgeR
    };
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

    if (!targets || targetW !== view.w || targetH !== view.h) buildTargets();

    var oldRects = rects;
    rects = measureObstacles();
    var prevLetters = letters;
    letters = measureLetters();
    // letters moved (resize / font change): retire any beads still on them;
    // drips that already let go keep falling on their own.
    if (prevLetters && letters &&
        (prevLetters.left !== letters.left || prevLetters.top !== letters.top ||
         prevLetters.cw !== letters.cw || prevLetters.ch !== letters.ch)) {
      for (var m = splashes.length - 1; m >= 0; m--) {
        if (splashes[m].letter) splashes.splice(m, 1);
      }
    }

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
    dropRects = near.concat(letters ? letters.rects : []);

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
      if (!match || insideAny(s.x, s.y)) splashes.splice(i, 1);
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

    // Keep the population proportional to the viewport area and the current
    // intensity level. Live drops are never yanked off the screen: when the
    // level shrinks, the surplus is marked retiring and removed once it
    // leaves the view or dies on a glyph. Extra drops for a heavier level
    // enter from the edges like any other spawn.
    var want = dropCount(view.w, view.h);
    for (i = drops.length - 1; i > -1; i--) {
      if (drops.length <= want) break;
      var drop = drops[i];
      if (!drop.alive || outOfView(drop.x, drop.y)) drops.splice(i, 1);
    }
    var surplus = drops.length - want;
    for (i = drops.length - 1; i >= 0 && surplus > 0; i--) {
      if (!drops[i].retire) { drops[i].retire = true; surplus--; }
    }
    while (drops.length < want) {
      var roll = Math.random();
      drops.push({
        x: 0, y: 0, vx: 0, vy: 0,
        speed: 0.7 + Math.random() * 0.6,
        length: 5 + Math.random() * 17,
        layer: roll < 0.23 ? 0 : roll > 0.96 ? 2 : 1,
        alive: false,
        through: false,
        ghost: false,
        retire: false
      });
    }
    if (!warmed) {
      // First layout: adopt the previous page's storm if it is fresh, or
      // warm the sky up in place. Respawns and resizes take the normal path.
      warmed = true;
      hydrate();
    } else {
      for (i = 0; i < drops.length; i++) {
        var d = drops[i];
        steer(d);
        if (!d.alive || outOfView(d.x, d.y) || insideAny(d.x, d.y) ||
            (moved && hitUpstream(d.x, d.y, d.vx, d.vy))) {
          place(d);
        }
      }
    }

    // Switching intensity takes effect on the next corner release instead of
    // waiting out the old level's possibly-longer gap (the drop population is
    // handled by dropCount above).
    var lvl = root.dataset.drips || 'normal';
    if (lvl !== lastLevel) {
      lastLevel = lvl;
      lipTimer = Math.min(lipTimer, dripCfg().waitMax);
    }

    readPalette();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  /* ---------- drops ---------- */

  // Wind and fall speed for one drop, scaled by its depth layer.
  function steer(d) {
    var k = layerScale(d.layer);
    d.vx = windAt(d.x - view.x, d.y - view.y, view.h, wind, time) * d.speed * k;
    d.vy = fallSpeed() * d.speed * k;
  }

  // Coverage targets. Random spawning left the bottom corners dry: drops that
  // entered from the top on the left half were blown out of the left edge
  // before they could fall that far, and right-edge entrants were skewed
  // toward the top. Instead the viewport is divided into a coarse target grid
  // and each respawned drop is aimed through the stalest cell, entering from
  // the upwind boundary (top or right) along the path that really leads there.
  function buildTargets() {
    var cols = Math.max(4, Math.min(12, Math.round(view.w / 120)));
    var rows = Math.max(4, Math.min(8, Math.round(view.h / 110)));
    var n = cols * rows;
    var last = new Float64Array(n);
    // Shuffled start order so the first wave covers every cell once.
    var deck = [];
    for (var i = 0; i < n; i++) deck.push(i);
    for (i = n - 1; i > 0; i--) {
      var j = (Math.random() * (i + 1)) | 0;
      var t = deck[i]; deck[i] = deck[j]; deck[j] = t;
    }
    for (i = 0; i < n; i++) last[deck[i]] = -n + i;
    targets = { cols: cols, rows: rows, cw: view.w / cols, ch: view.h / rows, last: last };
    targetW = view.w;
    targetH = view.h;
  }

  // Stalest target cell (smallest last-visited time); random rotation breaks
  // ties so the scan itself never favours one side of the screen.
  function pickTarget() {
    var g = targets;
    if (!g) return -1;
    var n = g.last.length;
    var start = (Math.random() * n) | 0;
    var best = start;
    var bestVal = g.last[start];
    for (var k = 1; k < n; k++) {
      var i = (start + k) % n;
      if (g.last[i] < bestVal) { bestVal = g.last[i]; best = i; }
    }
    return best;
  }

  // Mark the target cell a live drop is currently crossing (or was just
  // aimed at) as visited.
  function markTarget(x, y) {
    var g = targets;
    if (!g) return;
    var c = Math.floor((x - view.x) / g.cw);
    var r = Math.floor((y - view.y) / g.ch);
    if (c < 0 || c >= g.cols || r < 0 || r >= g.rows) return;
    g.last[r * g.cols + c] = time;
  }

  // Trace backwards from a jittered point in target cell `idx`, following the
  // same wind field and fall speed the drop will fly through, until the path
  // leaves the viewport through the top or right edge. That exit point is
  // where the drop enters; the forward simulation then carries it back
  // through the target. Returns false if the target cannot be reached.
  function aimTarget(d, idx) {
    var g = targets;
    var c = idx % g.cols;
    var r = (idx / g.cols) | 0;
    var tx = view.x + (c + 0.2 + Math.random() * 0.6) * g.cw;
    var ty = view.y + (r + 0.2 + Math.random() * 0.6) * g.ch;
    var k = layerScale(d.layer) * d.speed;
    var top = view.y - 64;
    var right = view.x + view.w + 64;
    var dt = 1 / 30;
    var x = tx, y = ty;
    for (var s = 0; s < 450; s++) {
      var vx = windAt(x - view.x, y - view.y, view.h, wind, time) * k;
      var vy = fallSpeed() * k;
      x -= vx * dt;
      y -= vy * dt;
      if (x >= right) {
        d.x = right;
        d.y = Math.min(ty, Math.max(top, y));
        break;
      }
      if (y <= top) {
        d.x = x;
        d.y = top;
        break;
      }
      if (s === 449) return false;
    }
    // If the path to the target crosses the LED glyphs, only ghost drops
    // travel *behind* them without splashing: the rack canvas still hides the
    // streak while it is inside a letter, but it emerges below and keeps the
    // lower half of the screen wet. Solid drops collide with the glyphs,
    // splash and feed the side-edge beads.
    d.through = !!(letters && raycast(letters.rects, d.x, d.y, tx - d.x, ty - d.y, 1));
    return true;
  }

  // Put a dead drop back into the world, aimed through the stalest coverage
  // target. Only ghost drops may cross the wordmark: a solid drop aimed below
  // the letters flies at them, splashes and dies (the target stays stale, so
  // the scheduler keeps sending rain down there until a ghost gets through).
  // If no path is possible (solid ledge upwind), fall back to the old uniform
  // top/right entry; the right edge is uniform in height so the lower corners
  // still get rain.
  function place(d) {
    d.alive = false;
    d.ghost = Math.random() < GHOST_SHARE;
    if (targets) {
      var idx = pickTarget();
      if (idx >= 0 && aimTarget(d, idx)) {
        aimed++;
        // Credit the target only if this drop can really reach it: solid
        // drops die on the wordmark on the way, so they cover nothing there.
        if (!d.through || d.ghost) targets.last[idx] = time;
        steer(d);
        if (!hitUpstream(d.x, d.y, d.vx, d.vy)) {
          d.alive = true;
          return;
        }
      }
    }
    d.through = false;
    if (Math.random() < (view.w * 260) / (view.w * 260 + view.h * (-wind) * 1.45)) {
      d.x = view.x + Math.random() * view.w;
      d.y = view.y - 64;
    } else {
      d.x = view.x + view.w + 64;
      d.y = view.y + Math.random() * view.h;
    }
    steer(d);
    d.alive = !hitUpstream(d.x, d.y, d.vx, d.vy);
  }

  /* ---------- warm start / handoff ---------- */

  // Is (x, y) inside a solid obstacle or a lit glyph? Used to pick sane
  // warm-start spots and to reject restored drops that would start inside
  // the wordmark.
  function insideDrop(x, y) {
    for (var i = 0; i < dropRects.length; i++) {
      var r = dropRects[i];
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
    }
    return false;
  }

  // Put a drop somewhere on screen (warm start / handoff fill) instead of at
  // the entry edges, so the sky is full from the first frame.
  function placeWarm(d) {
    d.alive = false;
    d.retire = false;
    d.through = false;
    for (var attempt = 0; attempt < 5; attempt++) {
      d.x = view.x + Math.random() * view.w;
      d.y = view.y + Math.random() * view.h;
      if (insideDrop(d.x, d.y)) continue;
      steer(d);
      if (!hitUpstream(d.x, d.y, d.vx, d.vy)) {
        d.alive = true;
        return true;
      }
    }
    return false;
  }

  // Snapshot the live drops for the next page (viewport-relative CSS px).
  function capture() {
    // Also called while parked (tab hidden / navigating away), when `running`
    // is already false but the frozen drops are still the right state to hand
    // over.
    if (!warmed || !view.w) return null;
    var list = [];
    for (var i = 0; i < drops.length; i++) {
      var d = drops[i];
      if (!d.alive || d.retire) continue;
      var rx = d.x - view.x;
      var ry = d.y - view.y;
      if (rx < -80 || rx > view.w + 80 || ry < -80 || ry > view.h + 80) continue;
      list.push([
        Math.round(rx * 10) / 10,
        Math.round(ry * 10) / 10,
        Math.round(d.speed * 100) / 100,
        Math.round(d.length * 10) / 10,
        d.layer,
        (d.through ? 1 : 0) | (d.ghost ? 2 : 0)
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

  // First layout only. If the previous page (or the same page before a
  // reload) left a fresh snapshot, continue its drops and gust clock,
  // fast-forwarding by the navigation delay. Otherwise put the whole sky on
  // screen at once so the first frame is already mid-fall, not an empty
  // screen filling in from the edges.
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
        if (insideDrop(x, y) || outOfView(x, y)) continue;
        var d = drops[di++];
        d.x = x;
        d.y = y;
        d.speed = Math.min(1.3, Math.max(0.7, (+s[2]) || 0.85));
        d.length = Math.min(22, Math.max(5, (+s[3]) || 10));
        d.layer = s[4] === 0 || s[4] === 2 ? s[4] : 1;
        var flags = s[5] | 0;
        d.through = !!(flags & 1) && !!letters;
        d.ghost = !!(flags & 2);
        d.retire = false;
        d.alive = true;
        steer(d);
      }
      if (di > 0) {
        restored = true;
        restoredCount = di;
        for (i = di; i < drops.length; i++) {
          if (!placeWarm(drops[i])) place(drops[i]);
        }
        var steps = Math.round(stepBack / STEP);
        for (i = 0; i < steps; i++) step();
        return;
      }
    }
    for (k = 0; k < drops.length; k++) {
      if (!placeWarm(drops[k])) place(drops[k]);
    }
  }

  /* ---------- splashes, side beads, corner drips ---------- */

  function addSplash(p) {
    if (splashes.length < MAX_SPLASHES) splashes.push(p);
  }

  function letterBeadCount() {
    var n = 0;
    for (var i = 0; i < splashes.length; i++) {
      if (splashes[i].letter && splashes[i].kind === 'bead') n++;
    }
    return n;
  }

  function fallingCount() {
    var n = 0;
    for (var i = 0; i < splashes.length; i++) {
      if (splashes[i].kind === 'drip') n++;
    }
    return n;
  }

  // Start a bead at height y on an exposed side edge. It slides down the
  // gutter outside the stroke and detaches at the run's bottom corner.
  function addEdgeBead(run, y, hang) {
    if (!letters || letterBeadCount() >= dripCfg().maxBeads) return;
    if (y < run.y0) y = run.y0;
    if (y > run.y1 - 0.5) y = run.y1 - 0.5;
    addSplash({
      x: run.x + run.side * pixel * 1.2,
      y: y,
      vx: 0, vy: 0,
      life: 99,
      kind: 'bead',
      letter: true,
      side: run.side,
      run: run,
      hang: hang || 0,
      slide: 58 + Math.random() * 34
    });
  }

  // Turn a bead into a falling drip.
  function detach(p) {
    p.kind = 'drip';
    p.letter = false;
    p.run = null;
    p.corner = false;
    p.vx = wind * 0.04 + (p.side || 0) * 7;
    p.vy = 14;
    p.life = 1.7;
    p.y += pixel * 0.4;
    dripsMade++;
  }

  // Splash at a hit point. On letters the splash is nudged out past the face
  // normal so it's visible against the background (the water is behind the
  // LEDs); a hit can start a bead running down the matching side edge.
  function splash(hit) {
    if ((!hit.nx && !hit.ny) || outOfView(hit.x, hit.y, 8)) return;
    var onLetter = !!(hit.rect && hit.rect.letter);
    var r = pixel * 1.5;
    var ox = hit.x + hit.nx * r;
    var oy = hit.y + hit.ny * r;
    for (var k = 0; k < 2; k++) {
      addSplash({
        x: ox, y: oy,
        vx: hit.nx * 65 - 40 + Math.random() * 80,
        vy: hit.ny * 50 - 20 - Math.random() * 70,
        life: 0.18 + Math.random() * 0.2,
        kind: 'splash'
      });
    }
    if (onLetter) {
      if (letters && Math.random() < dripCfg().hitChance) {
        var rw = Math.floor((hit.y + 0.5 - letters.top) / letters.ch);
        rw = rw < 0 ? 0 : rw >= letters.rows ? letters.rows - 1 : rw;
        var run = null;
        if (!hit.nx && hit.ny < 0) {
          // Top face: the drop rolls left (with the wind) to the leftmost cell
          // of the stroke it hit, then runs down that cell's left edge.
          var c = Math.floor((hit.x - letters.left) / letters.cw);
          c = c < 0 ? 0 : c >= letters.cols ? letters.cols - 1 : c;
          while (c > 0 && letters.grid[rw * letters.cols + c - 1]) c--;
          if (letters.grid[rw * letters.cols + c]) run = letters.edgeL[rw * letters.cols + c];
        } else if (hit.nx > 0) {
          // Right face: run down the exposed right edge of the cell hit.
          var cr = Math.floor((hit.x - letters.left - 0.01) / letters.cw);
          cr = cr < 0 ? 0 : cr >= letters.cols ? letters.cols - 1 : cr;
          run = letters.edgeR[rw * letters.cols + cr];
        } else if (hit.nx < 0) {
          var cl = Math.floor((hit.x - letters.left + 0.01) / letters.cw);
          cl = cl < 0 ? 0 : cl >= letters.cols ? letters.cols - 1 : cl;
          run = letters.edgeL[rw * letters.cols + cl];
        }
        if (run) addEdgeBead(run, hit.y, 0);
      }
      return;
    }
    // Solid ledges: beads slide along the top edge (wind pushes left) and
    // then drip off the side.
    if (Math.random() < 0.6) {
      addSplash({
        x: ox, y: oy,
        vx: 0, vy: 0,
        life: 1.4 + Math.random(),
        kind: 'bead',
        ledge: hit.ny < 0 ? 'top' : hit.nx < 0 ? 'left' : 'right',
        rect: hit.rect
      });
    }
  }

  // Every so often a corner of a letter lets go of a drip on its own: a bead
  // hangs at the underside corner (outside the stroke, in the gutter) and
  // drops.
  function spawnCornerDrip() {
    if (!letters || !letters.corners.length) return;
    if (letterBeadCount() >= dripCfg().maxBeads) return;
    var c = letters.corners[(Math.random() * letters.corners.length) | 0];
    if (c.y < view.y - 8 || c.y > view.y + view.h + 8) return;
    addSplash({
      x: c.x + c.side * pixel * (0.95 + Math.random() * 0.35),
      y: c.y - pixel * 0.5,
      vx: 0, vy: 0,
      life: 99,
      kind: 'bead',
      letter: true,
      corner: true,
      side: c.side,
      hang: 0.28 + Math.random() * 0.5
    });
  }

  // Beads on solid ledges (kept from the obstacle behaviour).
  function slide(b) {
    var r = pixel * 1.5;
    if (b.ledge === 'top') {
      b.x -= 35 * STEP;
      if (b.x <= b.rect.left - r) {
        b.x = b.rect.left - r;
        b.ledge = 'left';
      }
    } else {
      b.y += 55 * STEP;
    }
    if (b.y > b.rect.bottom + r || b.life < 0.5) {
      b.kind = 'drip';
      b.rect = null;
      b.letter = false;
      b.vx = -12;
      b.vy = 30;
      b.life = 1.7;
      dripsMade++;
    }
  }

  /* ---------- simulation ---------- */

  function step() {
    time += STEP;
    // Slow, layered gusts; the base wind blows right -> left.
    wind = -410 - (Math.sin(time * 0.71) * 0.5 + Math.sin(time * 1.73) * 0.25) * 95;

    // Backwards so retiring drops can be removed without skipping anyone.
    for (var i = drops.length - 1; i >= 0; i--) {
      var d = drops[i];
      if (!d.alive || outOfView(d.x, d.y)) {
        if (d.retire) { drops.splice(i, 1); continue; }
        place(d);
      }
      if (!d.alive) continue;
      steer(d);
      var nx = d.x + d.vx * STEP;
      var ny = d.y + d.vy * STEP;
      // Ghost drops aimed across the wordmark ignore the letter glyphs (they
      // pass behind the LEDs and emerge below) but still collide with real
      // obstacles. Every other drop splashes and dies on the letters.
      var pass = d.through && d.ghost;
      var hit = pass ? hitSegment(d.x, d.y, nx, ny) : dropHit(d.x, d.y, nx, ny);
      if (hit) {
        d.alive = false;
        splash(hit);
      } else {
        d.x = nx;
        d.y = ny;
        markTarget(d.x, d.y);
      }
    }

    if (letters && letters.corners.length) {
      lipTimer -= STEP;
      if (lipTimer <= 0) {
        spawnCornerDrip();
        var cfg = dripCfg();
        lipTimer = cfg.waitMin + Math.random() * (cfg.waitMax - cfg.waitMin);
      }
    }

    for (var j = splashes.length - 1; j >= 0; j--) {
      var p = splashes[j];
      p.life -= STEP;
      if (p.kind === 'bead') {
        if (p.rect) {
          slide(p);
        } else if (p.hang > 0) {
          p.hang -= STEP;
          if (p.hang <= 0) {
            if (p.corner) detach(p);
            // an edge bead with hang 0 starts sliding on the next step
          }
        } else if (p.run) {
          p.y += p.slide * STEP;
          if (p.y >= p.run.y1) {
            p.y = p.run.y1;
            detach(p);
          }
        }
      } else {
        p.vx += (wind * 0.18 - p.vx) * STEP;
        p.vy += 340 * STEP;
        var px = p.x + p.vx * STEP;
        var py = p.y + p.vy * STEP;
        if (p.kind === 'splash' && hitSegment(p.x, p.y, px, py)) p.life = 0;
        p.x = px;
        p.y = py;
      }
      if (p.life <= 0 || outOfView(p.x, p.y) || insideAny(p.x, p.y)) splashes.splice(j, 1);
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
    var i;

    for (i = 0; i < drops.length; i++) {
      var d = drops[i];
      if (!d.alive) continue;
      ctx.fillStyle = palette[d.layer === 0 ? 0 : d.layer === 1 ? 2 : 3];
      var len = d.length * pixel;
      plot(ctx, d.x, d.y, len, (len * d.vy) / d.vx, d.speed < 1);
    }

    for (i = 0; i < splashes.length; i++) {
      var p = splashes[i];
      if (p.kind === 'bead') {
        // A bead is one bright drop; a hanging/sliding one wears a short tail.
        ctx.fillStyle = palette[3];
        plot(ctx, p.x, p.y, 0, p.hang > 0 || p.rect ? pixel * 0.9 : pixel * 0.4, false);
      } else {
        ctx.fillStyle = palette[Math.min(3, Math.max(0, Math.floor(p.life * 8)))];
        var drip = p.kind === 'drip';
        plot(ctx, p.x, p.y, drip ? -p.vx * 0.025 : 0, drip ? -p.vy * 0.025 : 0, false);
      }
    }

    // Keep solid obstacle panels clean: rain stops at their edges.
    for (i = 0; i < rects.length; i++) {
      var r = rects[i];
      var rx = Math.floor((r.left - view.x) / pixel);
      var ry = Math.floor((r.top - view.y) / pixel);
      ctx.clearRect(rx, ry,
        Math.ceil((r.right - view.x) / pixel) - rx,
        Math.ceil((r.bottom - view.y) / pixel) - ry);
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
  window.addEventListener('scroll', markDirty, { passive: true });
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
      markDirty(); // palette (data-theme), drip level and layout may have changed
    }).observe(root, { attributes: true, attributeFilter: ['data-rain', 'data-theme', 'data-drips'] });
  }

  window.RAIN = {
    status: function () {
      var alive = 0;
      var ghosts = 0;
      var sample = [];
      for (var i = 0; i < drops.length; i++) {
        if (!drops[i].alive) continue;
        alive++;
        if (drops[i].through && drops[i].ghost) ghosts++;
        if (sample.length < 5) {
          sample.push([Math.round(drops[i].x - view.x), Math.round(drops[i].y - view.y)]);
        }
      }
      var lvl = DRIP_LEVELS[root.dataset.drips] ? root.dataset.drips : 'normal';
      return {
        running: running,
        enabled: shouldRun(),
        frames: frames,
        drops: drops.length,
        alive: alive,
        ghosts: ghosts,
        sample: sample,
        level: lvl,
        splashes: splashes.length,
        beads: letterBeadCount(),
        falling: fallingCount(),
        dripsMade: dripsMade,
        drips: lvl,
        edges: letters ? letters.edges.length : 0,
        corners: letters ? letters.corners.length : 0,
        obstacles: rects.length,
        targets: targets ? targets.last.length : 0,
        aimed: aimed,
        pixel: pixel,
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
