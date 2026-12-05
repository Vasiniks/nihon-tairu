"""Builds the Nihon no Tairu pitch animation scene in Blender (5.2, EEVEE).

Run inside Blender (Text editor > Run, or exec(open(path).read())). It clears the
current scene, imports cad/out/anim/*.stl (mm -> m, scale 0.001), sets materials,
lights, camera and the animation, and saves media/blender/steptile.blend.

Motion data is from cad/out/report.txt and cad/steptile_cad.py:
  plate + rack translate (0, 0, -18 mm) at full press
  pinion turns -2.0 rad about +x through (0, -13.0, 26.5) mm
  LED holes at hexagon centre (-19.75, -13.0) + (0, +-40) mm, plate top z 70 mm
Everything is driven from custom properties on the empty "CTRL":
  press 0..1 (plate, rack, pinion, motor shaft), flash 0..1 (LEDs), xray 0..1 (plate).
"""
import math
import os

import bmesh
import bpy
from mathutils import Matrix, Vector

REPO = "/Users/admin/Documents/GitHub/nihonnotairu"
ANIM = os.path.join(REPO, "cad", "out", "anim")
BLEND = os.path.join(REPO, "media", "blender", "steptile.blend")
MM = 0.001

# ---- CAD numbers (mm) ---------------------------------------------------------------
HX, HY = -19.75, -13.0             # hexagon centre
AX_Y, Z_AX = -13.0, 26.5           # pinion / motor axis (along +x)
TRAVEL = 18.0
PIN_TURN = -2.0                    # rad at full press
LEDS = [((HX, HY + 40.0), "red"), ((HX, HY - 40.0), "yellow")]
LED_D = 5.2
TOP = 70.0                         # tile top at rest
UNDER = 67.0                       # plate underside at rest
X_MOTOR = -11.5                    # motor mounting face

# ---- timeline (30 fps) -----------------------------------------------------------------
FPS = 30
F_END = 418
STEPS = [30, 90, 198, 252, 380]    # frame where each press starts
PRESS, HOLD, BACK = 6, 8, 12       # 0.2 s ease-in, ~0.25 s hold, 0.4 s spring back


def srgb(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


# ---- helpers ---------------------------------------------------------------------------
def clear():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras,
                 bpy.data.actions, bpy.data.node_groups, bpy.data.worlds, bpy.data.images):
        for d in list(coll):
            try:
                coll.remove(d)
            except Exception:
                pass


def import_stl(name):
    win = bpy.context.window_manager.windows[0]
    area = next((a for a in win.screen.areas if a.type == "VIEW_3D"), win.screen.areas[0])
    with bpy.context.temp_override(window=win, area=area):
        bpy.ops.wm.stl_import(filepath=os.path.join(ANIM, name + ".stl"), global_scale=MM)
    o = bpy.context.selected_objects[0]
    o.name = o.data.name = name
    o.select_set(False)
    # the importer puts global_scale on the object; bake it into the mesh (metres, scale 1)
    o.data.transform(Matrix.Diagonal(tuple(o.scale) + (1.0,)))
    o.scale = (1, 1, 1)
    for p in o.data.polygons:
        p.use_smooth = False
    return o


def set_origin(o, p_mm):
    p = Vector(p_mm) * MM
    o.data.transform(Matrix.Translation(-p))
    o.location = p


def fcurves_of(idblock):
    ad = idblock.animation_data
    act = ad.action
    try:
        return act.fcurves
    except AttributeError:
        from bpy_extras import anim_utils
        return anim_utils.action_get_channelbag_for_slot(act, ad.action_slot).fcurves


def key(idblock, path, frame, value, interp="BEZIER", easing="AUTO", index=-1):
    """Insert a key and set the interpolation of the segment that starts at it."""
    if path.startswith('["'):
        idblock[path[2:-2]] = value
    elif index >= 0:
        getattr(idblock, path)[index] = value
    else:
        setattr(idblock, path, value)
    idblock.keyframe_insert(data_path=path, frame=frame, index=index)
    for fc in fcurves_of(idblock):
        if fc.data_path == path and (index < 0 or fc.array_index == index):
            for kp in fc.keyframe_points:
                if abs(kp.co.x - frame) < 1e-3:
                    kp.interpolation = interp
                    kp.easing = easing
                    if interp == "BEZIER":
                        kp.handle_left_type = kp.handle_right_type = "AUTO_CLAMPED"


