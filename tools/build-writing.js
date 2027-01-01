#!/usr/bin/env node
/*
 * build-writing — render the writing section.
 *
 *   writing/posts/<slug>.md   one Markdown file per post, YAML-ish front matter:
 *                             title, date (YYYY-MM-DD), summary, tags (comma
 *                             separated), draft (true|false), order (number,
 *                             breaks date ties)
 *   writing/index.html        hand-written shell; this script fills the
 *                             <!--latest/posts/queue/feed-note:start--> blocks
 *   writing/<slug>/index.html generated post page (shared template)
 *   writing/rss.xml           RSS 2.0 feed (published posts only)
 *
 * Usage:
 *   node tools/build-writing.js            publish: draft:false posts only
 *   node tools/build-writing.js --preview  also render draft pages (noindex +
 *                                          DRAFT banner, linked from the queue)
 *                                          and remove nothing
 *
 * Zero dependencies. Markdown subset: headings, paragraphs, bold/italic,
 * inline code, links, images (with optional "alt|caption"), ordered and
 * nested unordered lists, blockquotes, fenced code blocks (lang label),
 * pipe tables, --- rules, raw HTML lines. Everything is HTML-escaped first;
 * link URLs are whitelisted (http(s), mailto, tel, /, ./, ../, #).
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SITE = 'https://ebin-alex.github.io';
const WRITING = path.join(ROOT, 'writing');
const POSTS_DIR = path.join(WRITING, 'posts');
const INDEX = path.join(WRITING, 'index.html');
const RSS = path.join(WRITING, 'rss.xml');
const PREVIEW = process.argv.includes('--preview');
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/* ---------- small helpers ---------- */

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function xmlEsc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safeUrl(u) {
  if (/^(https?:\/\/|mailto:|tel:|\/|\.{1,2}\/|#)/.test(u)) return u;
  return '';
}

function fmtDate(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) throw new Error('bad date "' + d + '" (want YYYY-MM-DD)');
  return Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1];
}

function rfc822(d) {
  return new Date(d + 'T00:00:00Z').toUTCString();
}

function words(s) {
  return s.split(/\s+/).filter(Boolean).length;
}

/* ---------- markdown (subset, escaped first) ---------- */

function inline(md) {
  let s = esc(md);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (whole, cap, src) {
    const u = safeUrl(src);
    if (!u) return whole;
    const parts = cap.split('|');
    const alt = parts[0].trim();
    const caption = parts.length > 1 ? parts.slice(1).join('|').trim() : '';
    return caption
      ? '<figure><img src="' + u + '" alt="' + alt + '"><figcaption>' + caption + '</figcaption></figure>'
      : '<img src="' + u + '" alt="' + alt + '">';
  });
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (whole, text, href) {
    const u = safeUrl(href);
    if (!u) return whole;
    const ext = /^https?:/.test(u) && u.indexOf(SITE) !== 0 ? ' rel="noopener"' : '';
    return '<a href="' + u + '"' + ext + '>' + text + '</a>';
  });
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return s;
}

const LIST_RE = /^([-*+]\s+|\d+\.\s+)/;

function leadingSpaces(line) {
  return line.match(/^\s*/)[0].length;
}

function renderList(lines, start) {
  const items = [];
  let i = start;
  const base = leadingSpaces(lines[start]);
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    if (t === '') {
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === '') j++;
      const cont = j < lines.length && LIST_RE.test(lines[j].trim()) && leadingSpaces(lines[j]) >= base;
      if (cont) { i = j; continue; }
      break;
    }
    const ind = leadingSpaces(line);
    const m = LIST_RE.exec(t);
    if (!m || ind < base) break;
    items.push({
      depth: Math.floor((ind - base) / 2),
      text: t.slice(m[1].length),
      ordered: /^\d+\./.test(m[1])
    });
    i++;
  }
  let html = '';
  let pos = 0;
  while (pos < items.length) {
    const r = listFrom(items, pos, items[pos].depth, items[pos].ordered);
    html += r.html;
    pos = r.pos;
  }
  return { html: html, next: i };
}

