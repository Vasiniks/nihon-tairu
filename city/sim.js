// nihon-tairu city sim: one block of Spadina's west sidewalk at Dundas, concrete with StepTile
// patches at the chokepoints. Pure logic, no DOM: every browser computes the same street from the
// same seed and clock.
//
// Coordinates are metres. x runs along Spadina (0 to L), y runs across it: shops at negative y,
// the sidewalk from 0 to 6.5, then the curb, bike lane, two traffic lanes and the streetcar median.
// Walkers move in real time (shared server time). The sim clock (default 60x) only sets the
// time of day: how busy the street is and when it gets dark.

export const L = 140;
export const STRIDE = 0.7;            // metres per footstep (the player; each bot trip has t.stride)
export const FOOT = 0.13;             // each foot lands this far left or right of the walking line (bots: t.foot)
export const CURB_CAP = 1.45;         // bots' walking line stays this close to the curb at most, so the
                                      // outer foot (0.16 + 0.05 jitter) clears the tree pits at y 4.95
const TAU = Math.PI * 2;
export const HEX = 0.5;               // tile size across the flats (street-scale StepTile)
export const HR = HEX / Math.sqrt(3); // centre to corner
export const EPOCH = 170;             // real seconds per bot trip window
export const BOT_MAX = 400;            // walker slots per trip window: a busy downtown sidewalk
const TRIP_KEY = 1024;                 // trip cache key = epoch * TRIP_KEY + slot, so BOT_MAX must stay below it
export const LOCKOUT_MS = 450;        // a tile someone else just pressed doesn't count again
export const DAY = 86400;
export const SPEED_DEFAULT = 1; // real time: the page is locked to daytime

export function hash(...xs) {
  let h = 0x811c9dc5 | 0;
  for (const x of xs) {
    h = Math.imul(h ^ (x | 0), 0x01000193);
    h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  }
  return (h >>> 0) / 4294967296;
}

// Energy of one footstep, 3 to 70 mJ around 30 (light step, walking, stomp). docs/energy-budget.md
export function stepMJ(r) {
  if (r < 0.12) return 3 + r * 60;
  if (r > 0.94) return 55 + (r - 0.94) * 250;
  return 18 + (r - 0.12) * 30;
}

const ACTIVITY = [0.06, 0.04, 0.03, 0.03, 0.04, 0.1, 0.3, 0.68, 1, 0.82, 0.58, 0.62,
  0.85, 0.8, 0.6, 0.62, 0.8, 1, 0.92, 0.72, 0.55, 0.4, 0.25, 0.12];
export function activity(simT) {
  const h = (((simT % DAY) + DAY) % DAY) / 3600, f = Math.floor(h);
  return ACTIVITY[f % 24] + (ACTIVITY[(f + 1) % 24] - ACTIVITY[f % 24]) * (h - f);
}

// ---- hex tiles (pointy-top, axial q/r) ------------------------------------------------------
export function hexAt(x, y) {
  const fq = (Math.sqrt(3) / 3 * x - y / 3) / HR, fr = (2 / 3 * y) / HR, fs = -fq - fr;
  let q = Math.round(fq), r = Math.round(fr), s = Math.round(fs);
  const dq = Math.abs(q - fq), dr = Math.abs(r - fr), ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
  return [q, r];
}
export const hexCenter = (q, r) => [HR * Math.sqrt(3) * (q + r / 2), HR * 1.5 * r];

