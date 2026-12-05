// Street zones for the tile dashboard (api/city.mjs, api/cluster.mjs).
// Real numbers: the same deterministic walkers the page runs (sim.js Bots, the shared seed and clock),
// replayed from the start of today's sim day, every footstep that lands on a StepTile counted per hex
// with the energy sim.js gives it (stepMJ, the same mJ the client adds up). Real players' steps and mJ
// from the store are shared out over the zones in proportion to the walkers' steps.
// Generated numbers: a few wider-city districts scaled from the measured per-tile rates, generated: true.
import * as S from '../sim.js';

const W = S.buildWorld();
const DEFAULT_SEED = 20261205;
const CACHE_MS = 2000;

// W.tiled order is fixed in sim.js: 0 west corner, 1 east corner + Spadina crosswalk, 2 and 3 the
// Dundas walk mouths, 4 the 510 boarding zone, then the west and east mid-block patches (when found).
const ZONE_INFO = [
  { id: 'west-corner', name: 'West corner landing', name_ja: '西角 横断歩道前' },
  { id: 'east-corner', name: 'East corner + Spadina crosswalk', name_ja: '東角 スパダイナ横断歩道' },
  { id: 'dundas-west', name: 'Dundas west walk mouth', name_ja: 'ダンダス西 歩道口' },
  { id: 'dundas-east', name: 'Dundas east walk mouth', name_ja: 'ダンダス東 歩道口' },
  { id: 'stop-510', name: '510 boarding zone', name_ja: '510系統 乗車位置' },
  { id: 'midblock-west', name: 'Mid-block west (shop doors)', name_ja: '西ブロック中央 店先' },
  { id: 'midblock-east', name: 'Mid-block east (shop doors)', name_ja: '東ブロック中央 店先' },
];

// every hex tile of every patch (the same rule as sim.js onTiles: whole hex inside the patch)
const TILES = []; // { key, q, r, zone }
const tileOf = new Map();
W.tiled.forEach((R, zi) => {
  const [q0] = S.hexAt(R.x - 1, R.y - 1), [q1] = S.hexAt(R.x + R.w + 1, R.y + R.h + 1);
  const [, r0] = S.hexAt(R.x, R.y - 1), [, r1] = S.hexAt(R.x, R.y + R.h + 1);
  for (let r = Math.min(r0, r1) - 1; r <= Math.max(r0, r1) + 1; r++)
    for (let q = Math.min(q0, q1) - 40; q <= Math.max(q0, q1) + 40; q++) {
      const k = q + ',' + r;
      if (tileOf.has(k) || !S.hexInRect(R, q, r)) continue;
      const t = { key: k, q, r, zone: zi };
      tileOf.set(k, t); TILES.push(t);
    }
});
const zoneMeta = (zi) => ZONE_INFO[zi] || { id: 'patch-' + zi, name: 'Tile patch ' + (zi + 1), name_ja: 'タイル区画 ' + (zi + 1) };

// the street sits at Spadina and Dundas; map its metres onto the city map (0..1)
const mapX = (x) => +(0.40 + (x - 70) / 1100).toFixed(4);
const mapY = (y) => +(0.44 + y / 1100).toFixed(4);

async function readStore() {
  try {
    const { readPublicState } = await import('./store.mjs');
    let timer;
    return await Promise.race([
      readPublicState(),
      new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('store timeout')), 3000); }),
    ]).finally(() => clearTimeout(timer));
  } catch (e) {
    console.warn('zones: store read failed:', e?.message);
    return null;
  }
}

let cache = null, cacheAt = 0, pending = null;
let botsCache = null; // reuse memoized trips while seed and clock stay the same

/** Per-tile and per-zone numbers for today. Cached about 2 s per instance. */
export function street() {
  if (cache && Date.now() - cacheAt < CACHE_MS) return Promise.resolve(cache);
  pending ??= compute().then((v) => { cache = v; cacheAt = Date.now(); return v; }).finally(() => { pending = null; });
  return pending;
}

