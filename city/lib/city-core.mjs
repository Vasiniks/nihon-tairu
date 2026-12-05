// nihon-tairu city: the realtime protocol, independent of transport and store.
// The same wire protocol as server.mjs (hello/pos/step/name/ping/speed/reset in;
// welcome/pong/state/steps/clock/reset out; hello {watch:true} = booth screen, not a player),
// but shared state lives in a store (lib/store.mjs) so several server instances
// (Vercel Function instances) all see the same players, presses, totals, board and clock.
//
// Each instance keeps its own sockets in memory and runs a 100 ms tick:
//   - one store round trip (store.sync) writes this instance's buffered updates and returns
//     the merged snapshot (live players from every instance, totals, top-5 board, new steps,
//     clock, seed, reset counter, online count)
//   - then broadcasts state (and steps, clock, reset when they changed) to its own sockets.
// Hellos are answered from the store in that same round trip, so a returning pid gets its
// name, colour and totals back no matter which instance it lands on.
import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';

export const SEED = 20261205;
export const START_SIM = 11 * 3600; // 11:00 (locked to daytime)
export const SPEED_DEFAULT = 1; // real time
export const PALETTE = ['#C73E2B', '#2E4A7A', '#3F8F68', '#2C8C9C', '#6E4A8E', '#B5495B', '#6C6A2D', '#8F3B2B'];
// default names: a Kensington-Chinatown side street and a number, e.g. "Baldwin 07"
export const STREETS = ['Baldwin', 'Huron', 'Cecil', 'Augusta', 'Nassau', 'Grange', 'Phoebe', 'Kensington'];
const BLOCK = ['fuck', 'shit', 'bitch', 'cunt', 'dick', 'cock', 'pussy', 'asshole', 'bastard', 'slut', 'whore', 'nigg', 'fag', 'retard', 'twat', 'wank'];

export const LIVE_TTL_MS = 10000; // a player not refreshed for this long is dropped (dead instance)
export const LEAVE_GRACE_MS = 5000; // after a close, keep the player listed this long (client reconnects in 3 s)
export const HEARTBEAT_MS = 3000; // each instance refreshes its idle players this often
export const RECENT_MAX = 300; // recent steps kept in the store for instances that are catching up

export const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
export const clampMJ = (v) => Math.min(200, Math.max(0, num(v)));
export const clampSpeed = (v) => Math.min(600, Math.max(1, num(v, SPEED_DEFAULT)));
const round = (v, d) => Math.round(v * d) / d;

export function autoNameFor(n) {
  return `${STREETS[(n - 1) % STREETS.length]} ${String(n).padStart(2, '0')}`;
}
// A player's chosen name, or null when the store should hand out the next street name.
export function cleanName(raw) {
  if (typeof raw !== 'string') return null;
  const n = raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 18).trim();
  if (!n) return null;
  const low = n.toLowerCase().replace(/[^a-z]/g, '');
  if (BLOCK.some((w) => low.includes(w))) return null;
  return n;
}
// A valid #rrggbb, or '' when the store should hand out the next palette colour.
export const cleanColor = (c) => (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c : '');
export const cleanCell = (c) => String(c ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 40);
export const isPid = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{4,16}$/.test(s);
export const newId = () => crypto.randomBytes(6).toString('base64url').slice(0, 6);
const fmt = (v) => String(round(v, 100));

