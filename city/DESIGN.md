# 日本のタイル街: design spec (night market)

> **Current override (user, 2026-12-05): locked to daytime with a light theme.** `nightness()` returns 0, the clock starts at 11:00 and runs in real time, the UI tokens are light (dark ink on light glass, darker amber numerals) and the street palette is daylight. The night-market rules below still describe the night code, which is kept but switched off (`LIGHT` in app.js).

The project is Nihon no Tairu (日本のタイル); this page is its street, 日本のタイル街.

The city sim is one block of Spadina Avenue's west sidewalk at Dundas, seen from above, close enough to see each hex tile.
Every footstep lights the tile under the foot. This file is the single source for how the page looks and behaves.
Build to it and judge against it: if the page and this file disagree, one of them is wrong.

## Principles

1. **The tiles are the hero.** Nothing on screen is brighter than a lit tile. The sidewalk is the brightest band of the unlit street.
2. **One of each.** One panel style, one numeral font (Dot), one accent colour for *you* (vermilion), one glow hue (amber).
3. **One language per element.** Display text is Japanese only: the sign, the section heads, the shop signs and the time-of-day kanji. Functional text is English only: labels, rows, buttons and the hint. No element carries both, and nothing has a small grey English gloss under a Japanese word.
4. **Few floating pieces.** The map holds four pieces: the sign, the tools, the hint and the tooltip. Everything else lives in the panel.
5. **Night market.** The street is a dim, dusky scene that grows darker at night while lamps, shop signs and lit tiles glow. The UI is always dark.

## Tokens

| Token | Value | Use |
|---|---|---|
| `--night` | `#0B0E14` | page background, deepest surface |
| `--glass` | `rgba(10,12,18,.88)` + `backdrop-filter:blur(6px)` | every panel and button |
| `--line` | `rgba(236,230,217,.10)` | every border and divider, 1px |
| `--paper` | `#ECE6D9` | primary text, other players |
| `--mute` | `#8F8B83` | secondary text, labels |
| `--amber` | `#F4B52A` | all numbers, simulated walkers' tiles, glow, pressed state |
| `--amber-dim` | `#4A3912` | unlit LED dots, meter track |
| `--you` | `#F05A36` | you: your figure, tiles, number, name, rank row. Nothing else. |
| `--white` | `#F6F1E6` | other real players' figures and tiles |

- **Radius:** 4px on panels, inputs and buttons; 0 on the docked panel.
- **No drop shadows** on UI. The only glows are on the canvas.

**Type.** Three faces. Each face is listed with its sizes, and no other sizes are used.

| Face | Family | Sizes and uses |
|---|---|---|
| **Dela** | Dela Gothic One, self-hosted | blade sign 28px (22px on phones), section heads 20px, awning kanji on the canvas. Never below 18px on screen. |
| **Dot** | DotGothic16, self-hosted | every number: clock 28px, board 26px (17px on phones), row values, `#live` and the tooltip count 15px, floating "+28 mJ" 16px. Also the hint, 15px. |
| **Gothic** | system Japanese gothic stack | English text: 13px body, 11px labels in sentence case with no wide tracking; names 13–14px. |

Fonts are subset to the characters the page uses. Re-run `python fonts/subset.py <dela.ttf> <dot.ttf>` after adding any Japanese text.

## Layout

### Laptop (≥ 901px wide)

