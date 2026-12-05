// nihon-tairu city: tiny multiplayer relay.
// Serves the city/ folder, relays players over /ws, keeps the shared sim clock,
// people totals and a leaderboard. Run: node server.mjs  (PORT env, default 8770;
// CITY_DATA env sets the state folder, default ./data, so a test copy can't touch the live state)
// hello {watch:true} (the booth screen) watches only: it gets every broadcast but is not a player.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8770;
const DATA_DIR = process.env.CITY_DATA ? path.resolve(process.env.CITY_DATA) : path.join(ROOT, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const HOST_KEY = process.env.CITY_HOST_KEY || ''; // set it to require {key} on speed and reset

const PALETTE = ['#C73E2B', '#2E4A7A', '#3F8F68', '#2C8C9C', '#6E4A8E', '#B5495B', '#6C6A2D', '#8F3B2B'];
const BLOCK = ['fuck', 'shit', 'bitch', 'cunt', 'dick', 'cock', 'pussy', 'asshole', 'bastard', 'slut', 'whore', 'nigg', 'fag', 'retard', 'twat', 'wank'];

// ---------- state ----------
let seed = 20261205;
let clock = newClock();
let people = { steps: 0, mj: 0 };
const players = new Map(); // id -> {id,name,color,x,y,steps,mj,online,lastSeen}
let autoN = 0;
let paletteN = 0;
let stepQueue = [];

function newClock(speed = 1) {
  return { simAnchor: 11 * 3600, realAnchor: Date.now(), speed };
}
function simNow(t = Date.now()) {
  return clock.simAnchor + ((t - clock.realAnchor) / 1000) * clock.speed;
}
function setSpeed(speed) {
  const now = Date.now();
  clock = { simAnchor: simNow(now), realAnchor: now, speed };
}

// default names: a Kensington-Chinatown side street and a number, e.g. "Baldwin 07"
const STREETS = ['Baldwin', 'Huron', 'Cecil', 'Augusta', 'Nassau', 'Grange', 'Phoebe', 'Kensington'];
const AUTO_RE = new RegExp(`^(?:${STREETS.join('|')}|Spadina Walker) (\\d+)$`); // old saves used "Spadina Walker NN"
function autoName() {
  autoN += 1;
  return `${STREETS[(autoN - 1) % STREETS.length]} ${String(autoN).padStart(2, '0')}`;
}
function cleanName(raw) {
  if (typeof raw !== 'string') return autoName();
  const n = raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 18).trim();
  if (!n) return autoName();
  const low = n.toLowerCase().replace(/[^a-z]/g, '');
  if (BLOCK.some((w) => low.includes(w))) return autoName();
  return n;
}
function cleanColor(c) {
  if (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)) return c;
  return PALETTE[paletteN++ % PALETTE.length];
}
function newId() {
  let id;
  do id = crypto.randomBytes(4).toString('base64url').slice(0, 6);
  while (players.has(id));
  return id;
}
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

// ---------- persistence ----------
function load() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (Number.isInteger(s.seed)) seed = s.seed;
    if (s.clock && Number.isFinite(s.clock.simAnchor)) clock = s.clock;
    if (s.people) people = { steps: num(s.people.steps), mj: num(s.people.mj) };
    for (const p of s.players || []) {
      players.set(p.id, { id: p.id, name: p.name, color: p.color, x: 0, y: 0, steps: num(p.steps), mj: num(p.mj), online: false, lastSeen: 0 });
      const m = AUTO_RE.exec(p.name || '');
      if (m) autoN = Math.max(autoN, Number(m[1]));
    }
    console.log(`loaded ${STATE_FILE}: ${players.size} players, ${people.steps} steps, ${people.mj.toFixed(1)} mJ`);
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('state load failed:', e.message);
  }
}
function save() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const out = {
      seed, clock, people,
      players: [...players.values()].map(({ id, name, color, steps, mj }) => ({ id, name, color, steps, mj })),
    };
    fs.writeFileSync(STATE_FILE + '.tmp', JSON.stringify(out));
    fs.renameSync(STATE_FILE + '.tmp', STATE_FILE);
  } catch (e) {
    console.warn('state save failed:', e.message);
  }
}

// ---------- HTTP ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8', '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2',
};
const BLOCKED_DIRS = new Set(['node_modules', 'data']);

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400).end(); return; }
  const p = url.pathname;
  if (p === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
    res.end('ok');
    return;
  }
  if (p === '/qr.svg') {
    const u = url.searchParams.get('u') || '';
    if (!u || u.length > 1000) { res.writeHead(400).end('missing u'); return; }
    try {
      const svg = await QRCode.toString(u, { type: 'svg', margin: 1, color: { dark: '#1D2D4A', light: '#ffffff' } });
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
      res.end(svg);
    } catch (e) {
      res.writeHead(500).end('qr failed');
    }
    return;
  }
  if (p === '/api/state') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ seed, clock, now: Date.now(), people, board: board(), online: onlineCount() }));
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  let rel;
  try { rel = decodeURIComponent(p); } catch { res.writeHead(400).end(); return; }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(ROOT, '.' + rel);
  const relToRoot = path.relative(ROOT, file);
  const first = relToRoot.split(path.sep)[0];
  if (relToRoot.startsWith('..') || path.isAbsolute(relToRoot) || BLOCKED_DIRS.has(first) || relToRoot.includes('\0')) {
    res.writeHead(403).end('forbidden');
    return;
  }
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!type) { res.writeHead(404).end('not found'); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found'); return; }
    const h = { 'Content-Type': type, 'Cache-Control': 'no-cache' };
    if (type.startsWith('application/json')) h['Access-Control-Allow-Origin'] = '*';
    res.writeHead(200, h);
    res.end(req.method === 'HEAD' ? undefined : buf);
  });
});

