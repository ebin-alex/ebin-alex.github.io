#!/usr/bin/env node
/*
 * Inlines the pixel-font SVG paths into index.html. Idempotent: safe to run
 * again after editing js/pixel-font.js.
 *
 *   node tools/inline-svg.js
 *
 * Markers in index.html:
 *   <!--wordmark-svg-->                    -> first run expands to
 *     <!--wordmark:start-->...<!--wordmark:end-->
 *   <!--glyph:work-->, <!--glyph:github--> -> same, per nav label
 *
 * The generated SVG is kept between keep:start/keep:end comments so the next
 * run knows what to replace. The glyphs are real SVG <path>s (crispEdges), so
 * the page renders fine without JavaScript, with the canvas taking over when
 * rack.js boots.
 */
'use strict';

const fs = require('fs');
const path = require('path');

require('../js/pixel-font.js');
const FONT = globalThis.PIXEL_FONT;

const htmlPath = path.join(__dirname, '..', 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');

function svg(inner, width, height, cls) {
  return (
    '<svg' + (cls ? ' class="' + cls + '"' : '') +
    ' viewBox="0 0 ' + width + ' ' + height + '"' +
    ' shape-rendering="crispEdges" aria-hidden="true" focusable="false">' +
    inner + '</svg>'
  );
}

// Insert or replace a generated block between <!--name:start--> and <!--name:end-->.
let generated = 0;
function put(name, content, markerRe) {
  const block = '<!--' + name + ':start-->' + content + '<!--' + name + ':end-->';
  const existing = new RegExp('<!--' + name + ':start-->[\\s\\S]*?<!--' + name + ':end-->');
  if (existing.test(html)) {
    html = html.replace(existing, () => block);
    generated++;
    return;
  }
  if (!markerRe.test(html)) {
    throw new Error('marker for "' + name + '" not found in index.html');
  }
  html = html.replace(markerRe, () => block);
  generated++;
}

// 1. Wordmark fallback: 4x the base font + block cursor.
const info = FONT.wordmarkInfo();
const cur = info.cursor;
const cursorPath = 'M' + cur.x + ' ' + cur.y + 'h' + cur.w + 'v' + cur.h + 'h-' + cur.w + 'z';
put(
  'wordmark',
  svg('<path d="' + info.svgPath + '"/><path class="cursor" d="' + cursorPath + '"/>', info.cols, info.rows, 'wordmark-svg'),
  /<!--wordmark-svg-->/
);

// 2. Nav link glyphs: 1x the base font, keyed by the label in <!--glyph:label-->.
const labels = new Set();
for (const m of html.matchAll(/<!--glyph:([a-z. ]+)-->/g)) labels.add(m[1]);
for (const name of html.matchAll(/<!--glyph:([a-z. ]+):start-->/g)) labels.add(name[1]);
for (const text of labels) {
  const g = FONT.svgPath(text, 1, 1);
  put('glyph:' + text, svg('<path d="' + g.d + '"/>', g.width, g.height), new RegExp('<!--glyph:' + text.replace(/\./g, '\\.') + '-->'));
}

fs.writeFileSync(htmlPath, html);
console.log(
  'inlined wordmark (' + info.cols + 'x' + info.rows + ', ' + info.fleet + ' LEDs) and ' +
  labels.size + ' nav glyphs (' + generated + ' blocks)'
);
if (info.fleet !== 2000) {
  throw new Error('fleet must be exactly 2000 LEDs, got ' + info.fleet);
}
