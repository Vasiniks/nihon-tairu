# Dashboard rework: context

What changed in the dashboard and firmware during the Dec 5 rework, why, and what is still open.
Read this before changing `dashboard/index.html` or the ESP32's network code.
For the URL options and the JSON feeds, see `dashboard/README.md`.

## Where things are

| Path | What |
|---|---|
| `dashboard/index.html` | The whole dashboard: one file, no build step, opened on the laptop |
| `dashboard/sign.html` | The e-paper street sign: designed and previewed here, exported as `firmware/src/sign_assets.h` (`docs/epaper-ui-guide.md`) |
| `dashboard/fonts/` | Archivo (variable, OFL), shipped next to the page so it works offline |
| `dashboard/README.md` | The map, URL options, and the tile / cluster / city JSON contracts |
| `dashboard/screenshots/` | The map (desktop), our tiles' panel, and a cluster on a phone |
| `docs/dashboard-redesign-handoff.md` | The data rules the redesign had to keep, with its checklist |
| `firmware/steptile/steptile.ino` | Firmware 2.0.1: two tiles on one ESP (A on GPIO1, B on GPIO2), JSON API only, with CORS, plus `/api/cluster` |
| `tools/mock_tile.py` | A fake two-tile ESP, a fake 19-tile cluster and a fake Spadina city feed, for working without hardware |

## The map redesign (Dec 5, later the same day)

The three views were replaced by one page. What it is and why:

- **One map, every source a node.** A schematic map of downtown Toronto (drawn in SVG in the page; no tiles, no internet).
  The city simulator's clusters on Spadina Ave are stations SP01 (Queens Quay) to SP06 (Bloor), numbered south to north as the 510 streetcar runs.
  Our physical tiles are a separate red 現在地 (you are here) node, as on Japanese public maps. The data loops of the old tile and cluster views were kept as they were; only their output changed.
- **Selecting a node flies its street out of the map.** The street patch leaves the node top-down, like the map, and tilts into 3D as it lands at the top of the panel.
  Below it: the essential figures, then a 10-minute trend and a few smaller facts. One orchestrated motion, nothing else animates on its own except the line drawing on first load.
- **3D without a library.** three.js is vendored only as an ES module, and Chrome won't import modules from `file://`. The brief only asks for the tops of the tiles set into the street,
  so the tiles are drawn on a canvas (concrete, slab joints, a socket around each plate, the plate with its amber and red LEDs) and the canvas is tilted with CSS 3D. Same two-canvas rule as before: static layer, live layer only while something glows. 300 tiles: no frame over 33 ms.
- **Public-institution plain, with Japanese wayfinding.** White page, one rail-green line colour, station-number badges, a station-name sign (駅名標) at the top of the panel whose bar holds the neighbouring stations as buttons, katakana place names, small kanji beside the main figures.
  The LED board, ticker, sound effects and hanko seals of the earlier version were dropped for the simpler brief.
- **The city is simulated until the simulator exists**, in exactly the `/api/city` shape, so `?city=<host>` replaces it with no other change. The panel says when numbers are simulated.
- **The hardware panel shows both tiles.** Firmware 2.x reports tiles A and B; the plate whose count went up lights. USB `STEP` lines carry the tile as a 5th field, which `parseLine` now returns (one new self-test case).
- **Power** is the rise in energy over the last minute. Until a minute has been watched it divides by the time watched (2 s at least), and a first reading or a tile coming online is a new baseline, not power.
- **Header:** a station name board for the project: the tile itself as the mark (white plate, amber and red LEDs), 日本のタイル with furigana and the romaji under it, a station-board clock and date, and the line colour as a rail along the bottom.
- **Fits the window:** the page is exactly the window's height. The map's view grows around a fixed area (the downtown core; on a phone the Spadina corridor) to the stage's own shape, so it fills any window with nothing cut off; the panel scrolls inside itself.
- **Motion:** the panel opens as a circle growing out of the node and closes back into it; a page opened on a node (`#d-dundas`, or a hardware source) flies it out after the line has drawn. The street's fade ends inside its stage, so the stage never cuts it and the flight lands without a jump. Reduced motion: a plain fade.
- **Where 現在地 sits** on the map is a placeholder (near Front St, east of Spadina): move `x`, `y` of the `lab` node in `index.html` to wherever the demo stands.

## Decisions (the earlier rework)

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
- **City feed:** the map and the simulated Spadina clusters are built. The simulator in `city/` doesn't serve `/api/city` yet (WebSocket `/ws` only); add the endpoint there, then open `?city=<host>`.
- **Firmware 2.3.0** (the board's PlatformIO build, with the street sign on the e-paper) is USB only; it works with the default USB source. WiFi sources need the Arduino 2.0.1 sketch.
- **Cluster gateway:** real multi-tile use today means `?tiles=` with each ESP on one network. A gateway serving `/api/cluster` is not built.
- **Tapping a single tile** in the 3D street to see its own numbers is not built (the old cluster view had it).

## History (on main)

- `5654436`: dashboard redesign; the ESP sends data only and no longer hosts the page.
- `13b7f53`: load choreography, step effects, sliding presets; layered street for performance.
- `ae2e647`: station-board header, LED readings board, sound effects, hanko seals; reality check and projection removed.
- `ddfa900`: cluster view, city view placeholder, feed contracts.
- `625e55a`: merged into main.
