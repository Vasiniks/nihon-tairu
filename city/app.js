// nihon-tairu city sim: drawing, camera, players, totals and the link to the server.
import * as S from './sim.js';

const $ = s => document.querySelector(s);
const qs = new URLSearchParams(location.search);
const SCREEN = qs.has('screen');
const HOST = SCREEN || qs.has('host');
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (SCREEN) document.body.classList.add('screen');

const W = S.buildWorld();
const B = W.B, BW = B.x1 - B.x0, BH = B.y1 - B.y0;
let seed = 20261205;
let bots = new S.Bots(W, seed);

// ---- clock -------------------------------------------------------------------------------
let clock = { simAnchor: 7.5 * 3600, realAnchor: Date.now(), speed: S.SPEED_DEFAULT };
let offset = 0;
const serverNow = () => Date.now() + offset;
const simNow = () => clock.simAnchor + (serverNow() - clock.realAnchor) / 1000 * clock.speed;
const hourOf = t => (((t % S.DAY) + S.DAY) % S.DAY) / 3600;

// ---- totals ------------------------------------------------------------------------------
const T = {
  bot: { steps: 0, mj: 0 }, people: { steps: 0, mj: 0 }, me: { steps: 0, mj: 0, shared: 0 },
  hourBot: new Array(24).fill(0), hourPeople: new Array(24).fill(0), day: null, lastSim: null,
};
let online = false, solo = true;

function catchUp() {
  const now = simNow();
  T.day = Math.floor(now / S.DAY);
  const ph = new Array(24).fill(0);
  T.bot = bots.totals(T.day * S.DAY, now, ph);
  T.hourBot = ph.map(x => x * S.PEOPLE_PER_BOT);
  T.lastSim = now;
}

// ---- tile presses ------------------------------------------------------------------------
const lit = new Map();        // cell key -> {t, color, x, y}
const lastPress = new Map();  // cell key -> real ms
function cellOf(p, x, y) {
  const r = p.rect;
  const i = Math.max(0, Math.min(Math.floor((x - r.x) / S.CELL), Math.ceil(r.w / S.CELL) - 1));
  const j = Math.max(0, Math.min(Math.floor((y - r.y) / S.CELL), Math.ceil(r.h / S.CELL) - 1));
  return { key: `${p.id}:${i}:${j}`, x: r.x + (i + 0.5) * S.CELL, y: r.y + (j + 0.5) * S.CELL };
}
function cellFromKey(key) {
  const [pid, i, j] = key.split(':').map(Number);
  const p = W.patches[pid]; if (!p) return null;
  return { key, p, x: p.rect.x + (i + 0.5) * S.CELL, y: p.rect.y + (j + 0.5) * S.CELL };
}
// by: 'b' for a bot, 'me', or another player's id. A cell only blocks presses by someone else.
function light(key, x, y, color, now, by = 'b') { lit.set(key, { t: now, color, x, y }); lastPress.set(key, { t: now, by }); }
function patchAt(x, y) {
  for (const p of W.patches) { const r = p.rect; if (x >= r.x - 0.3 && x <= r.x + r.w + 0.3 && y >= r.y - 0.3 && y <= r.y + r.h + 0.3) return p; }
  return null;
}

// bots: advance every bot from the last frame's sim time to now, counting tile steps
function advanceBots(now, realNow) {
  const a = T.lastSim;
  if (a == null || Math.floor(now / S.DAY) !== T.day || now < a || now - a > 900) { catchUp(); return; }
  const e = Math.floor(now / S.EPOCH);
  for (let ep = e - 1; ep <= e; ep++) for (let i = 0; i < S.BOT_MAX; i++) {
    const t = bots.trip(i, ep);
    if (!t || t.end <= a || t.start >= now) continue;
    const sa = Math.max(0, (a - t.start) * t.v), sb = Math.min(t.path.len, (now - t.start) * t.v);
    bots.tileSteps(t, sa, sb, (p, s, mj) => {
      const m = mj * S.PEOPLE_PER_BOT;
      T.bot.steps += S.PEOPLE_PER_BOT; T.bot.mj += m;
      T.hourBot[Math.floor(hourOf(t.start + s / t.v))] += m;
      p.steps += S.PEOPLE_PER_BOT; p.mj += m;
      const [x, y] = S.pointAt(t.path, s, t.lane);
      const c = cellOf(p, x, y);
      light(c.key, c.x, c.y, null, realNow);
    });
  }
  T.lastSim = now;
  if (Math.random() < 0.01) bots.prune(now);
}

// ---- me ----------------------------------------------------------------------------------
const PALETTE = ['#C73E2B', '#2E7652', '#3B6FB6', '#8A4FB0', '#D9822B', '#1E8C93', '#B0306A', '#5A7D2B'];
const me = { id: localStorage.getItem('nt-city-pid'), name: localStorage.getItem('nt-city-name') || '', color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
  x: 0, y: 0, route: [], acc: 0, keys: new Set(), moved: false, lastSent: 0 };
{ const st = W.stops[Math.floor(Math.random() * W.stops.length)]; const n = W.nodes[st.node]; me.x = n.x; me.y = n.y; }
const WALK = 15; // m per real second (timelapse, a bit quicker than the bots so you can catch up)

