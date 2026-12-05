#!/usr/bin/env python3
"""Nihon no Tairu (日本のタイル) live bench dashboard: serial -> Server-Sent Events -> index.html.

Real board:  ~/.platformio/penv/bin/python dashboard/live/server.py --serial /dev/cu.usbmodem5A4E1299721
Fake data:   ~/.platformio/penv/bin/python dashboard/live/server.py --mock
Then open http://127.0.0.1:8430

Standard library plus pyserial (only needed for a real port).
"""
import argparse
import collections
import json
import math
import os
import queue
import random
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
STREAM_TIMEOUT_S = 3.0   # re-send "v1" if no V line for this long
COMMANDS = {"simA", "simB", "reset", "v1", "v0"}


# --------------------------------------------------------------------------- parser
def _f(s):
    v = float(s)
    if math.isnan(v) or math.isinf(v):
        raise ValueError(s)
    return v


def parse_line(line):
    """Parse one firmware line. Returns a dict, or None for anything unknown or malformed."""
    line = line.strip()
    if not line:
        return None
    p = [x.strip() for x in line.split(",")]
    kind = p[0]
    try:
        if kind == "V":
            if len(p) == 4:      # V,<millis>,<voltsA>,<voltsB>
                return {"t": "v", "ms": int(p[1]), "a": _f(p[2]), "b": _f(p[3])}
            if len(p) == 3:      # older firmware: V,<A>,<B>
                return {"t": "v", "ms": None, "a": _f(p[1]), "b": _f(p[2])}
            return None
        if kind == "STEP":
            if len(p) == 5 and p[4] in ("A", "B"):
                tile = p[4]
            elif len(p) == 4:    # older firmware: no tile
                tile = None
            else:
                return None
            return {"t": "step", "total": int(p[1]), "peak": _f(p[2]),
                    "energy": _f(p[3]), "tile": tile}
        if kind == "S" and len(p) == 6:
            return {"t": "s", "countA": int(p[1]), "countB": int(p[2]),
                    "energyA": _f(p[3]), "energyB": _f(p[4]), "uptime": _f(p[5])}
        if kind == "HELLO" and len(p) >= 2:
            return {"t": "hello", "name": p[1], "version": ",".join(p[2:])}
    except (ValueError, IndexError):
        return None
    return None


# --------------------------------------------------------------------------- hub
class Hub:
    """Fan-out of events to SSE clients, plus the state a new client needs."""

    def __init__(self):
        self.lock = threading.Lock()
        self.clients = []
        self.raw = collections.deque(maxlen=200)
        self.status = {"state": "starting", "detail": ""}
        self.last_s = None
        self.hello = None
        self.writer = None      # callable(str) that sends a line to the board

    def publish(self, ev):
        data = json.dumps(ev, separators=(",", ":"))
        with self.lock:
            dead = []
            for q in self.clients:
                try:
                    q.put_nowait(data)
                except queue.Full:
                    dead.append(q)
            for q in dead:
                self.clients.remove(q)

    def set_status(self, state, detail=""):
        self.status = {"state": state, "detail": detail}
        self.publish({"t": "status", **self.status})

    def log(self, direction, text):
        item = {"t": "raw", "dir": direction, "line": text, "ts": time.time()}
        self.raw.append(item)
        self.publish(item)

    def handle_line(self, line):
        ev = parse_line(line)
        if ev is None or ev["t"] != "v":
            self.log("in", line.rstrip("\r\n"))
        if ev is None:
            return None
        if ev["t"] == "s":
            self.last_s = ev
        elif ev["t"] == "hello":
            self.hello = ev
        self.publish(ev)
        return ev

    def subscribe(self):
        q = queue.Queue(maxsize=2000)
        with self.lock:
            self.clients.append(q)
            snap = [{"t": "status", **self.status}]
            if self.hello:
                snap.append(self.hello)
            if self.last_s:
                snap.append(self.last_s)
            snap.append({"t": "rawlog", "items": list(self.raw)})
        for ev in snap:
            q.put_nowait(json.dumps(ev, separators=(",", ":")))
        return q

    def unsubscribe(self, q):
        with self.lock:
            if q in self.clients:
                self.clients.remove(q)

    def send(self, cmd):
        if self.writer is None:
            return False
        ok = self.writer(cmd)
        if ok:
            self.log("out", cmd)
        return ok


