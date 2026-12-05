"""Nihon no Tairu hex tile (file names keep the working name "steptile"), built in Autodesk Fusion from the numbers below.

Run it through Fusion's MCP server (python3 cad/fusion_mcp.py run cad/steptile_cad.py)
or as a Fusion script (Utilities > Scripts and Add-Ins). It opens a new design (or
rebuilds the one it made before) and makes, per tile:

  Base     hexagon frame + the NEMA17 bracket and rack guide in ONE print:
           3 tubes (springs/foam go inside), motor plate, guide channel
  Rack     vertical rack, slides in the guide; its top glues into the plate's socket
  Pinion   12-tooth gear, D-bore, press-fit + superglue on the motor shaft
  Plate    the hexagon you step on: 3 guide pins, rack socket, 2 LED holes, rim
  plus stand-ins (motor, the M3 stop screw) for the fit check.

Hexagon: 100 mm across flats, corners pointing along +-x. Two identical tiles are
the plan (one per motor): print everything twice.

How it moves: stepping pushes the plate down TRAVEL mm until it lands on the
tube tops and the bracket top (the hard stop, so body weight never goes through
the gear teeth). The rack turns the pinion and the motor. Springs/foam in the
tubes push it back up; an M3 screw in the guide, running in a slot in the rack,
stops the plate at exactly the rest height.

All dimensions are millimetres. z = 0 is the floor, motor shaft along +x; the
hexagon is centred on the mechanism at (HX, HY). Change a number and run again;
don't edit the model by hand. Writes STLs (print orientation), a STEP of the
assembly, pictures and out/report.txt.
"""
import math
import os

import adsk.core
import adsk.fusion

try:
    HERE = os.path.dirname(os.path.abspath(__file__))
except NameError:
    HERE = "/Users/admin/Documents/GitHub/nihonnotairu/cad"
OUT = os.path.join(HERE, "out")

# ---- bought parts ----------------------------------------------------------------
MOTOR_W, MOTOR_L = 42.3, 34.0       # 17HS3401 body
BOSS_D = 22.0                       # centring boss on the motor face (2 mm tall)
HOLE_PITCH = 31.0                   # M3 tapped holes, square pattern
SHAFT_D, SHAFT_L = 5.0, 20.0        # D-shaft; flat is 4.5 across
SCREW_CLEAR, SCREW_TAP, SCREW_HEAD = 3.4, 2.8, 5.6

# ---- gear v3: module 1.0 (was 1.5), 25 deg so 12 teeth mesh with a rack without undercut ----
# Finer teeth, smaller pinion: the same 18 mm press turns the motor 172 deg (v1/v2: 115 deg).
# Only the pinion and the rack change; the base, guide and plate stay as printed (see V1_* below).
MOD = 1.0
TEETH = 12
PA = math.radians(25)
PIN_ADD, PIN_DED = 0.80, 1.25       # pinion addendum shortened so the tips aren't knife-edged (0.45 mm tip)
RACK_ADD, RACK_DED = 0.80, 1.1      # rack addendum 0.8 m keeps its tips >= 0.7 mm wide at m1
BACKLASH = 0.10                     # each part's teeth are this much thinner than nominal
CD_EXTRA = 0.15                     # extra centre distance for print tolerance
GEAR_W, RACK_W = 10.0, 8.0
BORE_D, BORE_FLAT = 5.5, 2.3        # D-bore; flat this far from the centre (v2: looser, v1 5.2/2.1 was too tight in PLA)
PINION_LOOSE = 0.15                 # v2: pinion teeth only, this much thinner again (more backlash; rack unchanged)

# ---- motion ------------------------------------------------------------------------
TRAVEL = 18.0
SOCKET_DEPTH = 6.0                  # rack top glues this deep into the plate

# ---- layout ------------------------------------------------------------------------
HEX_IN = 50.0                       # hexagon inradius: 100 mm across flats, corners along +-x
FRAME_T, RING_W = 2.0, 8.0
FOOT_T, BRK_T = 3.0, 4.0
PLATE_T, RIM_T, RIM_H = 3.0, 1.6, 8.0
TUBE_RHO = 44.0                     # tube / pin centres, towards the corners at 0, 120, 240 deg
TUBE_DEG = (0, 120, 240)            # the other three corners would sit behind the motor's cable
TUBE_OD, TUBE_ID = 14.0, 7.2          # bore fits the 6 mm OD springs with ~0.5 mm a side as printed
PIN_D, PIN_LEN = 6.2, 38.0            # plate pins: ~0.35 mm a side in the bore as printed, so they slide, not stick
FIT = 0.3                           # rack-in-guide clearance a side
GUIDE_WALL = 3.0
AX_Y = -13.0                        # motor axis y: puts the rack near the tile centre
LED_D = 5.2
LED_AT = [(0, 40), (0, -40)]        # relative to the hexagon centre: nothing below them but floor
Z_PIN = 33.0                        # height of the M3 stop screw through the guide

