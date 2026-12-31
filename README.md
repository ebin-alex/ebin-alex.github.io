# ebinalex-home — the rack

The one-screen home page at **https://ebin-alex.github.io/**: the name
`ebin.alex` drawn as **2,000 LEDs — one per server in the fleet** — breathing,
drifting, alerting, and healing itself. No frameworks, no build step, no
runtime network requests.

```
index.html            one screen: nav, wordmark fallback SVG, rack canvas, rain + rain-front canvases, switch footer
css/style.css         all styles (dark + "calm eyes" light theme, responsive, reduced-motion)
js/pixel-font.js      hand-drawn 9-row pixel font + `ebin.alex` wordmark geometry
js/rack.js            the Rack: 2,000-LED simulation, alerts, playbook sweeps, hover glow/ripple
js/rain.js            pixel rain: wind, layers, collision with the wordmark's lit glyph cells, beads and letter drips
js/appearance.js      footer switches: ☂ rain on/off, ☾ calm eyes (light theme) — shared by all three pages
tools/inline-svg.js   inlines pixel-font SVG paths into index.html
assets/favicon.svg    static green-LED favicon (rack.js swaps in a live PNG)
assets/og.png         1200x630 social card (screenshot of the live page)
about/                /about/: short personal page (projects, GitHub, brief experience), its heavy-rain rain.js + og.png
work/index.html       tiny redirect: /work/ -> /about/ (keeps the old URL alive)
writing/              placeholder writing index (notes from the night shift), themed + rain like the hub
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
| **Rain** | Pixel rain on a low-res canvas *behind* the page (2–4 CSS px per rain pixel): angled streaks blow in from the top and right and gust across the screen. **The wordmark's lit glyph cells are the collision surface** — `js/rain.js` rebuilds the same cell grid as `PIXEL_FONT.layout('ebin.alex', 2)` × 4 plus the cursor (58×9 base cells, 78 row rects, 67 bottom lips) from `[data-rain-letters]` on `.stack`. Nothing is cleared out of the rain: drops pass through the gaps between letters and letter counters, and only hide behind opaque LED blocks (no rectangle hole, no upstream shadow). A hit on a letter splashes on the front canvas and can start a **bead that runs down the face of the stroke** and drips off its bottom edge; bottom lips also form and let go of the occasional drip on their own (up to 14 beads at once). Beads, splashes and drips are drawn on `#rain-front` (z-index 2, above the rack, `pointer-events: none`) so they're visible over the LEDs. `[data-rain-obstacle]` solid blocks still work as before for anything that wants one. `☂ rain on/off` in the footer toggles it (clears both canvases); the choice is remembered. |
| **Calm eyes** | `☾ calm eyes` switches to the light theme: paper background, dark-green ink LEDs (separate LED ramps in `js/rack.js`), soft grey-green rain, darker footer links. `☀` in the footer switches back. Choice is remembered in `localStorage` (`hub-theme`), applied before first paint, and shared with `/about/` and `/writing/`. |
| **Reduced motion** | With `prefers-reduced-motion: reduce` the rack canvas never starts (static SVG wordmark, solid pixels) and the rain stays parked with its switch disabled; the light/dark switch still works. |
| **No JS** | The pre-inlined SVG wordmark, nav pixel links and switches are real HTML; only the simulation, rain and switches need JS (the footer switch row is hidden by `<noscript>`). |

Rendering: a low-res 2D canvas (one LED = one pixel, or a 2×2 dot with a dark
corner on screens where LEDs are ≥ 2.6 CSS px → dot-matrix look). On narrow
screens it drops to solid 1-pixel LEDs so the wordmark stays crisp. The canvas
is `image-rendering: pixelated` and scaled by CSS. The loop only runs while the
tab is visible, and steps at a fixed 60 Hz.

Layering: the scene background lives on `body`; the rain canvas is fixed at
`z-index: 0`; `.rack` sits at `z-index: 1`; the front rain canvas (`#rain-front`,
letter beads/drips/splashes) at `z-index: 2`; the footer switches at
`z-index: 3`. `.rack` is transparent and `.stack` carries `data-rain-letters`
(not `data-rain-obstacle`), so there is no cleared rectangle — rain is only
hidden where the rack canvas paints an opaque LED glyph.

## Edit the easy things

- **Nav links / footer switches** → `index.html` (plain `<a href>`s and the
  `#rain-toggle` / `#theme-toggle` buttons). Keep the `#rain-toggle`,
  `#theme-toggle` ids and `.amb-*` classes — `js/appearance.js` drives them.
  The landing page holds only nav + wordmark + the two switches; contact
  details live on `/about/`.
- **Pacing** → `nextAlertAt`, `nextSweepAt`, the `alerts.length < 3` cap and
  `startSweep()` speed in `js/rack.js`.
- **Colours** → `--led*`, `--warn`, `--alert`, `--bg*` in `css/style.css` and
  the three `ramp([...])` tables in `js/rack.js` (keep them roughly in sync).
  The light theme is the `:root[data-theme="light"]` block in `css/style.css`
  plus the `*_LIGHT` `ramp([...])` tables in `js/rack.js`.
- **Rain** → `js/rain.js`. Colours come from `--rain-dim/mid/bright/highlight`
  (dark + light blocks in `css/style.css`). Density is `dropCount()` (clamped
  45–320, one drop per 9,000 px²), pixel size is `pixelSize()` (2–6 CSS px),
  wind/gust is in `step()`. Letter collision comes from `measureLetters()`
  reading `PIXEL_FONT` + `[data-rain-letters]`; `MAX_LETTER_BEADS` (14),
  the 0.26–0.81 s lip-drip timer and the 0.38 bead-on-hit chance in
  `splash()` tune how much the letters drip. A solid block that rain should
  splash on can still use `data-rain-obstacle`. Turn rain off by default by
  changing `data-rain="on"` to `data-rain="off"` on `<html>` (or remove the
  `#rain-canvas` / `#rain-front` elements, their CSS and the `js/rain.js`
  script tag).
