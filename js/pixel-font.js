/*
 * Hand-drawn 9-row pixel font for ebin.alex.
 *
 * Every glyph is a 9-row bitmap: rows 0-1 are ascender/dot space,
 * rows 2-7 are the x-height, row 8 is descender space. Widths vary per
 * glyph (i/l are 1 cell wide, w is 5, '.' is 2).
 *
 * No font files, no network requests, no build step. The same bitmap is
 * rasterised at 1x for the nav links (SVG, crispEdges) and at 4x for the
 * rack LED wordmark (canvas).
 */
(function (global) {
  'use strict';

  var ROWS = 9;

  function g() {
    return Array.prototype.slice.call(arguments);
  }

  var glyphs = {
    ' ': g('...', '...', '...', '...', '...', '...', '...', '...', '...'),
    a: g('.....', '.....', '.###.', '....#', '.####', '#...#', '#...#', '.####', '.....'),
    b: g('#....', '#....', '####.', '#...#', '#...#', '#...#', '#...#', '####.', '.....'),
    e: g('.....', '.....', '.###.', '#...#', '#####', '#....', '#...#', '.###.', '.....'),
    g: g('.....', '.....', '.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'),
    h: g('#....', '#....', '####.', '#...#', '#...#', '#...#', '#...#', '#...#', '.....'),
    i: g('#', '.', '#', '#', '#', '#', '#', '#', '.'),
    k: g('#....', '#....', '#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '.....'),
    l: g('#', '#', '#', '#', '#', '#', '#', '#', '.'),
    m: g('.....', '.....', '##.##', '#.#.#', '#.#.#', '#.#.#', '#.#.#', '#.#.#', '.....'),
    n: g('.....', '.....', '####.', '#...#', '#...#', '#...#', '#...#', '#...#', '.....'),
    o: g('.....', '.....', '.###.', '#...#', '#...#', '#...#', '#...#', '.###.', '.....'),
    r: g('.....', '.....', '#.##.', '##..#', '#....', '#....', '#....', '#....', '.....'),
    s: g('.....', '.....', '.####', '#....', '.###.', '....#', '....#', '####.', '.....'),
    t: g('.#.', '.#.', '###', '.#.', '.#.', '.#.', '.#.', '.##', '...'),
    u: g('.....', '.....', '#...#', '#...#', '#...#', '#...#', '#...#', '.####', '.....'),
    w: g('.....', '.....', '#...#', '#...#', '#...#', '#.#.#', '#.#.#', '.#.#.', '.....'),
    x: g('.....', '.....', '#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '.....'),
    '.': g('..', '..', '..', '..', '..', '..', '##', '##', '..')
  };

  function validate() {
    Object.keys(glyphs).forEach(function (ch) {
      if (glyphs[ch].length !== ROWS) {
        throw new Error('glyph "' + ch + '" has ' + glyphs[ch].length + ' rows, expected ' + ROWS);
      }
      var w = glyphs[ch][0].length;
      glyphs[ch].forEach(function (row) {
        if (row.length !== w) throw new Error('glyph "' + ch + '" is ragged');
      });
    });
  }
  validate();

  /*
   * Lay out `text` in base cells (1 base cell = `scale` LEDs in rack.js).
   * `gap` is the number of base columns between glyphs.
   * Returns { cols, rows, cells: [{x, y}] } in base-cell coordinates.
   */
  function layout(text, gap) {
    gap = gap == null ? 1 : gap;
    var cells = [];
    var cursor = 0;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      var glyph = glyphs[ch];
      if (!glyph) throw new Error('no pixel glyph for "' + ch + '"');
      var w = glyph[0].length;
      for (var y = 0; y < ROWS; y++) {
        for (var x = 0; x < w; x++) {
          if (glyph[y][x] === '#') cells.push({ x: cursor + x, y: y });
        }
      }
      cursor += w + gap;
    }
    return { cols: cursor - gap, rows: ROWS, cells: cells };
  }

  /*
   * SVG path data for `text`, rasterised at `scale` (default 1).
   * Horizontal runs are merged into single rects so the inline SVG stays
   * small: "M x y h<run> v<scale> h-<run> z".
   */
  function svgPath(text, gap, scale) {
    gap = gap == null ? 1 : gap;
    scale = scale == null ? 1 : scale;
    var l = layout(text, gap);
    var runs = [];
    for (var y = 0; y < l.rows; y++) runs.push([]);
    for (var i = 0; i < l.cells.length; i++) runs[l.cells[i].y].push(l.cells[i].x);
    var d = [];
    for (var r = 0; r < l.rows; r++) {
      var xs = runs[r].sort(function (a, b) { return a - b; });
      var s = 0;
      while (s < xs.length) {
        var e = s;
        while (e + 1 < xs.length && xs[e + 1] === xs[e] + 1) e++;
        var x0 = xs[s] * scale;
        var len = (xs[e] - xs[s] + 1) * scale;
        d.push('M' + x0 + ' ' + (r * scale) + 'h' + len + 'v' + scale + 'h-' + len + 'z');
        s = e + 1;
      }
    }
    return {
      d: d.join(''),
      width: l.cols * scale,
      height: l.rows * scale,
      cols: l.cols,
      rows: l.rows
    };
  }

  /*
   * The centrepiece: "ebin.alex" at 4x, then a 5x3 blinking block cursor.
   * 110 base lit cells * 16 + 15 cursor cells * 16 = 2000 LEDs exactly —
   * one LED per server in the fleet.
   */
  var WORDMARK = {
    text: 'ebin.alex',
    gap: 2,
    scale: 4,
    cursorGap: 3,
    cursor: { w: 5, h: 3, y: 5 }
  };

  function wordmarkInfo() {
    var w = layout(WORDMARK.text, WORDMARK.gap);
    var s = WORDMARK.scale;
    var svg = svgPath(WORDMARK.text, WORDMARK.gap, s);
    var cur = WORDMARK.cursor;
    var cursor = {
      x: (w.cols + WORDMARK.cursorGap) * s,
      y: cur.y * s,
      w: cur.w * s,
      h: cur.h * s
    };
    var cols = (w.cols + WORDMARK.cursorGap + cur.w) * s;
    var rows = w.rows * s;
    var wordCells = w.cells.length * s * s;
    var cursorCells = cur.w * cur.h * s * s;
    return {
      cols: cols,
      rows: rows,
      svgPath: svg.d,
      cursor: cursor,
      wordCells: wordCells,
      cursorCells: cursorCells,
      fleet: wordCells + cursorCells
    };
  }

  global.PIXEL_FONT = {
    rows: ROWS,
    glyphs: glyphs,
    wordmark: WORDMARK,
    wordmarkInfo: wordmarkInfo,
    layout: layout,
    svgPath: svgPath
  };
})(typeof window !== 'undefined' ? window : globalThis);
