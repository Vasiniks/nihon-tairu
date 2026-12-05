// 日本のタイル街: the close-up street at dusk, people, tiles, and the link to the server.
import * as S from './sim.js';

const $ = s => document.querySelector(s);
const qs = new URLSearchParams(location.search);
const SCREEN = qs.has('screen');
// host key: ?host=<key> saves it in this browser (so the booth device keeps it); ?host=off forgets it.
// Host controls show only with a key, and every speed and reset message carries it. The public booth
// URL (?screen=1) without a key shows no host controls.
const HOSTKEY = (() => {
  const q = (qs.get('host') || '').trim();
  try {
    if (q === 'off') { localStorage.removeItem('nt-city-host'); return ''; }
    if (q) localStorage.setItem('nt-city-host', q);
    return q || localStorage.getItem('nt-city-host') || '';
  } catch { return q === 'off' ? '' : q; }
})();
const HOST = !!HOSTKEY;
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const WIDE = matchMedia('(min-width: 901px)');
if (SCREEN) document.body.classList.add('screen');
if (HOST) document.body.classList.add('host');
const W = S.buildWorld();
const TAU = Math.PI * 2;
const PITS = W.pits || W.trees.map(t => ({ x: t.x - 0.7, y: t.y - 0.6, w: 1.4, h: 1.2 }));
const PATCHES = W.tiled || [];
const CONCRETE = [...W.sidewalk, ...W.dundasWalks];

// ---- clock: walkers move in real (server) time; the sim clock sets the time of day ------------
let clock = { simAnchor: 11 * 3600, realAnchor: Date.now(), speed: S.SPEED_DEFAULT }, offset = 0;
const nowMs = () => Date.now() + offset;
const simAt = sec => clock.simAnchor + (sec * 1000 - clock.realAnchor) / 1000 * clock.speed;
const realOfSim = sim => clock.realAnchor / 1000 + (sim - clock.simAnchor) / clock.speed;
const hourOf = t => (((t % S.DAY) + S.DAY) % S.DAY) / 3600;
// locked to daytime with a light theme (2026-12-05): no night overlay, streetlights or neon; the clock still runs
const LIGHT = true;
const nightness = () => 0;
let seed = 20261205, bots = new S.Bots(W, seed, simAt);

// ---- totals ----------------------------------------------------------------------------------
const T = { bot: { steps: 0, mj: 0 }, people: { steps: 0, mj: 0 }, me: { steps: 0, mj: 0, shared: 0 }, day: null, last: null };
let online = false;
const recent = [];
const addPower = (ms, mj) => recent.push([ms, mj]);
function powerW(ms) { while (recent.length && recent[0][0] < ms - 4000) recent.shift(); let s = 0; for (const r of recent) s += r[1]; return s / 4000; }
function setClock(c) { clock = c; bots.clear(); T.last = null; markSpeed(); }
function catchUp(tr) {
  heat.clear();
  T.day = Math.floor(simAt(tr) / S.DAY);
  // the heat map starts from today's steps, so it shows which patch earns the most
  T.bot = bots.totals(Math.max(realOfSim(T.day * S.DAY), tr - 1800), tr, null, (x, y) => { const [q, r] = S.hexAt(x, y), [cx, cy] = S.hexCenter(q, r); bump(q + ',' + r, cx, cy); });
  T.last = tr;
}

// ---- tiles -----------------------------------------------------------------------------------
// lit: tiles pressed by walkers (amber) and other players (white); mine: your own trail
const lit = new Map(), mine = new Map(), lastPress = new Map(), heat = new Map(), rings = [], pops = [];
function bump(k, x, y) { const h = heat.get(k); if (h) h.n++; else heat.set(k, { n: 1, x, y }); }
function press(q, r, kind, by, ms) {
  const k = q + ',' + r, [x, y] = S.hexCenter(q, r);
  lit.set(k, { t: ms, kind, x, y }); lastPress.set(k, { t: ms, by }); bump(k, x, y);
}
function advance(ms) {
  const tr = ms / 1000;
  if (T.last == null || tr < T.last || tr - T.last > 5 || Math.floor(simAt(tr) / S.DAY) !== T.day) { catchUp(tr); return; }
  const e = Math.floor(tr / S.EPOCH);
  for (let ep = e - 1; ep <= e; ep++) for (let i = 0; i < S.BOT_MAX; i++) {
    const t = bots.trip(i, ep);
    if (!t || t.end <= T.last || t.start >= tr) continue;
    bots.steps(t, Math.max(0, (T.last - t.start) * t.v), Math.min(t.path.len, (tr - t.start) * t.v), (x, y, mj) => {
      T.bot.steps++; T.bot.mj += mj;
      const [q, r] = S.hexAt(x, y); press(q, r, 'b', 'b', ms); addPower(ms, mj);
    });
  }
  T.last = tr;
  if (Math.random() < 0.01) bots.prune(tr);
}

// ---- me --------------------------------------------------------------------------------------
// One player per tab. A reload keeps this tab's player (sessionStorage); the browser's saved player
// (localStorage) goes to one tab at a time, so a second tab, e.g. to test, is a new player instead of
// sharing the id and hiding itself on the other tab. The booth never takes a player id.
const TAB = Math.random().toString(36).slice(2);
const savedPid = localStorage.getItem('nt-city-pid');
const heldElsewhere = () => { try { const c = JSON.parse(localStorage.getItem('nt-city-claim') || 'null'); return !!c && c.pid === savedPid && c.tab !== TAB && Date.now() - c.t < 4000; } catch { return false; } };
const sessPid = sessionStorage.getItem('nt-city-pid');
const SECOND = !SCREEN && !sessPid && !!savedPid && heldElsewhere();
// PRIMARY: this tab plays the browser's saved player, so it alone saves the id and name and holds the claim
const PRIMARY = !SCREEN && !SECOND && (!sessPid || sessPid === savedPid);
const me = { id: SCREEN ? null : sessPid || (SECOND ? null : savedPid), name: PRIMARY ? localStorage.getItem('nt-city-name') || '' : '',
  x: 67.5 + Math.random() * 2.5, y: 1.5 + Math.random() * 2.8, hx: 1, hy: 0, route: [], acc: 0, foot: 0, walk: 0,
  keys: new Set(), moved: false, sent: 0, tapped: false };
// the primary tab says "I hold this player" every 1.5 s; a tab opened meanwhile sees it and becomes a new player
function claimTab() { if (PRIMARY && me.id) try { localStorage.setItem('nt-city-claim', JSON.stringify({ pid: me.id, tab: TAB, t: Date.now() })); } catch {} }
if (PRIMARY) { claimTab(); setInterval(claimTab, 1500); }
const WALK = 2.2; // m/s, a brisk walk
const WALKABLE = [...CONCRETE, W.zebraDundas, W.zebraSpadina, W.platform, { x: 98.6, y: 16.2, w: 7, h: 2.4 }];
const inPit = (x, y) => PITS.some(r => S.inRect(r, x, y));
const walkable = (x, y) => !inPit(x, y) && WALKABLE.some(r => S.inRect(r, x, y));
function lineWalkable(x0, y0, x1, y1) {
  const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.4);
  for (let i = 1; i <= n; i++) if (!walkable(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n)) return false;
  return true;
}
function nearestWalkable(x, y) {
  let best = [me.x, me.y], bd = Infinity;
  for (const r of WALKABLE) {
    const px = Math.max(r.x + 0.25, Math.min(r.x + r.w - 0.25, x)), py = Math.max(r.y + 0.25, Math.min(r.y + r.h - 0.25, y));
    const d = (px - x) ** 2 + (py - y) ** 2; if (d < bd) { bd = d; best = [px, py]; }
  }
  return best;
}
// a target inside a tree pit moves to the nearest side of the pit you can stand on
function offPit([x, y]) {
  const r = PITS.find(p => S.inRect(p, x, y)); if (!r) return [x, y];
  const c = [[x - r.x, r.x - 0.2, y], [r.x + r.w - x, r.x + r.w + 0.2, y], [y - r.y, x, r.y - 0.2], [r.y + r.h - y, x, r.y + r.h + 0.2]]
    .filter(([, px, py]) => walkable(px, py)).sort((a, b) => a[0] - b[0])[0];
  return c ? [c[1], c[2]] : [me.x, me.y];
}
function nearestNode(x, y) {
  let best = 0, bd = Infinity;
  for (const n of W.nodes) { const d = Math.hypot(n.x - x, n.y - y); if (d < bd && (d < 1 || lineWalkable(x, y, n.x, n.y))) { bd = d; best = n.id; } }
  return best;
}
function routeTo(tx, ty) {
  if (SCREEN) return;
  const t = offPit(walkable(tx, ty) ? [tx, ty] : nearestWalkable(tx, ty));
  if (lineWalkable(me.x, me.y, t[0], t[1])) me.route = [t];
  else { const p = S.makePath(W, nearestNode(me.x, me.y), nearestNode(t[0], t[1])); me.route = p ? [...p.pts.map(n => [n.x, n.y]), t] : [t]; }
  me.tapped = true; hideHint();
}
function moveMe(dt, ms) {
  let dx = 0, dy = 0;
  if (me.keys.has('l')) dx--; if (me.keys.has('r')) dx++; if (me.keys.has('u')) dy--; if (me.keys.has('d')) dy++;
  if (cam.rot) [dx, dy] = [dy, -dx]; // keys follow the screen, not the street
  let moved = 0, mx = 0, my = 0;
  if (dx || dy) {
    me.route = [];
    const k = WALK * dt / Math.hypot(dx, dy);
    if (walkable(me.x + dx * k, me.y)) { me.x += dx * k; mx += dx * k; }
    if (walkable(me.x, me.y + dy * k)) { me.y += dy * k; my += dy * k; }
    moved = Math.hypot(mx, my);
  } else if (me.route.length) {
    let left = WALK * dt;
    while (left > 0 && me.route.length) {
      const [tx, ty] = me.route[0], d = Math.hypot(tx - me.x, ty - me.y);
      const step = Math.min(d, left);
      if (d > 1e-6) { mx += (tx - me.x) / d * step; my += (ty - me.y) / d * step; me.x += (tx - me.x) / d * step; me.y += (ty - me.y) / d * step; }
      left -= step; moved += step;
      if (d <= step + 1e-6) me.route.shift();
    }
  }
  me.walk += ((moved > 1e-6 ? 1 : 0) - me.walk) * Math.min(1, dt * 10);
  if (moved < 1e-6) return;
  const h = Math.hypot(mx, my); if (h > 1e-6) { me.hx = mx / h; me.hy = my / h; }
  me.moved = true; me.acc += moved;
  while (me.acc >= S.STRIDE) {
    me.acc -= S.STRIDE; me.foot ^= 1;
    const lat = me.foot ? S.FOOT : -S.FOOT;
    myStep(ms, me.x - me.hy * lat, me.y + me.hx * lat);
  }
}
function myStep(ms, fx, fy) {
  if (!S.onTiles(W, fx, fy)) return;
  const [q, r] = S.hexAt(fx, fy), k = q + ',' + r, prev = lastPress.get(k), [x, y] = S.hexCenter(q, r);
  // someone else pressed this exact tile a moment ago: it's already down, so it counts once
  if (prev && prev.by !== 'me' && ms - prev.t < S.LOCKOUT_MS) { T.me.shared++; rings.push({ x, y, t: ms, shared: true }); return; }
  const mj = Math.round(S.stepMJ(Math.random()) * 10) / 10; // the server keeps 0.1 mJ, so the counter matches it
  mine.set(k, { t: ms, x, y }); lastPress.set(k, { t: ms, by: 'me' }); bump(k, x, y);
  rings.push({ x, y, t: ms }); pops.push({ x, y, t: ms, txt: `+${Math.round(mj)} mJ`, dx: me.foot ? 16 : -16 });
  if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(6);
  pending.push({ cell: k, mj, t: Date.now(), sent: 0 });
  if (pending.length > 300) { const d = pending.shift(); carry.steps++; carry.mj += d.mj; } // the counter keeps it
  showMe();
  if (online) flushSteps();
  else { T.people.steps++; T.people.mj += mj; addPower(ms, mj); }
}