function edgeAt(x, y, pad = 0.9) {
  let best = null, bd = Infinity;
  for (const e of W.edges) {
    const A = W.nodes[e.a], Bn = W.nodes[e.b], hw = e.w / 2 + pad;
    const inside = e.horiz
      ? y >= A.y - hw && y <= A.y + hw && x >= Math.min(A.x, Bn.x) - hw && x <= Math.max(A.x, Bn.x) + hw
      : x >= A.x - hw && x <= A.x + hw && y >= Math.min(A.y, Bn.y) - hw && y <= Math.max(A.y, Bn.y) + hw;
    if (inside) { const d = e.horiz ? Math.abs(y - A.y) : Math.abs(x - A.x); if (d < bd) { bd = d; best = e; } }
  }
  return best;
}
const walkable = (x, y) => !!edgeAt(x, y);
function nearestOnEdges(x, y) {
  let best = null, bd = Infinity;
  for (const e of W.edges) {
    const A = W.nodes[e.a], Bn = W.nodes[e.b];
    const px = Math.max(Math.min(A.x, Bn.x), Math.min(Math.max(A.x, Bn.x), x));
    const py = Math.max(Math.min(A.y, Bn.y), Math.min(Math.max(A.y, Bn.y), y));
    const d = (px - x) ** 2 + (py - y) ** 2;
    if (d < bd) { bd = d; best = { e, x: px, y: py }; }
  }
  return best;
}
function routeTo(tx, ty) {
  const from = edgeAt(me.x, me.y) ? { e: edgeAt(me.x, me.y), x: me.x, y: me.y } : nearestOnEdges(me.x, me.y);
  const to = walkable(tx, ty) ? { e: edgeAt(tx, ty), x: tx, y: ty } : nearestOnEdges(tx, ty);
  if (from.e === to.e) { me.route = [[to.x, to.y]]; return; }
  let best = null, bd = Infinity;
  const d2 = (n, x, y) => Math.abs(W.nodes[n].x - x) + Math.abs(W.nodes[n].y - y);
  for (const a of [from.e.a, from.e.b]) for (const b of [to.e.a, to.e.b]) {
    const d = d2(a, from.x, from.y) + W.dist[a * W.n + b] + d2(b, to.x, to.y);
    if (d < bd) { bd = d; best = [a, b]; }
  }
  const path = S.makePath(W, best[0], best[1]);
  me.route = [[from.x, from.y], ...path.pts.map(p => [p.x, p.y]), [to.x, to.y]];
  hint(false);
}
function moveMe(dt, realNow) {
  let dx = 0, dy = 0;
  if (me.keys.has('l')) dx--; if (me.keys.has('r')) dx++; if (me.keys.has('u')) dy--; if (me.keys.has('d')) dy++;
  let moved = 0;
  if (dx || dy) {
    me.route = [];
    const k = WALK * dt / Math.hypot(dx, dy);
    if (walkable(me.x + dx * k, me.y)) { me.x += dx * k; moved += Math.abs(dx * k); }
    if (walkable(me.x, me.y + dy * k)) { me.y += dy * k; moved += Math.abs(dy * k); }
  } else if (me.route.length) {
    let left = WALK * dt;
    while (left > 0 && me.route.length) {
      const [tx, ty] = me.route[0];
      const d = Math.hypot(tx - me.x, ty - me.y);
      if (d <= left) { me.x = tx; me.y = ty; left -= d; moved += d; me.route.shift(); }
      else { me.x += (tx - me.x) / d * left; me.y += (ty - me.y) / d * left; moved += left; left = 0; }
    }
  }
  if (!moved) return;
  me.moved = true;
  me.acc += moved;
  while (me.acc >= S.STRIDE) { me.acc -= S.STRIDE; myStep(realNow); }
}
function myStep(realNow) {
  const p = patchAt(me.x, me.y);
  if (!p) return;
  const c = cellOf(p, me.x, me.y);
  const prev = lastPress.get(c.key);
  // someone else pressed this exact cell a moment ago: the tile is already down, so it counts once
  if (prev && prev.by !== 'me' && realNow - prev.t < S.LOCKOUT_MS) { T.me.shared++; lit.set(c.key, { t: realNow, color: '#8D99AD', x: c.x, y: c.y }); return; }
  const mj = S.stepMJ(Math.random());
  T.me.steps++; T.me.mj += mj;
  light(c.key, c.x, c.y, me.color, realNow, 'me');
  if (online) send({ t: 'step', cell: c.key, mj: Math.round(mj * 10) / 10 });
  else { T.people.steps++; T.people.mj += mj; T.hourPeople[Math.floor(hourOf(simNow()))] += mj; }
}