async function compute() {
  const st = await readStore();
  const seed = Number.isFinite(st?.seed) ? st.seed : DEFAULT_SEED;
  const now = Date.now();
  const clock = st?.clock && Number.isFinite(st.clock.simAnchor) ? st.clock
    : { simAnchor: 11 * 3600, realAnchor: now, speed: S.SPEED_DEFAULT };
  const sig = seed + '|' + clock.simAnchor + '|' + clock.realAnchor + '|' + clock.speed;
  const simAt = (sec) => clock.simAnchor + (sec * 1000 - clock.realAnchor) / 1000 * clock.speed;
  const realOfSim = (sim) => clock.realAnchor / 1000 + (sim - clock.simAnchor) / clock.speed;
  if (!botsCache || botsCache.sig !== sig) botsCache = { sig, bots: new S.Bots(W, seed, simAt) };
  const bots = botsCache.bots;

  const tr = now / 1000, simNow = simAt(tr), day = Math.floor(simNow / S.DAY);
  const a = Math.max(realOfSim(day * S.DAY), tr - S.DAY); // start of today's sim day, in real seconds
  const per = new Map(); // key -> { steps, mj, spm, last }
  for (let e = Math.floor(a / S.EPOCH) - 1; e <= Math.floor(tr / S.EPOCH); e++) for (let i = 0; i < S.BOT_MAX; i++) {
    const t = bots.trip(i, e);
    if (!t || t.end <= a || t.start >= tr) continue;
    bots.steps(t, Math.max(0, (a - t.start) * t.v), Math.min(t.path.len, (tr - t.start) * t.v), (x, y, m, k, s) => {
      const [q, r] = S.hexAt(x, y), key = q + ',' + r;
      let p = per.get(key);
      if (!p) per.set(key, p = { steps: 0, mj: 0, spm: 0, last: 0, lastMJ: 0 });
      const at = t.start + s / t.v;
      p.steps++; p.mj += m;
      if (at > tr - 60) p.spm++;
      if (at > p.last) { p.last = at; p.lastMJ = m; }
    });
  }
  bots.prune(tr);

  // walkers per zone
  const zones = W.tiled.map((R, zi) => ({ zi, ...zoneMeta(zi), rect: R, tiles: [], steps: 0, mj: 0, spm: 0, active: 0 }));
  for (const t of TILES) {
    const p = per.get(t.key) || { steps: 0, mj: 0, spm: 0, last: 0, lastMJ: 0 };
    const z = zones[t.zone];
    z.tiles.push({ t, p });
    z.steps += p.steps; z.mj += p.mj; z.spm += p.spm; if (p.spm > 0) z.active++;
  }
  // real players: shared out over the zones (and their tiles) by the walkers' share of steps
  const people = { steps: Math.max(0, Number(st?.people?.steps) || 0), mj: Math.max(0, Number(st?.people?.mj) || 0) };
  const botSteps = zones.reduce((s, z) => s + z.steps, 0) || 1;
  for (const z of zones) {
    const share = z.steps / botSteps;
    z.peopleSteps = Math.round(people.steps * share); z.peopleMJ = people.mj * share;
  }
  return { at: now, seed, clock, simHour: +((((simNow % S.DAY) + S.DAY) % S.DAY) / 3600).toFixed(2),
    sinceS: Math.round(tr - a), people, online: st?.online ?? null, zones };
}

