"""Mock Nihon no Tairu tile: serves the dashboard folder and a fake /api/state that behaves like the ESP32.

python tools/mock_tile.py dashboard [port] [start_count]
Steps arrive at random, walker-like intervals; POST /api/sim adds one now, POST /api/reset zeroes the count.
/api/state carries the firmware 2.x fields: "tile" ("A"|"B", the tile stepped on last) and "tiles" (per-tile
count, last_peak_v, live_v, total_energy_mj); the top-level count/total_energy_mj are the sum of both tiles.
/api/cluster is a 19-tile hex street; /api/city is a simulated feed of six Spadina districts, updated every second.
"""
import http.server, json, random, sys, threading, time

ROOT = sys.argv[1]
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8766
lock = threading.Lock()
T0 = time.time()
st = {"count": int(sys.argv[3]) if len(sys.argv) > 3 else 1284, "peak": 0.0, "e": 0.0, "total": 0.0,
      "times": [], "last_t": 0.0}
st["total"] = st["count"] * 30.0
_a = int(st["count"] * random.uniform(0.45, 0.55))
TL = {k: {"id": k, "count": n, "peak": 0.0, "total": n * 30.0, "last_t": 0.0}
      for k, n in (("A", _a), ("B", st["count"] - _a))}
st["tile"] = "A"


def step():
    with lock:
        now = time.time()
        t = TL[random.choice("AB")]
        st["peak"] = random.uniform(2.2, 9.0)
        st["e"] = random.uniform(15, 45)            # a walking step, ~30 mJ (docs/energy-budget.md)
        t["count"] += 1; t["peak"] = st["peak"]; t["total"] += st["e"]; t["last_t"] = now
        st["count"] = sum(x["count"] for x in TL.values()); st["total"] = sum(x["total"] for x in TL.values())
        st["tile"] = t["id"]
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
        if s.path.startswith('/api/city'):
            with lock:
                ds = [{k: d[k] for k in ("id", "name", "short", "name_ja", "code", "x", "y", "tiles", "active_tiles")}
                      | {"count": int(d["count"]), "spm": round(d["spm"]), "total_energy_mj": round(d["total"], 3)}
                      for d in CITY]
                body = json.dumps({"name": "Mock Spadina", "uptime_s": int(time.time() - T0) + 1800,
                                   "districts": ds}, ensure_ascii=False).encode('utf-8')
            s.send_response(200); s.send_header("Content-Type", "application/json; charset=utf-8"); s.cors(); s.end_headers()
            return s.wfile.write(body)
        if not s.path.startswith('/api/state'):
            return super().do_GET()
        with lock:
            now = time.time()
            st["times"] = [t for t in st["times"] if now - t < 60]
            tl = [{"id": t["id"], "count": t["count"], "last_peak_v": round(t["peak"], 2),
                   "live_v": round(t["peak"] * 2.718 ** (-(now - t["last_t"]) / 0.09) + random.uniform(0, 0.02), 2),
                   "total_energy_mj": round(t["total"], 3)} for t in TL.values()]
            body = json.dumps({"count": st["count"], "spm": len(st["times"]), "last_peak_v": round(st["peak"], 2),
                               "last_energy_mj": round(st["e"], 3), "total_energy_mj": round(st["total"], 3),
                               "live_v": max(t["live_v"] for t in tl), "uptime_s": int(now - T0) + 1800,
                               "source": "motor", "threshold_v": 0.5, "tile": st["tile"], "tiles": tl}).encode()
        s.send_response(200); s.send_header("Content-Type", "application/json"); s.cors(); s.end_headers()
        s.wfile.write(body)

    def do_POST(s):
        if s.path == '/api/reset':
            with lock:
                st.update(count=0, total=0.0, peak=0.0, e=0.0, times=[])
                for t in TL.values(): t.update(count=0, peak=0.0, total=0.0)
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

# ---- six districts up Spadina, south to north, for /api/city ----
CITY = []
for i, (did, short, ja, py, tiles, base) in enumerate([
        ("queens-quay", "Queens Quay", "クイーンズ・キー", 523, 180, 900), ("king", "King", "キング", 398, 240, 1400),
        ("queen", "Queen", "クイーン", 351, 260, 1700), ("dundas", "Dundas", "ダンダス", 289, 320, 2100),
        ("college", "College", "カレッジ", 218, 200, 1100), ("bloor", "Bloor", "ブロア", 78, 220, 1300)]):
    n = base * 60 * random.uniform(5, 9)
    CITY.append({"id": did, "name": "Spadina at " + short, "short": short, "name_ja": "スパダイナ・" + ja,
                 "code": "SP%02d" % (i + 1), "x": 0.359, "y": round(py / 720, 3), "tiles": tiles, "base": base,
                 "f": 1.0, "v": 0.0, "spm": float(base), "count": n, "total": n * 30.0,
                 "active_tiles": round(tiles * min(0.95, 0.38 + 0.3))})

def city():
    while True:
        time.sleep(1)
        with lock:
            for d in CITY:
                d["v"] = 0.8 * d["v"] + random.gauss(0, 0.02)          # smooth random walk of the factor
                d["f"] += d["v"]
                if not 0.6 <= d["f"] <= 1.35: d["f"] = min(1.35, max(0.6, d["f"])); d["v"] = -d["v"] * 0.5
                d["spm"] = d["base"] * d["f"]
                n = max(0, round(random.gauss(d["spm"] / 60, (d["spm"] / 60) ** 0.5)))
                d["count"] += n; d["total"] += sum(random.uniform(24, 36) for _ in range(n))
                d["active_tiles"] = round(d["tiles"] * min(0.95, 0.38 + 0.3 * d["f"]))

threading.Thread(target=walkers, daemon=True).start()
threading.Thread(target=city, daemon=True).start()
threading.Thread(target=crossers, daemon=True).start()
print("mock tile on http://127.0.0.1:%d  (dashboard: /index.html?tile=127.0.0.1:%d)" % (PORT, PORT), flush=True)
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
