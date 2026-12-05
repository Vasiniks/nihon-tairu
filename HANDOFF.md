# Nihon no Tairu (日本のタイル): Handoff

Hack the Ridge, Saturday Dec 5, 2026. Theme: **City Sustainability**. Submission deadline: **5:30 PM** (aim to submit by 5:00).

This file is the single source of truth for the team (and for any Claude account picking up the work). Update the "Status" section as things get done.

---

## 1. The project in one line

A **footstep energy tile**, inspired by the energy-harvesting floors Japan has trialled at train station ticket gates. Each step spins a NEMA17 stepper motor used as a generator, which flashes LEDs in the tile, and an ESP32-S3 counts every step and sends the data to a live dashboard on the laptop.

## 2. Pitch / problem framing

- **Don't claim it powers the city.** Judges will know the energy per step is small (Pavegen, the best-known company doing this, recently went into administration).
- **The claim:** a sidewalk tile that **lights itself and counts the people walking over it**, with:
  - no wiring
  - no batteries
- **Why cities care:**
  - pedestrian counts are useful for planning walking and transit infrastructure
  - self-powered sensors and lights avoid trenching power to every device
- **Be upfront about the energy:** say the per-step number yourselves. Judges trust a team that names its own limits.
- **Scaling story:** more tiles mean more steps. The dashboard's cluster view shows a whole street of tiles lighting up as people cross, with totals for the street; a citywide view follows once the city simulator exists.

## 3. Decisions already made

- **Footstep tile, not shoes.**
  - Shoes: a NEMA17 is too heavy and bulky, there are no piezo discs in the kits, and a walking demo with wires is likely to fail.
- **Generator: NEMA17 17HS3401** (2 available, taken from the `breaker` project).
  - It makes a usable voltage even turned slowly (many poles), so a rack and pinion can drive it directly with no gear train.
  - Don't use the kit DC motors (small hobby motors, too weak).
  - Don't use the 28BYJ-48 (only one, and it's weaker).
- **Controller: Freenove ESP32-S3-WROOM.**
  - It hosts its own WiFi network ("NihonNoTairu") with a JSON API at `192.168.4.1/api/state`; the laptop dashboard reads it with `?tile=192.168.4.1`. This avoids the school WiFi. The ESP does not host the dashboard page.
  - USB serial to the laptop is the default data path (the dashboard uses Web Serial in Chrome/Edge).
  - Spare: a Raspberry Pi Pico (2 available, one from `breaker`), no WiFi, USB-only fallback.
- **The motor is the sensor.** Each step makes a voltage spike, so no separate step sensor is needed.
- **Capacitors:** currently only 10 µF (25 V / 50 V) on hand. Stack them in parallel (capacitance adds), and swap in bigger ones later if you get them.

## 4. Circuit

```
NEMA17 coil A ──► bridge rectifier A ─┐
                                       ├──► (+) rectified rail ──► 10k ──┬──► ESP32-S3 GPIO1 (ADC1)
NEMA17 coil B ──► bridge rectifier B ─┘                                  └──► 2k ──► GND
                                       │
                                       └──► 1N4001 (isolation diode) ──► capacitor bank (+) ──► LEDs (each with 220 Ω)
(−) rectified rail ──► GND (shared with ESP32 GND, capacitor (−), LED (−))
```

- **Finding the coils:** twist two motor wires together and turn the shaft. If it suddenly gets hard to turn, those two wires are one coil.
- **Bridge rectifiers:** 4 × 1N4001/1N4007 each. Two coils means 8 diodes, plus 1 isolation diode = 9. You have 11.
- **Why the isolation diode:** big capacitors smooth out the voltage and make steps hard to detect. Sensing **before** the diode means the ESP always sees a sharp spike per step, whatever capacitors are fitted. The divider also gives the spike a path to drain away.
- **Voltage divider (10k over 2k):** reduces the voltage 6×, so a 12 V spike reaches the ESP as 2 V. Safe up to about 18 V.
  - **Never** connect the motor straight to the ESP or the Pico. Their pins only take up to 3.3 V.
