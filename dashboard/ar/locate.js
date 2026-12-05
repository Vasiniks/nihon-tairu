// Relative positioning of StepTiles from Bluetooth signal strength.
//
// One RSSI reading gives a rough distance and no direction. But in AR the phone
// knows where it is (WebXR tracks its pose), so as the user walks around we
// collect (phone position, distance) pairs and solve for the point on the floor
// that best fits all of them. Distances from RSSI are noisy (+-30-50 %), so the
// solver is weighted and robust, and it says how sure it is.
//
// Pure functions, no DOM: also runs under node for tests.

/** Log-distance path loss: RSSI = txPower1m - 10 n log10(d). Returns metres. */
export function rssiToDistance(rssi, txPower1m = -59, n = 2.0) {
  return Math.pow(10, (txPower1m - rssi) / (10 * n));
}

/** Inverse of rssiToDistance (used by the simulator). */
export function distanceToRssi(d, txPower1m = -59, n = 2.0) {
  return txPower1m - 10 * n * Math.log10(Math.max(d, 0.05));
}

/** Scalar Kalman filter for RSSI (random-walk model). */
export class RssiFilter {
  constructor(q = 0.6, r = 16) { this.q = q; this.r = r; this.x = null; this.p = 0; }
  update(z) {
    if (this.x === null) { this.x = z; this.p = this.r; return this.x; }
    this.p += this.q;
    const k = this.p / (this.p + this.r);
    this.x += k * (z - this.x);
    this.p *= 1 - k;
    return this.x;
  }
}

/** Horizontal distance on the floor, given the 3D range and the phone's height above the tile. */
export function horizontalRange(d3, height) {
  const h = Math.max(0, height);
  return d3 > h ? Math.sqrt(d3 * d3 - h * h) : 0;
}

/** Spread of sample positions: sqrt of the eigenvalues of their covariance (metres). */
export function spread(samples) {
  const n = samples.length;
  if (n < 2) return { major: 0, minor: 0 };
  let mx = 0, mz = 0;
  for (const s of samples) { mx += s.x; mz += s.z; }
  mx /= n; mz /= n;
  let sxx = 0, szz = 0, sxz = 0;
  for (const s of samples) {
    const dx = s.x - mx, dz = s.z - mz;
    sxx += dx * dx; szz += dz * dz; sxz += dx * dz;
  }
  sxx /= n; szz /= n; sxz /= n;
  const tr = sxx + szz, det = sxx * szz - sxz * sxz;
  const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
  const angle = 0.5 * Math.atan2(2 * sxz, sxx - szz);   // direction of the major axis
  return { major: Math.sqrt(Math.max(0, tr / 2 + disc)), minor: Math.sqrt(Math.max(0, tr / 2 - disc)), mx, mz, angle };
}

function solve2(a11, a12, a22, b1, b2) {
  const det = a11 * a22 - a12 * a12;
  if (Math.abs(det) < 1e-9) return null;
  return [(a22 * b1 - a12 * b2) / det, (a11 * b2 - a12 * b1) / det];
}

/**
 * Estimate a tile's floor position from samples [{x, z, d, h}]:
 *   x, z  phone position on the floor plane (metres)
 *   d     measured range to the tile from RSSI (metres, 3D)
 *   h     phone height above the tile (metres; 0 if d is already horizontal)
 *
 * RSSI noise is Gaussian in dB, so range error is multiplicative: the fit
 * minimises (ln predicted - ln measured)^2, which treats a 2 m reading that
 * should be 3 m the same as a 6 m reading that should be 9 m.
 *
 * Returns null if there is not enough data, else { x, z, sigma, rms, ambiguous, n }
 * where sigma is a 1-sigma radius in metres, rms the log-range residual, and
 * ambiguous means the walk was close to a straight line (the tile could be
 * mirrored across it).
 */
