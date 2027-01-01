# ebinalex-home — the rack

The one-screen home page at **https://ebin-alex.github.io/**: the name
`ebin.alex` drawn as **2,000 LEDs — one per server in the fleet** — breathing,
drifting, alerting, and healing itself. No frameworks, no build step, no
runtime network requests.

```
index.html            one screen: nav, wordmark fallback SVG, rack canvas, rain canvas, contact + switch footer
css/style.css         hub styles (dark + "calm eyes" light theme, responsive, reduced-motion)
css/writing.css       writing styles, shared by /writing/ and every post page
js/pixel-font.js      hand-drawn 9-row pixel font + `ebin.alex` wordmark geometry
js/rack.js            the Rack: 2,000-LED simulation, alerts, playbook sweeps, hover glow/ripple
js/rain.js            pixel rain: wind, layers, coverage scheduler, ghost drops behind the letters, glyph-cell collision, side-edge beads + corner drips
js/rain-handoff.js    sessionStorage handoff shared by js/rain.js and about/rain.js: reload + page switches keep the same storm going
js/appearance.js      footer switches: ☂ rain on/off, ☾ calm eyes (light theme), ≋ intensity: calm/normal/busy (hub)
tools/inline-svg.js   inlines pixel-font SVG paths into index.html
tools/build-writing.js  renders writing/posts/*.md into post pages, the index list and rss.xml (zero deps)
assets/favicon.svg    static green-LED favicon (rack.js swaps in a live PNG)
assets/og.png         1200x630 social card (screenshot of the live page)
about/                /about/: short personal page (projects, GitHub, brief experience), its heavy-rain rain.js + og.png
work/index.html       tiny redirect: /work/ -> /about/ (keeps the old URL alive)
writing/              /writing/: index + writing/posts/*.md sources + generated post dirs + rss.xml
resume.pdf            one-page resume PDF, downloaded from /about/ (source in ~/Resume/resume_devops.tex)
```

## Run it locally

```bash
cd ~/Projects/ebinalex-home
python3 -m http.server 8765
# open http://127.0.0.1:8765/
```

No npm install, no build. Opening `index.html` directly also works except
`/about/` and `/writing/` links (relative paths need a server or a proper host).

## What's on the page

