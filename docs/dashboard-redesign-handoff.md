# Dashboard redesign: data handoff

The dashboard is being redesigned with new styling. This document covers only the data: where it comes from,
what shape it has, how the current page reads it, and what the new design has to keep working.
Styling, layout and motion are open.

> **Status (Dec 5):** the redesign is built on this branch: a Toronto map with the Spadina clusters and our own tiles as nodes
> (see `dashboard/README.md`). Every item in the checklist below was re-checked against `tools/mock_tile.py`.
> This document was first written against firmware 1.1.0; the facts below are corrected for firmware 2.0.1, which is on `main`.

Reference implementation: `dashboard/index.html` on `main`.
- Tile view: the first script.
- Cluster and city views: the second script.

Feed contracts are also in `dashboard/README.md`. Background on how the current version got here is in `docs/dashboard-context.md`.

## The rule

**The tile sends data; the dashboard only reads it.**
- The ESP32-S3 serves JSON and serial lines, never the page.
- The dashboard is opened on the laptop from a file (`file://`) or any local server, and must work with no internet.
- Since it no longer runs from the ESP, it can ship local font or asset files next to `index.html` if the design needs them.

## Sources and how they're picked

| Source | How it's chosen | Transport |
|---|---|---|
| One tile over USB | default (no URL options) | Web Serial, 115200 baud, Chrome or Edge only |
| One tile over WiFi | `?tile=<host>`, e.g. `?tile=192.168.4.1` | HTTP polling of `/api/state` |
| Many tiles, polled directly | `?tiles=<h1>,<h2>,...` | HTTP polling of each tile's `/api/state` |
| Many tiles, one feed | `?cluster=<host>` (our two-tile ESP serves one: `?cluster=192.168.4.1`) | HTTP polling of `/api/cluster` |
| City simulator | `?city=<host>`; simulated on the laptop until connected | HTTP polling of `/api/city` |
| Simulated tile | `?demo=1` (`&start=1284` seeds the count, `&auto=0` stops random steps) | none |
| Simulated cluster | `?view=cluster&demo=1&n=19` (1 to 600 tiles) | none |

How the hosts are handled:
- `<host>` can be a bare address (`http://` is added) or a full `http(s)://` URL.
- The last host used for each source is kept in localStorage (`steptile.tile`, `steptile.cluster`, `steptile.tiles`, `steptile.city`), so switching views reconnects to the same source.
- `?view=tile|cluster|city` forces a view. Otherwise the source implies it. In the redesign there is one map; `tile` and `cluster` open our tiles' panel with that kind of source, `city` opens nothing.

## The tile

The tile is the ESP32-S3 running `firmware/steptile/steptile.ino`, version 2.0.1: **two tiles**, A (GPIO1) and B (GPIO2), on one board. It opens its own WiFi network, `NihonNoTairu` (open, no password), at `192.168.4.1`.

### `GET /api/state`

```json
{ "count": 1284, "spm": 12, "last_peak_v": 6.42, "last_energy_mj": 31.200, "total_energy_mj": 40061.500,
  "live_v": 0.02, "uptime_s": 1830, "source": "motor", "threshold_v": 0.50,
  "tile": "B", "tiles": [{ "id": "A", "count": 640, "last_peak_v": 6.1, "live_v": 0.0, "total_energy_mj": 19980.2 }, { "id": "B", ... }] }
```

| Field | Meaning |
|---|---|
| `count` | Steps since the last reset; survives reboots (saved every 5 s) |
| `spm` | Steps in the last 60 s, counted on the tile |
| `last_peak_v` | Peak generator voltage of the last step, in real volts after the divider |
| `last_energy_mj` | Estimated energy of the last step, in millijoules (a walking step is about 30 mJ; see `docs/energy-budget.md`) |
| `total_energy_mj` | Energy since the last reset |
| `live_v` | Generator voltage right now: spikes on a step, then decays to about 0 |
| `uptime_s` | Seconds since the tile booted |
| `source` | What detected the step: `"motor"` (the generator itself) or `"ir"` (the backup IR sensor) |
| `threshold_v` | Voltage that counts as a step (tunable over serial) |
| `tile` | The tile stepped on last, `"A"` or `"B"` (`null` before the first step) |
| `tiles` | Per tile: `id`, `count`, `last_peak_v`, `live_v`, `total_energy_mj`. The top-level numbers are both tiles summed |

### Other endpoints