// ---- my steps: kept until the server echoes them back ------------------------------------------
// Every step waits in `pending` until the server's 'steps' broadcast echoes it (our id, same cell).
// Offline steps wait there too (at most 300; at the next welcome, any older than 60 s are dropped);
// after a welcome they go again, paced under the relay's 6 steps/s. "You" shows the server's total
// plus the pending steps, and never runs backwards within a day (`carry` holds anything dropped).
const pending = [], srv = { steps: 0, mj: 0, known: false }, carry = { steps: 0, mj: 0 }, bucket = { n: 5, t: 0 };
function showMe() {
  let s = srv.steps + carry.steps + pending.length, j = srv.mj + carry.mj;
  for (const p of pending) j += p.mj;
  if (s < T.me.steps) { carry.steps += T.me.steps - s; s = T.me.steps; }
  if (j < T.me.mj - 1e-6) { carry.mj += T.me.mj - j; j = T.me.mj; }
  T.me.steps = s; T.me.mj = j;
}
// at most 5 steps/s (burst 5): fresh steps first, since they light tiles for everyone, then the backlog
function flushSteps() {
  if (!online || !ws || ws.readyState !== 1) return;
  const now = Date.now();
  bucket.n = Math.min(5, bucket.n + (now - bucket.t) / 200); bucket.t = now;
  for (const fresh of [true, false]) for (const p of pending) {
    if (bucket.n < 1) return;
    if (p.sent || (fresh && now - p.t > 1500)) continue;
    send({ t: 'step', cell: p.cell, mj: p.mj }); p.sent = now; bucket.n--;
  }
}
setInterval(flushSteps, 100);
// the server echoed one of our steps: it's counted
function acked(cell) {
  const i = pending.findIndex(p => p.sent && p.cell === cell);
  if (i < 0) return;
  const [p] = pending.splice(i, 1); srv.steps++; srv.mj += p.mj;
}
function welcomeMe(m, prevId) {
  if (srv.known && m.id === prevId) {
    // steps sent on the last socket that the server counted but never echoed are already in its total
    let extra = m.steps - srv.steps;
    for (let i = 0; i < pending.length && extra > 0;) if (pending[i].sent) { pending.splice(i, 1); extra--; } else i++;
  } else { carry.steps = carry.mj = 0; T.me.steps = T.me.mj = 0; } // first welcome, or a new player
  const old = Date.now() - 60000;
  for (let i = pending.length - 1; i >= 0; i--) {
    const p = pending[i];
    if (p.t < old) { pending.splice(i, 1); carry.steps++; carry.mj += p.mj; } else p.sent = 0; // the rest go again
  }
  srv.steps = m.steps; srv.mj = m.mj || 0; srv.known = true;
  showMe();
}