def node_key(sock, frame, value, interp="BEZIER", easing="AUTO", owner=None):
    sock.default_value = value
    sock.keyframe_insert("default_value", frame=frame)
    if owner is not None:
        for fc in fcurves_of(owner):
            for kp in fc.keyframe_points:
                if abs(kp.co.x - frame) < 1e-3:
                    kp.interpolation = interp
                    kp.easing = easing


def drive(idblock, path, expr, variables, index=-1):
    fc = idblock.driver_add(path, index) if index >= 0 else idblock.driver_add(path)
    d = fc.driver
    d.type = "SCRIPTED"
    for name, target, dpath in variables:
        v = d.variables.new()
        v.name = name
        v.type = "SINGLE_PROP"
        v.targets[0].id_type = "OBJECT"
        v.targets[0].id = target
        v.targets[0].data_path = dpath
    d.expression = expr
    return fc


def principled(m):
    return next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")


def new_mat(name, rgb, rough=0.4, metal=0.0, coat=0.0):
    m = bpy.data.materials.new(name)
    try:
        m.use_nodes = True
    except Exception:
        pass
    b = principled(m)
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if coat:
        b.inputs["Coat Weight"].default_value = coat
        b.inputs["Coat Roughness"].default_value = 0.2
    m.diffuse_color = (*rgb, 1)
    return m


def link(nt, a, b):
    nt.links.new(a, b)


# ---- build -------------------------------------------------------------------------------
clear()
sc = bpy.context.scene
sc.name = "StepTile"
sc.unit_settings.system = "METRIC"
sc.unit_settings.scale_length = 1.0
sc.unit_settings.length_unit = "MILLIMETERS"
sc.render.fps = FPS
sc.render.fps_base = 1.0
sc.frame_start, sc.frame_end = 1, F_END

parts = {n: import_stl(n) for n in ["base", "plate", "rack", "pinion", "motor", "screw"]}
base, plate, rack, pinion, motor, screw = (parts[n] for n in ["base", "plate", "rack", "pinion", "motor", "screw"])
set_origin(pinion, (0.0, AX_Y, Z_AX))

# split the motor shaft off the stand-in so it can turn with the pinion
bm = bmesh.new()
bm.from_mesh(motor.data)
bm.faces.ensure_lookup_table()
x_boss = (X_MOTOR + 2.0 - 0.02) * MM


def on_shaft(v):
    return v.co.x >= x_boss and math.hypot(v.co.y - AX_Y * MM, v.co.z - Z_AX * MM) <= 2.15 * MM


shaft_idx = {f.index for f in bm.faces if all(on_shaft(v) for v in f.verts)}
bm2 = bm.copy()
bm2.faces.ensure_lookup_table()
bmesh.ops.delete(bm2, geom=[f for f in bm2.faces if f.index not in shaft_idx], context="FACES")
bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.index in shaft_idx], context="FACES")
loose = [v for v in bm.verts if not v.link_faces]
bmesh.ops.delete(bm, geom=loose, context="VERTS")
bm.to_mesh(motor.data)
bm.free()
shaft_me = bpy.data.meshes.new("shaft")
bm2.to_mesh(shaft_me)
bm2.free()
shaft = bpy.data.objects.new("shaft", shaft_me)
sc.collection.objects.link(shaft)
set_origin(shaft, (0.0, AX_Y, Z_AX))
shaft.parent = motor
print("shaft faces", len(shaft_idx))

# ---- materials ---------------------------------------------------------------------------
BLUE = srgb("#1d3f9e")
ORANGE = srgb("#ff6a14")
GREY = srgb("#d8d8d3")

m_base = new_mat("PLA deep blue", BLUE, rough=0.38)
m_orange = new_mat("PLA orange", ORANGE, rough=0.36)
m_steel = new_mat("Steel", srgb("#b4b8bd"), rough=0.32, metal=1.0)
base.data.materials.append(m_base)
rack.data.materials.append(m_orange)
pinion.data.materials.append(m_orange)
screw.data.materials.append(m_steel)

