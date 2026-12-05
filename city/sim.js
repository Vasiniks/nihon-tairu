// nihon-tairu city sim: the world and the bots. Pure logic, no DOM, so every browser
// (and later the server) computes exactly the same street from the same seed and clock.
//
// Time is "sim seconds since midnight". The server's clock says how fast it runs
// (default 60: one real second is one sim minute).
// Bots are deterministic: bot slot i in epoch e walks one trip picked by a hash of
// (seed, i, e). Nothing about bots is sent over the network.

export const STRIDE = 0.75;          // metres per footstep
export const CELL = 1.6;             // size of one drawn tile cell (m); a press lights one cell
export const TILES_PER_M2 = 115;     // real 100 mm hex tiles per square metre
export const MJ_MEAN = 30;           // captured energy of a walking step (docs/energy-budget.md)
export const EPOCH = 7200;           // sim seconds per bot trip window (2 real minutes at 60x)
export const BOT_MAX = 640;          // bot slots
export const PEOPLE_PER_BOT = 10;    // each dot stands for this many people
export const DAY = 86400;
export const SPEED_DEFAULT = 60;
export const LOCKOUT_MS = 450;       // a cell already pressed this recently doesn't count again

// ---- deterministic hashing --------------------------------------------------------------
export function hash(...xs) {
  let h = 0x811c9dc5 | 0;
  for (const x of xs) {
    h = Math.imul(h ^ (x | 0), 0x01000193);
    h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  }
  return (h >>> 0) / 4294967296;
}

// Energy of one footstep, 3 to 70 mJ around 30 (light step, walking, stomp).
export function stepMJ(r) {
  if (r < 0.12) return 3 + r * 60;            // light: 3 to 10
  if (r > 0.94) return 55 + (r - 0.94) * 250; // stomp: 55 to 70
  return 18 + (r - 0.12) * 30;                // walking: 18 to 43
}

// Fraction of bot slots out walking, by sim hour (rush hours at 8 and 17, lunch at 12).
const ACTIVITY = [0.07, 0.05, 0.04, 0.04, 0.05, 0.12, 0.32, 0.7, 1, 0.85, 0.6, 0.62,
  0.82, 0.78, 0.6, 0.62, 0.78, 1, 0.92, 0.7, 0.55, 0.42, 0.28, 0.14];
export function activity(simT) {
  const h = (((simT % DAY) + DAY) % DAY) / 3600;
  const a = ACTIVITY[Math.floor(h) % 24], b = ACTIVITY[(Math.floor(h) + 1) % 24];
  return a + (b - a) * (h - Math.floor(h));
}