// The protocol messages, built from a store snapshot.
export const clockOf = (s) => ({ simAnchor: s.clock.simAnchor, realAnchor: s.clock.realAnchor, speed: s.clock.speed });
export const peopleOf = (s) => ({ steps: s.people.steps, mj: round(s.people.mj, 10) });
export const boardOf = (s) => s.board.map((b) => ({ id: b.id, name: b.name, color: b.color, mj: round(b.mj, 10), steps: b.steps }));
export function welcomeMsg(s, w) {
  return { t: 'welcome', id: w.id, seed: s.seed, clock: clockOf(s), now: Date.now(), name: w.name, color: w.color, people: peopleOf(s), steps: w.steps, mj: w.mj };
}
export const watchWelcomeMsg = (s) => ({ t: 'welcome', watch: true, seed: s.seed, clock: clockOf(s), now: Date.now(), people: peopleOf(s) });
export function stateMsg(s, overlay) {
  const players = s.players.map(([id, name, color, x, y]) => {
    const o = overlay && overlay.get(id);
    return o && o.conns > 0 ? [id, name, color, round(o.x, 100), round(o.y, 100)] : [id, name, color, x, y];
  });
  return { t: 'state', now: Date.now(), players, people: peopleOf(s), board: boardOf(s), online: s.online };
}
export const resetMsg = (s) => ({ t: 'reset', clock: clockOf(s), seed: s.seed });
export const clockMsg = (s) => ({ t: 'clock', clock: clockOf(s) });

// GET /api/state shape, read straight from the store (one store round trip).
export async function publicState(store) {
  const s = await store.sync({ now: Date.now(), inst: 'api', lastSeq: 'none', ops: [] });
  return { seed: s.seed, clock: clockOf(s), now: Date.now(), people: peopleOf(s), board: boardOf(s), online: s.online };
}

const envMs = (name, d) => { const v = Number(process.env[name]); return Number.isFinite(v) && v >= 50 ? v : d; };

/**
 * An http.Server with a WebSocketServer attached that speaks the city protocol.
 * Upgrades are accepted on any path (on Vercel the function is mounted at /api/ws).
 * Options: store (MemoryStore | RedisStore), instanceId,
 *   tickMs (100): state broadcast rate to this instance's sockets,
 *   syncMs (CITY_SYNC_MS env or 100): store round trips while anything is moving,
 *   idleSyncMs (CITY_IDLE_SYNC_MS env or 500): store round trips while nothing changes,
 *   syncTimeoutMs (4000), onRequest(req, res) for plain HTTP requests, log (console.log-like or false).
 */
