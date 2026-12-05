# Designing the e-paper screen UI

A guide for whoever changes what the pedestrian screen shows. For ideas on what to put on it, see [content-ideas.md](content-ideas.md).

![The street sign](../dashboard/screenshots/sign-1440x1072.png)

## The street sign

The screen beside the tiles is a station name sign (駅名標) for the tiles, in the dashboard's design language:
the dashboard's masthead (the tile as the mark, 日本のタイル with furigana, the romaji, the rail with its sleepers), its 現在地 (you are here) marker,
and its main figures with their kanji labels. Three numbers only, big enough to read from a few steps away:

| Figure | Where it comes from (firmware) | Format |
|---|---|---|
| 歩数 Steps on these tiles | the combined step count (`tiles::combinedSteps()`, kept across reboots) | `1,284`; past the box's width a smaller size takes over (up to 7 digits) |
| 発電 Power, last minute | the rise in energy over the last 60 s, divided by the span (by less until a minute has been watched, 2 s at least) | the dashboard's `fmtW`: `38.4 mW`, `1.24 W` |
| 累計 Energy collected | both tiles' LED energy model (`tiles::snapshot().totalEnergyMJ()`, the same total the dashboard sums) | the dashboard's `fmtMJ`: `40.1 J`, `12.5 kJ` |

The bar along the bottom, where a station sign names the stations on either side, reads あるく (walk) on one side and でんき (electricity) on the other.

## How to change it: `dashboard/sign.html`

The sign is designed in the browser, with the dashboard's own font file (`dashboard/fonts/archivo-var.woff2`) and tokens, and exported for the firmware.

1. Open `dashboard/sign.html` in Chrome or Edge (from a file is fine). It shows exactly what the panel will show, pixel for pixel, at 1440 × 1072 in black and white.
   Type numbers into the side panel (or press **Longest numbers**) to see how they fit; **Actual size** shows it at the panel's 122 mm.
2. Change the layout in the page's script: `drawStatic()` draws everything that never changes, `FIELDS` places the three number boxes, `FONTS` sets the number sizes.
   The page checks that every number fits its box and that nothing static is drawn inside a box; problems are listed under the Export button.
3. Press **Export sign_assets.h**, save it as `firmware/src/sign_assets.h`, and upload the firmware.

What the export holds: the static background as one compressed bitmap (kanji included, so the ESP needs no Japanese font), the number glyphs as compressed bitmaps
(Archivo, digits tabular so a changing number never shifts), and the boxes. The firmware (`firmware/src/StreetSign.cpp`) copies the background and draws the numbers into their boxes;
its drawing is the same as the page's `drawNumbers()`, so keep the two in step if you change either.
The kanji come from the computer's Japanese gothic (Yu Gothic on Windows, Hiragino on a Mac), so exports from different machines can differ slightly.

## What you're designing for

- **Canvas:** 1440 × 1072 px, landscape. The 6" panel is physically 122 × 91 mm, so it's small: **text must be big**.
- **Colours:** 1-bit, black and white only. The page turns anything darker than 50% grey black; for a grey, add the area to `DITHER` (a checkerboard; the amber LED of the mark uses it).

## How updates work, and why layout matters

- When you change only part of the screen, only that part refreshes. That takes about 0.25 s per area, with no flash.
- Every 20 updates, the areas that changed get a quick flashing clean to remove ghosting. The rest of the screen stays still.
- **Design rule:** numbers that change sit in fixed boxes; everything else is static. The sign only redraws when a shown number changes (checked every second and right after each step).

## Trying it on the real screen

```
cd firmware
pio run -t upload -e main
pio device monitor        # 115200
```

| Command | What it does |
|---|---|
| `d` | Redraw the screen |
| `l` | Switch between the street sign and the bench screen (live volts, 10 s graph) |
| `+` | Fake a step |
| `a` | Auto demo: a step every 2 s |
| `c` | Full clean refresh |
| `e` | The old placeholder sign (`SignDemo.cpp`), until a number changes |
