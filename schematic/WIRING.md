# StepTile: breadboard build checklist

Hack the Ridge 2026. Follow the steps in order and tick them off. Every hole is named **row number + letter** (e.g. `15c`), exactly as printed on the board.

![Circuit schematic](steptile_schematic.svg)

![Breadboard layout](breadboard_layout.svg)

PNG versions, if the SVGs don't show: [schematic](steptile_schematic.png) · [breadboard](breadboard_layout.png).
To change the drawings, edit and re-run `python3 schematic/make_diagrams.py`. The script also checks that the breadboard wiring matches the schematic.

---

## Read this first (2 minutes)

- **Strips:** in each numbered row, holes **a–e** are connected to each other, and holes **f–j** are connected to each other. Nothing connects across the centre gap. The only thing that crosses the gap is the red VGEN jumper `15e ↔ 15f`.
- **Orientation doesn't matter.** Go by the printed hole names, not left/right.
- **Rails:** "top rails" = the pair next to column **a**; "bottom rails" = the pair next to column **j**. Any hole along a rail is the same node, so the row given for a rail hole is just a suggestion.
  | Rail | What it carries |
  |---|---|
  | top **+** (red line) | **ESP 3V3 only** (only for the optional IR sensor). **Never connect anything from the motor side here.** |
  | top **−** (blue line) | GND |
  | bottom **−** (blue line) | GND (cap −, LED short legs) |
  | bottom **+** (red line) | **VLED** (after D9): cap +, LED resistors |

  The drawing has − on the inside and + on the outside of each pair. Boards differ, so if yours is the other way round, follow the red (+) and blue (−) lines.
- **Split rails:** look at the red/blue lines along the rails. If a line has a break in the middle of the board, that rail is split in two halves. Put a short jumper across the break on all four rails before you start.
- **Diodes (D1–D9, 1N4001 or 1N4007):** the silver band is the cathode. **In this layout, every diode's band points toward the higher row number** (to the right in the drawing).
- **Resistors** go either way round. 10 kΩ = brown-black-orange, 2 kΩ = red-black-red, 220 Ω = red-red-brown.
- **LEDs:** long leg = + (anode), short leg / flat side of the rim = −.

### Parts

| Qty | Part |
|---|---|
| 9 | 1N4001 or 1N4007 diode (D1–D8 bridges, D9 isolation) |
| 1 | 10 kΩ (R1) |
| 1 | 2 kΩ (R2) |
| 4+ | 220 Ω (one per LED) |
| 4+ | LEDs (red/yellow light most easily) |
| 0–n | electrolytic capacitors, ≥ 25 V (optional) |
| 2 red, 4 black | short jumpers |
| 4 | Dupont leads for the motor wires |
| 2 (+3 optional) | Dupont leads to the ESP32-S3 (+ IR sensor) |

---

## Step 0: find the motor coil pairs (motor not plugged in)

- [ ] Twist or touch two motor wires together and turn the shaft. If it suddenly gets **hard to turn**, those two wires are one coil. Try combinations until you find both pairs. (With a multimeter: a pair reads a few ohms; wires from different coils read open.)
- [ ] Tape-label one pair **A** (wires A1, A2) and the other **B** (wires B1, B2). Colours vary by vendor; only the pairing matters. Either wire of a pair can go in either of its two holes.

## Step 1: GND rails

- [ ] **Black jumper:** top − rail (row 61) ↔ bottom − rail (row 61). Both GND rails are now one node.
- [ ] If your rails are split (see above), add the jumpers across the breaks now.

## Step 2: Bridge A (top half, D1–D4)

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

## Step 3: Bridge B (bottom half, D5–D8), the mirror image of bridge A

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

## Step 4: join both bridges (VGEN)

- [ ] **Red jumper:** `15e` ↔ `15f` (across the centre gap). Top row 15 + bottom row 15 together are now **VGEN**.

## Step 5: divider (VGEN → ADC → GND)

