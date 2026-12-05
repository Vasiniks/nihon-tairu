# E-paper wiring as built (from photos, 2026-12-05)

Read from photos IMG_2554 (ESP32-S3 on a breadboard) and IMG_2555 (back of the HAT). This is a log of what was physically there, for whoever writes the final wiring docs. Each item is marked **seen** (clear in the photo) or **unsure** (can't confirm from the photos).

## The ESP32-S3 board (IMG_2554, left pin 8 confirmed in person)

**Freenove ESP32-S3 WROOM** (silkscreen: `FREENOVE`, `ESP32-S3 WROOM`), N8R8: 8 MB flash, 8 MB PSRAM. The module is an Espressif ESP32-S3-WROOM-1. It sits across the breadboard's centre gap, with both 20-pin headers in the breadboard.

### Header pinout (silkscreen, from the USB end)

| # | Left header | Right header |
|---|---|---|
| 1 | GND | 5V |
| 2 | 19 | 14 |
| 3 | 20 | 13 |
| 4 | 21 | 12 |
| 5 | 47 | 11 |
| 6 | 48 | 10 |
| 7 | 45 | 9 |
| 8 | 0 | 46 |
| 9 | 35\* | 3 |
| 10 | 36\* | 8 |
| 11 | 37\* | 18 |
| 12 | 38 | 17 |
| 13 | 39 | 16 |
| 14 | 40 | 15 |
| 15 | 41 | 7 |
| 16 | 42 | 6 |
| 17 | 2 | 5 |
| 18 | 1 | 4 |
| 19 | RX | EN |
| 20 | TX | 3V3 |

\* 35, 36 and 37 are marked with an asterisk on the board. The PSRAM uses them, so don't use them.

### Other features

- **Two USB-C ports.** The cable is in the left-hand one, next to the GND/19 side. It shows up on the Mac as `/dev/cu.usbmodem5A4E1299721`. That port name matches the board's USB-to-serial chip, so this is the **UART** port, the one for flashing and the serial monitor (inferred).
- **Buttons:** `BOOT / IO0` and `EN / RST`.
- **LEDs:** `ON` (power, lit in the photo), `RX`, `TX`, `IO2`, `48`.
- **Shared pins:** GPIO 2 has an onboard LED. GPIO 0 is the BOOT button. On this board, GPIO 4–18 are also wired to the camera connector.
- **Used by the StepTile circuit:** GPIO 1 (ADC, step sensing) and GPIO 2 (optional IR sensor). No clash with the e-paper pins.

## HAT SPI connector (IMG_2555): seen

The 8-pin cable on the HAT's `SPI` connector. Silkscreen labels with the cable wire colours:

| HAT pin | Cable colour |
|---|---|
| HRDY | purple |
| RST | white |
| CS | green |
| SCK | orange |
| MOSI | yellow |
| MISO | blue |
| GND | brown |
| 5V | grey |

## ESP32-S3 side (IMG_2554)

The wires go into the breadboard strip next to each ESP pin. Right header, from the USB end: `5V, 14, 13, 12, 11, 10, 9, 46, 3, 8, 18, ...`.

| ESP pin | Wire colour on the breadboard | Firmware expects | Status |
|---|---|---|---|
| 5V | red | HAT 5V | seen |
| 14 | (empty) | | seen |
| 13 | blue | MISO | seen |
| 12 | yellow | SCK | seen |
| 11 | orange | MOSI | seen |
| 10 | green | CS | seen |
| 9 | white | RST | seen |
| 8 | thin black | HRDY | seen (row lines up with pin 8) |
| GND (left header, top) or 19 | thin black | GND | **unsure**: the plug sits at the GND / GPIO 19 rows, and it may be one row off, in 19 |

## What doesn't add up

1. **The breadboard colours aren't the HAT cable's colours.** On the breadboard: red, blue, yellow, orange, green, white, and two thin black wires. HAT cable: purple, white, green, orange, yellow, blue, brown, grey. So there are extension jumpers in between, and the photos don't show where each one meets the HAT cable. If the colours carry straight through, then:
   - **yellow (HAT MOSI) is on ESP 12, and orange (HAT SCK) is on ESP 11.** That would be SCK and MOSI swapped. The firmware expects SCK on 12 and MOSI on 11.
2. **HRDY reads as floating on GPIO 8.** A firmware test with the pull-up and pull-down switched showed nothing driving the pin. So the thin black wire on 8 is not connected to a powered HRDY output. Possible causes:
   - it isn't connected through to the purple wire
   - it's in the wrong row
   - it goes somewhere else
3. **The ground wire may be in GPIO 19's row**, not GND. If so, the HAT and ESP don't share a ground, and nothing will work reliably.
4. **The HAT appears powered:** a red LED is lit on the blue board at the top right of IMG_2554.

## To confirm on the bench

- [ ] Trace each jumper from the ESP pin to its HAT wire. Write down the final pairs: HAT pin → wire colour(s) → ESP GPIO.
- [ ] Confirm the thin black wire on GPIO 8 ends at the purple HRDY wire.
- [ ] Confirm the ground wire is in the **GND** row, not 19, and goes to the brown wire.
- [ ] Confirm SCK (orange) → GPIO 12 and MOSI (yellow) → GPIO 11.
- [ ] The HAT's interface switch is set to SPI.

The firmware's pin map is in `firmware/include/config.h` (`PIN_MAP_DASHBOARD`). If the final wiring differs, change the pins there rather than rewiring.
