# Judging, round 1

Branch `city-sim` at `993123e` (2026-12-05). Spec: `city/DESIGN.md`. Rules: `city/JUDGING.md`.

## Scores

| # | Judge | Score |
|---|---|---|
| 1 | Useless info | 5 |
| 2 | Tile layout | 5 |
| 3 | Do the models make sense | 4 |
| 4 | Visual appeal | 4 |
| 5 | AI slop | 6 |
| 6 | Consistency with DESIGN.md | 6 |
| 7 | Japanese | 5 |
| 8 | Phone, 30 seconds | 6 |
| 9 | Main dashboard | 7 |
| | **Mean** | **5.33** |

**Result: fail.** A pass needs every question at 7 or more and a mean of 8 or more. Only the main dashboard reaches 7.

## Verdicts

1. **Useless info (5).** The board shows the same energy two or three times: Total equals Simulated, Players equals You when you play alone, and You appears again under あなた. Five LED meters say nothing the numbers don't, and the laptop awnings still carry the banned grey English glosses. The hint "Each step lights a tile" is false on the concrete where you spawn.
2. **Tile layout (5).** The patches sit in sensible places on paper, but when you arrive the heat view is almost empty. The mid-block patches sit just below the busiest door and window-shopper band, and lit hexes spill over the metal frames. A tablet visitor lands with no tile in view, and a phone visitor's first walk lights nothing.
3. **Models (4).** Most props are to scale, but the people read as eyes (you and other players) and as see-through beetles or Venn diagrams (walkers). Cars drive through people on the Spadina crosswalk. The 510 can't be read in any judged view and waits mid-block with no platform. The lamps are anonymous grey dots.
4. **Visual appeal (4).** The tiles aren't the hero. On load the only patch is an unlit grey grate half under the panel, the phones bury it under the hint, and 45% of the laptop map is empty asphalt. The night is a beige haze, the heat view paints khaki hexes, and only the booth looks composed.
5. **AI slop (6).** The chrome is disciplined, but there are generator tells: the grey English glosses under the kanji, a footprints icon that reads as googly eyes, blurred amber smudges behind the docked panel, and log-scaled LED meters that pad the sidebar.
6. **Consistency (6).** The page is clearly built to the spec, but it breaks the no-gloss rule on every laptop and booth awning. Dela drops below its 18px floor on phones, tooltip numbers are in Gothic, and several sizes aren't on the type list.
7. **Japanese (5).** Where the Japanese is big it is set with care. Elsewhere the 20px Dela heads clog into blobs, and the awning kanji are 15–26px smudges. The shop words are Cantonese and traditional Chinese, so 餅家 reads as "mochi shop". Pressing Enter to confirm a kanji conversion closes the name field.
8. **Phone, 30 seconds (6).** Everything works on a phone, but the first ten seconds mislead. The hint promises tiles, the first tap lands on concrete and earns 0 mJ, and on many spawns the only patch is behind the hint.
9. **Main dashboard (7).** In the tile view the blue is gone and the page is one warm family. But the cluster canvas still paints counts, offline tiles and flash rings in the old kon blue, and the green-leaning greys sit slightly cold.

## How the findings were combined

- 69 findings came in. Duplicates were merged: the awning gloss (3 judges), the spawn point (3), the hint (2), the tooltip (4), the footprints icon (2), the awning kanji size (2), the booth's dead follow button (2), the あなた fallback (2), the tab title (2) and the street sign (2).
- A fix was dropped if it contradicts DESIGN.md or one of the user's binding decisions, or if it would take more than about 10 minutes.
- A fix that corrects a DESIGN.md line which itself breaks a spec principle or a binding decision was kept, and DESIGN.md is updated in the same change. Three cases:
  - The awning English line breaks Principle 3 and the no-gloss decision.
  - The hint "Each step lights a tile" is false under the patches-only decision.
  - `#live` Dot 14, the tooltip at 12px and the name plate at 11.5px are off the spec's own type list.
- There is one fixer per file, so the groups below can be applied in parallel. Two cross-file pairs share an agreed interface:
  - `Bots.totals(a, b, perHour, onStep)` in sim.js is called by `catchUp()` in app.js.
  - The `#my-sh` span in index.html is toggled by app.js behind a null guard.

## Accepted fixes, by file (most severe first)

### city/app.js

