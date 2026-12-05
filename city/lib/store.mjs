// nihon-tairu city: shared state stores. Both have one method:
//
//   await store.sync({ now, inst, lastSeq, ops }) -> snapshot
//
// It applies one instance's buffered ops, prunes players nobody has refreshed lately, and
// returns the merged snapshot, all in one atomic step (one store round trip per tick).
//   now      this instance's Date.now()
//   inst     this instance's id (live players remember which instance holds their socket)
//   lastSeq  step cursor from the previous snapshot; 'new' = skip the backlog, 'none' = no steps
//   ops      arrays of strings, applied in order:
//            ['H', req, id, mode, name, color]  hello. mode k = keep the stored name (a new player
//                                               gets a street name), a = next street name, s = name.
//                                               color '' = keep (a new player gets the next palette colour)
//            ['P', id, x, y]                    position / heartbeat of a player on this instance
//            ['G', id]                          the player's last socket on this instance closed
//            ['S', id, cell, mj]                a tile press
//            ['N', id, mode, name]              rename (mode a or s)
//            ['V', speed]                       sim speed (clock re-anchored so sim time doesn't jump)
//            ['R']                              reset: clock, totals, board, recent steps
// snapshot: { seed, clock: {simAnchor, realAnchor, speed}, resetN, seq, ver, online,
//             people: {steps, mj}, players: [[id, name, color, x, y]] (live only),
//             board: [{id, name, color, mj, steps}] (top 5), steps: [[cell, color, pid]] (after lastSeq),
//             welcomes: [{req, id, name, color, steps, mj, x, y, known}] }
//
// MemoryStore: one process (two servers in one process share one to simulate two instances).
// RedisStore: REDIS_URL via node-redis. The whole shared state is ONE string key (a tab/newline
// text blob), and the script does exactly one GET and at most one SET. Upstash bills
// EVALSHA + every redis.call inside it, so a sync costs 2 commands (read only) or 3 (with writes).
// No cjson, so it doesn't depend on which Lua libraries the Redis provider ships.
import crypto from 'node:crypto';
import { SEED, START_SIM, SPEED_DEFAULT, SPEED_MAX, PALETTE, STREETS, LIVE_TTL_MS, LEAVE_GRACE_MS, RECENT_MAX, autoNameFor, publicState } from './city-core.mjs';

// The Redis key: production (and anything off Vercel) uses the live key; a Vercel preview or
// development deployment gets its own, so it never writes to the live city.
export const BASE_KEY = 'nihon-tairu:city:v1';
export function storeKey(env = process.env.VERCEL_ENV) {
  return env && env !== 'production' ? `${BASE_KEY}:${env}` : BASE_KEY;
}

// One store per process from the environment: RedisStore when REDIS_URL (or KV_URL) is set,
// otherwise a MemoryStore (each process then has its own city).
let envStore = null;
export function storeFromEnv() {
  if (!envStore) {
    const url = process.env.REDIS_URL || process.env.KV_URL;
    envStore = url ? new RedisStore(url, { key: storeKey() }) : new MemoryStore();
  }
  return envStore;
}
// GET /api/state body without the ok flag: { seed, clock, now, people, board, online }.
// One store round trip (2 Upstash commands; 3 if it prunes a departed player).
export const readPublicState = (store = storeFromEnv()) => publicState(store);

const f14 = (x) => Number(Number(x).toPrecision(14)); // what Lua's %.14g round trip keeps

// ---------------------------------------------------------------- MemoryStore
export class MemoryStore {
  constructor({ latencyMs = 0 } = {}) {
    this.latencyMs = latencyMs;
    this.s = null;
    this.commands = 0; // syncs served, for tests
  }

  async sync({ now, inst, lastSeq, ops }) {
    if (this.latencyMs) await new Promise((r) => setTimeout(r, this.latencyMs));
    this.commands++;
    return this._sync(Number(now), String(inst), String(lastSeq), ops || []);
  }