# --------------------------------------------------------------------------- serial
def serial_loop(hub, port, baud):
    import serial  # pyserial; imported here so --mock works without it

    while True:
        ser = None
        try:
            hub.set_status("connecting", port)
            ser = serial.Serial(port, baud, timeout=0.2)
            wlock = threading.Lock()

            def write(cmd, ser=ser):
                try:
                    with wlock:
                        ser.write((cmd + "\n").encode())
                    return True
                except Exception:
                    return False

            hub.writer = write
            hub.set_status("connected", port)
            time.sleep(0.3)
            write("v1")
            hub.log("out", "v1")
            last_v = time.time()
            last_kick = time.time()
            buf = b""
            while True:
                chunk = ser.read(ser.in_waiting or 1)
                if chunk:
                    buf += chunk
                    while b"\n" in buf:
                        raw, buf = buf.split(b"\n", 1)
                        text = raw.decode("utf-8", "replace").strip("\r")
                        if not text.strip():
                            continue
                        ev = hub.handle_line(text)
                        if ev and ev["t"] == "v":
                            last_v = time.time()
                    if len(buf) > 4096:
                        buf = b""
                now = time.time()
                if now - last_v > STREAM_TIMEOUT_S and now - last_kick > STREAM_TIMEOUT_S:
                    write("v1")
                    hub.log("out", "v1 (no V lines for 3 s)")
                    last_kick = now
        except Exception as e:  # port vanished (re-flash, unplug) or never opened
            hub.writer = None
            hub.set_status("reconnecting", "%s: %s" % (port, str(e)[:120]))
            try:
                if ser:
                    ser.close()
            except Exception:
                pass
            time.sleep(1.0)


# --------------------------------------------------------------------------- mock
def mock_loop(hub):
    hub.set_status("mock", "fake data, no serial port")
    rnd = random.Random()
    lock = threading.Lock()
    st = {"countA": 0, "countB": 0, "eA": 0.0, "eB": 0.0, "pending": []}
    t0 = time.time()

    def emit(line):
        hub.handle_line(line)

    def start_step(tile, now):
        dur = rnd.uniform(0.05, 0.15)
        peak = rnd.uniform(2.0, 9.0)
        st["pending"].append({"tile": tile, "t0": now, "dur": dur, "peak": peak, "done": False})

    def write(cmd):
        with lock:
            if cmd == "simA":
                start_step("A", time.time())
            elif cmd == "simB":
                start_step("B", time.time())
            elif cmd == "reset":
                st.update(countA=0, countB=0, eA=0.0, eB=0.0)
                emit("# reset")
        return True

    hub.writer = write
    emit("HELLO,nihon-no-tairu,mock-1")
    next_auto = time.time() + rnd.uniform(1.5, 4.0)
    next_s = time.time() + 1.0
    period = 0.02
    nxt = time.time()
    while True:
        now = time.time()
        with lock:
            if now >= next_auto:
                start_step(rnd.choice("AB"), now)
                next_auto = now + rnd.uniform(2.0, 5.0)
            va = abs(rnd.gauss(0.02, 0.008))
            vb = abs(rnd.gauss(0.02, 0.008))
            for p in st["pending"]:
                x = (now - p["t0"]) / p["dur"]
                if 0 <= x <= 1:
                    v = p["peak"] * math.sin(math.pi * x) ** 1.5 * (1 + rnd.uniform(-0.04, 0.04))
                    if p["tile"] == "A":
                        va += v
                    else:
                        vb += v
                if x >= 0.5 and not p["done"]:
                    p["done"] = True
                    energy = p["peak"] ** 2 / 100.0 * p["dur"] * 1000 / 2  # ~V^2/R over the pulse, 100 ohm load, mJ
                    if p["tile"] == "A":
                        st["countA"] += 1
                        st["eA"] += energy
                    else:
                        st["countB"] += 1
                        st["eB"] += energy
                    total = st["countA"] + st["countB"]
                    emit("STEP,%d,%.2f,%.2f,%s" % (total, p["peak"], energy, p["tile"]))
            st["pending"] = [p for p in st["pending"] if now - p["t0"] < p["dur"] + 0.05]
            emit("V,%d,%.3f,%.3f" % (int((now - t0) * 1000), va, vb))
            if now >= next_s:
                next_s += 1.0
                emit("S,%d,%d,%.2f,%.2f,%d" % (st["countA"], st["countB"], st["eA"], st["eB"], int(now - t0)))
        nxt += period
        time.sleep(max(0.0, nxt - time.time()))


