#!/usr/bin/env python3
"""Build assets/models/steptile.glb: the assembled tile as one glTF binary for three.js,
Blender, <model-viewer>, PowerPoint, etc. Standard library only.

    python3 tools/make_glb.py

- Metres, Y up (glTF convention). The hexagon is centred on the origin, floor at y = 0.
- One node per part, named: Base, Plate, Rack, Pinion, Motor, StopScrew, LED_Red, LED_Yellow.
- One looping animation, "Step" (1.2 s): the plate, rack and LEDs press 18 mm, the pinion
  turns 114.6 deg in step with the rack, then everything springs back.
Geometry comes from cad/out/anim/*.stl (Fusion export, mm, Z up, assembled at rest),
so re-run this after any CAD change.
"""
import json
import math
import pathlib
import struct

ROOT = pathlib.Path(__file__).resolve().parent.parent
ANIM = ROOT / "cad" / "out" / "anim"
OUT = ROOT / "assets" / "models" / "steptile.glb"

HEX_CENTRE = (-19.75, -13.0)          # cad/out/report.txt
PINION_AXIS = (0.0, -13.0, 26.5)      # pinion turns about +X through this point (CAD mm)
TRAVEL_MM, TURN_RAD = 18.0, -2.0      # full press: plate + rack -18 mm in Z, pinion -2 rad about +X
LED_AT, LED_R, TILE_TOP = [(0, 40), (0, -40)], 2.5, 70.0
CREASE_DEG = 35.0
CYCLE, FPS = 1.2, 30

# name, stl, colour (sRGB 0-255), metallic, roughness
PARTS = [
    ("Base", "base", (30, 58, 120), 0.0, 0.55),
    ("Plate", "plate", (214, 216, 220), 0.0, 0.6),
    ("Rack", "rack", (240, 120, 30), 0.0, 0.45),
    ("Pinion", "pinion", (240, 120, 30), 0.0, 0.45),
    ("Motor", "motor", (20, 20, 24), 0.6, 0.4),
    ("StopScrew", "screw", (180, 182, 186), 1.0, 0.35),
]
LEDS = [("LED_Red", (255, 40, 30)), ("LED_Yellow", (255, 200, 20))]


def read_stl(path):
    data = path.read_bytes()
    n = struct.unpack_from("<I", data, 80)[0]
    assert len(data) == 84 + 50 * n, "expected a binary STL: %s" % path
    return [(v[3:6], v[6:9], v[9:12]) for v in (struct.unpack_from("<12f", data, 84 + 50 * i) for i in range(n))]


def to_gltf(p, origin=(0.0, 0.0, 0.0)):
    """CAD mm, Z up -> glTF metres, Y up, relative to origin (CAD mm)."""
    x, y, z = (p[0] - origin[0]) / 1000, (p[1] - origin[1]) / 1000, (p[2] - origin[2]) / 1000
    return (x, z, -y)


def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def unit(v):
    n = math.sqrt(v[0] ** 2 + v[1] ** 2 + v[2] ** 2)
    return (v[0] / n, v[1] / n, v[2] / n) if n > 1e-12 else (0.0, 0.0, 0.0)


def smooth_mesh(tris):
    """Indexed mesh with normals smoothed across edges flatter than CREASE_DEG (CAD stays crisp)."""
    cos_lim = math.cos(math.radians(CREASE_DEG))
    fn = [unit(cross(sub(b, a), sub(c, a))) for a, b, c in tris]
    key = lambda p: (round(p[0], 6), round(p[1], 6), round(p[2], 6))
    around = {}
    for i, t in enumerate(tris):
        for p in t:
            around.setdefault(key(p), []).append(i)
    pos, nrm, idx, seen = [], [], [], {}
    for i, t in enumerate(tris):
        if fn[i] == (0.0, 0.0, 0.0):
            continue
        for p in t:
            group = [j for j in around[key(p)] if sum(fn[i][k] * fn[j][k] for k in range(3)) >= cos_lim]
            n = unit(tuple(sum(fn[j][k] for j in group) for k in range(3)))
            vk = (key(p), round(n[0], 4), round(n[1], 4), round(n[2], 4))
            if vk not in seen:
                seen[vk] = len(pos)
                pos.append(p)
                nrm.append(n)
            idx.append(seen[vk])
    return pos, nrm, idx


def dome(cx, cy, z0, r, seg=16, rings=6):
    """Upper hemisphere of an LED, as triangles in CAD mm."""
    pt = lambda a, b: (cx + r * math.cos(b) * math.cos(a), cy + r * math.cos(b) * math.sin(a), z0 + r * math.sin(b))
    tris = []
    for j in range(rings):
        b0, b1 = (math.pi / 2) * j / rings, (math.pi / 2) * (j + 1) / rings
        for i in range(seg):
            a0, a1 = 2 * math.pi * i / seg, 2 * math.pi * (i + 1) / seg
            tris.append((pt(a0, b0), pt(a1, b0), pt(a1, b1)))
            if j < rings - 1:
                tris.append((pt(a0, b0), pt(a1, b1), pt(a0, b1)))
    return tris


def srgb_to_linear(c):
    c = c / 255
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def press(t):
    """0 at rest, 1 fully pressed: 0.2 s ease-in press, hold, 0.4 s spring back, rest."""
    if t < 0.2:
        return (t / 0.2) ** 2
    if t < 0.45:
        return 1.0
    if t < 0.85:
        u = (t - 0.45) / 0.4
        return 1 - (1 - (1 - u) ** 3)
    return 0.0


