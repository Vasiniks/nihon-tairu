// GET /api/state -> the shared city state, in the same shape as /api/state in server.mjs:
// { ok, seed, clock, now, people, board, online }.
// It reads the Redis store only when REDIS_URL (or KV_URL, like api/ws.mjs) is set: without Redis
// each function instance has its own memory, so this instance's copy would not be the city's state.
// One read costs one store sync: 2 Upstash commands (3 if it prunes players that went away).
// If the store code is missing or Redis fails, it answers { ok: true, ... } so health checks pass.
const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' };
const TIMEOUT_MS = 4000;

let readerP = null; // -> async () => state, built once per instance and reused (one Redis connection)
function loadReader(url) {
  readerP ??= Promise.all([import('../lib/city-core.mjs'), import('../lib/store.mjs')])
    .then(([core, stores]) => {
      const store = new stores.RedisStore(url);
      return () => core.publicState(store);
    })
    .catch((e) => {
      console.warn('api/state: lib/ store code not loaded:', e?.message);
      readerP = null; // try again on the next request
      return null;
    });
  return readerP;
}

export default {
  async fetch() {
    let body = { ok: true };
    const url = process.env.REDIS_URL || process.env.KV_URL;
    if (url) {
      try {
        const read = await loadReader(url);
        if (read) {
          let timer;
          const s = await Promise.race([
            read(),
            new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('store timeout')), TIMEOUT_MS); }),
          ]).finally(() => clearTimeout(timer));
          body = { ok: true, ...s };
        }
      } catch (e) {
        console.warn('api/state: store read failed:', e?.message);
        body = { ok: true, error: 'store unavailable' };
      }
    }
    return new Response(JSON.stringify(body), { status: 200, headers: HEADERS });
  },
};