  _sync(now, inst, cursor, ops) {
    let C = this.s;
    if (!C) {
      C = this.s = {
        seed: SEED, sim: START_SIM, real: now, speed: SPEED_DEFAULT, resetN: 0, seq: 0, autoN: 0, palN: 0,
        steps: 0, mj: 0, ver: 0, players: new Map(), live: new Map(), recent: [],
      };
    }
    const { players, live } = C;
    let visible = false;
    const W = [];
    const autoName = () => autoNameFor(++C.autoN);
    const palette = () => PALETTE[(++C.palN - 1) % PALETTE.length];

    for (const f of ops) {
      const op = f[0];
      if (op === 'H') {
        const [, req, id, mode] = f;
        let name = f[4], color = f[5];
        let p = players.get(id), known = true;
        if (p) {
          if (mode === 's') p.name = name; else if (mode === 'a') p.name = autoName();
          if (color !== '') p.color = color;
        } else {
          known = false;
          if (mode !== 's') name = autoName();
          if (color === '') color = palette();
          p = { name, color, steps: 0, mj: 0 };
          players.set(id, p);
        }
        let l = live.get(id);
        if (l) { l.t = now; l.inst = inst; } else { l = { x: '0', y: '0', t: now, inst }; live.set(id, l); }
        W.push({ req, id, name: p.name, color: p.color, steps: p.steps, mj: p.mj, x: Number(l.x), y: Number(l.y), known });
        visible = true;
      } else if (op === 'P') {
        const id = f[1];
        if (players.has(id)) {
          let l = live.get(id);
          if (!l) { l = { x: '', y: '', t: 0, inst }; live.set(id, l); }
          if (l.x !== f[2] || l.y !== f[3]) visible = true;
          l.x = f[2]; l.y = f[3]; l.t = now; l.inst = inst;
        }
      } else if (op === 'G') {
        const l = live.get(f[1]);
        if (l && l.inst === inst) l.t = Math.min(l.t, now - LIVE_TTL_MS + LEAVE_GRACE_MS);
      } else if (op === 'S') {
        const id = f[1], p = players.get(id);
        let mj = Number(f[3]);
        if (p) {
          if (!Number.isFinite(mj) || mj < 0) mj = 0; else if (mj > 200) mj = 200;
          p.steps += 1; p.mj += mj;
          C.steps += 1; C.mj += mj; C.seq += 1;
          C.recent.push([C.seq, f[2], p.color, id]);
          visible = true;
        }
      } else if (op === 'N') {
        const p = players.get(f[1]);
        if (p) { p.name = f[2] === 's' && f[3] !== '' ? f[3] : autoName(); visible = true; }
      } else if (op === 'V') {
        let sp = Number(f[1]);
        if (!Number.isFinite(sp)) sp = SPEED_DEFAULT;
        sp = Math.min(SPEED_MAX, Math.max(1, sp));
        C.sim = f14(C.sim + ((now - C.real) / 1000) * C.speed);
        C.real = now; C.speed = f14(sp);
        visible = true;
      } else if (op === 'R') {
        C.sim = START_SIM; C.real = now; C.speed = SPEED_DEFAULT;
        C.steps = 0; C.mj = 0; C.resetN += 1;
        for (const p of players.values()) { p.steps = 0; p.mj = 0; }
        C.recent = [];
        visible = true;
      }
    }

    const out = { players: [], board: [], steps: [], welcomes: W };
    const top = [];
    for (const [id, p] of players) {
      const l = live.get(id);
      if (l) {
        if (now - l.t > LIVE_TTL_MS) { live.delete(id); visible = true; }
        else out.players.push([id, p.name, p.color, Number(l.x), Number(l.y)]);
      }
      if (p.mj > 0) {
        let pos = top.length;
        while (pos > 0 && top[pos - 1].mj < p.mj) pos--;
        if (pos < 5) { top.splice(pos, 0, { id, name: p.name, color: p.color, mj: p.mj, steps: p.steps }); if (top.length > 5) top.pop(); }
      }
    }
    if (visible) C.ver += 1;
    if (C.recent.length > RECENT_MAX) C.recent = C.recent.slice(-RECENT_MAX);
    if (cursor !== 'none' && cursor !== 'new') {
      const c = Number(cursor);
      if (Number.isFinite(c) && c <= C.seq) for (const r of C.recent) if (r[0] > c) out.steps.push([r[1], r[2], r[3]]);
    }
    return Object.assign(out, {
      seed: C.seed, clock: { simAnchor: C.sim, realAnchor: C.real, speed: C.speed },
      resetN: C.resetN, seq: C.seq, people: { steps: C.steps, mj: C.mj }, ver: C.ver, online: out.players.length,
      board: top,
    });
  }
}