export function createCityServer({
  store, instanceId, tickMs = 100, syncMs = envMs('CITY_SYNC_MS', 100), idleSyncMs = envMs('CITY_IDLE_SYNC_MS', 500),
  syncTimeoutMs = 4000, onRequest, log,
} = {}) {
  if (!store) throw new Error('createCityServer needs a store');
  const inst = instanceId || `${process.env.VERCEL_REGION || 'local'}-${crypto.randomBytes(3).toString('hex')}`;
  const say = log === false ? () => {} : (log || ((...a) => console.log(new Date().toISOString().slice(11, 19), `[${inst}]`, ...a)));

  const server = http.createServer(onRequest || ((req, res) => {
    res.writeHead(426, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    res.end('nihon-tairu city: connect here with a WebSocket\n');
  }));
  const wss = new WebSocketServer({ server, maxPayload: 64 * 1024 });

  const local = new Map(); // pid -> { id, name, color, x, y, conns, dirty } for players connected to THIS instance
  const helloWait = new Map(); // request number -> ws, answered after the next sync
  const watchWait = new Set(); // watchers waiting for the first snapshot
  let ops = []; // buffered store ops: arrays of strings, joined into lines by the store
  let snap = null; // latest store snapshot
  let lastSeq = 'new'; // store step cursor; 'new' = skip the backlog
  let reqN = 0;
  let inFlight = false;
  let lastSync = 0, lastBeat = 0, lastActive = 0, lastVer = null, failures = 0;
  let tickTimer = null, pingTimer = null;
  const stats = { syncs: 0, failures: 0, inst };

  const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };
  const broadcast = (obj) => {
    const s = JSON.stringify(obj);
    for (const ws of wss.clients) if (ws.readyState === 1) ws.send(s);
  };

  function start() {
    if (!tickTimer) { tickTimer = setInterval(tick, tickMs); tickTimer.unref?.(); }
    if (!pingTimer) {
      // heartbeat: drop sockets that stop answering (phones locking, proxies half-closing)
      pingTimer = setInterval(() => {
        for (const ws of wss.clients) {
          if (!ws.alive) { ws.terminate(); continue; }
          ws.alive = false;
          try { ws.ping(); } catch {}
        }
      }, 10000);
      pingTimer.unref?.();
    }
  }
  function stop() {
    clearInterval(tickTimer); clearInterval(pingTimer);
    tickTimer = pingTimer = null;
    snap = null; lastSeq = 'new'; lastVer = null; // a later restart starts fresh, without replaying old steps
  }
  server.on('close', stop);

  // a socket stops being this player: when it was the last one here, tell the store
  function detach(ws) {
    const p = ws.pid && local.get(ws.pid);
    ws.pid = null;
    if (!p) return;
    p.conns = Math.max(0, p.conns - 1);
    if (p.conns === 0) { local.delete(p.id); ops.push(['G', p.id]); }
  }

  wss.on('connection', (ws, req) => {
    const ip = req.headers['x-real-ip'] || req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    ws.alive = true;
    ws.pid = null;
    ws.watch = false;
    ws.on('pong', () => { ws.alive = true; });
    start();

    ws.on('message', (data) => {
      let m;
      try { m = JSON.parse(data.toString()); } catch { return; }
      if (!m || typeof m.t !== 'string') return;

      if (m.t === 'ping') { send(ws, { t: 'pong', c: m.c, now: Date.now() }); return; }

      if (m.t === 'hello') {
        detach(ws); // a second hello on the same socket replaces the first
        for (const [k, w] of helloWait) if (w === ws) helloWait.delete(k);
        if (m.watch === true) { // the booth: no player record, not counted; still gets state, steps and clock
          ws.watch = true;
          if (snap) send(ws, watchWelcomeMsg(snap)); else watchWait.add(ws);
          say(`watch from ${ip}`);
          return;
        }
        ws.watch = false;
        watchWait.delete(ws);
        const id = isPid(m.pid) ? m.pid : newId(); // a valid unknown pid is adopted, so a wiped store keeps ids
        let mode = 'k', name = ''; // k = keep the stored name (new players get a street name)
        if (typeof m.name === 'string' && m.name.trim()) {
          const c = cleanName(m.name);
          if (c === null) mode = 'a'; else { mode = 's'; name = c; }
        }
        const r = String(++reqN);
        helloWait.set(r, ws);
        ops.push(['H', r, id, mode, name, cleanColor(m.color)]);
        ws.hello = { id, ip };
        return;
      }

      // host controls (no auth: demo)
      if (m.t === 'speed') { ops.push(['V', String(clampSpeed(m.speed))]); say(`speed -> ${clampSpeed(m.speed)}`); return; }
      if (m.t === 'reset') { ops.push(['R']); say('reset'); return; }

      const me = ws.pid && local.get(ws.pid);
      if (!me) return; // watchers and sockets without a welcome: pos, step and name are ignored
      if (m.t === 'pos') {
        me.x = num(m.x, me.x);
        me.y = num(m.y, me.y);
        me.dirty = true;
      } else if (m.t === 'step') {
        ops.push(['S', me.id, cleanCell(m.cell), String(round(clampMJ(m.mj), 1000))]);
      } else if (m.t === 'name') {
        const c = cleanName(m.name);
        ops.push(c === null ? ['N', me.id, 'a', ''] : ['N', me.id, 's', c]);
      }
    });

    ws.on('close', () => {
      watchWait.delete(ws);
      for (const [k, w] of helloWait) if (w === ws) helloWait.delete(k);
      const id = ws.pid;
      detach(ws);
      if (id) say(`leave ${id}`); else if (ws.watch) say(`unwatch ${ip}`);
      if (wss.clients.size === 0) tick(); // flush the leave now: this instance may be frozen soon
    });
    ws.on('error', () => {});
  });

  async function tick() {
    if (inFlight) return;
    const now = Date.now();
    // nobody here and nothing left to flush: stop ticking (no store traffic while idle)
    if (wss.clients.size === 0 && ops.length === 0 && local.size === 0 && helloWait.size === 0) { stop(); return; }
    // When to sync: at once for hellos (welcome waits on it) and the heartbeat; every syncMs while
    // anything moves or changes here or elsewhere (seen via the store's version); else every idleSyncMs.
    // Between syncs, state still goes out every tick, with this instance's own players' fresh positions.
    const hasOps = ops.length > 0;
    let moved = false;
    for (const p of local.values()) if (p.conns > 0 && p.dirty) { moved = true; break; }
    const beat = local.size > 0 && now - lastBeat >= HEARTBEAT_MS;
    const busy = hasOps || moved || now - lastActive < 3000;
    const due = !snap || beat || ops.some((o) => o[0] === 'H') || now - lastSync >= (busy ? syncMs : idleSyncMs) - 5;
    if (!due) { if (snap) broadcast(stateMsg(snap, local)); return; }

    // positions: moved players every sync; everyone together every HEARTBEAT_MS
    const pos = [];
    for (const p of local.values()) if (p.conns > 0 && (p.dirty || beat)) pos.push(p);
    const batch = ops;
    ops = [];
    const wasDirty = pos.map((p) => p.dirty);
    const posOps = pos.map((p) => { p.dirty = false; return ['P', p.id, fmt(p.x), fmt(p.y)]; });
    if (beat) lastBeat = now;
    if (hasOps || moved) lastActive = now;
    inFlight = true;
    let s;
    try {
      let timer;
      s = await Promise.race([
        store.sync({ now, inst, lastSeq, ops: batch.concat(posOps) }),
        new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('store sync timed out')), syncTimeoutMs); }),
      ]).finally(() => clearTimeout(timer));
    } catch (e) {
      inFlight = false;
      ops = batch.concat(ops); // retry next tick (hellos must not be lost, or the client waits forever)
      pos.forEach((p, i) => { if (wasDirty[i]) p.dirty = true; });
      lastBeat = 0;
      stats.failures++;
      if (failures++ % 50 === 0) say('store sync failed:', e.message);
      return;
    }
    inFlight = false;
    failures = 0;
    stats.syncs++;
    lastSync = now;
    apply(s);
  }

  function apply(s) {
    const prev = snap;
    snap = s;
    lastSeq = s.seq;
    if (lastVer !== null && s.ver !== lastVer) lastActive = Date.now();
    lastVer = s.ver;
    // clock and reset changes, from this instance or any other
    if (prev) {
      if (s.resetN !== prev.resetN) broadcast(resetMsg(s));
      else if (s.clock.simAnchor !== prev.clock.simAnchor || s.clock.realAnchor !== prev.clock.realAnchor || s.clock.speed !== prev.clock.speed) broadcast(clockMsg(s));
    }
    // answer hellos (a hello whose socket closed or re-helloed meanwhile leaves the store a live
    // entry nobody here refreshes: release it, unless another socket here holds that player)
    const orphans = [];
    for (const w of s.welcomes) {
      const ws = helloWait.get(w.req);
      helloWait.delete(w.req);
      if (!ws || ws.readyState !== 1) { orphans.push(w.id); continue; }
      let p = local.get(w.id);
      if (!p) { p = { id: w.id, name: w.name, color: w.color, x: w.x, y: w.y, conns: 0, dirty: false }; local.set(w.id, p); }
      p.name = w.name; p.color = w.color; p.conns++;
      ws.pid = w.id;
      send(ws, welcomeMsg(s, w));
      say(`join ${w.id} "${w.name}"${w.known ? ' (resumed)' : ''} from ${ws.hello ? ws.hello.ip : '?'} online=${s.online}`);
    }
    for (const id of orphans) if (!local.has(id)) ops.push(['G', id]);
    for (const ws of watchWait) send(ws, watchWelcomeMsg(s));
    watchWait.clear();
    // keep local names/colours in step with the store (renames, street names)
    for (const [id, name, color] of s.players) {
      const p = local.get(id);
      if (p) { p.name = name; p.color = color; }
    }
    broadcast(stateMsg(s, local));
    if (s.steps.length) broadcast({ t: 'steps', list: s.steps });
  }

  server.city = { inst, wss, store, stats, tick, get snapshot() { return snap; } };
  return server;
}