// ---- the world ---------------------------------------------------------------------------
// A stylized Spadina, College to Queen. Not to scale and not 1:1, just recognisable.
// x grows east, y grows south, units are metres.
export function buildWorld() {
  const V = [
    { name: 'Augusta Ave', x: -232, hw: 5, sw: 4 },
    { name: 'Kensington Ave', x: -128, hw: 5, sw: 4 },
    { name: 'Spadina Ave', x: 0, hw: 19, sw: 6, major: true, median: 4.5 },
    { name: 'Huron St', x: 126, hw: 5, sw: 4 },
    { name: 'Beverley St', x: 240, hw: 6, sw: 4 },
  ];
  const H = [
    { name: 'College St', y: 0, hw: 9, sw: 5, major: true },
    { name: 'Nassau St', y: 165, hw: 4.5, sw: 3.5 },
    { name: 'Baldwin St', y: 330, hw: 4.5, sw: 3.5 },
    { name: 'Dundas St W', y: 500, hw: 9, sw: 5, major: true },
    { name: 'Sullivan St', y: 680, hw: 4.5, sw: 3.5 },
    { name: 'Queen St W', y: 860, hw: 9, sw: 5, major: true },
  ];
  const B = { x0: -310, y0: -80, x1: 320, y1: 940 };
  const off = s => s.hw + s.sw / 2;

  const nodes = [], edges = [], key = new Map();
  const node = (k, x, y, kind, w = 1) => {
    if (key.has(k)) return key.get(k);
    const id = nodes.length; nodes.push({ id, x, y, kind, w }); key.set(k, id); return id;
  };
  const c = (vi, hj, sx, sy) => key.get(`c${vi}_${hj}_${sx}_${sy}`);

  for (let vi = 0; vi < V.length; vi++) for (let hj = 0; hj < H.length; hj++)
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      // where people want to go: Spadina's Chinatown corners and Kensington weigh more
      let w = 1;
      if (vi === 2) w = H[hj].major ? 5 : 3;
      if (vi <= 1 && hj >= 1 && hj <= 3) w = 2;
      node(`c${vi}_${hj}_${sx}_${sy}`, V[vi].x + sx * off(V[vi]), H[hj].y + sy * off(H[hj]), 'corner', w);
    }

  const edge = (a, b, kind, w, street) => {
    const A = nodes[a], Bn = nodes[b];
    const len = Math.abs(Bn.x - A.x) + Math.abs(Bn.y - A.y); // edges are axis-aligned
    const id = edges.length;
    edges.push({ id, a, b, len, kind, w, horiz: A.y === Bn.y, street, patches: [] });
    return id;
  };

  // sidewalks along the vertical streets, with crosswalks over each horizontal street
  for (let vi = 0; vi < V.length; vi++) for (const sx of [-1, 1]) {
    const x = V[vi].x + sx * off(V[vi]);
    const pts = [node(`bv${vi}_${sx}_t`, x, B.y0, 'gate', vi === 2 ? 5 : 0.8)];
    for (let hj = 0; hj < H.length; hj++) pts.push(c(vi, hj, sx, -1), c(vi, hj, sx, 1));
    pts.push(node(`bv${vi}_${sx}_b`, x, B.y1, 'gate', vi === 2 ? 5 : 0.8));
    for (let i = 0; i + 1 < pts.length; i++) {
      const crossing = i % 2 === 1; // corner(-1) -> corner(+1) of the same intersection
      edge(pts[i], pts[i + 1], crossing ? 'cross' : 'walk', crossing ? 4 : V[vi].sw,
        crossing ? H[(i - 1) / 2].name : V[vi].name);
    }
  }
  // sidewalks along the horizontal streets, with crosswalks over each vertical street
  const stops = [];
  for (let hj = 0; hj < H.length; hj++) for (const sy of [-1, 1]) {
    const y = H[hj].y + sy * off(H[hj]);
    // each entry: [node, kind of the edge to the next node, street name of that edge]
    const pts = [[node(`bh${hj}_${sy}_l`, B.x0, y, 'gate', H[hj].major ? 1.5 : 0.5), 'walk', H[hj].name]];
    for (let vi = 0; vi < V.length; vi++) {
      pts.push([c(vi, hj, -1, sy), 'cross', V[vi].name]);
      if (V[vi].median) {
        // the 510 streetcar runs in Spadina's median; every crosswalk has a refuge there
        const isStop = sy === (hj % 2 ? 1 : -1);
        const m = node(`m${hj}_${sy}`, V[vi].x, y, isStop ? 'stop' : 'median', isStop ? 4 : 0.2);
        if (isStop) stops.push({ node: m, y, name: H[hj].name, sy });
        pts.push([m, 'cross', V[vi].name]);
      }
      pts.push([c(vi, hj, 1, sy), 'walk', H[hj].name]);
    }
    pts.push([node(`bh${hj}_${sy}_r`, B.x1, y, 'gate', H[hj].major ? 1.5 : 0.5), 'walk', H[hj].name]);
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, kind, street] = pts[i];
      edge(a, pts[i + 1][0], kind, kind === 'cross' ? 4 : H[hj].sw, street);
    }
  }

  // adjacency
  const adj = nodes.map(() => []);
  for (const e of edges) { adj[e.a].push([e.b, e.id]); adj[e.b].push([e.a, e.id]); }

  // ---- tiled patches -------------------------------------------------------------------
  const patches = [];
  const addPatch = (eid, s0, s1, name) => {
    const e = edges[eid]; s0 = Math.max(0, s0); s1 = Math.min(e.len, s1);
    if (s1 - s0 < 2) return;
    const A = nodes[e.a], Bn = nodes[e.b];
    const dx = Math.sign(Bn.x - A.x), dy = Math.sign(Bn.y - A.y);
    const x0 = A.x + dx * s0, y0 = A.y + dy * s0, x1 = A.x + dx * s1, y1 = A.y + dy * s1;
    const hw = e.w / 2;
    const p = {
      id: patches.length, edge: eid, s0, s1, name,
      rect: e.horiz
        ? { x: Math.min(x0, x1), y: y0 - hw, w: Math.abs(x1 - x0), h: e.w }
        : { x: x0 - hw, y: Math.min(y0, y1), w: e.w, h: Math.abs(y1 - y0) },
      tiles: Math.round((s1 - s0) * e.w * TILES_PER_M2),
      steps: 0, mj: 0, heat: 0,
    };
    patches.push(p); e.patches.push(p);
  };
  const near = (n, vi, hj) => { const N = nodes[n]; return Math.abs(N.x - V[vi].x) < 40 && Math.abs(N.y - H[hj].y) < 40; };
  for (const e of edges) {
    const A = nodes[e.a], Bn = nodes[e.b];
    const onSpadinaX = Math.abs(A.x) < 40 && Math.abs(Bn.x) < 40;
    if (e.kind === 'cross' && e.horiz && onSpadinaX) {
      addPatch(e.id, 0, e.len, `Spadina crosswalk at ${e.street === 'Spadina Ave' ? '' : ''}${H.find(h => Math.abs(h.y - A.y) < 30).name}`);
      continue;
    }
    // Spadina sidewalks: 28 m approaching each major intersection
    if (e.kind === 'walk' && !e.horiz && onSpadinaX) {
      for (let hj = 0; hj < H.length; hj++) if (H[hj].major) {
        if (near(e.a, 2, hj)) addPatch(e.id, 0, 28, `Spadina sidewalk at ${H[hj].name}`);
        if (near(e.b, 2, hj)) addPatch(e.id, e.len - 28, e.len, `Spadina sidewalk at ${H[hj].name}`);
      }
    }
    // the cross streets' sidewalks right next to Spadina
    if (e.kind === 'walk' && e.horiz) {
      for (let hj = 0; hj < H.length; hj++) if (H[hj].major && Math.abs(A.y - H[hj].y) < 20) {
        if (near(e.a, 2, hj)) addPatch(e.id, 0, 22, `${H[hj].name} sidewalk at Spadina`);
        if (near(e.b, 2, hj)) addPatch(e.id, e.len - 22, e.len, `${H[hj].name} sidewalk at Spadina`);
      }
    }
    // Kensington Market: crossings on Baldwin and at Augusta & Nassau
    if (e.kind === 'cross' && (near(e.a, 0, 2) || near(e.a, 1, 2) || near(e.a, 0, 1)) && (near(e.b, 0, 2) || near(e.b, 1, 2) || near(e.b, 0, 1))) {
      addPatch(e.id, 0, e.len, 'Kensington Market crossing');
    }
  }

  // ---- shortest paths (all pairs; ~190 nodes) --------------------------------------------
  const n = nodes.length;
  const dist = new Float64Array(n * n).fill(Infinity);
  const prev = new Int32Array(n * n).fill(-1); // prev node on the path from src
  for (let s = 0; s < n; s++) {
    const d = dist.subarray(s * n, s * n + n), p = prev.subarray(s * n, s * n + n);
    const done = new Uint8Array(n); d[s] = 0;
    for (;;) {
      let u = -1, best = Infinity;
      for (let i = 0; i < n; i++) if (!done[i] && d[i] < best) { best = d[i]; u = i; }
      if (u < 0) break; done[u] = 1;
      for (const [v, eid] of adj[u]) {
        const nd = best + edges[eid].len;
        if (nd < d[v] - 1e-9) { d[v] = nd; p[v] = u; }
      }
    }
  }
  const edgeBetween = (a, b) => adj[a].find(([v]) => v === b)[1];

  // weighted origin/destination picker
  const cand = nodes.filter(N => N.kind !== 'median');
  const wsum = cand.reduce((s, N) => s + N.w, 0);
  const pick = r => { let t = r * wsum; for (const N of cand) { t -= N.w; if (t <= 0) return N.id; } return cand[cand.length - 1].id; };

  // ---- scenery --------------------------------------------------------------------------
  const blocksX = [B.x0, ...V.flatMap(v => [v.x - v.hw - v.sw, v.x + v.hw + v.sw]), B.x1];
  const blocksY = [B.y0, ...H.flatMap(h => [h.y - h.hw - h.sw, h.y + h.hw + h.sw]), B.y1];
  const blocks = [];
  for (let i = 0; i < blocksX.length; i += 2) for (let j = 0; j < blocksY.length; j += 2)
    blocks.push({ x: blocksX[i], y: blocksY[j], w: blocksX[i + 1] - blocksX[i], h: blocksY[j + 1] - blocksY[j], bi: i / 2, bj: j / 2 });
  const parks = [], buildings = [];
  for (const b of blocks) {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const isGrange = b.bi === 4 && b.bj === 4;            // Huron-Beverley, Dundas-Sullivan
    const isBellevue = b.bi === 1 && b.bj === 2;          // Kensington, Nassau-Baldwin
    const isUofT = b.bi >= 4 && b.bj === 0;               // north of College, east
    const district = cx < -40 && cy < 500 && cy > 0 ? 'kensington'
      : Math.abs(cx) < 140 && cy > 300 && cy < 780 ? 'chinatown'
      : cy > 760 ? 'queen' : isUofT ? 'uoft' : 'plain';
    if (isGrange || isBellevue) { parks.push({ x: b.x + 3, y: b.y + 3, w: b.w - 6, h: b.h - 6, name: isGrange ? 'Grange Park' : 'Bellevue Sq' }); continue; }
    // shops along each street-facing side, a lane in the middle
    const sides = [
      { along: 'x', s0: b.x, s1: b.x + b.w, fixed: b.y, dir: 1 },
      { along: 'x', s0: b.x, s1: b.x + b.w, fixed: b.y + b.h, dir: -1 },
    ];
    for (const sd of sides) {
      let s = sd.s0 + 2, k = 0;
      while (s < sd.s1 - 6) {
        const r = hash(Math.round(b.x), Math.round(b.y), sd.dir, k++);
        const wdt = Math.min(sd.s1 - 2 - s, 7 + r * 11);
        const depth = Math.min(b.h / 2 - 4, 12 + hash(k, Math.round(s)) * 14);
        if (wdt < 4 || depth < 5) break;
        buildings.push({ x: s, y: sd.dir > 0 ? sd.fixed + 2 : sd.fixed - 2 - depth, w: wdt - 1.2, h: depth, district, r: hash(k, Math.round(b.y), 7), face: sd.dir });
        s += wdt;
      }
    }
  }
  const labels = [
    { text: 'Kensington Market', ja: 'ケンジントン', x: -180, y: 250, kind: 'district' },
    { text: 'Chinatown', ja: '唐人街', x: 70, y: 600, kind: 'district' },
    { text: 'U of T', ja: '大学', x: 200, y: -45, kind: 'district' },
    { text: 'Queen West', ja: 'クイーン', x: -150, y: 905, kind: 'district' },
  ];

  return { V, H, B, nodes, edges, adj, patches, dist, prev, n, edgeBetween, pick, stops, buildings, parks, labels, blocks };
}