# --------------------------------------------------------------------------- http
class Handler(BaseHTTPRequestHandler):
    hub = None
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def _send(self, code, body, ctype="application/json"):
        if isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html"):
            with open(os.path.join(HERE, "index.html"), "rb") as f:
                self._send(200, f.read(), "text/html; charset=utf-8")
        elif path == "/events":
            self.stream()
        elif path == "/api/state":
            h = self.hub
            self._send(200, json.dumps({"status": h.status, "hello": h.hello, "s": h.last_s}))
        elif path == "/favicon.ico":
            self._send(204, b"", "image/x-icon")
        elif path == "/model.glb" or path.startswith("/vendor/three/"):
            # the tile model and three.js, straight from the pitch site (no CDN, works offline)
            site = os.path.normpath(os.path.join(HERE, "..", "..", "site"))
            rel = "assets/models/steptile.glb" if path == "/model.glb" else path.lstrip("/")
            full = os.path.normpath(os.path.join(site, rel))
            if not full.startswith(site + os.sep) or not os.path.isfile(full):
                return self._send(404, '{"error":"not found"}')
            ctype = "model/gltf-binary" if full.endswith(".glb") else "text/javascript; charset=utf-8"
            with open(full, "rb") as f:
                self._send(200, f.read(), ctype)
        else:
            self._send(404, '{"error":"not found"}')

    def do_POST(self):
        if self.path.split("?", 1)[0] != "/api/cmd":
            return self._send(404, '{"error":"not found"}')
        try:
            n = int(self.headers.get("Content-Length") or 0)
            cmd = json.loads(self.rfile.read(n) or b"{}").get("cmd")
        except (ValueError, AttributeError):
            return self._send(400, '{"error":"bad json"}')
        if cmd not in COMMANDS:
            return self._send(400, json.dumps({"error": "unknown cmd", "allowed": sorted(COMMANDS)}))
        if not self.hub.send(cmd):
            return self._send(503, '{"error":"serial not connected"}')
        self._send(200, json.dumps({"ok": True, "cmd": cmd}))

    def stream(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        q = self.hub.subscribe()
        try:
            self.wfile.write(b"retry: 1000\n\n")
            while True:
                try:
                    data = q.get(timeout=10)
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
                    continue
                chunks = [data]
                while len(chunks) < 200:   # drain whatever is queued into one write
                    try:
                        chunks.append(q.get_nowait())
                    except queue.Empty:
                        break
                self.wfile.write("".join("data: %s\n\n" % c for c in chunks).encode())
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            self.hub.unsubscribe(q)
            self.close_connection = True


def main():
    ap = argparse.ArgumentParser(description="Nihon no Tairu live bench dashboard")
    ap.add_argument("--serial", default="/dev/cu.usbmodem5A4E1299721", help="serial port of the ESP32-S3")
    ap.add_argument("--baud", type=int, default=115200)
    ap.add_argument("--http", type=int, default=8430, help="HTTP port (127.0.0.1)")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--mock", action="store_true", help="fake data, no serial port")
    a = ap.parse_args()

    hub = Hub()
    Handler.hub = hub
    target = mock_loop if a.mock else serial_loop
    args = (hub,) if a.mock else (hub, a.serial, a.baud)
    threading.Thread(target=target, args=args, daemon=True).start()

    srv = ThreadingHTTPServer((a.host, a.http), Handler)
    srv.daemon_threads = True
    print("Nihon no Tairu live dashboard: http://%s:%d  (%s)" % (a.host, a.http, "mock" if a.mock else a.serial), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
