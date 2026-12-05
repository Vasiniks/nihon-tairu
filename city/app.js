// nihon-tairu city sim: the close-up street, people, tiles, and the link to the server.
import * as S from './sim.js';

const $ = s => document.querySelector(s);
const qs = new URLSearchParams(location.search);
const SCREEN = qs.has('screen'), HOST = SCREEN || qs.has('host');
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (SCREEN) document.body.classList.add('screen');
const W = S.buildWorld();
const TAU = Math.PI * 2;

// ---- clock: walkers move in real (server) time; the sim clock sets the time of day ------------
let clock = { simAnchor: 7.5 * 3600, realAnchor: Date.now(), speed: S.SPEED_DEFAULT }, offset = 0;
const nowMs = () => Date.now() + offset;
const simAt = sec => clock.simAnchor + (sec * 1000 - clock.realAnchor) / 1000 * clock.speed;
const realOfSim = sim => clock.realAnchor / 1000 + (sim - clock.simAnchor) / clock.speed;
const hourOf = t => (((t % S.DAY) + S.DAY) % S.DAY) / 3600;
let seed = 20261205, bots = new S.Bots(W, seed, simAt);

// ---- totals ----------------------------------------------------------------------------------
const T = { bot: { steps: 0, mj: 0 }, people: { steps: 0, mj: 0 }, me: { steps: 0, mj: 0, shared: 0 },
  hourBot: new Array(24).fill(0), hourPeople: new Array(24).fill(0), day: null, last: null };
let online = false;
const recent = [];
const addPower = (ms, mj) => recent.push([ms, mj]);
function powerW(ms) { while (recent.length && recent[0][0] < ms - 4000) recent.shift(); let s = 0; for (const r of recent) s += r[1]; return s / 4000; }
function setClock(c) { clock = c; bots.clear(); T.last = null; markSpeed(); }
function catchUp(tr) {
  T.day = Math.floor(simAt(tr) / S.DAY);
  const a = Math.max(realOfSim(T.day * S.DAY), tr - 1800), ph = new Array(24).fill(0);
  T.bot = bots.totals(a, tr, ph); T.hourBot = ph; T.last = tr;
}

// ---- tiles -----------------------------------------------------------------------------------
const lit = new Map(), lastPress = new Map(), heat = new Map();
function press(q, r, color, by, ms) {
  const k = q + ',' + r;
  lit.set(k, { t: ms, color }); lastPress.set(k, { t: ms, by }); heat.set(k, (heat.get(k) || 0) + 1);
}
function advance(ms) {
  const tr = ms / 1000;
  if (T.last == null || tr < T.last || tr - T.last > 5 || Math.floor(simAt(tr) / S.DAY) !== T.day) { catchUp(tr); return; }
  const e = Math.floor(tr / S.EPOCH);
  for (let ep = e - 1; ep <= e; ep++) for (let i = 0; i < S.BOT_MAX; i++) {
    const t = bots.trip(i, ep);
    if (!t || t.end <= T.last || t.start >= tr) continue;
    bots.steps(t, Math.max(0, (T.last - t.start) * t.v), Math.min(t.path.len, (tr - t.start) * t.v), (x, y, mj, k, s) => {
      T.bot.steps++; T.bot.mj += mj;
      T.hourBot[Math.floor(hourOf(simAt(t.start + s / t.v)))] += mj;
      const [q, r] = S.hexAt(x, y); press(q, r, null, 'b', ms); addPower(ms, mj);
    });
  }
  T.last = tr;
  if (Math.random() < 0.01) bots.prune(tr);
}

// ---- me --------------------------------------------------------------------------------------
const me = { id: localStorage.getItem('nt-city-pid'), name: localStorage.getItem('nt-city-name') || '', color: '#C73E2B',
  x: 22 + Math.random() * 40, y: 1.4 + Math.random() * 3.6, hx: 1, hy: 0, route: [], acc: 0, foot: 0, keys: new Set(), moved: false, sent: 0 };
const WALK = 2.2; // m/s, a brisk walk
const WALKABLE = [...W.sidewalk, ...W.dundasWalks, W.zebraDundas, W.zebraSpadina, W.platform, { x: 98.6, y: 16.2, w: 7, h: 2.4 }];
const walkable = (x, y) => WALKABLE.some(r => S.inRect(r, x, y));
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
function nearestNode(x, y) {
  let best = 0, bd = Infinity;
  for (const n of W.nodes) { const d = Math.hypot(n.x - x, n.y - y); if (d < bd && (d < 1 || lineWalkable(x, y, n.x, n.y))) { bd = d; best = n.id; } }
  return best;
}
function routeTo(tx, ty) {
  const t = walkable(tx, ty) ? [tx, ty] : nearestWalkable(tx, ty);
  if (lineWalkable(me.x, me.y, t[0], t[1])) me.route = [t];
  else { const p = S.makePath(W, nearestNode(me.x, me.y), nearestNode(t[0], t[1])); me.route = p ? [...p.pts.map(n => [n.x, n.y]), t] : [t]; }
  hideHint();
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
  const [q, r] = S.hexAt(fx, fy), k = q + ',' + r, prev = lastPress.get(k);
  // someone else pressed this exact tile a moment ago: it's already down, so it counts once
  if (prev && prev.by !== 'me' && ms - prev.t < S.LOCKOUT_MS) { T.me.shared++; lit.set(k, { t: ms, color: '#8A93A6' }); return; }
  const mj = S.stepMJ(Math.random());
  T.me.steps++; T.me.mj += mj; press(q, r, me.color, 'me', ms);
  if (online) send({ t: 'step', cell: k, mj: Math.round(mj * 10) / 10 });
  else { T.people.steps++; T.people.mj += mj; T.hourPeople[Math.floor(hourOf(simAt(ms / 1000)))] += mj; addPower(ms, mj); }
}