// ---- network -----------------------------------------------------------------------------
let ws = null, others = new Map(), board = [], onlineCount = 0, pingTimer = null;
const send = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
function setStatus(text, live) { $('#status span').textContent = text; $('#status').classList.toggle('live', !!live); }
function connect() {
  if (qs.has('solo') || location.protocol === 'file:') { setStatus('Offline: just you', false); return; }
  const url = qs.get('relay') || (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  try { ws = new WebSocket(url); } catch { setStatus('Offline: just you', false); return; }
  ws.onopen = () => {
    send({ t: 'hello', name: me.name, color: '', pid: me.id });
    clearInterval(pingTimer); ping(); pingTimer = setInterval(ping, 5000);
  };
  ws.onmessage = ev => { try { handle(JSON.parse(ev.data)); } catch (err) { console.warn(err); } };
  ws.onclose = () => { online = false; setStatus('Offline: reconnecting', false); setTimeout(connect, 3000); };
}
function ping() { send({ t: 'ping', c: Date.now() }); }
let lastPeopleMJ = null;
function handle(m) {
  if (m.t === 'welcome') {
    online = true; solo = false;
    me.id = m.id; localStorage.setItem('nt-city-pid', m.id);
    me.name = m.name; me.color = m.color; syncMe();
    if (m.seed !== seed) { seed = m.seed; bots = new S.Bots(W, seed); }
    clock = m.clock; offset = m.now - Date.now();
    if (typeof m.steps === 'number') { T.me.steps = m.steps; T.me.mj = m.mj || 0; }
    T.people = { steps: 0, mj: 0 }; lastPeopleMJ = null;
    catchUp();
  } else if (m.t === 'pong') {
    const rtt = Date.now() - m.c, off = m.now - (m.c + rtt / 2);
    offset = Math.abs(off - offset) > 2000 ? off : offset * 0.7 + off * 0.3;
  } else if (m.t === 'clock') {
    clock = m.clock; markSpeed();
  } else if (m.t === 'reset') {
    clock = m.clock; T.me = { steps: 0, mj: 0, shared: 0 }; T.people = { steps: 0, mj: 0 }; T.hourPeople.fill(0);
    lit.clear(); lastPress.clear(); lastPeopleMJ = null; heat.fill(0); W.patches.forEach(p => { p.steps = 0; p.mj = 0; });
    catchUp(); markSpeed();
  } else if (m.t === 'state') {
    onlineCount = m.online;
    if (lastPeopleMJ != null && m.people.mj > lastPeopleMJ) T.hourPeople[Math.floor(hourOf(simNow()))] += m.people.mj - lastPeopleMJ;
    lastPeopleMJ = m.people.mj;
    T.people = m.people; board = m.board;
    const seen = new Set();
    for (const [id, name, color, x, y] of m.players) {
      if (id === me.id) continue;
      seen.add(id);
      const o = others.get(id);
      if (o) { o.tx = x; o.ty = y; o.name = name; o.color = color; }
      else others.set(id, { id, name, color, x, y, tx: x, ty: y });
    }
    for (const id of others.keys()) if (!seen.has(id)) others.delete(id);
    setStatus(`Live · ${onlineCount} ${onlineCount === 1 ? 'person' : 'people'} here`, true);
  } else if (m.t === 'steps') {
    const now = performance.now();
    for (const [key, color, id] of m.list) {
      if (id === me.id) continue;
      const c = cellFromKey(key); if (c) light(key, c.x, c.y, color, now, id);
    }
  }
}

// ---- camera ------------------------------------------------------------------------------
const cv = $('#map'), ctx = cv.getContext('2d');
let DPR = 1, CW = 0, CH = 0;
const cam = { x: 0, y: 420, s: 1, fit: 1, follow: false };
function resize() {
  DPR = Math.min(2, devicePixelRatio || 1);
  const r = cv.getBoundingClientRect(); CW = r.width; CH = r.height;
  cv.width = Math.round(CW * DPR); cv.height = Math.round(CH * DPR);
  const f = Math.min(CW / BW, CH / BH);
  const first = !cam.ready; cam.ready = true;
  cam.fit = f;
  if (first) fit(); else clampCam();
}
function fit() {
  cam.s = cam.fit; cam.x = (B.x0 + B.x1) / 2; cam.y = (B.y0 + B.y1) / 2;
  // phones in portrait: start zoomed onto Spadina instead of a tiny whole map
  if (CW < 600) { cam.s = Math.max(cam.fit, CW / 260); cam.x = 0; cam.y = me.y; }
  // wide screens: fill the width and pan along the street
  else if (!SCREEN && CW / CH > BW / BH) { cam.s = CW / BW; cam.y = Math.max(B.y0, me.y - 80); }
  clampCam();
}
function clampCam() {
  cam.s = Math.max(cam.fit * 0.9, Math.min(16, cam.s));
  const hw = CW / 2 / cam.s, hh = CH / 2 / cam.s;
  cam.x = BW / 2 < hw ? (B.x0 + B.x1) / 2 : Math.max(B.x0 + hw, Math.min(B.x1 - hw, cam.x));
  cam.y = BH / 2 < hh ? (B.y0 + B.y1) / 2 : Math.max(B.y0 + hh, Math.min(B.y1 - hh, cam.y));
}
const toScreen = (x, y) => [(x - cam.x) * cam.s + CW / 2, (y - cam.y) * cam.s + CH / 2];
const toWorld = (sx, sy) => [(sx - CW / 2) / cam.s + cam.x, (sy - CH / 2) / cam.s + cam.y];
function zoomAt(f, sx, sy) {
  const [wx, wy] = toWorld(sx, sy);
  cam.s *= f; clampCam();
  const [nx, ny] = toWorld(sx, sy); cam.x += wx - nx; cam.y += wy - ny; clampCam();
}

// pointer: drag to pan, pinch to zoom, tap to walk
const pts = new Map();
let dragMoved = 0, pinch0 = null;
cv.addEventListener('pointerdown', e => {
  cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.offsetX, e.offsetY]); dragMoved = 0;
  if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), s: cam.s }; }
});
cv.addEventListener('pointermove', e => {
  if (!pts.has(e.pointerId)) { hover(e.offsetX, e.offsetY); return; }
  const [px, py] = pts.get(e.pointerId);
  pts.set(e.pointerId, [e.offsetX, e.offsetY]);
  if (pts.size === 2 && pinch0) {
    const [a, b] = [...pts.values()];
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    zoomAt(pinch0.s * d / pinch0.d / cam.s, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); dragMoved += 99; return;
  }
  const dx = e.offsetX - px, dy = e.offsetY - py;
  dragMoved += Math.abs(dx) + Math.abs(dy);
  if (dragMoved > 6) { cv.classList.add('drag'); cam.x -= dx / cam.s; cam.y -= dy / cam.s; clampCam(); setFollow(false); }
});
const up = e => {
  if (!pts.has(e.pointerId)) return;
  pts.delete(e.pointerId); if (pts.size < 2) pinch0 = null;
  cv.classList.remove('drag');
  if (dragMoved <= 6 && pts.size === 0) { const [wx, wy] = toWorld(e.offsetX, e.offsetY); routeTo(wx, wy); }
};
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', e => { pts.delete(e.pointerId); pinch0 = null; });
cv.addEventListener('wheel', e => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY); }, { passive: false });
cv.addEventListener('pointerleave', () => { $('#tip').style.opacity = 0; });
const KEYS = { ArrowLeft: 'l', a: 'l', A: 'l', ArrowRight: 'r', d: 'r', D: 'r', ArrowUp: 'u', w: 'u', W: 'u', ArrowDown: 'd', s: 'd', S: 'd' };
addEventListener('keydown', e => { if (e.target.tagName === 'INPUT') return; const k = KEYS[e.key]; if (k) { me.keys.add(k); e.preventDefault(); hint(false); } });
addEventListener('keyup', e => { const k = KEYS[e.key]; if (k) me.keys.delete(k); });
addEventListener('blur', () => me.keys.clear());