1. **Blocker** (Visual appeal, Tile layout, Phone). Spawn just short of the west corner patch. In `const me = {...}`, change `x: 60 + Math.random() * 10` to `x: 67.5 + Math.random() * 2.5`; y stays the same. This is still inside DESIGN.md's x 60–70. The 71–80 patch is then 1–3.5 m ahead: in view on laptop and tablet, and above the hint on phones.
2. **Major** (Useless info, AI slop, Consistency). Remove the English gloss under the awning kanji. In `drawShop()`, delete `if (!PHONE && !cam.rot) worldText(s.sign[0], s.x + s.w / 2, 0.7, 0.2, 'rgba(233,220,196,.6)', GOTHIC);`. Keep `s.sign[0]`, because CRATES and BUSY use it.
3. **Major** (Consistency, Japanese). Awning kanji are never below 18px and are centred on the awning.
   - In `kanji()`, portrait branch: set `step = 0.82` and the `uprightText` size to `0.7` (were 0.62 and 0.52).
   - Landscape branch: `worldText(s.sign[1], mid, 0.36, PHONE ? 0.7 : 0.62, col, DELA)`.
   - In `drawShop()`, replace `if (cam.s * 0.5 < 12) return;` with `if (cam.s * (cam.rot || PHONE ? 0.7 : 0.62) < 18) return;`.
   - Add the same guard as the first line of `neon()`, and in `frame()` change `if (night > 0 && cam.s * 0.5 >= 12) neon(night);` to `if (night > 0) neon(night);`.
4. **Major** (Tile layout, Useless info, AI slop, Consistency). Make the heat map show today's steps, and give the tooltip plain words.
   - `catchUp(tr)`: start with `heat.clear();`, then call `bots.totals(Math.max(realOfSim(T.day * S.DAY), tr - 1800), tr, null, (x, y) => { const [q, r] = S.hexAt(x, y), [cx, cy] = S.hexCenter(q, r); bump(q + ',' + r, cx, cy); })`.
   - `hover()`: ``tip.innerHTML = `<b>${n}</b> ${n === 1 ? 'step' : 'steps'} on this tile today`;`` and reset `tip.style.maxWidth = ''`. This drops the axial coordinates.
5. **Major** (Japanese). Make the name field IME-safe: ``el.myname?.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) e.target.blur(); });``
6. **Major** (Visual appeal). In the heat view, the street recedes. In `frame()`, replace `if (heatOn) drawHeat();` with `if (heatOn) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = 'rgba(4,6,12,.5)'; ctx.fillRect(0, 0, cv.width, cv.height); applyCam(); ctx.globalCompositeOperation = 'lighter'; drawHeat(); ctx.globalCompositeOperation = 'source-over'; }`. The ramp is unchanged.
7. **Major** (Visual appeal). Give each tile one unlit LED.
   - In `hexPattern()`, after `g.stroke();` add `g.beginPath(); g.arc(x, y, 0.045, 0, TAU); g.fillStyle = '#4A3912'; g.fill();`.
   - Add `ledPattern(col)`: the same canvas, transform and seven centres as hexPattern, on a transparent background, drawing only `arc(x, y, 0.05)` dots in `col`. Add `led: ledPattern(C.amber)` to `PAT`.
   - At the end of `nightLights(n)`: `ctx.globalAlpha = 0.35 * n; ctx.fillStyle = PAT.led; for (const r of PATCHES) if (r.x < V.x1 + 1 && r.x + r.w > V.x0 - 1) ctx.fillRect(r.x, r.y, r.w, r.h);`.
8. **Major** (AI slop). Draw a flat ground under the docked panel. Just before `requestAnimationFrame(frame);`, add `if (SB) { ctx.globalAlpha = 1; ctx.fillStyle = '#0B0E14'; ctx.fillRect(CW - SB, 0, SB, CH); }`. On phones SB is 0, so the sheet keeps its see-through glass.
9. **Major** (Models). Walkers' feet show only outside the body. In `person()`, wrap the foot fill in `ctx.save(); ctx.beginPath(); ctx.rect(x - 1, y - 1, 2, 2); ctx.ellipse(x, y, 0.15 * size, 0.26 * size, a, 0, TAU); ctx.clip('evenodd'); … ctx.restore();`. The spec's 0.15 × 0.26 body and alphas are kept. The judge's new body shape and arms were dropped (see below).
10. **Major** (Models). The westbound 510 passes through without stopping. In `frame()`, replace the `f2` line with ``const p2 = (((tr + 47) % S.CAR_CYCLE) + S.CAR_CYCLE) % S.CAR_CYCLE; if (p2 < 20) drawStreetcar(178 - 11 * p2, W.tracks[1], -1);``. This pairs with the sim.js `streetcar()` fix.
11. **Major** (Phone). Show a heat-view caption on touch. Declare `let tipT = 0;` beside `heatOn`. In the `#b-heat` onclick, if `heatOn && !matchMedia('(hover: hover)').matches`:
    - Put `#tip` at `left: 10px` and `top` = button top + 4, with `maxWidth` = button left − 24.
    - Set its text to "Brighter tiles were stepped on more today" and its opacity to 1.
    - Clear `tipT`, then set it to fade the caption after 2.5 s.
