# StepTile: breadboard build checklist (2 tiles)

Hack the Ridge 2026. Two footstep tiles, **A** and **B**. Each has its own NEMA17 motor used as a generator, and **one** ESP32-S3 reads both: tile A on **GPIO1**, tile B on **GPIO2**. Follow the steps in order and tick them off. Every hole is named **row number + letter** (e.g. `15c`), exactly as printed on the board.

![Circuit schematic](steptile_schematic.svg)

![Breadboard layout](breadboard_layout.svg)

PNG versions, if the SVGs don't show: [schematic](steptile_schematic.png) · [breadboard](breadboard_layout.png).
To change the drawings, edit and re-run `python3 schematic/make_diagrams.py`. The script also checks that the breadboard wiring matches the schematic for both tiles. It makes the PNGs with headless Google Chrome; without Chrome it still writes the SVGs.

---

## Read this first (2 minutes)

- **Where things go:** tile A = rows **3–23**, tile B = rows **27–47** (the same pattern shifted 24 rows), LEDs = rows **51–60**.
- **Strips:** in each numbered row, holes **a–e** are connected to each other, and holes **f–j** are connected to each other. Nothing connects across the centre gap. The only things that cross the gap are the two red VGEN jumpers, `15e ↔ 15f` (tile A) and `39e ↔ 39f` (tile B).
- **Orientation doesn't matter.** Go by the printed hole names, not left/right.
- **Rails:** "top rails" = the pair next to column **a**; "bottom rails" = the pair next to column **j**. Any hole along a rail is the same node, so the row given for a rail hole is just a suggestion.
  | Rail | What it carries |
  |---|---|
  | top **+** (red line) | **VLED_B**: tile B only (after D19): cap CB +, LED_B1/B2 resistors |
  | top **−** (blue line) | GND |
  | bottom **−** (blue line) | GND |
  | bottom **+** (red line) | **VLED_A**: tile A only (after D9): cap CA +, LED_A1/A2 resistors |

  **Nothing else goes on the + rails.** The ESP's 3V3 is not used at all. The two + rails must **never** touch each other.

  The drawing has − on the inside and + on the outside of each pair. Boards differ, so if yours is the other way round, follow the red (+) and blue (−) lines.
- **Split rails:** look at the red/blue lines along the rails. If a line has a break in the middle of the board, that rail is split in two halves. Put a short jumper across the break on **all four** rails before you start (+ to +, − to −, on the same side only).
- **Diodes (D1–D9 and D11–D19, 1N4001 or 1N4007):** the silver band is the cathode. **In this layout, every diode's band points toward the higher row number** (to the right in the drawing).
- **Resistors** go either way round. 10 kΩ = brown-black-orange, 2 kΩ = red-black-red, 220 Ω = red-red-brown.
- **LEDs:** long leg = + (anode), short leg / flat side of the rim = −.

### Parts

| Qty | Part |
|---|---|
| 18 | 1N4001 or 1N4007 diode (tile A: D1–D8 bridges, D9 isolation · tile B: D11–D18 bridges, D19 isolation) |
| 2 | 10 kΩ (R1, R3) |
| 2 | 2 kΩ (R2, R4) |
| 4 | 220 Ω (one per LED) |
| 4 | LEDs, 2 per tile (red/yellow light most easily) |
| 0–2 | electrolytic capacitors, ≥ 25 V (optional, one per tile) |
| 4 red, 7 black | short jumpers |
| 8 | Dupont leads for the motor wires (4 per motor) |
| 3 | Dupont leads to the ESP32-S3 (GND, GPIO1, GPIO2) |
| 8 (optional) | Dupont leads to extend the LEDs into the tile plates (2 per LED) |

### Short on diodes?

With only **10** diodes, build just **bridge 1 + D9** (tile A) and **bridge 3 + D19** (tile B): one coil per motor. Leave out D5–D8 and D15–D18, and leave coils A2 and B2 unplugged. You get about half the energy per step, but the LEDs still blink and counting still works. Keep everything else, **including the red `15e ↔ 15f` and `39e ↔ 39f` jumpers** (D9 and R3 sit in the bottom half and need them).