function setFollow(on) { cam.follow = on; $('#b-follow').setAttribute('aria-pressed', on); }
$('#b-follow').onclick = () => { setFollow(!cam.follow); if (cam.follow && cam.s < 3) cam.s = Math.min(6, Math.max(3, cam.fit * 4)); };
$('#b-fit').onclick = () => { setFollow(false); cam.s = cam.fit; cam.x = (B.x0 + B.x1) / 2; cam.y = (B.y0 + B.y1) / 2; clampCam(); };
$('#b-in').onclick = () => zoomAt(1.5, CW / 2, CH / 2);
$('#b-out').onclick = () => zoomAt(1 / 1.5, CW / 2, CH / 2);
let heatOn = false;
$('#b-heat').onclick = () => { heatOn = !heatOn; $('#b-heat').setAttribute('aria-pressed', heatOn); };
let hintShown = true;
function hint(show) { if (!show && hintShown) { hintShown = false; $('#hint').style.opacity = 0; } }

function hover(sx, sy) {
  const [wx, wy] = toWorld(sx, sy);
  const p = patchAt(wx, wy), tip = $('#tip');
  if (!p) { tip.style.opacity = 0; return; }
  tip.innerHTML = `<b>${p.name}</b><br>${p.tiles.toLocaleString()} tiles · ${(p.rect.w * p.rect.h).toFixed(0)} m²<br>${p.steps.toLocaleString()} steps since you opened this`;
  tip.style.left = Math.min(sx + 14, CW - 230) + 'px'; tip.style.top = (sy + 14) + 'px'; tip.style.opacity = 1;
}