- **Switches / remembered choices** → `js/appearance.js`; `localStorage` keys
  are `hub-theme` (`dark` | `light`) and `hub-rain` (`on` | `off`). The inline
  script in `<head>` of `index.html` (and `/about/`, `/writing/`) applies them
  before first paint, so the three pages stay in sync both ways.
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
  an `● open to work` badge, two featured projects (`logwise`, the IEEE ICSSAS
  2025 paper), four more GitHub repos, the two jobs in three lines each (the
  Lumea line mentions working/learning **OTG, On the Go**), and six contact
  cards — email, phone (`tel:+918848934956`), GitHub, LinkedIn, X and a status
  card repeating `open to work`.
- `about/rain.js` is a fork of the hub's rain for a **heavy downpour** in the
  spirit of vaxry.net (the hub keeps its calmer `js/rain.js` untouched). One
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

  Edit the `.tex` when the facts change, then recompile and copy. The older
  `~/Resume/*.tex` job-hunt variants still list HashRoot as current and were
  left untouched. PDF title/author metadata are set in the `.tex`.
- The earlier cinematic trial portfolio (copied from `~/Projects/portfolio`) was
  removed from the page long ago; that source directory is still on disk
  untouched.
- `writing/` is an honest placeholder: `notes from the night shift` with a
  queue of four drafted titles. It shares the hub's look: dark by default,
  `calm eyes` light theme tokens, the same `hub-theme` / `hub-rain` pre-paint
  script, a fixed `#rain-canvas` with `../js/rain.js` (plain rain — no letters
  or obstacles on this page), and the `☂ rain on/off` · `☾ calm eyes` switches
  driven by `../js/appearance.js`. Replace `writing/index.html` with real posts
  (and add an RSS/Atom feed) when they exist.

## Deploy

**Live at https://ebin-alex.github.io/** — GitHub Pages, public repo
`ebin-alex/ebin-alex.github.io`, branch `main`, root source. Free hosting,
free HTTPS, ~1 min rebuild after each push.

Update the live site:

```bash
git add -A && git commit -m "what changed" && git push
```

Moving to a real domain later (e.g. ebinalex.tech): point the domain's DNS at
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
pages. Regenerate after nav/hero changes:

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
- Fleet = 2,000 LEDs asserted by `tools/inline-svg.js`; alerts appear, promote
  amber → red and update title/favicon; click dispatches a sweep and clears
  them; hover glow + ripple verified via real (CDP) and synthetic pointer
  events. The terminal, footer contact lines, skip link and footer status line
  are gone (rev 2026.12.31); the landing page is nav + wordmark + switches.
- `prefers-reduced-motion: reduce` keeps the static SVG, stops the loop, ignores
  clicks; turning reduced motion off starts the rack again. Verified on `/`,
  `/about/` and `/writing/`: both rain canvases empty, rain switch disabled.
- Rain (hub, rev 2026.12.31): `RAIN.status()` reports 78 letter rects,
  67 bottom lips, 0 solid obstacles; up to 14 letter beads at once and live
  `#rain-front` pixels while back-canvas drops stay alive (no cleared box, no
  upstream shadow); switching to calm eyes swaps the palette
  (`#d9e3da…#3d7a5c`); rain off clears **both** canvases and stops the loop.
  No console errors, no external requests.
- `/about/`: title/canonical/OG/Twitter URLs on `/about/`, `~/about $ whoami`
  kicker, one `h1`, unique ids, all local links 200, `/work/` redirects to
  `/about/`, no overflow at 320–1440, no console errors; theme/rain sync with
  the hub both ways. `about/og.png` regenerated.
- `/writing/`: dark + calm eyes both render (bg `#040806` / `#edf1e8`), rain
  canvas paints and clears on toggle, `hub-theme` / `hub-rain` shared with the
  other pages, footer links to `../about/`, no overflow at 320–1440, no console
  errors, no external requests.
- Text contrast on `#040806`: footer copy 8.9:1, labels 6.0:1, links 8.5:1, nav
  labels 4.9:1, hint 4.8:1. On `#edf1e8` (calm eyes): footer copy 8.9:1, labels
  5.3:1, links 5.7:1, nav labels 4.7:1, hint 4.8:1, warn/alert text 6.1:1 /
  6.7:1.
- `/about/` (dark default like the hub; `hub-theme` / `hub-rain` shared with the
  hub both ways): no overflow at 1440, 1280, 1024, 768, 414, 360, 320; every
  control ≥44px tall; one `h1`, unique ids, no missing anchors; all local links
  200 (`../`, `../resume.pdf`, `../writing/`, `#main`); no console errors or
  failed requests; no runtime requests besides `about/rain.js`,
  `js/appearance.js` and the favicon; rain toggle clears both canvases,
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
- `resume.pdf`: 1 page, letter, ~48 KB; title/author metadata set; `pdftotext`
  checked for the Lumea and HashRoot dates and no stale "Present".

## Not done (on purpose)

- No analytics, no cookies, no external fonts/CDNs, no images besides the
  favicon and OG cards. The whole hub is ~65 KB raw (~21 KB gzipped) + OG image.
- No blog engine yet — `writing/` is a placeholder.
- No toolbox strip or role caption added to the landing/about pages (not
  requested); the hub meta description still says "Linux systems administrator".
