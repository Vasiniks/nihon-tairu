"""Lay the print-pose STLs out on one Bambu A1 bed (256 x 256 mm) and write single STL files.

    python3 tools/merge_stl.py
Writes cad/out/print/steptile_1tile_all.stl and steptile_2tiles_all.stl.
In Bambu Studio: import, then right-click > Split > To objects if you want per-part settings.
"""
import pathlib
import struct

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "cad" / "out"
BED, GAP = 256.0, 6.0


def read_stl(path):
    data = path.read_bytes()
    n = struct.unpack_from("<I", data, 80)[0] if len(data) >= 84 else 0
    if len(data) == 84 + 50 * n:                     # binary
        tris = []
        for i in range(n):
            v = struct.unpack_from("<12f", data, 84 + 50 * i)
            tris.append((v[3:6], v[6:9], v[9:12]))
        return tris
    tris, cur = [], []                                # ASCII
    for line in data.decode(errors="ignore").splitlines():
        p = line.split()
        if p[:1] == ["vertex"]:
            cur.append(tuple(map(float, p[1:4])))
            if len(cur) == 3:
                tris.append(tuple(cur))
                cur = []
    return tris


def bounds(tris):
    xs = [v[0] for t in tris for v in t]
    ys = [v[1] for t in tris for v in t]
    zs = [v[2] for t in tris for v in t]
    return min(xs), min(ys), min(zs), max(xs), max(ys), max(zs)


def place(tris, x, y):
    x0, y0, z0, *_ = bounds(tris)
    return [tuple((v[0] - x0 + x, v[1] - y0 + y, v[2] - z0) for v in t) for t in tris]


def write_stl(path, tris):
    out = bytearray(b"nihon-tairu StepTile print layout".ljust(80, b" "))
    out += struct.pack("<I", len(tris))
    for a, b, c in tris:
        u = [b[i] - a[i] for i in range(3)]
        w = [c[i] - a[i] for i in range(3)]
        nrm = (u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0])
        out += struct.pack("<12fH", *nrm, *a, *b, *c, 0)
    path.write_bytes(bytes(out))


parts = {k: read_stl(OUT / ("steptile_%s.stl" % k)) for k in ("base", "plate", "rack", "pinion")}
size = {k: (b[3] - b[0], b[4] - b[1], b[5] - b[2]) for k, b in ((k, bounds(t)) for k, t in parts.items())}


def layout(tiles):
    tris, y = [], GAP
    for row in ("base", "plate"):                    # row of bases, then row of plates
        x = GAP
        for _ in range(tiles):
            tris += place(parts[row], x, y)
            x += size[row][0] + GAP
        y += size[row][1] + GAP
    x = GAP                                          # small parts along the front
    for _ in range(tiles):
        tris += place(parts["rack"], x, y)
        x += size["rack"][0] + GAP
        tris += place(parts["pinion"], x, y)
        x += size["pinion"][0] + GAP
    x0, y0, _, x1, y1, z1 = bounds(tris)
    assert x1 <= BED and y1 <= BED, "doesn't fit the bed: %.0f x %.0f" % (x1, y1)
    return tris, (x1 - x0, y1 - y0, z1)


def row(names):
    tris, x = [], GAP
    for k in names:
        tris += place(parts[k], x, GAP)
        x += size[k][0] + GAP
    x0, y0, _, x1, y1, z1 = bounds(tris)
    assert x1 <= BED and y1 <= BED
    return tris, (x1 - x0, y1 - y0, z1)


(OUT / "print").mkdir(exist_ok=True)
for name, names in (("job1_gears_x2.stl", ["rack", "pinion", "rack", "pinion"]),
                    ("job2_tile_base_plate.stl", ["base", "plate"])):
    tris, (w, d, h) = row(names)
    write_stl(OUT / "print" / name, tris)
    print("%-26s %6d triangles, footprint %.0f x %.0f mm, tallest %.0f mm" % (name, len(tris), w, d, h))
for tiles, name in ((1, "steptile_1tile_all.stl"), (2, "steptile_2tiles_all.stl")):
    tris, (w, d, h) = layout(tiles)
    write_stl(OUT / "print" / name, tris)
    print("%-26s %d tile(s), %6d triangles, footprint %.0f x %.0f mm, tallest %.0f mm" % (name, tiles, len(tris), w, d, h))
for k, s in size.items():
    print("  %-7s %.1f x %.1f x %.1f mm" % ((k,) + s))
