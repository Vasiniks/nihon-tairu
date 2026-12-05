"""Minimal case for the Waveshare 6" HD e-paper panel (1448x1072), built in Autodesk Fusion.

Run it through Fusion's MCP server (python3 cad/fusion_mcp.py run cad/epaper_case.py)
or as a Fusion script (Utilities > Scripts and Add-Ins). It opens a new design and makes:

  Bezel   frame the panel drops into, face down: a window that leaves a 3 mm lip,
          a pocket for the panel + back plate, a channel beside one short edge
          where the flat ribbon (FPC) lies, and an exit for it through both
          long walls at that end (use whichever side the ribbon turns to)
  Back    open frame with a cross brace, behind the panel; tape across the back
          holds it in
  Stand   one foot with a slot that holds the case tilted back STAND_TILT deg,
          standing landscape on its long edge; print two, one under each end

Panel only: the driver boards stay outside. All dimensions are millimetres.
x = the panel's long side, y = short side, z = 0 is the case's front face.
Change a number and run again. Writes STLs (print orientation) to out/.

Panel numbers are from Waveshare's spec (outline 138.4 x 101.8, active area
122.356 x 90.584). The bezel only overlaps the panel's edge by LIP, so the whole
active area shows wherever it sits on the panel (nothing to measure). The
pocket is generously deep (Waveshare lists 1.01 and 0.67 mm thick); pad any
slack with tape or foam behind the panel.
"""
import math
import os
import traceback

import adsk.core
import adsk.fusion

try:
    HERE = os.path.dirname(os.path.abspath(__file__))
except NameError:
    HERE = os.path.expanduser("~/Documents/GitHub/nihonnotairu/cad")
OUT = os.path.join(HERE, "out")

# ---- bought part: the panel ---------------------------------------------------------
PANEL_L, PANEL_W, PANEL_T = 138.4, 101.8, 1.01
ACTIVE_L, ACTIVE_W = 122.356, 90.584
# The ribbon (~12 mm wide) is bonded along one whole short edge, lies flat beside
# it, and turns at a corner to run parallel to the long side (photo IMG_2557).
FPC_BAY = 15.0                      # channel beside that short edge

# ---- case ---------------------------------------------------------------------------
WALL = 3.0                          # side walls around the panel
FRONT_T = 1.2                       # skin in front of the panel (the bezel face)
BACK_T = 1.2                        # back frame
BACK_BORDER = 6.0                   # back frame: border width
BACK_BAR = 6.0                      # back frame: cross brace width
PANEL_CLR = 0.5                     # each side, panel in pocket
PANEL_GAP_T = 1.0                   # extra pocket depth over PANEL_T, just in case
LIP = 3.0                           # bezel overlap on each panel edge
BACK_FIT = 0.25                     # back plate smaller than the pocket, each side
FPC_SIDE = -1                       # ribbon leaves the panel's -x short edge

# ---- stand --------------------------------------------------------------------------
STAND_L, STAND_D, STAND_H = 30.0, 35.0, 12.0   # one foot; print two, one per end
STAND_TILT = 18.0                   # degrees back from vertical
STAND_SLOT_DEPTH = 9.0              # how far the case sits into the stand
STAND_SLOT_CLR = 0.5                # total, slot wider than the case
STAND_SLOT_Y = 12.0                 # slot position from the stand's front edge

# ---- derived ------------------------------------------------------------------------
POCKET_L = PANEL_L + 2 * PANEL_CLR
POCKET_W = PANEL_W + 2 * PANEL_CLR
OUTER_L = POCKET_L + FPC_BAY + 2 * WALL
OUTER_W = POCKET_W + 2 * WALL
CASE_T = FRONT_T + PANEL_T + PANEL_GAP_T + BACK_T
WINDOW_L = PANEL_L - 2 * LIP
WINDOW_W = PANEL_W - 2 * LIP


def cm(mm):
    return mm / 10.0


def box(tbm, x0, y0, z0, x1, y1, z1):
    """Axis-aligned box from two corners, in mm."""
    c = adsk.core.Point3D.create(cm((x0 + x1) / 2), cm((y0 + y1) / 2), cm((z0 + z1) / 2))
    obb = adsk.core.OrientedBoundingBox3D.create(
        c, adsk.core.Vector3D.create(1, 0, 0), adsk.core.Vector3D.create(0, 1, 0),
        cm(abs(x1 - x0)), cm(abs(y1 - y0)), cm(abs(z1 - z0)))
    return tbm.createBox(obb)


def cut(tbm, target, tool):
    tbm.booleanOperation(target, tool, adsk.fusion.BooleanTypes.DifferenceBooleanType)


