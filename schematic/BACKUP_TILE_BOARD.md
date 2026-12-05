# Backup board: one tile module

A spare copy of **one tile's** circuit on its own **400-point half breadboard** (30 rows, a power rail pair on each side). If a tile's section of the main board fails, unplug that tile's motor, LEDs and ADC wire and plug them in here.

It is **tile A's section of the main board, hole for hole** (`WIRING.md` steps 2–4, rows 3–23). Only the LEDs, the capacitor and the GND bridge move, into rows 22–30. The circuit is unchanged from the schematic:
- two bridge rectifiers, one per motor coil
- the 10 kΩ / 2 kΩ divider
- isolation diode D9
- the capacitor
- 2 LEDs

![Backup board layout](backup_board_layout.svg)

PNG version: [backup_board_layout.png](backup_board_layout.png). To change it, edit and re-run `python3 schematic/make_backup_board.py`. It checks the layout against the one-tile circuit before drawing.

## Parts

| Qty | Part |
|---|---|
| 9 | 1N4001 or 1N4007 diode (D1–D8 bridges, D9 isolation) |
| 1 | 10 kΩ (brown-black-orange) |
| 1 | 2 kΩ (red-black-red) |
| 2 | 220 Ω (red-red-brown) |
| 2 | LEDs (red or yellow light most easily) |
| 1 | 100 µF electrolytic capacitor, 25 V or higher |
| 6 | short jumpers: 4 grey for GND, 2 orange for VGEN/VLED (any colour except red, black, green or blue, the motor colours) |
| 4 | Dupont leads for the motor wires (or move the tile's existing ones) |
| 2 | leads to the ESP board: GND and ADC |

**Diode count:** the main board already uses 18. This board needs 9 more, so 27 in total. If you don't have 27, build only bridge 1 (D1–D4) plus D9, which is 5 diodes. That gives one coil, about half the energy, and counting still works.

## Read first

- **Strips:** in each row, holes a–e are connected and holes f–j are connected. Nothing connects across the centre gap except the orange `15e ↔ 15f` jumper.
- **Rails:** "top" = the pair next to column a, "bottom" = the pair next to column j.
  - top −: GND
  - bottom −: GND
  - bottom +: VLED (after D9)
  - top +: **unused, leave empty**
- **Diodes:** the silver band is the cathode. **Every band points toward the higher row number.**
- **The motor's red and black wires are coil wires**, not power or ground. They only go in the strip holes below.

## Step 1: GND rails

- [ ] Grey jumper: top − rail (row 30) ↔ bottom − rail (row 30)

## Step 2: bridge 1 (coil 1, top half)

| Part | Anode (plain end) | Cathode (band) |
|---|---|---|
| D1 | `7c` | `15c` |
| D2 | `11b` | `15b` |
| D3 | `3d` | `7d` |
| D4 | `3e` | `11e` |

- [ ] D1 · [ ] D2 · [ ] D3 · [ ] D4
- [ ] Grey jumper: `3a` → top − rail

## Step 3: bridge 2 (coil 2, bottom half)

| Part | Anode (plain end) | Cathode (band) |
|---|---|---|
| D5 | `7h` | `15h` |
| D6 | `11i` | `15i` |
| D7 | `3g` | `7g` |
| D8 | `3f` | `11f` |

- [ ] D5 · [ ] D6 · [ ] D7 · [ ] D8
- [ ] Grey jumper: `3j` → bottom − rail

## Step 4: VGEN, divider, D9, VLED

- [ ] Orange jumper: `15e` ↔ `15f` (crosses the gap). Row 15 is now **VGEN**.
- [ ] 10 kΩ: `15d` ↔ `19d`
- [ ] 2 kΩ: `19c` ↔ `23c`
- [ ] Grey jumper: `23a` → top − rail
- [ ] D9: anode `15g`, band `19g`
- [ ] Orange jumper: `19j` → **bottom + rail** (the outer one, red line). Bottom row 19 is now **VLED**.
- [ ] Leave `19a` free for the ADC wire. Top row 19 is **ADC**.

## Step 5: LEDs and capacitor (the only part that differs from the main board)

| Part | From | To |
|---|---|---|
| 220 Ω (LED 1) | bottom + rail (row 22) | `22j` |
| LED 1 | long leg `22i` | short leg → bottom − rail (row 25) |
| 220 Ω (LED 2) | bottom + rail (row 25) | `25j` |
| LED 2 | long leg `25i` | short leg → bottom − rail (row 28) |
| 100 µF cap | **+ leg** in the bottom + rail (row 29) | **stripe (−) leg** in the bottom − rail (row 29) |

- [ ] LED 1 · [ ] LED 2 · [ ] cap. To use the LEDs in the tile plate, extend their legs with Dupont leads and plug the lead ends in where the legs were.

## Step 6: motor wires

| Coil | Wires | Holes |
|---|---|---|
| coil 1 | green, black | `11a`, `7a` |
| coil 2 | blue, red | `7j`, `11j` |

Either wire of a pair can go in either of its two holes.

## Step 7: test before connecting the ESP

- [ ] Flick the motor shaft: both LEDs blink.
- [ ] Multimeter, black probe on GND. Flicking the shaft, VGEN (`15a`) shows a few volts and **ADC (`19b`) stays under 3 V**.
- [ ] The shaft turns only slightly stiffer than when unplugged. If it's very stiff, a diode is backwards or both wires of a coil are in the same row.

## Step 8: swap it in

With the ESP's USB unplugged:
1. Pull the failed tile's motor leads, LED leads and ADC wire off the main board.
2. Plug the motor into this board (step 6).
3. Connect:
   - this board's **top − rail → ESP GND**
   - **`19a` → GPIO1** if it replaces **tile A**, or **GPIO2** if it replaces **tile B**

Nothing else changes, firmware included. The divider is the same ÷6.