| Piece | What it does |
|---|---|
| **Wordmark** | `ebin.alex` + a blinking block cursor. 110 base pixel cells × 4 × 4 = 1,760 LEDs, cursor 5×3 × 16 = 240 LEDs → **exactly 2,000 LEDs**. |
| **Nav** | `about me` · `writing` · `github`, drawn in the same pixel font as inline SVG (real links, 44px tap targets, hover turns them hot green). `logwise` was dropped from the top nav (it lives on the about-me page). |
| **Fleet** | A slow activity wave + sporadic "disk activity" blinks. Every ~5–9 s one to three LEDs drift amber → red. |
| **Playbook** | Every ~11–18 s a sweep crosses the wordmark and flips everything behind it back to green; healed LEDs flash hot. **Click anywhere on the wordmark** to dispatch a sweep immediately. |
| **Hover** | On fine pointers, moving over the wordmark lights a warm glow that follows the cursor across the LEDs; entering spawns a soft ripple ring that expands and fades (up to 3 at once). No DOM work per move — pure simulation state. Reduced motion parks the loop, so nothing animates. |
| **Title & favicon** | Tab title and favicon follow the rack: green = operational, amber = warning, red = alerts. (The footer status line — `all systems operational · alerts N · resolved N` — was removed in rev 2026.12; the footer is contact + switches only. The sim, alerts and sweeps are unchanged.) |
| **Rain** | Pixel rain on one low-res canvas *behind* the page (2–4 CSS px per rain pixel): angled streaks blow in from the top and right and gust across the screen. **The wordmark's lit glyph cells are the collision surface** — `js/rain.js` rebuilds the same cell grid as `PIXEL_FONT.layout('ebin.alex', 2)` × 4 plus the cursor (58×9 base cells, 78 row rects, 71 exposed side edges, 63 corner drip points) from `[data-rain-letters]` on `.stack`. Nothing is cleared out of the rain: drops pass through the gaps between letters and letter counters, and only hide behind opaque LED blocks (no rectangle hole, no upstream shadow). **Letter runoff is 2D side-dripping, drawn behind the LEDs**: a hit splashes just outside the face and can start a bead that runs down an exposed left/right edge (one rain pixel outside the stroke, in the gutter), then hangs and detaches at the bottom corner; bottom corners also let go of spontaneous drips on their own. There is no `#rain-front` canvas on the hub — because the rack canvas paints the opaque LED blocks on top, water never covers a letter, and a falling drip slips behind lower strokes. `[data-rain-obstacle]` solid blocks still work as before for anything that wants one. **Coverage is scheduled, not random**: the viewport is divided into a coarse target grid and each respawned drop is aimed through the stalest cell, entering just outside the top or right edge along the real wind path (`buildTargets()` / `pickTarget()` / `aimTarget()`). **Only a portion of the drops are "ghosts"** (`GHOST_SHARE`, ≈40%): a ghost whose path crosses the wordmark flies *behind* the LEDs without splashing and emerges below, keeping the lower half and the bottom corners wet. The other drops collide with the letters, splash and die there, feeding the beads and drips — so the wordmark is visibly rained on instead of reading as transparent. A target is only credited as covered when the aimed drop can actually reach it (a solid drop aimed below the letters covers nothing there). Visible rain (counting only pixels not hidden by `#rack-canvas`) covers ≥85% of 24px cells in every rolling 5-second window at `normal` — measured 98.2–99.7% overall across 320–1440 (corner-BL 99–100%, corner-BR 87.5–97%); `busy` ≈99.4%, `calm` ≈96.7% (lighter by design, no gate). `RAIN.status()` reports `targets`, `aimed`, `ghosts` and `level`. **Continuous across reloads and page switches**: live drops + the gust clock are snapshotted to `sessionStorage` on `pagehide` and every 60 frames, then adopted by the next page (same tab, fresh ≤4 s) and fast-forwarded by the navigation delay — hub, `/writing/` and posts share `js/rain.js`, `/about/` shares the same key, so the whole site feels like one storm. A cold start places the whole sky on screen before the first frame (no fill-in wave from the edges). `RAIN.status()` also reports `warmed`, `restored` and `restoredCount`. `☂ rain on/off` toggles it (clears the canvas); the choice is remembered. |
| **Intensity** | `≋ intensity: calm \| normal \| busy` cycles one control that scales the rain and its dripping together (`DRIP_LEVELS` in `js/rain.js`): calm = 0.65× drops, up to 8 live letter beads, a corner release every 0.5–1.2 s, 25% of hits start a bead; normal = 1×, 14, 0.26–0.81 s, 38%; busy = 1.35×, 20, 0.15–0.5 s, 50%. Clicking changes the live population smoothly — extra drops enter from the edges, surplus ones fly out and are only then removed (no streak pops off mid-screen). Stored in `localStorage` (`hub-drips`), applied pre-paint via `data-drips` on `<html>`. Hub only (the other pages have no letter glyphs; `/about/` keeps its own fixed downpour). |
| **Calm eyes** | `☾ calm eyes` switches to the light theme: paper background, dark-green ink LEDs (separate LED ramps in `js/rack.js`), soft grey-green rain, darker footer links. `☀` in the footer switches back. Choice is remembered in `localStorage` (`hub-theme`), applied before first paint, and shared with `/about/` and `/writing/`. |
| **Reduced motion** | With `prefers-reduced-motion: reduce` the rack canvas never starts (static SVG wordmark, solid pixels) and the rain stays parked with the rain and intensity buttons disabled; the light/dark switch still works. |
| **No JS** | The pre-inlined SVG wordmark, nav pixel links, footer contact row and switches are real HTML; only the simulation, rain and switches need JS (the footer switch row is hidden by `<noscript>`; the contact row stays). |