def make_bezel(tbm):
    # Panel centred on the origin; the ribbon channel adds FPC_BAY on the FPC side.
    x_fpc = FPC_SIDE * (POCKET_L / 2 + FPC_BAY + WALL)
    x_far = -FPC_SIDE * (POCKET_L / 2 + WALL)
    body = box(tbm, min(x_fpc, x_far), -OUTER_W / 2, 0, max(x_fpc, x_far), OUTER_W / 2, CASE_T)
    # Window: everything but a LIP-wide border of the panel, through the front skin
    cut(tbm, body, box(tbm, -WINDOW_L / 2, -WINDOW_W / 2, -1, WINDOW_L / 2, WINDOW_W / 2, FRONT_T + 1))
    # Pocket for panel + back plate, open at the back
    cut(tbm, body, box(tbm, -POCKET_L / 2, -POCKET_W / 2, FRONT_T,
                       POCKET_L / 2, POCKET_W / 2, CASE_T + 1))
    # Ribbon channel beside the short edge, same depth as the pocket
    xb0, xb1 = FPC_SIDE * POCKET_L / 2, FPC_SIDE * (POCKET_L / 2 + FPC_BAY)
    cut(tbm, body, box(tbm, min(xb0, xb1), -POCKET_W / 2, FRONT_T,
                       max(xb0, xb1), POCKET_W / 2, CASE_T + 1))
    # Ribbon exit through both long walls, in line with the channel
    cut(tbm, body, box(tbm, min(xb0, xb1), -OUTER_W / 2 - 1, FRONT_T,
                       max(xb0, xb1), OUTER_W / 2 + 1, CASE_T + 1))
    return body


def make_back(tbm):
    # Frame with a cross brace: supports the panel's back with ~70% less plastic.
    # Held in with tape across the back.
    l, w = POCKET_L + FPC_BAY - 2 * BACK_FIT, POCKET_W - 2 * BACK_FIT
    body = box(tbm, -l / 2, -w / 2, 0, l / 2, w / 2, BACK_T)
    xs = [(-l / 2 + BACK_BORDER, -BACK_BAR / 2), (BACK_BAR / 2, l / 2 - BACK_BORDER)]
    ys = [(-w / 2 + BACK_BORDER, -BACK_BAR / 2), (BACK_BAR / 2, w / 2 - BACK_BORDER)]
    for x0, x1 in xs:
        for y0, y1 in ys:
            cut(tbm, body, box(tbm, x0, y0, -1, x1, y1, BACK_T + 1))
    return body


def make_stand(tbm):
    body = box(tbm, -STAND_L / 2, 0, 0, STAND_L / 2, STAND_D, STAND_H)
    t = math.radians(STAND_TILT)
    up = adsk.core.Vector3D.create(0, math.sin(t), math.cos(t))      # leans back (+y)
    across = adsk.core.Vector3D.create(0, math.cos(t), -math.sin(t))
    slot_w = CASE_T + STAND_SLOT_CLR
    slot_h = 60.0
    floor_z = STAND_H - STAND_SLOT_DEPTH
    # Slot: bottom edge centred at (y = STAND_SLOT_Y, z = floor_z), rising along `up`
    c = adsk.core.Point3D.create(0, cm(STAND_SLOT_Y + up.y * slot_h / 2), cm(floor_z + up.z * slot_h / 2))
    obb = adsk.core.OrientedBoundingBox3D.create(
        c, adsk.core.Vector3D.create(1, 0, 0), across, cm(STAND_L + 2), cm(slot_w), cm(slot_h))
    cut(tbm, body, tbm.createBox(obb))
    return body


def add_part(root, name, body, offset_mm):
    occ = root.occurrences.addNewComponent(adsk.core.Matrix3D.create())
    comp = occ.component
    comp.name = name
    move = adsk.core.Matrix3D.create()
    move.translation = adsk.core.Vector3D.create(cm(offset_mm[0]), cm(offset_mm[1]), cm(offset_mm[2]))
    adsk.fusion.TemporaryBRepManager.get().transform(body, move)
    return comp.bRepBodies.add(body)


def run(_context):
    app = adsk.core.Application.get()
    ui = app.userInterface
    try:
        doc = app.documents.add(adsk.core.DocumentTypes.FusionDesignDocumentType)
        doc.name = "epaper_case"
        design = adsk.fusion.Design.cast(app.activeProduct)
        design.designType = adsk.fusion.DesignTypes.DirectDesignType
        root = design.rootComponent
        tbm = adsk.fusion.TemporaryBRepManager.get()

        # Laid out side by side, each in its print orientation
        parts = [
            ("Bezel", make_bezel(tbm), (0, 0, 0)),
            ("Back", make_back(tbm), (0, OUTER_W / 2 + 10 + POCKET_W / 2, 0)),
            ("Stand", make_stand(tbm), (0, -OUTER_W / 2 - 10 - STAND_D, 0)),
        ]
        os.makedirs(OUT, exist_ok=True)
        lines = []
        for name, body, offset in parts:
            b = add_part(root, name, body, offset)
            path = os.path.join(OUT, "epaper_case_%s.stl" % name.lower())
            opts = design.exportManager.createSTLExportOptions(b, path)
            opts.meshRefinement = adsk.fusion.MeshRefinementSettings.MeshRefinementHigh
            design.exportManager.execute(opts)
            lines.append("%s: %.1f cm^3 -> %s" % (name, b.volume, path))

        report = [
            "e-paper case",
            "outer %.1f x %.1f x %.1f mm, window %.1f x %.1f mm" % (OUTER_L, OUTER_W, CASE_T, WINDOW_L, WINDOW_W),
            "stand slot %.1f mm wide, tilt %.0f deg" % (CASE_T + STAND_SLOT_CLR, STAND_TILT),
        ] + lines
        with open(os.path.join(OUT, "epaper_case_report.txt"), "w") as f:
            f.write("\n".join(report) + "\n")
        app.activeViewport.fit()
        print("\n".join(report))
    except Exception:
        msg = traceback.format_exc()
        print(msg)
        if ui:
            ui.messageBox(msg)