- **ESP32-S3 pins:**
  - **Two tiles (firmware 2.0.0):** tile A's divider on **GPIO1**, tile B's on **GPIO2**, each with its own bridges, isolation diode and LEDs. See `schematic/WIRING.md`.
  - **Avoid GPIO11–20** for analog. Those are on ADC2, which stops working while WiFi is on.
  - Many other pins on the Freenove board go to the camera connector.
- **Capacitor bank:**
  - Build it on a breadboard section or a female header strip so it's easy to swap.
  - The stripe (−) side goes to the − rail. Use ratings of 25 V or more (50 V preferred).
  - Discharge through a 220 Ω resistor before swapping.
- **Pico fallback:** the same circuit, with the divider going to **GP26** (ADC0).

## 5. Mechanism (as printed)

- **Tile:** a **hexagon, about 6 cm per side**: 100 mm across the flats, 115.5 mm corner to corner (57.7 mm sides in `cad/steptile_cad.py`), 70 mm tall. This is the size we want; the first tile is printed. The plate drops **18 mm** when pressed.
  - It's smaller than a foot. For the demo, press it with a hand or a careful heel, not a full step with body weight on one edge.
- **Rack and pinion:**
  - A vertical rack hangs from the underside of the top plate.
  - It meshes with a small pinion on the NEMA17's 5 mm D-shaft.
  - A small pinion means more motor rotation per press, which means higher voltage.
- **Motor mount:**
  - NEMA17 holes are 31 mm square, M3 screws.
  - The centre boss is 22 mm, so cut a hole of about 23 mm.
  - The motor lies horizontally on a vertical bracket that is printed as one piece with the base.
- **Rack guide:** a channel in the base behind the rack so it can't flex away from the pinion under load. This is the most important mechanical detail.
- **Return springs:** 3 tubes in the base, at alternate corners of the hexagon (the other three would sit behind the motor cable). Each holds a 6 mm spring (or foam); the plate's 3 pins slide in them. See section 13 for cutting the springs.
- **Rest height:** an M3 screw through the guide wall runs in a slot in the rack and stops the plate at exactly the rest height.
- **Printing:** see section 13 (one printer, 0.28 mm draft, 15% infill). Use cardboard for a second tile's plate if time is short.

## 6. Dashboard (on the laptop; the ESP32-S3 only sends data)

- **Shows:**
  - a big live step count
  - a tile graphic that flashes on every step
  - steps per minute
  - the peak voltage of the last step
  - energy for the last step and in total
  - a cluster view (many tiles as a honeycomb) and a city view waiting for the simulator
  - what was built and why: `docs/dashboard-context.md`
- **Serial output format** (for the USB fallback): `HELLO,nihon-no-tairu,<version>` at boot, then one line per step: `STEP,<count>,<peak_volts>,<energy_mJ>,<tile A|B>` (count = both tiles together).
- **Step detection:**
  - Read GPIO1 fast. Convert to real volts (× 6 for the divider).
  - A step is detected when the voltage crosses a threshold (firmware default 0.5 V real; set with `t <volts>` after measuring).
  - Then ignore new triggers for about **800 ms** (the "lockout"). The plate springing back up makes a second spike; this stops it being counted as a second step. Tune with the serial command `l <ms>` (see `firmware/README.md`).

## 7. Feasibility (honest numbers)

- A 70 kg person dropping 18 mm puts in about 12 J at most.
- We capture well under 1% of it: about **3 mJ (gentle press), 30 mJ (walking), 70 mJ (stomp)** per step. Full working in `docs/energy-budget.md`. **Quote these numbers in the pitch, and replace them with measured ones once the tile works.**
  - a walking step or stomp flashes the LEDs and makes a clean spike on the dashboard; a gentle press may not light the LEDs
  - not enough to run the ESP, which stays on USB power
  - the honest headline: about 80 steps a day would power a low-power pedestrian counter, so *the step pays for the sensor that counts the step*