- `#map` fills the viewport.
- **Panel `#panel`:** docked right, `top:0; bottom:0; width:360px`, glass, `border-left:1px solid var(--line)`. It scrolls inside if needed.
  On laptops the canvas paints `--night` under the docked panel, so the glass sits on a flat ground. Order:
  1. **Head row:**
     - `#clock` (Dot 28 amber) and `#daypart` (Dela 20 paper: 朝 昼 夕 夜).
     - `#live`, Dot 15: amber `● 3人`, or mute `● 接続中` while connecting.
     - "Spadina & Dundas" (11 mute), right-aligned.
  2. **Board:** a 2×2 grid of cells: Total `#v-all`, Simulated `#v-bot`, Players `#v-ppl`, You `#v-me`.
     - Each cell has an 11px mute English label and a Dot 26 value. The value is amber; You is `--you`.
     - Below the grid: "Right now" (11 mute) and `#v-now` (Dot 15 amber, watts).
  3. **あなた:** the name input `#myname` (glass, 14px paper), then one line: `#my-steps` steps · `#my-j` · `#my-shared` shared, with the numbers in Dot. The shared part appears once it is non-zero.
  4. **使いみち:** first line "Today's total could run:" (13 paper), then `#loads` rows.
     - Each row: name (13 paper) and value (Dot 15 amber, right).
     - A value reads as a percentage below one ("0.06%"), then as N× ("1.2×").
     - Under each row, an LED dot meter: amber dots on `--amber-dim` dots, 5px tall.
     - The streetlight row is for scale: its value and dots are `--paper`, at 60% opacity.
  5. **番付:** top 5 rows: rank (Dot mute), name (13 paper), value (Dot 15 amber). Your row's name is `--you`.
  6. **操作** `#hostsec`, hidden unless `?host` or `?screen`: speed chips `[data-speed]` and `#b-reset`.
  7. **参加** `#joinsec`, shown only with `?screen`, placed after the head row: QR `#qr` on a 132px paper square, "Scan to walk this block" (13 paper), and `#joinurl` (11 mute).
- **Sign `#sign`:** top-left 16px. A vertical blade sign (縦書き) reading 日本のタイル街, Dela 28 paper on glass.
  - Framed with a 1px amber line inset 3px, like a Chinatown blade sign. Padding 10px 8px.
  - At night its text gets a soft amber text-shadow.
- **Tools `#tools`:** a column of four 44px glass buttons at the map area's bottom-right (`right: 360 + 14px; bottom: 16px`).
  - Inline SVG icons, 20px, `stroke: currentColor`: `#b-me` crosshair (follow me), `#b-in` plus, `#b-out` minus, `#b-heat` footprints (足跡).
  - Each has an `aria-label` and `title`. Pressed state: amber icon and an amber 1px border.
- **Hint `#hint`:** an LED line, top-centre of the map area. Glass, Dot 15 amber: "Tap to walk onto the hex tiles."
  - It fades out after the first tap or key press.
- **Tooltip `#tip`:** glass, 13px paper; shows on hover over a tile and reads "N steps on this tile today", with the count in Dot 15 amber.
  - On touch, pressing 足跡 shows a 2.5 s caption in `#tip`.

### Phone and tablet (≤ 900px wide)

- `#panel` becomes a bottom sheet: `left:0; right:0; bottom:0`, radius 10px on the top corners, glass.
  - Collapsed, it shows only a grab handle `#b-panel` (a 36×4 line), the head row and the board: about 104px plus the safe area.
  - The board is one row of four cells: You, Players, Simulated, Total, with Dot 17 values.
  - Tapping the handle, the head row or the board toggles `.open`, which expands the sheet to 72dvh. Tapping the map closes it.
- `#sign`: top-left 10px, Dela 22.
- `#tools`: right 10px, bottom = sheet peek + 12px.
- `#hint`: above the sheet, `left:10px; right:64px`.
- In portrait the street runs top to bottom: the canvas is turned 90°, shops on the right.
  - Awning kanji are set vertically, each character upright.

### Booth (`?screen=1`)

- Laptop layout. `#joinsec` is shown and `#hint` hidden; it never draws a "you" figure or name tag.
- It connects with `hello {watch:true}`: the server does not add a player and does not count the booth in the 人 total.
- The camera is wider (`CH/28`) and centred on the corner (88, 8), so the crossing, both car lanes and the 510 platform show.

## The street (canvas)

Base colours are the daytime state. At night an overlay deepens them (`rgba(4,6,12,.55·night)`) and the lights draw additively on top.