// ---- static map (drawn once) ---------------------------------------------------------------
const RES = 2.4; // px per metre in the pre-drawn map
const base = document.createElement('canvas');
function drawStatic() {
  base.width = Math.round(BW * RES); base.height = Math.round(BH * RES);
  const g = base.getContext('2d');
  g.scale(RES, RES); g.translate(-B.x0, -B.y0);
  // ground
  g.fillStyle = '#E6E5DF'; g.fillRect(B.x0, B.y0, BW, BH);
  // roads
  g.fillStyle = '#CFD1CB';
  for (const v of W.V) g.fillRect(v.x - v.hw, B.y0, v.hw * 2, BH);
  for (const h of W.H) g.fillRect(B.x0, h.y - h.hw, BW, h.hw * 2);
  // Spadina's streetcar median
  const sp = W.V.find(v => v.median);
  g.fillStyle = '#BFC3BC'; g.fillRect(sp.x - sp.median, B.y0, sp.median * 2, BH);
  g.strokeStyle = '#8E948E'; g.lineWidth = 0.35;
  for (const dx of [-2.6, -1.1, 1.1, 2.6]) { g.beginPath(); g.moveTo(sp.x + dx, B.y0); g.lineTo(sp.x + dx, B.y1); g.stroke(); }
  // lane dashes
  g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 0.4; g.setLineDash([4, 5]);
  for (const v of W.V) for (const dx of v.median ? [-(v.median + v.hw) / 2, (v.median + v.hw) / 2] : [0]) { g.beginPath(); g.moveTo(v.x + dx, B.y0); g.lineTo(v.x + dx, B.y1); g.stroke(); }
  for (const h of W.H) { g.beginPath(); g.moveTo(B.x0, h.y); g.lineTo(B.x1, h.y); g.stroke(); }
  g.setLineDash([]);
  // sidewalks
  g.fillStyle = '#F5F4F0';
  for (const e of W.edges) if (e.kind === 'walk') {
    const A = W.nodes[e.a], Bn = W.nodes[e.b], hw = e.w / 2;
    if (e.horiz) g.fillRect(Math.min(A.x, Bn.x) - hw, A.y - hw, Math.abs(Bn.x - A.x) + 2 * hw, 2 * hw);
    else g.fillRect(A.x - hw, Math.min(A.y, Bn.y) - hw, 2 * hw, Math.abs(Bn.y - A.y) + 2 * hw);
  }
  // crosswalk zebras
  g.fillStyle = 'rgba(255,255,255,.92)';
  for (const e of W.edges) if (e.kind === 'cross') {
    const A = W.nodes[e.a], Bn = W.nodes[e.b], hw = e.w / 2;
    if (e.horiz) for (let x = Math.min(A.x, Bn.x); x < Math.max(A.x, Bn.x); x += 1.4) g.fillRect(x, A.y - hw, 0.7, 2 * hw);
    else for (let y = Math.min(A.y, Bn.y); y < Math.max(A.y, Bn.y); y += 1.4) g.fillRect(A.x - hw, y, 2 * hw, 0.7);
  }
  // streetcar platforms
  for (const st of W.stops) {
    const y0 = st.sy < 0 ? st.y - 40 : st.y + 2;
    g.fillStyle = '#ECE8DE'; g.fillRect(sp.x - 1.6, y0, 3.2, 38);
    g.fillStyle = '#E0B23A'; g.fillRect(sp.x - 1.6, y0, 0.4, 38); g.fillRect(sp.x + 1.2, y0, 0.4, 38);
  }
  // parks
  for (const p of W.parks) {
    g.fillStyle = '#CFDDC2'; g.fillRect(p.x, p.y, p.w, p.h);
    g.fillStyle = '#B6CCA6';
    for (let k = 0; k < p.w * p.h / 90; k++) { const x = p.x + 4 + S.hash(k, p.x) * (p.w - 8), y = p.y + 4 + S.hash(k, p.y, 3) * (p.h - 8); g.beginPath(); g.arc(x, y, 2.4 + S.hash(k, 9) * 2.2, 0, 7); g.fill(); }
  }
  // buildings
  const KENS = ['#EBCDBA', '#CFE0C9', '#F2E0A9', '#C9D7E8', '#E9C6D2', '#DCCDEA'];
  for (const b of W.buildings) {
    let fill = '#DAD8D0';
    if (b.district === 'kensington') fill = KENS[Math.floor(b.r * KENS.length)];
    else if (b.district === 'chinatown') fill = b.r < 0.5 ? '#E6D6C4' : '#DCCBB8';
    else if (b.district === 'uoft') fill = '#D8CFC0';
    else if (b.district === 'queen') fill = b.r < 0.5 ? '#DDD7CC' : '#D4CEC4';
    g.fillStyle = fill; g.fillRect(b.x, b.y, b.w, b.h);
    g.strokeStyle = 'rgba(29,45,74,.12)'; g.lineWidth = 0.4; g.strokeRect(b.x, b.y, b.w, b.h);
    if (b.district === 'chinatown' && b.r > 0.35) { g.fillStyle = b.r > 0.7 ? '#C73E2B' : '#D9822B'; g.fillRect(b.x + 0.6, b.face > 0 ? b.y : b.y + b.h - 1.3, b.w - 1.2, 1.3); }
    if (b.district === 'kensington' && b.r > 0.6) { g.fillStyle = 'rgba(29,45,74,.18)'; g.fillRect(b.x + 0.6, b.face > 0 ? b.y : b.y + b.h - 1, b.w - 1.2, 1); }
  }
  // tile patches: amber hex paving
  for (const p of W.patches) {
    const r = p.rect;
    g.fillStyle = '#F7E7B4'; g.fillRect(r.x, r.y, r.w, r.h);
    g.strokeStyle = 'rgba(217,154,8,.55)'; g.lineWidth = 0.18;
    for (let i = 0; i < r.w / S.CELL; i++) for (let j = 0; j < r.h / S.CELL; j++) hexPath(g, r.x + (i + 0.5) * S.CELL, r.y + (j + 0.5) * S.CELL, S.CELL * 0.5), g.stroke();
    g.strokeStyle = '#D99A08'; g.lineWidth = 0.35; g.strokeRect(r.x, r.y, r.w, r.h);
  }
}
function hexPath(g, x, y, r) {
  g.beginPath();
  for (let k = 0; k < 6; k++) { const a = Math.PI / 3 * k; const px = x + r * Math.cos(a), py = y + r * Math.sin(a); k ? g.lineTo(px, py) : g.moveTo(px, py); }
  g.closePath();
}

// glow sprites, one per colour
const sprites = new Map();
function sprite(color) {
  if (sprites.has(color)) return sprites.get(color);
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, '#fff'); gr.addColorStop(0.18, color); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  sprites.set(color, c); return c;
}

// foot-traffic heat map, 8 m cells
const HC = 8, HX = Math.ceil(BW / HC), HY = Math.ceil(BH / HC);
const heat = new Float32Array(HX * HY);
const heatCv = document.createElement('canvas'); heatCv.width = HX; heatCv.height = HY;
function addHeat(x, y, w) { const i = Math.floor((x - B.x0) / HC), j = Math.floor((y - B.y0) / HC); if (i >= 0 && j >= 0 && i < HX && j < HY) heat[j * HX + i] += w; }
function drawHeat() {
  const g = heatCv.getContext('2d'), img = g.createImageData(HX, HY);
  let mx = 0; for (const v of heat) mx = Math.max(mx, v);
  for (let k = 0; k < heat.length; k++) {
    const t = mx ? Math.sqrt(heat[k] / mx) : 0;
    img.data[k * 4] = 255; img.data[k * 4 + 1] = Math.round(200 - 160 * t); img.data[k * 4 + 2] = Math.round(60 - 40 * t);
    img.data[k * 4 + 3] = t > 0.03 ? Math.round(40 + 170 * t) : 0;
  }
  g.putImageData(img, 0, 0);
}

// ---- frame -------------------------------------------------------------------------------
const nightness = h => h < 5 ? 1 : h < 7 ? 1 - (h - 5) / 2 : h < 18.5 ? 0 : h < 20.5 ? (h - 18.5) / 2 : 1;
const lamps = [];
{ const sp = W.V.find(v => v.median); for (let y = B.y0 + 10; y < B.y1; y += 28) for (const sx of [-1, 1]) lamps.push([sp.x + sx * (sp.hw + 0.8), y]);
  for (const h of W.H) if (h.major) for (let x = B.x0 + 14; x < B.x1; x += 30) for (const sy of [-1, 1]) lamps.push([x, h.y + sy * (h.hw + 0.8)]); }