// ---- the street ----------------------------------------------------------------------------
export function buildWorld() {
  const Y0 = -16, Y1 = 23;
  const R = (x, y, w, h) => ({ x, y, w, h });
  const W = {
    L, Y0, Y1,
    sidewalk: [R(-8, 0, 88, 6.5), R(98, 0, L + 8 - 98, 6.5)],   // Spadina west sidewalk, split by Dundas
    dundasWalks: [R(74, Y0 - 2, 6, -Y0 + 2), R(98, Y0 - 2, 6, -Y0 + 2)],
    curb: R(-8, 6.5, L + 16, 0.3),
    bike: R(-8, 6.8, L + 16, 2.4),
    road: R(-8, 6.8, L + 16, 9.5),
    dundas: R(80, Y0 - 2, 18, 6.8 - Y0 + 2),
    median: R(-8, 16.3, L + 16, Y1 - 16.3 + 2),
    platform: R(105, 16.6, 32, 1.9),
    zebraDundas: R(80, 0.8, 18, 4.9),
    zebraSpadina: R(98.6, 6.8, 5, 9.5),
    tracks: [19.4, 21.5],
  };
  // StepTiles only where every pedestrian has to step (DESIGN.md §Tiles); the rest is concrete.
  // The two mid-block patches are added below, once the door weights are known.
  W.tiled = [
    R(71, 1.2, 9, 4.4),                       // west corner landing, where the Dundas crosswalk lands
    R(98, 1.2, 8, 5.3),                       // east corner landing plus the Spadina crosswalk landing
    R(75.4, -5, 3.2, 5), R(99.4, -5, 3.2, 5), // the first 5 m of each Dundas sidewalk
    R(110, 16.8, 22, 1.3),                    // 510 boarding zone, short of the tactile edge
  ];

  // shops along the frontage, with doors onto the sidewalk
  const shops = [];
  // awning words are Japanese shop words (DESIGN.md §Principles 3); the English key drives the sim
  const SIGNS = [['Bakery', 'パン'], ['Produce', '青果'], ['Herbs', '漢方'], ['Noodles', '麺'], ['Tea', '茶'], ['Pharmacy', '薬局'],
    ['Dumplings', '餃子'], ['Kitchenware', '道具'], ['Seafood', '海鮮'], ['Books', '書店'], ['Florist', '花'], ['Barber', '理容']];
  let k = 0;
  for (const [x0, x1] of [[-8, 74], [104, L + 8]]) {
    let x = x0;
    while (x < x1 - 3) {
      const w = Math.min(x1 - x, 5 + hash(77, k) * 4.5);
      // no two neighbours share a trade, or an awning colour
      let si = Math.floor(hash(79, k) * SIGNS.length);
      if (shops.length && shops[shops.length - 1].sign === SIGNS[si]) si = (si + 1) % SIGNS.length;
      let aw = hash(81, k) < 0.72 ? Math.floor(hash(82, k) * 4) : -1;
      if (aw >= 0 && shops.length && shops[shops.length - 1].awning === aw) aw = (aw + 1) % 4;
      shops.push({ x, w, depth: 9 + hash(78, k) * 5, roof: hash(80, k), awning: aw,
        door: x + w * (0.3 + hash(83, k) * 0.4), sign: SIGNS[si], k });
      x += w; k++;
    }
  }
  W.shops = shops;
  // the shop under the default view sells produce, so its crates show on first load
  const near = shops.find(s => s.x <= 63 && s.x + s.w > 63); if (near) near.sign = SIGNS[1];
  W.lamps = []; for (let x = 1; x < L; x += 22) if (x < 72 || x > 106) W.lamps.push({ x, y: 6.15 });

  // ---- walking graph ------------------------------------------------------------------------
  // Edge w is the walkable width. sh points from the route line toward the shops (window shoppers
  // drift that way); curb marks Spadina sidewalk legs, where bots keep off the tree pits.
  const nodes = [], edges = [];
  const node = (x, y, kind, w = 0) => { nodes.push({ id: nodes.length, x, y, kind, w }); return nodes.length - 1; };
  const edge = (a, b, w, o) => { const A = nodes[a], B = nodes[b]; edges.push({ id: edges.length, a, b, w, len: Math.abs(B.x - A.x) + Math.abs(B.y - A.y), ...o }); };
  const SY = 3.25, SIDE = { sh: [0, -1], curb: true };
  const gW = node(-7, SY, 'gate', 5), gE = node(L + 7, SY, 'gate', 5);
  const C1 = node(77, SY, 'corner'), C2 = node(101, SY, 'corner');
  const U1 = node(77, Y0 - 1, 'gate', 2.5), U2 = node(101, Y0 - 1, 'gate', 2.5);
  const M = node(101, 17.5, 'landing'), P1 = node(113, 17.5, 'stop', 1.6), P2 = node(131, 17.5, 'stop', 1.6);
  // Food draws more people than a barber; a door's weight is how often trips start or end there.
  const BUSY = { Bakery: 1, Produce: 1, Dumplings: 0.9, Seafood: 0.85, Noodles: 0.8, Tea: 0.6, Pharmacy: 0.6,
    Herbs: 0.5, Books: 0.4, Florist: 0.4, Kitchenware: 0.35, Barber: 0.3 };
  const west = [gW], east = [C2];
  for (const s of shops) {
    const side = s.door < 74 ? west : s.door > 104 ? east : null;
    if (!side) continue;
    const sn = node(s.door, SY, 'walk'), d = node(s.door, 0.35, 'door', BUSY[s.sign[0]] * (0.7 + 0.6 * hash(84, s.k)));
    edge(sn, d, 1.4); side.push(sn);
  }
  west.push(C1); east.push(gE);
  const byX = (a, b) => nodes[a].x - nodes[b].x;
  west.sort(byX); east.sort(byX);
  for (let i = 0; i + 1 < west.length; i++) edge(west[i], west[i + 1], 6.5, SIDE);
  for (let i = 0; i + 1 < east.length; i++) edge(east[i], east[i + 1], 6.5, SIDE);
  edge(C1, C2, 4.9); edge(C1, U1, 6, { sh: [-1, 0] }); edge(C2, U2, 6, { sh: [1, 0] });
  edge(C2, M, 5); edge(M, P1, 1.6); edge(P1, P2, 1.6);

  // mid-block patches: 9 m centred on the busiest door of each block, clear of the corner patches
  for (const [lo, hi] of [[-6, 69], [108, L + 6]]) {
    let best = null;
    for (const N of nodes) if (N.kind === 'door' && N.x - 4.5 >= lo && N.x + 4.5 <= hi && (!best || N.w > best.w)) best = N;
    if (best) W.tiled.push(R(best.x - 4.5, 1.9, 9, 2.7));
  }

  // street trees every 11 m, moved clear of any sidewalk patch so no canopy or pit sits on tiles
  W.trees = []; for (let x = 6; x < L; x += 11) if (x < 70 || x > 108) W.trees.push({ x, y: 5.55, r: 1.8 + hash(90, x) * 0.6 });
  for (const t of W.trees) for (const r of W.tiled) if (r.y < 6.5 && t.x + t.r > r.x && t.x - t.r < r.x + r.w && t.y - t.r < r.y + r.h) t.x = t.x < r.x + r.w / 2 ? r.x - t.r : r.x + r.w + t.r;
  W.pits = W.trees.map(t => R(t.x - 0.7, t.y - 0.6, 1.4, 1.2));

  const n = nodes.length, adj = nodes.map(() => []);
  for (const e of edges) { adj[e.a].push([e.b, e.id]); adj[e.b].push([e.a, e.id]); }
  const dist = new Float64Array(n * n).fill(Infinity), prev = new Int32Array(n * n).fill(-1);
  for (let s = 0; s < n; s++) {
    const d = dist.subarray(s * n, s * n + n), p = prev.subarray(s * n, s * n + n), done = new Uint8Array(n);
    d[s] = 0;
    for (;;) {
      let u = -1, best = Infinity;
      for (let i = 0; i < n; i++) if (!done[i] && d[i] < best) { best = d[i]; u = i; }
      if (u < 0) break; done[u] = 1;
      for (const [v, eid] of adj[u]) { const nd = best + edges[eid].len; if (nd < d[v] - 1e-9) { d[v] = nd; p[v] = u; } }
    }
  }
  // weighted node pickers: r in [0, 1) -> node id
  const picker = list => {
    const sum = list.reduce((s, N) => s + N.w, 0);
    return r => { let t = r * sum; for (const N of list) { t -= N.w; if (t <= 0) return N.id; } return list[list.length - 1].id; };
  };
  Object.assign(W, {
    nodes, edges, adj, n, dist, prev,
    edgeBetween: (a, b) => edges[adj[a].find(([v]) => v === b)[1]],
    pick: picker(nodes.filter(N => N.w > 0)),
    pickEnd: picker(nodes.filter(N => N.kind === 'gate' || N.kind === 'stop')), // off the map or the 510
    pickDoor: picker(nodes.filter(N => N.kind === 'door')),
  });
  return W;
}