# plate: light grey PLA with an x-ray mode (alpha = 1 - xray * (0.9 - 0.55 * facing))
m_plate = new_mat("PLA light grey (x-ray)", GREY, rough=0.42)
m_plate.surface_render_method = "BLENDED"
m_plate.use_transparency_overlap = False
m_plate.use_transparent_shadow = True
nt = m_plate.node_tree
b = principled(m_plate)
lw = nt.nodes.new("ShaderNodeLayerWeight")
lw.inputs["Blend"].default_value = 0.35
mul = nt.nodes.new("ShaderNodeMath"); mul.operation = "MULTIPLY_ADD"
mul.inputs[1].default_value = -0.14; mul.inputs[2].default_value = 0.985
link(nt, lw.outputs["Facing"], mul.inputs[0])
xr = nt.nodes.new("ShaderNodeMath"); xr.operation = "MULTIPLY"; xr.name = "xray"
link(nt, mul.outputs[0], xr.inputs[0])
inv = nt.nodes.new("ShaderNodeMath"); inv.operation = "SUBTRACT"; inv.inputs[0].default_value = 1.0
link(nt, xr.outputs[0], inv.inputs[1])
link(nt, inv.outputs[0], b.inputs["Alpha"])
plate.data.materials.append(m_plate)

# motor: black anodised body, silver front face + boss (object space x)
m_motor = bpy.data.materials.new("Motor black / silver face")
try:
    m_motor.use_nodes = True
except Exception:
    pass
nt = m_motor.node_tree
blk = principled(m_motor)
blk.inputs["Base Color"].default_value = (*srgb("#141518"), 1)
blk.inputs["Metallic"].default_value = 0.75
blk.inputs["Roughness"].default_value = 0.36
sil = nt.nodes.new("ShaderNodeBsdfPrincipled")
sil.inputs["Base Color"].default_value = (*srgb("#c9ccd0"), 1)
sil.inputs["Metallic"].default_value = 1.0
sil.inputs["Roughness"].default_value = 0.3
tc = nt.nodes.new("ShaderNodeTexCoord")
sep = nt.nodes.new("ShaderNodeSeparateXYZ")
gt = nt.nodes.new("ShaderNodeMath"); gt.operation = "GREATER_THAN"; gt.inputs[1].default_value = (X_MOTOR - 3.0) * MM
mix = nt.nodes.new("ShaderNodeMixShader")
outn = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
link(nt, tc.outputs["Object"], sep.inputs[0])
link(nt, sep.outputs["X"], gt.inputs[0])
link(nt, gt.outputs[0], mix.inputs[0])
link(nt, blk.outputs[0], mix.inputs[1])
link(nt, sil.outputs[0], mix.inputs[2])
link(nt, mix.outputs[0], outn.inputs["Surface"])
m_motor.diffuse_color = (0.02, 0.02, 0.02, 1)
motor.data.materials.append(m_motor)

# shaft: silver with a dark flat so its rotation reads
m_shaft = new_mat("Shaft silver", srgb("#e2e5e8"), rough=0.35, metal=0.7)
nt = m_shaft.node_tree
b = principled(m_shaft)
tc = nt.nodes.new("ShaderNodeTexCoord")
sep = nt.nodes.new("ShaderNodeSeparateXYZ")
at = nt.nodes.new("ShaderNodeMath"); at.operation = "ARCTAN2"
lt = nt.nodes.new("ShaderNodeMath"); lt.operation = "LESS_THAN"; lt.inputs[1].default_value = -1.9
mx = nt.nodes.new("ShaderNodeMix"); mx.data_type = "RGBA"
mx.inputs["A"].default_value = (*srgb("#e2e5e8"), 1)
mx.inputs["B"].default_value = (*srgb("#2a2c30"), 1)
link(nt, tc.outputs["Object"], sep.inputs[0])
link(nt, sep.outputs["Z"], at.inputs[0])
link(nt, sep.outputs["Y"], at.inputs[1])
link(nt, at.outputs[0], lt.inputs[0])
link(nt, lt.outputs[0], mx.inputs["Factor"])
link(nt, mx.outputs["Result"], b.inputs["Base Color"])
shaft.data.materials.append(m_shaft)