12. **Minor** (Useless info, AI slop). The 使いみち values no longer repeat the row name. In the `panel()` joules branch: ``txt = n >= 1 ? `${n.toFixed(n < 10 ? 1 : 0)}×` : `${p < 1 ? p.toFixed(2) : p.toFixed(1)}%`;``. The × is U+00D7, which is already in the subset's Latin-1 range.
13. **Minor** (Useless info). The "shared" count appears only once it happens. In `panel()`, add `const sh = document.getElementById('my-sh'); if (sh) sh.hidden = !T.me.shared;`.
14. **Minor** (Models, Visual appeal). Lamps read as lamps and light the sidewalk.
    - `drawLamps()`: set `hy = l.y - 1.25`. Draw a pole `arc(l.x, l.y, 0.1)`, an arm `fillRect(l.x - 0.03, hy, 0.06, 1.25)` and a head `roundRect(l.x - 0.12, hy - 0.3, 0.24, 0.6, 0.1)`, all in `C.lamp`. At night, add a bulb `roundRect(l.x - 0.07, hy - 0.2, 0.14, 0.4, 0.05)` in `C.neon` at 0.85·n. Set the vis margin to 3.
    - `nightLights()`: `drawImage(SPR.pool, l.x - 6, l.y - 1.25 - 6, 12, 12)`.
    - The arm reaches over the sidewalk, not the road. Principle 1 keeps the sidewalk the brightest band. The 6 m radius, .30 alpha and #6B7080 head are unchanged.
15. **Minor** (Models, Phone). The street sign hangs on a pole and never covers the tiles.
    - In `streetSign()`: `[px, py] = toScreen(79.6, 6.3)`. Draw a `C.lamp` pole dot of radius `max(2.5, 0.08·cam.s)`.
    - Place the plate at `sx = round(px) + (cam.rot ? -w - 8 : 8)`, `sy = round(py) + 8`. In portrait it hangs over the road, not the patch. Draw a 1px `rgba(236,230,217,.4)` stem from the pole to the plate.
    - Run the existing fade box test for every name tag in `others`, not only yours.
16. **Minor** (Visual appeal). Headlights stay below a lit tile. Set `bulb: warmSprite(0.45, false)`. In the car loop of `nightLights()`, set `ctx.globalAlpha = 0.5 * n` right after `ctx.save()`.
17. **Minor** (Consistency, Japanese). Name plates: `nameTag()` uses `500 13px` and `h = 22`. Your plate reads ``me.name ? `${me.name}（あなた）` : 'あなた'``.
18. **Minor** (Consistency, Phone). "+N mJ" pops:
    - `drawPops()`: `lineWidth = 6`, so 3px of outline shows.
    - `myStep()`: push `dx: me.foot ? 16 : -16`. Draw at `sx + (p.dx || 0)`.
    - Your tag uses `ctx.globalAlpha = 1 - me.walk` while you walk.
19. **Minor** (Japanese). `'● 一人'` becomes `'● 1人'`.
20. **Minor** (Phone). Landscape phones frame the shopfronts: ``const aimY = () => PHONE && !cam.rot ? 2.6 : me.y + (PHONE ? 1.5 : 2.4);``

### city/sim.js

1. **Major** (Japanese). The shop signs become Japanese words.
   - `SIGNS = [['Bakery','パン'],['Produce','青果'],['Herbs','漢方'],['Noodles','麺'],['Tea','茶'],['Pharmacy','薬局'],['Dumplings','餃子'],['Kitchenware','道具'],['Seafood','海鮮'],['Books','書店'],['Florist','花'],['Barber','理容']]`.
   - Then re-subset the fonts. Download DelaGothicOne-Regular.ttf and DotGothic16-Regular.ttf from google/fonts (`ofl/delagothicone`, `ofl/dotgothic16`) into a new empty folder outside the repo. Run `python fonts/subset.py <dela> <dot>`; fontTools and brotli are installed.
   - Check that it prints "page CJK the font lacks: none". Commit only the two woff2 files. No other group adds non-ASCII text, so the order doesn't matter.