export const inRect = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
// A tile is a whole hex inside a patch: hexes cut by a patch's edge are concrete, so lit and heat
// hexes never cross the edging.
export const hexInRect = (R, q, r) => { const [x, y] = hexCenter(q, r); return x - HEX / 2 >= R.x && x + HEX / 2 <= R.x + R.w && y - HR >= R.y && y + HR <= R.y + R.h; };
export const onTiles = (W, x, y) => { const [q, r] = hexAt(x, y); return W.tiled.some(R => hexInRect(R, q, r)) && !(W.pits || []).some(R => inRect(R, x, y)); };

// ---- paths ----------------------------------------------------------------------------------
export function makePath(W, from, to) {
  const ids = [];
  for (let v = to; v !== -1; v = W.prev[from * W.n + v]) { ids.push(v); if (v === from) break; }
  ids.reverse();
  if (ids[0] !== from) return null;
  const pts = ids.map(i => W.nodes[i]), cum = [0], ws = [0], es = [null];
  for (let i = 1; i < ids.length; i++) { const e = W.edgeBetween(ids[i - 1], ids[i]); cum.push(cum[i - 1] + e.len); ws.push(e.w); es.push(e); }
  return { ids, pts, cum, ws, es, len: cum[cum.length - 1] };
}
// Point at distance s along a path, shifted `lane` metres to the walker's right (clamped to the
// width of that stretch). Returns [x, y, dirX, dirY].
export function pointAt(path, s, lane = 0) {
  const { pts, cum, ws } = path;
  s = Math.max(0, Math.min(path.len, s));
  let i = 1;
  while (i < cum.length - 1 && cum[i] < s) i++;
  const A = pts[i - 1], B = pts[i], seg = cum[i] - cum[i - 1] || 1, t = (s - cum[i - 1]) / seg;
  const dx = (B.x - A.x) / seg, dy = (B.y - A.y) / seg;
  const lim = Math.max(0, ws[i] / 2 - 0.35), l = Math.max(-lim, Math.min(lim, lane));
  return [A.x + (B.x - A.x) * t - dy * l, A.y + (B.y - A.y) * t + dx * l, dx, dy];
}