Rendering: a low-res 2D canvas (one LED = one pixel, or a 2×2 dot with a dark
corner on screens where LEDs are ≥ 2.6 CSS px → dot-matrix look). On narrow
screens it drops to solid 1-pixel LEDs so the wordmark stays crisp. The canvas
is `image-rendering: pixelated` and scaled by CSS. The loop only runs while the
tab is visible, and steps at a fixed 60 Hz.

Layering: the scene background lives on `body` (flat `var(--bg)` + corner
vignette — the old `--bg-glow` halo behind the wordmark was removed on the hub,
rev 2026.12.31); the rain canvas is fixed at `z-index: 0`; `.rack` sits at
`z-index: 1`; the footer (contact row + switches) at `z-index: 3`. `.rack` is transparent and
`.stack` carries `data-rain-letters` (not `data-rain-obstacle`), so there is no
cleared rectangle — rain and letter runoff are only hidden where the rack
canvas paints an opaque LED glyph. The hub has no front canvas; `/about/` keeps
its own `#rain-front` for the heavy downpour's text splashes.

## Edit the easy things

- **Nav links / footer** → `index.html` (plain `<a href>`s, the footer contact
  row — `ebin.dev.mail@gmail.com` and LinkedIn — and the `#rain-toggle` /
  `#theme-toggle` / `#drips-toggle` buttons). Keep the `#rain-toggle`,
  `#theme-toggle` ids and `.amb-*` classes — `js/appearance.js` drives them
  (the intensity button is optional and only present on the hub). The landing
  page holds nav + wordmark + the footer contact row + the three switches;
  the full contact cards live on `/about/`. Below 350px the switches drop
  their `·` separators and the intensity label shortens to `≋ normal` so all
  three stay on one footer line, and the contact row wraps cleanly at 320px.
- **Pacing** → `nextAlertAt`, `nextSweepAt`, the `alerts.length < 3` cap and
  `startSweep()` speed in `js/rack.js`.
- **Colours** → `--led*`, `--warn`, `--alert`, `--bg*` in `css/style.css` and
  the three `ramp([...])` tables in `js/rack.js` (keep them roughly in sync).
  The light theme is the `:root[data-theme="light"]` block in `css/style.css`
  plus the `*_LIGHT` `ramp([...])` tables in `js/rack.js`.
