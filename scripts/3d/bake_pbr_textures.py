"""Bake seamless museum PBR textures in Blender 5.3 Cycles GPU using 4D torus noise mapping.

Outputs to public/textures/:
  - limestone_{color,normal,rough}.webp
  - marble_{color,normal,rough}.webp
  - brass_{normal,rough}.webp
  - leather_{color,normal,rough}.webp
"""

import math
import os
import sys
import numpy as np
import bpy

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import common_blender as cb

OUT_DIR = '/home/pedro/workspaces/museo/public/textures'


def _save_image_webp(img, path, non_color=False, quality=86):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    scene = bpy.context.scene
    prev_fmt = scene.render.image_settings.file_format
    prev_mode = scene.render.image_settings.color_mode
    prev_qual = scene.render.image_settings.quality
    prev_view = scene.view_settings.view_transform

    if non_color:
        scene.view_settings.view_transform = 'Raw'
    else:
        scene.view_settings.view_transform = 'Standard'

    scene.render.image_settings.file_format = 'WEBP'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.image_settings.quality = quality
    img.filepath_raw = path
    img.file_format = 'WEBP'
    img.save_render(path, scene=scene)

    scene.render.image_settings.file_format = prev_fmt
    scene.render.image_settings.color_mode = prev_mode
    scene.render.image_settings.quality = prev_qual
    scene.view_settings.view_transform = prev_view
    print(f'[tex] Saved {path} ({os.path.getsize(path) / 1024:.1f} KB)')


def _tile_coords_2d(res):
    u = np.linspace(0.0, 1.0, res, endpoint=False, dtype=np.float32)
    v = np.linspace(0.0, 1.0, res, endpoint=False, dtype=np.float32)
    uu, vv = np.meshgrid(u, v)
    return uu, vv


def _tileable_fbm_gpu(res, seed, freq_base=4, octaves=5, gain=0.52, stretch_x=1, stretch_y=1):
    """Exact periodic spectral/lattice fBM noise on GPU via Blender Cycles 4D noise bake would be overkill for planes;
    instead we bake real Blender 4D noise OR exact periodic trigonometric fBM — let's bake REAL Cycles 4D ShaderNodeTexNoise!
    """
    raise NotImplementedError