- [ ] R1 10 kΩ: `15d` ↔ `19d`
- [ ] R2 2 kΩ: `19c` ↔ `23c`
- [ ] **Black jumper:** `23a` → top − rail (above row 23)
- [ ] Leave `19a` free: the ESP's yellow ADC wire goes there in step 10. Top row 19 is the **ADC** node.

## Step 6: isolation diode D9 and VLED

- [ ] D9: anode in `15g`, cathode (band) in `19g`. Bottom row 19 is now **VLED**.
- [ ] **Red jumper:** `19j` → **bottom + rail** (row 21, the outer rail with the red line). It passes over the − rail; **do not** plug it into the − rail.
- [ ] VLED is reached **only** through D9. Nothing else in row 19 bottom, nothing from VGEN on the bottom + rail.

## Step 7: LED branches (do 1–2 first, add more later)

Each branch: a 220 Ω from the bottom + rail up into row N, then an LED from row N down to the bottom − rail.

| Branch | 220 Ω | LED long leg (+) | LED short leg (−) |
|---|---|---|---|
| LED1 | bottom + rail (row 33) → `33j` | `33i` | bottom − rail (row 36) |
| LED2 | bottom + rail (row 39) → `39j` | `39i` | bottom − rail (row 42) |
| LED3 | bottom + rail (row 45) → `45j` | `45i` | bottom − rail (row 48) |
| LED4 | bottom + rail (row 51) → `51j` | `51i` | bottom − rail (row 54) |

- [ ] LED1 · [ ] LED2 · [ ] LED3 · [ ] LED4. More branches: same pattern in any free row (×N, add as many as you like).
- Red/yellow LEDs light at ~2 V; white/blue need ~3 V. **Red/yellow light more easily from a weak step.**

## Step 8: capacitor bank (OPTIONAL, works with none)

- [ ] Leave this out for the first test.
- Each cap goes straight across the bottom rails: **+ leg in the bottom + rail (VLED), stripe (−) leg in the bottom − rail (GND).** Suggested spots: rows 24, 27, 30 (any free rail holes work).
- 0 to a few hundred µF total, rated **≥ 25 V**. 10 µF caps in parallel add up.
- Swap them one at a time. **Before pulling one out, discharge it:** hold a 220 Ω across its two legs (or across the two bottom rails) for a second.

## Step 9: motor wires (Dupont leads)

- [ ] Pair A: one wire in `7a`, the other in `11a` (either way round)
- [ ] Pair B: one wire in `7j`, the other in `11j` (either way round)

## Step 10: TEST before connecting the ESP

The ESP is **not** connected yet. Do this before step 11.

- [ ] Quick look: **nothing** on the top + rail. Every diode band points to the higher row number. Red jumper `15e–15f` is in. D9 band is in `19g`.
- [ ] **Spin the shaft by hand** (a quick flick). **The LEDs should blink.** Try a red or yellow LED if white doesn't light.
- [ ] Multimeter on DC volts, black probe in any − rail hole:
  - red probe on **VGEN** (`15a`): flicking the shaft should show a few volts.
  - red probe on **ADC** (`19b`): **must stay below 3 V**, even with your hardest flick. It should read about VGEN ÷ 6.
  - A meter is slow and misses the peak. If ADC ever reads above about 2 V, swap R1 for 15 kΩ (÷8.5) or 22 kΩ (÷12) and change the ×6 factor in the firmware to match.
- [ ] The shaft should turn only a bit stiffer than with the motor unplugged. If it's **very** hard to turn, there is a short: see troubleshooting.

## Step 11: connect the ESP32-S3 (it stays OFF the breadboard)

Unplug the ESP's USB while wiring.

