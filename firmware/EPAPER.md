# E-paper firmware (6" IT8951 screen)

Drives a Waveshare 6" HD e-Paper HAT (IT8951 controller, 1448x1072) from a Freenove ESP32-S3 WROOM (N8R8) over SPI, in 1-bit black/white.

Hardware facts come from `../epaper-display/EPAPER_HARDWARE_REFERENCE.md`. The IT8951 protocol follows Waveshare's reference driver (`waveshareteam/IT8951-ePaper`, `Raspberry/lib/e-Paper/EPD_IT8951.c`). This replaces GxEPD2's paged drawing with a small direct driver.

## How it works

- The IT8951 holds the whole frame in its own memory. The ESP32 sends only the rectangle that changed, then asks for a refresh of that rectangle with a chosen waveform.
- `lib/IT8951`: the driver. It handles reset, device info, VCOM, register access, 1bpp image loads (sent as 8bpp with 8 pixels per byte, as Waveshare does) and refreshes.
- `src/Screen`: a full-screen 1bpp canvas (Adafruit GFX, colour 1 = black) plus a shadow copy of what's on the panel, both in PSRAM. `update()` diffs the two and pushes only the changed row bands, each 32-pixel aligned, using the fast mode (DU by default). Every 20 fast updates it does one full GC16 pass to clear ghosting.
- `src/SignDemo`: a placeholder pedestrian sign with simulated tile data.
- `src/main.cpp`: a serial console for bring-up and benchmarks.

In 1bpp mode, areas must be 32-pixel aligned, so the usable width is 1440. The last 8 columns stay white.

Wiring: see [WIRING.md](WIRING.md).

## Tiles + e-paper in one firmware (env `main`)

The PlatformIO firmware now also counts footsteps on the two generator tiles (the sampler from `steptile/steptile.ino` 2.0.0, ported to `src/Tiles.cpp`), so one ESP32-S3 drives the screen and the tiles. No WiFi; USB serial is the data path.

- Tile A's divider on **GPIO1**, tile B's on **GPIO2** (10k/2k, x6). Sampled at 1 kHz by a FreeRTOS task pinned to core 0, so the blocking e-paper refreshes (loop, core 1) can't make it miss a step. Same threshold (0.5 V), lockout (800 ms), 150 ms peak window and LED energy model as steptile.ino; counts and settings persist in NVS.
- The screen (`src/LiveScreen.cpp`, fw 2.2.0) follows the live dashboard's single channel, v = max(tile A, tile B), because GPIO1 and GPIO2 are shorted on the current board. One detector on v: a step when v passes 7.0 V, re-armed below 3.5 V, at least 250 ms apart; its count is saved in NVS as `cstep`. The screen shows a small title, the highest v since the last redraw as a big number, Steps and Last peak, and a 10 s graph (the max of each 20 ms window, 500 points) with a 0-12 V axis that extends in 3 V steps, gridlines every 3 V, a dashed 7 V line and a tick per counted step. It redraws every second and right after each step, with partial A2 refreshes and a GC16 clean of the touched areas every 20 updates. `m1` switches to DU if A2 looks bad.
- The per-tile detectors and the serial contract are unchanged, but their threshold now defaults to 7.0 V, saved as `thr7`, because the old 0.5 V default picked up the 0.4-0.6 V idle noise. `reset`, `simA` and `simB` also act on the combined count.
- Counting works with no display attached.

Serial contract (115200, newline-terminated), for the live dashboard:

| Line | When |
|---|---|
| `HELLO,nihon-no-tairu,<version>` | boot, and after `reset` |
| `STEP,<total>,<peak_v>,<energy_mJ>,<A\|B>` | each step (after its 150 ms peak window) |
| `S,<countA>,<countB>,<energyA_mJ>,<energyB_mJ>,<uptime_s>` | every 1 s |
| `V,<millis>,<voltsA>,<voltsB>` | 50 Hz while streaming; each value is the max of the 1 kHz samples in that 20 ms window, in generator volts |

Commands (whole line): `v1` / `v0` stream on/off (default off), `simA` / `simB` fake a step, `reset` zero both tiles, `thr <volts>`, `lock <ms>`, `leds <n>`, `?` settings. Any other line goes to the e-paper console below (`h` for help; `d` redraws the tile screen, `e` the old demo sign, `+` fakes a step). Lines starting with `#` are human info.

- `diag` checks the tile wiring: with sampling paused it tests each input with the internal pull-up/pull-down (a pin that reads HIGH with only the pull-up has no path to GND: the divider's 2k resistor or the ground wire is missing) and drives GPIO1 to see whether GPIO2 follows (the two inputs shorted together). GPIO2 also has the board's IO2 LED on it, which can blur its pull-up reading.
- If the e-paper isn't found at boot, or stops answering (3 failed redraws), the firmware retries it quietly every 20 s and prints one `# e-paper retry: ...` line each time, so re-seating a wire recovers without a reboot. `i` gives the full report.

## Build and flash

PlatformIO is installed through the VS Code extension. The CLI is at `~/.platformio/penv/bin/pio`.

```
cd firmware
pio run -t upload -e main      # pin map from the old dashboard (SCK 12, MISO 13, MOSI 11, CS 10, RST 9, HRDY 8)
pio device monitor             # 115200
```

Other environments:

- `alt_wiring`: the old `screen_cursor.ino` pins (SCK 4, MISO 5, MOSI 6, CS 7, RST 15, HRDY 16).
- `nopsram`: use this if the board boot-loops on the OPI PSRAM setting.

Upload uses the USB-UART port, not the native USB port.

## First session with the hardware

On boot the firmware resets the IT8951, prints what it found, clears the panel and draws the demo sign. Then:

1. Run `i`. Check that the panel reports `1448 x 1072`, that the LUT string is shown and that VCOM reads `2990`. If you see "No sane answer", work through the checklist it prints. MISO/MOSI swapped was the old project's bug.
2. Run `p`. You should see a black square at the top left and black text on white. If it's inverted, run `v` then `p` again. The default polarity is derived from Waveshare's code but hasn't been seen on this panel yet.
3. Run `s`. This sweeps the SPI clock from 4 to 40 MHz with register checks. Pick the highest clock that passes with some margin (`f<MHz>`, `r<MHz>`), then run `p` again to check the image at that write clock.
4. Run `t`. This times the DU, GC16, GL16 and A2 modes at 4 area sizes and prints `BENCH,...` CSV lines.
5. Run `o`. This sweeps waveform modes 0-7 on a small block. Note which ones flash, which ones look clean, and which do nothing.
6. Run `g`, then look at the trail, then run `c`. This shows how much ghosting 20 fast updates leave behind.
7. Run `+` a few times, or `a` for auto. Only the step count, map and goal areas should refresh.
8. Optional: `k` (non-blocking refresh), then `t` again; `z`/`u` (sleep and wake).

Paste the whole serial log back. The numbers decide the fast mode, the clean interval and the SPI clocks in `include/config.h`.

## Status

Compiles for all 3 environments. **Nothing has run on hardware yet.** Everything below is unverified:

- ink polarity and byte order on the wire
- the DU and GL16 mode numbers
- SPI clocks above 4 MHz
- the keep-1bpp mode
- waking from sleep with SYS_RUN
