#!/usr/bin/env python3
"""Small Bambu A1 print job from STLs: project 3MF (opens in Bambu Studio) + sliced .gcode.3mf (for the SD card).

    python3 tools/print_job.py NAME part.stl:2 other.stl:2 [--walls 4] [--infill 100%] [--layer 0.20]

Writes cad/out/print/NAME.3mf and NAME.gcode.3mf. PLA Basic, textured PEI plate, no supports.
"""
import argparse
import json
import os
import re
import sys
import tempfile
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import make_print_3mf as m  # noqa: E402

LAYERS = {"0.20": "0.20mm Standard @BBL A1", "0.16": "0.16mm Optimal @BBL A1", "0.28": "0.28mm Extra Draft @BBL A1"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("name")
    ap.add_argument("parts", nargs="+", help="path.stl:count")
    ap.add_argument("--walls", default="4")
    ap.add_argument("--infill", default="100%")
    ap.add_argument("--layer", default="0.20", choices=sorted(LAYERS))
    a = ap.parse_args()
    meshes = []
    for p in a.parts:
        path, _, n = p.rpartition(":") if re.search(r":\d+$", p) else (p, "", "1")
        meshes += [os.path.abspath(path)] * int(n)
    base = LAYERS[a.layer]
    machine, filament, process = m.profile("machine", m.MACHINE), m.profile("filament", m.FILAMENT), m.profile("process", base)
    want = {"wall_loops": a.walls, "sparse_infill_density": a.infill, "enable_support": "0",
            "brim_type": "no_brim", "curr_bed_type": m.BED}
    if a.infill == "100%":
        want["sparse_infill_pattern"] = "zig-zag"          # grid refuses 100%
    changed = sorted(k for k, v in want.items() if k != "curr_bed_type" and process.get(k) != v)
    process.update(want)
    machine["printer_settings_id"] = m.MACHINE
    filament["filament_settings_id"] = [m.FILAMENT]
    process["print_settings_id"] = base
    work = tempfile.mkdtemp(prefix="printjob_")
    files = {}
    for k, d in (("machine", machine), ("filament", filament), ("process", process)):
        files[k] = os.path.join(work, k + ".json")
        with open(files[k], "w") as f:
            json.dump(d, f, indent=1)
    out = os.path.join(m.OUT, "print")
    plain = os.path.join(work, "plain.3mf")
    m.studio("--load-settings", files["machine"] + ";" + files["process"], "--load-filaments", files["filament"],
             "--arrange", "1", "--export-3mf", plain, *meshes)
    proj = os.path.join(out, a.name + ".3mf")
    m.finish_project(plain, proj, changed)
    sliced = os.path.join(out, a.name + ".gcode.3mf")
    m.studio("--slice", "0", "--export-3mf", sliced, proj, timeout=600)
    with zipfile.ZipFile(sliced) as z:
        g = z.read([n for n in z.namelist() if n.endswith(".gcode")][0]).decode(errors="replace")
        print("objects:", z.read("Metadata/slice_info.config").decode().count("<object "))
    for k in ("total estimated time", "total filament weight"):
        hit = re.search(r"; %s[^\n]*" % re.escape(k), g)
        print(hit.group(0) if hit else k + ": ?")
    print("wrote", proj)
    print("wrote", sliced)


if __name__ == "__main__":
    main()