| Thing | Colour / rule |
|---|---|
| ground beyond the map | `#151820` |
| roofs | `#232833 #272C38 #2B303C #20252F #2E3440`; parapet `#191C24`; rooftop unit `#3A404D`, stroke `#12151B` |
| building shadow on the sidewalk | a gradient band from y 0 to 0.9: `rgba(0,0,0,.28)` → 0 |
| sidewalk tile face / grout | `#3A404C` / `#262A33`; face edge highlight `rgba(255,255,255,.05)`; one unlit LED dot per tile in `--amber-dim`, which glows amber at `.35·night` at night |
| curb | `#545B68` |
| road, bike lane | `#1C2028`; lane dashes, bike line and bike glyph `#4C525D` (no green) |
| zebra crossings | `#4F5663` |
| median / rails / ties | `#23272F` / `#555B66` / `#2E333C` |
| platform | `#2E333D`, tactile edge `#8A6A1E` |
| tree pit | `#2A2620`, grate lines `#1E1B17`; never tiled, never walked |
| tree canopy | one 14-lobe scalloped outline (lobe radius varied 0.86–1.0 by hash), body `#2C3B2E` at .92, one highlight lobe `#3B4E3B` at 0.62r, shadow copy offset (+0.6, +0.5) `rgba(0,0,0,.25)`. Drops to .35 opacity when you stand under it. |
| lamps | a pole at the curb with an arm and head reaching 1.25 m over the sidewalk; head `#6B7080`. At night a warm pool (`rgba(255,190,110,.30)` → 0, radius 6 m) centred under the head |
| awnings | `#4A2A26 #25324A #2A4036 #4A3B22` |
| awning text | Dela kanji, 0.62 m (0.7 m on phones), centred on the awning, and hidden when that would be under 18px on screen. `#E9DCC4` at .85 by day. At night it is neon: fill `#FFE3B5`, `shadowColor #FF9A3D`, blur 14·DPR. The shop sign words: パン 青果 漢方 麺 茶 薬局 餃子 道具 海鮮 書店 花 理容. |
| shop window spill | night only: an elliptical radial glow at the door, radius 3.2 m, y scaled .55, `rgba(255,190,110,.28·night)` |
| produce crates | outside Produce, Herbs, Seafood and Bakery: 4–6 crates, 0.55×0.45 m, at y 0.95–1.4; rim `#4A3A28`; produce `#B0702A #6E8C45 #9C3A2C #B89A3A` |
| cars | bodies `#3A3F4A #4B505B #2A2E36 #5A4D4A #3E4A5C #6A6E76`; glass `rgba(10,12,18,.8)`; headlights two warm dots (glow at night); tail lights `#B8402A` |
| streetcar | body `#7A2E25`, roof band `#5E241D`; windows dark glass by day, amber `rgba(244,181,42,.35)` at night |
| street sign | on a pole at the west corner (79.6, 6.3); in portrait the plate hangs over the road, not the tiles. Toronto blue `#1B2A44` plate; English bold 11px, Chinese **gothic bold 12px** (not Dela) in paper: SPADINA AV 士巴丹拿道 / DUNDAS ST W 登打士街 |

**People** (top-down, metres):
- **Body:** ellipse 0.15 × 0.26 m. **Head:** r 0.105, set forward by `heading·0.07`. **Feet:** two ellipses 0.10 × 0.055, ±0.10 m to the side, swinging ±0.17 m along the heading with the stride.
- **Simulated walkers:** see-through line drawings. Outline `rgba(236,230,217,.55)` with lineWidth .035, fill `rgba(236,230,217,.08)`; head and feet at .45. Fade in and out over 1.2 s.
- **Other players:** solid `--white` body, hair `#2A2622`, feet `#2A2622`.
- **You:** solid `--you` body, white 0.045 outline, and a ground ring. The ring pulses from radius 0.48 to 0.75 until your first tap.
- **Name plate:** screen-space glass plate, 13px paper text, a 2px top bar (`--paper` for others, `--you` for you), and a 1px stem down to the head. Yours reads `Name（あなた）`, or `あなた` with no name.

**Tile light:** pre-rendered glow sprites (a hex fill plus a soft halo), one per colour, drawn with `lighter` and an alpha.

| Who | Colour | Fade |
|---|---|---|
| simulated | amber | 1100 ms, alpha² |
| other players | `--white` | 1400 ms |
| you | `--you` | see below |
| shared ("counts once") | a `--paper` ring only | — |

