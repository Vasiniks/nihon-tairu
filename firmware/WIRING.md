# E-paper wiring: Waveshare 6" HD HAT → Freenove ESP32-S3

Display: Waveshare 6" HD e-Paper HAT (IT8951 controller, 1448x1072).
Board: Freenove ESP32-S3 WROOM.
Firmware: `firmware/` (PlatformIO, environment `main`).

## Connections (8 wires)

| HAT pin | ESP32-S3 pin | Notes |
|---|---|---|
| 5V | **5V** | The HAT needs 5V, not 3V3 |
| GND | **GND** | |
| MOSI | **GPIO 11** | |
| MISO | **GPIO 13** | If it doesn't work, swap MOSI and MISO first |
| SCK | **GPIO 12** | |
| CS | **GPIO 10** | |
| RST | **GPIO 9** | |
| HRDY (may be labelled BUSY) | **GPIO 8** | |

The HAT's signal pins use 3.3V logic, so they connect straight to the ESP. You don't need level shifters.

These pins don't clash with the StepTile circuit in `schematic/`, which uses GPIO 1 and 2.

## Before you start

- [ ] Unplug the ESP's USB while you wire.
- [ ] Set the HAT's **interface switch to SPI**. If it's on I80 or I2C, the display won't respond at all.
- [ ] Leave the camera connector on the Freenove board empty. It shares GPIO 8–13.
- [ ] Handle the flat ribbon between the panel and the adapter board gently. It's fragile, so tape the panel down so it doesn't flex.

## Tips that make it work first time

1. **Keep the wires short**, under 10–15 cm if you can. Put the ESP right next to the HAT. Long jumpers are what stops the SPI clock going above 4 MHz.
2. **Run a GND wire alongside the SPI wires** (SCK, MOSI, MISO), or twist SCK together with a ground wire.
3. **Don't move SPI to other pins.** GPIO 10–13 are the S3's dedicated fast SPI pins. Other pins go through a slower internal routing.
4. **Leave GPIO 35–37 alone.** The board's PSRAM uses them.
5. **Wire in this order:** GND and 5V first, then the 4 SPI wires, then RST and HRDY. Plug the USB in last.

## Flash and check

Use the USB-C port labelled **COM / UART**, not the native USB port.

```
cd firmware
pio run -t upload -e main
pio device monitor        # 115200 baud
```

PlatformIO comes with the VS Code extension. If `pio` isn't on your PATH, use `~/.platformio/penv/bin/pio`.

When it boots, the panel clears and shows a sample sign. In the serial monitor, type `i` and press Enter. **If it reports `Panel 1448 x 1072`, the wiring is correct.** Then work through "First session with the hardware" in `firmware/README.md`.

## If it says "No sane answer from the IT8951"

Work through these in order:

1. **Swap the MOSI and MISO wires.** This was the bug in the previous e-paper project.
2. **Check the interface switch** is set to SPI.
3. **Check the HAT has 5V** and that the HAT and ESP share GND.
4. **Check each signal wire** against the table, and make sure HRDY is on GPIO 8.
5. Type `i` to retry without re-flashing.

If you wired it with the old alternative pins (SCK 4, MISO 5, MOSI 6, CS 7, RST 15, HRDY 16), flash with `-e alt_wiring` instead.