function listFrom(items, from, depth, ordered) {
  let html = ordered ? '<ol>' : '<ul>';
  let pos = from;
  while (pos < items.length && items[pos].depth >= depth && items[pos].ordered === ordered) {
    html += '<li>' + inline(items[pos].text);
    if (pos + 1 < items.length && items[pos + 1].depth > depth) {
      const sub = listFrom(items, pos + 1, items[pos + 1].depth, items[pos + 1].ordered);
      html += sub.html + '</li>';
      pos = sub.pos;
    } else {
      html += '</li>';
      pos++;
    }
  }
  html += ordered ? '</ol>' : '</ul>';
  return { html: html, pos: pos };
}

function splitRow(t) {
  let s = t.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map(function (c) { return c.trim(); });
}

function isTableSep(t) {
  return /^\|?[\s:|-]*-{3,}[\s:|-]*\|/.test(t) && /^[|:\s-]+$/.test(t);
}

function renderTable(head, rows) {
  let html = '<table><thead><tr>';
  for (const c of head) html += '<th>' + inline(c) + '</th>';
  html += '</tr></thead><tbody>';
  for (const row of rows) {
    html += '<tr>';
    for (let k = 0; k < head.length; k++) html += '<td>' + inline(row[k] === undefined ? '' : row[k]) + '</td>';
    html += '</tr>';
  }
  return html + '</tbody></table>';
}

function isBlockStart(t) {
  return t === '' ||
    /^```/.test(t) ||
    /^#{1,6}\s+/.test(t) ||
    /^(-{3,}|\*{3,}|_{3,})$/.test(t) ||
    /^>\s?/.test(t) ||
    LIST_RE.test(t) ||
    t.startsWith('<') ||
    t.startsWith('|');
}

function renderMarkdown(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].trim();

    if (t === '') { i++; continue; }

    // fenced code block
    if (/^```/.test(t)) {
      const lang = t.slice(3).trim();
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) { buf.push(lines[i]); i++; }
      if (i < lines.length) i++;
      out.push('<pre class="code" tabindex="0" aria-label="code block' +
        (lang ? ' — ' + esc(lang) : '') + '"><code>' + esc(buf.join('\n')) + '</code></pre>');
      continue;
    }

    // heading
    let m = /^(#{1,6})\s+(.+)$/.exec(t);
    if (m) {
      const lvl = Math.min(m[1].length, 6);
      out.push('<h' + lvl + '>' + inline(m[2]) + '</h' + lvl + '>');
      i++;
      continue;
    }

    // horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { out.push('<hr>'); i++; continue; }

    // blockquote
    if (/^>\s?/.test(t)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        buf.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      out.push('<blockquote>' + renderMarkdown(buf.join('\n')) + '</blockquote>');
      continue;
    }

    // table
    if (t.startsWith('|') && i + 1 < lines.length && isTableSep(lines[i + 1].trim())) {
      const head = splitRow(t);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      out.push(renderTable(head, rows));
      continue;
    }

    // list
    if (LIST_RE.test(t)) {
      const r = renderList(lines, i);
      out.push(r.html);
      i = r.next;
      continue;
    }

    // raw HTML block (trusted: authored in the post file)
    if (t.startsWith('<')) {
      const buf = [];
      while (i < lines.length && lines[i].trim() !== '' && lines[i].trim().startsWith('<')) {
        buf.push(lines[i]);
        i++;
      }
      out.push(buf.join('\n'));
      continue;
    }

    // paragraph
    const buf = [lines[i]];
    i++;
    while (i < lines.length && !isBlockStart(lines[i].trim())) {
      buf.push(lines[i]);
      i++;
    }
    out.push('<p>' + inline(buf.join(' ').replace(/\s+/g, ' ')) + '</p>');
  }
  return out.join('\n');
}

/* ---------- front matter / posts ---------- */

