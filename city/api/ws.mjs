// Vercel Function: the city's WebSocket relay at /api/ws (needs Fluid compute).
// Vercel's documented ws pattern: default-export an http.Server with a WebSocketServer attached.
// Shared state goes to Redis when REDIS_URL (or KV_URL) is set, e.g. Upstash from the Vercel
// Marketplace; without it each instance keeps its own memory (fine for `vercel dev`, not for prod).
// Connections end at the function's max duration; the client reconnects after 3 s and
// re-sends hello with its saved pid, which restores the same player and totals from the store.
import { createCityServer } from '../lib/city-core.mjs';
import { storeFromEnv } from '../lib/store.mjs';

if (!process.env.REDIS_URL && !process.env.KV_URL) console.warn('city: no REDIS_URL, using in-memory state (instances will not share players)');

export default createCityServer({ store: storeFromEnv() });