---

## Step 0: find the coil pairs on BOTH motors (motors not plugged in)

- [ ] Tape-label the two motors **A** and **B**. Motor A goes in tile A, motor B in tile B.
- [ ] **Motor A:** twist or touch two wires together and turn the shaft. If it suddenly gets **hard to turn**, those two wires are one coil. Try combinations until you find both pairs. (With a multimeter: a pair reads a few ohms; wires from different coils read open.) Label one pair **A1**, the other **A2**.
- [ ] **Motor B:** same thing. Label its pairs **B1** and **B2**.
- Colours vary by vendor; only the pairing matters. Either wire of a pair can go in either of its two holes.

## Step 1: GND rails

- [ ] **Black jumper:** top − rail (row 61) ↔ bottom − rail (row 61). Both GND rails are now one node.
- [ ] If your rails are split (see above), add the jumpers across the breaks now, on all four rails.

## Step 2: tile A, bridge 1 (coil A1, top half, D1–D4)

| Part | Anode (plain end) | Cathode (band) |
|---|---|---|
| D1 | `7c` | `15c` |
| D2 | `11b` | `15b` |
| D3 | `3d` | `7d` |
| D4 | `3e` | `11e` |

- [ ] D1: anode in `7c`, cathode (band) in `15c`
- [ ] D2: anode in `11b`, cathode (band) in `15b`
- [ ] D3: anode in `3d`, cathode (band) in `7d`
- [ ] D4: anode in `3e`, cathode (band) in `11e`
- [ ] **Black jumper:** `3a` → top − rail (the hole right above row 3)
- [ ] Check: row 15 has **two bands** (DC+). Row 3 has **two plain ends** (DC−, now on GND). Rows 7 and 11 each have one plain end and one band (the AC inputs).

## Step 3: tile A, bridge 2 (coil A2, bottom half, D5–D8), the mirror image of bridge 1

| Part | Anode (plain end) | Cathode (band) |
|---|---|---|
| D5 | `7h` | `15h` |
| D6 | `11i` | `15i` |
| D7 | `3g` | `7g` |
| D8 | `3f` | `11f` |

- [ ] D5: anode in `7h`, cathode (band) in `15h`
- [ ] D6: anode in `11i`, cathode (band) in `15i`
- [ ] D7: anode in `3g`, cathode (band) in `7g`
- [ ] D8: anode in `3f`, cathode (band) in `11f`
- [ ] **Black jumper:** `3j` → bottom − rail (the hole right below row 3)

## Step 4: tile A, divider, D9 and VLED_A

- [ ] **Red jumper:** `15e` ↔ `15f` (across the centre gap). Top row 15 + bottom row 15 together are now **VGEN_A**.
- [ ] R1 10 kΩ: `15d` ↔ `19d`
- [ ] R2 2 kΩ: `19c` ↔ `23c`
- [ ] **Black jumper:** `23a` → top − rail (above row 23)
- [ ] Leave `19a` free: the ESP's yellow wire goes there in step 12. Top row 19 is **ADC_A**.
- [ ] D9: anode in `15g`, cathode (band) in `19g`. Bottom row 19 is now **VLED_A**.
- [ ] **Red jumper:** `19j` → **bottom + rail** (row 21, the outer rail with the red line). It passes over the − rail; **do not** plug it into the − rail.
- VLED_A is reached **only** through D9.

## Step 5: tile B, bridge 3 (coil B1, top half, D11–D14)

Same as step 2, 24 rows further on.

| Part | Anode (plain end) | Cathode (band) |
|---|---|---|
| D11 | `31c` | `39c` |
| D12 | `35b` | `39b` |
| D13 | `27d` | `31d` |
| D14 | `27e` | `35e` |