// ---- paths ------------------------------------------------------------------------------
// A path is a polyline of node points with cumulative lengths, plus the stretches (by path
// distance) that are tiled.
export function makePath(W, from, to) {
  const ids = [];
  for (let v = to; v !== -1; v = W.prev[from * W.n + v]) { ids.push(v); if (v === from) break; }
  ids.reverse();
  if (ids[0] !== from) return null;
  const pts = ids.map(i => W.nodes[i]);
  const cum = [0];
  const tiled = [];
  for (let i = 1; i < ids.length; i++) {
    const eid = W.edgeBetween(ids[i - 1], ids[i]);
    const e = W.edges[eid];
    const base = cum[i - 1];
    const forward = e.a === ids[i - 1];
    for (const p of e.patches) {
      const s0 = forward ? p.s0 : e.len - p.s1, s1 = forward ? p.s1 : e.len - p.s0;
      tiled.push({ s0: base + s0, s1: base + s1, patch: p, horiz: e.horiz });
    }
    cum.push(base + e.len);
  }
  return { ids, pts, cum, len: cum[cum.length - 1], tiled };
}

// Point at distance s along a path, nudged sideways by lane metres. Returns [x, y, segHoriz].
export function pointAt(path, s, lane = 0) {
  const { pts, cum } = path;
  s = Math.max(0, Math.min(path.len, s));
  let i = 1;
  while (i < cum.length - 1 && cum[i] < s) i++;
  const A = pts[i - 1], B = pts[i];
  const seg = cum[i] - cum[i - 1] || 1, t = (s - cum[i - 1]) / seg;
  const dx = (B.x - A.x) / seg, dy = (B.y - A.y) / seg; // unit (axis-aligned)
  return [A.x + (B.x - A.x) * t - dy * lane, A.y + (B.y - A.y) * t + dx * lane, Math.abs(dx) > 0.5];
}