let lastReal = performance.now(), heatTick = 0, heatDraw = 0;
function frame(realNow) {
  const dt = Math.min(0.1, (realNow - lastReal) / 1000); lastReal = realNow;
  const now = simNow();
  advanceBots(now, realNow);
  moveMe(dt, realNow);
  if (online && me.moved && realNow - me.lastSent > 100) { send({ t: 'pos', x: Math.round(me.x * 100) / 100, y: Math.round(me.y * 100) / 100 }); me.lastSent = realNow; me.moved = false; }
  if (cam.follow) { cam.x += (me.x - cam.x) * Math.min(1, dt * 5); cam.y += (me.y - cam.y) * Math.min(1, dt * 5); clampCam(); }

  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.fillStyle = '#DADBD6'; ctx.fillRect(0, 0, CW, CH);
  ctx.setTransform(DPR * cam.s, 0, 0, DPR * cam.s, DPR * (CW / 2 - cam.x * cam.s), DPR * (CH / 2 - cam.y * cam.s));
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(base, B.x0, B.y0, BW, BH);
  const [vx0, vy0] = toWorld(0, 0), [vx1, vy1] = toWorld(CW, CH);
  const vis = (x, y, m = 4) => x > vx0 - m && x < vx1 + m && y > vy0 - m && y < vy1 + m;

  if (heatOn) {
    if (realNow - heatDraw > 500) { drawHeat(); heatDraw = realNow; }
    ctx.globalAlpha = 0.75; ctx.drawImage(heatCv, B.x0, B.y0, HX * HC, HY * HC); ctx.globalAlpha = 1;
  }

  // 510 streetcars in the median, one each way, timelapse speed
  const sp = W.V.find(v => v.median), L = BH + 120;
  for (const [dir, lane] of [[1, -1.85], [-1, 1.85]]) for (let k = 0; k < 3; k++) {
    let y = ((now * 0.25 * dir + k * L / 3) % L + L) % L + B.y0 - 60;
    ctx.fillStyle = '#C73E2B'; ctx.fillRect(sp.x + lane - 1.3, y, 2.6, 30);
    ctx.fillStyle = 'rgba(255,255,255,.7)'; for (let w = 2; w < 28; w += 3.4) ctx.fillRect(sp.x + lane - 1.3, y + w, 0.45, 2);
  }

  // night
  const night = nightness(hourOf(now));
  if (night > 0) {
    ctx.fillStyle = `rgba(13,22,46,${0.5 * night})`; ctx.fillRect(B.x0, B.y0, BW, BH);
    const sl = sprite('#FFD27A'); ctx.globalAlpha = 0.55 * night;
    for (const [x, y] of lamps) if (vis(x, y, 10)) ctx.drawImage(sl, x - 7, y - 7, 14, 14);
    // the patches' marker LEDs
    ctx.globalAlpha = 0.5 * night; const sm = sprite('#F0B416');
    for (const p of W.patches) { const r = p.rect; if (vis(r.x, r.y, 40)) ctx.drawImage(sm, r.x + r.w / 2 - 4, r.y + r.h / 2 - 4, 8, 8); }
    ctx.globalAlpha = 1;
  }

  // pressed tiles glow (bots amber, players in their colour)
  for (const [key, c] of lit) {
    const age = realNow - c.t;
    if (age > 900) { lit.delete(key); continue; }
    if (!vis(c.x, c.y)) continue;
    const a = 1 - age / 900, size = S.CELL * (c.color ? 4.2 : 2.8) * (1 + (RM ? 0 : 0.25 * (1 - a)));
    ctx.globalAlpha = a * (c.color ? 1 : 0.85);
    ctx.drawImage(sprite(c.color || '#F0B416'), c.x - size / 2, c.y - size / 2, size, size);
  }
  ctx.globalAlpha = 1;

  // bots: see-through dots
  const e = Math.floor(now / S.EPOCH), r = Math.max(1.25, 3.4 / cam.s);
  const doHeat = realNow - heatTick > 250; if (doHeat) heatTick = realNow;
  ctx.fillStyle = night > 0.5 ? 'rgb(205,212,228)' : 'rgb(29,45,74)';
  for (let ep = e - 1; ep <= e; ep++) for (let i = 0; i < S.BOT_MAX; i++) {
    const t = bots.trip(i, ep);
    if (!t || now < t.start || now > t.end) continue;
    const s = (now - t.start) * t.v;
    const [x, y] = S.pointAt(t.path, s, t.lane);
    if (doHeat) addHeat(x, y, 1);
    if (!vis(x, y)) continue;
    const fade = Math.min(1, (now - t.start) / 120, (t.end - now) / 120);
    ctx.globalAlpha = t.ghost * fade;
    const bob = RM ? 0 : Math.sin(s * 4.2) * 0.12 * r;
    ctx.beginPath(); ctx.arc(x, y + bob, r, 0, 6.283); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // players
  const pr = Math.max(2.2, 6 / cam.s);
  for (const o of others.values()) {
    o.x += (o.tx - o.x) * Math.min(1, dt * 8); o.y += (o.ty - o.y) * Math.min(1, dt * 8);
    drawPlayer(o.x, o.y, o.color, pr, false);
  }
  if (me.route.length) {
    ctx.strokeStyle = me.color; ctx.globalAlpha = 0.45; ctx.lineWidth = Math.max(0.6, 2 / cam.s); ctx.setLineDash([2, 2]);
    ctx.beginPath(); ctx.moveTo(me.x, me.y); for (const [x, y] of me.route) ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
  }
  drawPlayer(me.x, me.y, me.color, pr * 1.15, true, realNow);

  // labels in screen space so they stay readable at any zoom
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  labels(night);
  for (const o of others.values()) nameTag(o.x, o.y, o.name, o.color, pr);
  nameTag(me.x, me.y, me.name ? me.name + ' (you)' : 'You', me.color, pr * 1.15);

  requestAnimationFrame(frame);
}
function drawPlayer(x, y, color, r, mine, t) {
  if (mine && !RM) { const k = (t / 1400) % 1; ctx.strokeStyle = color; ctx.globalAlpha = 0.5 * (1 - k); ctx.lineWidth = r * 0.25; ctx.beginPath(); ctx.arc(x, y, r * (1 + k * 1.6), 0, 6.283); ctx.stroke(); ctx.globalAlpha = 1; }
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, r * 1.28, 0, 6.283); ctx.fill();
  ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
}
function nameTag(x, y, text, color, r) {
  const [sx, sy] = toScreen(x, y);
  if (sx < -60 || sx > CW + 60 || sy < -30 || sy > CH + 30) return;
  ctx.font = '700 11px ' + getComputedStyle(document.body).fontFamily;
  const w = ctx.measureText(text).width + 10, ty = sy - r * cam.s * 1.3 - 20;
  ctx.fillStyle = 'rgba(250,250,248,.94)'; ctx.strokeStyle = color; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.roundRect(sx - w / 2, ty, w, 16, 8); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#1D2D4A'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, sx, ty + 8.5);
}
const FONT = getComputedStyle(document.documentElement).getPropertyValue('--gothic');
const MINCHO = getComputedStyle(document.documentElement).getPropertyValue('--mincho');
function labels(night) {
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const ink = night > 0.5 ? 'rgba(230,235,245,.9)' : 'rgba(29,45,74,.78)';
  // street names
  ctx.font = `700 ${cam.s > 2.2 ? 12 : 10.5}px ${FONT}`;
  for (const v of W.V) {
    const [sx] = toScreen(v.x, 0);
    if (sx < 0 || sx > CW) continue;
    for (let wy of [cam.y - 0.32 * CH / cam.s, cam.y + 0.3 * CH / cam.s]) {
      wy = Math.max(B.y0 + 40, Math.min(B.y1 - 40, wy));
      const [, sy] = toScreen(0, wy);
      ctx.save(); ctx.translate(sx + (v.median ? (v.hw * 0.55) * cam.s : 0), sy); ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = ink; ctx.fillText(v.name, 0, 0); ctx.restore();
    }
  }
  for (const h of W.H) {
    const [, sy] = toScreen(0, h.y);
    if (sy < 0 || sy > CH) continue;
    for (let wx of [cam.x - 0.28 * CW / cam.s, cam.x + 0.3 * CW / cam.s]) {
      wx = Math.max(B.x0 + 40, Math.min(B.x1 - 40, wx));
      const [sx] = toScreen(wx, 0);
      ctx.fillStyle = ink; ctx.fillText(h.name, sx, sy);
    }
  }
  // districts
  for (const l of W.labels) {
    const [sx, sy] = toScreen(l.x, l.y);
    if (sx < -80 || sx > CW + 80 || sy < -20 || sy > CH + 20) continue;
    ctx.font = `700 ${cam.s > 2 ? 16 : 13}px ${MINCHO}`;
    ctx.fillStyle = night > 0.5 ? 'rgba(240,180,22,.9)' : 'rgba(199,62,43,.85)';
    ctx.fillText(l.ja, sx, sy - 9);
    ctx.font = `700 ${cam.s > 2 ? 12 : 10.5}px ${FONT}`; ctx.fillStyle = ink; ctx.fillText(l.text, sx, sy + 8);
  }
}

