# Night-market rebuild: plan and acceptance checklist

Spec: `city/DESIGN.md`. Every change below implements a section of it.
Working copy: `C:\Users\Aaron\Documents\GitHub\low-poly-horse\nihon-tairu\.claude\worktrees\city-sim\city`, branch `city-sim`.
The last good version is commit `dd44ba2`.

## Build: three agents, each owning separate files (never edit another agent's files)

### A. UI: owns `index.html` only

Rewrite the markup and CSS to DESIGN.md §Tokens, §Type and §Layout. Keep the `@font-face` rules, the meta tags and `<script type="module" src="app.js">`.

**ID contract** (app.js depends on these exact IDs; do not add or rename others):
- `#map`
- `#sign`
- `#tools` containing `#b-me`, `#b-in`, `#b-out` and `#b-heat` (all with `aria-pressed` where they toggle)
- `#hint`
- `#tip`
- `#panel`, containing:
  - `#b-panel` (handle, `aria-expanded`)
  - head: `#clock`, `#daypart`, `#live`
  - board: `#v-all`, `#v-bot`, `#v-ppl`, `#v-me`, `#v-now`
  - `#myname`, `#my-steps`, `#my-j`, `#my-shared`
  - `#loads` (rows built by app.js)
  - `#lb` (an `<ol>`)
  - `#hostsec` (hidden) holding the `[data-speed]` chips (60, 300, 900) and `#b-reset`
  - `#joinsec` (hidden) holding `#qr` (an `<img>`) and `#joinurl`

**Classes app.js uses:**
- `body.screen`, `#panel.open`, `#live.off`, `.lb li.me`, `.lb li.empty`
- Load rows: `.load` holding `.row` (`span.name`, `b.val`) and `.meter` (`b` with `style="width:%"`); `.load.scale` marks the streetlight row.
- `.float` is not needed: the floating "+mJ" text is drawn on the canvas.

**Tool icons** are inline SVG, 20px, `stroke:currentColor`, `fill:none`, stroke-width 1.6:
- crosshair: circle r 6, four 3px ticks, centre dot
- plus
- minus
- footprints: two foot shapes, each an ellipse plus 3 toe dots, offset diagonally

**Remove:**
- The old `.ekimei` station board, `.denko` board, hanko buttons, `#b-rec`, `.kiroku` drawer and spine, `#chart`, `.axis`, `#swatch`, `#k-me`.
- The 時間 and 正直 sections and the English glosses.

**Meter dots:** an LED dot meter, not a solid bar.
- Track: `radial-gradient(circle, var(--amber-dim) 1.6px, transparent 1.8px) 0 0/6px 6px`.
- Fill `b`: the same gradient with `var(--amber)`.

**Phone sheet (≤900px):**
- `transform: translateY(calc(100% - var(--peek)))` when closed, `none` when `.open`.
- `--peek: calc(104px + env(safe-area-inset-bottom,0px))`.
- Transition `transform .32s cubic-bezier(.2,.8,.2,1)`; none under `prefers-reduced-motion`.

### B. Canvas, camera and panel wiring: owns `app.js` only

Implement DESIGN.md §The street, §People, §Tile light, §Camera, plus the panel bindings for the ID contract above.
- **Colour table `C`:** replace it with DESIGN.md values. Draw every element listed there, including:
  - the building shadow band
  - neon awning kanji at night
  - door spill ellipses
  - produce crates outside shops whose `sign[0]` is Produce, Herbs, Seafood or Bakery
  - car headlights
  - streetcar windows at night
- **Glow sprites:** one offscreen canvas per colour, built once: a 128px hex fill plus a radial halo. Draw them with `globalCompositeOperation='lighter'`. Never use per-tile `shadowBlur`.
- **`person()`:** to spec, with three styles: simulated, other player, you. Others are drawn in `--white` whatever the server colour. Pulse your ring until the first tap (`me.tapped`).
- **Your steps:** core flash, expanding ring, 2600 ms trail, floating "+N mJ" (Dot font) and `navigator.vibrate?.(6)`.
- **Camera:**
  - Values from DESIGN.md §Camera. Compute `SB` (panel width on laptops) and `PB` (sheet peek on phones); the camera centre is `((CW-SB)/2, (CH-PB)/2)`.
  - Follow on by default.
  - Spawn at x 60–70, y 1.5–4.3.