// ---- bots -------------------------------------------------------------------------------
// Each bot slot i, in each epoch e, makes at most one trip that fits inside the epoch.
export class Bots {
  constructor(W, seed) { this.W = W; this.seed = seed | 0; this.trips = new Map(); this.pathCache = new Map(); }
  path(a, b) {
    const k = a * 4096 + b;
    if (!this.pathCache.has(k)) this.pathCache.set(k, makePath(this.W, a, b));
    return this.pathCache.get(k);
  }
  trip(i, e) {
    const k = e * 1024 + i;
    if (this.trips.has(k)) return this.trips.get(k);
    const W = this.W, sd = this.seed;
    let t = null;
    const t0 = e * EPOCH;
    if (hash(sd, i, e, 1) < activity(t0 + EPOCH / 2)) {
      const v = (6 + hash(sd, i, e, 2) * 3) / SPEED_DEFAULT;      // metres per sim second
      const maxLen = v * EPOCH * 0.85;
      const from = W.pick(hash(sd, i, e, 3));
      for (let tries = 0; tries < 6 && !t; tries++) {
        const to = W.pick(hash(sd, i, e, 4 + tries));
        const d = W.dist[from * W.n + to];
        if (to === from || d < 60 || d > maxLen) continue;
        const path = this.path(from, to);
        if (!path) continue;
        const dur = path.len / v;
        let start = t0 + hash(sd, i, e, 11) * (EPOCH - dur);
        // streetcar riders get off together, every 10 sim minutes
        if (W.nodes[from].kind === 'stop') start = Math.max(t0, Math.floor(start / 600) * 600 + 30);
        t = { i, e, from, to, path, v, start, end: start + dur, lane: (hash(sd, i, e, 12) - 0.5) * 2.4,
          phase: hash(sd, i, e, 13), ghost: 0.45 + hash(sd, i, e, 14) * 0.25 };
      }
    }
    this.trips.set(k, t);
    return t;
  }
  // forget trips from long-gone epochs
  prune(simT) {
    const e = Math.floor(simT / EPOCH);
    for (const [k, t] of this.trips) if (Math.floor(k / 1024) < e - 1) this.trips.delete(k);
    if (this.pathCache.size > 6000) this.pathCache.clear();
  }
  // All tile steps of a trip with path distance in (sa, sb]. Calls fn(patch, s, mj, k).
  tileSteps(t, sa, sb, fn) {
    for (const seg of t.path.tiled) {
      const lo = Math.max(sa, seg.s0), hi = Math.min(sb, seg.s1);
      if (hi <= lo) continue;
      let k = Math.floor(lo / STRIDE - t.phase) + 1;
      if ((k + t.phase) * STRIDE <= lo) k++;
      for (; (k + t.phase) * STRIDE <= hi; k++) {
        const s = (k + t.phase) * STRIDE;
        if (s <= lo) continue;
        fn(seg.patch, s, stepMJ(hash(this.seed, t.i, t.e, 1000 + k)), k, seg);
      }
    }
  }
  // Totals of every bot tile step from sim time a to b (sim seconds), per hour of day.
  // Used to catch up when a page opens mid-day, so every screen shows the same numbers.
  totals(a, b, perHour) {
    let steps = 0, mj = 0;
    const e0 = Math.floor(a / EPOCH) - 1, e1 = Math.floor(b / EPOCH);
    for (let e = e0; e <= e1; e++) for (let i = 0; i < BOT_MAX; i++) {
      const t = this.trip(i, e);
      if (!t || t.end <= a || t.start >= b) continue;
      const sa = Math.max(0, (a - t.start) * t.v), sb = Math.min(t.path.len, (b - t.start) * t.v);
      this.tileSteps(t, sa, sb, (p, s, m) => {
        steps++; mj += m;
        if (perHour) { const h = Math.floor((((t.start + s / t.v) % DAY) + DAY) % DAY / 3600); perHour[h] += m; }
      });
    }
    return { steps: steps * PEOPLE_PER_BOT, mj: mj * PEOPLE_PER_BOT };
  }
}

// What a given amount of energy runs, and for how long. Numbers from docs/energy-budget.md
// where we have them; the rest are typical ratings.
export const LOADS = [
  { name: 'Pedestrian counter', note: 'µA sleep, radio report every 15 min', watts: 2.4 / 86400, honest: true },
  { name: 'Wayfinding LED', note: '1 mA marker light', watts: 86 / 43200, honest: true },
  { name: 'Our ESP32 + WiFi', note: 'the prototype brain', watts: 43000 / 86400 },
  { name: 'Phone charge', note: '15 Wh battery, full charge', joules: 54000 },
  { name: 'LED streetlight', note: '50 W, why we don\'t claim streetlights', watts: 50 },
];