// ---- network ---------------------------------------------------------------------------------
// One live socket at a time. The Vercel relay closes each socket with code 4000 ('rotate') before its
// 300 s cutoff: reconnect at once. Any other close waits 1.5 s. A watchdog drops a socket that gets no
// welcome within 8 s of opening, or, once welcomed, hears nothing for 3 s (state comes at least once a
// second; past Vercel's cutoff a socket can stay OPEN but silent for 10-15 s).
let ws = null, others = new Map(), board = [], onlineCount = 0, pingTimer = null, lastPeopleMJ = null;
let retryT = 0, lastMsg = 0, openedAt = 0, startedAt = 0, welcomed = false;
const send = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
function connect() {
  if (qs.has('solo') || location.protocol === 'file:') return;
  clearTimeout(retryT); retryT = 0;
  if (ws) return; // already connecting or connected
  const url = qs.get('relay') || (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  let s;
  try { s = new WebSocket(url); } catch { retry(1500); return; }
  ws = s; welcomed = false; openedAt = 0; startedAt = lastMsg = Date.now();
  s.onopen = () => {
    if (ws !== s) return;
    openedAt = lastMsg = Date.now();
    // the booth only watches: the server adds no player for it and doesn't count it
    send(SCREEN ? { t: 'hello', watch: true } : { t: 'hello', name: me.name, color: '', pid: me.id });
    clearInterval(pingTimer); ping(); pingTimer = setInterval(ping, 5000);
  };
  s.onmessage = ev => { if (ws !== s) return; lastMsg = Date.now(); try { handle(JSON.parse(ev.data)); } catch (err) { console.warn(err); } };
  // a socket that rotates within 5 s of opening waits too, so a relay that keeps closing can't spin us
  s.onclose = ev => { if (ws !== s) return; dropSocket(); retry(ev.code === 4000 && Date.now() - startedAt > 5000 ? 0 : 1500); };
}
function dropSocket() {
  const s = ws; ws = null; online = false; welcomed = false; clearInterval(pingTimer);
  if (s) { s.onopen = s.onmessage = s.onclose = null; try { s.close(); } catch {} }
}
function retry(ms) { if (!retryT) retryT = setTimeout(() => { retryT = 0; connect(); }, ms); }
setInterval(() => {
  if (!ws) return;
  const now = Date.now(), st = ws.readyState;
  const stale = st === 0 ? now - startedAt > 8000 : st === 1 ? (welcomed ? now - lastMsg > 3000 : now - openedAt > 8000) : now - lastMsg > 3000;
  if (stale) { dropSocket(); retry(0); }
}, 500);
addEventListener('online', () => { if (!ws) connect(); });
const ping = () => send({ t: 'ping', c: Date.now() });
function handle(m) {
  const ms = nowMs();
  if (m.t === 'welcome') {
    online = true; welcomed = true;
    const prevId = me.id;
    if (!SCREEN && m.id) {
      me.id = m.id; sessionStorage.setItem('nt-city-pid', m.id); if (PRIMARY) { localStorage.setItem('nt-city-pid', m.id); claimTab(); }
      me.name = m.name ?? me.name; syncMe();
      me.moved = true; // send where we stand now, so others see us before our first step (else we sit at 0,0)
    }
    if (m.seed !== seed) { seed = m.seed; bots = new S.Bots(W, seed, simAt); }
    offset = m.now - Date.now(); setClock(m.clock);
    if (!SCREEN && typeof m.steps === 'number') welcomeMe(m, prevId);
    bucket.n = 5; bucket.t = Date.now(); flushSteps(); // then the rest of the backlog at 5/s
    lastPeopleMJ = null;
  } else if (m.t === 'pong') {
    const rtt = Date.now() - m.c, off = m.now - (m.c + rtt / 2);
    offset = Math.abs(off - offset) > 2000 ? off : offset * 0.7 + off * 0.3;
  } else if (m.t === 'clock') setClock(m.clock);
  else if (m.t === 'reset') {
    T.me = { steps: 0, mj: 0, shared: 0 }; T.people = { steps: 0, mj: 0 };
    pending.length = 0; srv.steps = srv.mj = 0; carry.steps = carry.mj = 0;
    lit.clear(); mine.clear(); lastPress.clear(); heat.clear(); rings.length = 0; pops.length = 0; lastPeopleMJ = null; setClock(m.clock);
  } else if (m.t === 'state') {
    onlineCount = m.online;
    if (lastPeopleMJ != null && m.people.mj > lastPeopleMJ) addPower(ms, m.people.mj - lastPeopleMJ);
    lastPeopleMJ = m.people.mj; board = m.board;
    // our steps not yet re-sent after a reconnect still count here, so the players' total doesn't dip
    let ps = m.people.steps, pj = m.people.mj;
    for (const p of pending) if (!p.sent) { ps++; pj += p.mj; }
    T.people = { steps: ps, mj: pj };
    const seen = new Set();
    for (const [id, name, , x, y] of m.players) {
      if (id === me.id) continue;
      seen.add(id);
      const o = others.get(id);
      if (o) { const h = Math.hypot(x - o.tx, y - o.ty); if (h > 0.02) { o.hx = (x - o.tx) / h; o.hy = (y - o.ty) / h; } o.tx = x; o.ty = y; o.name = name; }
      else others.set(id, { id, name, x, y, tx: x, ty: y, hx: 1, hy: 0, dist: 0, walk: 0 });
    }
    for (const id of others.keys()) if (!seen.has(id)) others.delete(id);
  } else if (m.t === 'steps') {
    for (const [key, , id] of m.list) { if (me.id && id === me.id) { acked(key); continue; } const [q, r] = key.split(',').map(Number); if (Number.isFinite(q) && Number.isFinite(r)) press(q, r, 'o', id, ms); }
  }
}

// ---- camera ----------------------------------------------------------------------------------
// Landscape: the street runs left to right. Portrait phones: it runs top to bottom, shops on the right.
const cv = $('#map'), ctx = cv.getContext('2d'), panelEl = $('#panel');
let DPR = 1, CW = 0, CH = 0, SB = 0, PB = 0, PHONE = false;
const cam = { x: 65, y: 5.2, s: 50, s0: 50, rot: false, follow: !SCREEN, ready: false };
// the map's visible centre: left of the docked panel on laptops, above the sheet's peek on phones
const cx0 = () => (CW - SB) / 2, cy0 = () => (CH - PB) / 2;
// landscape phones are short: frame the shopfronts and the sidewalk instead of following y
const aimY = () => PHONE && !cam.rot ? 2.6 : me.y + (PHONE ? 1.5 : 2.4);
function resize() {
  DPR = Math.min(2, devicePixelRatio || 1);
  CW = innerWidth; CH = innerHeight; PHONE = !WIDE.matches;
  SB = !PHONE && panelEl ? panelEl.offsetWidth : 0;
  if (!PHONE) PB = 0;
  else if (panelEl && !panelEl.classList.contains('open')) { const p = CH - panelEl.getBoundingClientRect().top; PB = p > 40 && p < CH / 2 ? p : 104; }
  else PB = PB || 104;
  cv.width = Math.round(CW * DPR); cv.height = Math.round(CH * DPR);
  cam.rot = CH > CW * 1.15;
  const z = cam.ready ? cam.s / cam.s0 : 1;
  cam.s0 = SCREEN ? CH / 28 : cam.rot ? CW / 12 : Math.max(32, CH / 17);
  cam.s = cam.s0 * z;
  if (!cam.ready) { cam.x = SCREEN ? 88 : me.x; cam.y = SCREEN ? 8 : aimY(); cam.ready = true; }
  clampCam();
}
const halfAlong = () => (cam.rot ? CH - PB : CW - SB) / 2 / cam.s, halfAcross = () => (cam.rot ? CW - SB : CH - PB) / 2 / cam.s;
function clampCam() {
  cam.s = Math.max(cam.s0 * 0.5, Math.min(cam.s0 * 2.6, cam.s));
  const ha = halfAlong(), hc = halfAcross();
  cam.x = ha * 2 > S.L + 16 ? S.L / 2 : Math.max(-8 + ha, Math.min(S.L + 8 - ha, cam.x));
  cam.y = hc * 2 > W.Y1 - W.Y0 ? (W.Y0 + W.Y1) / 2 : Math.max(W.Y0 + hc, Math.min(W.Y1 - hc, cam.y));
}
function applyCam() {
  const s = cam.s * DPR, cx = cx0() * DPR, cy = cy0() * DPR;
  if (cam.rot) ctx.setTransform(0, s, -s, 0, cx + s * cam.y, cy - s * cam.x);
  else ctx.setTransform(s, 0, 0, s, cx - s * cam.x, cy - s * cam.y);
}
const toScreen = (x, y) => cam.rot ? [cx0() - cam.s * (y - cam.y), cy0() + cam.s * (x - cam.x)] : [cx0() + cam.s * (x - cam.x), cy0() + cam.s * (y - cam.y)];
const toWorld = (px, py) => cam.rot ? [cam.x + (py - cy0()) / cam.s, cam.y - (px - cx0()) / cam.s] : [cam.x + (px - cx0()) / cam.s, cam.y + (py - cy0()) / cam.s];
function zoomAt(f, px, py) {
  const [wx, wy] = toWorld(px, py); cam.s *= f; clampCam();
  const [nx, ny] = toWorld(px, py); cam.x += wx - nx; cam.y += wy - ny; clampCam();
}
function panBy(dx, dy) { if (cam.rot) { cam.x -= dy / cam.s; cam.y += dx / cam.s; } else { cam.x -= dx / cam.s; cam.y -= dy / cam.s; } clampCam(); }

const pts = new Map();
let dragged = 0, pinch = null;
cv.addEventListener('pointerdown', e => {
  cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); dragged = 0;
  if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), s: cam.s }; }
});
cv.addEventListener('pointermove', e => {
  if (!pts.has(e.pointerId)) { hover(e.clientX, e.clientY); return; }
  const [px, py] = pts.get(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
  if (pts.size === 2 && pinch) { const [a, b] = [...pts.values()]; zoomAt(pinch.s * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d / cam.s, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); dragged = 99; return; }
  dragged += Math.abs(e.clientX - px) + Math.abs(e.clientY - py);
  if (dragged > 6) { cv.classList.add('drag'); panBy(e.clientX - px, e.clientY - py); setFollow(false); }
});
cv.addEventListener('pointerup', e => {
  if (!pts.has(e.pointerId)) return;
  pts.delete(e.pointerId); if (pts.size < 2) pinch = null; cv.classList.remove('drag');
  if (dragged > 6 || pts.size) return;
  if (sheetOpen()) { setSheet(false); return; } // a tap on the map only closes the sheet
  const [wx, wy] = toWorld(e.clientX, e.clientY); routeTo(wx, wy);
});
cv.addEventListener('pointercancel', e => { pts.delete(e.pointerId); pinch = null; });
cv.addEventListener('wheel', e => {
  e.preventDefault();
  if (e.ctrlKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
  else { cam.x += (cam.rot ? e.deltaY : e.deltaY + e.deltaX) / cam.s * 0.6; clampCam(); setFollow(false); }
}, { passive: false });
cv.addEventListener('pointerleave', () => { tip.style.opacity = 0; });
const KEYS = { ArrowLeft: 'l', a: 'l', A: 'l', ArrowRight: 'r', d: 'r', D: 'r', ArrowUp: 'u', w: 'u', W: 'u', ArrowDown: 'd', s: 'd', S: 'd' };
addEventListener('keydown', e => { if (SCREEN || e.target.tagName === 'INPUT') return; const k = KEYS[e.key]; if (k) { me.keys.add(k); e.preventDefault(); hideHint(); } });
addEventListener('keyup', e => { const k = KEYS[e.key]; if (k) me.keys.delete(k); });
addEventListener('blur', () => me.keys.clear());

function setFollow(on) { cam.follow = on && !SCREEN; $('#b-me')?.setAttribute('aria-pressed', cam.follow); }
$('#b-me').onclick = () => setFollow(true);
$('#b-in').onclick = () => zoomAt(1.4, cx0(), cy0());
$('#b-out').onclick = () => zoomAt(1 / 1.4, cx0(), cy0());
let heatOn = false, tipT = 0;
$('#b-heat').onclick = () => {
  heatOn = !heatOn; $('#b-heat').setAttribute('aria-pressed', heatOn);
  // touch screens can't hover a tile, so the heat view says once what it shows, beside the button
  if (heatOn && !matchMedia('(hover: hover)').matches) {
    const r = $('#b-heat').getBoundingClientRect();
    tip.textContent = 'Brighter tiles were stepped on more today';
    tip.style.left = '10px'; tip.style.top = Math.round(r.top + 4) + 'px'; tip.style.maxWidth = Math.round(r.left - 24) + 'px'; tip.style.opacity = 1;
    clearTimeout(tipT); tipT = setTimeout(() => (tip.style.opacity = 0), 2500);
  }
};

// phone sheet: the handle, the head row or the board (the strip that peeks out) toggle it
const sheetOpen = () => PHONE && !!panelEl?.classList.contains('open');
function setSheet(open) { if (!panelEl) return; panelEl.classList.toggle('open', open); $('#b-panel')?.setAttribute('aria-expanded', open); }
panelEl?.addEventListener('click', e => {
  if (!PHONE) return;
  if (!e.target.closest('#b-panel') && (e.target.closest('input,button,a,select,textarea,label') || e.clientY - panelEl.getBoundingClientRect().top > PB)) return;
  setSheet(!panelEl.classList.contains('open'));
});

let hintOn = true;
function hideHint() { if (hintOn) { hintOn = false; const h = $('#hint'); if (h) { h.style.opacity = 0; setTimeout(() => h.remove(), 600); } } }
const tip = $('#tip');
function hover(px, py) {
  const [wx, wy] = toWorld(px, py);
  if (!S.onTiles(W, wx, wy)) { tip.style.opacity = 0; return; }
  const [q, r] = S.hexAt(wx, wy), n = heat.get(q + ',' + r)?.n || 0;
  tip.innerHTML = `<b>${n}</b> ${n === 1 ? 'step' : 'steps'} on this tile today`;
  tip.style.maxWidth = '';
  tip.style.left = px + 14 + 'px'; tip.style.top = py + 14 + 'px'; tip.style.opacity = 1;
}

// ---- drawing: colours, patterns and pre-rendered sprites ---------------------------------------
const C = {
  beyond: '#E2DDD2', road: '#8E9198', paint: '#F6F3EC', zebra: '#F2EFE8', curb: '#B9B4AA',
  median: '#A3A6AB', rail: '#6E7077', tie: '#A69F93', platform: '#C8C2B6', tactile: '#E2B43C',
  slab: ['#D7D2C7', '#D4CFC4', '#D9D4C9', '#D7D2C7'], seam: '#C3BDB1', tileFace: '#C3C7CD', grout: '#A1A6AD', edging: '#8D929A',
  pit: '#8A7353', grate: '#6A5B46',
  roofs: ['#B8B2A7', '#C1BBB0', '#ACA69B', '#C7C1B5', '#B2ADA3'], parapet: '#9B9589', unit: '#A59F95', unitEdge: '#878278', door: '#5E5A53',
  awnings: ['#B4452F', '#2F5A8A', '#3E7A58', '#BF8A2D'], awnText: '#FFF8EA', neon: '#FFE3B5', neonGlow: '#FF9A3D',
  crateRim: '#8A6A44', produce: ['#D08A35', '#7FA34F', '#B8402F', '#D4B44A'],
  cars: ['#EDEBE6', '#B9BCC2', '#5E636B', '#A8402F', '#3F5F8C', '#D6D2C8'], glass: 'rgba(32,40,52,.72)', head: '#F3E6C4', tail: '#B8402A',
  tram: '#C2432C', tramRoof: '#9A3424', lamp: '#7D828B', canopy: '#6E9A5C', canopyHi: '#8CB679', sign: '#1B2A44',
  amber: '#F4B52A', paper: '#ECE6D9', ink: '#221F1B', white: '#FFFFFF', you: '#E8502F', core: '#FFF6D8', hair: '#2A2622',
  ghostLine: 'rgba(34,31,27,.45)', ghostFill: 'rgba(34,31,27,.06)', ghostSoft: 'rgba(34,31,27,.32)',
};
const DELA = '"Dela","Hiragino Sans","Yu Gothic",sans-serif';
const DOT = '"Dot","MS Gothic","Osaka-Mono",monospace';
const GOTHIC = '"BIZ UDPGothic","Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic UI","Yu Gothic","Noto Sans JP",Meiryo,system-ui,sans-serif';
const HR9 = S.HR * 0.9;
const HEXU = Array.from({ length: 6 }, (_, k) => [Math.cos(Math.PI / 3 * k - Math.PI / 6), Math.sin(Math.PI / 3 * k - Math.PI / 6)]);
function hexTo(g, cx, cy, R) { HEXU.forEach(([c, s], k) => k ? g.lineTo(cx + R * c, cy + R * s) : g.moveTo(cx + R * c, cy + R * s)); g.closePath(); }
function hexPath(g, cx, cy, R) { g.beginPath(); hexTo(g, cx, cy, R); }
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

// patterns are drawn once and mapped to exact metres with the pattern's transform
const HEXC = [[0, 0], [S.HEX, 0], [S.HEX / 2, 1.5 * S.HR], [-S.HEX / 2, 1.5 * S.HR], [S.HEX * 1.5, 1.5 * S.HR], [0, 3 * S.HR], [S.HEX, 3 * S.HR]];
function hexPattern() {
  const tw = 100, th = Math.round(tw * 3 * S.HR / S.HEX), c = canvas(tw, th), g = c.getContext('2d');
  g.fillStyle = C.grout; g.fillRect(0, 0, tw, th);
  g.setTransform(tw / S.HEX, 0, 0, th / (3 * S.HR), 0, 0);
  for (const [x, y] of HEXC) {
    hexPath(g, x, y, HR9); g.fillStyle = C.tileFace; g.fill();
    g.strokeStyle = 'rgba(255,255,255,.05)'; g.lineWidth = 0.012; g.stroke();
    g.beginPath(); g.arc(x, y, 0.045, 0, TAU); g.fillStyle = '#4A3912'; g.fill(); // each tile's unlit LED
  }
  const p = ctx.createPattern(c, 'repeat'); p.setTransform(new DOMMatrix([S.HEX / tw, 0, 0, 3 * S.HR / th, 0, 0])); return p;
}
// the same LEDs, lit: dots only, on a transparent tile, added at night
function ledPattern(col) {
  const tw = 100, th = Math.round(tw * 3 * S.HR / S.HEX), c = canvas(tw, th), g = c.getContext('2d');
  g.setTransform(tw / S.HEX, 0, 0, th / (3 * S.HR), 0, 0); g.fillStyle = col;
  for (const [x, y] of HEXC) { g.beginPath(); g.arc(x, y, 0.05, 0, TAU); g.fill(); }
  const p = ctx.createPattern(c, 'repeat'); p.setTransform(new DOMMatrix([S.HEX / tw, 0, 0, 3 * S.HR / th, 0, 0])); return p;
}
// 1.5 m concrete slabs, a 2x2 repeat with a faint tone change so the paving doesn't look printed
function slabPattern() {
  const n = 128, h = n / 2, sm = 2, c = canvas(n, n), g = c.getContext('2d');
  g.fillStyle = C.seam; g.fillRect(0, 0, n, n);
  C.slab.forEach((col, k) => { g.fillStyle = col; g.fillRect((k % 2) * h + sm, (k >> 1) * h + sm, h - sm, h - sm); });
  const p = ctx.createPattern(c, 'repeat'); p.setTransform(new DOMMatrix([3 / n, 0, 0, 3 / n, 0, 0])); return p;
}
// tile light: a hex fill plus a soft halo, one sprite per colour, added with 'lighter'
const SPR_M = S.HR * 4.4; // the sprite's size in metres
function tileSprite(col, hex) {
  const n = 128, c = canvas(n, n), g = c.getContext('2d'), [r, gr, b] = rgb(col);
  const halo = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  halo.addColorStop(0, `rgba(${r},${gr},${b},.42)`); halo.addColorStop(0.42, `rgba(${r},${gr},${b},.14)`); halo.addColorStop(1, `rgba(${r},${gr},${b},0)`);
  g.fillStyle = halo; g.fillRect(0, 0, n, n);
  if (hex) { g.setTransform(n / SPR_M, 0, 0, n / SPR_M, n / 2, n / 2); hexPath(g, 0, 0, HR9); g.fillStyle = col; g.globalAlpha = 0.85; g.fill(); }
  return c;
}
// a warm radial glow; `top` puts the bright point on the top edge (door spill, headlight beams)
function warmSprite(a, top) {
  const w = 128, h = top ? 64 : 128, c = canvas(w, h), g = c.getContext('2d');
  const gr = g.createRadialGradient(w / 2, top ? 0 : h / 2, 0, w / 2, top ? 0 : h / 2, w / 2);
  gr.addColorStop(0, `rgba(255,190,110,${a})`); gr.addColorStop(0.5, `rgba(255,190,110,${a * 0.35})`); gr.addColorStop(1, 'rgba(255,190,110,0)');
  g.fillStyle = gr; g.fillRect(0, 0, w, h); return c;
}
function rgb(hex) { const v = parseInt(hex.slice(1), 16); return [v >> 16, (v >> 8) & 255, v & 255]; }
const PAT = { hex: hexPattern(), slab: slabPattern(), led: ledPattern(C.amber) };
const SPR = { amber: tileSprite(C.amber, true), white: tileSprite(C.white, true), you: tileSprite(C.you, false), core: tileSprite(C.core, true),
  pool: warmSprite(0.30, false), spill: warmSprite(0.28, true), bulb: warmSprite(0.45, false) };
const HEATC = Array.from({ length: 8 }, (_, b) => {
  const t = (b + 0.5) / 8, m = (a, c) => Math.round(a + (c - a) * t);
  return `rgba(${m(244, 255)},${m(181, 227)},${m(42, 181)},${(0.25 + 0.65 * t).toFixed(2)})`;
});
// building shadow on the sidewalk: along each run of shopfronts, and on the Dundas walks beside the corner buildings
const FRONT = [];
for (const s of W.shops) { const f = FRONT[FRONT.length - 1]; if (f && Math.abs(f[1] - s.x) < 0.01) f[1] = s.x + s.w; else FRONT.push([s.x, s.x + s.w]); }
const shade = (x0, y0, x1, y1) => { const g = ctx.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, 'rgba(0,0,0,.28)'); g.addColorStop(1, 'rgba(0,0,0,0)'); return g; };
const [dwW, dwE] = W.dundasWalks;
const SHADE = { front: shade(0, 0, 0, 0.9), west: shade(dwW.x, 0, dwW.x + 0.9, 0), east: shade(dwE.x + dwE.w, 0, dwE.x + dwE.w - 0.9, 0) };
// produce crates on the sidewalk outside the shops that sell from the street, clear of the door
const CRATES = [];
for (const s of W.shops) if (['Produce', 'Herbs', 'Seafood', 'Bakery'].includes(s.sign[0])) {
  const n = 4 + Math.floor(S.hash(91, s.k) * 3);
  for (let x = s.x + 0.45, j = 0; j < n && x + 0.55 < s.x + s.w - 0.35; x += 0.62) {
    if (x + 0.55 > s.door - 0.75 && x < s.door + 0.75) continue;
    CRATES.push({ x, y: 0.95 + S.hash(92, s.k, j) * 0.04, c: C.produce[Math.floor(S.hash(93, s.k, j) * 4)] }); j++;
  }
}
// tree canopies: one 14-lobe scalloped outline per tree, lobe reach varied 0.86 to 1.0
const TREES = W.trees.map((t, i) => {
  const p = new Path2D();
  p.arc(0, 0, 0.66, 0, TAU);
  for (let j = 0; j < 14; j++) {
    const a = j * TAU / 14, v = 0.86 + S.hash(94, i, j) * 0.14, cx = Math.cos(a) * 0.7 * v, cy = Math.sin(a) * 0.7 * v;
    p.moveTo(cx + 0.3 * v, cy); p.arc(cx, cy, 0.3 * v, 0, TAU);
  }
  return { t, p, rot: S.hash(95, i) * TAU, f: 1 };
});

// ---- the frame -------------------------------------------------------------------------------
const V = { x0: 0, x1: 0, y0: 0, y1: 0 };
const vis = (x, y, m) => x > V.x0 - m && x < V.x1 + m && y > V.y0 - m && y < V.y1 + m;
const carsSeen = [], tramsSeen = [];
let lastFrame = performance.now();
function frame(perf) {
  const dt = Math.min(0.1, (perf - lastFrame) / 1000); lastFrame = perf;
  const ms = nowMs(), tr = ms / 1000, simT = simAt(tr), act = S.activity(simT), night = nightness(hourOf(simT));
  advance(ms);
  if (!SCREEN) {
    moveMe(dt, ms);
    if (online && me.moved && perf - me.sent > 100) { send({ t: 'pos', x: Math.round(me.x * 100) / 100, y: Math.round(me.y * 100) / 100 }); me.sent = perf; me.moved = false; }
    if (cam.follow) { const k = Math.min(1, dt * 4); cam.x += (me.x - cam.x) * k; cam.y += (aimY() - cam.y) * k; clampCam(); }
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = C.beyond; ctx.fillRect(0, 0, cv.width, cv.height);
  applyCam();
  const c1 = toWorld(0, 0), c2 = toWorld(CW, CH);
  V.x0 = Math.min(c1[0], c2[0]); V.x1 = Math.max(c1[0], c2[0]); V.y0 = Math.min(c1[1], c2[1]); V.y1 = Math.max(c1[1], c2[1]);
  const pxm = cam.s * DPR;

  ground(pxm);
  for (const s of W.shops) if (s.x + s.w > V.x0 && s.x < V.x1) drawShop(s);
  for (const c of CRATES) if (vis(c.x, c.y, 1)) crate(c);
  carsSeen.length = 0; tramsSeen.length = 0;
  S.cars(tr, act, (x, y, r) => { if (vis(x, y, 4)) { drawCar(x, y, C.cars[Math.floor(r * C.cars.length)]); carsSeen.push(x, y); } });
  const f1 = S.streetcar(tr); if (f1 != null) drawStreetcar(f1 - 30, W.tracks[0], 1);
  // the westbound 510 has no stop on this block: it passes through at 11 m/s
  const p2 = (((tr + 47) % S.CAR_CYCLE) + S.CAR_CYCLE) % S.CAR_CYCLE; if (p2 < 20) drawStreetcar(178 - 11 * p2, W.tracks[1], -1);

  // night: deepen everything drawn so far; lights are then added on top
  const dim = `rgba(4,6,12,${(0.55 * night).toFixed(3)})`;
  if (night > 0) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = dim; ctx.fillRect(0, 0, cv.width, cv.height); applyCam(); }
  // heat view: the street recedes and the counts glow on top
  if (heatOn) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = 'rgba(4,6,12,.5)'; ctx.fillRect(0, 0, cv.width, cv.height); applyCam(); ctx.globalCompositeOperation = 'lighter'; drawHeat(); ctx.globalCompositeOperation = 'source-over'; }
  ctx.globalCompositeOperation = LIGHT ? 'source-over' : 'lighter'; // by day, additive light would wash out to white
  if (night > 0) nightLights(night);
  drawLit(ms);
  ctx.globalCompositeOperation = 'source-over';
  drawMine(ms);
  drawPeople(tr, dt, perf);
  drawTrees(dt, night, dim);
  drawLamps(night);
  if (night > 0) neon(night);

  ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.globalAlpha = 1;
  streetSign();
  tags.length = 0;
  for (const o of others.values()) nameTag(o.x, o.y, o.name || '', false);
  // your tag steps back while you walk, so the rising "+N mJ" reads clean
  if (!SCREEN) { ctx.globalAlpha = 1 - me.walk; nameTag(me.x, me.y, me.name ? `${me.name}（あなた）` : 'あなた', true); ctx.globalAlpha = 1; }
  drawPops(ms);
  // the docked panel's glass sits on flat ground, not on the street
  if (SB) { ctx.globalAlpha = 1; ctx.fillStyle = '#ECE6D9'; ctx.fillRect(CW - SB, 0, SB, CH); }
  requestAnimationFrame(frame);
}

