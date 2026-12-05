"""Render steptile.blend to a PNG sequence (headless).

  Blender -b media/blender/steptile.blend -P media/blender/render_frames.py -- OUT_DIR [START END [STEP [PCT]]]

then encode, e.g.
  ffmpeg -framerate 30 -i OUT_DIR/f_%04d.png -c:v libx264 -crf 20 -preset slow -pix_fmt yuv420p \
         -movflags +faststart media/steptile_mechanism.mp4
"""
import sys

import bpy

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
out = args[0]
sc = bpy.context.scene
start = int(args[1]) if len(args) > 1 else sc.frame_start
end = int(args[2]) if len(args) > 2 else sc.frame_end
step = int(args[3]) if len(args) > 3 else 1
pct = int(args[4]) if len(args) > 4 else 100

r = sc.render
r.image_settings.media_type = "IMAGE"
r.image_settings.file_format = "PNG"
r.image_settings.color_depth = "8"
r.image_settings.compression = 15
r.resolution_percentage = pct
sc.frame_start, sc.frame_end, sc.frame_step = start, end, step
r.filepath = out.rstrip("/") + "/f_####"
r.use_overwrite = False
r.use_placeholder = True
bpy.ops.render.render(animation=True)
