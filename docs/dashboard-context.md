# Dashboard rework: context

What changed in the dashboard and firmware during the Dec 5 rework, why, and what is still open.
Read this before changing `dashboard/index.html` or the ESP32's network code.
For the URL options and the JSON feeds, see `dashboard/README.md`.

## Where things are

| Path | What |
|---|---|
| `dashboard/index.html` | The whole dashboard: one file, no build step, opened on the laptop |
| `dashboard/README.md` | Views, URL options, and the tile / cluster / city JSON contracts |
| `dashboard/screenshots/` | Tile view (desktop, phone) and cluster view screenshots |
| `firmware/steptile/steptile.ino` | Firmware 2.0.0: two tiles on one ESP (A on GPIO1, B on GPIO2), JSON API only, with CORS, plus `/api/cluster` |
| `tools/mock_tile.py` | A fake tile and a fake 19-tile cluster, for working without hardware |

## Decisions

- **The ESP32 only sends data. The dashboard runs on the laptop.**
  - Firmware 1.1.0 no longer embeds the page; `dashboard_html.h` and `tools/embed_dashboard.py` are gone.
  - The ESP serves `/api/state`, `/api/sim` and `/api/reset` with CORS headers, including `Access-Control-Allow-Private-Network`, because the page is opened from a file and reads a plain-http local address.
  - Changing the dashboard now only needs a browser reload, never a re-flash.
- **Data path: USB first, WiFi second.**
  - USB Web Serial is the default (Chrome or Edge).
  - `?tile=192.168.4.1` reads the tile's own WiFi network instead, polling every 150 ms.
  - `?demo=1` simulates steps for practice.
- **Offline, single file.** System fonts only, no web fonts and no libraries, so it works on the venue network with no internet.
- **Visual direction: a Japanese street, a little silly.** The project name comes from a meme, so the page leans into it:
  - Header: a station name board (駅名標) for 日本のタイル (Nihon no Tairu), with the line running from あるく (walk) to でんき (electricity).
  - Readings: an amber LED departure board (電光掲示板) with a ticker of station-announcement puns.
  - Each step pops a manga sound effect sized to the step: ドン! for a stomp, ピカッ / ビリッ / ポン for a normal step, トン for a light one.
  - Every 100 steps a vermilion hanko seal stamps the count in kanji numerals (千三百歩 = 1,300 steps).
  - The street is a kikkō hex paving drawn around the real tile: a white hex plate with amber and red LEDs, as in the renders.
- **Removed on request:** the "Reality check" (input vs. output energy) and the "One day at a busy location" projection.
- **Three views, switched from a route map under the header:**
  - 一枚 Tile is the original single-tile view.
  - 群 Cluster shows many tiles as a honeycomb.
  - 街 City reads the city simulator (external, still to come).
  - The URL picks the view, so each view runs its own data loop and the tile code is untouched by the others. Each view remembers its last source address in localStorage.
- **Cluster data, three ways:**
  - `?tiles=a,b,c` polls each ESP directly; this works with today's firmware.
  - `?cluster=<host>` reads one `/api/cluster` feed, from a gateway or the simulator.
  - `?view=cluster&demo=1&n=19` simulates walkers crossing the street in straight lines.
- **City is planned, not built.**
  - The `/api/city` contract is fixed in `dashboard/README.md`: districts with map position, tile counts, steps and energy.
  - Until the simulator exists, the view lists districts from that feed. The map comes with the simulator.
- **No Reset button in the cluster view:** wiping a whole street from one screen is too easy to do by accident.

## Performance rules the code follows

Earlier passes caused dropped frames on every step. The fixes are now rules:

- Animate only `transform` and `opacity` (Web Animations API), never layout or SVG attributes.
- The tile view's street is stacked layers: static pavers, one glint layer per paver ring (faded as a whole), an HTML light spill, then separate ripple and tile layers. A step never repaints the paver field.
- No `mix-blend-mode` on anything that animates.
- The cluster view uses two canvases: a static street, redrawn only on resize or when tiles join, and a live layer.
  - The live layer animates only while something glows, then stops.
  - Glows are one pre-rendered sprite drawn with `globalAlpha`, not a new gradient per tile per frame.
  - Measured: 300 tiles with no frames over 33 ms while steps fire.
- Reduced motion turns off load animations, sparks, sound effects, idle ripples and the ticker.
- Background tabs don't poll fast or spawn effects.

## Working on it

```sh
python tools/mock_tile.py dashboard 8766        # fake tile + fake cluster, serves the dashboard
```

| Open | Shows |
|---|---|
| `http://127.0.0.1:8766/index.html?tile=127.0.0.1:8766` | Tile view, live from the fake tile |
| `http://127.0.0.1:8766/index.html?cluster=127.0.0.1:8766` | Cluster view: 19 tiles, one offline |
| `index.html?view=cluster&demo=1&n=300` | Scale test |

In the browser console:
- `stepTile.selfTest()` checks the USB line parser; it passes 16/16.
- `stepTile.feedSerial('STEP,1,6.4,30\n')` drives the USB path; open with `?usb=1` first.

## Open

- **Re-flash the tile with firmware 2.0.0** (two tiles) and check `?tile=192.168.4.1` (both tiles summed) and `?cluster=192.168.4.1` (tiles A and B side by side) from the laptop. The firmware change was never compiled here (no arduino-cli on this machine), so watch for build errors.
- **City map:** build it when the external simulator exists, against the `/api/city` contract.
- **Cluster gateway:** real multi-tile use today means `?tiles=` with each ESP on one network. A gateway serving `/api/cluster` is not built.
- **Sound effects and seals** are in the tile view only; the cluster view could add them on big stomps or at 1,000-step milestones.

## History (on main)

- `5654436`: dashboard redesign; the ESP sends data only and no longer hosts the page.
- `13b7f53`: load choreography, step effects, sliding presets; layered street for performance.
- `ae2e647`: station-board header, LED readings board, sound effects, hanko seals; reality check and projection removed.
- `ddfa900`: cluster view, city view placeholder, feed contracts.
- `625e55a`: merged into main.
