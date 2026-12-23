# Blender -b --factory-startup -P encode.py -- <frame dir> <out.mp4> [fps]    joins rendered frames into one high quality H.264 file
import bpy, sys, os
d, out, *r = sys.argv[sys.argv.index("--")+1:]
fs = sorted(f for f in os.listdir(d) if f.endswith(".jpg")); s = bpy.context.scene
im = bpy.data.images.load(os.path.join(os.path.abspath(d), fs[0])); w, h = im.size
se = s.sequence_editor_create(); col = se.strips if hasattr(se, "strips") else se.sequences
st = col.new_image("f", os.path.join(os.path.abspath(d), fs[0]), 1, 1)
for f in fs[1:]: st.elements.append(f)
st.frame_final_duration = len(fs)
R = s.render; R.resolution_x, R.resolution_y, R.resolution_percentage = w, h, 100; R.fps = int(r[0]) if r else 30; s.frame_start, s.frame_end = 1, len(fs)
s.view_settings.view_transform = "Standard"; s.sequencer_colorspace_settings.name = "sRGB"
i = R.image_settings
if hasattr(i, "media_type"): i.media_type = "VIDEO"
i.file_format = "FFMPEG"; F = R.ffmpeg; F.format = "MPEG4"; F.codec = "H264"; F.constant_rate_factor = "PERC_LOSSLESS"; F.ffmpeg_preset = "GOOD"; F.gopsize = 15; F.audio_codec = "NONE"
R.filepath = os.path.abspath(out); R.use_file_extension = False; bpy.ops.render.render(animation=True); print("ENCODED", len(fs), "frames", w, h)
