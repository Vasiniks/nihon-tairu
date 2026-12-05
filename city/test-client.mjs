// Smoke test: node test-client.mjs [ws-url]   (default ws://localhost:8770/ws)
// Opens 2 clients, says hello, sends pos + steps + ping, listens ~1.5 s.
// Exits non-zero unless welcome, pong, state and steps all arrived.
import WebSocket from 'ws';

const URL_ = process.argv[2] || 'ws://localhost:8770/ws';
const LISTEN_MS = Number(process.argv[3]) || 1500;
const seen = { welcome: 0, pong: 0, state: 0, steps: 0 };
let lastState = null;

function client(n) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL_);
    const t0 = Date.now();
    ws.on('error', reject);
    ws.on('open', () => {
      ws.send(JSON.stringify({ t: 'hello', name: `Test Bot ${n}`, color: n === 1 ? '#3B6FB6' : 'nope' }));
    });
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.t in seen) seen[m.t]++;
      if (m.t === 'welcome') {
        console.log(`[c${n}] welcome id=${m.id} name="${m.name}" color=${m.color} seed=${m.seed} clock=${JSON.stringify(m.clock)}`);
        ws.send(JSON.stringify({ t: 'pos', x: 10 * n, y: 5 * n }));
        for (let i = 0; i < 3; i++) ws.send(JSON.stringify({ t: 'step', cell: `c${n}-${i}`, mj: 12.5 }));
        ws.send(JSON.stringify({ t: 'ping', c: t0 }));
      } else if (m.t === 'pong') {
        console.log(`[c${n}] pong rtt=${Date.now() - m.c} ms server-now=${m.now}`);
      } else if (m.t === 'steps') {
        console.log(`[c${n}] steps ${JSON.stringify(m.list)}`);
      } else if (m.t === 'state') {
        lastState = m;
      } else {
        console.log(`[c${n}] ${m.t}`, JSON.stringify(m));
      }
    });
    setTimeout(() => { ws.on('close', resolve); ws.close(); setTimeout(resolve, 1000); }, LISTEN_MS);
  });
}

try {
  await Promise.all([client(1), client(2)]);
} catch (e) {
  console.error('connect failed:', e.message);
  process.exit(2);
}
if (lastState) console.log('last state:', JSON.stringify(lastState));
console.log('counts:', JSON.stringify(seen));
const ok = seen.welcome >= 2 && seen.pong >= 2 && seen.state > 0 && seen.steps > 0;
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
