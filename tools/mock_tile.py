"""Mock Nihon no Tairu tile: serves the dashboard folder and a fake /api/state that behaves like the ESP32.

python tools/mock_tile.py dashboard [port] [start_count]
Steps arrive at random, walker-like intervals; POST /api/sim adds one now, POST /api/reset zeroes the count.
"""
import http.server, json, random, sys, threading, time

ROOT = sys.argv[1]
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8766
lock = threading.Lock()
T0 = time.time()
st = {"count": int(sys.argv[3]) if len(sys.argv) > 3 else 1284, "peak": 0.0, "e": 0.0, "total": 0.0,
      "times": [], "last_t": 0.0}
st["total"] = st["count"] * 30.0


def step():
    with lock:
        now = time.time()
        st["count"] += 1
        st["peak"] = random.uniform(2.2, 9.0)
        st["e"] = random.uniform(15, 45)            # a walking step, ~30 mJ (docs/energy-budget.md)
        st["total"] += st["e"]
        st["times"].append(now)
        st["last_t"] = now


def walkers():
    while True:
        # mostly single walkers, sometimes a small group crossing together
        if random.random() < 0.15:
            for _ in range(random.randint(2, 4)):
                time.sleep(random.uniform(0.5, 0.9)); step()
        time.sleep(random.uniform(1.2, 4.0)); step()


class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(s, *a):
        pass

    def cors(s):
        s.send_header("Access-Control-Allow-Origin", "*")
        s.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        s.send_header("Access-Control-Allow-Private-Network", "true")

    def end_headers(s):
        s.send_header("Cache-Control", "no-store")   # edits to index.html show on a plain reload
        super().end_headers()

    def do_GET(s):
        if s.path.startswith('/api/cluster'):
            with lock:
                now = time.time(); tiles = []
                for t in CL:
                    t["times"] = [x for x in t["times"] if now - x < 60]
                    tiles.append({"id": t["id"], "q": t["q"], "r": t["r"], "online": t["online"], "count": t["count"],
                                  "spm": len(t["times"]), "last_peak_v": round(t["peak"], 2), "last_energy_mj": round(t["e"], 3),
                                  "total_energy_mj": round(t["total"], 3)})
                body = json.dumps({"name": "Mock street", "uptime_s": int(now - T0) + 1800, "tiles": tiles}).encode()
            s.send_response(200); s.send_header("Content-Type", "application/json"); s.cors(); s.end_headers()
            return s.wfile.write(body)
        if not s.path.startswith('/api/state'):
            return super().do_GET()
        with lock:
            now = time.time()
            st["times"] = [t for t in st["times"] if now - t < 60]
            live = st["peak"] * 2.718 ** (-(now - st["last_t"]) / 0.09) + random.uniform(0, 0.02)
            body = json.dumps({"count": st["count"], "spm": len(st["times"]), "last_peak_v": round(st["peak"], 2),
                               "last_energy_mj": round(st["e"], 3), "total_energy_mj": round(st["total"], 3),
                               "live_v": round(live, 2), "uptime_s": int(now - T0) + 1800, "source": "motor",
                               "threshold_v": 0.5}).encode()
        s.send_response(200); s.send_header("Content-Type", "application/json"); s.cors(); s.end_headers()
        s.wfile.write(body)

    def do_POST(s):
        if s.path == '/api/reset':
            with lock:
                st.update(count=0, total=0.0, peak=0.0, e=0.0, times=[])
        elif s.path.startswith('/api/sim?id='):
            t = next((t for t in CL if t["id"] == s.path.split('=', 1)[1]), None)
            if t: cl_step(t)
        elif s.path == '/api/sim':
            step()
        s.send_response(204); s.cors(); s.end_headers()

    def do_OPTIONS(s):
        s.send_response(204); s.cors(); s.end_headers()


# ---- a cluster of 19 tiles (two hex rings), for /api/cluster ----
DIRS = [(1, 0), (1, -1), (0, -1), (-1, 0), (-1, 1), (0, 1)]
def spiral(n):
    out = [(0, 0)]; k = 1
    while len(out) < n:
        q, r = DIRS[4][0] * k, DIRS[4][1] * k
        for i in range(6):
            for _ in range(k):
                out.append((q, r)); q += DIRS[i][0]; r += DIRS[i][1]
        k += 1
    return out[:n]
CL = [{"id": "NT-%02d" % (i + 1), "q": q, "r": r, "count": random.randint(40, 160), "times": [], "peak": 0.0, "e": 0.0,
       "total": 0.0, "online": True} for i, (q, r) in enumerate(spiral(19))]
for t in CL: t["total"] = t["count"] * 30.0
CL[17]["online"] = False                          # one tile down, as happens on a real street
POS = {(t["q"], t["r"]): t for t in CL}

def cl_step(t):
    with lock:
        if not t["online"]: return
        t["count"] += 1; t["peak"] = random.uniform(2.2, 9.0); t["e"] = random.uniform(15, 45)
        t["total"] += t["e"]; t["times"].append(time.time())

def crossers():
    while True:
        start = random.choice(CL); d = random.choice(DIRS); q, r = start["q"], start["r"]
        while (q - d[0], r - d[1]) in POS: q -= d[0]; r -= d[1]
        pace = random.uniform(0.38, 0.62)
        def walk(q=q, r=r, d=d, pace=pace):
            while (q, r) in POS:
                cl_step(POS[(q, r)]); time.sleep(pace); q += d[0]; r += d[1]
        threading.Thread(target=walk, daemon=True).start()
        time.sleep(random.uniform(0.6, 2.2))

threading.Thread(target=walkers, daemon=True).start()
threading.Thread(target=crossers, daemon=True).start()
print("mock tile on http://127.0.0.1:%d  (dashboard: /index.html?tile=127.0.0.1:%d)" % (PORT, PORT), flush=True)
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