/** Districts for /api/city: the real zones, then generated wider-city districts. */
export function districts(s) {
  const real = s.zones.map((z) => ({
    id: z.id, name: z.name, name_ja: z.name_ja,
    x: mapX(z.rect.x + z.rect.w / 2), y: mapY(z.rect.y + z.rect.h / 2),
    tiles: z.tiles.length, active_tiles: z.active,
    count: z.steps + z.peopleSteps, spm: z.spm,
    total_energy_mj: +(z.mj + z.peopleMJ).toFixed(1),
    bot_steps: z.steps, people_steps: z.peopleSteps, generated: false,
  }));
  // measured rates across the real tiles
  const nT = real.reduce((a, d) => a + d.tiles, 0) || 1;
  const steps = real.reduce((a, d) => a + d.count, 0), mj = real.reduce((a, d) => a + d.total_energy_mj, 0);
  const spm = real.reduce((a, d) => a + d.spm, 0), active = real.reduce((a, d) => a + d.active_tiles, 0);
  const perTile = steps / nT, perTileSpm = spm / nT, mjPerStep = steps ? mj / steps : 30, activeFrac = active / nT;
  const minute = Math.floor(s.at / 60000);
  const wobble = (i, n) => 1 + 0.08 * Math.sin(minute / 7 + i * 1.7 + n) + 0.04 * Math.sin(s.at / 9000 + i * 2.3);
  // footfall: busy relative to the Spadina-Dundas tiles (Toronto pedestrian counts, rough orders)
  const GEN = [
    { id: 'kensington-market', name: 'Kensington Market', name_ja: 'ケンジントン・マーケット', x: 0.355, y: 0.43, tiles: 420, foot: 0.8 },
    { id: 'chinatown-spadina', name: 'Chinatown (Spadina Ave)', name_ja: 'チャイナタウン（スパダイナ通り）', x: 0.415, y: 0.37, tiles: 760, foot: 1.1 },
    { id: 'queen-west', name: 'Queen West', name_ja: 'クイーン・ウエスト', x: 0.37, y: 0.58, tiles: 900, foot: 0.95 },
    { id: 'union-concourse', name: 'Union Station concourse', name_ja: 'ユニオン駅 コンコース', x: 0.56, y: 0.84, tiles: 1800, foot: 2.6 },
    { id: 'yonge-dundas', name: 'Yonge-Dundas Square', name_ja: 'ヤング＝ダンダス・スクエア', x: 0.63, y: 0.44, tiles: 1200, foot: 2.1 },
  ];
  const gen = GEN.map((g, i) => {
    const w = wobble(i, 0), cnt = Math.round(perTile * g.tiles * g.foot * (0.95 + 0.1 * ((i * 37) % 10) / 10));
    return {
      id: g.id, name: g.name, name_ja: g.name_ja, x: g.x, y: g.y, tiles: g.tiles,
      active_tiles: Math.min(g.tiles, Math.round(g.tiles * Math.min(1, activeFrac * g.foot ** 0.6) * w)),
      count: cnt, spm: Math.round(perTileSpm * g.tiles * g.foot * w),
      total_energy_mj: +(cnt * mjPerStep).toFixed(1), generated: true,
    };
  });
  return { real, gen, rates: { per_tile_steps: +perTile.toFixed(1), per_tile_spm: +perTileSpm.toFixed(3), mj_per_step: +mjPerStep.toFixed(2) } };
}

/** Tiles of one zone for /api/cluster (default: the busiest). */
export function clusterOf(s, zoneId) {
  const z = s.zones.find((x) => x.id === zoneId) || s.zones.reduce((b, x) => (x.steps > b.steps ? x : b), s.zones[0]);
  const share = z.steps ? z.peopleSteps / z.steps : 0, mjShare = z.mj ? z.peopleMJ / z.mj : 0;
  const tiles = z.tiles.map(({ t, p }, i) => ({
    id: z.id + '-' + String(i + 1).padStart(3, '0'), q: t.q, r: t.r, online: true,
    count: Math.round(p.steps * (1 + share)), spm: p.spm,
    last_peak_v: p.lastMJ ? +(2 + 7 * Math.min(1, p.lastMJ / 70)).toFixed(2) : 0,
    last_energy_mj: +p.lastMJ.toFixed(3), total_energy_mj: +(p.mj * (1 + mjShare)).toFixed(3),
  }));
  return { zone: z, tiles };
}

export const zoneIds = () => W.tiled.map((_, zi) => zoneMeta(zi).id);