- [ ] D11: anode in `31c`, cathode (band) in `39c`
- [ ] D12: anode in `35b`, cathode (band) in `39b`
- [ ] D13: anode in `27d`, cathode (band) in `31d`
- [ ] D14: anode in `27e`, cathode (band) in `35e`
- [ ] **Black jumper:** `27a` → top − rail (above row 27)
- [ ] Check: row 39 has **two bands**, row 27 has **two plain ends**.

## Step 6: tile B, bridge 4 (coil B2, bottom half, D15–D18)

| Part | Anode (plain end) | Cathode (band) |
|---|---|---|
| D15 | `31h` | `39h` |
| D16 | `35i` | `39i` |
| D17 | `27g` | `31g` |
| D18 | `27f` | `35f` |

- [ ] D15: anode in `31h`, cathode (band) in `39h`
- [ ] D16: anode in `35i`, cathode (band) in `39i`
- [ ] D17: anode in `27g`, cathode (band) in `31g`
- [ ] D18: anode in `27f`, cathode (band) in `35f`
- [ ] **Black jumper:** `27j` → bottom − rail (below row 27)

## Step 7: tile B, D19, VLED_B and divider (halves swapped compared with tile A!)

Tile B's isolation diode is in the **top** half and its divider in the **bottom** half, so that VLED_B can reach the **top** + rail.

- [ ] **Red jumper:** `39e` ↔ `39f` (across the centre gap). Row 39 (both halves) is now **VGEN_B**.
- [ ] D19: anode in `39d`, cathode (band) in `43d`. Top row 43 is now **VLED_B**.
- [ ] **Red jumper:** `43a` → **top + rail** (row 41, the outer rail with the red line). It passes over the − rail; **do not** plug it into the − rail.
- [ ] R3 10 kΩ: `39g` ↔ `43g`
- [ ] R4 2 kΩ: `43h` ↔ `47h`
- [ ] **Black jumper:** `47j` → bottom − rail (below row 47)
- [ ] Leave `43f` free: the ESP's green wire goes there in step 12. Bottom row 43 is **ADC_B**.

## Step 8: LEDs, 2 per tile

Each LED: a 220 Ω from that tile's + rail into row N, then the LED from row N to the − rail 3 rows on. Tile A's LEDs hang off the **bottom** rails, tile B's off the **top** rails.

| LED | 220 Ω | LED long leg (+) | LED short leg (−) |
|---|---|---|---|
| LED_A1 | bottom + rail (row 51) → `51j` | `51i` | bottom − rail (row 54) |
| LED_A2 | bottom + rail (row 57) → `57j` | `57i` | bottom − rail (row 60) |
| LED_B1 | top + rail (row 51) → `51a` | `51b` | top − rail (row 54) |
| LED_B2 | top + rail (row 57) → `57a` | `57b` | top − rail (row 60) |

- [ ] LED_A1 · [ ] LED_A2 · [ ] LED_B1 · [ ] LED_B2
- For testing, the LEDs can sit straight on the board. **In the tiles:** each tile's 2 LEDs go in its plate's 2 LED holes. Extend both legs with Dupont leads and plug the lead ends where the legs were (long-leg lead → `51i`, short-leg lead → − rail, and so on). Mark the long-leg lead.
- Red/yellow LEDs light at ~2 V; white/blue need ~3 V. **Red/yellow light more easily from a weak step.**

## Step 9: capacitors (OPTIONAL, works with none)

- [ ] Leave these out for the first test.
- One cap per tile, straight across **that tile's own** rail pair, **+ leg in the + rail, stripe (−) leg in the − rail**:
  - CA (tile A): bottom + rail / bottom − rail, e.g. row 25
  - CB (tile B): top + rail / top − rail, e.g. row 25
- 0 to a few hundred µF, rated **≥ 25 V**. 10 µF caps in parallel add up.
- Swap them one at a time. **Before pulling one out, discharge it:** hold a 220 Ω across its two legs (or across that pair of rails) for a second.

## Step 10: motor wires (Dupont leads)