function parseFrontMatter(text) {
  const meta = {};
  for (const line of text.split('\n')) {
    const m = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line);
    if (m) meta[m[1].toLowerCase()] = m[2].trim();
  }
  return meta;
}

function readPosts() {
  const files = fs.readdirSync(POSTS_DIR).filter(function (f) { return f.endsWith('.md'); }).sort();
  return files.map(function (file) {
    const slug = file.replace(/\.md$/, '');
    const src = fs.readFileSync(path.join(POSTS_DIR, file), 'utf8').replace(/\r\n/g, '\n');
    let meta = {};
    let body = src;
    const fm = /^---\n([\s\S]*?)\n---\n?/.exec(src);
    if (fm) {
      meta = parseFrontMatter(fm[1]);
      body = src.slice(fm[0].length);
    }
    if (!meta.title) throw new Error(file + ': missing "title" in front matter');
    if (!meta.summary) throw new Error(file + ': missing "summary" in front matter');
    const draft = String(meta.draft).toLowerCase() !== 'false';
    const date = meta.date || '2026-12-31';
    const post = {
      slug: slug,
      title: meta.title,
      summary: meta.summary,
      date: date,
      dateText: fmtDate(date),
      tags: String(meta.tags || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean),
      draft: draft,
      order: Number(meta.order || 0) || 0,
      minutes: Math.max(1, Math.round(words(body) / 200)),
      html: renderMarkdown(body)
    };
    return post;
  });
}

/* ---------- templates ---------- */

function tagsHtml(post) {
  return post.tags.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join(' ');
}

function metaLine(post) {
  return '<time datetime="' + post.date + '">' + post.dateText + '</time> · ' +
    post.minutes + ' min read' +
    (post.tags.length ? ' · ' + tagsHtml(post) : '');
}