2. **Major** (Tile layout). Add an `onStep` parameter: `totals(a, b, perHour, onStep)`. In the steps callback, add `onStep?.(x, y);`. The app.js `catchUp()` uses it.
3. **Major** (Models). The 510 runs at 40 km/h and stops at 137. In `streetcar()`, after `p`: `const a = p >= 88.66 ? p - 88.66 : p + 6.34; if (p >= 88.66 || p < 14) return a < 11.84 ? -40 + 11 * a : 90.25 + 11 * (a - 11.84) - 0.647 * (a - 11.84) ** 2; if (p < 34) return 137; if (p < 48) return 137 + 0.6 * (p - 34) ** 2; return null;`. The 14–34 s dwell and the rider timing are unchanged.
4. **Major** (Tile layout, in part). Only whole hexes count as tiles.
   - Add `export const hexInRect = (R, q, r) => { const [x, y] = hexCenter(q, r); return x - HEX / 2 >= R.x && x + HEX / 2 <= R.x + R.w && y - HR >= R.y && y + HR <= R.y + R.h; };`.
   - Change `onTiles` to `(W, x, y) => { const [q, r] = hexAt(x, y); return W.tiled.some(R => hexInRect(R, q, r)) && !(W.pits || []).some(R => inRect(R, x, y)); }`.
   - Lit hexes and heat hexes then never cross a frame.
5. **Minor** (Tile layout). Give the corner shops doors: `const side = s.door < 74 ? west : s.door > 104 ? east : null;`.
6. **Minor** (Tile layout). Move the far stop: `P2 = node(131, 17.5, 'stop', 1.6)`.
7. **Minor** (Tile layout). Keep trees clear of the patches.
   - Move the `W.trees`/`W.pits` lines after the mid-block loop, and keep each tree's `r` from its original x.
   - Then `for (const t of W.trees) for (const r of W.tiled) if (r.y < 6.5 && t.x + t.r > r.x && t.x - t.r < r.x + r.w && t.y - t.r < r.y + r.h) t.x = t.x < r.x + r.w / 2 ? r.x - t.r : r.x + r.w + t.r;`.
   - Compute `W.pits` after that.
8. **Minor** (Models). Crates in the default view. After `W.shops = shops;`, add `const near = shops.find(s => s.x <= 63 && s.x + s.w > 63); if (near) near.sign = SIGNS[1];`. The Tea shop at 62.2–68.8 becomes 青果.
9. **Minor** (Visual appeal). No two neighbouring awnings share a colour. Use `let aw = hash(81, k) < 0.72 ? Math.floor(hash(82, k) * 4) : -1; if (aw >= 0 && shops.length && shops[shops.length - 1].awning === aw) aw = (aw + 1) % 4;` and pass `awning: aw`.
10. **Minor** (Models). Walkers leaving the same spot don't start together. In `Bots.trip()`, right after the stop-start line: `for (let j = 0; j < i; j++) { const o = this.trip(j, e); if (o && o.from === from && Math.abs(o.start - start) < 1.5) start = o.start + 1.5; }`.
11. **Minor** (Useless info). Drop the `of` and `many` fields from `LOADS`; app.js no longer reads them.

### city/index.html