- **`POST /api/sim`** adds one fake step. It drives the "Test step" button. `?id=A` or `?id=B` picks the tile; no id alternates.
- **`GET /api/cluster`** serves tiles A and B side by side in the cluster format below.
- **`POST /api/reset`** zeroes the count and energy.
- **`GET /`** returns a JSON description of the device.
- **CORS:** every route sends `Access-Control-Allow-Origin: *` and `Access-Control-Allow-Private-Network: true`, and answers `OPTIONS` preflight requests. The dashboard needs this because it reads a local http address from a file.

### Serial (USB)

The tile prints one line per event at 115200 baud:

```
HELLO,nihon-no-tairu,2.0.1    at boot and after a reset: the count starts again (older firmware: HELLO,steptile,...)
STEP,<count>,<peak_V>,<energy_mJ>,<tile>   one per step, e.g. STEP,12,6.42,31.200,B (count is both tiles together)
V,<A volts>,<B volts>         live voltage every 50 ms, only while streaming is switched on (serial command v)
# ...                         human-readable comments
```

The current parser (`parseLine` in `index.html`) has exact rules:
- `count` must be a whole number ≥ 0 and `peak` a finite number. `energy` and `tile` are optional; `tile` is returned only when sent.
- Anything else is ignored: `V,` lines, `#` lines, other words, lowercase `step`.
- `stepTile.selfTest()` holds 18 cases that pin these rules (17 before the tile field), including lines split across reads. Keep the parser and the tests together.

## How the tile view reads the data

These behaviours aren't visual, and the redesign has to keep them.

### WiFi polling

- `/api/state` is polled every 150 ms, measured from the start of the last request.
- Each request times out after 1.5 s. Requests use `cache: 'no-store'`, and only one is in flight at a time.
- Two failures in a row mark the connection lost. Retries then run every second, and the first success marks it live again.
- Polling stops while the tab is hidden and resumes when it's visible.
- If the page is on `https:` and the tile is on `http:`, the browser blocks the request. Say so instead of only reporting "no signal".

### Step detection

- The tile doesn't push events. The page sees a step when `count` goes up between polls.
- A drop in `count` means the tile was reset: clear the step history.
- The first poll after loading sets the baseline only. Jumping from 0 to 1,284 is not a step, and must not fire step effects or milestones.

### Resets during a poll

- After a reset, an answer already on its way can still carry the old count.
- The page keeps an epoch number and drops answers from before the reset. Those answers still schedule the next poll; an earlier version forgot to and stopped polling.

### USB

- **Connecting:**
  - On load, if exactly one port was granted before, the page opens it automatically.
  - Otherwise a "Connect USB" button opens the browser's port picker.
  - Plugging the cable back in reconnects automatically.
- **Count:** shown as `tile count − base + test steps`.
  - `base` is the tile's count at the last on-screen reset, so a dashboard reset doesn't need the tile.
  - A `HELLO` line, or a count lower than the last one, means the tile rebooted: reset locally.
- **Steps per minute:** worked out on the laptop from step times in the last 60 s; serial doesn't send it.
- **Test step:** adds a local step with no energy, so the energy totals stay honest.
- **Error cases each need a message:** a browser without Web Serial; a port busy in another program (for example the Arduino serial monitor); a pulled cable.

### Reset

Reset takes two presses within 3 s, so nobody wipes the count by accident during a demo. Over WiFi it sends `POST /api/reset`. Over USB or in demo mode it resets locally.

### Derived values the current design shows

- Average energy per step = `total_energy_mj / count`.
- The last 32 step peaks, kept on the laptop, for the history of recent steps.
- A one-second clock refreshes "last step N s ago", steps per minute (USB and demo) and uptime.

## The cluster

### `GET /api/cluster` (from a gateway or the simulator)

```json
{
  "name": "Main street",
  "uptime_s": 3600,
  "tiles": [
    { "id": "NT-01", "label": "NT-01", "q": 0, "r": 0, "online": true,
      "count": 1284, "spm": 12, "last_peak_v": 6.42, "last_energy_mj": 31.2, "total_energy_mj": 40061.5 }
  ]
}
```

- `id` is required and must stay the same between requests. `label` is optional and shown if given.
- `q`, `r` are optional axial hex coordinates (flat-top). Tiles without them fill a spiral from the centre, in the order sent.
- `online: false` marks a tile down; its numbers are left out of the totals.
- Optional: `POST /api/sim?id=<id>` adds a test step on one tile.
- Polled every 250 ms (every second while hidden or failing). Timeout 2 s; two failures mark the feed lost.

With `?tiles=`, each host's `/api/state` is polled on its own every 300 ms. A tile is marked offline after two misses, and the rest keep working.

