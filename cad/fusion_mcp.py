"""Tiny client for Fusion's built-in MCP server (Preferences > General > API > Fusion MCP Server).

    python3 cad/fusion_mcp.py tools                    # list tools
    python3 cad/fusion_mcp.py run cad/steptile_cad.py  # run a Fusion script (defines run(_context))
    python3 cad/fusion_mcp.py call <tool> '<json args>'
"""
import json
import sys
import urllib.request

URL = "http://127.0.0.1:27182/mcp"
_session = None
_id = 0


def _post(msg):
    global _session
    req = urllib.request.Request(URL, data=json.dumps(msg).encode(), method="POST", headers={
        "Content-Type": "application/json", "Accept": "application/json, text/event-stream",
        **({"MCP-Session-Id": _session} if _session else {})})
    with urllib.request.urlopen(req, timeout=600) as r:
        _session = r.headers.get("MCP-Session-Id") or _session
        body = r.read().decode()
    if not body.strip():
        return None
    if body.lstrip().startswith("{"):
        return json.loads(body)
    for line in body.splitlines():                  # SSE
        if line.startswith("data:"):
            return json.loads(line[5:])


def rpc(method, params=None, notify=False):
    global _id
    msg = {"jsonrpc": "2.0", "method": method, "params": params or {}}
    if not notify:
        _id += 1
        msg["id"] = _id
    out = _post(msg)
    if out and "error" in out:
        raise RuntimeError(out["error"])
    return out and out.get("result")


def connect():
    rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                       "clientInfo": {"name": "steptile", "version": "1"}})
    rpc("notifications/initialized", notify=True)


def call(tool, args):
    res = rpc("tools/call", {"name": tool, "arguments": args})
    return "\n".join(c.get("text", json.dumps(c)) for c in res.get("content", []))


if __name__ == "__main__":
    connect()
    cmd = sys.argv[1]
    if cmd == "tools":
        for t in rpc("tools/list")["tools"]:
            print("==", t["name"], "\n", t.get("description", "")[:600], "\n", json.dumps(t.get("inputSchema", {}))[:600])
    elif cmd == "call":
        print(call(sys.argv[2], json.loads(sys.argv[3])))
    elif cmd == "run":
        path = __import__("os").path.abspath(sys.argv[2])
        script = ("import runpy\n"
                  "def run(_context):\n"
                  "    g = runpy.run_path(%r, run_name='steptile')\n"
                  "    g['run'](_context)\n" % path)
        print(call("fusion_mcp_execute", {"featureType": "script", "object": {"script": script}}))
    elif cmd == "py":                                 # run inline code: python3 fusion_mcp.py py 'print(1)'
        body = "\n".join("    " + l for l in sys.argv[2].splitlines())
        script = "import adsk.core, adsk.fusion\ndef run(_context):\n" + body + "\n"
        print(call("fusion_mcp_execute", {"featureType": "script", "object": {"script": script}}))