1. **Major** (Useless info, Phone). Change the `#hint` text to `Tap to walk onto the hex tiles.` It is one line on a 360px phone and no longer covers the patch.
2. **Major** (Consistency). Tooltip numbers in Dot: `#tip{…font-size:13px…}` and `#tip b{font-family:var(--dot);font-weight:400;font-size:15px;line-height:1;color:var(--amber)}`.
3. **Major** (AI slop, Phone). Make the footprints icon read as footprints. Replace the two ellipses and the toe group in `#b-heat` with `<g fill="currentColor" stroke="none"><ellipse cx="6.4" cy="7.4" rx="2.5" ry="3.5" transform="rotate(-8 6.4 7.4)"/><ellipse cx="6.9" cy="14" rx="1.9" ry="1.7"/><ellipse cx="13.6" cy="5.6" rx="2.5" ry="3.5" transform="rotate(8 13.6 5.6)"/><ellipse cx="13.1" cy="12.2" rx="1.9" ry="1.7"/></g>`. The preview is `review/jphone-18-heat-icon-proposal.png`.
4. **Minor** (Useless info, Consistency). Booth: add `body.screen #b-me{display:none}` and `body.screen .board .cell:first-child{grid-column:1 / -1}`.
5. **Minor** (Useless info). In `p.mine`, wrap the shared part: `<span id="my-sh" hidden title="Steps on a tile someone had just pressed. It was already down, so it counted once."> · <b id="my-shared" class="num">0</b> shared</span>`.
6. **Minor** (Consistency). Add `.mine #my-j{color:var(--you)}`.
7. **Minor** (Consistency). Change `#live` to `font-size:15px`.
8. **Minor** (Consistency, Japanese).
   - Merge the glass rules into `.glass,.chip,#myname{background:var(--glass);border:1px solid var(--line);border-radius:4px;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}`.
   - Delete the dead `body.night #sign` rule.
   - Set `<title>日本のタイル街 · Spadina &amp; Dundas</title>`.
9. **Minor** (AI slop). Fit the booth chips on one row: `.chips{gap:4px}`, `.chip{height:32px;padding:0 8px}`, `#b-reset{margin-left:auto}`.
10. **Minor** (Phone). Add `.tool,.chip,#panel{touch-action:manipulation}`.

### city/DESIGN.md

Bring the spec in line with the fixes above. None of these edits makes a new design decision.

1. Hint (line 71): change the text to "Tap to walk onto the hex tiles."
2. Awning text (line 112): delete the "English line (laptop only)" clause. Add: kanji are 0.62 m (0.7 m on phones), centred on the awning, and hidden when that would be under 18px. In line 85, drop "and the English line is dropped".
3. Type sizes:
   - `#live` (line 52): Dot 15.
   - Tooltip (line 73): 13px paper, with the count in Dot 15 amber, reading "N steps on this tile today". On touch, pressing 足跡 shows a 2.5 s caption.
   - Name plate (line 124): 13px. Yours reads Name（あなた）, or あなた with no name.
4. あなた line (line 57): the shared part appears once it is non-zero. 使いみち values read as "0.06%" below one, then "1.2×".
5. Tile face row: one unlit LED dot per tile, `--amber-dim`. At night the dots glow amber at .35·night. Under §Tiles, add that only whole hexes inside a patch count.
6. Lamps row: the arm and head reach 1.25 m over the sidewalk, and the night pool is centred under the head.
7. Heat view: it is seeded with today's simulated steps. The street dims by .5 and the ramp is drawn additively.
8. Camera: add a row "landscape phone | max(32, CH/17) | y 2.6". Change the spawn to x 67.5–70.
9. Panel: on laptops the canvas paints `--night` under the docked panel.
10. Street sign: on a pole at (79.6, 6.3). In portrait the plate hangs over the road.
11. Shop signs: the Japanese words used are パン 青果 漢方 麺 茶 薬局 餃子 道具 海鮮 書店 花 理容.

### dashboard/index.html

1. **Major.** Draw the cluster canvas in sumi, not kon. In `draw()`: `'#545F75'` → `'#5B554D'`, `'rgba(84,95,117,.55)'` → `'rgba(91,85,77,.55)'`, `'rgba(29,45,74,'` → `'rgba(34,31,27,'`.
2. **Minor.** In `intro()`, change the boxShadow from `rgba(29,45,74,.25)` to `rgba(34,31,27,.25)`. Change the header polygon's `stroke="#1D2D4A"` to `#221F1B`.
3. **Minor.** Warm the greys.
   - `:root`: `--paper:#EEEDE9; --paver:#D8D6D0; --joint:#BEBBB4; --hair:#CFCDC7`.
   - `.hexpaver.t1{fill:#D3D1CB}`, `.t2{fill:#DDDBD6}`; the `.route a` hover is `#E5E3DE` and the `.btn` hover is `#E8E6E1`.
   - `drawStatic()`: `#BCBEB8` → `#BEBBB4`; tones become `['#D8D6D0','#D3D1CB','#DDDBD6']`; plate edge `#9EA19B` → `#A09D96` in both places; gradient end `#ECEDE8` → `#EEEDE9`.