# ---- the m1.5 rack the base, guide and plate were printed for (v1/v2) ------------------
# These fix the guide's back wall, the stop-screw hole, the foot pocket and the plate's socket,
# so a v3 rack + pinion drop into the printed base and plate.
V1_CD = 1.5 * 12 / 2 + 0.15         # m1.5 pitch radius + CD_EXTRA
V1_RA = 1.5 * 12 / 2 + 0.85 * 1.5
V1_Y_TIP = AX_Y + V1_CD - 1.0 * 1.5
V1_Y_ROOT = AX_Y + V1_CD + 1.1 * 1.5
V1_Y_BACK = V1_Y_ROOT + 7.0

# ---- derived -----------------------------------------------------------------------
R = MOD * TEETH / 2
RB = R * math.cos(PA)
RA = R + PIN_ADD * MOD
RF = R - PIN_DED * MOD
CD = R + CD_EXTRA
P = math.pi * MOD
S = P / 2 - BACKLASH
S_PIN = S - PINION_LOOSE
assert RACK_ADD * MOD <= R * math.sin(PA) ** 2 + CD_EXTRA, "rack tips would interfere with the pinion flanks"

X_BF = -(GEAR_W / 2 + 2.5)          # bracket front face (pinion sits 2.5 mm in front of it)
X_MOTOR = X_BF - BRK_T              # motor mounting face
Z_FOOT = FRAME_T + FOOT_T           # top of the bracket foot; the motor rests just above it
Z_AX = Z_FOOT + MOTOR_W / 2 + 0.35
MOTOR_TOP = Z_AX + MOTOR_W / 2
Z_STOP = math.ceil(MOTOR_TOP + 1.0)  # tube tops + bracket top: the plate lands here
Z_UNDER = Z_STOP + TRAVEL           # plate underside at rest

Y_PITCH = AX_Y + CD
Y_TIP = Y_PITCH - RACK_ADD * MOD
Y_ROOT = Y_PITCH + RACK_DED * MOD
Y_BACK = V1_Y_BACK                  # rack back face unchanged: it slides on the printed guide's back wall
Y_LOW = max(Y_ROOT, V1_Y_TIP)       # rack front below its first tooth: clears the foot pocket like v1
assert Y_ROOT <= V1_Y_ROOT, "rack's toothed part must reach at least as far forward as the v1 roots"
HALF_ROOT = S / 2 + RACK_DED * MOD * math.tan(PA)
HALF_TIP = S / 2 - RACK_ADD * MOD * math.tan(PA)
assert HALF_TIP > 0.35, "rack tooth tips too thin to print"
assert P - 2 * HALF_ROOT > 0.3, "no root land between rack teeth"

K_TOP = math.ceil((TRAVEL + P) / P)                 # teeth above the rest contact point
U_BOT = Z_AX - P - HALF_ROOT - 0.5                  # rack bottom at rest (same reach below as v1's spare tooth)
U_TEETH_TOP = Z_AX + K_TOP * P + HALF_ROOT
U_NECK = U_TEETH_TOP + 1.5                          # above this the rack narrows to v1's section (plate socket)
assert Z_AX - HALF_ROOT - TRAVEL > FRAME_T + FOOT_T + 1, "lowest tooth would dip into the foot at full press"
assert U_NECK + 2 < Z_STOP + TRAVEL - SOCKET_DEPTH, "rack's wide part runs into the plate socket"
RACK_X0, RACK_X1 = -RACK_W / 2, RACK_W / 2
GX0, GX1 = RACK_X0 - FIT, RACK_X1 + FIT             # guide side walls' inner faces
GY_BACK = V1_Y_BACK + 0.25                          # guide back wall inner face
GY_FRONT = AX_Y + V1_RA + 0.8                       # side walls start here, clear of the (v1, bigger) pinion tips
GUIDE_TOP = Z_UNDER - SOCKET_DEPTH - TRAVEL - 1.5   # the plate's rack socket clears it at full press
Y_SLOT = (V1_Y_ROOT + V1_Y_BACK) / 2                # matches the printed stop-screw hole
SLOT_W = 3.4
PIN_R = SCREW_TAP / 2
SLOT_Z0 = Z_PIN - PIN_R - 0.1                       # at rest the screw holds the rack's slot end
SLOT_Z1 = Z_PIN + PIN_R + TRAVEL + 1.0              # the hard stop lands before the slot's other end

