"""Render 3-view contact sheets (front -Y, 3/4 left, 3/4 right) for every GLB in public/models/ using Cycles GPU."""

import math
import os
import sys
import numpy as np
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import common_blender as cb

MODELS_DIR = os.path.join(SCRIPT_DIR, '..', '..', 'public', 'models')
OUT_DIR = os.environ.get('MUSEO_PREVIEWS', '/tmp/museo-previews')


def _setup_studio(center, radius, min_v):
    scene = bpy.context.scene
    scene.render.resolution_x = 480
    scene.render.resolution_y = 480
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Base Contrast'
    scene.cycles.samples = 20

    # Neutral warm museum studio world
    world = bpy.data.worlds.new('StudioWorld')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    if bg:
        bg.inputs['Color'].default_value = (0.78, 0.76, 0.72, 1.0)
        bg.inputs['Strength'].default_value = 0.85

    # Soft studio floor plane under object (at the foot of the model)
    bpy.ops.mesh.primitive_plane_add(size=max(8.0, radius * 10.0), location=(center.x, center.y, min_v.z))
    fl = bpy.context.active_object
    fmat = bpy.data.materials.new('FloorMat')
    fmat.use_nodes = True
    bsdf = fmat.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (0.62, 0.60, 0.56, 1.0)
    bsdf.inputs['Roughness'].default_value = 0.82
    fl.data.materials.append(fmat)

    def _area(name, loc, energy, size, color=(1.0, 0.97, 0.92)):
        ld = bpy.data.lights.new(name=name, type='AREA')
        ld.energy = energy
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        direction = center - Vector(loc)
        lo.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        bpy.context.collection.objects.link(lo)

    d = max(1.6, radius * 3.0)
    scale_e = d * d * 28.0
    _area('Key', (center.x + d * 0.8, center.y - d * 1.1, center.z + d * 0.9), scale_e, d * 0.9, (1.0, 0.96, 0.90))
    _area('Fill', (center.x - d * 1.1, center.y - d * 0.7, center.z + d * 0.4), scale_e * 0.45, d * 1.1, (0.90, 0.94, 1.0))
    _area('Rim', (center.x, center.y + d * 1.2, center.z + d * 0.8), scale_e * 0.6, d * 0.8, (1.0, 0.98, 0.95))

    cam_d = bpy.data.cameras.new('Cam')
    cam_d.lens = 50.0
    cam = bpy.data.objects.new('Cam', cam_d)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam
    return cam


def _render_sheet(glb_path, out_png):
    cb.clear_scene()
    cb.enable_cycles_gpu(samples=20)
    bpy.ops.import_scene.gltf(filepath=glb_path)

    meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    if not meshes:
        print(f'[preview] No meshes in {glb_path}')
        return

    min_v, max_v = cb.world_bbox(meshes)
    center = (min_v + max_v) * 0.5
    size = max_v - min_v
    radius = max(0.08, max(size.x, size.y, size.z) * 0.55)
    dist = radius * 3.65

    cam = _setup_studio(center, radius, min_v)

    # 3 views: FRONT (-Y Blender = +Z Three.js!), 3/4 front-left, 3/4 front-right
    angles = [
        (0.0, 0.14),     # exact front (-Y)
        (0.75, 0.24),    # 3/4 left
        (-1.15, 0.28),   # 3/4 right/back check
    ]
    tmp_paths = []
    for idx, (az, el) in enumerate(angles):
        px = center.x + math.sin(az) * math.cos(el) * dist
        py = center.y - math.cos(az) * math.cos(el) * dist
        pz = max(0.06, center.z + math.sin(el) * dist)
        cam.location = (px, py, pz)
        direction = center - cam.location
        cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        tmp_p = f'/tmp/prev_{idx}.png'
        bpy.context.scene.render.filepath = tmp_p
        bpy.ops.render.render(write_still=True)
        tmp_paths.append(tmp_p)

    # Stitch horizontally with Blender images + numpy
    imgs = [bpy.data.images.load(p) for p in tmp_paths]
    w, h = imgs[0].size[0], imgs[0].size[1]
    sheet = np.zeros((h, w * 3, 4), dtype=np.float32)
    for i, im in enumerate(imgs):
        buf = np.empty(w * h * 4, dtype=np.float32)
        im.pixels.foreach_get(buf)
        sheet[:, i * w:(i + 1) * w, :] = buf.reshape((h, w, 4))
        bpy.data.images.remove(im)

    out_img = bpy.data.images.new('sheet', width=w * 3, height=h, alpha=False)
    out_img.pixels.foreach_set(sheet.ravel())
    out_img.filepath_raw = out_png
    out_img.file_format = 'PNG'
    out_img.save()
    bpy.data.images.remove(out_img)
    print(f'[preview] Saved {out_png}')


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    targets = set(sys.argv[sys.argv.index('--') + 1:]) if '--' in sys.argv else set()
    for fname in sorted(os.listdir(MODELS_DIR)):
        if not fname.endswith('.glb'):
            continue
        key = fname[:-4]
        if targets and key not in targets:
            continue
        _render_sheet(os.path.join(MODELS_DIR, fname), os.path.join(OUT_DIR, f'{key}.png'))
    print('[preview] Done.')


if __name__ == '__main__':
    main()