// ---------- WebSocket ----------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function broadcast(obj) {
  const s = JSON.stringify(obj);
  for (const ws of wss.clients) if (ws.readyState === 1) ws.send(s);
}
function onlineCount() {
  let n = 0;
  for (const p of players.values()) if (p.online) n++;
  return n;
}
function board() {
  return [...players.values()]
    .filter((p) => p.mj > 0)
    .sort((a, b) => b.mj - a.mj)
    .slice(0, 5)
    .map(({ id, name, color, mj, steps }) => ({ id, name, color, mj: Math.round(mj * 10) / 10, steps }));
}

wss.on('connection', (ws, req) => {
  const ip = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  let me = null; // player object once hello'd
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });

  ws.on('message', (data) => {
    let m;
    try { m = JSON.parse(data.toString()); } catch { return; }
    if (!m || typeof m.t !== 'string') return;

    if (m.t === 'ping') { send(ws, { t: 'pong', c: m.c, now: Date.now() }); return; }

    if (m.t === 'hello') {
      if (me) { // second hello on the same socket: detach from the previous player
        me.conns = Math.max(0, (me.conns || 1) - 1);
        if (me.conns === 0) me.online = false;
        me = null;
      }
      if (m.watch === true) { // the booth: no player record, not counted; still gets state, steps and clock
        ws.watch = true;
        send(ws, { t: 'welcome', watch: true, seed, clock, now: Date.now(), people });
        console.log(`${new Date().toLocaleTimeString()} watch from ${ip}  online=${onlineCount()}`);
        return;
      }
      ws.watch = false;
      const known = typeof m.pid === 'string' && players.get(m.pid);
      if (known) {
        me = known;
        if (m.name !== undefined && typeof m.name === 'string' && m.name.trim()) me.name = cleanName(m.name);
        if (typeof m.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(m.color)) me.color = m.color;
      } else {
        me = { id: newId(), name: cleanName(m.name), color: cleanColor(m.color), x: 0, y: 0, steps: 0, mj: 0, online: true, lastSeen: Date.now() };
        players.set(me.id, me);
      }
      me.online = true;
      me.conns = (me.conns || 0) + 1;
      me.lastSeen = Date.now();
      send(ws, { t: 'welcome', id: me.id, seed, clock, now: Date.now(), name: me.name, color: me.color, people, steps: me.steps, mj: me.mj });
      console.log(`${new Date().toLocaleTimeString()} join  ${me.id} "${me.name}" ${known ? '(resumed) ' : ''}from ${ip}  online=${onlineCount()}`);
      return;
    }

    // host controls: with CITY_HOST_KEY set they need m.key to match it; without it (local dev) anyone may
    if ((m.t === 'speed' || m.t === 'reset') && HOST_KEY && m.key !== HOST_KEY) return;
    if (m.t === 'speed') {
      setSpeed(Math.min(900, Math.max(1, num(m.speed, 60))));
      broadcast({ t: 'clock', clock });
      console.log(`speed -> ${clock.speed}`);
      return;
    }
    if (m.t === 'reset') {
      clock = newClock();
      people = { steps: 0, mj: 0 };
      stepQueue = [];
      for (const [id, p] of players) {
        if (!p.online) players.delete(id);
        else { p.steps = 0; p.mj = 0; }
      }
      broadcast({ t: 'reset', clock, seed });
      save();
      console.log('reset');
      return;
    }

    if (!me) return; // watchers and sockets that never said hello: pos, step and name are ignored
    me.lastSeen = Date.now();
    if (m.t === 'pos') {
      me.x = num(m.x, me.x);
      me.y = num(m.y, me.y);
    } else if (m.t === 'step') {
      const mj = Math.min(200, Math.max(0, num(m.mj)));
      const cell = String(m.cell ?? '').slice(0, 40);
      me.steps += 1;
      me.mj += mj;
      people.steps += 1;
      people.mj += mj;
      stepQueue.push([cell, me.color, me.id]);
    } else if (m.t === 'name') {
      me.name = cleanName(m.name);
    }
  });

  ws.on('close', () => {
    if (!me) { if (ws.watch) console.log(`${new Date().toLocaleTimeString()} unwatch ${ip}`); return; }
    me.conns = Math.max(0, (me.conns || 1) - 1);
    if (me.conns === 0) me.online = false;
    me.lastSeen = Date.now();
    console.log(`${new Date().toLocaleTimeString()} leave ${me.id} "${me.name}"  online=${onlineCount()}`);
  });
  ws.on('error', () => {});
});

// 10 Hz state + step relay
setInterval(() => {
  if (wss.clients.size === 0) { stepQueue = []; return; }
  const list = [];
  for (const p of players.values()) if (p.online) list.push([p.id, p.name, p.color, Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]);
  broadcast({ t: 'state', now: Date.now(), players: list, people: { steps: people.steps, mj: Math.round(people.mj * 10) / 10 }, board: board(), online: list.length });
  if (stepQueue.length) {
    broadcast({ t: 'steps', list: stepQueue });
    stepQueue = [];
  }
}, 100);

// heartbeat: drop sockets that stop answering (phones locking, tunnel half-closes)
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    try { ws.ping(); } catch {}
  }
}, 10000);

setInterval(save, 15000);
function shutdown() {
  save();
  console.log('saved, bye');
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

load();
server.listen(PORT, '0.0.0.0', () => {
  console.log(`nihon-tairu city server  seed=${seed}  speed=${clock.speed}`);
  console.log(`  local:  http://localhost:${PORT}/   (booth screen: http://localhost:${PORT}/?screen=1)`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`  LAN:    http://${a.address}:${PORT}/`);
  }
  console.log(`  ws:     ws://localhost:${PORT}/ws`);
});