- **Biggest risk: the mechanism.**
  - the rack staying meshed
  - the plate returning evenly
  - the pinion being small enough
- **Fallback:** if generation fails, the tile still counts steps with a kit sensor (IR obstacle sensor HW-201 or vibration switch SW-18020P), so there's still a finished demo.

## 8. Timeline

| Time | Goal |
|---|---|
| by 10:30 | Print started. Coil pairs found; flicking the shaft by hand lights an LED |
| 10:30–12:30 | Rectifiers + divider + ESP step detection working by hand-spinning the motor; dashboard basics |
| **12:30** | **Basic version done:** pressing the assembled rack by hand flashes the LEDs and updates the dashboard |
| 12:30–3:30 | Full tile assembled, springs tuned, second coil added, dashboard polished, more capacitors |
| **3:30** | **Stop adding features.** Bug fixes only |
| 3:30–4:45 | Backup demo video, slides, Devpost writeup |
| **by 5:00** | Submit (deadline 5:30). Rehearse the pitch |

## 9. Parts we're using (from the kit inventory + breaker)

- **From breaker:**
  - 2 × NEMA17 17HS3401
  - Pico #2 (spare)
- **Separate board:** Freenove ESP32-S3-WROOM
- **From the kits:**
  - 1N4001 ×6, 1N4007 ×5 (rectifiers + isolation diode)
  - 10 µF electrolytic ×16 (25 V / 50 V), to be added to or replaced with bigger capacitors
  - resistors: 10k, 2k (divider), 220 Ω (LEDs)
  - LEDs: white/yellow for the tile, plenty of each colour
  - breadboard, jumper wires, female header strip
  - fallback step sensors: HW-201 IR obstacle sensor, SW-18020P vibration switch
- **Not needed:** HK4100F relay, L293D, ULN2003, stepper drivers.

## 10. Context: last year's Hack the Ridge (2025) winners

- Almost all of them were AI software apps aimed at a specific user group.
  - 1st place, Ferdinand: an AI agent that turns speech into computer actions, for people with physical disabilities.
- FreeMesh (an ESP32 mesh network, Best Solo) was the only clearly hardware project.
- So a hands-on hardware demo stands out. Prize categories include Best Pitch and People's Choice.
- Gallery: https://hack-the-ridge.devpost.com/project-gallery

## 11. Sources for the pitch

- Pavegen claims about 3 J per footstep: https://www.pavegen.com/faq
- Pavegen criticism, and the company going into administration (Sept 30, 2026): https://en.wikipedia.org/wiki/Pavegen
- MacKay's critique of car energy plates (for why we do footsteps, not cars): https://en.wikipedia.org/wiki/Electro-kinetic_road_ramp

## 12. Decisions made on the day (Dec 5)

- **Repo:** https://github.com/Vasiniks/nihon-tairu (public). Project name **Nihon no Tairu (日本のタイル)**; the tile, WiFi ("NihonNoTairu") and dashboards use it too. File names keep the old working name "steptile". Collaborators: Cave5775, waterprisem.
- **Power:** ESP32 on USB from a laptop. Breadboard sits **outside** the tile, next to it, so caps can be swapped and judges can see the circuit.
- **Capacitors:** optional. A few hundred µF at most is fine: the LEDs flash straight from the motor; caps only add afterglow.
- **Tile (cad/steptile_cad.py, Fusion):** a **hexagon about 6 cm per side** (100 mm across the flats), 7 cm tall (the motor lying on its side sets the height). Open printed base frame with the motor bracket and rack guide in the same print. 3 tubes hold springs or foam; the plate's 3 pins slide in them. The plate lands on the tube tops and the bracket top (hard stop), so body weight never goes through the gear teeth. An **M3 screw through the guide wall runs in a slot in the rack** and sets the exact rest height. The plate has 2 LED holes. This replaces the earlier 15 cm square, 4-spring design.
- **Gear:** module 1.5, 12 teeth, 25° pressure angle (12 teeth at 20° would bind), 18 mm travel = ~115° of motor rotation per press.
- **Print order:** rack + pinion + bracket first (test the mesh by hand), then base, then plate (or cardboard).
- **Motor screws:** 3 of 4. The 4th would hit the plate at full press. The lower rack-side one goes in through the access hole in the guide walls, before the rack.
- **LEDs:** red/yellow light at ~2 V, white needs ~3 V, so red/yellow flash more easily from a weak step.