# ---- control empty + drivers ----------------------------------------------------------
ctrl = bpy.data.objects.new("CTRL", None)
sc.collection.objects.link(ctrl)
ctrl.empty_display_size = 0.01
ctrl.location = (HX * MM, HY * MM, 0.09)
for p in ("press", "flash", "xray"):
    ctrl[p] = 0.0

P = [("p", ctrl, '["press"]')]
drive(plate, "location", "-%g*p" % (TRAVEL * MM), P, index=2)
drive(rack, "location", "-%g*p" % (TRAVEL * MM), P, index=2)
drive(pinion, "rotation_euler", "%g*p" % PIN_TURN, P, index=0)
drive(shaft, "rotation_euler", "%g*p" % PIN_TURN, P, index=0)
drive(m_plate.node_tree.nodes["xray"].inputs[1], "default_value", "x", [("x", ctrl, '["xray"]')])

# ---- LEDs: emissive domes in the plate's holes, parented to the plate --------------------
LED_COL = {"red": srgb("#ff1a0a"), "yellow": srgb("#ffb40a")}
for (lx, ly), col in LEDS:
    rgb = LED_COL[col]
    m = new_mat("LED " + col, rgb, rough=0.15)
    b = principled(m)
    b.inputs["Emission Color"].default_value = (*rgb, 1)
    b.inputs["Transmission Weight"].default_value = 0.3
    drive(b.inputs["Emission Strength"], "default_value", "0.5+30*f", [("f", ctrl, '["flash"]')])
    bm = bmesh.new()
    r = (LED_D / 2 - 0.15) * MM
    # dome (squashed sphere) on a short body that sits in the hole
    bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=16, radius=r,
                              matrix=Matrix.Diagonal((1, 1, 0.55, 1)))
    bmesh.ops.create_cone(bm, cap_ends=True, segments=32, radius1=r, radius2=r, depth=4.0 * MM,
                          matrix=Matrix.Translation((0, 0, -2.0 * MM)))
    me = bpy.data.meshes.new("LED " + col)
    bm.to_mesh(me)
    bm.free()
    for poly in me.polygons:
        poly.use_smooth = True
    o = bpy.data.objects.new("LED " + col, me)
    sc.collection.objects.link(o)
    o.location = (lx * MM, ly * MM, (TOP + 0.2) * MM)
    o.parent = plate
    me.materials.append(m)
    L = bpy.data.lights.new("LED glow " + col, "POINT")
    L.color = rgb
    L.shadow_soft_size = 1.5 * MM
    lo = bpy.data.objects.new("LED glow " + col, L)
    sc.collection.objects.link(lo)
    lo.location = (lx * MM, ly * MM, (TOP + 3.0) * MM)
    lo.parent = plate
    drive(L, "energy", "0.011*f", [("f", ctrl, '["flash"]')])

# ---- step cycles ---------------------------------------------------------------------------
key(ctrl, '["press"]', 1, 0.0, "CONSTANT")
key(ctrl, '["flash"]', 1, 0.0, "CONSTANT")
for t in STEPS:
    b0, b1, b2 = t + PRESS, t + PRESS + HOLD, t + PRESS + HOLD + BACK
    key(ctrl, '["press"]', t, 0.0, "QUAD", "EASE_IN")
    key(ctrl, '["press"]', b0, 1.0, "CONSTANT")
    key(ctrl, '["press"]', b1, 1.0, "CUBIC", "EASE_OUT")
    key(ctrl, '["press"]', b2, 0.0, "CONSTANT")
    key(ctrl, '["flash"]', b0 - 1, 0.0, "LINEAR")
    key(ctrl, '["flash"]', b0, 1.0, "LINEAR")
    key(ctrl, '["flash"]', b1, 0.75, "EXPO", "EASE_OUT")
    key(ctrl, '["flash"]', b2 + 2, 0.0, "CONSTANT")