// ---- network ---------------------------------------------------------------------------------
let ws = null, others = new Map(), board = [], onlineCount = 0, pingTimer = null, lastPeopleMJ = null;
const send = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
function connect() {
  if (qs.has('solo') || location.protocol === 'file:') return;
  const url = qs.get('relay') || (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  try { ws = new WebSocket(url); } catch { return; }
  ws.onopen = () => { send({ t: 'hello', name: me.name, color: '', pid: me.id }); clearInterval(pingTimer); ping(); pingTimer = setInterval(ping, 5000); };
  ws.onmessage = ev => { try { handle(JSON.parse(ev.data)); } catch (err) { console.warn(err); } };
  ws.onclose = () => { online = false; setTimeout(connect, 3000); };
}
const ping = () => send({ t: 'ping', c: Date.now() });
function handle(m) {
  const ms = nowMs();
  if (m.t === 'welcome') {
    online = true; me.id = m.id; localStorage.setItem('nt-city-pid', m.id);
    me.name = m.name; me.color = m.color; syncMe();
    if (m.seed !== seed) { seed = m.seed; bots = new S.Bots(W, seed, simAt); }
    offset = m.now - Date.now(); setClock(m.clock);
    if (typeof m.steps === 'number') { T.me.steps = m.steps; T.me.mj = m.mj || 0; }
    lastPeopleMJ = null;
  } else if (m.t === 'pong') {
    const rtt = Date.now() - m.c, off = m.now - (m.c + rtt / 2);
    offset = Math.abs(off - offset) > 2000 ? off : offset * 0.7 + off * 0.3;
  } else if (m.t === 'clock') setClock(m.clock);
  else if (m.t === 'reset') {
    T.me = { steps: 0, mj: 0, shared: 0 }; T.people = { steps: 0, mj: 0 }; T.hourPeople.fill(0);
    lit.clear(); lastPress.clear(); heat.clear(); lastPeopleMJ = null; setClock(m.clock);
  } else if (m.t === 'state') {
    onlineCount = m.online;
    if (lastPeopleMJ != null && m.people.mj > lastPeopleMJ) {
      const d = m.people.mj - lastPeopleMJ;
      T.hourPeople[Math.floor(hourOf(simAt(ms / 1000)))] += d; addPower(ms, d);
    }
    lastPeopleMJ = m.people.mj; T.people = m.people; board = m.board;
    const seen = new Set();
    for (const [id, name, color, x, y] of m.players) {
      if (id === me.id) continue;
      seen.add(id);
      const o = others.get(id);
      if (o) { const h = Math.hypot(x - o.tx, y - o.ty); if (h > 0.02) { o.hx = (x - o.tx) / h; o.hy = (y - o.ty) / h; } o.tx = x; o.ty = y; o.name = name; o.color = color; }
      else others.set(id, { id, name, color, x, y, tx: x, ty: y, hx: 1, hy: 0 });
    }
    for (const id of others.keys()) if (!seen.has(id)) others.delete(id);
  } else if (m.t === 'steps') {
    for (const [key, color, id] of m.list) { if (id === me.id) continue; const [q, r] = key.split(',').map(Number); if (Number.isFinite(q) && Number.isFinite(r)) press(q, r, color, id, ms); }
  }
}

// ---- camera ----------------------------------------------------------------------------------
// Landscape: the street runs left to right. Portrait phones: it runs top to bottom.
const cv = $('#map'), ctx = cv.getContext('2d');
let DPR = 1, CW = 0, CH = 0, SB = 0;
const cam = { x: 40, y: 2.8, s: 50, s0: 50, rot: false, follow: false, ready: false };
const cx0 = () => (CW - SB) / 2;
function resize() {
  DPR = Math.min(2, devicePixelRatio || 1);
  CW = innerWidth; CH = innerHeight;
  SB = matchMedia('(min-width: 901px)').matches ? $('#kiroku').offsetWidth : 0;
  cv.width = Math.round(CW * DPR); cv.height = Math.round(CH * DPR);
  cam.rot = CH > CW * 1.15;
  cam.s0 = (cam.rot ? CW : CH) / 18; // about 15 m across the street: tiles are clearly visible
  if (!cam.ready) { cam.s = cam.s0; cam.x = me.x; cam.y = 2.6; cam.ready = true; }
  clampCam();
}
const halfAlong = () => (cam.rot ? CH : CW - SB) / 2 / cam.s, halfAcross = () => (cam.rot ? CW : CH) / 2 / cam.s;
function clampCam() {
  cam.s = Math.max(cam.s0 * 0.5, Math.min(cam.s0 * 2.6, cam.s));
  const ha = halfAlong(), hc = halfAcross();
  cam.x = ha * 2 > S.L + 16 ? S.L / 2 : Math.max(-8 + ha, Math.min(S.L + 8 - ha, cam.x));
  cam.y = hc * 2 > W.Y1 - W.Y0 ? (W.Y0 + W.Y1) / 2 : Math.max(W.Y0 + hc, Math.min(W.Y1 - hc, cam.y));
}
function applyCam() {
  const s = cam.s * DPR, cx = cx0() * DPR, cy = CH / 2 * DPR;
  if (cam.rot) ctx.setTransform(0, s, -s, 0, cx + s * cam.y, cy - s * cam.x);
  else ctx.setTransform(s, 0, 0, s, cx - s * cam.x, cy - s * cam.y);
}
const toScreen = (x, y) => cam.rot ? [cx0() - cam.s * (y - cam.y), CH / 2 + cam.s * (x - cam.x)] : [cx0() + cam.s * (x - cam.x), CH / 2 + cam.s * (y - cam.y)];
const toWorld = (px, py) => cam.rot ? [cam.x + (py - CH / 2) / cam.s, cam.y - (px - cx0()) / cam.s] : [cam.x + (px - cx0()) / cam.s, cam.y + (py - CH / 2) / cam.s];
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
  if (dragged <= 6 && pts.size === 0) { const [wx, wy] = toWorld(e.clientX, e.clientY); routeTo(wx, wy); }
});
cv.addEventListener('pointercancel', e => { pts.delete(e.pointerId); pinch = null; });
cv.addEventListener('wheel', e => {
  e.preventDefault();
  if (e.ctrlKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
  else { cam.x += (cam.rot ? e.deltaY : e.deltaY + e.deltaX) / cam.s * 0.6; clampCam(); setFollow(false); }
}, { passive: false });
cv.addEventListener('pointerleave', () => { tip.style.opacity = 0; });
const KEYS = { ArrowLeft: 'l', a: 'l', A: 'l', ArrowRight: 'r', d: 'r', D: 'r', ArrowUp: 'u', w: 'u', W: 'u', ArrowDown: 'd', s: 'd', S: 'd' };
addEventListener('keydown', e => { if (e.target.tagName === 'INPUT') return; const k = KEYS[e.key]; if (k) { me.keys.add(k); e.preventDefault(); hideHint(); } });
addEventListener('keyup', e => { const k = KEYS[e.key]; if (k) me.keys.delete(k); });
addEventListener('blur', () => me.keys.clear());

function setFollow(on) { cam.follow = on; $('#b-me').setAttribute('aria-pressed', on); }
$('#b-me').onclick = () => setFollow(!cam.follow);
$('#b-in').onclick = () => zoomAt(1.4, cx0(), CH / 2);
$('#b-out').onclick = () => zoomAt(1 / 1.4, cx0(), CH / 2);
let heatOn = false;
$('#b-heat').onclick = () => { heatOn = !heatOn; $('#b-heat').setAttribute('aria-pressed', heatOn); };
$('#b-rec').onclick = () => { const open = !$('#kiroku').classList.contains('open'); $('#kiroku').classList.toggle('open', open); $('#b-rec').setAttribute('aria-pressed', open); };
let hintOn = true;
function hideHint() { if (hintOn) { hintOn = false; const h = $('#hint'); if (h) { h.style.opacity = 0; setTimeout(() => h.remove(), 600); } } }
const tip = $('#tip');
function hover(px, py) {
  const [wx, wy] = toWorld(px, py);
  if (!S.onTiles(W, wx, wy)) { tip.style.opacity = 0; return; }
  const [q, r] = S.hexAt(wx, wy), n = heat.get(q + ',' + r) || 0;
  tip.innerHTML = `Tile ${q},${r}<br>${n} ${n === 1 ? 'press' : 'presses'} since you opened this`;
  tip.style.left = px + 14 + 'px'; tip.style.top = py + 14 + 'px'; tip.style.opacity = 1;
}

// ---- drawing ---------------------------------------------------------------------------------
const C = {
  ground: '#D6CEBD', road: '#A2A5AA', roadEdge: '#8E9197', paint: '#F2EFE6', yellow: '#E8B23A',
  bike: '#A9B99D', curb: '#CDC6B6', median: '#BDB8AC', rail: '#6E6C67', tie: '#9C968A',
  platform: '#DAD3C2', tenji: '#F0B416', tileFace: '#EEE9DD', grout: '#CFC5AF',
  roofs: ['#CEC4B1', '#C4B9A4', '#D5CCBA', '#BDB29C', '#D1C2A8'], parapet: '#A69A83',
  awnings: ['#C73E2B', '#2E4A7A', '#3F8F68', '#C98A2A'],
  coats: ['#2F3A52', '#4A4F5C', '#6B6357', '#3E4A3F', '#5E4B47', '#7C7F86', '#283041', '#8A7F6E'],
  cars: ['#EDEBE4', '#B9BCC0', '#2A2D33', '#2E4A7A', '#8F3B2B', '#D7D3C8'],
  ink: '#1D2D4A',
};
// one repeat of the hex paving, mapped to exact metres with the pattern's transform
let pattern = null;
function makePattern() {
  const tw = 200, th = Math.round(tw * 3 * S.HR / S.HEX);
  const c = document.createElement('canvas'); c.width = tw; c.height = th;
  const g = c.getContext('2d');
  g.fillStyle = C.grout; g.fillRect(0, 0, tw, th);
  g.setTransform(tw / S.HEX, 0, 0, th / (3 * S.HR), 0, 0);
  for (const [x, y] of [[0, 0], [S.HEX, 0], [S.HEX / 2, 1.5 * S.HR], [-S.HEX / 2, 1.5 * S.HR], [S.HEX * 1.5, 1.5 * S.HR], [0, 3 * S.HR], [S.HEX, 3 * S.HR]]) {
    hexPath(g, x, y, S.HR * 0.9); g.fillStyle = C.tileFace; g.fill();
    hexPath(g, x, y, S.HR * 0.9); g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 0.012; g.stroke();
  }
  pattern = ctx.createPattern(c, 'repeat');
  pattern.setTransform(new DOMMatrix([S.HEX / tw, 0, 0, 3 * S.HR / th, 0, 0]));
}
function hexPath(g, cx, cy, R) {
  g.beginPath();
  for (let k = 0; k < 6; k++) { const a = Math.PI / 3 * k - Math.PI / 6; const x = cx + R * Math.cos(a), y = cy + R * Math.sin(a); k ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.closePath();
}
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
const DELA = '"Dela","Hiragino Sans","Yu Gothic",sans-serif';
const GOTHIC = '"BIZ UDPGothic","Hiragino Sans","Yu Gothic UI","Noto Sans JP",system-ui,sans-serif';
const nightness = h => h < 5 ? 1 : h < 7 ? 1 - (h - 5) / 2 : h < 18.5 ? 0 : h < 20.5 ? (h - 18.5) / 2 : 1;

let lastFrame = performance.now();
function frame(perf) {
  const dt = Math.min(0.1, (perf - lastFrame) / 1000); lastFrame = perf;
  const ms = nowMs(), tr = ms / 1000, simT = simAt(tr), act = S.activity(simT), night = nightness(hourOf(simT));
  advance(ms);
  moveMe(dt, ms);
  if (online && me.moved && perf - me.sent > 100) { send({ t: 'pos', x: Math.round(me.x * 100) / 100, y: Math.round(me.y * 100) / 100 }); me.sent = perf; me.moved = false; }
  if (cam.follow) { cam.x += (me.x - cam.x) * Math.min(1, dt * 4); cam.y += (me.y - cam.y) * Math.min(1, dt * 4); clampCam(); }

  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = C.ground; ctx.fillRect(0, 0, cv.width, cv.height);
  applyCam();
  const c1 = toWorld(0, 0), c2 = toWorld(CW, CH);
  const vx0 = Math.min(c1[0], c2[0]) - 3, vx1 = Math.max(c1[0], c2[0]) + 3, vy0 = Math.min(c1[1], c2[1]) - 3, vy1 = Math.max(c1[1], c2[1]) + 3;
  const pxm = cam.s * DPR;

  // road, bike lane, curb, median
  ctx.fillStyle = C.road; ctx.fillRect(W.road.x, W.road.y, W.road.w, W.road.h); ctx.fillRect(W.dundas.x, W.dundas.y, W.dundas.w, W.dundas.h);
  ctx.fillStyle = C.bike; ctx.fillRect(W.bike.x, W.bike.y, W.bike.w, W.bike.h);
  ctx.fillStyle = C.paint; ctx.fillRect(W.bike.x, 9.15, W.bike.w, 0.12);
  for (let x = Math.ceil(vx0 / 9) * 9; x < vx1; x += 9) if (x < 79 || x > 104) ctx.fillRect(x, 12.74, 3, 0.12);
  for (let x = Math.ceil(vx0 / 30) * 30 + 12; x < vx1; x += 30) if (x < 76 || x > 106) bikeGlyph(x, 8.0);
  ctx.fillStyle = C.yellow; ctx.fillRect(88.8, W.Y0 - 2, 0.12, -W.Y0 + 2.3); ctx.fillRect(89.1, W.Y0 - 2, 0.12, -W.Y0 + 2.3);
  ctx.fillStyle = C.paint; ctx.fillRect(89.3, -0.25, 8.7, 0.35);
  ctx.fillStyle = C.curb; ctx.fillRect(W.curb.x, W.curb.y, W.curb.w, W.curb.h);
  ctx.fillStyle = C.roadEdge; ctx.fillRect(W.curb.x, W.curb.y + W.curb.h - 0.05, W.curb.w, 0.05);
  ctx.fillStyle = C.median; ctx.fillRect(W.median.x, W.median.y, W.median.w, W.median.h);
  for (const ty of W.tracks) {
    if (pxm > 14) { ctx.fillStyle = C.tie; for (let x = Math.ceil(vx0 / 0.75) * 0.75; x < vx1; x += 0.75) ctx.fillRect(x, ty - 1.1, 0.24, 2.2); }
    ctx.fillStyle = C.rail; ctx.fillRect(vx0, ty - 0.76, vx1 - vx0, 0.08); ctx.fillRect(vx0, ty + 0.68, vx1 - vx0, 0.08);
  }
  const P = W.platform;
  ctx.fillStyle = C.platform; ctx.fillRect(P.x, P.y, P.w, P.h);
  ctx.fillStyle = C.tenji; ctx.fillRect(P.x, P.y + P.h - 0.32, P.w, 0.3);
  ctx.fillStyle = 'rgba(46,74,122,.25)'; ctx.fillRect(116, P.y + 0.15, 7, 0.9); ctx.strokeStyle = 'rgba(46,74,122,.7)'; ctx.lineWidth = 0.05; ctx.strokeRect(116, P.y + 0.15, 7, 0.9);
  ctx.fillStyle = C.paint;
  for (let x = 80.4; x < 98; x += 1.1) ctx.fillRect(x, W.zebraDundas.y, 0.55, W.zebraDundas.h);
  for (let y = 7.1; y < 16.2; y += 1.1) ctx.fillRect(W.zebraSpadina.x, y, W.zebraSpadina.w, 0.55);

  // sidewalk: hex StepTiles
  if (!pattern) makePattern();
  ctx.fillStyle = pattern;
  for (const r of W.tiled) ctx.fillRect(r.x, r.y, r.w, r.h);
  for (const t of W.trees) if (t.x > vx0 - 4 && t.x < vx1 + 4) {
    ctx.fillStyle = '#7B6E5B'; ctx.fillRect(t.x - 0.75, t.y - 0.75, 1.5, 1.5);
    ctx.strokeStyle = '#5E5444'; ctx.lineWidth = 0.04;
    for (let k = -0.5; k <= 0.5; k += 0.25) { ctx.beginPath(); ctx.moveTo(t.x + k, t.y - 0.7); ctx.lineTo(t.x + k, t.y + 0.7); ctx.stroke(); }
  }

  // which tiles get pressed most, and tiles pressed in the last second
  if (heatOn) {
    let mx = 1; for (const v of heat.values()) mx = Math.max(mx, v);
    for (const [k, n] of heat) {
      const [q, r] = k.split(',').map(Number), [hx, hy] = S.hexCenter(q, r);
      if (hx < vx0 || hx > vx1 || hy < vy0 || hy > vy1) continue;
      const t = Math.sqrt(n / mx);
      ctx.globalAlpha = 0.25 + 0.7 * t; ctx.fillStyle = t > 0.6 ? '#C73E2B' : t > 0.3 ? '#D9822B' : '#F0B416';
      hexPath(ctx, hx, hy, S.HR * 0.9); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  drawLit(ms, vx0, vx1, vy0, vy1, 1);

  for (const s of W.shops) if (s.x + s.w > vx0 && s.x < vx1) drawShop(s, pxm);

  S.cars(tr, act, (x, y, r) => { if (x > vx0 - 5 && x < vx1 + 5) drawCar(x, y, C.cars[Math.floor(r * C.cars.length)]); });
  const f1 = S.streetcar(tr); if (f1 != null) drawStreetcar(f1 - 30, W.tracks[0], 1);
  const f2 = S.streetcar(tr + 47); if (f2 != null) drawStreetcar(S.L - f2, W.tracks[1], -1);

  // walkers: simulated people see-through, players solid
  const e = Math.floor(tr / S.EPOCH);
  for (let ep = e - 1; ep <= e; ep++) for (let i = 0; i < S.BOT_MAX; i++) {
    const t = bots.trip(i, ep);
    if (!t || tr < t.start || tr > t.end) continue;
    const s = (tr - t.start) * t.v, [x, y, dx, dy] = S.pointAt(t.path, s, t.lane);
    if (x < vx0 || x > vx1 || y < vy0 || y > vy1) continue;
    const fade = Math.min(1, (tr - t.start) / 1.2, (t.end - tr) / 1.2);
    person(x, y, dx, dy, C.coats[Math.floor(t.coat * C.coats.length)], 0.5 * fade, t.size, false, s);
  }
  for (const o of others.values()) {
    o.x += (o.tx - o.x) * Math.min(1, dt * 8); o.y += (o.ty - o.y) * Math.min(1, dt * 8);
    person(o.x, o.y, o.hx, o.hy, o.color, 1, 1.1, true, o.x + o.y);
  }
  if (me.route.length) {
    ctx.strokeStyle = me.color; ctx.globalAlpha = 0.6; ctx.lineWidth = 0.06; ctx.setLineDash([0.25, 0.25]);
    ctx.beginPath(); ctx.moveTo(me.x, me.y); for (const [x, y] of me.route) ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    const [tx, ty] = me.route[me.route.length - 1]; ctx.lineWidth = 0.06; ctx.beginPath(); ctx.arc(tx, ty, 0.3, 0, TAU); ctx.stroke();
  }
  ctx.strokeStyle = me.color; ctx.lineWidth = 0.05; ctx.beginPath(); ctx.arc(me.x, me.y, 0.48, 0, TAU); ctx.stroke();
  person(me.x, me.y, me.hx, me.hy, me.color, 1, 1.15, true, me.x + me.y);

  for (const t of W.trees) if (t.x > vx0 - 4 && t.x < vx1 + 4) canopy(t);
  for (const l of W.lamps) { ctx.fillStyle = '#3D4250'; ctx.beginPath(); ctx.arc(l.x, l.y, 0.14, 0, TAU); ctx.fill(); }

  // night: darken, then lamps, shop windows and pressed tiles glow
  if (night > 0) {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = `rgba(12,18,36,${0.62 * night})`; ctx.fillRect(0, 0, cv.width, cv.height); applyCam();
    ctx.globalCompositeOperation = 'lighter';
    for (const l of W.lamps) if (l.x > vx0 - 8 && l.x < vx1 + 8) {
      const g = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, 7); g.addColorStop(0, `rgba(255,205,140,${0.32 * night})`); g.addColorStop(1, 'rgba(255,205,140,0)');
      ctx.fillStyle = g; ctx.fillRect(l.x - 7, l.y - 7, 14, 14);
    }
    for (const s of W.shops) if (s.x + s.w > vx0 && s.x < vx1 && s.k % 3 !== 1) {
      const g = ctx.createLinearGradient(0, 0, 0, 2.6); g.addColorStop(0, `rgba(255,190,110,${0.22 * night})`); g.addColorStop(1, 'rgba(255,190,110,0)');
      ctx.fillStyle = g; ctx.fillRect(s.x + 0.6, 0, s.w - 1.2, 2.6);
    }
    drawLit(ms, vx0, vx1, vy0, vy1, night);
    ctx.globalCompositeOperation = 'source-over';
  }

  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  streetSign();
  for (const o of others.values()) nameTag(o.x, o.y, o.name, o.color);
  nameTag(me.x, me.y, (me.name || 'You') + ' · あなた', me.color);
  requestAnimationFrame(frame);
}
function drawLit(ms, vx0, vx1, vy0, vy1, k) {
  for (const [key, c] of lit) {
    const age = ms - c.t;
    if (age > 1100) { lit.delete(key); continue; }
    const [q, r] = key.split(',').map(Number), [hx, hy] = S.hexCenter(q, r);
    if (hx < vx0 || hx > vx1 || hy < vy0 || hy > vy1) continue;
    const a = 1 - age / 1100;
    ctx.globalAlpha = a * a * (c.color ? 0.95 : 0.8) * k;
    ctx.fillStyle = c.color || C.tenji;
    hexPath(ctx, hx, hy, S.HR * 0.9); ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function person(x, y, hx, hy, coat, alpha, size, solid, phase) {
  const a = Math.atan2(hy, hx), sw = RM ? 0 : Math.sin(phase * 4.4) * 0.05;
  ctx.globalAlpha = alpha;
  if (solid) { ctx.fillStyle = 'rgba(20,24,32,.18)'; ctx.beginPath(); ctx.ellipse(x + 0.08, y + 0.1, 0.2 * size, 0.3 * size, a, 0, TAU); ctx.fill(); }
  ctx.fillStyle = coat; ctx.beginPath(); ctx.ellipse(x, y, (0.15 + sw) * size, 0.26 * size, a, 0, TAU); ctx.fill();
  if (solid) { ctx.strokeStyle = '#FBFAF6'; ctx.lineWidth = 0.045; ctx.stroke(); }
  ctx.fillStyle = '#26211E';
  ctx.beginPath(); ctx.arc(x + hx * 0.03, y + hy * 0.03, 0.105 * size, 0, TAU); ctx.fill();
  ctx.globalAlpha = 1;
}
function drawShop(s, pxm) {
  const r = s.roof;
  ctx.fillStyle = C.roofs[Math.floor(r * C.roofs.length)]; ctx.fillRect(s.x, -s.depth, s.w, s.depth);
  ctx.strokeStyle = C.parapet; ctx.lineWidth = 0.22; ctx.strokeRect(s.x + 0.11, -s.depth + 0.11, s.w - 0.22, s.depth - 0.22);
  ctx.fillStyle = '#E4DED2'; ctx.fillRect(s.x + s.w * (0.2 + r * 0.4), -s.depth * 0.62, 1.3, 0.9);
  ctx.strokeStyle = '#B5AA95'; ctx.lineWidth = 0.05; ctx.strokeRect(s.x + s.w * (0.2 + r * 0.4), -s.depth * 0.62, 1.3, 0.9);
  ctx.fillStyle = '#8E8473'; ctx.fillRect(s.x, -0.12, s.w, 0.12);
  ctx.fillStyle = '#4E4337'; ctx.fillRect(s.door - 0.5, -0.32, 1, 0.32);
  if (s.awning >= 0) {
    ctx.fillStyle = C.awnings[s.awning]; ctx.fillRect(s.x + 0.35, -0.2, s.w - 0.7, 1.15);
    ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(s.x + 0.35, 0.85, s.w - 0.7, 0.1);
    if (pxm > 10) {
      const mid = s.x + s.w / 2;
      if (cam.rot) {
        // phone: the awning runs down the screen, so the sign is set vertically (縦書き), English in the next column
        const ch = [...s.sign[1]], step = 0.62;
        ch.forEach((c, i) => uprightText(c, mid - (ch.length - 1) * step / 2 + i * step, 0.3, 0.52, '#FBFAF6', DELA));
        worldText(s.sign[0].toUpperCase(), mid, 0.8, 0.2, 'rgba(251,250,246,.85)', GOTHIC);
      } else {
        worldText(s.sign[1], mid, 0.24, 0.5, '#FBFAF6', DELA);
        worldText(s.sign[0].toUpperCase(), mid, 0.7, 0.22, 'rgba(251,250,246,.85)', GOTHIC);
      }
    }
  }
}
function drawCar(x, y, col) {
  const L = 4.5, w = 1.85;
  ctx.fillStyle = 'rgba(20,24,32,.2)'; ctx.beginPath(); ctx.roundRect(x - L / 2 + 0.18, y - w / 2 + 0.22, L, w, 0.45); ctx.fill();
  ctx.fillStyle = col; ctx.beginPath(); ctx.roundRect(x - L / 2, y - w / 2, L, w, 0.45); ctx.fill();
  ctx.fillStyle = 'rgba(30,38,52,.78)'; ctx.fillRect(x + 0.55, y - w / 2 + 0.2, 0.85, w - 0.4); ctx.fillRect(x - 1.75, y - w / 2 + 0.25, 0.55, w - 0.5);
  ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(x - 1.1, y - w / 2 + 0.25, 1.6, w - 0.5);
}
function drawStreetcar(x0, y, dir) {
  const len = 30, w = 2.6;
  ctx.fillStyle = 'rgba(20,24,32,.22)'; ctx.fillRect(x0 + 0.2, y - w / 2 + 0.25, len, w);
  ctx.fillStyle = '#C73E2B'; ctx.beginPath(); ctx.roundRect(x0, y - w / 2, len, w, 0.9); ctx.fill();
  ctx.fillStyle = '#A8321F'; ctx.fillRect(x0 + 1.2, y - 0.45, len - 2.4, 0.9);
  ctx.fillStyle = '#2A2D33'; for (const k of [10, 20]) ctx.fillRect(x0 + k - 0.15, y - w / 2, 0.3, w);
  ctx.fillStyle = 'rgba(243,238,228,.9)'; for (let k = 1.5; k < len - 1.5; k += 2.2) { ctx.fillRect(x0 + k, y - w / 2 + 0.12, 1.4, 0.22); ctx.fillRect(x0 + k, y + w / 2 - 0.34, 1.4, 0.22); }
  ctx.fillStyle = '#1F2430'; ctx.fillRect(dir > 0 ? x0 + len - 0.7 : x0 + 0.1, y - w / 2 + 0.3, 0.6, w - 0.6);
}
function bikeGlyph(x, y) {
  ctx.strokeStyle = C.paint; ctx.lineWidth = 0.09;
  ctx.beginPath(); ctx.arc(x - 0.55, y, 0.35, 0, TAU); ctx.stroke(); ctx.beginPath(); ctx.arc(x + 0.55, y, 0.35, 0, TAU); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x - 0.55, y); ctx.lineTo(x, y - 0.45); ctx.lineTo(x + 0.55, y); ctx.moveTo(x, y - 0.45); ctx.lineTo(x - 0.2, y); ctx.stroke();
}
function canopy(t) {
  ctx.globalAlpha = 0.4; ctx.fillStyle = '#5F7E4E';
  ctx.beginPath(); ctx.arc(t.x, t.y, t.r, 0, TAU); ctx.fill();
  ctx.globalAlpha = 0.28; ctx.fillStyle = '#7C9A63';
  for (let k = 0; k < 5; k++) { const a = k * 1.256 + t.x, d = t.r * 0.45; ctx.beginPath(); ctx.arc(t.x + Math.cos(a) * d, t.y + Math.sin(a) * d, t.r * 0.42, 0, TAU); ctx.fill(); }
  ctx.globalAlpha = 1;
}
function streetSign() {
  const [sx, sy] = toScreen(79.2, 7.2);
  if (sx < -200 || sx > CW + 20 || sy < -60 || sy > CH + 20) return;
  const w = 150, h = 40;
  ctx.fillStyle = '#2E4A7A'; ctx.fillRect(sx, sy, w, h);
  ctx.fillStyle = '#FBFAF6'; ctx.fillRect(sx, sy + h / 2 - 0.5, w, 1);
  [['SPADINA AV', '士巴丹拿道'], ['DUNDAS ST W', '登打士街']].forEach(([en, zh], i) => {
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.font = `700 11px ${GOTHIC}`; ctx.fillText(en, sx + 7, sy + 10.5 + i * 20);
    ctx.textAlign = 'right'; ctx.font = `12px ${DELA}`; ctx.fillText(zh, sx + w - 6, sy + 10.5 + i * 20);
  });
}
function nameTag(x, y, text, color) {
  const [sx, sy] = toScreen(x, y);
  if (sx < -80 || sx > CW + 80 || sy < -40 || sy > CH + 40) return;
  ctx.font = `700 11.5px ${GOTHIC}`;
  const w = ctx.measureText(text).width + 14, ty = sy - 0.5 * cam.s - 24;
  ctx.fillStyle = '#FBFAF6'; ctx.fillRect(sx - w / 2, ty, w, 18);
  ctx.fillStyle = color; ctx.fillRect(sx - w / 2, ty, 4, 18);
  ctx.strokeStyle = 'rgba(29,45,74,.25)'; ctx.lineWidth = 1; ctx.strokeRect(sx - w / 2 + 0.5, ty + 0.5, w - 1, 17);
  ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, sx + 2, ty + 9.5);
}

// ---- readings and the sidebar ----------------------------------------------------------------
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
function syncMe() {
  $('#swatch').style.background = me.color; $('#k-me').style.background = me.color;
  if (document.activeElement !== $('#myname')) $('#myname').value = me.name;
}
$('#myname').addEventListener('change', e => { me.name = e.target.value.trim().slice(0, 18); localStorage.setItem('nt-city-name', me.name); send({ t: 'name', name: me.name }); });
$('#myname').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
$('#loads').innerHTML = S.LOADS.map((l, k) => `<div class="load${l.contrast ? ' contrast' : ''}"><div class="top"><span><i>${l.ja}</i>${l.name}</span><b id="ld${k}">–</b></div><div class="note">${l.note}</div><div class="meter"><b id="lm${k}" style="width:0"></b></div></div>`).join('');

function panel() {
  const ms = nowMs(), h = hourOf(simAt(ms / 1000));
  $('#clock').textContent = `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
  $('#daypart').textContent = h < 5 ? '夜' : h < 11 ? '朝' : h < 17 ? '昼' : h < 20 ? '夕' : '夜';
  const live = $('#live');
  if (online) { live.textContent = `● ${onlineCount}人`; live.classList.remove('off'); live.title = `${onlineCount} people on this page`; }
  else { live.textContent = qs.has('solo') ? '● 一人' : '● 接続中'; live.classList.add('off'); }
  $('#v-bot').textContent = fmtJ(T.bot.mj); $('#v-ppl').textContent = fmtJ(T.people.mj); $('#v-me').textContent = fmtJ(T.me.mj);
  $('#v-now').textContent = fmtW(powerW(ms));
  $('#my-steps').textContent = fmtN(T.me.steps); $('#my-j').textContent = fmtJ(T.me.mj); $('#my-shared').textContent = fmtN(T.me.shared);
  const J = (T.bot.mj + T.people.mj) / 1000;
  S.LOADS.forEach((l, k) => {
    let txt, frac;
    if (l.joules) { const p = J / l.joules * 100; txt = `${p < 1 ? p.toFixed(2) : p.toFixed(1)}% of a charge`; frac = Math.min(1, J / l.joules); }
    else { const sec = J / l.watts; txt = fmtDur(sec); frac = Math.min(1, Math.log10(1 + sec) / Math.log10(1 + 3.15e7)); }
    $('#ld' + k).textContent = txt; $('#lm' + k).style.width = (frac * 100).toFixed(1) + '%';
  });
  const rows = board.length ? board : T.me.mj ? [{ id: me.id, name: me.name || 'You', color: me.color, mj: T.me.mj }] : [];
  $('#lb').innerHTML = rows.length ? rows.slice(0, 5).map(r => `<li class="${r.id === me.id ? 'me' : ''}"><i style="background:${r.color}"></i><span>${esc(r.name)}</span><b>${fmtJ(r.mj)}</b></li>`).join('')
    : '<li class="empty">No one yet. Walk on the tiles.</li>';
  drawChart(h);
  syncMe();
}
function drawChart(hNow) {
  const c = $('#chart'), r = c.getBoundingClientRect(); if (!r.width) return;
  const d = Math.min(2, devicePixelRatio || 1);
  if (c.width !== Math.round(r.width * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); }
  const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, r.width, r.height);
  const mx = Math.max(1, ...T.hourBot.map((b, i) => b + T.hourPeople[i])), bw = r.width / 24, H = r.height - 12;
  for (let i = 0; i < 24; i++) {
    const hb = T.hourBot[i] / mx * H, hp = T.hourPeople[i] / mx * H, x = i * bw + 1;
    g.fillStyle = i === Math.floor(hNow) ? '#1D2D4A' : '#B9B2A2'; g.fillRect(x, r.height - hb, bw - 2, hb);
    if (hp > 0) { g.fillStyle = '#C73E2B'; g.fillRect(x, r.height - hb - Math.max(2, hp), bw - 2, Math.max(2, hp)); }
  }
  g.fillStyle = '#55607A'; g.font = `10px ${GOTHIC}`; g.textAlign = 'right'; g.fillText(`${fmtJ(mx)} / h`, r.width, 9);
}

// ---- host controls and the booth screen --------------------------------------------------------
function markSpeed() { document.querySelectorAll('[data-speed]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.speed === clock.speed)); }
if (HOST) {
  $('#hostsec').hidden = false;
  document.querySelectorAll('[data-speed]').forEach(b => b.onclick = () => {
    const speed = +b.dataset.speed;
    if (online) send({ t: 'speed', speed }); else setClock({ simAnchor: simAt(nowMs() / 1000), realAnchor: nowMs(), speed });
  });
  let armed = 0;
  $('#b-reset').onclick = e => {
    if (Date.now() - armed > 3000) { armed = Date.now(); e.target.textContent = 'Press again'; setTimeout(() => (e.target.textContent = 'Reset day'), 3000); return; }
    armed = 0; e.target.textContent = 'Reset day';
    if (online) send({ t: 'reset' }); else handle({ t: 'reset', clock: { simAnchor: 6 * 3600, realAnchor: nowMs(), speed: S.SPEED_DEFAULT } });
  };
}
if (SCREEN) {
  const url = qs.get('public') || location.origin + '/';
  $('#qr').src = '/qr.svg?u=' + encodeURIComponent(url);
  $('#joinurl').textContent = url.replace(/^https?:\/\//, '');
  hideHint();
}

// ---- go --------------------------------------------------------------------------------------
syncMe();
addEventListener('resize', resize);
resize();
connect();
setInterval(panel, 250); panel();
requestAnimationFrame(frame);
window.cityTest = { W, T, me, cam, routeTo, setClock, get clock() { return clock; }, get bots() { return bots; }, simAt, nowMs };
