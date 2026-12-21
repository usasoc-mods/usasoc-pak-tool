# Blender runs this when you click "Open in Blender": it loads the model and shows only the detailed LOD.
import re
import sys

import addon_utils
import bpy

path = sys.argv[sys.argv.index('--') + 1]

# Keep the welcome screen from covering the model, this one time.
view = bpy.context.preferences.view
splash, dirty = view.show_splash, bpy.context.preferences.is_dirty
view.show_splash = False

# The cube, light and camera of a new scene.
for ob in list(bpy.data.objects):
    if ob.name in {'Cube', 'Light', 'Camera'}:
        bpy.data.objects.remove(ob)

if hasattr(bpy.ops.wm, 'fbx_import'):       # Blender 4.5 and newer
    bpy.ops.wm.fbx_import(filepath=path)
else:
    addon_utils.enable('io_scene_fbx')
    bpy.ops.import_scene.fbx(filepath=path)

shown = []
for ob in bpy.context.scene.objects:
    lod = re.search(r'_LOD(\d+)', ob.name)
    ob.hide_set(ob.type == 'MESH' and bool(lod) and int(lod.group(1)) > 0)
    ob.select_set(ob.type == 'MESH' and not ob.hide_get())
    if ob.type == 'EMPTY':
        ob.empty_display_size = 0.05        # slot points come in a meter long
    if ob.select_get():
        shown.append(ob)
if shown:
    bpy.context.view_layer.objects.active = shown[0]


def frame_model():
    view.show_splash = splash
    bpy.context.preferences.is_dirty = dirty
    for window in bpy.context.window_manager.windows:
        for area in window.screen.areas:
            if area.type == 'VIEW_3D':
                region = next(r for r in area.regions if r.type == 'WINDOW')
                with bpy.context.temp_override(window=window, area=area, region=region):
                    bpy.ops.view3d.view_selected()


bpy.app.timers.register(frame_model, first_interval=0.5)