- **`walkable`** excludes `W.pits` (sim.js exports it; guard with `W.pits || []`).
- **Phone sheet:**
  - `#b-panel`, a tap on the head row or a tap on the board toggles `#panel.open` (and `aria-expanded`).
  - A tap on the map (one that isn't a drag) closes it.
  - On laptops `SB = #panel.offsetWidth`.
- **Panel:**
  - Board values (Total = bot + people).
  - The "You" line.
  - Load rows; the streetlight row gets the `.scale` class.
  - Top 5 in 番付, your row `.me`.
  - Live: `● N人`, or `● 接続中` with `.off`.
- **Remove** the chart code, the swatch, `#k-me` and `#b-rec`.
- **Name tag:** your own reads `Name（あなた）`; the plate style is in DESIGN.md.
- **Street sign Chinese:** gothic bold 12px, not Dela.
- **Phone awnings:** vertical kanji, no English line. This already exists in `drawShop`; keep it.
- **`?screen`:**
  - Connect with `hello {..., watch:true}`.
  - Don't draw or move "me", don't send `pos` or `step`, hide the hint.
  - Use the booth camera.
  - Show `#joinsec` with the QR and `#hostsec`.
- Keep the network protocol, `catchUp`/`advance`, the lockout dedupe, and `window.cityTest` (add `setClock` and `get clock`).

### B, additions

- **Ground:**
  - Draw concrete slabs (DESIGN.md §Tiles only on the main routes) on `W.sidewalk` and `W.dundasWalks`.
  - Draw the hex pattern only on the `W.tiled` patches, each framed with the 0.08 m edging.
  - Tree pits are drawn on top.
- **Walkers:**
  - Draw them with `bots.pos(t, s)` when it exists, falling back to `S.pointAt(t.path, s, t.lane)`.
  - Use `t.stride` (fallback `S.STRIDE`) for the foot swing.
- **Brand:**
  - The sign reads 日本のタイル街.
  - The `<title>` reads `日本のタイル 街 · Spadina & Dundas`.
  - This is A's markup; B only touches canvas text.

### C. World, server and fonts: owns `sim.js`, `server.mjs`, `fonts/`

C must also do the two DESIGN.md sections **Tiles only where they make sense** and **Simulated walkers: more random**:

- `W.tiled` becomes the patches.
- Add per-trip `stride`, `foot`, `v` and the lane mix.
- Add `bots.pos(t, s)` with the wander; `steps()` uses the same path, stride and jitter.
- Keep `bots.totals()` fast: under 80 ms for a 30-minute catch-up.
- Report three numbers:
  - the share of bot steps that land on tiles (expect about 20–40% with patches)
  - the number of distinct tiles pressed in 10 minutes
  - a spread check: no single tile gets more than 3% of presses

### D. Main dashboard: owns `dashboard/index.html` only

- The user says the blue (navy) stands out too much against the white.
- Make the smallest CSS-only change that turns the page into one colour family: navy only for thin text and lines, no large navy fills.
- Don't touch JS logic, the data parsing or the layout structure.
- Before and after screenshots:
  - start the mock: `python tools/mock_tile.py dashboard 8766` from the repo root
  - open `http://127.0.0.1:8766/index.html?demo=1` at 1440×900
  - save the shots to `city/review/dash-before.png` and `city/review/dash-after.png`
  - stop the mock when done


**sim.js:**
- Add `W.pits`: `{x: t.x-0.7, y: t.y-0.6, w: 1.4, h: 1.2}` for each tree.
- `onTiles(W,x,y)` returns false inside a pit.
- Cap the simulated walkers' lane offset so they don't walk through pits: on sidewalk segments, `|lane| <= 1.6`.
- Check the Dundas walks and crosswalks still work.

**server.mjs:**
- Default names: one street name plus a number, e.g. `Baldwin 07`, from Baldwin, Huron, Cecil, Augusta, Nassau, Grange, Phoebe, Kensington.
- Update the regex that recognises auto-names (around line 74) to match.
- `hello {watch:true}`: no player record, not in `players`, not counted in `online`. Still send the welcome (with the clock and seed), state, steps and clock.
- Ignore `pos` and `step` from watchers.
- Keep the PALETTE.

**test-client.mjs:**
- Must still pass.
- Add a watcher client and check it is not counted.

**fonts/subset.py:**
- Collects every non-ASCII character from `index.html`, `app.js` and `sim.js`.
- Adds ASCII, Latin-1, kana (3040–30FF), CJK punctuation (3000–303F), full-width forms (FF00–FFEF), `・` and `●`.
- Subsets both fonts to WOFF2 in `fonts/`.
- Usage: `python fonts/subset.py <DelaGothicOne-Regular.ttf> <DotGothic16-Regular.ttf>`.
- Sources: `C:\Users\Aaron\.claude\jobs\86d22a24\tmp\fonts-src\dela\DelaGothicOne-Regular.ttf` and `...\fonts-src\dot\DotGothic16-Regular.ttf`.
- Run it **after** A and B finish (the integrate step does this).

### Integrate (after A, B and C)

1. `node --check app.js sim.js server.mjs`.
2. Run the subset script.
3. Import sim.js in Node: build the world, run a bot totals smoke test, and confirm no step lands in a pit.
4. Grep `app.js` for every `$('#…')` and `getElementById` and confirm each ID exists in `index.html`.

## Acceptance checklist (reviewers judge against this)

**1. No console errors** in any of these states:
- laptop day, laptop night, laptop heat (1440×900)
- phone day, phone night, phone sheet open (390×844)
- booth (1920×1080 `?screen=1`)
- small phone (360×740)
- tablet (768×1024)

**2. Layout:** no two overlays overlap (sign, tools, hint, panel and sheet, tooltip). The map shows through everywhere except the panel.

**3. Design rules (DESIGN.md §Principles):**
- Nothing is brighter than a lit tile.
- Every box is the same glass style.
- Every number is in Dot.
- `--you` is used only for you.
- No Japanese-plus-English gloss pairs.
- No font fallback: every Japanese glyph renders in Dela or Dot, except the street sign's Chinese, which is gothic by design.

**4. Map:**
- Hex tiles are clearly visible at the default zoom: at least 16px across on a phone, 24px on a laptop.
- Tree pits are not tiles.
- People read as people (body, head forward, feet).
- Trees are one scalloped shape.
- At night: lamp pools, neon kanji and door spill.

**5. Feel:**
- Tapping the sidewalk on a phone walks you there.
- Each of your steps flashes vermilion, leaves a trail, and floats "+N mJ".
- The sheet opens and closes, and a map tap closes it.
- Heat, zoom and follow all work.

**6. Multiplayer:**
- Two tabs see each other.
- The booth (`?screen=1`) is not a player and is not counted.
- `node test-client.mjs` passes.