// ---------------------------------------------------------------- RedisStore
// Blob lines (fields split by tab; names, cells and ids never hold tabs or newlines):
//   C seed simAnchor realAnchor speed resetN seq autoN palN steps mj ver
//   P id name color steps mj          one per player ever seen (identity and totals)
//   L id x y t inst                   one per live player (t = last refresh, ms)
//   S seq cell color pid              recent steps, the last RECENT_MAX
// Reply lines:
//   C seed simAnchor realAnchor speed resetN seq steps mj ver online
//   L id name color x y   B id name color mj steps   S cell color pid
//   W req id name color steps mj x y known
const luaList = (a) => a.map((s) => `'${s.replace(/[\\']/g, '\\$&')}'`).join(', ');
export const SYNC_LUA = String.raw`
local K = KEYS[1]
local nowS = ARGV[1]
local now = tonumber(nowS)
local inst = ARGV[2]
local cursor = ARGV[3]
local opsText = ARGV[4]
local TTL = tonumber(ARGV[5])
local GRACE = tonumber(ARGV[6])
local RECENT = tonumber(ARGV[7])
local STREETS = { ${luaList(STREETS)} }
local PALETTE = { ${luaList(PALETTE)} }
local SEED, START, SPEED = '${SEED}', '${START_SIM}', '${SPEED_DEFAULT}'

local function f14(x) return string.format('%.14g', x) end
local function split(s)
  local t, n = {}, 0
  for f in string.gmatch(s .. '\t', '([^\t]*)\t') do n = n + 1; t[n] = f end
  return t
end

local C = nil
local players, order, live, recent = {}, {}, {}, {}
local changed, visible = false, false
local blob = redis.call('GET', K)
if blob then
  for line in string.gmatch(blob, '[^\n]+') do
    local f = split(line)
    local k = f[1]
    if k == 'P' then
      if not players[f[2]] then order[#order + 1] = f[2] end
      players[f[2]] = { f[3], f[4], tonumber(f[5]) or 0, tonumber(f[6]) or 0 }
    elseif k == 'L' then
      live[f[2]] = { f[3], f[4], tonumber(f[5]) or 0, f[6] }
    elseif k == 'S' then
      recent[#recent + 1] = { tonumber(f[2]) or 0, f[3], f[4], f[5] }
    elseif k == 'C' then
      C = { seed = f[2], sim = f[3], real = f[4], speed = f[5], resetN = tonumber(f[6]) or 0, seq = tonumber(f[7]) or 0,
            autoN = tonumber(f[8]) or 0, palN = tonumber(f[9]) or 0, steps = tonumber(f[10]) or 0,
            mj = tonumber(f[11]) or 0, ver = tonumber(f[12]) or 0 }
    end
  end
end
if not C then
  C = { seed = SEED, sim = START, real = nowS, speed = SPEED, resetN = 0, seq = 0, autoN = 0, palN = 0, steps = 0, mj = 0, ver = 0 }
  changed = true
end

local function autoName()
  C.autoN = C.autoN + 1
  return STREETS[((C.autoN - 1) % #STREETS) + 1] .. ' ' .. string.format('%02d', C.autoN)
end
local function palette()
  C.palN = C.palN + 1
  return PALETTE[((C.palN - 1) % #PALETTE) + 1]
end

local W = {}
for line in string.gmatch(opsText, '[^\n]+') do
  local f = split(line)
  local op = f[1]
  if op == 'H' then
    local id, mode, name, color = f[3], f[4], f[5], f[6]
    local p = players[id]
    local known = '1'
    if p then
      if mode == 's' then p[1] = name elseif mode == 'a' then p[1] = autoName() end
      if color ~= '' then p[2] = color end
    else
      known = '0'
      if mode ~= 's' then name = autoName() end
      if color == '' then color = palette() end
      p = { name, color, 0, 0 }
      players[id] = p
      order[#order + 1] = id
    end
    local l = live[id]
    if l then l[3] = now; l[4] = inst else l = { '0', '0', now, inst }; live[id] = l end
    W[#W + 1] = 'W\t' .. f[2] .. '\t' .. id .. '\t' .. p[1] .. '\t' .. p[2] .. '\t' .. f14(p[3]) .. '\t' .. f14(p[4]) .. '\t' .. l[1] .. '\t' .. l[2] .. '\t' .. known
    changed = true; visible = true
  elseif op == 'P' then
    local id = f[2]
    if players[id] then
      local l = live[id]
      if not l then l = { '', '', 0, inst }; live[id] = l end
      if l[1] ~= f[3] or l[2] ~= f[4] then visible = true end
      l[1] = f[3]; l[2] = f[4]; l[3] = now; l[4] = inst
      changed = true
    end
  elseif op == 'G' then
    local l = live[f[2]]
    if l and l[4] == inst then
      local t = now - TTL + GRACE
      if l[3] > t then l[3] = t end
      changed = true
    end
  elseif op == 'S' then
    local id = f[2]
    local p = players[id]
    local mj = tonumber(f[4]) or 0
    if p then
      if mj ~= mj or mj < 0 then mj = 0 elseif mj > 200 then mj = 200 end
      p[3] = p[3] + 1; p[4] = p[4] + mj
      C.steps = C.steps + 1; C.mj = C.mj + mj; C.seq = C.seq + 1
      recent[#recent + 1] = { C.seq, f[3], p[2], id }
      changed = true; visible = true
    end
  elseif op == 'N' then
    local p = players[f[2]]
    if p then
      if f[3] == 's' and f[4] ~= '' then p[1] = f[4] else p[1] = autoName() end
      changed = true; visible = true
    end
  elseif op == 'V' then
    local sp = tonumber(f[2]) or tonumber(SPEED)
    if sp ~= sp then sp = tonumber(SPEED) end
    if sp < 1 then sp = 1 elseif sp > ${SPEED_MAX} then sp = ${SPEED_MAX} end
    local sim = tonumber(C.sim) + (now - tonumber(C.real)) / 1000 * tonumber(C.speed)
    C.sim = f14(sim); C.real = nowS; C.speed = f14(sp)
    changed = true; visible = true
  elseif op == 'R' then
    C.sim = START; C.real = nowS; C.speed = SPEED
    C.steps = 0; C.mj = 0; C.resetN = C.resetN + 1
    for i = 1, #order do local p = players[order[i]]; p[3] = 0; p[4] = 0 end
    recent = {}
    changed = true; visible = true
  end
end

-- prune, live list, top-5 board (stable: earlier players win ties, like Array.sort)
local liveLines, nLive, top = {}, 0, {}
for i = 1, #order do
  local id = order[i]
  local p = players[id]
  local l = live[id]
  if l then
    if now - l[3] > TTL then
      live[id] = nil; changed = true; visible = true
    else
      nLive = nLive + 1
      liveLines[nLive] = 'L\t' .. id .. '\t' .. p[1] .. '\t' .. p[2] .. '\t' .. l[1] .. '\t' .. l[2]
    end
  end
  if p[4] > 0 then
    local pos = #top + 1
    while pos > 1 and top[pos - 1][4] < p[4] do pos = pos - 1 end
    if pos <= 5 then
      table.insert(top, pos, { id, p[1], p[2], p[4], p[3] })
      if #top > 5 then table.remove(top) end
    end
  end
end
if visible then C.ver = C.ver + 1 end
if #recent > RECENT then
  local keep = {}
  for i = #recent - RECENT + 1, #recent do keep[#keep + 1] = recent[i] end
  recent = keep
end

local out = { 'C\t' .. C.seed .. '\t' .. C.sim .. '\t' .. C.real .. '\t' .. C.speed .. '\t' .. f14(C.resetN) .. '\t' .. f14(C.seq)
  .. '\t' .. f14(C.steps) .. '\t' .. f14(C.mj) .. '\t' .. f14(C.ver) .. '\t' .. f14(nLive) }
for i = 1, nLive do out[#out + 1] = liveLines[i] end
for i = 1, #top do
  local b = top[i]
  out[#out + 1] = 'B\t' .. b[1] .. '\t' .. b[2] .. '\t' .. b[3] .. '\t' .. f14(b[4]) .. '\t' .. f14(b[5])
end
if cursor ~= 'none' and cursor ~= 'new' then
  local c = tonumber(cursor)
  if c and c <= C.seq then
    for i = 1, #recent do
      local r = recent[i]
      if r[1] > c then out[#out + 1] = 'S\t' .. r[2] .. '\t' .. r[3] .. '\t' .. r[4] end
    end
  end
end
for i = 1, #W do out[#out + 1] = W[i] end

if changed then
  local b = { 'C\t' .. C.seed .. '\t' .. C.sim .. '\t' .. C.real .. '\t' .. C.speed .. '\t' .. f14(C.resetN) .. '\t' .. f14(C.seq)
    .. '\t' .. f14(C.autoN) .. '\t' .. f14(C.palN) .. '\t' .. f14(C.steps) .. '\t' .. f14(C.mj) .. '\t' .. f14(C.ver) }
  for i = 1, #order do
    local id = order[i]
    local p = players[id]
    b[#b + 1] = 'P\t' .. id .. '\t' .. p[1] .. '\t' .. p[2] .. '\t' .. f14(p[3]) .. '\t' .. f14(p[4])
    local l = live[id]
    if l then b[#b + 1] = 'L\t' .. id .. '\t' .. l[1] .. '\t' .. l[2] .. '\t' .. f14(l[3]) .. '\t' .. l[4] end
  end
  for i = 1, #recent do
    local r = recent[i]
    b[#b + 1] = 'S\t' .. f14(r[1]) .. '\t' .. r[2] .. '\t' .. r[3] .. '\t' .. r[4]
  end
  redis.call('SET', K, table.concat(b, '\n'))
end
return table.concat(out, '\n')
`;
export const SYNC_SHA = crypto.createHash('sha1').update(SYNC_LUA).digest('hex');

