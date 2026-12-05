# Nihon no Tairu (日本のタイル)

*"Japan's tile". The tile, the WiFi network and the dashboards are all called **Nihon no Tairu**. (Older notes and file names say "StepTile", the working name before the rebrand.)*

A footstep energy tile for **Hack the Ridge 2026** (theme: City Sustainability), inspired by the energy-harvesting floors Japan has trialled at train station ticket gates.

Each step pushes a rack down, which spins a NEMA17 stepper motor used as a generator. The pulse flashes LEDs in the tile, and an ESP32-S3 counts every step and sends the data (USB serial, or JSON over its own WiFi network) to a live dashboard on the laptop.

**The claim:** a sidewalk tile that lights itself and counts the people walking over it, with no wiring and no batteries. We say the per-step energy out loud: it is millijoules, not kilowatts.

| Folder | What |
|---|---|
| `firmware/` | ESP32-S3 Arduino sketch (step detection, WiFi JSON API, USB serial) |
| `city/` | The shared city simulation: a stylized Spadina paved with tiles, bots and live players (`cd city && npm install && npm start`, see `city/HOSTING.md`) |
| `dashboard/` | The live dashboard: open `index.html` on the laptop; reads the tile over USB or `?tile=192.168.4.1` over WiFi, a cluster of tiles with `?cluster=` / `?tiles=`, and later the simulated city (`?demo=1` to practise; see `dashboard/README.md`) |
| `cad/` | Fusion script that builds the printed parts, and the exported STLs |
| `schematic/` | Circuit schematic and breadboard wiring guide |
| `HANDOFF.md` | Team plan, decisions and status |