Your own steps:
- 2600 ms linear fade, so a trail of about 4 tiles stays behind you.
- A `#FFF6D8` core for the first 120 ms.
- An outline ring growing from 0.9R to 1.6R over 450 ms.
- A floating "+28 mJ" (Dot 16, paper with a dark 3px outline) rising 26px over 900 ms.
- `navigator.vibrate?.(6)`.

**Heat view (足跡):** the press count on an amber ramp, seeded with today's simulated steps when the page opens. Low counts are amber at .25; high counts are `#FFE3B5` at .9. No red. While it is on, the street dims by .5 and the ramp is drawn additively.

## Camera

| View | Scale | Centre |
|---|---|---|
| laptop | `s0 = CH/17` | y 5.2 |
| portrait phone | `s0 = CW/12` | y 4.0 |
| landscape phone | `max(32, CH/17)` | y 2.6 |
| booth | `CH/28` | (88, 8) |

- The centre also offsets for the docked panel (desktop) or the sheet peek (phone).
- **Follow-me** is on by default; dragging turns it off; `#b-me` turns it back on. While following, the camera aims at `me.y + 2.4` on laptops and `me.y + 1.5` on phones.
- **Spawn** at x 67.5–70, y 1.5–4.3, just short of the west corner patch.

## Tiles only where they make sense

The block is paved in plain concrete. StepTiles are installed as patches at the chokepoints of the main routes: the places every pedestrian has to step, as a real install would be. The sidewalk is not tiled end to end. The street reads calm, and the heat map shows which patch earns the most.

**`W.tiled` patches** (sim.js owns these numbers; each rect is inset from the sidewalk edges):

| Patch | Extent |
|---|---|
| west corner landing, where the Dundas crosswalk lands | x 71 to 80, y 1.2 to 5.6 |
| east corner landing plus the Spadina crosswalk landing | x 98 to 106, y 1.2 to 6.5 |
| Dundas walk mouths, the first 5 m of each Dundas sidewalk | x 75.4 to 78.6 and x 99.4 to 102.6, y −5 to 0 |
| 510 boarding zone | x 110 to 132 of the platform |
| two mid-block patches | each 9 m long, y 1.9 to 4.6, centred on the doors of the two busiest shops (the highest-weight door nodes, one per block) |

That makes six or seven patches in all. Everything between them is concrete.
Only whole hexes inside a patch count as tiles (`onTiles`).
**Honest note:** fewer tiles means fewer steps are harvested. That's the realistic trade-off, and the panel's totals show it.

**Concrete** (`W.sidewalk` and `W.dundasWalks`): 1.5 m square slabs, face `#2F343E`, seams `#262A33`. Darker than the tile face, so the tile bands are the brightest thing on the street.

**Edging:** a 0.08 m metal frame `#5A616E` around each tiled rect, so the bands read as installed.

## Simulated walkers: more random

Every value below is deterministic from `hash(seed, i, e, …)`, so every browser sees the same walkers.

- **Lane offset per trip:**
  - 70% uniform in ±1.3 m around the route line.
  - 30% "window shoppers" at 1.4–2.1 m toward the shops.
- **Wander along the trip:** `lane + 0.35·sin(s/(7+9r1)+φ1) + 0.12·sin(s/2.3+φ2)`.
  - Clamped to the segment's half-width minus 0.35.
  - On the Spadina sidewalk, also clamped so nobody walks through a tree pit (`|offset toward the curb| ≤ 1.6`).
- **Stride** 0.62–0.80 m, **foot spacing** 0.10–0.16 m and **speed** 1.0–1.7 m/s, all per trip.
- **Per-step jitter** of ±0.05 m.
- **Origins and destinations** are more varied: short door-to-door hops are as likely as end-to-end trips.
- **`bots.pos(t, s)`** returns `[x, y, dx, dy]` with the wander applied. `bots.steps()` places feet from the same path, and app.js draws walkers with `bots.pos`, so feet and tiles agree.

## Walkable and tiled space

- `W.pits` holds the tree-pit rectangles (1.4 × 1.2 m around each tree).
- `onTiles` and the player's `walkable` both exclude them.
- Simulated walkers' lane offset is capped so they stay off the pits.
