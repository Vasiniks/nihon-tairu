#!/usr/bin/env python3
"""Build cad/out/print/steptile_2tiles.3mf: one Bambu Studio project with every part for
two tiles on one A1 plate, settings already chosen (PLA, 0.28 mm Extra Draft, 2 walls,
15% infill, no supports). Adapted from plan_e/case/make_print_project.py.

    python3 tools/make_print_3mf.py
"""
import glob
import json
import os
import subprocess
import sys
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "cad", "out")
STUDIO = "/Applications/BambuStudio.app/Contents"
PROFILES = os.path.join(STUDIO, "Resources/profiles/BBL")

MACHINE = "Bambu Lab A1 0.4 nozzle"
FILAMENT = "Bambu PLA Basic @BBL A1"
BASE = "0.28mm Extra Draft @BBL A1"
BED = "Textured PEI Plate"
PROCESS = {
    "wall_loops": "2",
    "sparse_infill_density": "15%",
    "enable_support": "0",
    "brim_type": "no_brim",
    "curr_bed_type": BED,
}
TILES = 2


def profile(kind, name):
    for path in glob.glob(os.path.join(PROFILES, kind, "**", "*.json"), recursive=True):
        with open(path) as f:
            d = json.load(f)
        if d.get("name") == name:
            parent = profile(kind, d["inherits"]) if d.get("inherits") else {}
            parent.update(d)
            return parent
    sys.exit("no %s profile called %r" % (kind, name))


def studio(*args, timeout=300):
    r = subprocess.run([os.path.join(STUDIO, "MacOS/BambuStudio")] + list(args),
                       capture_output=True, text=True, timeout=timeout)
    if r.returncode:
        sys.exit("Bambu Studio failed (%d):\n%s\n%s" % (r.returncode, r.stdout[-2000:], r.stderr[-2000:]))
    return r.stdout + r.stderr


def finish_project(path, out, changed):
    """Tell the app which settings differ from the stock profile, or it silently uses the stock one."""
    with zipfile.ZipFile(path) as z, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as o:
        for item in z.infolist():
            data = z.read(item.filename)
            if item.filename == "Metadata/project_settings.config":
                cfg = json.loads(data)
                diff = cfg["different_settings_to_system"]
                diff[0] = ";".join(changed)
                data = json.dumps(cfg, indent=4).encode()
            o.writestr(item, data)


def main():
    work = tempfile.mkdtemp(prefix="steptile_print_")
    machine, filament, process = profile("machine", MACHINE), profile("filament", FILAMENT), profile("process", BASE)
    changed = sorted(k for k, v in PROCESS.items() if k != "curr_bed_type" and process.get(k) != v)
    process.update(PROCESS)
    machine["printer_settings_id"] = MACHINE
    filament["filament_settings_id"] = [FILAMENT]
    process["print_settings_id"] = BASE
    files = {}
    for key, d in (("machine", machine), ("filament", filament), ("process", process)):
        files[key] = os.path.join(work, key + ".json")
        with open(files[key], "w") as f:
            json.dump(d, f, indent=1)
    meshes = []
    for part in ("base", "plate", "rack", "pinion"):
        meshes += [os.path.join(OUT, "steptile_%s.stl" % part)] * TILES
    plain = os.path.join(work, "plain.3mf")
    studio("--load-settings", files["machine"] + ";" + files["process"], "--load-filaments", files["filament"],
           "--arrange", "1", "--export-3mf", plain, *meshes)
    os.makedirs(os.path.join(OUT, "print"), exist_ok=True)
    project = os.path.join(OUT, "print", "steptile_%dtiles.3mf" % TILES)
    finish_project(plain, project, changed)
    with zipfile.ZipFile(project) as z:
        model = [n for n in z.namelist() if n.endswith(".model")]
        cfg = z.read("Metadata/model_settings.config").decode() if "Metadata/model_settings.config" in z.namelist() else ""
    print("objects:", cfg.count("<object "), " plates:", cfg.count("<plate>"), " model files:", len(model))
    print("changed from %s: %s" % (BASE, ", ".join(changed)))
    print("wrote", project)


if __name__ == "__main__":
    main()