class Glb:
    def __init__(self):
        self.bin = bytearray()
        self.views, self.accessors = [], []

    def add(self, fmt, rows, comp, typ, target=None, minmax=False):
        while len(self.bin) % 4:
            self.bin.append(0)
        start = len(self.bin)
        for r in rows:
            self.bin += struct.pack("<" + fmt, *(r if isinstance(r, tuple) else (r,)))
        view = {"buffer": 0, "byteOffset": start, "byteLength": len(self.bin) - start}
        if target:
            view["target"] = target
        self.views.append(view)
        acc = {"bufferView": len(self.views) - 1, "componentType": comp, "count": len(rows), "type": typ}
        if minmax:
            cols = list(zip(*[r if isinstance(r, tuple) else (r,) for r in rows]))
            acc["min"], acc["max"] = [min(c) for c in cols], [max(c) for c in cols]
        self.accessors.append(acc)
        return len(self.accessors) - 1


def main():
    g = Glb()
    meshes, materials, nodes = [], [], []
    centre = (HEX_CENTRE[0], HEX_CENTRE[1], 0.0)
    pivot = PINION_AXIS

    def add_part(name, tris, colour, metallic, rough, origin, emissive=None):
        pos, nrm, idx = smooth_mesh([tuple(to_gltf(p, origin) for p in t) for t in tris])
        mat = {"name": name + "_mat", "pbrMetallicRoughness": {
            "baseColorFactor": [srgb_to_linear(c) for c in colour] + [1.0],
            "metallicFactor": metallic, "roughnessFactor": rough}}
        if emissive:
            mat["emissiveFactor"] = [srgb_to_linear(c) for c in emissive]
        materials.append(mat)
        prim = {"attributes": {"POSITION": g.add("3f", pos, 5126, "VEC3", 34962, minmax=True),
                               "NORMAL": g.add("3f", nrm, 5126, "VEC3", 34962)},
                "indices": g.add("I", idx, 5125, "SCALAR", 34963),
                "material": len(materials) - 1}
        meshes.append({"name": name, "primitives": [prim]})
        t = to_gltf(origin, centre)
        nodes.append({"name": name, "mesh": len(meshes) - 1, "translation": list(t)})
        return len(nodes) - 1, len(idx) // 3

    stats, index = {}, {}
    for name, stl, colour, metallic, rough in PARTS:
        origin = pivot if name == "Pinion" else centre
        index[name], stats[name] = add_part(name, read_stl(ANIM / (stl + ".stl")), colour, metallic, rough, origin)
    for (name, colour), (dx, dy) in zip(LEDS, LED_AT):
        tris = dome(HEX_CENTRE[0] + dx, HEX_CENTRE[1] + dy, TILE_TOP - 1.0, LED_R)
        index[name], stats[name] = add_part(name, tris, colour, 0.0, 0.3, centre, emissive=colour)
    root = {"name": "NihonNoTairu", "children": list(range(len(nodes)))}
    nodes.append(root)

    times = [i / FPS for i in range(int(round(CYCLE * FPS)) + 1)]
    t_acc = g.add("f", times, 5126, "SCALAR", minmax=True)
    samplers, channels = [], []
    for name in ("Plate", "Rack", "LED_Red", "LED_Yellow"):
        base = nodes[index[name]]["translation"]
        rows = [(base[0], base[1] - TRAVEL_MM / 1000 * press(t), base[2]) for t in times]
        samplers.append({"input": t_acc, "output": g.add("3f", rows, 5126, "VEC3"), "interpolation": "LINEAR"})
        channels.append({"sampler": len(samplers) - 1, "target": {"node": index[name], "path": "translation"}})
    # CAD +X stays +X in glTF, so the turn about +X carries over unchanged
    rows = [(math.sin(TURN_RAD * press(t) / 2), 0.0, 0.0, math.cos(TURN_RAD * press(t) / 2)) for t in times]
    samplers.append({"input": t_acc, "output": g.add("4f", rows, 5126, "VEC4"), "interpolation": "LINEAR"})
    channels.append({"sampler": len(samplers) - 1, "target": {"node": index["Pinion"], "path": "rotation"}})

    doc = {
        "asset": {"version": "2.0", "generator": "Nihon no Tairu tools/make_glb.py",
                  "copyright": "Nihon no Tairu (Hack the Ridge 2026)"},
        "scene": 0, "scenes": [{"name": "NihonNoTairu", "nodes": [len(nodes) - 1]}],
        "nodes": nodes, "meshes": meshes, "materials": materials,
        "animations": [{"name": "Step", "samplers": samplers, "channels": channels}],
        "accessors": g.accessors, "bufferViews": g.views, "buffers": [{"byteLength": len(g.bin)}],
        "extras": {"units": "metres", "travel_m": TRAVEL_MM / 1000, "pinion_turn_rad": TURN_RAD,
                   "source": "cad/out/anim/*.stl, cad/steptile_cad.py"},
    }
    js = json.dumps(doc, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    bn = bytes(g.bin) + b"\0" * (-len(g.bin) % 4)
    total = 12 + 8 + len(js) + 8 + len(bn)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_bytes(struct.pack("<III", 0x46546C67, 2, total) + struct.pack("<II", len(js), 0x4E4F534A) + js
                    + struct.pack("<II", len(bn), 0x004E4942) + bn)
    print("wrote %s (%.0f KB)" % (OUT.relative_to(ROOT), total / 1024))
    for k, v in stats.items():
        print("  %-10s %5d triangles" % (k, v))


if __name__ == "__main__":
    main()