- **Rain** → `js/rain.js`. Colours come from `--rain-dim/mid/bright/highlight`
  (dark + light blocks in `css/style.css`). Density is `dropCount()` (one drop
  per 9,000 px², scaled by the level's `density`, clamped 28–320), pixel size
  is `pixelSize()` (2–6 CSS px), wind/gust is in `step()`. Letter collision +
  runoff geometry come from `measureLetters()` reading `PIXEL_FONT` +
  `[data-rain-letters]` (rects, exposed side edges, corner drip points). Rain
  intensity and how much the letters drip is the `DRIP_LEVELS` table at the
  top (`calm` / `normal` / `busy`: drop `density`, live bead cap,
  corner-release gap, hit-to-bead chance), selected by `data-drips` on
  `<html>`. Beads slide down side edges via `addEdgeBead()`/`step()` and turn
  into drips in `detach()`; they are drawn on the same back canvas, one rain
  pixel outside the lit cells, so LEDs occlude them. A solid block that rain
  should splash on can still use `data-rain-obstacle`. Spawn placement is
  coverage-aware: `buildTargets()` builds a coarse target grid (one cell per
  ~120×110 px, 4–12 × 4–8), `pickTarget()` returns the stalest cell, and
  `aimTarget()` traces the wind path backwards from that cell to the top or
  right border. `GHOST_SHARE` sets how many drops may pass behind the letters
  without splashing (the rest die on the glyphs); a ghost still collides with
  solid `data-rain-obstacle` blocks. When no path is found it falls back to
  uniform top/right entry. **Continuity** lives in `hydrate()` /
  `capture()` / `saveHandoff()` plus the shared `js/rain-handoff.js`
  (`window.RAIN_HANDOFF`, key `hub-rain-handoff`): first layout adopts a
  fresh handoff (viewport-relative drop positions, speed/length/layer/ghost
  flags, gust clock) or fills the sky in place via `placeWarm()`; while
  running a snapshot is saved every 60 frames, on `pagehide` and when the
  tab hides. `about/rain.js` loads the same helper before its own script and
  implements the same three functions with its own drop shape, so switching
  between `/about/` and the rest of the site keeps the storm going. Blocked
  storage fails soft to the cold start. `RAIN.status()` reports `targets`
  (cell count), `aimed`, `ghosts`, `level`, `warmed`, `restored` and
  `restoredCount`. Turn rain off by
  default by changing `data-rain="on"` to `data-rain="off"` on `<html>` (or
  remove the `#rain-canvas` element, its CSS and the `js/rain.js` script tag).
- **Switches / remembered choices** → `js/appearance.js`; `localStorage` keys
  are `hub-theme` (`dark` | `light`), `hub-rain` (`on` | `off`) and for the hub
  also `hub-drips` (`calm` | `normal` | `busy`). The inline script in `<head>`
  of `index.html` (and `/about/`, `/writing/`, only theme + rain there) applies
  them before first paint, so the three pages stay in sync both ways.
- **Writing posts** → add `writing/posts/<slug>.md` (front matter: `title`,
  `date`, `summary`, `tags`, `draft`, `order`), then `node
  tools/build-writing.js`; commit the generated `writing/<slug>/` and
  `writing/rss.xml` together with the source. `writing/index.html` and the
  post template live in `tools/build-writing.js`; prose styling in
  `css/writing.css`.
- **Pixel glyphs / wordmark geometry** → `js/pixel-font.js`, then re-run:

  ```bash
  node tools/inline-svg.js   # re-inlines the wordmark + nav SVGs, asserts fleet === 2000
  ```

  If you change the font so the count is no longer 2,000, `inline-svg.js` throws
  and tells you; tweak the cursor block (`WORDMARK.cursor`) or glyph shapes until
  it's 2,000 again.

## Sub-pages

- `about/` is the short, personal **about me** page (moved from `/work/`; the
  old address is a tiny `work/index.html` meta-refresh + JS redirect to
  `../about/` with `noindex` and a canonical link). It is dark by default like
  the hub, with the same `☂ rain on/off` and `☾ calm eyes` switches
  (`js/appearance.js` is reused as-is for the switches, `hub-theme` /
  `hub-rain` are shared with the hub and the head script applies them before
  first paint). It is not a full resume: hero with a `download resume` button,
  two featured projects (`logwise`, the IEEE ICSSAS 2025 paper), four more
  GitHub repos, the two jobs in three lines each (the Lumea line mentions
  working/learning **OTG, On the Go**), and five contact cards — email
  (`ebin.dev.mail@gmail.com`), phone (`tel:+918848934956`), GitHub, LinkedIn
  and X. There is no availability badge, status card or recruiting copy
  anywhere on the page (or in its meta/OG/Twitter descriptions).
- `about/rain.js` is a fork of the hub's rain for a **heavy downpour** in the
  spirit of vaxry.net (the hub keeps its calmer `js/rain.js` untouched). It
  loads the shared `../js/rain-handoff.js` too, so arriving from or leaving
  to the hub / writing pages carries the storm across (extra `place()` drops
  fill the heavier sky in place; fewer slots drop the surplus). One
  drop per ~650 low-res pixels, clamped 65–430 (≈221 drops at 1440×900 vs 45–320
  before). **Motion matches vaxry.net's storm**: speeds are low-res pixels per
  second scaled by the rain pixel size — wind `(-310 ± (sin·.5 + sin·.25)·75)·1.3`
  ≈ -403 and fall `(150 + sin·.43·12)·1.3` ≈ 195, times drop speed 0.7–1.3 and
  layer 0.65 / 1 / 1.3 — so at 1440×900 (pixel 3) an average drop falls ≈585
  CSS px/s and blows left ≈1200 CSS px/s, crossing the screen in ~1.2 s (the
  older CSS-fixed speeds were ~3× slower). Splash droplets use vaxry's
  gravity (170 low-res px/s²), wind pull (0.32) and life-faded palette
  (bright → dark over 0.1–0.24 s on text); back canvas opacity 0.9; panels are slightly translucent
  (`rgba(10,28,19,0.86)` / `rgba(249,251,245,0.9)`) so the storm continues
  faintly behind cards. A second fixed canvas `#rain-front` (z-index 2,
  `pointer-events: none`, opacity 0.55) carries the handful of near drops and
  the **light splashes on text**: elements marked `data-rain-text` (hero
  `h1`, tagline, CTA, section headings, project/paper/repo names, contact
  values) are measured line by line with `Range.getClientRects()`. Text is
  **not a wall** — a drop crossing a line box pops into two tiny droplets on
  the front canvas and keeps falling, so the downpour stays even with no
  dry shadows or gaps upwind of paragraphs (only solid `data-rain-obstacle`
  blocks stop drops). Each drop splashes at most once per line box
  (`hitId`), and splash droplets arc freely for 0.1–0.24 s without dying on
  the glyphs. Text impacts never leave beads or splashes on the back canvas.
  Toggling rain off or reduced motion clears both canvases. Facts come from the
  Lumea offer letter (joined 28 Dec 2026), the HashRoot relieving letter
  (24 Nov 2025 – 28 Dec 2026), the IEEE Xplore record (DOI
  10.1109/ICSSAS66150.2025.11081333), `~/Projects/logwise/README.md` and the
  public GitHub repo descriptions. `about/og.png` is the 1200×630 card
  (regenerate by screenshotting `/about/` at 1200×630).
- `resume.pdf` is the downloadable one-pager (letter, ATS-friendly single
  column, ~48 KB), linked from `/about/` with `download="Ebin-Alex-Resume.pdf"`.
  It is built from `~/Resume/resume_devops.tex`:

  ```bash
  cd ~/Resume && tectonic -X compile resume_devops.tex
  cp resume_devops.pdf ~/Projects/ebinalex-home/resume.pdf
  ```

  The header lists `ebin.dev.mail@gmail.com` and `ebin-alex.github.io` (the
  old personal-domain address and site link are gone). Edit the `.tex`
  when the facts change, then recompile and copy. The older
  `~/Resume/*.tex` job-hunt variants still list HashRoot as current and were
  left untouched. PDF title/author metadata are set in the `.tex`.
- `writing/` is the blog: `notes from the night shift`. **Posts are Markdown
  files** in `writing/posts/<slug>.md` with YAML-ish front matter (`title`,
  `date`, `summary`, `tags`, `draft: true|false`, `order`). Render them with:

  ```bash
  node tools/build-writing.js            # publish draft:false posts
  node tools/build-writing.js --preview  # also render draft pages (noindex,
                                         # DRAFT banner, linked from the queue)
  ```

  The generator (zero dependencies, like `inline-svg.js`) writes
  `writing/<slug>/index.html` from one shared template, fills the
  `latest` / `posts` / `queue` / `feed-note` blocks inside `writing/index.html`
  between markers, and writes `writing/rss.xml` (RSS 2.0, published posts
  only). A plain build also deletes draft directories left by a preview
  build. Markdown subset: headings, paragraphs, bold/italic, inline code,
  links, images (`![alt|caption](src)`), ordered/nested lists, blockquotes,
  fenced code blocks (lang label), pipe tables, `---`, raw HTML — everything
  HTML-escaped first, link URLs whitelisted. Read time is computed from word
  count. Styles live in `css/writing.css`: same dark + calm-eyes tokens, dark
  terminal-style code panels in both themes, `pre.code` scrollable and
  keyboard-focusable. Post pages share the hub's `hub-theme` / `hub-rain`
  pre-paint script and the rain/switch footer (`../../js/rain-handoff.js`,
  `../../js/rain.js`, `../../js/appearance.js`); each post links `../` (writing index),
  `../../about/` and `../../resume.pdf`, plus prev/next pager.
  Five posts are published (31 dec 2026 – 1 jan 2027): `leaving-hashroot`,
  `logwise`, `local-llms-at-2am`, `job-hunted-with-python`,
  `logwise-v0-2-production-hardening`. Draft a new post by adding a
  file with `draft: true` and re-running — it shows up in the queue (and
  renders locally with `--preview`) until you flip it to `draft: false`.
- The earlier cinematic trial portfolio (copied from `~/Projects/portfolio`) was
  removed from the page long ago; that source directory is still on disk
  untouched.

## Deploy

**Live at https://ebin-alex.github.io/** — GitHub Pages, public repo
`ebin-alex/ebin-alex.github.io`, branch `main`, root source. Free hosting,
free HTTPS, ~1 min rebuild after each push.

Update the live site:

```bash
git add -A && git commit -m "what changed" && git push
```

Moving to a custom domain later: point the domain's DNS at
GitHub Pages — one `A` record each for `185.199.108.153`, `185.199.109.153`,
`185.199.110.153`, `185.199.111.153` (or a single `CNAME` to
`ebin-alex.github.io` on a subdomain) — then add the domain under
Settings → Pages. Also update the canonical/`og:url`/`twitter:url` tags
(currently `https://ebin-alex.github.io/…`).

It also works anywhere static files are served:

- **Cloudflare Pages / Netlify**: publish this directory as-is (no build
  command, output directory `.`).
- **Your own nginx**: point `root` at this directory; one location block, done.
- `index.html` → hub, `/about/` → about-me page, `/work/` → redirect to `/about/`, `/resume.pdf` → downloadable resume, `/writing/` → writing.

`assets/og.png` (hub) and `about/og.png` are 1200×630 screenshots of the live
pages. Regenerate after nav/hero/footer/rain changes (the current hub card was
captured through CDP after 2.6 s of real time — `--virtual-time-budget` can
starve the rain scheduler so the hub card comes out dry; the CLI one-liners
below still work for `/about/`):

```bash
python3 -m http.server 8765 &
google-chrome-stable --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
  --window-size=1200,630 --virtual-time-budget=2600 \
  --screenshot=assets/og.png http://127.0.0.1:8765/
google-chrome-stable --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
  --window-size=1200,630 --virtual-time-budget=2600 \
  --screenshot=about/og.png http://127.0.0.1:8765/about/
```

## Checks done on this build

- Headless Chrome at 1440×900, 1280×800, 768×1024, 414×896, 360×740 (touch),
  740×360 landscape, 320×568: no horizontal or vertical overflow, nav fits,
  footer never overlaps the wordmark, no console errors.
- Hub footer contact row (rev 2026.12.31): `ebin.dev.mail@gmail.com` and
  `linkedin ↗` sit above the switches in `.foot-contact`, matching the muted
  footer style, both links hit-testable and keyboard focusable; at 320×568 the
  row fits between x=36–284 on one line, switches stay on one line, footer is
  78px tall, no overflow; at 740×360 there is 75px between the wordmark and the
  footer; `<noscript>` hides only the switches.
- Fleet = 2,000 LEDs asserted by `tools/inline-svg.js`; alerts appear, promote
  amber → red and update title/favicon; click dispatches a sweep and clears
  them; hover glow + ripple verified via real (CDP) and synthetic pointer
  events. The terminal, skip link and old footer status line are gone (rev
  2026.12.31); the landing page is nav + wordmark + footer contact row +
  switches.
- Hub meta description/OG/Twitter now read "DevOps engineer in Kochi …"
  (the stale sysadmin role and availability wording is gone). `/about/` and
  all `/writing/` pages show `ebin.dev.mail@gmail.com`; no old email address
  or availability wording remains in any HTML, generated post, RSS, README or
  `resume.pdf`.
- Hub background: the `--bg-glow` halo layer is removed — computed
  `background-image` is only the corner vignette (`rgba(0,0,0,0)` →
  `rgba(0,0,0,0.55)`, 55%–100%) and the page is flat `#040806` (calm eyes
  `#edf1e8`). `/about/` and `/writing/` were left with their halo.
- `prefers-reduced-motion: reduce` keeps the static SVG, stops the loop, ignores
  clicks; turning reduced motion off starts the rack again. Verified on `/`,
  `/about/` and `/writing/`: rain canvas empty, rain switch disabled (plus the
  intensity button disabled on the hub).
- Rain coverage (rev 2026.12.31, coverage scheduler + ghost share): measured
  on the hub, `/writing/` index and `/writing/logwise/` at 1440×900, 1280×800,
  768×1024, 360×740, 320×568 and 740×360 — three rolling 5-second windows each
  after a 2.2 s warm-up, sampling every rAF frame and counting only visible
  rain pixels (where `#rack-canvas` alpha is 0) in 24px CSS cells. All 27
  windows at `normal` clear ≥85%: overall min 98.2% (hub 1440×900), 98.4–99.7%
  elsewhere; bottom third min 97.3%, corner-BL min 98.9%, corner-BR min 87.5%
  (small screens) and 88–97% on desktop. Per level at 1440×900: `busy` ≈99.4%
  overall (194 drops), `normal` 98.2–99.4% (144), `calm` ≈96.7% (94) — calm is
  lighter by design and is not gated. `RAIN.status()` shows `targets` 20–96
  cells by viewport, `aimed` climbing, `ghosts` ≈40% of live drops (35–53 of
  144 at 1440×900; fewer on phones where paths around the narrow wordmark
  don't cross it). Hub still reports 78 letter rects, 71 edges, 63 corners,
  0 solid obstacles.
- Rain (hub, ghost-share + intensity rev): only `#rain-canvas` and
  `#rack-canvas` exist (no front canvas). Wordmark interaction verified in
  zoomed crops: streaks are clipped where they cross lit strokes, splash
  particles pop at the top faces and beads run down the side edges; rain still
  threads the gaps and letter counters by design. Intensity measured over 5 s
  each after clicking the footer button (`≋ intensity:`): calm = 32 drips
  made / max 8 beads / 94 drops, normal = 76 / 14 / 144, busy = 116 / 20 /
  194 — more rain, more dripping, monotonically. Changing the level adjusts
  the population smoothly (busy ramps in from the edges; calm retires the
  surplus over ~4 s, drops 194 → 94 with no mid-screen pop). Button cycles
  normal → busy → calm → normal, writes `hub-drips`, survives a reload
  pre-paint (level and drop count restored). Calm-eyes swaps the palette
  (`#d9e3da…#3d7a5c`); rain off clears the canvas (0 pixels) and stops the
  loop. Footer with three switches stays on one line down to 320px
  (separators hidden < 350px, and the intensity label shortens to `≋ normal`
  there), with the contact row above it. No console errors, no external
  requests.
- `/about/`: title/canonical/OG/Twitter URLs on `/about/`, neutral
  description (no availability wording), `~/about $ whoami` kicker, one `h1`, unique
  ids, all local links 200, `/work/` redirects to `/about/`, no overflow at
  320–1440, no console errors; theme/rain sync with the hub both ways. Hero
  badge, its pulse CSS/keyframes, the status contact card and the hiring copy
  are removed; five contact cards remain (email, phone, GitHub, LinkedIn, X)
  with the new Gmail address, and the long address fits the card at 320px.
  `about/og.png` regenerated (no badge).
- `/writing/`: dark + calm eyes both render (bg `#040806` / `#edf1e8`), rain
  canvas paints (113 drops at 1280×800) and clears on toggle, `hub-theme` /
  `hub-rain` shared with the other pages, footer links to `../about/` and
  `rss.xml`, no overflow at 320–1440, no console errors, no external requests.
  Index: canonical + OG/Twitter meta, `link rel=alternate` for RSS, latest /
  queue blocks filled by the generator, one `h1`.
- Writing posts (published build): each of `leaving-hashroot`, `logwise`,
  `local-llms-at-2am`, `job-hunted-with-python` renders at 1440×900 and
  360×740 with no overflow; one `h1` per page; `og:type=article` +
  `article:published_time` (2026-12-31), canonical `…/writing/<slug>/`, no
  `noindex` / DRAFT banner; headings, code blocks (logwise 4, jobhunt 1 with
  a wide pipeline block that scrolls inside the panel, `tabindex="0"` +
  `aria-label`), the jobhunt pipe table and nested lists all render; no
  `[TODO]` markers left; 0 console errors, 0 external requests; every
  relative link 200 (`../`, `../../about/`, `../../resume.pdf`,
  `../../js/rain-handoff.js`, `../../js/rain.js`, `../../js/appearance.js`,
  `../rss.xml`); prev/next
  pager links resolve; `rss.xml` served as `text/xml` with 4 items, valid
  XML (minidom parse) and RFC-822 `pubDate`s. Index shows the `latest` card
  (leaving-hashroot), all four posts, no queue, "subscribe via rss" note.
  Rain runs on post pages with the shared `hub-rain` preference.
- Text contrast on `#040806`: footer copy 8.9:1, labels 6.0:1, links 8.5:1, nav
  labels 4.9:1, hint 4.8:1. On `#edf1e8` (calm eyes): footer copy 8.9:1, labels
  5.3:1, links 5.7:1, nav labels 4.7:1, hint 4.8:1, warn/alert text 6.1:1 /
  6.7:1.
- `/about/` (dark default like the hub; `hub-theme` / `hub-rain` shared with the
  hub both ways): no overflow at 1440, 1280, 1024, 768, 414, 360, 320; every
  control ≥44px tall; one `h1`, unique ids, no missing anchors; all local links
  200 (`../`, `../resume.pdf`, `../writing/`, `#main`); no console errors or
  failed requests; no runtime requests besides `about/rain.js`,
  `../js/rain-handoff.js`, `../js/appearance.js` and the favicon; rain
  toggle clears both canvases,
  `hub-theme` / `hub-rain` sync with the hub both ways; reduced motion parks
  rain (0 pixels on both canvases), disables its switch and stops the cursor
  blink. Downpour at 1440×900: all 221 drops stay alive (text never kills or
  blocks them), 43 text line obstacles, front canvas active with near drops
  and ~40 live splash droplets; 102 drops at 360×740; no overflow at 320
  after adding the front canvas. Speeds match vaxry.net's constants
  (crossing ~1.2 s at 1440×900). Contrast on dark `#040806` /
  `#0a1c13`: body 10.8 / 9.5:1, hint 5.7 / 5.0:1, links 11.3 / 9.9:1, button
  ink 10.3:1. On calm eyes `#edf1e8` / `#f9fbf5`: body 8.9 / 9.8:1, hint
  5.2 / 5.7:1, links 4.7 / 5.2:1, button ink 5.8:1. (Translucent panels blend
  over the same backgrounds, so the ratios hold.)
- `resume.pdf`: 1 page, letter, ~49 KB; title/author metadata set; `pdftotext`
  checked for the Lumea and HashRoot dates, no stale "Present", and the header
  shows `ebin.dev.mail@gmail.com` + `ebin-alex.github.io` (no old email or
  personal-domain link, no availability wording). Rebuilt from
  `~/Resume/resume_devops.tex` with `tectonic`; page image inspected.

## Not done (on purpose)

- No analytics, no cookies, no external fonts/CDNs, no images besides the
  favicon and OG cards. The whole hub is ~65 KB raw (~21 KB gzipped) + OG image.
- No blog engine beyond `tools/build-writing.js` — it is a zero-dependency
  generator, not a framework; no per-post OG cards, no sitemap, no TOC, no
  search (per choice).
- No toolbox strip or role caption added to the landing/about pages (not
  requested).