function ground(pxm) {
  const R = r => ctx.fillRect(r.x, r.y, r.w, r.h), P = W.platform;
  ctx.fillStyle = C.road; R(W.road); R(W.dundas);
  ctx.fillStyle = C.paint;
  ctx.fillRect(W.bike.x, 9.15, W.bike.w, 0.12);
  for (let x = Math.ceil(V.x0 / 9) * 9 - 9; x < V.x1; x += 9) if (x < 79 || x > 104) ctx.fillRect(x, 12.74, 3, 0.12);
  ctx.fillRect(88.8, W.Y0 - 2, 0.12, -W.Y0 + 2.3); ctx.fillRect(89.1, W.Y0 - 2, 0.12, -W.Y0 + 2.3);
  ctx.fillRect(89.3, -0.25, 8.7, 0.35);
  for (let x = Math.ceil(V.x0 / 30) * 30 - 18; x < V.x1 + 2; x += 30) if (x < 76 || x > 106) bikeGlyph(x, 8.0);
  ctx.fillStyle = C.zebra;
  for (let x = 80.4; x < 98; x += 1.1) ctx.fillRect(x, W.zebraDundas.y, 0.55, W.zebraDundas.h);
  for (let y = 7.1; y < 16.2; y += 1.1) ctx.fillRect(W.zebraSpadina.x, y, W.zebraSpadina.w, 0.55);
  ctx.fillStyle = C.curb;
  for (const r of W.sidewalk) ctx.fillRect(r.x, W.curb.y, r.w, W.curb.h);
  ctx.fillRect(dwW.x + dwW.w, W.Y0 - 2, 0.3, W.curb.y + W.curb.h - W.Y0 + 2); ctx.fillRect(dwE.x - 0.3, W.Y0 - 2, 0.3, W.curb.y + W.curb.h - W.Y0 + 2);
  ctx.fillStyle = C.median; R(W.median);
  for (const ty of W.tracks) {
    if (pxm > 14) { ctx.fillStyle = C.tie; for (let x = Math.ceil(V.x0 / 0.75) * 0.75 - 0.75; x < V.x1; x += 0.75) ctx.fillRect(x, ty - 1.1, 0.24, 2.2); }
    ctx.fillStyle = C.rail; ctx.fillRect(V.x0 - 1, ty - 0.76, V.x1 - V.x0 + 2, 0.08); ctx.fillRect(V.x0 - 1, ty + 0.68, V.x1 - V.x0 + 2, 0.08);
  }
  ctx.fillStyle = C.platform; R(P);

  // plain concrete everywhere, StepTiles only in the patches, each framed by its metal edging
  ctx.fillStyle = PAT.slab; for (const r of CONCRETE) R(r);
  ctx.fillStyle = PAT.hex; for (const r of PATCHES) R(r);
  ctx.strokeStyle = C.edging; ctx.lineWidth = 0.08;
  for (const r of PATCHES) if (r.x < V.x1 + 1 && r.x + r.w > V.x0 - 1) ctx.strokeRect(r.x - 0.04, r.y - 0.04, r.w + 0.08, r.h + 0.08);
  ctx.fillStyle = C.tactile; ctx.fillRect(P.x, P.y + P.h - 0.32, P.w, 0.3);
  ctx.fillStyle = 'rgba(34,31,27,.05)'; ctx.fillRect(116, P.y + 0.15, 7, 0.9);
  ctx.strokeStyle = 'rgba(34,31,27,.22)'; ctx.lineWidth = 0.05; ctx.strokeRect(116, P.y + 0.15, 7, 0.9);

  // tree pits sit on top: never tiled, never walked
  ctx.fillStyle = C.pit; ctx.strokeStyle = C.grate; ctx.lineWidth = 0.04; ctx.beginPath();
  for (const p of PITS) if (vis(p.x, p.y, 2)) {
    ctx.fillRect(p.x, p.y, p.w, p.h);
    for (let k = p.x + 0.2; k < p.x + p.w - 0.1; k += 0.2) { ctx.moveTo(k, p.y + 0.12); ctx.lineTo(k, p.y + p.h - 0.12); }
    ctx.rect(p.x + 0.06, p.y + 0.06, p.w - 0.12, p.h - 0.12);
  }
  ctx.stroke();
  ctx.fillStyle = SHADE.front;
  for (const [a, b] of FRONT) if (b > V.x0 && a < V.x1) ctx.fillRect(a, 0, b - a, 0.9);
  ctx.fillStyle = SHADE.west; ctx.fillRect(dwW.x, dwW.y, 0.9, dwW.h);
  ctx.fillStyle = SHADE.east; ctx.fillRect(dwE.x + dwE.w - 0.9, dwE.y, 0.9, dwE.h);
}
function bikeGlyph(x, y) {
  ctx.strokeStyle = C.paint; ctx.lineWidth = 0.09;
  ctx.beginPath(); ctx.arc(x - 0.55, y, 0.35, 0, TAU); ctx.moveTo(x + 0.9, y); ctx.arc(x + 0.55, y, 0.35, 0, TAU);
  ctx.moveTo(x - 0.55, y); ctx.lineTo(x, y - 0.45); ctx.lineTo(x + 0.55, y); ctx.moveTo(x, y - 0.45); ctx.lineTo(x - 0.2, y); ctx.stroke();
}
function drawHeat() {
  let mx = 1; for (const h of heat.values()) if (h.n > mx) mx = h.n;
  const paths = HEATC.map(() => new Path2D());
  for (const h of heat.values()) if (vis(h.x, h.y, 0.5)) hexTo(paths[Math.min(7, Math.floor(Math.sqrt(h.n / mx) * 8))], h.x, h.y, HR9);
  paths.forEach((p, b) => { ctx.fillStyle = HEATC[b]; ctx.fill(p); });
}
const glow = (spr, x, y, a) => { ctx.globalAlpha = a; ctx.drawImage(spr, x - SPR_M / 2, y - SPR_M / 2, SPR_M, SPR_M); };
function drawLit(ms) {
  for (const [k, c] of lit) {
    const other = c.kind === 'o', life = other ? 1400 : 1100, age = ms - c.t;
    if (age > life) { lit.delete(k); continue; }
    if (!vis(c.x, c.y, 1)) continue;
    const a = 1 - age / life;
    glow(other ? SPR.white : SPR.amber, c.x, c.y, other ? a : a * a);
  }
  ctx.globalAlpha = 1;
}
// your own steps: a vermilion trail, a white-hot core for 120 ms, and a ring that opens out
function drawMine(ms) {
  ctx.fillStyle = C.you;
  for (const [k, c] of mine) {
    const age = ms - c.t;
    if (age > 2600) { mine.delete(k); continue; }
    if (!vis(c.x, c.y, 1)) continue;
    ctx.globalAlpha = 0.9 * (1 - age / 2600); hexPath(ctx, c.x, c.y, HR9); ctx.fill();
  }
  ctx.globalCompositeOperation = LIGHT ? 'source-over' : 'lighter';
  for (const c of mine.values()) if (vis(c.x, c.y, 1)) {
    const age = ms - c.t; glow(SPR.you, c.x, c.y, 1 - age / 2600);
    if (age < 120) glow(SPR.core, c.x, c.y, 1 - age / 120);
  }
  ctx.globalCompositeOperation = 'source-over';
  for (let i = rings.length - 1; i >= 0; i--) {
    const g = rings[i], age = ms - g.t, life = g.shared ? 1100 : 450;
    if (age > life) { rings.splice(i, 1); continue; }
    const u = age / life;
    ctx.globalAlpha = 1 - u; ctx.strokeStyle = g.shared ? C.ink : C.you; ctx.lineWidth = 0.035;
    hexPath(ctx, g.x, g.y, S.HR * (g.shared ? 0.9 : 0.9 + 0.7 * u)); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
function nightLights(n) {
  ctx.globalAlpha = n;
  // each pool sits under its lamp head, which the arm holds out over the sidewalk
  for (const l of W.lamps) if (vis(l.x, l.y, 7)) ctx.drawImage(SPR.pool, l.x - 6, l.y - 1.25 - 6, 12, 12);
  for (const s of W.shops) if (s.k % 3 !== 1 && s.door > V.x0 - 4 && s.door < V.x1 + 4) ctx.drawImage(SPR.spill, s.door - 3.2, 0, 6.4, 1.76);
  for (let i = 0; i < carsSeen.length; i += 2) {
    const x = carsSeen[i] + 2.2, y = carsSeen[i + 1];
    ctx.drawImage(SPR.bulb, x - 0.4, y - 1.02, 0.8, 0.8); ctx.drawImage(SPR.bulb, x - 0.4, y + 0.22, 0.8, 0.8);
    ctx.save(); ctx.globalAlpha = 0.5 * n; ctx.translate(x, y); ctx.rotate(-Math.PI / 2); ctx.drawImage(SPR.spill, -1.4, 0, 2.8, 6); ctx.restore();
  }
  ctx.fillStyle = 'rgba(244,181,42,.35)';
  for (const [x0, y] of tramsSeen) for (let k = 1.5; k < 28.5; k += 2.2) { ctx.fillRect(x0 + k, y - 1.18, 1.4, 0.22); ctx.fillRect(x0 + k, y + 0.96, 1.4, 0.22); }
  // each tile's LED glows faintly at night, so the patches read as installed hardware
  ctx.globalAlpha = 0.35 * n; ctx.fillStyle = PAT.led;
  for (const r of PATCHES) if (r.x < V.x1 + 1 && r.x + r.w > V.x0 - 1) ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.globalAlpha = 1;
}

// ---- people ----------------------------------------------------------------------------------
// kind 0: a simulated walker (see-through line drawing), 1: another player, 2: you.
// sw is how far the left foot is ahead of the body; the right foot mirrors it.
function person(x, y, hx, hy, kind, alpha, sw, size) {
  const n = Math.hypot(hx, hy) || 1; hx /= n; hy /= n;
  const a = Math.atan2(hy, hx), rx = -hy * 0.1 * size, ry = hx * 0.1 * size, fx = hx * sw * size, fy = hy * sw * size, fl = 0.1 * size, fw = 0.055 * size;
  ctx.globalAlpha = alpha;
  // feet show only outside the body, so they never read through a see-through walker
  ctx.save(); ctx.beginPath(); ctx.rect(x - 1, y - 1, 2, 2);
  ctx.moveTo(x + hx * 0.15 * size, y + hy * 0.15 * size); ctx.ellipse(x, y, 0.15 * size, 0.26 * size, a, 0, TAU); ctx.clip('evenodd');
  ctx.fillStyle = kind ? C.hair : C.ghostSoft;
  ctx.beginPath();
  let ex = x - rx + fx, ey = y - ry + fy; ctx.moveTo(ex + hx * fl, ey + hy * fl); ctx.ellipse(ex, ey, fl, fw, a, 0, TAU);
  ex = x + rx - fx; ey = y + ry - fy; ctx.moveTo(ex + hx * fl, ey + hy * fl); ctx.ellipse(ex, ey, fl, fw, a, 0, TAU);
  ctx.fill(); ctx.restore();
  ctx.beginPath(); ctx.ellipse(x, y, 0.15 * size, 0.26 * size, a, 0, TAU);
  if (kind === 0) { ctx.fillStyle = C.ghostFill; ctx.fill(); ctx.strokeStyle = C.ghostLine; ctx.lineWidth = 0.035; ctx.stroke(); }
  else { ctx.fillStyle = kind === 2 ? C.you : C.white; ctx.fill(); ctx.strokeStyle = kind === 2 ? C.white : 'rgba(34,31,27,.55)'; ctx.lineWidth = 0.045; ctx.stroke(); }
  ctx.fillStyle = kind ? C.hair : C.ghostSoft;
  ctx.beginPath(); ctx.arc(x + hx * 0.07 * size, y + hy * 0.07 * size, 0.105 * size, 0, TAU); ctx.fill();
  ctx.globalAlpha = 1;
}
function drawPeople(tr, dt, perf) {
  const e = Math.floor(tr / S.EPOCH);
  for (let ep = e - 1; ep <= e; ep++) for (let i = 0; i < S.BOT_MAX; i++) {
    const t = bots.trip(i, ep);
    if (!t || tr < t.start || tr > t.end) continue;
    const s = (tr - t.start) * t.v, p = bots.pos ? bots.pos(t, s) : S.pointAt(t.path, s, t.lane);
    if (!vis(p[0], p[1], 1)) continue;
    const fade = Math.min(1, (tr - t.start) / 1.2, (t.end - tr) / 1.2);
    // foot k lands at s = (k + phase) * stride, left on even k, so the left foot leads at even u
    const u = s / (t.stride || S.STRIDE) - (t.phase || 0);
    person(p[0], p[1], p[2], p[3], 0, fade, RM ? 0 : 0.17 * Math.cos(Math.PI * u), t.size || 1);
  }
  const k = Math.min(1, dt * 8);
  for (const o of others.values()) {
    const dx = (o.tx - o.x) * k, dy = (o.ty - o.y) * k, d = Math.hypot(dx, dy);
    o.x += dx; o.y += dy; o.dist += d;
    o.walk += ((d > 0.3 * dt ? 1 : 0) - o.walk) * Math.min(1, dt * 6);
    if (vis(o.x, o.y, 1)) person(o.x, o.y, o.hx, o.hy, 1, 1, RM ? 0 : 0.17 * o.walk * Math.cos(Math.PI * o.dist / S.STRIDE), 1);
  }
  if (SCREEN) return;
  ctx.strokeStyle = C.you;
  if (me.route.length) {
    ctx.globalAlpha = 0.6; ctx.lineWidth = 0.06; ctx.setLineDash([0.25, 0.25]);
    ctx.beginPath(); ctx.moveTo(me.x, me.y); for (const [x, y] of me.route) ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]);
    const [tx, ty] = me.route[me.route.length - 1]; ctx.beginPath(); ctx.arc(tx, ty, 0.3, 0, TAU); ctx.stroke();
  }
  ctx.globalAlpha = 1; ctx.lineWidth = 0.05; ctx.beginPath(); ctx.arc(me.x, me.y, 0.48, 0, TAU); ctx.stroke();
  // until the first tap, a ring opens out from 0.48 to 0.75 m to say "this is you"
  if (!me.tapped && !RM) { const u = (perf % 1400) / 1400; ctx.globalAlpha = 1 - u; ctx.beginPath(); ctx.arc(me.x, me.y, 0.48 + 0.27 * u, 0, TAU); ctx.stroke(); ctx.globalAlpha = 1; }
  const sw = 0.17 * me.walk * Math.cos(Math.PI * me.acc / S.STRIDE) * (me.foot ? -1 : 1);
  person(me.x, me.y, me.hx, me.hy, 2, 1, RM ? 0 : sw, 1);
}

