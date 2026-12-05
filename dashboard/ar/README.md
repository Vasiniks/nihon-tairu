# StepTile AR viewer (prototype)

Point an Android phone around and see nearby tiles pinned in the camera view, each with its live step count, flashing when someone steps on it.

There is no camera-based tile recognition and no fixed map. Each tile broadcasts a small Bluetooth advert. The phone measures how strong each tile's signal is (RSSI) and, because WebXR tracks where the phone itself is, combines readings taken from different spots as you walk to work out where each tile sits on the floor (trilateration).

| File | What |
|---|---|
| `index.html` | Page, HUD and styles |
| `app.js` | three.js scene, WebXR session, tile tracking, HUD, desktop simulator view |
| `locate.js` | Positioning math: RSSI to distance, RSSI filter, position solver (no DOM) |
| `beacon.js` | Advert format, parser, Web Bluetooth scanning |
| `sim.js` | Simulated tiles (hidden true positions, realistic RSSI noise) |
| `locate.test.mjs` | Solver tests: `node --test dashboard/ar/locate.test.mjs` |

## Try it

**Desktop simulator** (any browser):

```
cd dashboard && python -m http.server 8765
```

Open `http://localhost:8765/ar/?sim&auto&truth`.

- `sim` starts the simulator.
- `auto` walks the phone in a loop.
- `truth` shows the tiles' real positions as green outlines.
- `view=phone` gives the first-person view.
- `noise=<dB>` sets the RSSI noise (default 4).
- `n=<exp>` sets the path-loss exponent (default 2.0).

Move with WASD / Q E or the on-screen pad. `window.__ar.report()` returns each tile's estimate against its true position.

**On a phone (AR):**

- **Device:** Chrome on an Android phone with ARCore.
- **HTTPS:** the page must be served over HTTPS, e.g. GitHub Pages or `npx localtunnel`. WebXR, Web Bluetooth and the camera all need a secure page, so this cannot run from the tile's own `http://192.168.4.1` dashboard. The phone doesn't need the StepTile WiFi: data comes over Bluetooth.
- **Chrome flag:** for real tiles, turn on `chrome://flags/#enable-experimental-web-platform-features`. Reading adverts (`requestLEScan` / `watchAdvertisements`) is still behind it.
- **Without tiles:** "AR with simulated tiles" works without the flag or any hardware.

iPhone Safari has neither WebXR AR nor Web Bluetooth.

## Advert format (tiles need to send this)

Firmware doesn't send it yet. Each tile advertises, with no connection, so any number of phones can watch:

- **local name:** `StepTile-<id>`
- **manufacturer data:** company `0xFFFF` (reserved by the Bluetooth SIG for testing), 8 bytes:
  - `[0]` format version = 1
  - `[1]` tile id
  - `[2..5]` step count, uint32 little-endian
  - `[6]` RSSI measured at 1 m, int8 dBm (calibration, default -59)
  - `[7]` peak volts of last step × 10

An ESP32-S3 can advertise this alongside its WiFi access point. Untested sketch, NimBLE-Arduino:

```cpp
#include <NimBLEDevice.h>
void bleBegin(uint8_t id) {
  NimBLEDevice::init(("StepTile-" + String(id)).c_str());
  NimBLEDevice::getAdvertising()->setMinInterval(160);   // 100 ms
  NimBLEDevice::getAdvertising()->setMaxInterval(240);   // 150 ms
}
void bleUpdate(uint8_t id, uint32_t steps, float peakV) {
  uint8_t m[10] = {0xFF, 0xFF, 1, id,
    (uint8_t)steps, (uint8_t)(steps >> 8), (uint8_t)(steps >> 16), (uint8_t)(steps >> 24),
    (uint8_t)(int8_t)-59, (uint8_t)min(255, (int)(peakV * 10))};
  NimBLEAdvertisementData d;
  d.setName(NimBLEDevice::getDeviceName());          // re-add the name: setAdvertisementData replaces it
  d.setManufacturerData(std::string((char*)m, sizeof m));
  auto *adv = NimBLEDevice::getAdvertising();
  adv->stop(); adv->setAdvertisementData(d); adv->start();
}
```

## How positioning works

1. **Smoothing:** each advert's RSSI goes through a small Kalman filter.
2. **RSSI to distance:** the log-distance model, `d = 10^((txPower1m - rssi) / (10 n))`.
3. **Samples:** once the phone has moved 12 cm, the page records a sample: the phone's floor position, its height (from WebXR `local-floor`, or hit-test against the floor) and the range.
4. **Solving:** the solver fits the tile's floor position in **log-range**: it minimises `(ln predicted - ln measured)^2`. RSSI noise is Gaussian in dB, so range error is a percentage of the range. Fitting raw metres instead pulled estimates toward the walker. The fit is Gauss-Newton with a Huber loss, seeded from a linear least-squares guess, its mirror image and points off either side of the walk. On a straight walk the linear guess sits on a saddle point, and those extra starts get the fit off it.
5. **Confidence:** each fit reports a 1-sigma radius. The halo on the floor is drawn at 1.5 sigma; in a 450-run simulator Monte Carlo it held the real tile about 70 % of the time. The marker only appears once sigma is under 2.5 m. A straight-line walk is flagged as ambiguous, because the tile could be mirrored across the line.

**Accuracy to expect:**
- **Tests:** a 3 m × 2 m walking loop with 4 dB noise gives a median error under 25 % of the range.
- **Simulator (25 s auto-walk, 450 runs):** median error 1.0 m, 90th percentile 2.5 m, for tiles 3–5 m away.
- **Real life:** bodies, walls and the floor make RSSI worse than the model.

So the halo matters: it says "the tile is somewhere in here".

## Not done yet / ideas

- **Firmware:** tiles don't advertise yet (sketch above).
- **Per-site calibration:** a "stand on the tile" button that sets `txPower1m` from the reading at about 1 m.
- **Snap to the real tile:** when the user taps a hit-test point on the floor near the halo, move the marker there.
- **Share positions between phones:** WebXR anchors, or a shared map from the tiles themselves.
- **Tile-to-tile RSSI:** tiles could measure each other to fix their relative layout, removing the need to walk.
- **Not tested on a real ARCore phone yet:** only the desktop path (simulator + three.js) was exercised.