// ---- traffic -------------------------------------------------------------------------------
// The 510 pulls into the platform every 95 s, waits, and leaves. Riders get off while it waits.
// It runs in at 40 km/h (11 m/s) from 6.34 s before the cycle starts, brakes firmly to a stop at 137
// at p 14, dwells to p 34 (the rider timing in Bots.trip), then pulls away.
export const CAR_CYCLE = 95;
export function streetcar(t) {
  const p = ((t % CAR_CYCLE) + CAR_CYCLE) % CAR_CYCLE;
  const a = p >= 88.66 ? p - 88.66 : p + 6.34;
  if (p >= 88.66 || p < 14) return a < 11.84 ? -40 + 11 * a : 90.25 + 11 * (a - 11.84) - 0.647 * (a - 11.84) ** 2;
  if (p < 34) return 137;
  if (p < 48) return 137 + 0.6 * (p - 34) ** 2;
  return null;
}
// Cars in the two southbound lanes: same speed per lane, so they never overlap.
export function cars(t, act, fn) {
  for (const [lane, y, v, P] of [[0, 11.05, 10, 6.5], [1, 14.55, 12.5, 8]]) {
    const j0 = Math.floor((t - (L + 30) / v) / P) - 1, j1 = Math.floor(t / P) + 1;
    for (let j = j0; j <= j1; j++) {
      if (hash(500 + lane, j) > 0.25 + 0.75 * act) continue;
      const x = -12 + v * (t - j * P - hash(510 + lane, j) * P * 0.3);
      if (x < -14 || x > L + 14) continue;
      fn(x, y, hash(520 + lane, j), j, lane);
    }
  }
}