## 13. Print plan (hex tiles, sliced for the A1 in PLA, 0.28 mm Extra Draft, 2 walls, 15% infill, no supports)

Files are in `cad/out/print/`. Each tile is a hexagon about 6 cm per side (100 mm across the flats), 70 mm tall, with 18 mm of travel.

| Job | File | Time |
|---|---|---|
| 1. Gear test: 2 racks + 2 pinions | `job1_gears_x2.stl` | 26 min |
| 2. Tile 1: base + plate | `job2_tile_base_plate.stl` | 1 h 54 min |
| 3. Tile 2: base + plate | same file again | 1 h 54 min |

- After job 1, check that the pinion fits the motor shaft (drill to 5 mm if tight, superglue if loose) and that the rack meshes by hand.
- The design needs the motor shaft to stick out **at least 16.5 mm** from the motor face. Measure it.
- Tile 2 finishes after the 3:30 freeze on one printer. Use a second printer for job 3 if one turns up, or give tile 2 a cardboard plate (saves 55 min).
- PETG works but is slower (one tile takes 2 h 25 min).
- **Springs:** 0.6 × 6 mm tension springs, stretched so the coils stay open. Cut 12–13 coils (about 8 mm of the closed spring) and stretch each piece to about 33 mm long, with even gaps. Press it a few times; it should still spring back to at least 28 mm. 3 per tile. The tubes have a 7.2 mm bore that guides the spring so it can't bow; the plate's 6.2 mm pins press on top. Solid (fully squashed) length must stay under 9 mm, so no more than 14 coils.

## 14. If the 17HS3401 isn't available

Any NEMA17 fits the printed base with no reprint: same 42.3 mm face, 31 mm M3 hole square, 22 mm boss, 5 mm D-shaft. Checked against the CAD (clearance to the plate's rim at full press):

| Body length | Example | Clearance |
|---|---|---|
| 34 mm | 17HS3401 (designed for) | about 15 mm |
| 40 mm | 17HS4401, Creality 42-40 | about 10 mm |
| 48 mm | 17HS8401 | about 3 mm |
| 60 mm | | doesn't fit |

- The shaft must stick out at least 16.5 mm (Creality 42-40: 24 mm).
- The cable connector must point **sideways**, not up: the plate comes down to 1.3 mm above the motor at full press. Not down either: the motor sits on the bracket foot.
- Longer motors give more voltage per step (stronger magnets), but are a little stiffer to turn.
- 4-wire bipolar is simplest. With 6 wires, use the two ends of each coil and leave the centre taps unconnected.
- A round shaft (no flat) works too: drill the pinion to 5 mm and superglue it.
- Not NEMA17 (28BYJ-48, DC hobby motors): needs a new bracket and pinion, so a reprint. A DC hobby motor at ~100 rpm makes almost no voltage.

## Status

- [ ] Coil pairs identified, LED lights when the shaft is flicked
- [x] Tile 1 printed (base + plate + rack + pinion): hexagon about 6 cm per side
- [ ] Rectifier + divider wired
- [x] ESP32-S3 step detection (firmware written, not yet tested on hardware)
- [x] Dashboard (dashboard/index.html, runs on the laptop; reads the ESP over USB serial or its WiFi JSON API)
- [ ] Tile assembled
- [x] Backup video (media/steptile_mechanism.mp4, Blender render)
- [x] City simulation (`city/`, branch `city-sim`): stylized Spadina, deterministic bots + live players over WebSocket, booth screen with QR at `/?screen=1`; host with a Cloudflare quick tunnel (`city/HOSTING.md`)
- [ ] Slides + Devpost
- [ ] Submitted
