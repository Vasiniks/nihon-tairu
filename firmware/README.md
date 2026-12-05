# Nihon no Tairu firmware

Board: **Freenove ESP32-S3-WROOM**. Arduino IDE with **esp32 by Espressif Systems** (core 3.x or 4.x).

## Upload
1. Arduino IDE > Boards Manager > install "esp32 by Espressif Systems".
2. Open `firmware/steptile/steptile.ino`.
3. Tools > Board > **ESP32S3 Dev Module**. Plug into the board's **COM** (UART) USB-C port, pick that port, Upload.
   - If you use the other USB-C port (native USB) instead, set Tools > USB CDC On Boot > **Enabled**, or you won't see serial output.
4. Serial Monitor at **115200**: you should see `HELLO,nihon-no-tairu,2.0.1`, then `tile A on GPIO1, tile B on GPIO2` and the WiFi line.

## Use
The ESP does not host the dashboard; it only counts steps and serves the data. Open `dashboard/index.html` in Chrome or Edge on the laptop:
- **USB** (default): plug the tile in and press **Connect USB**. Reads the `STEP,...` lines.
- **WiFi**: join WiFi **NihonNoTairu** (no password) and open `dashboard/index.html?tile=192.168.4.1` (or press **Use WiFi**). The dashboard polls `http://192.168.4.1/api/state` (JSON, CORS enabled). Chrome may ask to allow access to devices on the local network: allow it.
- Practice without hardware: `dashboard/index.html?demo=1`.
- Serial commands: `s` fake step, `r` reset, `t 1.0` threshold volts, `l 800` lockout ms, `n 6` LED count, `v` stream live volts, `?` settings. Settings and the count survive reboots.

## Tuning on the day
1. Type `v` and press the tile slowly and fast: note the peak volts. Set the threshold to about a third of a gentle press (`t 0.8`).
2. Press and release 10 times. If the count goes up by 20, the spring-back is being counted: raise the lockout (`l 1200`). If quick taps are missed, lower it.
3. Set `n` to the number of LEDs you actually wired, so the energy estimate is right.

## Changing the dashboard
Edit `dashboard/index.html` and reload it. No firmware upload needed.

## API
- `GET /api/state`: `{"count","spm","last_peak_v","last_energy_mj","total_energy_mj","live_v","uptime_s","source","tile","threshold_v","tiles":[{"id":"A",...},{"id":"B",...}]}`; the top-level numbers are both tiles together.
- `GET /api/cluster`: the dashboard's cluster feed, tiles A and B (`dashboard/index.html?cluster=192.168.4.1`).
- Two tiles: tile A's divider on **GPIO1**, tile B's on **GPIO2** (wiring: `schematic/WIRING.md`). Serial `s` fakes a tile A step, `s 2` a tile B step.
- `POST /api/reset`, `POST /api/sim` (fake a step): 204.

## E-paper display

The pedestrian e-paper screen has its own PlatformIO firmware in this folder (`platformio.ini`, `src/`, `lib/IT8951/`). See [EPAPER.md](EPAPER.md) for the firmware, [WIRING.md](WIRING.md) for wiring and [../docs/epaper-ui-guide.md](../docs/epaper-ui-guide.md) for designing the screen.
