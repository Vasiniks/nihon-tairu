# Nihon no Tairu dashboard

One file, `index.html`, opened on the laptop. No server, no install, no internet: system fonts only.
The tiles send data; the dashboard only reads it.

## Views

The route map under the header switches between three views. The URL picks the view and its data source;
each view remembers the last source it used, so hopping between them keeps every view connected.

| View | Open with | Reads |
|---|---|---|
| 一枚 Tile | `index.html` (USB, the default) or `?tile=192.168.4.1` | One tile: USB serial, or its `/api/state` over WiFi |
| 群 Cluster | `?cluster=<gateway>` or `?tiles=192.168.4.1,192.168.4.2` | Many tiles: one cluster feed, or each tile's `/api/state` polled directly. Our two-tile ESP (firmware 2.0.0) serves the cluster feed itself: `?cluster=192.168.4.1` |
| 街 City | `?city=<simulator>` | The city simulator's district feed (map to come with the simulator) |

Practice without hardware: `?demo=1` (tile), `?view=cluster&demo=1&n=19` (cluster of `n` tiles, up to 600),
`&start=1284` to begin mid-session, `&auto=0` to stop the simulated walkers.

## Tile: `GET /api/state` (firmware 2.0.0: both tiles summed)

```json
{ "count": 1284, "spm": 12, "last_peak_v": 6.42, "last_energy_mj": 31.2, "total_energy_mj": 40061.5,
  "live_v": 0.02, "uptime_s": 1830, "source": "motor", "threshold_v": 0.5 }
```

`POST /api/sim` adds a test step, `POST /api/reset` zeroes the count. USB sends `STEP,<count>,<peak_V>,<energy_mJ>,<tile>` per step (count is both tiles together; the tile field is A or B).

Firmware 2.0.0 adds `"tile"` (the tile stepped on last, `"A"`/`"B"`) and `"tiles"`: `[{"id":"A","count","last_peak_v","live_v","total_energy_mj"}, {"id":"B", ...}]` to `/api/state`, and serves `GET /api/cluster` (format below) with tiles A and B side by side. `POST /api/sim?id=A` or `?id=B` steps one tile; no id alternates.

## Cluster: `GET /api/cluster`

For a gateway that collects a street of tiles, or for the simulator. One request returns every tile.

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
- `q`, `r` place the tile on the honeycomb in axial hex coordinates (flat-top hexes). Leave them out and tiles fill a spiral from the centre in the order sent.
- `online: false` greys a tile out; its numbers are left out of the totals.
- The dashboard spots each new step from `count` going up, and power from `total_energy_mj` going up, so a feed only has to keep those two running.
- Optional: `POST /api/sim?id=<id>` adds a test step on one tile (the Test step button).
- Polled every 250 ms. Send CORS headers (`Access-Control-Allow-Origin: *`) because the dashboard is opened from a file.

## City: `GET /api/city` (planned)

The citywide view lists districts today; the map that places them arrives with the simulator.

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

`x`, `y` (0 to 1) place each district on the city map. Polled every second, with the same CORS headers.