// ---- bots ----------------------------------------------------------------------------------
// Bot slot i in epoch e walks at most one trip, chosen by hash(seed, i, e). Times are real seconds.
// Every per-trip and per-step value comes from hash(seed, i, e, n), so all browsers agree:
//   n: 1 active, 2 speed, 3 trip kind, 4 direction, 5 stride, 6 foot, 11 start, 12 lane, 13 phase,
//      14 coat, 15 streetcar wait, 16 size, 17 shop offset, 18-20 wander, 30+ origin, 40+ destination;
//      per step: 1000+k energy, 2000+k and 3000+k jitter.
export class Bots {
  constructor(W, seed, simAt) { this.W = W; this.seed = seed | 0; this.simAt = simAt; this.trips = new Map(); this.paths = new Map(); }
  clear() { this.trips.clear(); }
  path(a, b) { const k = a * 1000 + b; if (!this.paths.has(k)) this.paths.set(k, makePath(this.W, a, b)); return this.paths.get(k); }
  trip(i, e) {
    const key = e * TRIP_KEY + i;
    if (this.trips.has(key)) return this.trips.get(key);
    const W = this.W, t0 = e * EPOCH, h = n => hash(this.seed, i, e, n);
    let trip = null;
    if (h(1) < activity(this.simAt(t0 + EPOCH / 2)) * 0.95) {
      const rv = h(2), v = 1 + rv * 0.7;
      // a third walk through (map edge or 510 to another), a third run an errand at one shop,
      // a third hop between two nearby shops
      const kind = h(3), hop = kind >= 0.67;
      for (let k = 0; k < 8 && !trip; k++) {
        let from, to;
        if (kind < 0.33) { from = W.pickEnd(h(30 + k)); to = W.pickEnd(h(40 + k)); }
        else if (!hop) { const d = W.pickDoor(h(30 + k)), g = W.pickEnd(h(40 + k)); [from, to] = h(4) < 0.5 ? [d, g] : [g, d]; }
        else { from = W.pickDoor(h(30 + k)); to = W.pickDoor(h(40 + k)); }
        const d = W.dist[from * W.n + to];
        const stops = W.nodes[from].kind === 'stop' && W.nodes[to].kind === 'stop'; // not a walk anyone takes
        if (to === from || stops || d < 8 || d / v > EPOCH - 4 || (hop && d > 45)) continue;
        const path = this.path(from, to), dur = path.len / v;
        let start = t0 + h(11) * (EPOCH - dur);
        if (W.nodes[from].kind === 'stop') start = Math.max(t0, Math.floor(start / CAR_CYCLE) * CAR_CYCLE + 15 + h(15) * 10);
        // nobody leaves the same spot within 1.5 s of an earlier slot (memoized, so deterministic);
        // repeat until clear, since a shift can land on a slot already checked. start only grows, so it ends.
        for (let moved = true; moved;) {
          moved = false;
          for (let j = 0; j < i; j++) { const o = this.trip(j, e); if (o && o.from === from && Math.abs(o.start - start) < 1.5) { start = o.start + 1.5; moved = true; } }
        }
        // 70% walk anywhere within ±1.3 m of the route line; 30% window-shop 1.4-2.1 m toward the shops
        const rl = h(12), shop = rl < 0.7 ? 0 : 1.4 + h(17) * 0.7;
        trip = { i, e, from, to, path, v, start, end: start + dur,
          lane: shop ? -shop : (rl / 0.7 * 2 - 1) * 1.3, shop,  // lane: metres to the walker's right
          wl: 7 + 9 * h(18), p1: h(19) * TAU, p2: h(20) * TAU,    // wander
          stride: 0.62 + 0.18 * (0.6 * rv + 0.4 * h(5)),           // faster walkers take longer strides
          foot: 0.10 + 0.06 * h(6),
          phase: h(13), coat: h(14), size: 0.9 + h(16) * 0.22 };
      }
    }
    this.trips.set(key, trip);
    return trip;
  }
  prune(t) { const e = Math.floor(t / EPOCH); for (const k of this.trips.keys()) if (Math.floor(k / TRIP_KEY) < e - 2) this.trips.delete(k); }
  // Leg i of trip t at path distance s (extrapolated past the leg's ends), w metres of wander added.
  leg(t, i, s, w) {
    const { pts, cum, ws, es } = t.path, A = pts[i - 1], B = pts[i], len = cum[i] - cum[i - 1] || 1;
    const dx = (B.x - A.x) / len, dy = (B.y - A.y) / len, e = es[i], lim = Math.max(0, ws[i] / 2 - 0.35);
    // the right-hand normal is (-dy, dx); a shopper's lane is whatever puts them t.shop toward e.sh
    let l = (t.shop && e.sh ? t.shop * (e.sh[1] * dx - e.sh[0] * dy) : t.lane) + w;
    l = Math.max(-lim, Math.min(lim, l));
    if (e.curb && dx) l = dx > 0 ? Math.min(l, CURB_CAP / dx) : Math.max(l, CURB_CAP / dx); // y offset dx*l <= cap
    const u = s - cum[i - 1];
    return [A.x + dx * u - dy * l, A.y + dy * u + dx * l, dx, dy];
  }
  // Where trip t is at path distance s: [x, y, dirX, dirY], wander applied. Within 1.2 m of a turn
  // the two legs are blended (C1-smooth), so nobody jumps across a corner when the lane changes.
  pos(t, s) {
    const { cum, len } = t.path, n = cum.length - 1;
    s = Math.max(0, Math.min(len, s));
    let i = 1;
    while (i < n && cum[i] < s) i++;
    const w = 0.35 * Math.sin(s / t.wl + t.p1) + 0.12 * Math.sin(s / 2.3 + t.p2), a = this.leg(t, i, s, w);
    const rad = k => Math.min(1.2, (cum[k] - cum[k - 1]) / 2, (cum[k + 1] - cum[k]) / 2);
    let j = 0, d = 0, R = 0;
    if (i < n && (d = cum[i] - s) < (R = rad(i))) j = i + 1;
    else if (i > 1 && (d = s - cum[i - 1]) < (R = rad(i - 1))) j = i - 1;
    if (!j) return a;
    const b = this.leg(t, j, s, w), u = 0.5 * (1 - d / R) ** 2;
    const dx = a[2] + (b[2] - a[2]) * u, dy = a[3] + (b[3] - a[3]) * u, m = Math.hypot(dx, dy) || 1;
    return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, dx / m, dy / m];
  }
  // Footsteps of trip t with path distance in (sa, sb] that land on tiles: fn(x, y, mj, k, s).
  // Feet sit t.foot either side of pos(), every t.stride metres, with ±0.05 m of jitter.
  steps(t, sa, sb, fn) {
    const st = t.stride, sd = this.seed;
    for (let k = Math.floor(sa / st - t.phase); (k + t.phase) * st <= sb; k++) {
      const s = (k + t.phase) * st;
      if (s <= sa) continue;
      const [x, y, dx, dy] = this.pos(t, s), o = k & 1 ? t.foot : -t.foot;
      const fx = x - dy * o + (hash(sd, t.i, t.e, 2000 + k) - 0.5) * 0.1, fy = y + dx * o + (hash(sd, t.i, t.e, 3000 + k) - 0.5) * 0.1;
      if (onTiles(this.W, fx, fy)) fn(fx, fy, stepMJ(hash(sd, t.i, t.e, 1000 + k)), k, s);
    }
  }
  // Tile steps of every bot between real times a and b (seconds), to catch up when a page opens.
  // onStep(x, y), if given, sees each step (app.js builds the heat map from it).
  totals(a, b, perHour, onStep) {
    let steps = 0, mj = 0;
    for (let e = Math.floor(a / EPOCH) - 1; e <= Math.floor(b / EPOCH); e++) for (let i = 0; i < BOT_MAX; i++) {
      const t = this.trip(i, e);
      if (!t || t.end <= a || t.start >= b) continue;
      this.steps(t, Math.max(0, (a - t.start) * t.v), Math.min(t.path.len, (b - t.start) * t.v), (x, y, m, k, s) => {
        steps++; mj += m;
        onStep?.(x, y);
        if (perHour) perHour[Math.floor((((this.simAt(t.start + s / t.v) % DAY) + DAY) % DAY) / 3600)] += m;
      });
    }
    return { steps, mj };
  }
}

// What an amount of energy runs, and for how long (docs/energy-budget.md where we have numbers).
export const LOADS = [
  // everyday things; `note` is the assumption, shown on hover
  { name: 'LED light bulb', note: 'a 9 W bulb (as bright as an old 60 W one)', watts: 9 },
  { name: 'Phone charge', note: 'a 15 Wh phone battery, empty to full', joules: 54000 },
  { name: 'Laptop', note: 'a laptop in use, about 30 W', watts: 30 },
  { name: 'Cup of tea', note: '250 ml boiled in a kettle, about 95 kJ', joules: 95000 },
  { name: 'Streetlight', note: 'one 50 W LED streetlight, for scale', watts: 50, contrast: true },
];
