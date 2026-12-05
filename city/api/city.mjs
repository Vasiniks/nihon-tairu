// GET /api/city -> the city feed for the tile dashboard (dashboard/index.html ?view=city&city=<host>):
// { name, uptime_s, sim_hour, rates, districts: [{ id, name, name_ja, x, y, tiles, active_tiles, count, spm, total_energy_mj, generated }] }
// Real districts (generated: false) are the street's tile patches, replayed from the shared seed and clock
// (lib/zones.mjs); generated districts are scaled from their measured per-tile rates (generated: true).
const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };

export default {
  async fetch() {
    try {
      const Z = await import('../lib/zones.mjs');
      const s = await Z.street(), d = Z.districts(s);
      const body = { name: 'Spadina & Dundas, Toronto', uptime_s: s.sinceS, sim_hour: s.simHour, seed: s.seed,
        people: s.people, rates: d.rates, districts: [...d.real, ...d.gen] };
      return new Response(JSON.stringify(body), { status: 200, headers: HEADERS });
    } catch (e) {
      console.warn('api/city failed:', e?.message);
      return new Response(JSON.stringify({ name: 'Spadina & Dundas, Toronto', error: 'unavailable', districts: [] }), { status: 200, headers: HEADERS });
    }
  },
};