- [ ] Motor A, coil A1: one wire in `7a`, the other in `11a` (either way round)
- [ ] Motor A, coil A2: one wire in `7j`, the other in `11j`
- [ ] Motor B, coil B1: one wire in `31a`, the other in `35a`
- [ ] Motor B, coil B2: one wire in `31j`, the other in `35j`

## Step 11: TEST before connecting the ESP

The ESP is **not** connected yet.

- [ ] Quick look: every diode band points to the higher row number. Red jumpers `15e–15f` and `39e–39f` are in. D9's band is in `19g`, D19's band in `43d`. `19j` goes to the **bottom** + rail, `43a` to the **top** + rail. Nothing joins the two + rails.
- [ ] **Flick motor A's shaft by hand.** LED_A1 and LED_A2 should blink. **LED_B1/B2 must stay dark.**
- [ ] **Flick motor B's shaft.** LED_B1 and LED_B2 should blink. **LED_A1/A2 must stay dark.**
- [ ] Multimeter on DC volts, black probe in any − rail hole:
  - **VGEN_A** (`15a`) and **VGEN_B** (`39a`): flicking that tile's motor should show a few volts.
  - **ADC_A** (`19b`) and **ADC_B** (`43j`, or touch R3's lead at `43g`): **must stay below 3 V**, even with your hardest flick. Each should read about its VGEN ÷ 6.
  - A meter is slow and misses the peak. If an ADC node ever reads above about 2 V, swap that tile's 10 kΩ (R1 or R3) for 15 kΩ (÷8.5) or 22 kΩ (÷12), and change that tile's ×6 factor in the firmware to match.
- [ ] Each shaft should turn only a bit stiffer than with its motor unplugged. If one is **very** hard to turn, there is a short: see troubleshooting.

## Step 12: connect the ESP32-S3 (it stays OFF the breadboard)

Unplug the ESP's USB while wiring.

- [ ] **Black:** ESP **GND** → top − rail (row 29). Shared ground for both tiles.
- [ ] **Yellow:** ESP **GPIO1** (pin labelled `1`) ← `19a` (ADC_A, tile A).
- [ ] **Green:** ESP **GPIO2** (pin labelled `2`) ← `43f` (ADC_B, tile B).
- [ ] ESP **3V3**: **leave it unconnected.** Nothing on the board uses it.
- [ ] Plug the USB-C port labelled **COM / UART** into the laptop. This is the ESP's **only** power.
- Never put any other motor-side wire on an ESP pin. The pin positions in the drawing are not to scale. Find `GND`, `1`, `2` on the board's silkscreen.
- The firmware reads tile A on GPIO1 and tile B on GPIO2 and multiplies each by 6 (the divider).

---

## Final cross-check: every hole in use

| Row | Top half (a–e) | Bottom half (f–j) |
|---|---|---|
| 3 | `a` black → top − · `d` D3 anode · `e` D4 anode | `f` D8 anode · `g` D7 anode · `j` black → bottom − |
| 7 | `a` motor A (A1) · `c` D1 anode · `d` D3 band | `g` D7 band · `h` D5 anode · `j` motor A (A2) |
| 11 | `a` motor A (A1) · `b` D2 anode · `e` D4 band | `f` D8 band · `i` D6 anode · `j` motor A (A2) |
| 15 (VGEN_A) | `b` D2 band · `c` D1 band · `d` R1 · `e` red ↔ 15f | `f` red ↔ 15e · `g` D9 anode · `h` D5 band · `i` D6 band |
| 19 | `a` yellow → GPIO1 · `c` R2 · `d` R1 (**ADC_A**) | `g` D9 band · `j` red → bottom + rail (**VLED_A**) |
| 23 | `a` black → top − · `c` R2 | (empty) |
| 27 | `a` black → top − · `d` D13 anode · `e` D14 anode | `f` D18 anode · `g` D17 anode · `j` black → bottom − |
| 31 | `a` motor B (B1) · `c` D11 anode · `d` D13 band | `g` D17 band · `h` D15 anode · `j` motor B (B2) |
| 35 | `a` motor B (B1) · `b` D12 anode · `e` D14 band | `f` D18 band · `i` D16 anode · `j` motor B (B2) |
| 39 (VGEN_B) | `b` D12 band · `c` D11 band · `d` D19 anode · `e` red ↔ 39f | `f` red ↔ 39e · `g` R3 · `h` D15 band · `i` D16 band |
| 43 | `a` red → top + rail (**VLED_B**) · `d` D19 band | `f` green → GPIO2 · `g` R3 · `h` R4 (**ADC_B**) |
| 47 | (empty) | `h` R4 · `j` black → bottom − |
| 51 / 57 | `a` 220 Ω (from top +) · `b` LED_B long leg | `i` LED_A long leg · `j` 220 Ω (from bottom +) |

Rails:
- top − (GND) = row 3, 23, 27, 29 (ESP GND), 54/60 (LED_B short legs), 61 (bridge), 25 (CB −, optional)
- top + (VLED_B) = row 41 (from `43a`), 51/57 (220 Ω to LED_B), 25 (CB +, optional)
- bottom − (GND) = row 3, 27, 47, 54/60 (LED_A short legs), 61 (bridge), 25 (CA −, optional)
- bottom + (VLED_A) = row 21 (from `19j`), 51/57 (220 Ω to LED_A), 25 (CA +, optional)

The diode bodies lie over a few holes in rows that are in use: `11c`, `7e`, `11h`, `7f`, `35c`, `31e`, `35h`, `31f`. Leave those empty.

## Troubleshooting

- **No LED blink at all on a tile.**
  - Flick faster: a slow turn makes less than the ~2 V an LED needs.
  - Is the LED backwards? The long leg goes in row N (`i` for tile A, `b` for tile B), the short leg in the − rail.
  - Is the isolation diode backwards? D9's band must be in `19g`, D19's band in `43d`.
  - Did `19j` or `43a` land in a − rail by mistake? They belong in the **+** rails.
  - Pull out the caps: big caps soak up a weak step.
  - Redo step 0: the two wires in `7a`/`11a` (or `31a`/`35a`) must be one coil.
- **Tile B's LEDs light when you step on tile A (or the other way round):** the two VLED rails are touching, or a jumper is on the wrong rail. `19j` → **bottom** + rail, `43a` → **top** + rail. Check nothing joins the top + and bottom + rails (a split-rail jumper going top-to-bottom, a cap across the wrong pair, an LED resistor in the wrong + rail).
- **Wrong tile counted:** the GPIO1 and GPIO2 wires are swapped. Yellow from `19a` goes to pin **1**, green from `43f` to pin **2**.
- **Both tiles count on one step:** VGEN_A and VGEN_B are touching (a stray jumper between rows 15 and 39, or between top row 19 and bottom row 43), or the ESP GND wire is missing.
- **Shaft very hard to turn, little or no output:** a short across a coil. Either both wires of a pair are in the same row, or a diode is backwards. Re-check every band against the tables.
- **LEDs blink but the ESP sees nothing.**
  - Check the ESP GND → top − rail wire (shared ground).
  - Yellow `19a` → pin labelled **1**, green `43f` → pin labelled **2**.
  - Check the firmware reads GPIO1 (tile A) and GPIO2 (tile B).
- **ESP counts steps when nothing moves (noise):** that tile's 2 kΩ or its GND jumper is missing (tile A: R2 `19c–23c` + `23a`; tile B: R4 `43h–47h` + `47j`), or the ground isn't shared.
- **Spikes weaker than expected, or only one coil works:** check that tile's red VGEN jumper (`15e ↔ 15f` / `39e ↔ 39f`) and its bottom-bridge GND jumper (`3j` / `27j`).
- **An ADC node reads above ~2 V on the meter:** use a bigger R1/R3 (see step 11) before connecting the ESP.
- **One end of the board is dead:** the rails are split. Jumper across the break on all four rails.
- **Anything gets warm:** unplug the USB. Check the ESP's 3V3 pin is not connected, and that no jumper shorts a + rail to a − rail.