# x-ray in for the close-up, out for the exploded view
key(ctrl, '["xray"]', 1, 0.0, "CONSTANT")
key(ctrl, '["xray"]', 142, 0.0, "SINE", "EASE_IN_OUT")
key(ctrl, '["xray"]', 172, 1.0, "CONSTANT")
key(ctrl, '["xray"]', 284, 1.0, "SINE", "EASE_IN_OUT")
key(ctrl, '["xray"]', 312, 0.0, "CONSTANT")

# ---- exploded view (delta_location, staggered) --------------------------------------------
EXPLODE = [  # object, offset mm, start frame
    (screw, (16, 0, 0), 314),
    (pinion, (34, 0, 0), 316),
    (motor, (-24, 0, 0), 316),
    (rack, (0, 0, 44), 318),
    (plate, (0, 0, 74), 314),
]
for o, off, f0 in EXPLODE:
    for i in range(3):
        if off[i]:
            key(o, "delta_location", 1, 0.0, "CONSTANT", index=i)
            key(o, "delta_location", f0, 0.0, "CUBIC", "EASE_IN_OUT", index=i)
            key(o, "delta_location", f0 + 24, off[i] * MM, "CONSTANT", index=i)
            key(o, "delta_location", 352 + (f0 - 314) // 2, off[i] * MM, "CUBIC", "EASE_IN_OUT", index=i)
            key(o, "delta_location", 376 - (f0 - 314) // 2, 0.0, "CONSTANT", index=i)

# ---- stage: ground, world, lights ---------------------------------------------------------
bm = bmesh.new()
bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=3.0)
gme = bpy.data.meshes.new("ground")
bm.to_mesh(gme)
bm.free()
ground = bpy.data.objects.new("ground", gme)
sc.collection.objects.link(ground)
ground.location = (HX * MM, HY * MM, -0.05 * MM)
m_ground = new_mat("Studio floor", srgb("#30343b"), rough=0.6)
principled(m_ground).inputs["Specular IOR Level"].default_value = 0.25
ground.data.materials.append(m_ground)

world = bpy.data.worlds.new("Studio")
sc.world = world
try:
    world.use_nodes = True
except Exception:
    pass
bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
bg.inputs["Color"].default_value = (*srgb("#4a505a"), 1)
bg.inputs["Strength"].default_value = 0.45

C = Vector((HX * MM, HY * MM, 0.035))


def area_light(name, offset, power, size, color=(1, 1, 1), size_y=None):
    L = bpy.data.lights.new(name, "AREA")
    L.energy = power
    L.color = color
    if size_y:
        L.shape = "RECTANGLE"
        L.size, L.size_y = size, size_y
    else:
        L.size = size
    o = bpy.data.objects.new(name, L)
    sc.collection.objects.link(o)
    o.location = C + Vector(offset)
    d = (C - o.location).normalized()
    o.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    return o


area_light("Key", (-0.32, -0.42, 0.52), 13.0, 0.32, (1.0, 0.95, 0.88))
area_light("Fill", (0.52, -0.22, 0.22), 3.5, 0.45, (0.85, 0.92, 1.0))
area_light("Rim", (0.15, 0.55, 0.32), 22.0, 0.5, (0.9, 0.95, 1.0), size_y=0.12)
area_light("Top", (0.0, 0.0, 0.7), 3.0, 0.6)

# ---- camera rig: pivot (orbit centre = look-at point) + camera (local dolly), Track To pivot ----
pivot = bpy.data.objects.new("CamPivot", None)
sc.collection.objects.link(pivot)
pivot.empty_display_size = 0.005
cam_data = bpy.data.cameras.new("Camera")
cam_data.lens = 50
cam_data.clip_start = 0.005
cam_data.clip_end = 20
cam_data.dof.use_dof = True
cam_data.dof.focus_object = pivot
cam = bpy.data.objects.new("Camera", cam_data)
sc.collection.objects.link(cam)
cam.parent = pivot
tr = cam.constraints.new("TRACK_TO")
tr.target = pivot
tr.track_axis = "TRACK_NEGATIVE_Z"
tr.up_axis = "UP_Y"
sc.camera = cam

# (frame, azimuth deg (0 = from -y, 90 = from +x), distance m, elevation deg, look-at mm, f-stop,
#  interpolation of the segment that starts here)
SHOTS = [
    (1, -42, 0.335, 29, (HX, HY, 34), 11, "LINEAR"),
    (138, 24, 0.335, 29, (HX, HY, 34), 11, "BEZIER"),
    (194, 30, 0.17, 23, (0.0, -6.0, 32.0), 22, "LINEAR"),
    (278, 40, 0.16, 25, (0.0, -6.0, 32.0), 22, "BEZIER"),
    (320, 24, 0.500, 22, (HX, HY, 72), 11, "LINEAR"),
    (370, 34, 0.480, 23, (HX, HY, 68), 11, "BEZIER"),
    (404, 44, 0.335, 29, (HX, HY, 36), 11, "LINEAR"),
    (F_END, 48, 0.330, 29, (HX, HY, 36), 11, "LINEAR"),
]
for f, az, dist, el, tgt, fstop, interp in SHOTS:
    key(pivot, "rotation_euler", f, math.radians(az), interp, index=2)
    for i in range(3):
        key(pivot, "location", f, tgt[i] * MM, interp, index=i)
    key(cam, "location", f, 0.0, interp, index=0)
    key(cam, "location", f, -dist * math.cos(math.radians(el)), interp, index=1)
    key(cam, "location", f, dist * math.sin(math.radians(el)), interp, index=2)
    cam_data.dof.aperture_fstop = fstop
    cam_data.dof.keyframe_insert("aperture_fstop", frame=f)

# ---- render settings --------------------------------------------------------------------
r = sc.render
try:
    r.engine = "BLENDER_EEVEE"
except TypeError as e:
    print(e)
r.resolution_x, r.resolution_y, r.resolution_percentage = 1920, 1080, 100
ee = sc.eevee
ee.taa_render_samples = 32
ee.use_shadows = True
ee.shadow_ray_count = 2
ee.shadow_step_count = 8
ee.use_raytracing = False
ee.use_fast_gi = True
sc.view_settings.view_transform = "AgX"
sc.view_settings.look = "AgX - Medium High Contrast"
sc.view_settings.exposure = -0.55
r.film_transparent = False
r.use_motion_blur = False

# ---- compositor: soft bloom so the LEDs glow --------------------------------------------------
try:
    ng = bpy.data.node_groups.new("StepTile comp", "CompositorNodeTree")
    ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    rl = ng.nodes.new("CompositorNodeRLayers")
    gl = ng.nodes.new("CompositorNodeGlare")
    gl.inputs["Type"].default_value = "Bloom"
    gl.inputs["Quality"].default_value = "High"
    gl.inputs["Threshold"].default_value = 4.0
    gl.inputs["Strength"].default_value = 0.5
    gl.inputs["Size"].default_value = 0.45
    go = ng.nodes.new("NodeGroupOutput")
    ng.links.new(rl.outputs["Image"], gl.inputs["Image"])
    ng.links.new(gl.outputs[0], go.inputs[0])
    sc.compositing_node_group = ng
    r.use_compositing = True
except Exception as e:
    print("compositor skipped:", e)

# default output: H.264 MP4 next to this file's parent (media/). The pitch render was made as a
# PNG sequence with render_frames.py and encoded with ffmpeg.
try:
    r.image_settings.media_type = "VIDEO"
    r.image_settings.file_format = "FFMPEG"
    r.ffmpeg.format = "MPEG4"
    r.ffmpeg.codec = "H264"
    r.ffmpeg.constant_rate_factor = "HIGH"
    r.ffmpeg.ffmpeg_preset = "GOOD"
    r.ffmpeg.audio_codec = "NONE"
    r.filepath = "//../steptile_mechanism.mp4"
except Exception as e:
    print("ffmpeg output not set:", e)

sc.frame_set(1)
print("built", len(bpy.data.objects), "objects")
bpy.ops.wm.save_as_mainfile(filepath=BLEND)
print("saved", BLEND)
