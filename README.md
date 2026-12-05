# nihon-tairu (日本タイル)

*"Japan tile". The device itself is called **StepTile** (that's the WiFi name and dashboard title).*

A footstep energy tile for **Hack the Ridge 2026** (theme: City Sustainability), inspired by the energy-harvesting floors Japan has trialled at train station ticket gates.

Each step pushes a rack down, which spins a NEMA17 stepper motor used as a generator. The pulse flashes LEDs in the tile, and an ESP32-S3 counts every step and serves a live dashboard over its own WiFi network.

**The claim:** a sidewalk tile that lights itself and counts the people walking over it, with no wiring and no batteries. We say the per-step energy out loud: it is millijoules, not kilowatts.

| Folder | What |
|---|---|
| `firmware/` | ESP32-S3 Arduino sketch (step detection, WiFi dashboard, USB serial) |
| `dashboard/` | The dashboard page (served by the ESP; also works over USB in Chrome) |
| `cad/` | Fusion script that builds the printed parts, and the exported STLs |
| `schematic/` | Circuit schematic and breadboard wiring guide |
| `HANDOFF.md` | Team plan, decisions and status |
