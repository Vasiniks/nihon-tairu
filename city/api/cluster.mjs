// GET /api/cluster[?zone=<id>] -> one street zone as a tile cluster for the dashboard (?cluster=<host>):
// { name, uptime_s, zone, zones, tiles: [{ id, q, r, online, count, spm, last_peak_v, last_energy_mj, total_energy_mj }] }
// Every tile is a real hex of that patch; counts are today's walker footsteps on it (lib/zones.mjs) plus the
// zone's share of real players' steps. Default zone: the busiest one.
const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };

export default {
  async fetch(req) {
    try {
      const Z = await import('../lib/zones.mjs');
      let zone = null;
      try { zone = new URL(req.url, 'http://x').searchParams.get('zone'); } catch {}
      const s = await Z.street(), c = Z.clusterOf(s, zone);
      const body = { name: c.zone.name + ' (' + c.zone.name_ja + ')', uptime_s: s.sinceS, zone: c.zone.id, zones: Z.zoneIds(), tiles: c.tiles };
      return new Response(JSON.stringify(body), { status: 200, headers: HEADERS });
    } catch (e) {
      console.warn('api/cluster failed:', e?.message);
      return new Response(JSON.stringify({ name: 'Spadina & Dundas', error: 'unavailable', tiles: [] }), { status: 200, headers: HEADERS });
    }
  },
};