export function locate(samples, opts = {}) {
  const minSamples = opts.minSamples ?? 6;
  const minSpread = opts.minSpread ?? 0.35;     // metres of walking, major axis
  if (samples.length < minSamples) return null;
  const sp = spread(samples);
  if (sp.major < minSpread) return null;

  const pts = samples.map(s => ({ x: s.x, z: s.z, d: Math.max(s.d, 0.05), h: s.h || 0 }));

  // 1. Linear least squares on horizontal ranges for a first guess.
  const hr = pts.map(s => Math.max(horizontalRange(s.d, s.h), 0.1));
  let mx = 0, mz = 0, mk = 0;
  pts.forEach((s, i) => { mx += s.x; mz += s.z; mk += s.x * s.x + s.z * s.z - hr[i] * hr[i]; });
  mx /= pts.length; mz /= pts.length; mk /= pts.length;
  let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
  pts.forEach((s, i) => {
    const ax = 2 * (s.x - mx), az = 2 * (s.z - mz);
    const b = (s.x * s.x + s.z * s.z - hr[i] * hr[i]) - mk;
    a11 += ax * ax; a12 += ax * az; a22 += az * az; b1 += ax * b; b2 += az * b;
  });
  const p0 = solve2(a11 + 1e-6, a12, a22 + 1e-6, b1, b2) ?? [mx, mz];

  // A straight walk can't tell which side the tile is on, and its linear
  // solution lies on the line itself (a saddle point). So also start from the
  // mirror image and from points off each side, and keep the best fit.
  const off = Math.max(0.5, hr.reduce((a, b) => a + b, 0) / hr.length);
  const nx = -Math.sin(sp.angle), nz = Math.cos(sp.angle);
  const starts = [p0, mirror(p0, sp), [sp.mx + nx * off, sp.mz + nz * off], [sp.mx - nx * off, sp.mz - nz * off]];
  if (opts.prev) starts.push([opts.prev.x, opts.prev.z]);

  let best = null;
  for (const st of starts) {
    const r = gaussNewton(pts, st);
    if (!best || r.cost < best.cost) best = r;
  }
  const [x, z] = best.p;

  // 2. Uncertainty from the fit: cov = rms^2 (J^T J)^-1, inflated because
  // consecutive samples are strongly correlated (filtered RSSI, slow walking).
  let c11 = 0, c12 = 0, c22 = 0, ss = 0;
  for (const s of pts) {
    const dx = x - s.x, dz = z - s.z;
    const pr2 = dx * dx + dz * dz + s.h * s.h;
    const r = 0.5 * Math.log(pr2) - Math.log(s.d);
    const jx = dx / pr2, jz = dz / pr2;
    c11 += jx * jx; c12 += jx * jz; c22 += jz * jz; ss += r * r;
  }
  const rms = Math.sqrt(ss / pts.length);
  const noise = Math.max(rms, 0.15);                 // never trust it more than ~1.3 dB
  const det = c11 * c22 - c12 * c12;
  const corr = 4;                                     // ~4 correlated samples per independent one
  let sigma = 5;
  if (det > 1e-12) {
    const tr = (c11 + c22) / det, dt = 1 / det;      // trace/det of the inverse
    const lmax = tr / 2 + Math.sqrt(Math.max(0, tr * tr / 4 - dt));
    sigma = noise * Math.sqrt(lmax * corr);
  }
  sigma = Math.min(5, Math.max(0.2, sigma));

  return { x, z, sigma, rms, ambiguous: sp.minor < 0.2, n: pts.length };
}

/** Reflect point p across the major axis of the walk. */
function mirror(p, sp) {
  const ux = Math.cos(sp.angle), uz = Math.sin(sp.angle);
  const dx = p[0] - sp.mx, dz = p[1] - sp.mz;
  const t = dx * ux + dz * uz;
  return [sp.mx + 2 * t * ux - dx, sp.mz + 2 * t * uz - dz];
}

const HUBER_K = 0.5;   // in ln(range) units: ~ +-65 % range error

function gaussNewton(pts, start) {
  let [x, z] = start;
  let lambda = 1e-3;
  const costAt = (px, pz) => {
    let c = 0;
    for (const s of pts) {
      const r = 0.5 * Math.log((px - s.x) ** 2 + (pz - s.z) ** 2 + s.h * s.h + 1e-6) - Math.log(s.d);
      c += huber(r, HUBER_K);
    }
    return c;
  };
  let cost = costAt(x, z);
  for (let it = 0; it < 40; it++) {
    let a11 = 0, a12 = 0, a22 = 0, g1 = 0, g2 = 0;
    for (const s of pts) {
      const dx = x - s.x, dz = z - s.z;
      const pr2 = dx * dx + dz * dz + s.h * s.h + 1e-6;
      const r = 0.5 * Math.log(pr2) - Math.log(s.d);
      const jx = dx / pr2, jz = dz / pr2;            // d ln(range) / d(x, z)
      const rw = huberWeight(r, HUBER_K);
      a11 += rw * jx * jx; a12 += rw * jx * jz; a22 += rw * jz * jz;
      g1 += rw * jx * r; g2 += rw * jz * r;
    }
    const step = solve2(a11 * (1 + lambda) + 1e-9, a12, a22 * (1 + lambda) + 1e-9, -g1, -g2);
    if (!step) break;
    const nc = costAt(x + step[0], z + step[1]);
    if (nc < cost) {
      x += step[0]; z += step[1]; cost = nc; lambda *= 0.3;
      if (Math.hypot(step[0], step[1]) < 1e-4) break;
    } else {
      lambda *= 10;
      if (lambda > 1e7) break;
    }
  }
  return { p: [x, z], cost };
}

function huber(r, k) { const a = Math.abs(r); return a <= k ? 0.5 * r * r : k * (a - 0.5 * k); }
function huberWeight(r, k) { const a = Math.abs(r); return a <= k ? 1 : k / a; }

/**
 * Keeps a bounded, spatially spread set of samples for one tile.
 * A new sample is kept only once the phone has moved minStep metres
 * (or after maxAge ms), so standing still doesn't flood the solver.
 */
export class SampleSet {
  constructor({ max = 90, minStep = 0.12, maxAge = 2000 } = {}) {
    this.max = max; this.minStep = minStep; this.maxAge = maxAge;
    this.items = [];
  }
  add(s, now) {
    const last = this.items[this.items.length - 1];
    if (last && Math.hypot(s.x - last.x, s.z - last.z) < this.minStep && now - last.t < this.maxAge) {
      // Same spot: refresh the range with the newer (better filtered) value.
      last.d = (last.d + s.d) / 2; last.t = now;
      return false;
    }
    this.items.push({ ...s, t: now });
    if (this.items.length > this.max) this.items.shift();
    return true;
  }
  clear() { this.items = []; }
}
