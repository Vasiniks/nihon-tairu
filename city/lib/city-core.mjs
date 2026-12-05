// nihon-tairu city: the realtime protocol, independent of transport and store.
// The same wire protocol as server.mjs (hello/pos/step/name/ping/speed/reset in;
// welcome/pong/state/steps/clock/reset out; hello {watch:true} = booth screen, not a player),
// but shared state lives in a store (lib/store.mjs) so several server instances
// (Vercel Function instances) all see the same players, presses, totals, board and clock.
//
// Each instance keeps its own sockets in memory and runs a 100 ms tick:
//   - now and then, one store round trip (store.sync) writes this instance's buffered updates and
//     returns the merged snapshot (live players from every instance, totals, top-5 board, new steps,
//     clock, seed, reset counter, online count). How often depends only on THIS instance: every
//     syncMs (250) while its own players move or press, idleSyncMs (1500) while they stand still,
//     watchSyncMs (2000) when it only holds booth screens; at once for a hello or a rotation.
//   - state goes to its own sockets only when it changed (at most once a tick), and at least once
//     a second as a liveness signal, also while the store is slow or failing; steps, clock and
//     reset go out when a sync brings them.
// Hellos are answered from the store in that same round trip, so a returning pid gets its
// name, colour and totals back no matter which instance it lands on.
// Host controls (speed, reset) need {key} equal to CITY_HOST_KEY. A socket is closed with code
// 4000 'rotate' after CITY_CONN_MAX_MS (285 s), once its steps are in the store, so the client
// reconnects before Vercel cuts the function at 300 s.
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
export const SPEED_MAX = 900; // the host UI's fastest button
export const clampSpeed = (v) => Math.min(SPEED_MAX, Math.max(1, num(v, SPEED_DEFAULT)));
export const clampPos = (v, d) => Math.min(250, Math.max(-50, num(v, d))); // metres, a margin around the map
export const CELL_RE = /^-?\d{1,3},-?\d{1,3}$/; // a tile key "q,r", as the client sends it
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

const STEP_RATE = 6 / 1000; // per-socket step token bucket: 6 a second...
const STEP_BURST = 10; // ...with a burst of 10; the excess is dropped silently (a walk is ~3/s)
const OPS_MAX = 2000; // queued store ops while the store is slow or down; oldest steps go first, never hellos
const STATE_BEAT_MS = 940; // an unchanged state still goes out about once a second (100 ms ticks)
const STATE_MIN_MS = 200; // and a changed one at most 5 times a second (clients ease others toward it)
const ROTATE_WAIT_MS = 10000; // a due rotation waits this long at most for its steps to land

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest();
// host controls need CITY_HOST_KEY set and sent as {key}; equal-length digests, compared in constant time
export function hostKeyOk(k) {
  const want = process.env.CITY_HOST_KEY;
  if (!want || typeof k !== 'string' || !k) return false;
  return crypto.timingSafeEqual(sha256(k), sha256(want));
}

/**
 * An http.Server with a WebSocketServer attached that speaks the city protocol.
 * Upgrades are accepted on any path (on Vercel the function is mounted at /api/ws).
 * Options: store (MemoryStore | RedisStore), instanceId,
 *   tickMs (100): the loop; state goes out at most once a tick, only when it changed (or ~1 s passed),
 *   syncMs (CITY_SYNC_MS env or 250): store round trips while THIS instance's players move or press,
 *   idleSyncMs (CITY_IDLE_SYNC_MS env or 1000): while its players stand still,
 *   watchSyncMs (CITY_WATCH_SYNC_MS env or 600; the booth is the main screen, so others' moves must stay smooth there): while it holds only watchers (booth screens),
 *   connMaxMs (CITY_CONN_MAX_MS env or 285000): a socket this old is closed with 4000 'rotate',
 *   syncTimeoutMs (4000), onRequest(req, res) for plain HTTP requests, log (console.log-like or false).
 */
