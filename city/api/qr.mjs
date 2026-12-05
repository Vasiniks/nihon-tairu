// GET /api/qr?u=<url>  (vercel.json rewrites /qr.svg here) -> SVG QR code for the booth screen.
// Same output and options as /qr.svg in server.mjs.
import QRCode from 'qrcode';

const HEADERS = { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' };

export default {
  async fetch(request) {
    const u = new URL(request.url).searchParams.get('u') || '';
    if (!u || u.length > 1000) return new Response('missing u', { status: 400 });
    try {
      const svg = await QRCode.toString(u, { type: 'svg', margin: 1, color: { dark: '#1D2D4A', light: '#ffffff' } });
      return new Response(svg, { status: 200, headers: HEADERS });
    } catch {
      return new Response('qr failed', { status: 500 });
    }
  },
};