// ---- side panel --------------------------------------------------------------------------
function fmtJ(mj) {
  const j = mj / 1000;
  if (j < 1) return `${Math.round(mj)} mJ`;
  if (j < 1000) return `${j.toFixed(1)} J`;
  if (j < 1e6) return `${(j / 1000).toFixed(2)} kJ`;
  return `${(j / 1e6).toFixed(2)} MJ`;
}
function fmtDur(sec) {
  if (sec < 1) return `${(sec * 1000).toFixed(0)} ms`;
  if (sec < 120) return `${sec.toFixed(sec < 10 ? 1 : 0)} s`;
  if (sec < 7200) return `${(sec / 60).toFixed(0)} min`;
  if (sec < 172800) return `${(sec / 3600).toFixed(1)} h`;
  if (sec < 3.15e7 * 2) return `${(sec / 86400).toFixed(0)} days`;
  return `${(sec / 3.15e7).toFixed(1)} years`;
}
const fmtN = n => Math.round(n).toLocaleString();
function syncMe() {
  $('#mydot').style.background = me.color; $('#lg-me').style.background = me.color;
  if (document.activeElement !== $('#myname')) $('#myname').value = me.name;
}
$('#myname').addEventListener('change', e => {
  const name = e.target.value.trim().slice(0, 18);
  me.name = name; localStorage.setItem('nt-city-name', name);
  send({ t: 'name', name });
});
$('#myname').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });

const loadsEl = $('#loads');
loadsEl.innerHTML = S.LOADS.map((l, k) => `<div class="load${l.watts === 50 ? ' contrast' : ''}"><div class="top"><span>${l.name}</span><b id="ld${k}">–</b></div><div class="note">${l.note}</div><div class="bar"><b id="lb${k}" style="width:0"></b></div></div>`).join('');