export function createCityServer({
  store, instanceId, tickMs = 100, syncMs = envMs('CITY_SYNC_MS', 250), idleSyncMs = envMs('CITY_IDLE_SYNC_MS', 1000),
  watchSyncMs = envMs('CITY_WATCH_SYNC_MS', 600), connMaxMs = envMs('CITY_CONN_MAX_MS', 285000),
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
  let syncN = 0; // syncs started (rotations wait for one that started after they came due)
  let lastSync = 0, lastBeat = 0, failures = 0, retryAt = 0, wantNow = false;
  let lastStateKey = '', lastStateAt = 0, forceState = false;
  let hostDenyLogged = false, capLogged = 0;
  let tickTimer = null, pingTimer = null;
  const stats = { syncs: 0, failures: 0, timeouts: 0, states: 0, stepsDropped: 0, opsDropped: 0, rotated: 0, hostDenied: 0, inst };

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
    snap = null; lastSeq = 'new'; lastStateKey = ''; // a later restart starts fresh, without replaying old steps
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

  // keep the queue bounded while the store is slow or down: drop the oldest steps first, then
  // anything but hellos (a hello's socket waits for its welcome)
  function capOps() {
    if (ops.length <= OPS_MAX) return;
    let over = ops.length - (OPS_MAX - 100); // a little headroom, so this doesn't run on every step
    const before = ops.length;
    ops = ops.filter((o) => !(over > 0 && o[0] === 'S' && over-- > 0));
    if (over > 0) ops = ops.filter((o) => !(over > 0 && o[0] !== 'H' && over-- > 0));
    stats.opsDropped += before - ops.length;
    if (capLogged++ % 20 === 0) say(`store queue full: dropped ${before - ops.length} oldest ops (${ops.length} queued)`);
  }

  // per-socket step token bucket
  function stepAllowed(ws, now) {
    ws.tokens = Math.min(STEP_BURST, ws.tokens + (now - ws.tokensAt) * STEP_RATE);
    ws.tokensAt = now;
    if (ws.tokens < 1) return false;
    ws.tokens -= 1;
    return true;
  }

  // state to this instance's sockets: only when it changed (players, people, board, online), at
  // least every ~1 s even when it didn't, and at most every STATE_MIN_MS
  function pushState(now) {
    if (!snap || wss.clients.size === 0) return;
    if (now - lastStateAt < Math.max(tickMs, STATE_MIN_MS) - tickMs / 2) return; // a later tick sends it
    const m = stateMsg(snap, local);
    const key = JSON.stringify([m.players, m.people, m.board, m.online]);
    if (key === lastStateKey && !forceState && now - lastStateAt < STATE_BEAT_MS) return;
    lastStateKey = key; lastStateAt = now; forceState = false;
    stats.states++;
    broadcast(m);
  }

  function closeRotate(ws) {
    if (ws.readyState !== 1) return;
    stats.rotated++;
    try { ws.close(4000, 'rotate'); } catch {}
  }
  // Vercel ends a WebSocket function at 300 s: close sockets at connMaxMs with 4000 'rotate' (the
  // client reconnects at once), after a sync that started once they came due has landed, so the
  // steps they sent before are in the store. If the store is down, close anyway ROTATE_WAIT_MS later.
  function rotate(now) {
    for (const ws of wss.clients) {
      if (ws.readyState !== 1) continue;
      const age = now - ws.born;
      if (age < connMaxMs) continue;
      if (ws.rotateAfter === undefined) { ws.rotateAfter = syncN; wantNow = true; }
      else if (age >= connMaxMs + ROTATE_WAIT_MS) closeRotate(ws);
    }
  }

  wss.on('connection', (ws, req) => {
    const ip = req.headers['x-real-ip'] || req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    ws.alive = true;
    ws.pid = null;
    ws.watch = false;
    ws.born = Date.now();
    ws.tokens = STEP_BURST;
    ws.tokensAt = ws.born;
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
          if (snap) { send(ws, watchWelcomeMsg(snap)); forceState = true; } else watchWait.add(ws);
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
        capOps();
        ws.hello = { id, ip };
        return;
      }

      // host controls: only with the host key (CITY_HOST_KEY); otherwise ignored
      if (m.t === 'speed' || m.t === 'reset') {
        if (!hostKeyOk(m.key)) {
          stats.hostDenied++;
          if (!hostDenyLogged) {
            hostDenyLogged = true;
            say(`host control "${m.t}" ignored from ${ip}: ${process.env.CITY_HOST_KEY ? 'wrong or missing key' : 'CITY_HOST_KEY is not set'} (logged once)`);
          }
          return;
        }
        if (m.t === 'speed') { const sp = clampSpeed(m.speed); ops.push(['V', String(sp)]); say(`speed -> ${sp}`); }
        else { ops.push(['R']); say('reset'); }
        return;
      }

      const me = ws.pid && local.get(ws.pid);
      if (!me) return; // watchers and sockets without a welcome: pos, step and name are ignored
      if (m.t === 'pos') {
        me.x = clampPos(m.x, me.x);
        me.y = clampPos(m.y, me.y);
        me.dirty = true;
      } else if (m.t === 'step') {
        if (typeof m.cell !== 'string' || !CELL_RE.test(m.cell) || !stepAllowed(ws, Date.now())) { stats.stepsDropped++; return; }
        ops.push(['S', me.id, m.cell, String(round(clampMJ(m.mj), 1000))]);
        capOps();
      } else if (m.t === 'name') {
        const c = cleanName(m.name);
        ops.push(c === null ? ['N', me.id, 'a', ''] : ['N', me.id, 's', c]);
        capOps();
      }
    });

    ws.on('close', () => {
      watchWait.delete(ws);
      for (const [k, w] of helloWait) if (w === ws) helloWait.delete(k);
      const id = ws.pid;
      detach(ws);
      if (id) say(`leave ${id}`); else if (ws.watch) say(`unwatch ${ip}`);
      if (wss.clients.size === 0) { wantNow = true; tick(); } // flush the leave now: this instance may be frozen soon
    });
    ws.on('error', () => {});
  });

  // When to sync, from THIS instance's activity only (a change elsewhere doesn't speed it up):
  // at once for the first snapshot, a hello (its welcome waits), a rotation or the last leave;
  // the heartbeat every HEARTBEAT_MS (keeps this instance's players alive in the store);
  // every syncMs while its players move or press, idleSyncMs while they stand still,
  // watchSyncMs with only watchers; never before the failure backoff ends.
  function syncDue(now) {
    if (now < retryAt) return false;
    if (!snap || wantNow) return true;
    if (ops.some((o) => o[0] === 'H')) return true;
    if (local.size > 0 && now - lastBeat >= HEARTBEAT_MS) return true;
    let gap = local.size > 0 ? idleSyncMs : watchSyncMs;
    if (ops.length > 0) gap = syncMs;
    else for (const p of local.values()) if (p.conns > 0 && p.dirty) { gap = syncMs; break; }
    return now - lastSync >= gap - 5;
  }

  function tick() {
    const now = Date.now();
    // nobody here and nothing left to flush: stop ticking (no store traffic while idle)
    if (!inFlight && wss.clients.size === 0 && ops.length === 0 && local.size === 0 && helloWait.size === 0) { stop(); return; }
    rotate(now);
    const p = !inFlight && syncDue(now) ? sync(now) : undefined;
    // also while a sync is in flight or failing: this instance's own players keep moving
    pushState(now);
    return p;
  }

  async function sync(now) {
    const n = ++syncN;
    wantNow = false;
    // positions: moved players every sync; everyone together about every HEARTBEAT_MS
    // (riding along on a sync that happens anyway once 60% of it has passed)
    const beat = local.size > 0 && now - lastBeat >= HEARTBEAT_MS * 0.6;
    const pos = [];
    for (const p of local.values()) if (p.conns > 0 && (p.dirty || beat)) pos.push(p);
    const batch = ops;
    ops = [];
    const wasDirty = pos.map((p) => p.dirty);
    const posOps = pos.map((p) => { p.dirty = false; return ['P', p.id, fmt(p.x), fmt(p.y)]; });
    if (beat) lastBeat = now;
    inFlight = true;
    let s;
    try {
      let timer;
      s = await Promise.race([
        store.sync({ now, inst, lastSeq, ops: batch.concat(posOps) }),
        new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('store sync timed out'), { timeout: true })), syncTimeoutMs); }),
      ]).finally(() => clearTimeout(timer));
    } catch (e) {
      inFlight = false;
      // A timeout (or a connection lost mid-command, e.maybeRan) may still have run the script:
      // re-sending steps, renames, speed or reset would apply them twice, so only hellos (their
      // sockets wait for a welcome) and leaves (idempotent) go back; positions are re-sent below.
      // A definite error (rejected before running) re-queues everything.
      const maybeRan = !!(e && (e.timeout || e.maybeRan));
      const keep = maybeRan ? batch.filter((o) => o[0] === 'H' || o[0] === 'G') : batch;
      stats.opsDropped += batch.length - keep.length;
      ops = keep.concat(ops);
      capOps();
      pos.forEach((p, i) => { if (wasDirty[i]) p.dirty = true; });
      lastBeat = 0; // everyone's position (and liveness) again on the next sync
      failures++;
      stats.failures++;
      if (e && e.timeout) stats.timeouts++;
      retryAt = Date.now() + Math.min(2000, 100 * 2 ** Math.min(failures - 1, 5)); // 100 ms doubling to 2 s
      if (failures % 50 === 1) {
        say(`store sync failed (${failures} in a row${maybeRan ? `, may have run: dropped ${batch.length - keep.length} ops` : ''}):`, e && e.message);
      }
      return;
    }
    inFlight = false;
    failures = 0;
    retryAt = 0;
    stats.syncs++;
    lastSync = now;
    try { apply(s); } catch (e) { say('store snapshot not applied:', e && e.message); }
    // rotations that came due before this sync started: their steps are in the store now
    for (const ws of wss.clients) if (ws.rotateAfter !== undefined && n > ws.rotateAfter) closeRotate(ws);
    // a hello (or a flush) that arrived meanwhile: don't wait for the next tick
    if (wantNow || ops.some((o) => o[0] === 'H')) setTimeout(tick, 0);
  }

  function apply(s) {
    const prev = snap;
    snap = s;
    lastSeq = s.seq;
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
      forceState = true;
      say(`join ${w.id} "${w.name}"${w.known ? ' (resumed)' : ''} from ${ws.hello ? ws.hello.ip : '?'} online=${s.online}`);
    }
    for (const id of orphans) if (!local.has(id)) ops.push(['G', id]);
    for (const ws of watchWait) { send(ws, watchWelcomeMsg(s)); forceState = true; }
    watchWait.clear();
    // keep local names/colours in step with the store (renames, street names)
    for (const [id, name, color] of s.players) {
      const p = local.get(id);
      if (p) { p.name = name; p.color = color; }
    }
    pushState(Date.now());
    if (s.steps.length) broadcast({ t: 'steps', list: s.steps });
  }

  server.city = { inst, wss, store, stats, tick, get snapshot() { return snap; }, get queued() { return ops.length; } };
  return server;
}