assert U_BOT - TRAVEL > 0.8, "rack would hit the floor at full press"
assert SLOT_Z0 > U_BOT + 3 and SLOT_Z1 < Z_UNDER - SOCKET_DEPTH - 2, "stop slot doesn't fit in the rack"
assert Z_FOOT + 3 < Z_PIN < GUIDE_TOP - 3, "stop screw not in the guide"
assert U_TEETH_TOP < Z_UNDER - SOCKET_DEPTH, "rack teeth run into the socket"
assert GUIDE_TOP > U_BOT + 10, "guide too short to hold the rack at rest"

FOOT = (X_MOTOR - MOTOR_L - 2, GX1 + GUIDE_WALL + 0.7, AX_Y - 23, AX_Y + 23)   # x0, x1, y0, y1: the mechanism's footprint
HX, HY = (FOOT[0] + FOOT[1]) / 2, (FOOT[2] + FOOT[3]) / 2                     # hexagon centre
HEX_RC = HEX_IN / math.cos(math.radians(30))                                  # corner radius
TUBES = [(HX + TUBE_RHO * math.cos(math.radians(a)), HY + TUBE_RHO * math.sin(math.radians(a))) for a in TUBE_DEG]
LEDS = [(HX + x, HY + y) for x, y in LED_AT]


def hex_pts(r_in):
    rc = r_in / math.cos(math.radians(30))
    return [(HX + rc * math.cos(math.radians(60 * k)), HY + rc * math.sin(math.radians(60 * k))) for k in range(6)]


def hex_reach(x, y):
    """How far (x, y) is from the centre towards the nearest hexagon side (inradius units)."""
    return max((x - HX) * math.cos(math.radians(a)) + (y - HY) * math.sin(math.radians(a)) for a in range(30, 360, 60))


def rect_dist(x, y, r):
    x0, x1, y0, y1 = r
    return math.hypot(max(x0 - x, 0, x - x1), max(y0 - y, 0, y - y1))


INNER = HEX_IN - RIM_T                                      # the plate's rim inner faces
for cx in FOOT[:2]:
    for cy in FOOT[2:]:
        assert hex_reach(cx, cy) < INNER - 5, "mechanism too close to the hexagon's edge"
for tx, ty in TUBES:
    assert hex_reach(tx, ty) + TUBE_OD / 2 < INNER - 1, "a tube hits the plate's rim"
    assert rect_dist(tx, ty, FOOT) > TUBE_OD / 2 + 1, "a tube hits the mechanism"
for lx, ly in LEDS:
    assert rect_dist(lx, ly, FOOT) > LED_D / 2 + 3, "LED legs would land on the mechanism"
    assert all(math.hypot(lx - tx, ly - ty) > PIN_D / 2 + LED_D / 2 + 3 for tx, ty in TUBES), "LED hole hits a pin"
    assert hex_reach(lx, ly) + LED_D / 2 < INNER - 1, "LED hole hits the rim"
POCKET = (RACK_X0 - 0.6, RACK_X1 + 0.6, V1_Y_TIP - 0.6, V1_Y_BACK + 0.6)              # rack passes through foot + pad
# motor screws (y, z). The 4th (rack side, top) is left out: its head would meet the
# plate's rack socket at full press. The rack-side bottom one is reached through access
# holes in both guide walls, before the rack goes in.
MOTOR_HOLES = [(AX_Y - HOLE_PITCH / 2, Z_AX - HOLE_PITCH / 2), (AX_Y - HOLE_PITCH / 2, Z_AX + HOLE_PITCH / 2),
               (AX_Y + HOLE_PITCH / 2, Z_AX - HOLE_PITCH / 2)]
ACCESS = (AX_Y + HOLE_PITCH / 2, Z_AX - HOLE_PITCH / 2)

MM = 0.1                            # Fusion's internal unit is the centimetre
tm = None
scratch = None


def pt(x, y, z):
    return adsk.core.Point3D.create(x * MM, y * MM, z * MM)


def vec(x, y, z):
    return adsk.core.Vector3D.create(x, y, z)