### Derived values

- A step on a tile = its `count` went up, as for one tile. A jump of several counts records up to 8 steps at once.
- Cluster steps per minute = the sum of each tile's `spm` (for feeds); computed on the laptop for the demo.
- Average power over the last minute = the rise in `total_energy_mj` over the last 60 s, divided by 60 s, giving milliwatts.
- Tiles active = tiles with `spm > 0`.
- Busiest tiles = sorted by `spm`, then `count`.

Scale: the current version handles 300 tiles at full frame rate. The feed contract has no limit, so the new design should expect hundreds of tiles.

## The city

The city simulator is being built outside this repo. The dashboard reads this contract, and simulates it on the laptop until `?city=` is given:

```json
{
  "name": "Sim city",
  "uptime_s": 3600,
  "districts": [
    { "id": "shibuya", "name": "Shibuya", "name_ja": "渋谷", "x": 0.42, "y": 0.61,
      "tiles": 1200, "active_tiles": 860, "count": 1843220, "spm": 5120, "total_energy_mj": 55296600 }
  ]
}
```

- `x` and `y` (0 to 1) place a district on the map of downtown Toronto (frame and the Spadina stop positions in `dashboard/README.md`).
- Optional `short` (map label) and `code` (station badge, e.g. `SP04`) were added for the redesign.
- Polled every second, with the same CORS rules.
- If the simulator team needs more fields, add them to this contract and to `dashboard/README.md` together.

## Testing without hardware

```sh
python tools/mock_tile.py dashboard 8766
```

This serves the dashboard and fakes all three feeds:
- `/api/state`: the two-tile ESP (A and B) with random walkers.
- `/api/city`: the six Spadina clusters.
- `/api/cluster`: 19 tiles in two hex rings, NT-18 offline, people crossing in straight lines.
- `/api/sim`, `/api/sim?id=` and `/api/reset`, all with CORS.

| Open | Tests |
|---|---|
| `http://127.0.0.1:8766/index.html?tile=127.0.0.1:8766` | One tile over WiFi |
| `http://127.0.0.1:8766/index.html?cluster=127.0.0.1:8766` | Cluster feed |
| `index.html?view=cluster&demo=1&n=300` | Scale |
| `index.html?usb=1`, then `stepTile.feedSerial('HELLO,nihon-no-tairu,2.0.1\nSTEP,1,6.4,30,A\n')` in the console | USB path without a tile |

Keep these console hooks working; they're how the data paths are tested without hardware:

| View | Hooks on `window.stepTile` |
|---|---|
| Tile | `parseLine`, `selfTest`, `feedSerial`, `state`, `mode` |
| Cluster | `view`, `tiles`, `source` |

## Checklist for the new design

- [ ] All seven sources in the table above still work, chosen by the same URL options.
- [ ] `stepTile.selfTest()` passes; the serial rules are unchanged.
- [ ] The first poll sets a baseline and never fires a step.
- [ ] A reset during a poll doesn't bring back the old count, and polling continues.
- [ ] WiFi loss shows within about 2 polls and recovers by itself; the https case is explained.
- [ ] USB: auto-open of a granted port, reconnect on replug, reboot detection, and the busy-port and unsupported-browser messages.
- [ ] Reset needs two presses. Test steps over USB add no energy.
- [ ] The cluster handles offline tiles, tiles without coordinates, and hundreds of tiles.
- [ ] Nothing polls fast or animates in a hidden tab.
- [ ] Works opened from `file://` with no internet.

## Open on the data side

- The board now runs the PlatformIO build (2.2.0, e-paper), which is USB only: same `HELLO` and `STEP,…,<A|B>` lines, plus `S,` status lines and `V,<ms>,<A>,<B>`, which the parser ignores. The WiFi sources need the Arduino sketch (2.0.1).
- The city simulator in `city/` serves no `/api/city` yet (it uses a WebSocket at `/ws`), so `?city=` has nothing to read until that endpoint is added.
- Firmware 2.x has not been checked against the dashboard on real hardware here. Flash it and check `?tile=192.168.4.1` and `?cluster=192.168.4.1`.
- Our two-tile ESP serves `/api/cluster` for its own two tiles. There's no gateway collecting several ESPs; that still means `?tiles=` with each ESP reachable on one network.
  - Each tile opens its own `StepTile` network at the same `192.168.4.1` address, so several tiles need firmware that joins a shared network instead. That is not done.
- The city feed exists only as a contract until the external simulator is ready.
