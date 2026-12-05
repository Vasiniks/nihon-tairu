#!/usr/bin/env python3
"""M3 spacers (washers) for the tile's screws: 5 x 2 mm thick, OD 7, ID 3.5 (M3 clearance).

    python3 cad/make_spacers.py
Writes cad/out/print/spacers_m3_2mm.stl (one spacer); tools/make_print_3mf-style project + sliced file are
made by the commands in this script's main().
"""
import math
import os
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "cad", "out", "print")
OD, ID, T, SEG = 7.0, 3.5, 2.0, 72
COUNT = 5


def spacer():
    ro, ri = OD / 2, ID / 2
    ring = [(math.cos(2 * math.pi * k / SEG), math.sin(2 * math.pi * k / SEG)) for k in range(SEG)]
    tris = []
    for k in range(SEG):
        c0, c1 = ring[k], ring[(k + 1) % SEG]
        o0b, o1b, o0t, o1t = (ro * c0[0], ro * c0[1], 0), (ro * c1[0], ro * c1[1], 0), (ro * c0[0], ro * c0[1], T), (ro * c1[0], ro * c1[1], T)
        i0b, i1b, i0t, i1t = (ri * c0[0], ri * c0[1], 0), (ri * c1[0], ri * c1[1], 0), (ri * c0[0], ri * c0[1], T), (ri * c1[0], ri * c1[1], T)
        tris += [(o0b, o1b, o1t), (o0b, o1t, o0t)]          # outer wall (normal out)
        tris += [(i0b, i1t, i1b), (i0b, i0t, i1t)]          # inner wall (normal in)
        tris += [(o0t, o1t, i1t), (o0t, i1t, i0t)]          # top
        tris += [(o0b, i1b, o1b), (o0b, i0b, i1b)]          # bottom
    return tris


def write_stl(path, tris):
    out = bytearray(b"Nihon no Tairu M3 spacer 2mm".ljust(80, b" ")) + struct.pack("<I", len(tris))
    for a, b, c in tris:
        u = [b[i] - a[i] for i in range(3)]
        w = [c[i] - a[i] for i in range(3)]
        n = (u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0])
        out += struct.pack("<12fH", *n, *a, *b, *c, 0)
    open(path, "wb").write(bytes(out))


def main():
    os.makedirs(OUT, exist_ok=True)
    stl = os.path.join(OUT, "spacer_m3_2mm.stl")
    write_stl(stl, spacer())
    print("wrote", stl)
    if "--no-project" in sys.argv:
        return
    sys.path.insert(0, os.path.join(ROOT, "tools"))
    import json, re, tempfile, zipfile
    import make_print_3mf as m
    work = tempfile.mkdtemp(prefix="spacers_")
    base = "0.20mm Standard @BBL A1"
    machine, filament, process = m.profile("machine", m.MACHINE), m.profile("filament", m.FILAMENT), m.profile("process", base)
    want = {"wall_loops": "4", "sparse_infill_density": "100%", "sparse_infill_pattern": "zig-zag",
            "enable_support": "0", "brim_type": "no_brim", "curr_bed_type": m.BED}
    changed = sorted(k for k, v in want.items() if k != "curr_bed_type" and process.get(k) != v)
    process.update(want)
    machine["printer_settings_id"] = m.MACHINE
    filament["filament_settings_id"] = [m.FILAMENT]
    process["print_settings_id"] = base
    files = {}
    for k, d in (("machine", machine), ("filament", filament), ("process", process)):
        files[k] = os.path.join(work, k + ".json")
        json.dump(d, open(files[k], "w"), indent=1)
    plain = os.path.join(work, "plain.3mf")
    m.studio("--load-settings", files["machine"] + ";" + files["process"], "--load-filaments", files["filament"],
             "--arrange", "1", "--export-3mf", plain, *([stl] * COUNT))
    proj = os.path.join(OUT, "spacers_m3_2mm_x%d.3mf" % COUNT)
    m.finish_project(plain, proj, changed)
    sliced = os.path.join(OUT, "spacers_m3_2mm_x%d.gcode.3mf" % COUNT)
    m.studio("--slice", "0", "--export-3mf", sliced, proj)
    z = zipfile.ZipFile(sliced)
    g = z.read([n for n in z.namelist() if n.endswith(".gcode")][0]).decode(errors="replace")
    print("objects:", z.read("Metadata/slice_info.config").decode().count("<object "))
    for k in ("total estimated time", "total filament weight"):
        mm = re.search(r"; %s[^\n]*" % re.escape(k), g)
        print(mm.group(0) if mm else k)
    print("wrote", proj)
    print("wrote", sliced)


if __name__ == "__main__":
    main()