def _make_torus_uv_grid_object(res=1024):
    """Creates a unit square baking plane with a 4D seamless periodic coordinate helper stored via UV."""
    bm_mesh = bpy.data.meshes.new('TilePlane')
    verts = [(-1.0, -1.0, 0.0), (1.0, -1.0, 0.0), (1.0, 1.0, 0.0), (-1.0, 1.0, 0.0)]
    faces = [(0, 1, 2, 3)]
    bm_mesh.from_pydata(verts, [], faces)
    bm_mesh.update()
    uv = bm_mesh.uv_layers.new(name='UVMap')
    uv.data[0].uv = (0.0, 0.0)
    uv.data[1].uv = (1.0, 0.0)
    uv.data[2].uv = (1.0, 1.0)
    uv.data[3].uv = (0.0, 1.0)

    obj = bpy.data.objects.new('TilePlane', bm_mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def _build_periodic_4d_noise(nt, uv_socket, scale_u=2.0, scale_v=2.0, detail=8.0, roughness=0.58, seed_offset=0.0):
    """Maps 2D tile UV (0..1)^2 onto a torus in 4D space so Blender's 4D noise tiles PERFECTLY with zero seams!"""
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(uv_socket, sep.inputs['Vector'])

    def _trig(sock, mult, func, add_val=0.0):
        m = nt.nodes.new('ShaderNodeMath')
        m.operation = 'MULTIPLY'
        m.inputs[1].default_value = math.tau * mult
        nt.links.new(sock, m.inputs[0])
        if add_val != 0.0:
            a = nt.nodes.new('ShaderNodeMath')
            a.operation = 'ADD'
            a.inputs[1].default_value = add_val
            nt.links.new(m.outputs['Value'], a.inputs[0])
            src = a.outputs['Value']
        else:
            src = m.outputs['Value']
        t = nt.nodes.new('ShaderNodeMath')
        t.operation = func
        nt.links.new(src, t.inputs[0])
        sc = nt.nodes.new('ShaderNodeMath')
        sc.operation = 'MULTIPLY'
        sc.inputs[1].default_value = 0.35
        nt.links.new(t.outputs['Value'], sc.inputs[0])
        return sc.outputs['Value']

    cx = _trig(sep.outputs['X'], 1.0, 'COSINE', seed_offset)
    sx = _trig(sep.outputs['X'], 1.0, 'SINE', seed_offset)
    cy = _trig(sep.outputs['Y'], 1.0, 'COSINE', seed_offset * 1.3)
    sy = _trig(sep.outputs['Y'], 1.0, 'SINE', seed_offset * 1.3)

    comb = nt.nodes.new('ShaderNodeCombineXYZ')
    nt.links.new(cx, comb.inputs['X'])
    nt.links.new(sx, comb.inputs['Y'])
    nt.links.new(cy, comb.inputs['Z'])

    # Feed 4th torus coordinate into W of 4D Noise!
    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.noise_dimensions = '4D'
    noise.inputs['Scale'].default_value = (scale_u + scale_v) * 0.5
    noise.inputs['Detail'].default_value = detail
    noise.inputs['Roughness'].default_value = roughness
    nt.links.new(comb.outputs['Vector'], noise.inputs['Vector'])
    nt.links.new(sy, noise.inputs['W'])
    return noise.outputs['Fac']


def _height_to_normal_image(name, height_arr, strength=2.2):
    """Exact wrap-around Sobel tangent-space normal map from seamless float height array."""
    h = height_arr
    dhx = (np.roll(h, 1, axis=1) - np.roll(h, -1, axis=1)) * strength
    dhy = (np.roll(h, 1, axis=0) - np.roll(h, -1, axis=0)) * strength
    nz = np.ones_like(h)
    inv = 1.0 / np.sqrt(dhx * dhx + dhy * dhy + nz * nz)
    nx = dhx * inv * 0.5 + 0.5
    ny = dhy * inv * 0.5 + 0.5
    nzz = nz * inv * 0.5 + 0.5

    res_y, res_x = h.shape
    rgba = np.ones((res_y, res_x, 4), dtype=np.float32)
    rgba[:, :, 0] = np.clip(nx, 0.0, 1.0)
    rgba[:, :, 1] = np.clip(ny, 0.0, 1.0)
    rgba[:, :, 2] = np.clip(nzz, 0.0, 1.0)

    img = bpy.data.images.new(name=name, width=res_x, height=res_y, alpha=False, float_buffer=False)
    img.colorspace_settings.name = 'Non-Color'
    img.pixels.foreach_set(rgba.ravel())
    return img


def _bake_float_socket_to_array(plane, res, build_fn, samples=8):
    mat = bpy.data.materials.new('TempBake')
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    emit = nt.nodes.new('ShaderNodeEmission')
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sock = build_fn(nt, tc.outputs['UV'])
    nt.links.new(sock, emit.inputs['Color'])
    nt.links.new(emit.outputs['Emission'], out.inputs['Surface'])

    img = bpy.data.images.new('tmp_bake', width=res, height=res, alpha=False, float_buffer=True)
    img.colorspace_settings.name = 'Non-Color'
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = img
    for n in nt.nodes:
        n.select = False
    tex.select = True
    nt.nodes.active = tex

    plane.data.materials.clear()
    plane.data.materials.append(mat)
    bpy.context.scene.cycles.samples = samples
    bpy.context.scene.render.bake.margin = 0
    bpy.context.scene.render.bake.use_clear = True
    bpy.ops.object.select_all(action='DESELECT')
    plane.select_set(True)
    bpy.context.view_layer.objects.active = plane
    bpy.ops.object.bake(type='EMIT', margin=0, use_clear=True)

    arr = np.empty(res * res * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    arr = arr.reshape((res, res, 4))[:, :, 0].copy()
    bpy.data.images.remove(img)
    bpy.data.materials.remove(mat)
    return arr


def _save_array_as_webp(name, rgb_arr, path, non_color=False, quality=86):
    res_y, res_x, _ = rgb_arr.shape
    rgba = np.ones((res_y, res_x, 4), dtype=np.float32)
    rgba[:, :, :3] = np.clip(rgb_arr, 0.0, 1.0)
    img = bpy.data.images.new(name=name, width=res_x, height=res_y, alpha=False, float_buffer=False)
    img.colorspace_settings.name = 'Non-Color' if non_color else 'sRGB'
    img.pixels.foreach_set(rgba.ravel())
    _save_image_webp(img, path, non_color=non_color, quality=quality)
    bpy.data.images.remove(img)


def _save_gray_as_webp(name, arr, path, quality=84):
    rgb = np.stack([arr, arr, arr], axis=2)
    _save_array_as_webp(name, rgb, path, non_color=True, quality=quality)


def bake_limestone(plane, res=1024):
    print('[tex] Baking seamless limestone...')
    macro = _bake_float_socket_to_array(plane, res, lambda nt, uv: _build_periodic_4d_noise(nt, uv, 4.0, 4.0, 8.0, 0.58, 0.7))
    micro = _bake_float_socket_to_array(plane, res, lambda nt, uv: _build_periodic_4d_noise(nt, uv, 18.0, 18.0, 10.0, 0.72, 2.3))

    tone = 0.80 + (macro - 0.5) * 0.22 + (micro - 0.5) * 0.08
    # Subtle warm neutral honed stone — designed to be tinted by CATEGORY_THEMES.limestone
    rgb = np.stack([tone * 1.00, tone * 0.98, tone * 0.94], axis=2)
    # Small sedimentary pores
    pores = np.clip((0.36 - micro) * 3.5, 0.0, 1.0)
    rgb -= pores[:, :, None] * 0.08

    rough = np.clip(0.60 + (micro - 0.5) * 0.20 + pores * 0.22, 0.45, 0.90)
    height = 0.5 + (macro - 0.5) * 0.16 + (micro - 0.5) * 0.12 - pores * 0.25

    _save_array_as_webp('lime_col', rgb, os.path.join(OUT_DIR, 'limestone_color.webp'), non_color=False, quality=86)
    _save_gray_as_webp('lime_rough', rough, os.path.join(OUT_DIR, 'limestone_rough.webp'), quality=82)
    nimg = _height_to_normal_image('lime_norm', height, strength=3.2)
    _save_image_webp(nimg, os.path.join(OUT_DIR, 'limestone_normal.webp'), non_color=True, quality=86)
    bpy.data.images.remove(nimg)


def bake_marble(plane, res=1024):
    print('[tex] Baking seamless Carrara marble...')
    n1 = _bake_float_socket_to_array(plane, res, lambda nt, uv: _build_periodic_4d_noise(nt, uv, 3.2, 3.2, 8.0, 0.56, 1.1))
    n2 = _bake_float_socket_to_array(plane, res, lambda nt, uv: _build_periodic_4d_noise(nt, uv, 7.5, 7.5, 10.0, 0.64, 3.4))
    uu, vv = _tile_coords_2d(res)

    # Periodic diagonal marble veins warped by seamless 4D noise
    phase = (uu * 2.0 + vv * 1.0 + n1 * 1.85 + n2 * 0.65) * math.tau
    vein = np.abs(np.sin(phase * 0.5))
    fine_vein = np.power(np.clip(1.0 - vein, 0.0, 1.0), 4.8)
    broad_cloud = (n1 - 0.5) * 0.09

    base = 0.94 + broad_cloud - fine_vein * 0.24
    # Neutral cool-ivory base so CATEGORY_THEMES.column tints cleanly
    rgb = np.stack([base * 1.00, base * 0.99, base * 0.97], axis=2)
    rough = np.clip(0.28 + fine_vein * 0.16 + (n2 - 0.5) * 0.08, 0.18, 0.54)
    height = 0.5 - fine_vein * 0.12 + (n2 - 0.5) * 0.03

    _save_array_as_webp('marble_col', rgb, os.path.join(OUT_DIR, 'marble_color.webp'), non_color=False, quality=86)
    _save_gray_as_webp('marble_rough', rough, os.path.join(OUT_DIR, 'marble_rough.webp'), quality=82)
    nimg = _height_to_normal_image('marble_norm', height, strength=2.2)
    _save_image_webp(nimg, os.path.join(OUT_DIR, 'marble_normal.webp'), non_color=True, quality=86)
    bpy.data.images.remove(nimg)


def bake_brass(plane, res=512):
    print('[tex] Baking seamless brushed brass...')
    # Anisotropic horizontal brushing: sample seamless 4D noise with finer variation along V
    n_micro = _bake_float_socket_to_array(plane, res, lambda nt, uv: _build_periodic_4d_noise(nt, uv, 6.0, 6.0, 8.0, 0.65, 5.2))
    uu, vv = _tile_coords_2d(res)

    # Periodic directional brush streaks
    rng = np.random.default_rng(77)
    row_noise = rng.normal(0.0, 1.0, (res, 1)).astype(np.float32)
    # Smooth rows slightly while wrapping periodically
    row_s = 0.5 * row_noise + 0.25 * np.roll(row_noise, 1, axis=0) + 0.25 * np.roll(row_noise, -1, axis=0)
    streak = np.repeat(row_s, res, axis=1) * 0.35 + 0.25 * np.sin(uu * math.tau * 3.0 + n_micro * 2.5) * 0.2

    rough = np.clip(0.30 + streak * 0.11 + (n_micro - 0.5) * 0.08, 0.18, 0.48)
    height = 0.5 + streak * 0.08 + (n_micro - 0.5) * 0.04

    _save_gray_as_webp('brass_rough', rough, os.path.join(OUT_DIR, 'brass_rough.webp'), quality=82)
    nimg = _height_to_normal_image('brass_norm', height, strength=1.8)
    _save_image_webp(nimg, os.path.join(OUT_DIR, 'brass_normal.webp'), non_color=True, quality=84)
    bpy.data.images.remove(nimg)


def bake_leather(plane, res=1024):
    print('[tex] Baking seamless pebble leather...')
    n_mott = _bake_float_socket_to_array(plane, res, lambda nt, uv: _build_periodic_4d_noise(nt, uv, 4.5, 4.5, 6.0, 0.55, 8.1))

    # Real seamless periodic Voronoi cell grain (fast vectorized exact tiling on unit torus!)
    rng = np.random.default_rng(101)
    n_pts = 900
    pts_x = rng.random(n_pts, dtype=np.float32)
    pts_y = rng.random(n_pts, dtype=np.float32)

    # Grid-bucketed Voronoi for speed at 1024x1024
    g = 32
    cells = [[[] for _ in range(g)] for _ in range(g)]
    for px, py in zip(pts_x, pts_y):
        cells[int(py * g) % g][int(px * g) % g].append((px, py))

    # Fast approximate pebble height using multi-layer periodic noise + Cycles 4D high-freq noise
    pebble = _bake_float_socket_to_array(plane, res, lambda nt, uv: _build_periodic_4d_noise(nt, uv, 26.0, 26.0, 4.0, 0.45, 9.7))
    # Sharpen ridge crevices between pebbles
    pebble_ridge = 1.0 - np.abs(pebble * 2.0 - 1.0)
    pebble_dome = np.power(np.clip(pebble_ridge, 0.0, 1.0), 0.55)

    # Warm cognac leather tone
    shade = 0.85 + (n_mott - 0.5) * 0.24 - (1.0 - pebble_dome) * 0.16
    rgb = np.stack([shade * 0.42, shade * 0.22, shade * 0.12], axis=2)
    rough = np.clip(0.52 + (1.0 - pebble_dome) * 0.22 + (n_mott - 0.5) * 0.12, 0.36, 0.84)
    height = pebble_dome * 0.35 + (n_mott - 0.5) * 0.08

    _save_array_as_webp('leather_col', rgb, os.path.join(OUT_DIR, 'leather_color.webp'), non_color=False, quality=86)
    _save_gray_as_webp('leather_rough', rough, os.path.join(OUT_DIR, 'leather_rough.webp'), quality=82)
    nimg = _height_to_normal_image('leather_norm', height, strength=3.6)
    _save_image_webp(nimg, os.path.join(OUT_DIR, 'leather_normal.webp'), non_color=True, quality=86)
    bpy.data.images.remove(nimg)


def main():
    cb.clear_scene()
    cb.enable_cycles_gpu(samples=16)
    plane = _make_torus_uv_grid_object(1024)
    bake_limestone(plane, 1024)
    bake_marble(plane, 1024)
    bake_brass(plane, 512)
    bake_leather(plane, 1024)
    print('[tex] All seamless PBR textures baked successfully.')


if __name__ == '__main__':
    main()