// ---- street furniture ------------------------------------------------------------------------
function worldText(text, x, y, size, color, font) {
  ctx.save(); ctx.translate(x, y); ctx.scale(0.01, 0.01);
  ctx.font = `${size * 100}px ${font}`; ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, 0); ctx.restore();
}
// text that stays upright on a phone, where the street is turned 90 degrees
function uprightText(text, x, y, size, color, font) {
  ctx.save(); ctx.translate(x, y); ctx.transform(0, -1, 1, 0, 0, 0); ctx.scale(0.01, 0.01);
  ctx.font = `${size * 100}px ${font}`; ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, 0); ctx.restore();
}
// awning kanji: vertical (縦書き, each character upright) when the street runs down a phone
function kanji(s, col) {
  const mid = s.x + s.w / 2;
  if (cam.rot) { const ch = [...s.sign[1]], step = 0.82; ch.forEach((c, i) => uprightText(c, mid - (ch.length - 1) * step / 2 + i * step, 0.36, 0.7, col, DELA)); }
  else worldText(s.sign[1], mid, 0.36, PHONE ? 0.7 : 0.62, col, DELA);
}
function drawShop(s) {
  const r = s.roof, ux = s.x + s.w * (0.2 + r * 0.4), uy = -s.depth * 0.62;
  ctx.fillStyle = C.roofs[Math.floor(r * C.roofs.length)]; ctx.fillRect(s.x, -s.depth, s.w, s.depth);
  ctx.strokeStyle = C.parapet; ctx.lineWidth = 0.22; ctx.strokeRect(s.x + 0.11, -s.depth + 0.11, s.w - 0.22, s.depth - 0.22);
  ctx.fillStyle = C.unit; ctx.fillRect(ux, uy, 1.3, 0.9);
  ctx.strokeStyle = C.unitEdge; ctx.lineWidth = 0.05; ctx.strokeRect(ux, uy, 1.3, 0.9);
  ctx.fillStyle = C.parapet; ctx.fillRect(s.x, -0.12, s.w, 0.12);
  ctx.fillStyle = C.door; ctx.fillRect(s.door - 0.5, -0.32, 1, 0.32);
  if (s.awning < 0) return;
  ctx.fillStyle = C.awnings[s.awning]; ctx.fillRect(s.x + 0.35, -0.2, s.w - 0.7, 1.15);
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(s.x + 0.35, 0.85, s.w - 0.7, 0.1);
  if (cam.s * (cam.rot || PHONE ? 0.7 : 0.62) < 18) return;
  ctx.globalAlpha = 0.85; kanji(s, C.awnText); ctx.globalAlpha = 1;
}
// at night the awning kanji turn to neon: the few blurred texts on the page
function neon(n) {
  if (cam.s * (cam.rot || PHONE ? 0.7 : 0.62) < 18) return;
  ctx.shadowColor = C.neonGlow; ctx.shadowBlur = 14 * DPR; ctx.globalAlpha = n;
  for (const s of W.shops) if (s.awning >= 0 && s.x + s.w > V.x0 && s.x < V.x1) kanji(s, C.neon);
  ctx.shadowBlur = 0; ctx.shadowColor = 'rgba(0,0,0,0)'; ctx.globalAlpha = 1;
}
function crate(c) {
  ctx.fillStyle = C.crateRim; ctx.fillRect(c.x, c.y, 0.55, 0.45);
  ctx.fillStyle = c.c; ctx.fillRect(c.x + 0.05, c.y + 0.05, 0.45, 0.35);
  ctx.fillStyle = 'rgba(255,255,255,.14)'; ctx.beginPath();
  for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) { const px = c.x + 0.13 + i * 0.145, py = c.y + 0.14 + j * 0.16; ctx.moveTo(px + 0.05, py); ctx.arc(px, py, 0.05, 0, TAU); }
  ctx.fill();
}
function drawCar(x, y, col) {
  const L = 4.5, w = 1.85;
  ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.roundRect(x - L / 2 + 0.15, y - w / 2 + 0.2, L, w, 0.45); ctx.fill();
  ctx.fillStyle = col; ctx.beginPath(); ctx.roundRect(x - L / 2, y - w / 2, L, w, 0.45); ctx.fill();
  ctx.fillStyle = C.glass; ctx.fillRect(x + 0.55, y - w / 2 + 0.2, 0.85, w - 0.4); ctx.fillRect(x - 1.75, y - w / 2 + 0.25, 0.55, w - 0.5);
  ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fillRect(x - 1.1, y - w / 2 + 0.25, 1.6, w - 0.5);
  ctx.fillStyle = C.head; ctx.beginPath(); ctx.arc(x + L / 2 - 0.14, y - 0.62, 0.11, 0, TAU); ctx.moveTo(x + L / 2 - 0.03, y + 0.62); ctx.arc(x + L / 2 - 0.14, y + 0.62, 0.11, 0, TAU); ctx.fill();
  ctx.fillStyle = C.tail; ctx.fillRect(x - L / 2, y - 0.78, 0.09, 0.32); ctx.fillRect(x - L / 2, y + 0.46, 0.09, 0.32);
}
function drawStreetcar(x0, y, dir) {
  const len = 30, w = 2.6;
  if (x0 > V.x1 + 1 || x0 + len < V.x0 - 1) return;
  tramsSeen.push([x0, y]);
  ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.fillRect(x0 + 0.2, y - w / 2 + 0.25, len, w);
  ctx.fillStyle = C.tram; ctx.beginPath(); ctx.roundRect(x0, y - w / 2, len, w, 0.9); ctx.fill();
  ctx.fillStyle = C.tramRoof; ctx.fillRect(x0 + 1.2, y - 0.45, len - 2.4, 0.9);
  ctx.fillStyle = '#3F1712'; for (const k of [10, 20]) ctx.fillRect(x0 + k - 0.15, y - w / 2, 0.3, w);
  ctx.fillStyle = C.glass; for (let k = 1.5; k < len - 1.5; k += 2.2) { ctx.fillRect(x0 + k, y - w / 2 + 0.12, 1.4, 0.22); ctx.fillRect(x0 + k, y + w / 2 - 0.34, 1.4, 0.22); }
  ctx.fillRect(dir > 0 ? x0 + len - 0.7 : x0 + 0.1, y - w / 2 + 0.3, 0.6, w - 0.6);
}
function drawTrees(dt, n, dim) {
  const k = Math.min(1, dt * 6);
  for (const tree of TREES) {
    const t = tree.t, under = !SCREEN && Math.hypot(me.x - t.x, me.y - t.y) < t.r * 0.95;
    tree.f += ((under ? 0.35 : 1) - tree.f) * k;
    if (!vis(t.x, t.y, t.r + 1)) continue;
    ctx.save(); ctx.translate(t.x + 0.6, t.y + 0.5); ctx.rotate(tree.rot); ctx.scale(t.r, t.r);
    ctx.globalAlpha = tree.f; ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fill(tree.p); ctx.restore();
    for (const [ox, oy, sc, rot, col, a] of [[0, 0, 1, tree.rot, C.canopy, 0.92], [-0.1, -0.12, 0.62, tree.rot + 1.3, C.canopyHi, 0.6]]) {
      ctx.save(); ctx.translate(t.x + ox * t.r, t.y + oy * t.r); ctx.rotate(rot); ctx.scale(sc * t.r, sc * t.r);
      ctx.globalAlpha = a * tree.f; ctx.fillStyle = col; ctx.fill(tree.p);
      if (n > 0) { ctx.fillStyle = dim; ctx.fill(tree.p); } // canopies are drawn after the night overlay, so dim them to match
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
}
function drawLamps(n) {
  // a pole at the curb, an arm reaching back over the sidewalk (not the road) and the head at its end
  for (const l of W.lamps) if (vis(l.x, l.y, 3)) {
    const hy = l.y - 1.25;
    ctx.fillStyle = C.lamp; ctx.beginPath(); ctx.arc(l.x, l.y, 0.1, 0, TAU); ctx.fill();
    ctx.fillRect(l.x - 0.03, hy, 0.06, 1.25);
    ctx.beginPath(); ctx.roundRect(l.x - 0.12, hy - 0.3, 0.24, 0.6, 0.1); ctx.fill();
    if (n > 0) { ctx.globalAlpha = 0.85 * n; ctx.fillStyle = C.neon; ctx.beginPath(); ctx.roundRect(l.x - 0.07, hy - 0.2, 0.14, 0.4, 0.05); ctx.fill(); ctx.globalAlpha = 1; }
  }
}

// ---- screen-space pieces ---------------------------------------------------------------------
// the plate hangs off a pole at the corner's curb; in portrait it hangs left, over the road, never over the tiles
function streetSign() {
  const [px, py] = toScreen(79.6, 6.3), w = 150, h = 40, sx = Math.round(px) + (cam.rot ? -w - 8 : 8), sy = Math.round(py) + 8;
  if (Math.max(sx + w, px) < -10 || Math.min(sx, px) > CW + 10 || sy + h < -10 || py > CH + 10) return;
  // fade the sign while any figure or name tag would sit under it
  const under = (x, y) => {
    const [mx, my] = toScreen(x, y), top = my - 0.45 * cam.s - 34, bot = my + 0.4 * cam.s;
    return mx + 90 > sx && mx - 90 < sx + w && bot > sy && top < sy + h;
  };
  if ((!SCREEN && under(me.x, me.y)) || [...others.values()].some(o => under(o.x, o.y))) ctx.globalAlpha = 0.18;
  ctx.fillStyle = C.lamp; ctx.beginPath(); ctx.arc(px, py, Math.max(2.5, 0.08 * cam.s), 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(34,31,27,.4)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(cam.rot ? sx + w : sx, sy); ctx.stroke();
  ctx.fillStyle = C.sign; ctx.fillRect(sx, sy, w, h);
  ctx.strokeStyle = 'rgba(236,230,217,.7)'; ctx.lineWidth = 1; ctx.strokeRect(sx + 2.5, sy + 2.5, w - 5, h - 5);
  ctx.fillStyle = 'rgba(236,230,217,.7)'; ctx.fillRect(sx + 3, sy + h / 2 - 0.5, w - 6, 1);
  ctx.fillStyle = C.paper; ctx.textBaseline = 'middle';
  [['SPADINA AV', '士巴丹拿道'], ['DUNDAS ST W', '登打士街']].forEach(([en, zh], i) => {
    ctx.textAlign = 'left'; ctx.font = `700 11px ${GOTHIC}`; ctx.fillText(en, sx + 8, sy + 11 + i * 19);
    ctx.textAlign = 'right'; ctx.font = `700 12px ${GOTHIC}`; ctx.fillText(zh, sx + w - 8, sy + 11 + i * 19);
  });
  ctx.globalAlpha = 1;
}
// glass plate with a 2px top bar and a 1px stem down to the head
const tags = []; // this frame's tag boxes: [x, y, w]
function nameTag(x, y, text, you) {
  const [px, py] = toScreen(x, y), sx = Math.round(px), sy = Math.round(py);
  if (sx < -80 || sx > CW + 80 || sy < -40 || sy > CH + 40) return;
  ctx.font = `500 13px ${GOTHIC}`;
  const w = Math.ceil(ctx.measureText(text).width) + 16, h = 22, bx = sx - Math.round(w / 2);
  let by = sy - Math.round(0.45 * cam.s) - 12 - h;
  // players standing close: lift this tag above any tag already drawn there this frame
  for (let i = 0, hit; i < 8 && (hit = tags.find(r => bx < r[0] + r[2] + 2 && bx + w + 2 > r[0] && by < r[1] + h + 2 && by + h + 2 > r[1])); i++) by = hit[1] - h - 3;
  tags.push([bx, by, w]);
  ctx.fillStyle = 'rgba(34,31,27,.45)'; ctx.fillRect(sx, by + h, 1, Math.max(0, sy - Math.round(0.2 * cam.s) - by - h));
  ctx.save(); ctx.beginPath(); ctx.roundRect(bx, by, w, h, 4); ctx.fillStyle = 'rgba(250,247,240,.95)'; ctx.fill(); ctx.clip();
  ctx.fillStyle = you ? C.you : C.ink; ctx.fillRect(bx, by, w, 2); ctx.restore();
  ctx.strokeStyle = 'rgba(34,31,27,.16)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(bx + 0.5, by + 0.5, w - 1, h - 1, 4); ctx.stroke();
  ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, sx, by + h / 2 + 1);
}
// "+28 mJ" rising 26px over 900 ms from each of your steps
function drawPops(ms) {
  if (!pops.length) return;
  ctx.font = `16px ${DOT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.lineWidth = 6; // half of a stroke sits under the fill: a visible 3px outline
  ctx.strokeStyle = 'rgba(250,247,240,.95)'; ctx.fillStyle = C.ink;
  for (let i = pops.length - 1; i >= 0; i--) {
    const p = pops[i], u = (ms - p.t) / 900;
    if (u > 1) { pops.splice(i, 1); continue; }
    const [sx, sy] = toScreen(p.x, p.y), ty = sy - 12 - 26 * (1 - (1 - u) * (1 - u));
    ctx.globalAlpha = u < 0.6 ? 1 : (1 - u) / 0.4;
    // left and right steps pop to alternate sides, so consecutive pops don't stack
    ctx.strokeText(p.txt, sx + (p.dx || 0), ty); ctx.fillText(p.txt, sx + (p.dx || 0), ty);
  }
  ctx.globalAlpha = 1;
}

// ---- the panel -------------------------------------------------------------------------------
function fmtJ(mj) {
  const j = mj / 1000;
  if (j < 1) return `${Math.round(mj)} mJ`;
  if (j < 1000) return `${j.toFixed(j < 10 ? 2 : 1)} J`;
  if (j < 1e6) return `${(j / 1000).toFixed(2)} kJ`;
  return `${(j / 1e6).toFixed(2)} MJ`;
}
const fmtW = w => w < 1 ? `${Math.round(w * 1000)} mW` : `${w.toFixed(2)} W`;
function fmtDur(sec) {
  if (sec < 1) return `${Math.round(sec * 1000)} ms`;
  if (sec < 120) return `${sec.toFixed(sec < 10 ? 1 : 0)} s`;
  if (sec < 7200) return `${Math.round(sec / 60)} min`;
  if (sec < 172800) return `${(sec / 3600).toFixed(1)} h`;
  if (sec < 6.3e7) return `${Math.round(sec / 86400)} days`;
  return `${(sec / 3.15e7).toFixed(1)} years`;
}
const fmtN = n => Math.round(n).toLocaleString();
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// write to the DOM only when a value changes
const shown = new Map();
function put(el, v, prop = 'textContent') { if (!el || shown.get(el) === v) return; shown.set(el, v); if (prop === 'width' || prop === 'textShadow') el.style[prop] = v; else el[prop] = v; }
const el = {};
for (const id of ['clock', 'daypart', 'live', 'v-all', 'v-bot', 'v-ppl', 'v-me', 'v-now', 'my-steps', 'my-j', 'my-shared', 'lb', 'sign', 'myname']) el[id] = document.getElementById(id);
function syncMe() { if (el.myname && document.activeElement !== el.myname) el.myname.value = me.name; }
el.myname?.addEventListener('change', e => { me.name = e.target.value.trim().slice(0, 18); if (PRIMARY) localStorage.setItem('nt-city-name', me.name); send({ t: 'name', name: me.name }); });
el.myname?.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) e.target.blur(); });
const loadsEl = $('#loads');
if (loadsEl) loadsEl.innerHTML = S.LOADS.map(l => `<div class="load${l.contrast || l.scale ? ' scale' : ''}" title="${esc(l.note || '')}"><div class="row"><span class="name">${esc(l.name)}</span><b class="val">–</b></div><div class="meter"><b style="width:0"></b></div></div>`).join('');
const loadVals = loadsEl ? [...loadsEl.querySelectorAll('.val')] : [], loadBars = loadsEl ? [...loadsEl.querySelectorAll('.meter b')] : [];

function panel() {
  const ms = nowMs(), h = hourOf(simAt(ms / 1000)), night = nightness(h);
  put(el.clock, `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`);
  put(el.daypart, h < 5 ? '夜' : h < 11 ? '朝' : h < 17 ? '昼' : h < 20 ? '夕' : '夜');
  if (el.live) {
    put(el.live, online ? `● ${onlineCount}人` : qs.has('solo') ? '● 1人' : '● 接続中');
    el.live.classList.toggle('off', !online);
  }
  put(el['v-all'], fmtJ(T.bot.mj + T.people.mj)); put(el['v-bot'], fmtJ(T.bot.mj)); put(el['v-ppl'], fmtJ(T.people.mj)); put(el['v-me'], fmtJ(T.me.mj));
  put(el['v-now'], fmtW(powerW(ms)));
  put(el['my-steps'], fmtN(T.me.steps)); put(el['my-j'], fmtJ(T.me.mj)); put(el['my-shared'], fmtN(T.me.shared));
  const sh = document.getElementById('my-sh'); if (sh) sh.hidden = !T.me.shared;
  const J = (T.bot.mj + T.people.mj) / 1000;
  S.LOADS.forEach((l, k) => {
    let txt, frac;
    if (l.joules) {
      const n = J / l.joules, p = n * 100;
      txt = n >= 1 ? `${n.toFixed(n < 10 ? 1 : 0)}×` : `${p < 1 ? p.toFixed(2) : p.toFixed(1)}%`;
      frac = Math.min(1, n);
    }
    else { const sec = J / l.watts; txt = fmtDur(sec); frac = Math.min(1, Math.log10(1 + sec) / Math.log10(1 + 3.15e7)); }
    put(loadVals[k], txt); put(loadBars[k], (frac * 100).toFixed(1) + '%', 'width');
  });
  const rows = board.length ? board : !SCREEN && T.me.mj ? [{ id: me.id, name: me.name || 'You', mj: T.me.mj }] : [];
  put(el.lb, rows.length ? rows.slice(0, 5).map(r => `<li${!SCREEN && r.id === me.id ? ' class="me"' : ''}><span>${esc(r.name)}</span><b>${fmtJ(r.mj)}</b></li>`).join('')
    : '<li class="empty">No one yet. Walk on the tiles.</li>', 'innerHTML');
  document.body.classList.toggle('night', night > 0.5);
  if (el.sign) put(el.sign, night > 0.05 ? `0 0 12px rgba(244,181,42,${(0.5 * night).toFixed(2)})` : '', 'textShadow');
  syncMe();
}

// ---- host controls and the booth screen --------------------------------------------------------
function markSpeed() { document.querySelectorAll('[data-speed]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.speed === clock.speed)); }
if (HOST) {
  $('#hostsec').hidden = false;
  document.querySelectorAll('[data-speed]').forEach(b => b.onclick = () => {
    const speed = +b.dataset.speed;
    if (online) send({ t: 'speed', speed, key: HOSTKEY }); else setClock({ simAnchor: simAt(nowMs() / 1000), realAnchor: nowMs(), speed });
  });
  let armed = 0;
  $('#b-reset').onclick = e => {
    if (Date.now() - armed > 3000) { armed = Date.now(); e.target.textContent = 'Press again'; setTimeout(() => (e.target.textContent = 'Reset day'), 3000); return; }
    armed = 0; e.target.textContent = 'Reset day';
    if (online) send({ t: 'reset', key: HOSTKEY }); else handle({ t: 'reset', clock: { simAnchor: 11 * 3600, realAnchor: nowMs(), speed: S.SPEED_DEFAULT } });
  };
}
if (SCREEN) {
  const url = qs.get('public') || location.origin + '/';
  $('#joinsec').hidden = false;
  $('#qr').src = '/qr.svg?u=' + encodeURIComponent(url);
  $('#joinurl').textContent = url.replace(/^https?:\/\//, '');
  hideHint();
}

// ---- go --------------------------------------------------------------------------------------
syncMe();
setFollow(cam.follow);
setSheet(false);
addEventListener('resize', resize);
resize();
connect();
setInterval(panel, 250); panel();
requestAnimationFrame(frame);
window.cityTest = { W, T, me, cam, routeTo, setClock, setSheet, get clock() { return clock; }, get bots() { return bots; }, simAt, nowMs,
  get ws() { return ws; }, get online() { return online; }, pending, srv, carry, HOST };