function postPage(post, newer, older) {
  const noindex = post.draft ? '  <meta name="robots" content="noindex">\n' : '';
  const draftBanner = post.draft ? [
    '<p class="draft-banner">',
    'draft — not published. edit <code>writing/posts/' + esc(post.slug) + '.md</code>,',
    ' set <code>draft: false</code> (and a real date), then re-run <code>node tools/build-writing.js</code>.',
    '</p>'
  ].join('\n') : '';
  const prevHtml = newer
    ? '<a href="../' + newer.slug + '/" rel="prev"><span class="dir" aria-hidden="true">←</span> ' + esc(newer.title) + '</a>'
    : '<span aria-hidden="true"></span>';
  const nextHtml = older
    ? '<a href="../' + older.slug + '/" rel="next">' + esc(older.title) + ' <span class="dir" aria-hidden="true">→</span></a>'
    : '';
  return `<!doctype html>
<html lang="en" data-theme="dark" data-rain="on">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(post.title)} — ebin.alex</title>
  <meta name="description" content="${esc(post.summary)}">
  <meta name="author" content="Ebin Alex">
  <meta name="color-scheme" content="dark light">
  <meta name="theme-color" content="#040806" id="theme-color">
${noindex}  <script>
    // Same remembered theme + rain choice as the hub, applied before first paint.
    (function () {
      var root = document.documentElement;
      try {
        var theme = localStorage.getItem('hub-theme');
        if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme);
        var rain = localStorage.getItem('hub-rain');
        if (rain === 'on' || rain === 'off') root.setAttribute('data-rain', rain);
      } catch (e) {}
    })();
  </script>
  <link rel="canonical" href="${SITE}/writing/${post.slug}/">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${esc(post.title)} — ebin.alex">
  <meta property="og:description" content="${esc(post.summary)}">
  <meta property="og:url" content="${SITE}/writing/${post.slug}/">
  <meta property="og:image" content="${SITE}/assets/og.png">
${post.draft ? '' : '  <meta property="article:published_time" content="' + post.date + '">\n'}  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(post.title)} — ebin.alex">
  <meta name="twitter:description" content="${esc(post.summary)}">
  <meta name="twitter:image" content="${SITE}/assets/og.png">
  <link rel="alternate" type="application/rss+xml" title="notes from the night shift" href="${SITE}/writing/rss.xml">
  <link rel="icon" type="image/svg+xml" href="../../assets/favicon.svg">
  <link rel="stylesheet" href="../../css/writing.css">
</head>
<body>
  <canvas class="rain" id="rain-canvas" aria-hidden="true"></canvas>
  <div class="wrap">
    <nav class="topnav" aria-label="Post">
      <a href="../">← writing</a>
      <a href="https://github.com/ebin-alex" rel="me noopener">github</a>
    </nav>
    <main>
${draftBanner}      <article>
        <header class="post-head">
          <p class="meta">${metaLine(post)}</p>
          <h1>${esc(post.title)}</h1>
          <p class="standfirst">${esc(post.summary)}</p>
        </header>
        <div class="prose">
${post.html}
        </div>
        <footer class="endmatter">
          <p class="byline">written by <strong>ebin.alex</strong> — devops engineer in kochi, in. <a href="../../about/">about me</a> · <a href="../../resume.pdf" download="Ebin-Alex-Resume.pdf">resume pdf</a></p>
          <nav class="pager" aria-label="More posts">
            ${prevHtml}
            ${nextHtml}
          </nav>
        </footer>
      </article>
    </main>
    <footer>
      <span class="foot-links">
        <a href="../../">ebin.alex</a> <span class="sep" aria-hidden="true">·</span>
        <a href="../../about/">about me</a> <span class="sep" aria-hidden="true">·</span>
        <a href="../rss.xml">rss</a> <span class="sep" aria-hidden="true">·</span>
        <a href="mailto:ebin.dev.mail@gmail.com">ebin.dev.mail@gmail.com</a>
      </span>
      <span class="switches">
        <button type="button" class="switch amb-toggle" id="rain-toggle" role="switch" aria-checked="true" aria-label="Rain" title="Turn rain off"><span class="amb-icon" aria-hidden="true">☂</span> <span class="amb-text">rain on</span></button>
        <span class="sep" aria-hidden="true">·</span>
        <button type="button" class="switch amb-toggle" id="theme-toggle" role="switch" aria-checked="false" aria-label="Calm eyes — light theme" title="Switch to light mode"><span class="amb-icon" aria-hidden="true">☾</span> calm eyes</button>
      </span>
    </footer>
  </div>

  <script src="../../js/rain-handoff.js" defer></script>
  <script src="../../js/rain.js" defer></script>
  <script src="../../js/appearance.js" defer></script>
</body>
</html>
`;
}

function latestBlock(post, isDraft) {
  if (!post) return '';
  return [
    '<section class="latest" aria-label="Latest post">',
    '  <p class="label">' + (isDraft ? 'latest (draft preview)' : 'latest') + '</p>',
    '  <h2><a href="' + post.slug + '/">' + esc(post.title) + '</a></h2>',
    '  <p class="meta">' + metaLine(post) + '</p>',
    '  <p class="summary">' + esc(post.summary) + '</p>',
    '</section>'
  ].join('\n');
}

function postsBlock(list) {
  if (!list.length) return '<p class="note">nothing published yet — the queue below is next.</p>';
  const items = list.map(function (p) {
    return [
      '      <li>',
      '        <a class="ptitle" href="' + p.slug + '/">' + esc(p.title) + '</a>',
      '        <p class="meta">' + metaLine(p) + '</p>',
      '        <p class="summary">' + esc(p.summary) + '</p>',
      '      </li>'
    ].join('\n');
  });
  return '<h2>posts</h2>\n    <ol class="posts">\n' + items.join('\n') + '\n    </ol>';
}

function queueBlock(drafts) {
  if (!drafts.length) return '';
  const items = drafts.map(function (p) {
    const prev = PREVIEW ? ' <a class="qprev" href="' + p.slug + '/">preview →</a>' : '';
    return '      <li><span class="tag">[draft]</span> <span class="qtitle">' + esc(p.title) + '</span>' + prev + '</li>';
  });
  return '<h2>in the queue</h2>\n    <ol class="queue">\n' + items.join('\n') + '\n    </ol>';
}