function panel() {
  const now = simNow(), h = hourOf(now);
  $('#clock').textContent = `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
  $('#daypart').textContent = h < 5 ? 'night 夜' : h < 11 ? 'morning 朝' : h < 17 ? 'day 昼' : h < 21 ? 'evening 夕' : 'night 夜';
  const all = T.bot.mj + T.people.mj;
  $('#v-bot').textContent = fmtJ(T.bot.mj); $('#s-bot').textContent = `${fmtN(T.bot.steps)} steps`;
  $('#v-ppl').textContent = fmtJ(T.people.mj); $('#s-ppl').textContent = `${fmtN(T.people.steps)} steps · ${online ? 'everyone on this page' : qs.has('solo') || location.protocol === 'file:' ? 'just you, offline' : 'connecting…'}`;
  $('#v-all').textContent = fmtJ(all); $('#s-all').textContent = `${(all / 3.6e6).toFixed(2)} Wh · ${fmtN(T.bot.steps + T.people.steps)} steps`;
  const pp = all ? Math.max(T.people.mj > 0 ? 1.5 : 0, T.people.mj / all * 100) : 0;
  $('#sp-bot').style.width = (100 - pp) + '%'; $('#sp-ppl').style.width = pp + '%';
  $('#my-steps').textContent = fmtN(T.me.steps); $('#my-j').textContent = fmtJ(T.me.mj); $('#my-shared').textContent = fmtN(T.me.shared);
  // loads
  const J = all / 1000;
  S.LOADS.forEach((l, k) => {
    let txt, frac;
    if (l.joules) { const pct = J / l.joules * 100; txt = `${pct < 10 ? pct.toFixed(1) : pct.toFixed(0)}% of a charge`; frac = Math.min(1, J / l.joules); }
    else { const sec = J / l.watts; txt = `runs ${fmtDur(sec)}`; frac = Math.min(1, Math.log10(1 + sec) / Math.log10(1 + 86400 * 365)); }
    $('#ld' + k).textContent = txt; $('#lb' + k).style.width = (frac * 100).toFixed(1) + '%';
  });
  // leaderboard
  const lb = $('#lb');
  if (!board.length && !(solo && T.me.mj)) lb.innerHTML = '<li class="empty" style="display:block">No one yet. Walk onto a tile patch.</li>';
  else {
    const rows = board.length ? board : [{ id: me.id, name: me.name || 'You', color: me.color, mj: T.me.mj }];
    lb.innerHTML = rows.slice(0, 5).map(r => `<li class="${r.id === me.id ? 'me' : ''}"><i style="background:${r.color}"></i><span>${esc(r.name)}</span><b>${fmtJ(r.mj)}</b></li>`).join('');
  }
  drawChart(h);
  syncMe();
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function drawChart(hNow) {
  const c = $('#chart'), r = c.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
  if (c.width !== Math.round(r.width * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); }
  const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, r.width, r.height);
  const mx = Math.max(1, ...T.hourBot.map((b, i) => b + T.hourPeople[i]));
  const bw = r.width / 24;
  for (let i = 0; i < 24; i++) {
    const hb = T.hourBot[i] / mx * (r.height - 14), hp = T.hourPeople[i] / mx * (r.height - 14);
    const x = i * bw + 1.5, w = bw - 3;
    g.fillStyle = i === Math.floor(hNow) ? '#1D2D4A' : '#AEB6C4'; g.fillRect(x, r.height - hb, w, hb);
    if (hp > 0) { g.fillStyle = '#C73E2B'; g.fillRect(x, r.height - hb - Math.max(2, hp), w, Math.max(2, hp)); }
  }
  g.fillStyle = '#545F75'; g.font = '10px ' + FONT; g.textAlign = 'right'; g.fillText(fmtJ(mx) + ' / h', r.width, 10);
}

// ---- host controls -----------------------------------------------------------------------
function markSpeed() { document.querySelectorAll('[data-speed]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.speed === clock.speed)); }
if (HOST) {
  $('#hostcard').hidden = false;
  document.querySelectorAll('[data-speed]').forEach(b => b.onclick = () => {
    const speed = +b.dataset.speed;
    if (online) send({ t: 'speed', speed });
    else { const t = simNow(); clock = { simAnchor: t, realAnchor: serverNow(), speed }; markSpeed(); }
  });
  let armed = 0;
  $('#b-reset').onclick = e => {
    if (Date.now() - armed > 3000) { armed = Date.now(); e.target.textContent = 'Press again to reset'; setTimeout(() => (e.target.textContent = 'Reset day'), 3000); return; }
    armed = 0; e.target.textContent = 'Reset day';
    if (online) send({ t: 'reset' });
    else handle({ t: 'reset', clock: { simAnchor: 6 * 3600, realAnchor: Date.now(), speed: S.SPEED_DEFAULT } });
  };
  markSpeed();
}
if (SCREEN) {
  const url = qs.get('public') || location.origin + '/';
  $('#qr').src = '/qr.svg?u=' + encodeURIComponent(url);
  $('#joinurl').textContent = url.replace(/^https?:\/\//, '');
  hint(false);
}

// ---- go ----------------------------------------------------------------------------------
drawStatic();
syncMe();
addEventListener('resize', resize);
resize();
catchUp();
connect();
if (solo) setStatus(qs.has('solo') || location.protocol === 'file:' ? 'Offline: just you' : 'Connecting…', false);
setInterval(panel, 250); panel();
requestAnimationFrame(frame);
// test hooks
window.cityTest = { W, T, me, get bots() { return bots; }, simNow, routeTo, cam };