export function parseReply(text) {
  const s = { players: [], board: [], steps: [], welcomes: [] };
  for (const line of String(text).split('\n')) {
    const f = line.split('\t');
    switch (f[0]) {
      case 'C':
        s.seed = Number(f[1]);
        s.clock = { simAnchor: Number(f[2]), realAnchor: Number(f[3]), speed: Number(f[4]) };
        s.resetN = Number(f[5]); s.seq = Number(f[6]);
        s.people = { steps: Number(f[7]), mj: Number(f[8]) };
        s.ver = Number(f[9]); s.online = Number(f[10]);
        break;
      case 'L': s.players.push([f[1], f[2], f[3], Number(f[4]), Number(f[5])]); break;
      case 'B': s.board.push({ id: f[1], name: f[2], color: f[3], mj: Number(f[4]), steps: Number(f[5]) }); break;
      case 'S': s.steps.push([f[1], f[2], f[3]]); break;
      case 'W': s.welcomes.push({ req: f[1], id: f[2], name: f[3], color: f[4], steps: Number(f[5]), mj: Number(f[6]), x: Number(f[7]), y: Number(f[8]), known: f[9] === '1' }); break;
    }
  }
  if (!s.clock) throw new Error('bad store reply');
  return s;
}

// node-redis errors that mean the command did not run: Redis error replies, and a client that
// was closed or offline (with the offline queue off) before sending it.
const DEFINITE_ERRORS = /^(ErrorReply|SimpleError|BlobError|ClientClosedError|ClientOfflineError)$/;