4. **Minor.** Add `.denko-head,.denko dt{position:relative;z-index:1}`, so the LED dot screen covers only the readouts.
5. **Minor.** Use one red. `radial('gRed', [[0,'#FFFFFF',1],[.18,'#F3C1B4',.95],[.45,'#D94A33',.5],[1,'#C73E2B',0]])` and `.spark.red{background:#D94A33;box-shadow:0 0 8px 2px rgba(217,74,51,.6)}`. Leave the LED's lit `#FF5A3C` unchanged.

## Dropped

| Finding | Judge | Why it was dropped |
|---|---|---|
| Delete the Total cell and the あなた `#my-j` value | Useless info | Contradicts DESIGN.md §Layout: the board is a 2×2 grid of Total, Simulated, Players and You, and the あなた line includes `#my-j`. |
| Make Total the hero number over a 3-across row | AI slop | Contradicts the same 2×2 board spec. |
| Remove the 使いみち LED dot meters | Useless info, AI slop | Contradicts DESIGN.md §Layout 4, which specifies an LED dot meter under each row. |
| Raise mid-block patches to y 1.45–4.6 | Tile layout | Changes the DESIGN.md §Tiles extent (y 1.9 to 4.6). |
| Join each Dundas mouth to its corner landing (y −5 to 1.8) | Tile layout | Changes the DESIGN.md §Tiles extent (y −5 to 0). |
| Draw patches as whole hexes (Path2D) | Tile layout, in part | More than 10 minutes across two files, and it clashes with the LED-dot tile pattern accepted this round. The whole-hex `onTiles` rule was kept. |
| New person figure: body 0.11 × 0.27, head 0.12 forward 0.04, arms | Models | Contradicts DESIGN.md §People (body 0.15 × 0.26, head r 0.105 forward 0.07). The feet clip was kept. |
| Signal at Dundas: cars queue and walkers wait | Models | More than 10 minutes: queueing in `cars()`, waits in `Bots.trip()`, a new `sAt()`, and edits to `advance`, `drawPeople` and `totals`. |
| Camera lead toward the nearest patch (`aimX`) | Visual appeal, in part | Changes the follow-me aim in DESIGN.md §Camera and swings the camera between patches. The spawn move alone puts the patch in view. |
| Blue night overlay, pool .36 and radius 4.5 m | Visual appeal, in part | Contradicts DESIGN.md (overlay `rgba(4,6,12,.55·night)`, pool .30 and 6 m). The move of the pool onto the sidewalk was kept, in the lamp fix. |
| Laptop scale CH/14 and aim me.y + 1.6 | Visual appeal | Contradicts the DESIGN.md §Camera laptop values (`CH/17`, `me.y + 2.4`). |
| Darker zebra, curb and lane paint | Visual appeal | Contradicts the DESIGN.md street colour table. |
| Dela 28px daypart, 24px section heads | Japanese | Contradicts DESIGN.md §Type (Dela 20 for these). |
| Every Dot number at 16 or 32px | Japanese | Contradicts the DESIGN.md §Type Dot sizes (28, 26, 17, 15 and 16). |
| Keep the hint until a step lights a tile | Phone, in part | Contradicts DESIGN.md line 72 ("fades out after the first tap or key press"). The new hint text was kept. |
| Rename "Our ESP32 + WiFi" and "Phone charge" | AI slop | Out of date: that ESP32 row is gone since `993123e`. The "charge … charge" repeat is fixed by the value-format change. |

**Dropped: 13 findings in full (one of them out of date) and 4 in part.**

## For the user to decide (spec changes the judges asked for)

These were dropped only because they change DESIGN.md. Several judges raised them, so they will come back in round 2 unless the spec changes:

- **The board repeats itself.** Total equals Simulated, and Players equals You when solo. Options: keep the 2×2 board, or lead with one number.
- **LED meters under 使いみち.** They are log-scaled and mostly unlit. Options: keep them, rescale them, or remove them.
- **The people figures read as eyes and beetles.** This is the Models judge's only blocker. Allow new body, head and arm dimensions?
- **Patch extents.** Move the mid-block patches to y 1.45–4.6 to catch the door thresholds, and join each Dundas mouth to its landing in one L.
- **Type sizes.** DotGothic16 is sharp only at 16 and 32px, and Dela at 20px clogs (朝 夜 番付 操作).
- **Laptop framing and night tint.** The scale would go to CH/14, the aim to me.y + 1.6, and the night overlay to a bluer tint. Darker curb and zebra paint would make the patch edging the brightest line.
- **A traffic signal at Dundas,** so cars stop for walkers. This is a larger piece of work.
