# Nihon no Tairu dashboard

One file, `index.html`, opened on the laptop: from a file or any local server, with no internet and no install.
It ships its own font (`fonts/`, Archivo, OFL) and uses the system's Japanese gothic for kanji.
The tiles send data; the dashboard only reads it.

![Map](screenshots/map-1440x900.png)

## What it shows

A schematic map of downtown Toronto. Every source of steps is a node on it:

- **Spadina Ave clusters**, SP01 (Queens Quay) to SP06 (Bloor), numbered south to north like the 510 streetcar.
  They come from the city simulator (`?city=`), and are simulated on the laptop until it is connected.
- **現在地 (you are here)**, our physical tiles, live from the hardware over USB, WiFi or a cluster feed.

Selecting a node flies its street out of the map into the panel:
a station-name sign (with the neighbouring clusters as buttons), the tiles set into the sidewalk in 3D,
then the essential figures (steps, steps per minute, power over the last minute, energy collected), then a 10-minute trend and a few smaller facts.
The address keeps the open node (`#lab`, `#d-dundas`), so a link or a reload opens it again. Escape closes the panel.

## URL options

The hardware source is picked as before. A source in the URL opens the 現在地 panel at load.

| Open with | 現在地 reads |
|---|---|
| `index.html` (default) | One tile over USB (Web Serial, Chrome or Edge) |
| `?tile=192.168.4.1` | One tile's `/api/state` over WiFi |
| `?cluster=<host>` | One `/api/cluster` feed. Our two-tile ESP (firmware 2.x) serves one: `?cluster=192.168.4.1` |
| `?tiles=<h1>,<h2>` | Each tile's `/api/state`, polled directly |
| `?demo=1` | Simulated steps on the two-tile hardware (`&start=1284` begins mid-session, `&auto=0` stops the walkers) |
| `?view=cluster&demo=1&n=19` | A simulated cluster of `n` tiles (1 to 600) |

| Option | Effect |
|---|---|
| `?city=<host>` | Spadina clusters from the city simulator's `/api/city` instead of the laptop's simulation |
| `?view=tile` / `?view=cluster` | Opens 現在地 with that kind of source |
| `?view=city` | Opens nothing; just the map |

Which firmware: the board's current build (PlatformIO, 2.3.0, with the e-paper) speaks USB only, so use the default USB source with it.
The WiFi sources (`?tile=`, `?cluster=192.168.4.1`) need the older Arduino sketch, `firmware/steptile/steptile.ino` (2.0.1). Both send the same `STEP` lines.

The last host of each kind is kept in localStorage (`steptile.tile`, `.cluster`, `.tiles`, `.city`); "Use WiFi" reconnects to the last tile.

## Tile: `GET /api/state` (firmware 2.x: both tiles summed)

```json
{ "count": 1284, "spm": 12, "last_peak_v": 6.42, "last_energy_mj": 31.2, "total_energy_mj": 40061.5,
  "live_v": 0.02, "uptime_s": 1830, "source": "motor", "threshold_v": 0.5,
  "tile": "B", "tiles": [{ "id": "A", "count": 640, "last_peak_v": 6.1, "live_v": 0.0, "total_energy_mj": 19980.2 },
                         { "id": "B", "count": 644, "last_peak_v": 6.42, "live_v": 0.02, "total_energy_mj": 20081.3 }] }
```

`tiles` says which plate lit (the one whose count went up); without it, `tile` is used, and without that, the plates take turns.
`POST /api/sim` adds a test step (`?id=A` or `?id=B` picks the tile), `POST /api/reset` zeroes the count.

USB sends `STEP,<count>,<peak_V>,<energy_mJ>,<tile>` per step (count is both tiles together; the tile field is A or B and optional),
and `HELLO,nihon-no-tairu,<version>` at boot. `V,` lines are ignored.

## Cluster: `GET /api/cluster`

For a gateway that collects a street of tiles, our two-tile ESP, or the simulator. One request returns every tile.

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

- `id` is required and must stay the same between requests. `label` is shown instead of the id if given.
- `q`, `r` place the tile in axial hex coordinates (flat-top hexes). Leave them out and tiles fill a spiral from the centre in the order sent.
- `online: false` greys a tile out; its numbers are left out of the totals.
- The dashboard spots each new step from `count` going up, and power from `total_energy_mj` going up, so a feed only has to keep those two running.
- Optional: `POST /api/sim?id=<id>` adds a test step on one tile (the Test step button).
- Polled every 250 ms. Send CORS headers (`Access-Control-Allow-Origin: *`) because the dashboard is opened from a file.

## City: `GET /api/city`

The Spadina clusters on the map. Until the simulator is connected the dashboard simulates exactly this feed.
The city simulator in `city/` doesn't serve it yet (it talks to its players over a WebSocket at `/ws`); adding this endpoint to `city/server.mjs` connects the two.

```json
{
  "name": "Sim Spadina",
  "uptime_s": 3600,
  "districts": [
    { "id": "dundas", "name": "Spadina at Dundas", "short": "Dundas", "name_ja": "スパダイナ・ダンダス", "code": "SP04",
      "x": 0.359, "y": 0.401, "tiles": 320, "active_tiles": 230, "count": 1843220, "spm": 2100, "total_energy_mj": 55296600 }
  ]
}
```

- `x`, `y` (0 to 1) place the cluster on the map: `x` runs west to east from just west of Ossington Ave to past the Don River,
  `y` from just north of Bloor St to the Toronto Islands. The map is 1000 by 720 units, so `x = units / 1000`, `y = units / 720`.
- Spadina Ave is at `x = 0.359`. Its stops: Queens Quay `y = 0.726`, King `0.553`, Queen `0.487`, Dundas `0.401`, College `0.303`, Bloor `0.108`.
- Optional: `short` (the map label; defaults to `name`), `code` (the station badge, such as `SP04`; defaults to the order sent).
- The panel's prev/next buttons walk the clusters from south to north by `y`.
- Each cluster's tiles are drawn with one predefined layout (a strip of sidewalk three hexes deep); steps light random plates of it,
  and the share of `active_tiles` sets how many look busy.
- Polled every second, with the same CORS headers.

## The street sign: `sign.html`

The e-paper beside the tiles shows a small version of the panel (steps, power over the last minute, energy collected) in this page's design.
`sign.html` is where it is designed: it previews the 1440 × 1072 black-and-white screen exactly, checks that the numbers fit, and exports `sign_assets.h` for the firmware.
See `docs/epaper-ui-guide.md`.

![Street sign](screenshots/sign-1440x1072.png)

## Testing without hardware

```sh
python tools/mock_tile.py dashboard 8766
```

Fakes `/api/state` (two tiles, A and B), `/api/cluster` (19 tiles, NT-18 offline) and `/api/city` (the six Spadina clusters), with CORS.

| Open | Tests |
|---|---|
| `http://127.0.0.1:8766/index.html?tile=127.0.0.1:8766&city=127.0.0.1:8766` | One tile over WiFi, and the city feed |
| `http://127.0.0.1:8766/index.html?cluster=127.0.0.1:8766` | Cluster feed |
| `index.html?view=cluster&demo=1&n=300` | Scale |
| `index.html?usb=1`, then `stepTile.feedSerial('HELLO,nihon-no-tairu,2.0.1\nSTEP,1,6.4,30,A\n')` | USB path without a tile |

Console hooks on `window.stepTile`: `parseLine`, `selfTest` (18 cases), `feedSerial`, `state`, `mode`, `view`, `tiles`, `source`,
plus `nodes` (everything on the map) and `open(id)` (`'lab'`, `'d-dundas'`).