function feedNote(publishedCount) {
  return publishedCount > 0
    ? '<p class="note">new posts land here first — <a href="rss.xml">subscribe via rss</a>.</p>'
    : '<p class="note">the first post lands here soon. rss will appear once there is something to syndicate.</p>';
}

function fillMarker(html, name, content) {
  const re = new RegExp('(<!--' + name + ':start-->)[\\s\\S]*?(<!--' + name + ':end-->)');
  if (!re.test(html)) throw new Error('writing/index.html: missing <!--' + name + ':start--> marker');
  return html.replace(re, '$1\n    ' + content + '\n    $2');
}

function rssXml(published) {
  const items = published.map(function (p) {
    return [
      '    <item>',
      '      <title>' + xmlEsc(p.title) + '</title>',
      '      <link>' + SITE + '/writing/' + p.slug + '/</link>',
      '      <guid isPermaLink="true">' + SITE + '/writing/' + p.slug + '/</guid>',
      '      <pubDate>' + rfc822(p.date) + '</pubDate>',
      '      <description>' + xmlEsc(p.summary) + '</description>',
      '    </item>'
    ].join('\n');
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>notes from the night shift</title>
    <link>${SITE}/writing/</link>
    <description>Writing by Ebin Alex on Linux fleets, automation, and local-first AI. Postmortems, fleet stories, and things that broke at 2 AM.</description>
    <language>en</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${items.join('\n')}
  </channel>
</rss>
`;
}

/* ---------- main ---------- */

function main() {
  const posts = readPosts();
  const published = posts
    .filter(function (p) { return !p.draft; })
    .sort(function (a, b) {
      return b.date.localeCompare(a.date) || a.order - b.order;
    });
  const drafts = posts
    .filter(function (p) { return p.draft; })
    .sort(function (a, b) { return a.order - b.order || a.title.localeCompare(b.title); });

  // Post pages: published always; drafts only in --preview. A plain build
  // also removes draft directories left behind by a preview build.
  for (const p of posts) {
    const dir = path.join(WRITING, p.slug);
    if (p.draft && !PREVIEW) {
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
      continue;
    }
    if (p.draft && PREVIEW && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (p.draft && !PREVIEW) continue;
    // pager neighbours: newer/older within the list this post renders in
    const list = published.indexOf(p) !== -1 ? published : drafts;
    const at = list.indexOf(p);
    const newer = at > 0 ? list[at - 1] : null;
    const older = at >= 0 && at < list.length - 1 ? list[at + 1] : null;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), postPage(p, newer, older));
  }

  // Index blocks
  let index = fs.readFileSync(INDEX, 'utf8');
  const latestPost = published[0] || (PREVIEW ? drafts[0] : null);
  index = fillMarker(index, 'latest', latestBlock(latestPost, !!(latestPost && latestPost.draft)));
  index = fillMarker(index, 'posts', postsBlock(published));
  index = fillMarker(index, 'queue', queueBlock(drafts));
  index = fillMarker(index, 'feed-note', feedNote(published.length));
  fs.writeFileSync(INDEX, index);

  // RSS
  fs.writeFileSync(RSS, rssXml(published));

  console.log('writing: %d published, %d draft%s%s',
    published.length, drafts.length, drafts.length === 1 ? '' : 's', PREVIEW ? ' (preview ON — draft pages rendered)' : '');
  for (const p of published) console.log('  + ' + p.slug + '/ (' + p.dateText + ', ' + p.minutes + ' min)');
  for (const p of drafts) console.log('  ~ ' + p.slug + (PREVIEW ? '/ (draft preview)' : ' (queued only)'));
  console.log('  rss.xml: %d item%s', published.length, published.length === 1 ? '' : 's');
}

main();
