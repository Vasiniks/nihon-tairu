// Simulated StepTiles: same readings as real BLE adverts, generated from hidden
// true positions, so the whole pipeline (filter -> samples -> solver -> AR) can
// be tried on a desktop and tested headless.

import { distanceToRssi } from './locate.js';
import { buildPayload, parsePayload } from './beacon.js';

function gauss() { return Math.sqrt(-2 * Math.log(Math.random() + 1e-12)) * Math.cos(2 * Math.PI * Math.random()); }

export const DEFAULT_TILES = [
  { id: 1, x: 2.6, z: -2.2, steps: 1284 },
  { id: 2, x: -1.8, z: -3.4, steps: 517 },
  { id: 3, x: 3.8, z: 1.6, steps: 2203 },
];

/**
 * getPose() -> {x, y, z} phone position (y = height above floor).
 * onReading(reading) as from startBluetooth().
 */
export function startSimulator(getPose, onReading, opts = {}) {
  const tiles = (opts.tiles || DEFAULT_TILES).map(t => ({ ...t, fade: 0, nextStep: performance.now() + 1500 + Math.random() * 4000 }));
  const noiseDb = opts.noiseDb ?? 4;
  const n = opts.pathLossExp ?? 2.0;
  const txPower = -59;
  const hz = opts.hz ?? 6;           // adverts per second per tile
  let timer = setInterval(tick, 1000 / hz);

  function tick() {
    const now = performance.now();
    const p = getPose();
    for (const t of tiles) {
      if (now > t.nextStep) {             // someone steps on it
        t.steps++; t.peak = 3 + Math.random() * 6;
        t.nextStep = now + 800 + Math.random() * 5000;
      }
      if (Math.random() < 0.15) continue; // dropped advert
      t.fade = 0.9 * t.fade + 0.44 * gauss();   // slow fading, ~2 dB, correlated
      const d3 = Math.hypot(t.x - p.x, p.y, t.z - p.z);
      const rssi = Math.round(distanceToRssi(d3, txPower, n) + t.fade + noiseDb * gauss());
      const payload = parsePayload(buildPayload({ id: t.id, steps: t.steps, txPower, peakV: t.peak || 0 }));
      onReading({ key: `sim:${t.id}`, name: `StepTile-${t.id}`, rssi, t: now, ...payload });
    }
  }
  return {
    tiles,                                   // true positions (for the "show truth" overlay)
    stop() { clearInterval(timer); timer = null; },
  };
}
