// GET /api/health  (vercel.json rewrites /healthz here) -> "ok", like /healthz in server.mjs.
export default {
  fetch() {
    return new Response('ok', {
      status: 200,
      headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' },
    });
  },
};