def box(x0, y0, z0, x1, y1, z1):
    x0, x1 = sorted((x0, x1))
    y0, y1 = sorted((y0, y1))
    z0, z1 = sorted((z0, z1))
    obb = adsk.core.OrientedBoundingBox3D.create(
        pt((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), vec(1, 0, 0), vec(0, 1, 0),
        (x1 - x0) * MM, (y1 - y0) * MM, (z1 - z0) * MM)
    return tm.createBox(obb)


def rod(p0, p1, r):
    return tm.createCylinderOrCone(pt(*p0), r * MM, pt(*p1), r * MM)


def join(a, *more):
    for b in more:
        tm.booleanOperation(a, b, adsk.fusion.BooleanTypes.UnionBooleanType)
    return a


def cut(a, *more):
    for b in more:
        tm.booleanOperation(a, b, adsk.fusion.BooleanTypes.DifferenceBooleanType)
    return a


def moved(body, matrix):
    b = tm.copy(body)
    tm.transform(b, matrix)
    return b


def translation(dx, dy, dz):
    m = adsk.core.Matrix3D.create()
    m.translation = vec(dx * MM, dy * MM, dz * MM)
    return m


def frame(origin, xaxis, yaxis, zaxis):
    m = adsk.core.Matrix3D.create()
    m.setWithCoordinateSystem(pt(*origin), vec(*xaxis), vec(*yaxis), vec(*zaxis))
    return m


def prism(points, height):
    """A closed polygon in the XY plane, extruded from z = 0 to z = height."""
    sk = scratch.sketches.add(scratch.xYConstructionPlane)
    sk.isComputeDeferred = True
    lines = sk.sketchCurves.sketchLines
    p3 = [adsk.core.Point3D.create(x * MM, y * MM, 0) for x, y in points]
    first = prev = None
    for i in range(len(p3)):
        start = prev.endSketchPoint if prev else p3[0]
        end = first.startSketchPoint if i == len(p3) - 1 else p3[i + 1]
        prev = lines.addByTwoPoints(start, end)
        first = first or prev
    sk.isComputeDeferred = False
    prof = max((sk.profiles.item(i) for i in range(sk.profiles.count)),
               key=lambda p: p.areaProperties().area)
    ext = scratch.features.extrudeFeatures.addSimple(
        prof, adsk.core.ValueInput.createByReal(height * MM),
        adsk.fusion.FeatureOperations.NewBodyFeatureOperation)
    body = ext.bodies.item(0)
    out = tm.copy(body)
    body.deleteMe()
    sk.deleteMe()
    return out


# ---- parts -------------------------------------------------------------------------

def gear_outline():
    inv = lambda a: math.tan(a) - a
    psi = S_PIN / (2 * R)

    def half(rho):                      # half the tooth's angular width at radius rho
        if rho <= RB:
            return psi + inv(PA)        # radial flank below the base circle
        return psi + inv(PA) - inv(math.acos(RB / rho))

    flank = [RF] + ([RB] if RB > RF else []) + [max(RB, RF) + (RA - max(RB, RF)) * i / 6 for i in range(1, 7)]
    step = 2 * math.pi / TEETH
    tip_h, root_h = half(RA), half(RF)
    pts = []
    for k in range(TEETH):
        c = step / 2 + k * step         # a gap faces +x (the rack) at angle 0
        for rho in flank:
            a = c - half(rho)
            pts.append((rho * math.cos(a), rho * math.sin(a)))
        for i in (1, 2):
            a = c - tip_h + 2 * tip_h * i / 3
            pts.append((RA * math.cos(a), RA * math.sin(a)))
        for rho in reversed(flank):
            a = c + half(rho)
            pts.append((rho * math.cos(a), rho * math.sin(a)))
        a0, a1 = c + root_h, c + step - root_h
        for i in (1, 2):
            a = a0 + (a1 - a0) * i / 3
            pts.append((RF * math.cos(a), RF * math.sin(a)))
    return pts


def pinion_local():
    """Gear in its own frame: axis = z, faces at z = 0 and GEAR_W. Also its print pose."""
    g = prism(gear_outline(), GEAR_W)
    bore = rod((0, 0, -1), (0, 0, GEAR_W + 1), BORE_D / 2)
    cut(bore, box(BORE_FLAT, -5, -2, 5, 5, GEAR_W + 2))     # D shape
    return cut(g, bore)


def pinion_to_world(turn=0.0):
    """Local (x, y, z) -> world (y, z, x): gear axis along +x, local angle 0 points at the rack."""
    m = adsk.core.Matrix3D.create()
    m.setToRotation(turn, vec(0, 0, 1), pt(0, 0, 0))
    m.transformBy(frame((-GEAR_W / 2, AX_Y, Z_AX), (0, 1, 0), (0, 0, 1), (1, 0, 0)))
    return m


def rack_local():
    """Rack lying on its side: local x = world z (at rest), local y = world y, local z = thickness.
    This is also how it prints: tooth profile flat on the bed."""
    # v3: no spare tooth below the rest contact (it would dip into the foot at full press);
    # above the teeth the rack necks back to v1's section so it still fits the plate socket
    pts = [(U_BOT, Y_BACK), (U_BOT, Y_LOW), (Z_AX - P / 2, Y_LOW), (Z_AX - P / 2, Y_ROOT)]
    for k in range(0, K_TOP + 1):
        c = Z_AX + k * P
        pts += [(c - HALF_ROOT, Y_ROOT), (c - HALF_TIP, Y_TIP), (c + HALF_TIP, Y_TIP), (c + HALF_ROOT, Y_ROOT)]
    pts += [(U_NECK, Y_ROOT), (U_NECK, V1_Y_ROOT), (Z_UNDER, V1_Y_ROOT), (Z_UNDER, Y_BACK)]
    r = prism(pts, RACK_W)
    return cut(r, box(SLOT_Z0, Y_SLOT - SLOT_W / 2, -1, SLOT_Z1, Y_SLOT + SLOT_W / 2, RACK_W + 1))


def rack_to_world():
    return frame((RACK_X1, 0, 0), (0, 0, 1), (0, 1, 0), (-1, 0, 0))


def bracket():
    fx0, fx1, fy0, fy1 = FOOT
    b = box(fx0, fy0, 0, fx1, fy1, Z_FOOT)                                      # foot, merged into the base
    join(b, box(X_MOTOR, AX_Y - 23, FRAME_T, X_BF, AX_Y + 23, Z_STOP))           # motor plate
    join(b, box(X_BF - 0.5, AX_Y - 23, Z_FOOT, X_BF + 11.5, AX_Y - 20, Z_FOOT + 15))  # buttress
    # rack guide: two side walls and a back wall, open towards the pinion
    join(b, box(X_BF - 0.5, GY_FRONT, Z_FOOT, GX0, GY_BACK, GUIDE_TOP))
    join(b, box(GX1, GY_FRONT, Z_FOOT, GX1 + GUIDE_WALL, GY_BACK, GUIDE_TOP))
    join(b, box(X_BF - 0.5, GY_BACK, Z_FOOT, GX1 + GUIDE_WALL, GY_BACK + GUIDE_WALL, GUIDE_TOP))
    # boss hole, teardrop so it prints upright without support
    r = BOSS_D / 2 + 0.5
    hole = rod((X_MOTOR - 1, AX_Y, Z_AX), (X_BF + 1, AX_Y, Z_AX), r)
    s = math.sqrt(0.5)
    join(hole, tm.createBox(adsk.core.OrientedBoundingBox3D.create(
        pt((X_MOTOR + X_BF) / 2, AX_Y, Z_AX + r * s), vec(1, 0, 0), vec(0, s, s),
        (BRK_T + 2) * MM, r * MM, r * MM)))
    cut(b, hole)
    for y, z in MOTOR_HOLES:
        cut(b, rod((X_MOTOR - 1, y, z), (X_BF + 1, y, z), SCREW_CLEAR / 2))
    y, z = ACCESS                       # screwdriver + screw head pass through both guide walls
    cut(b, rod((X_BF - 0.01, y, z), (GX1 + GUIDE_WALL + 1, y, z), SCREW_HEAD / 2 + 0.4))
    cut(b, rod((GX1 - 0.5, Y_SLOT, Z_PIN), (GX1 + GUIDE_WALL + 1, Y_SLOT, Z_PIN), SCREW_TAP / 2))   # stop screw
    px0, px1, py0, py1 = POCKET
    cut(b, box(px0, py0, -1, px1, py1, Z_FOOT + 0.01))                         # the rack passes through
    return b


def base():
    """Hexagon ring + bars + tubes + the bracket/guide, one print."""
    b = prism(hex_pts(HEX_IN), FRAME_T)
    cut(b, moved(prism(hex_pts(HEX_IN - RING_W), FRAME_T + 2), translation(0, 0, -1)))
    for tx, ty in TUBES:
        dx, dy = tx - HX, ty - HY
        L = math.hypot(dx, dy)
        join(b, tm.createBox(adsk.core.OrientedBoundingBox3D.create(
            pt((HX + tx) / 2, (HY + ty) / 2, FRAME_T / 2), vec(dx / L, dy / L, 0), vec(-dy / L, dx / L, 0),
            L * MM, 8 * MM, FRAME_T * MM)))
    for tx, ty in TUBES:
        join(b, rod((tx, ty, 0), (tx, ty, Z_STOP), TUBE_OD / 2))
    join(b, bracket())
    for tx, ty in TUBES:
        cut(b, rod((tx, ty, FRAME_T), (tx, ty, Z_STOP + 1), TUBE_ID / 2))
    px0, px1, py0, py1 = POCKET
    cut(b, box(px0, py0, -1, px1, py1, Z_FOOT + 0.01))
    return b


def plate():
    p = moved(prism(hex_pts(HEX_IN), PLATE_T), translation(0, 0, Z_UNDER))
    rim = moved(prism(hex_pts(HEX_IN), RIM_H + 0.01), translation(0, 0, Z_UNDER - RIM_H))
    cut(rim, moved(prism(hex_pts(HEX_IN - RIM_T), RIM_H + 2), translation(0, 0, Z_UNDER - RIM_H - 1)))
    join(p, rim)
    for tx, ty in TUBES:
        join(p, rod((tx, ty, Z_UNDER - PIN_LEN), (tx, ty, Z_UNDER + 0.01), PIN_D / 2))
    g, w = 0.15, 2.4
    join(p, box(RACK_X0 - g - w, V1_Y_ROOT - g - w, Z_UNDER - SOCKET_DEPTH, RACK_X1 + g + w, V1_Y_BACK + g + w, Z_UNDER + 0.01))
    cut(p, box(RACK_X0 - g, V1_Y_ROOT - g, Z_UNDER - SOCKET_DEPTH - 1, RACK_X1 + g, V1_Y_BACK + g, Z_UNDER))
    for x, y in LEDS:
        cut(p, rod((x, y, Z_UNDER - 1), (x, y, Z_UNDER + PLATE_T + 1), LED_D / 2))
    return p


def motor():
    m = box(X_MOTOR - MOTOR_L, AX_Y - MOTOR_W / 2, Z_AX - MOTOR_W / 2, X_MOTOR, AX_Y + MOTOR_W / 2, Z_AX + MOTOR_W / 2)
    join(m, rod((X_MOTOR - 0.01, AX_Y, Z_AX), (X_MOTOR + 2, AX_Y, Z_AX), BOSS_D / 2))
    join(m, rod((X_MOTOR, AX_Y, Z_AX), (X_MOTOR + SHAFT_L, AX_Y, Z_AX), 2.0))   # shaft, thinned to clear the D flat
    return m


def stop_screw():
    return rod((GX1 + GUIDE_WALL + 0.01, Y_SLOT, Z_PIN), (GX1 + GUIDE_WALL - 10, Y_SLOT, Z_PIN), SCREW_TAP / 2)


# ---- run ---------------------------------------------------------------------------

def paint(app, design, body, like, rgb, opacity=1.0):
    lib = app.materialLibraries.itemByName("Fusion Appearance Library")
    name = "NihonNoTairu %s %d-%d-%d" % ((like,) + rgb)
    ap = design.appearances.itemByName(name)
    if not ap and lib:
        src = lib.appearances.itemByName(like)
        if src:
            ap = design.appearances.addByCopy(src, name)
            for i in range(ap.appearanceProperties.count):
                prop = ap.appearanceProperties.item(i)
                col = adsk.core.ColorProperty.cast(prop)
                if col and prop.name == "Color":
                    col.value = adsk.core.Color.create(rgb[0], rgb[1], rgb[2], 255)
    if ap:
        body.appearance = ap
    if opacity < 1:
        body.opacity = opacity


def overlap_mm3(a, b):
    try:
        ta = tm.copy(a)
        tm.booleanOperation(ta, tm.copy(b), adsk.fusion.BooleanTypes.IntersectionBooleanType)
        return ta.volume * 1000 if ta.faces.count else 0.0
    except Exception:
        return 0.0          # Fusion refuses to intersect bodies that don't touch


def run(_context):
    global tm, scratch
    app = adsk.core.Application.get()
    tm = adsk.fusion.TemporaryBRepManager.get()
    design = adsk.fusion.Design.cast(app.activeProduct)
    if design and design.attributes.itemByName("steptile", "cad"):
        while design.rootComponent.occurrences.count:
            design.rootComponent.occurrences.item(0).deleteMe()
    else:
        app.documents.add(adsk.core.DocumentTypes.FusionDesignDocumentType)
        design = adsk.fusion.Design.cast(app.activeProduct)
        design.designType = adsk.fusion.DesignTypes.DirectDesignType
        design.attributes.add("steptile", "cad", "built by cad/steptile_cad.py")
    root = design.rootComponent
    report = []

    def say(line):
        report.append(line)
        print(line)

    def component(name):
        occ = root.occurrences.addNewComponent(adsk.core.Matrix3D.create())
        occ.component.name = name
        return occ

    scratch_occ = component("scratch")
    scratch = scratch_occ.component

    pin_l = pinion_local()
    rack_l = rack_local()
    parts = {
        "Base": base(),
        "Rack": moved(rack_l, rack_to_world()),
        "Pinion": moved(pin_l, pinion_to_world()),
        "Plate": plate(),
    }
    stand_ins = {"Motor (stand-in)": motor(), "M3 stop screw (stand-in)": stop_screw()}
    scratch_occ.deleteMe()

    looks = {"Base": (40, 110, 200), "Rack": (235, 140, 30),
             "Pinion": (235, 140, 30), "Plate": (215, 218, 222),
             "Motor (stand-in)": (30, 30, 34), "M3 stop screw (stand-in)": (200, 200, 205)}
    made, occs = {}, {}
    for name, body in list(parts.items()) + list(stand_ins.items()):
        occ = component(name)
        b = occ.component.bRepBodies.add(tm.copy(body))
        b.name = name
        paint(app, design, b, "Plastic - Matte (Black)", looks[name], 0.55 if name == "Plate" else 1.0)
        made[name], occs[name] = b, occ

    say("Nihon no Tairu CAD report")
    say("hexagon: %.0f mm across flats, %.1f across corners; centre at (%.2f, %.2f); tubes at %s"
        % (2 * HEX_IN, 2 * HEX_RC, HX, HY, ", ".join("(%.1f, %.1f)" % t for t in TUBES)))
    say("heights: motor axis z %.2f, motor top %.2f, hard stop z %.1f, plate underside at rest %.1f, tile top %.1f"
        % (Z_AX, MOTOR_TOP, Z_STOP, Z_UNDER, Z_UNDER + PLATE_T))
    say("gear: m%.2g z%d PA%.0f  pitch d %.1f  tip d %.2f  root d %.2f  centre distance %.2f  rotation per press %.0f deg"
        % (MOD, TEETH, math.degrees(PA), 2 * R, 2 * RA, 2 * RF, CD, math.degrees(TRAVEL / R)))
    say("rack: %d teeth, %.1f mm long, rest bottom z %.2f (full press %.2f), slot z %.1f-%.1f, stop screw z %.1f"
        % (K_TOP + 1, Z_UNDER - U_BOT, U_BOT, U_BOT - TRAVEL, SLOT_Z0, SLOT_Z1, Z_PIN))

    # ---- fit checks -------------------------------------------------------------
    def clashes(bodies, label):
        coll = adsk.core.ObjectCollection.create()
        for b in bodies:
            coll.add(b)
        inp = design.createInterferenceInput(coll)
        inp.areCoincidentFacesIncluded = False
        res = design.analyzeInterference(inp)
        n = 0
        for i in range(res.count):
            r = res.item(i)
            vol = r.interferenceBody.volume * 1000
            if vol > 0.01:
                n += 1
                say("  CLASH [%s] %s x %s %.3f mm3" % (label, r.entityOne.name, r.entityTwo.name, vol))
        say("fit check [%s]: %d overlaps among %d bodies" % (label, n, len(bodies)))

    clashes(list(made.values()), "at rest")

    down = translation(0, 0, -TRAVEL)
    tmp = component("full press (temporary)")
    pressed = []
    for name in ("Rack", "Plate"):
        b = tmp.component.bRepBodies.add(moved(parts[name], down))
        b.name = name + " pressed"
        pressed.append(b)
    b = tmp.component.bRepBodies.add(moved(pin_l, pinion_to_world(-TRAVEL / R)))
    b.name = "Pinion turned"
    pressed.append(b)
    still = [made[n] for n in ("Base", "Motor (stand-in)", "M3 stop screw (stand-in)")]
    clashes(still + pressed, "full press")
    tmp.deleteMe()

    worst = 0.0
    for i in range(11):                 # rack/pinion through one full tooth pitch, and a bit
        d = P * i / 10
        v = overlap_mm3(moved(parts["Rack"], translation(0, 0, -d)), moved(pin_l, pinion_to_world(-d / R)))
        worst = max(worst, v)
    say("rack/pinion mesh over one pitch: worst overlap %.4f mm3 (0 = runs free)" % worst)

    for name in ("Base", "Rack", "Pinion", "Plate"):
        say("%-8s %6.1f cm3 solid volume" % (name, made[name].volume))

    # ---- files --------------------------------------------------------------------
    os.makedirs(OUT, exist_ok=True)
    ex = design.exportManager
    ex.execute(ex.createSTEPExportOptions(os.path.join(OUT, "steptile_assembly.step"), root))

    over = adsk.core.Matrix3D.create()
    over.setToRotation(math.pi, vec(1, 0, 0), pt(0, 0, Z_UNDER))
    poses = {
        "base": tm.copy(parts["Base"]),
        "rack": tm.copy(rack_l),
        "pinion": tm.copy(pin_l),
        "plate": moved(moved(parts["Plate"], over), translation(0, 0, -(Z_UNDER - PLATE_T))),
    }
    tmp = component("print poses (temporary)")
    for name, body in poses.items():
        b = tmp.component.bRepBodies.add(body)
        bb = b.boundingBox
        if abs(bb.minPoint.z) > 1e-4:
            b = tmp.component.bRepBodies.add(moved(body, translation(0, 0, -bb.minPoint.z / MM)))
            bb = b.boundingBox
        opt = ex.createSTLExportOptions(b, os.path.join(OUT, "steptile_%s.stl" % name))
        opt.meshRefinement = adsk.fusion.MeshRefinementSettings.MeshRefinementHigh
        ex.execute(opt)
        say("print %-8s %.1f x %.1f x %.1f mm" % (name, (bb.maxPoint.x - bb.minPoint.x) / MM,
            (bb.maxPoint.y - bb.minPoint.y) / MM, (bb.maxPoint.z - bb.minPoint.z) / MM))
    tmp.deleteMe()

    # assembled pose at rest, world mm, for animation: plate + rack move -z by TRAVEL;
    # the pinion turns about +x through (y=AX_Y, z=Z_AX) by -TRAVEL/R rad (right-hand rule)
    anim = os.path.join(OUT, "anim")
    os.makedirs(anim, exist_ok=True)
    for name, fname in (("Base", "base"), ("Plate", "plate"), ("Rack", "rack"), ("Pinion", "pinion"),
                        ("Motor (stand-in)", "motor"), ("M3 stop screw (stand-in)", "screw")):
        opt = ex.createSTLExportOptions(made[name], os.path.join(anim, fname + ".stl"))
        opt.meshRefinement = adsk.fusion.MeshRefinementSettings.MeshRefinementHigh
        ex.execute(opt)
    say("anim: STLs in out/anim at rest, world mm. Plate + rack translate (0, 0, -%.1f) at full press. "
        "Pinion axis through (0, %.2f, %.2f) along +x (pinion spans x %.1f..%.1f); full-press turn %.4f rad (%.1f deg) "
        "about +x, right-hand rule (a tooth at +y moves down). Base, motor, screw stay still."
        % (TRAVEL, AX_Y, Z_AX, -GEAR_W / 2, GEAR_W / 2, -TRAVEL / R, -math.degrees(TRAVEL / R)))

    # ---- pictures -----------------------------------------------------------------
    vp = app.activeViewport
    vp.visualStyle = adsk.core.VisualStyles.ShadedWithVisibleEdgesOnlyVisualStyle

    def shot(name, eye, target=(HX, HY, 35)):
        cam = vp.camera
        cam.isSmoothTransition = False
        cam.target = pt(*target)
        cam.eye = pt(target[0] + eye[0], target[1] + eye[1], target[2] + eye[2])
        cam.upVector = vec(0, 0, 1)
        cam.isFitView = True
        vp.camera = cam
        vp.fit()
        vp.refresh()
        adsk.doEvents()
        vp.saveAsImageFile(os.path.join(OUT, name), 1600, 1200)

    shot("view-tile.png", (130, -180, 120))
    occs["Plate"].isLightBulbOn = False
    shot("view-mechanism.png", (120, -140, 100), (HX, HY, 30))
    occs["Base"].isLightBulbOn = False
    shot("view-mesh-side.png", (250, 0, 0), (0, AX_Y + 5, Z_AX + 5))
    occs["Base"].isLightBulbOn = True
    occs["Plate"].isLightBulbOn = True
    shot("view-tile.png", (130, -180, 120))

    with open(os.path.join(OUT, "report.txt"), "w") as f:
        f.write("\n".join(report) + "\n")
    print("wrote", OUT)