- [ ] **Black:** ESP **GND** → top − rail (row 33). Shared ground.
- [ ] **Yellow:** ESP **GPIO1** (pin labelled `1`) → `19a`. Never put any other motor-side wire on an ESP pin.
- [ ] Plug the USB-C port labelled **COM / UART** into the laptop. This is the ESP's **only** power.
- [ ] ESP **3V3**: leave it unconnected unless you use the IR sensor (step 12). It must **never** touch the motor side.
- The pin positions in the drawing are not to scale. Find `3V3`, `GND`, `1`, `2` on the board's silkscreen.

## Step 12 (OPTIONAL fallback): HW-201 IR sensor, only if the generator fails

- [ ] **Orange:** ESP **3V3** → top + rail (row 36)
- [ ] IR **VCC** → top + rail (row 53)
- [ ] IR **GND** → top − rail (row 51)
- [ ] **Purple:** IR **OUT** → ESP **GPIO2** (direct, female-female lead)
- OUT is **active LOW**: it goes LOW when a foot or object is in front. The pin order on the module may differ from the drawing, so read its labels.

---

## Final cross-check: every hole in use

| Row | Top half (a–e) | Bottom half (f–j) |
|---|---|---|
| 3 | `a` black → top − · `d` D3 anode · `e` D4 anode | `f` D8 anode · `g` D7 anode · `j` black → bottom − |
| 7 | `a` motor A · `c` D1 anode · `d` D3 band | `g` D7 band · `h` D5 anode · `j` motor B |
| 11 | `a` motor A · `b` D2 anode · `e` D4 band | `f` D8 band · `i` D6 anode · `j` motor B |
| 15 (VGEN) | `b` D2 band · `c` D1 band · `d` R1 · `e` red ↔ 15f | `f` red ↔ 15e · `g` D9 anode · `h` D5 band · `i` D6 band |
| 19 | `a` yellow → GPIO1 · `c` R2 · `d` R1 (**ADC**) | `g` D9 band · `j` red → bottom + rail (**VLED**) |
| 23 | `a` black → top − · `c` R2 | (empty) |
| 33 / 39 / 45 / 51 | (empty) | `i` LED long leg · `j` 220 Ω |

Rails: top − = row 3, 23, 33 (ESP GND), 51 (IR GND), 61 (bridge) · top + = row 36 (ESP 3V3), 53 (IR VCC), both optional · bottom − = row 3, caps, 36/42/48/54 (LED short legs), 61 (bridge) · bottom + = row 21 (from 19j), caps, 33/39/45/51 (220 Ω).

The diode bodies lie over a few holes (`11c`, `7e`, `11h`, `7f`). Leave those empty.

## Troubleshooting

- **No LED blink at all.**
  - Flick faster: a slow turn makes less than the ~2 V an LED needs.
  - Is the LED backwards? The long leg goes in row N (`i`), the short leg in the − rail.
  - Is D9 backwards? Its band must be in `19g`.
  - Did the `19j` jumper land in the − rail by mistake? It belongs in the **+** rail.
  - Pull out the caps: big caps soak up a weak step.
  - Redo step 0: the two wires in `7a`/`11a` must be one coil.
- **Shaft very hard to turn, little or no output:** a short across a coil. Either both wires of a pair are in the same row, or a diode is backwards. Re-check every band against the tables.
- **LEDs blink but the ESP sees nothing.**
  - Check the ESP GND → top − rail wire (shared ground).
  - The yellow wire must go from `19a` to the pin labelled **1**, not 2.
  - Check the firmware reads GPIO1.
- **ESP counts steps when nothing moves (noise):** R2 (`19c–23c`) or its GND jumper (`23a`) is missing, or the ground isn't shared.
- **Spikes weaker than expected, or only one coil works:** check the red `15e ↔ 15f` jumper and bridge B's GND jumper (`3j`).
- **ADC reads above ~2 V on the meter:** use a bigger R1 (see step 10) before connecting the ESP.
- **One end of the board is dead:** the rails are split. Jumper across the break.
- **Anything gets warm:** unplug the USB. Check the top + rail carries only ESP 3V3 / IR VCC, and that no jumper shorts a + rail to a − rail.