export class RedisStore {
  // url: REDIS_URL (redis:// or rediss://). key: the one key all state lives in (default: the
  // live key in production, a per-environment key on Vercel previews; see storeKey).
  // client: optional, anything with sendCommand(string[]) -> Promise (tests use a mock).
  constructor(url, { key = storeKey(), client = null } = {}) {
    this.url = url;
    this.key = key;
    this._client = client;
    this._connecting = null;
    this._warned = 0;
  }

  async client() {
    if (this._client) return this._client;
    if (!this._connecting) {
      this._connecting = (async () => {
        const { createClient } = await import('redis');
        const c = createClient({
          url: this.url,
          RESP: 2, // node-redis 6 defaults to RESP3 (HELLO 3); plain RESP2 works with every provider
          socket: { connectTimeout: 5000, reconnectStrategy: (n) => Math.min(100 * 2 ** n, 2000) },
        });
        c.on('error', (e) => { if (this._warned++ % 50 === 0) console.warn('redis:', e.message); });
        await c.connect();
        this._client = c;
        return c;
      })().catch((e) => { this._connecting = null; throw e; });
    }
    return this._connecting;
  }

  // A rejected sync says whether the script may have run anyway: e.maybeRan = true when the
  // command may have reached Redis (connection lost mid-command, unknown errors, a bad reply),
  // so the caller must not re-send its non-idempotent ops. Errors without it are definite: a
  // failed connect, a closed or offline client, or a Redis error reply (quota, OOM, script error:
  // the script's only write is its last statement, so an error means nothing was written).
  async sync({ now, inst, lastSeq, ops }) {
    const c = await this.client();
    const opsText = (ops || []).map((f) => f.join('\t')).join('\n');
    const args = ['1', this.key, String(now), String(inst), String(lastSeq), opsText, String(LIVE_TTL_MS), String(LEAVE_GRACE_MS), String(RECENT_MAX)];
    let out;
    try {
      try {
        out = await c.sendCommand(['EVALSHA', SYNC_SHA, ...args]);
      } catch (e) {
        if (!/NOSCRIPT/i.test(String(e && e.message))) throw e;
        out = await c.sendCommand(['EVAL', SYNC_LUA, ...args]);
      }
    } catch (e) {
      if (e && typeof e === 'object' && !DEFINITE_ERRORS.test(e.constructor?.name || '')) e.maybeRan = true;
      throw e;
    }
    try {
      return parseReply(Buffer.isBuffer(out) ? out.toString('utf8') : out);
    } catch (e) {
      e.maybeRan = true; // the script ran; only its reply is unreadable
      throw e;
    }
  }

  async close() {
    const c = this._client;
    this._client = null;
    this._connecting = null;
    if (c && typeof c.quit === 'function') await c.quit().catch(() => {});
  }
}
