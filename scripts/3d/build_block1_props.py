"""Build and Cycles-GPU-bake Block 1 high-impact museum 3D props.

Outputs to public/models/:
  - chandelier_classic.glb  (Empire bronze & opaline luminaire, origin at ceiling mount, drop ~1.92m)
  - chandelier_modern.glb   (Minimalist linear bronze/brass/opal pendant, origin at ceiling mount, drop ~1.75m)
  - lantern_japan.glb       (Kumiko walnut & washi hanging lantern, origin at ceiling mount, drop ~1.92m)
  - planter_laurel.glb      (Fluted Medici urn with organic laurel tree, origin at floor center, H ~1.82m)
  - bonsai_japan.glb        (Walnut stand, raku tray & niwaki bonsai, origin at base center, H ~0.62m)
  - urn_marble.glb          (Veined Carrara Medici campana urn & gilt mounts, origin at base center, H ~0.92m)
  - lectern_info.glb        (Walnut & brass gallery lectern w/ open folio, front -Y Blender -> +Z Three.js, H ~1.16m)

Usage:
  LD_LIBRARY_PATH=/usr/lib/wsl/lib:$LD_LIBRARY_PATH blender -b --python scripts/3d/build_block1_props.py [-- target ...]
"""

import math
import os
import random
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import common_blender as cb
from build_arch_props import (
    _bevel_box as box,
    _lathe_object as lathe,
    _pipe_tube as pipe,
    _simple_mat_bake_group as bake,
    _torus_ring as torus,
)
from build_furnishings import gilding

OUTPUT = Path(__file__).resolve().parents[2] / 'public' / 'models'


# ---------------------------------------------------------------------------
# Extra procedural Cycles materials
# ---------------------------------------------------------------------------

def make_dark_bronze():
    return cb.make_patinated_metal_mat(
        'DarkBronze',
        (0.028, 0.024, 0.020),
        (0.085, 0.072, 0.058),
        (0.18, 0.15, 0.115),
        rough_min=0.28,
        rough_max=0.46,
    )


def make_vertical_walnut_mat(name='VerticalWalnut'):
    mat, nt, bsdf, _ = cb._new_material(name)
    vec = cb._obj_coords(nt, (3.2, 3.2, 0.45))

    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 3.6
    noise.inputs['Detail'].default_value = 6.0
    noise.inputs['Roughness'].default_value = 0.56
    nt.links.new(vec, noise.inputs['Vector'])

    wave = nt.nodes.new('ShaderNodeTexWave')
    wave.wave_type = 'RINGS'
    wave.rings_direction = 'Z'
    wave.inputs['Scale'].default_value = 4.2
    wave.inputs['Distortion'].default_value = 4.5
    wave.inputs['Detail'].default_value = 5.0
    nt.links.new(vec, wave.inputs['Vector'])

    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.15
    ramp.color_ramp.elements[0].color = (0.11, 0.062, 0.032, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (0.26, 0.155, 0.088, 1.0)
    nt.links.new(wave.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])

    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value = 0.34
    mr.inputs['To Max'].default_value = 0.52
    nt.links.new(wave.outputs['Fac'], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.06
    bump.inputs['Distance'].default_value = 0.002
    nt.links.new(wave.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def make_foliage_mat(name='LaurelFoliage', dark_rgb=(0.06, 0.13, 0.045),
                     mid_rgb=(0.14, 0.25, 0.085), bright_rgb=(0.24, 0.36, 0.12)):
    mat, nt, bsdf, _ = cb._new_material(name)
    vec = cb._obj_coords(nt, (5.5, 5.5, 5.5))

    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 6.5
    noise.inputs['Detail'].default_value = 6.0
    noise.inputs['Roughness'].default_value = 0.62
    nt.links.new(vec, noise.inputs['Vector'])

    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.22
    ramp.color_ramp.elements[0].color = (*dark_rgb, 1.0)
    mid = ramp.color_ramp.elements.new(0.56)
    mid.color = (*mid_rgb, 1.0)
    ramp.color_ramp.elements[-1].position = 0.85
    ramp.color_ramp.elements[-1].color = (*bright_rgb, 1.0)
    nt.links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])

    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value = 0.42
    mr.inputs['To Max'].default_value = 0.68
    nt.links.new(noise.outputs['Fac'], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.12
    bump.inputs['Distance'].default_value = 0.004
    nt.links.new(noise.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    mat.use_backface_culling = False
    return mat


def make_bark_mat(name='WoodBark'):
    mat, nt, bsdf, _ = cb._new_material(name)
    vec = cb._obj_coords(nt, (4.0, 4.0, 1.6))

    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 10.0
    noise.inputs['Detail'].default_value = 8.0
    noise.inputs['Roughness'].default_value = 0.72
    nt.links.new(vec, noise.inputs['Vector'])

    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.25
    ramp.color_ramp.elements[0].color = (0.09, 0.065, 0.045, 1.0)
    ramp.color_ramp.elements[1].position = 0.80
    ramp.color_ramp.elements[1].color = (0.24, 0.18, 0.125, 1.0)
    nt.links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.86

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.28
    bump.inputs['Distance'].default_value = 0.006
    nt.links.new(noise.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def make_soil_mat(name='DarkSoil'):
    mat, nt, bsdf, _ = cb._new_material(name)
    vec = cb._obj_coords(nt, (8.0, 8.0, 8.0))
    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 14.0
    noise.inputs['Detail'].default_value = 7.0
    nt.links.new(vec, noise.inputs['Vector'])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.2
    ramp.color_ramp.elements[0].color = (0.055, 0.042, 0.032, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (0.135, 0.10, 0.072, 1.0)
    nt.links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.94
    return mat


def make_moss_mat(name='ZenMoss'):
    mat, nt, bsdf, _ = cb._new_material(name)
    vec = cb._obj_coords(nt, (9.0, 9.0, 9.0))
    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 12.0
    noise.inputs['Detail'].default_value = 7.0
    nt.links.new(vec, noise.inputs['Vector'])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.2
    ramp.color_ramp.elements[0].color = (0.08, 0.14, 0.055, 1.0)
    ramp.color_ramp.elements[1].position = 0.82
    ramp.color_ramp.elements[1].color = (0.20, 0.29, 0.10, 1.0)
    nt.links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.90
    return mat


def make_raku_ceramic_mat(name='RakuCeramic'):
    mat, nt, bsdf, _ = cb._new_material(name)
    vec = cb._obj_coords(nt, (5.0, 5.0, 5.0))
    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 9.0
    noise.inputs['Detail'].default_value = 5.0
    nt.links.new(vec, noise.inputs['Vector'])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.2
    ramp.color_ramp.elements[0].color = (0.06, 0.075, 0.085, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (0.16, 0.19, 0.205, 1.0)
    nt.links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value = 0.22
    mr.inputs['To Max'].default_value = 0.36
    nt.links.new(noise.outputs['Fac'], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])
    return mat


def make_folio_mat(name='MuseumFolio'):
    """Cream illustrated gallery book page baked cleanly with Blender image texture."""
    res = 256
    img = bpy.data.images.new(f'{name}_tex', width=res, height=res, alpha=False)
    import numpy as np
    arr = np.ones((res, res, 4), dtype=np.float32)
    arr[:, :, 0] = 0.92
    arr[:, :, 1] = 0.88
    arr[:, :, 2] = 0.79

    # Subtle page crease in center X
    mid = res // 2
    for dx in range(-10, 11):
        shade = 0.78 + 0.22 * (abs(dx) / 10.0)
        arr[:, mid + dx, :3] *= shade

    # Double border rule on both left and right pages
    for page_x0, page_x1 in ((14, mid - 12), (mid + 12, res - 14)):
        arr[16:18, page_x0:page_x1, :3] = (0.58, 0.44, 0.22)
        arr[res - 18:res - 16, page_x0:page_x1, :3] = (0.58, 0.44, 0.22)
        arr[16:res - 16, page_x0:page_x0 + 2, :3] = (0.58, 0.44, 0.22)
        arr[16:res - 16, page_x1 - 2:page_x1, :3] = (0.58, 0.44, 0.22)

    # Left page: minimalist room diagram / map block
    arr[118:205, 30:mid - 28, :3] = (0.76, 0.69, 0.56)
    arr[128:195, 42:mid - 40, :3] = (0.90, 0.85, 0.74)
    arr[140:182, 56:mid - 54, :3] = (0.54, 0.40, 0.20)
    # Heading bar + text lines
    for y_pos, x_end in ((218, mid - 30), (96, mid - 26), (80, mid - 34), (64, mid - 28), (48, mid - 46)):
        arr[y_pos:y_pos + 4, 28:x_end, :3] = (0.28, 0.22, 0.16)

    # Right page: title + catalogue text blocks
    arr[210:218, mid + 28:res - 32, :3] = (0.24, 0.18, 0.12)
    arr[198:200, mid + 28:res - 50, :3] = (0.62, 0.46, 0.22)
    for y_pos in range(44, 188, 13):
        span = (res - 32) if (y_pos % 39 != 0) else (res - 58)
        arr[y_pos:y_pos + 4, mid + 28:span, :3] = (0.32, 0.27, 0.21)

    img.pixels[:] = arr.ravel().tolist()
    img.pack()

    mat, nt, bsdf, _ = cb._new_material(name)
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = img
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.82
    return mat


def _add_leaf_blade(bm, origin, direction, up_hint, length=0.11, width=0.052, cup=0.014):
    """Adds a thin cupped lanceolate diamond leaf blade (6 tris? actually 4 tris) with natural curl."""
    fwd = direction.normalized()
    right = fwd.cross(up_hint)
    if right.length < 1e-4:
        right = fwd.cross(Vector((1, 0, 0)))
    right.normalize()
    up = right.cross(fwd).normalized()

    v_base = bm.verts.new(origin)
    v_mid_c = bm.verts.new(origin + fwd * (length * 0.46) + up * (cup * 0.35))
    v_mid_l = bm.verts.new(origin + fwd * (length * 0.42) - right * (width * 0.5) + up * cup)
    v_mid_r = bm.verts.new(origin + fwd * (length * 0.42) + right * (width * 0.5) + up * cup)
    v_tip = bm.verts.new(origin + fwd * length - up * (cup * 0.55))

    bm.faces.new((v_base, v_mid_r, v_mid_c))
    bm.faces.new((v_base, v_mid_c, v_mid_l))
    bm.faces.new((v_mid_c, v_mid_r, v_tip))
    bm.faces.new((v_mid_l, v_mid_c, v_tip))


def _tapered_branch(name, points, radii, segs=8, mat=None):
    bm = bmesh.new()
    rings = []
    n = len(points)
    for i, (pt, rad) in enumerate(zip(points, radii)):
        p = Vector(pt)
        if i == 0:
            tangent = (Vector(points[1]) - p).normalized()
        elif i == n - 1:
            tangent = (p - Vector(points[i - 1])).normalized()
        else:
            tangent = (Vector(points[i + 1]) - Vector(points[i - 1])).normalized()
        ref = Vector((1, 0, 0)) if abs(tangent.x) < 0.8 else Vector((0, 1, 0))
        u = tangent.cross(ref).normalized()
        v = tangent.cross(u).normalized()
        ring = []
        for s in range(segs):
            a = (s / segs) * math.tau
            offset = (u * math.cos(a) + v * math.sin(a)) * rad
            ring.append(bm.verts.new(p + offset))
        rings.append(ring)

    for k in range(len(rings) - 1):
        r0, r1 = rings[k], rings[k + 1]
        for s in range(segs):
            t = (s + 1) % segs
            bm.faces.new((r0[s], r0[t], r1[t], r1[s]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    cb.set_smooth_shading(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


# ---------------------------------------------------------------------------
# 1. Classic Empire Chandelier (chandelier_classic.glb)
#    Origin at ceiling canopy mount (0,0,0), hangs down to z = -1.92m
# ---------------------------------------------------------------------------

def chandelier_classic():
    gold = gilding()
    glass = cb.make_emissive_mat('ChandelierOpaline', (1.0, 0.90, 0.70), 1.35)
    metal = []
    opals = []

    # Stepped ceiling rosette canopy (z=0 down to -0.14)
    canopy = lathe('Canopy', [
        (0.002, 0.0), (0.165, 0.0), (0.165, -0.022), (0.138, -0.042),
        (0.105, -0.056), (0.088, -0.085), (0.052, -0.112), (0.028, -0.142),
        (0.022, -0.155),
    ], 28, mat=gold)
    metal.append(canopy)

    # Central fluted/turned suspension stem (z=-0.14 to -1.36)
    stem = lathe('Stem', [
        (0.022, -0.14), (0.020, -0.45), (0.036, -0.48), (0.042, -0.52),
        (0.024, -0.56), (0.019, -0.92), (0.042, -0.96), (0.052, -1.01),
        (0.032, -1.06), (0.026, -1.24), (0.085, -1.29), (0.125, -1.34),
        (0.095, -1.365),
    ], 20, mat=gold)
    metal.append(stem)

    # Molded Empire corona ring centered at z = -1.36, radius ~0.72m
    corona_z = -1.36
    corona = lathe('CoronaRing', [
        (0.675, corona_z + 0.068), (0.715, corona_z + 0.068), (0.728, corona_z + 0.048),
        (0.708, corona_z + 0.024), (0.718, corona_z), (0.704, corona_z - 0.024),
        (0.724, corona_z - 0.048), (0.692, corona_z - 0.068), (0.648, corona_z - 0.062),
        (0.658, corona_z - 0.020), (0.658, corona_z + 0.025), (0.675, corona_z + 0.068),
    ], 36, mat=gold, cap_bottom=False, cap_top=False)
    metal.append(corona)

    # 4 slender diagonal suspension rods from canopy collar to corona ring
    for i in range(4):
        a = (i * math.tau / 4) + math.pi / 4
        pts = [
            (0.045 * math.cos(a), 0.045 * math.sin(a), -0.145),
            (0.38 * math.cos(a), 0.38 * math.sin(a), -0.74),
            (0.688 * math.cos(a), 0.688 * math.sin(a), corona_z + 0.062),
        ]
        metal.append(pipe(f'SusRod_{i}', pts, 0.011, 2, gold))
        # Small decorative boss ring on outer corona attachment
        metal.append(torus(f'Boss_{i}', 0.026, 0.008, 12, 6,
                           (0.702 * math.cos(a), 0.702 * math.sin(a), corona_z + 0.055),
                           (0, math.pi / 2, a), gold))

    # 8 radial brass ribs holding lower bowl ring + curved scroll arms + 8 opaline globes
    bowl_ring_r = 0.43
    bowl_ring_z = -1.52
    metal.append(torus('BowlRim', bowl_ring_r, 0.022, 32, 8, (0, 0, bowl_ring_z), (0, 0, 0), gold))

    for i in range(8):
        a = i * math.tau / 8
        ca, sa = math.cos(a), math.sin(a)
        # Inner rib supporting lower diffuser bowl
        metal.append(pipe(f'InnerRib_{i}', [
            (0.665 * ca, 0.665 * sa, corona_z - 0.032),
            (0.555 * ca, 0.555 * sa, -1.46),
            (bowl_ring_r * ca, bowl_ring_r * sa, bowl_ring_z),
        ], 0.010, 2, gold))

        # S-scroll outer arm holding candle cup + opaline globe
        arm_pts = []
        for s in range(10):
            t = s / 9.0
            rad = 0.705 + 0.145 * math.sin(t * math.pi * 0.68) - 0.035 * (t ** 2)
            zz = corona_z - 0.01 - 0.115 * math.sin(t * math.pi) + 0.125 * (t ** 1.7)
            arm_pts.append((rad * ca, rad * sa, zz))
        metal.append(pipe(f'Arm_{i}', arm_pts, 0.012, 2, gold))

        gx, gy = 0.815 * ca, 0.815 * sa
        cup = lathe(f'Cup_{i}', [
            (0.018, -0.045), (0.032, -0.025), (0.058, 0.0),
            (0.064, 0.016), (0.046, 0.024),
        ], 14, mat=gold)
        cup.location = (gx, gy, corona_z + 0.005)
        metal.append(cup)

        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=0.095,
                                             location=(gx, gy, corona_z + 0.115))
        globe = bpy.context.active_object
        globe.name = f'Globe_{i}'
        cb.set_smooth_shading(globe)
        globe.data.materials.append(glass)
        opals.append(globe)

    # Central glowing lower opaline diffuser bowl (z = -1.52 down to -1.73)
    bowl = lathe('DiffuserBowl', [
        (0.002, -1.735), (0.14, -1.72), (0.28, -1.675),
        (0.385, -1.605), (0.425, bowl_ring_z),
    ], 28, mat=glass, cap_bottom=False, cap_top=False)
    opals.append(bowl)

    # Turned acorn lower finial (z = -1.725 down to -1.92)
    finial = lathe('Finial', [
        (0.115, -1.715), (0.085, -1.74), (0.052, -1.765),
        (0.062, -1.80), (0.050, -1.84), (0.022, -1.885), (0.002, -1.92),
    ], 18, mat=gold)
    metal.append(finial)

    bpy.context.view_layer.update()
    baked_metal = bake(metal, 'ClassicChandelierMetal', 512, ao_strength=0.35, ao_distance=0.28, metallic=0.86)
    joined_glass = cb.join_objects(opals, 'ClassicChandelierOpaline')
    return [baked_metal, joined_glass]


# ---------------------------------------------------------------------------
# 2. Modern Linear Suspended Luminaire (chandelier_modern.glb)
#    Origin at ceiling mount (0,0,0), hangs down to z = -1.75m, width 2.45m
# ---------------------------------------------------------------------------

def chandelier_modern():
    dark = make_dark_bronze()
    brass = gilding()
    opal = cb.make_emissive_mat('ModernDiffuser', (0.96, 0.98, 1.0), 1.45)

    dark_parts = []
    brass_parts = []

    beam_z = -1.67
    rod_x = 0.88
    for sx in (-rod_x, rod_x):
        # Ceiling canopy rose
        cap = lathe(f'Cap_{sx:.1f}', [
            (0.002, 0.0), (0.065, 0.0), (0.065, -0.022), (0.048, -0.036), (0.016, -0.042),
        ], 18, mat=dark)
        cap.location.x = sx
        dark_parts.append(cap)

        # Slender suspension rod
        rod = pipe(f'Rod_{sx:.1f}', [(sx, 0, -0.038), (sx, 0, beam_z + 0.055)], 0.009, 2, brass)
        brass_parts.append(rod)

        # Lower collar ferrule on housing
        col = lathe(f'Collar_{sx:.1f}', [
            (0.016, beam_z + 0.075), (0.024, beam_z + 0.065), (0.024, beam_z + 0.045),
        ], 14, mat=brass)
        col.location.x = sx
        brass_parts.append(col)

    # Outer architectural anodized bronze linear housing
    dark_parts.append(box('HousingTop', (2.45, 0.24, 0.065), (0, 0, beam_z + 0.022), 0.010, 2, dark))
    for sy in (-0.105, 0.105):
        dark_parts.append(box(f'SideWall_{sy:.2f}', (2.45, 0.030, 0.095), (0, sy, beam_z - 0.028), 0.004, 1, dark))
    for sx in (-1.21, 1.21):
        dark_parts.append(box(f'EndCap_{sx:.2f}', (0.032, 0.24, 0.108), (sx, 0, beam_z - 0.022), 0.006, 2, dark))

    # Brushed brass accent inner frame reveal
    for sy in (-0.088, 0.088):
        brass_parts.append(box(f'Trim_{sy:.2f}', (2.39, 0.009, 0.022), (0, sy, beam_z - 0.065), 0.002, 1, brass))
    for sx in (-1.19, 1.19):
        brass_parts.append(box(f'TrimEnd_{sx:.2f}', (0.010, 0.185, 0.022), (sx, 0, beam_z - 0.065), 0.002, 1, brass))

    # Continuous recessed frosted opal linear diffuser
    diffuser = box('Diffuser', (2.37, 0.168, 0.026), (0, 0, beam_z - 0.062), 0.004, 1, opal)

    bpy.context.view_layer.update()
    baked_dark = bake(dark_parts, 'ModernChandelierBronze', 256, ao_strength=0.30, metallic=0.82)
    baked_brass = bake(brass_parts, 'ModernChandelierBrass', 256, ao_strength=0.25, metallic=0.88)
    cb.apply_transform(diffuser)
    return [baked_dark, baked_brass, diffuser]


# ---------------------------------------------------------------------------
# 3. Japanese Kumiko & Washi Hanging Lantern (lantern_japan.glb)
#    Origin at ceiling mount (0,0,0), hangs down to z = -1.92m
# ---------------------------------------------------------------------------

def lantern_japan():
    wood = make_vertical_walnut_mat('CedarDark')
    bronze = make_dark_bronze()
    washi = cb.make_emissive_mat('WashiShade', (1.0, 0.89, 0.68), 1.30)

    timber = []
    metals = []

    # Ceiling mount beam block + bronze collar
    timber.append(box('MountPlate', (0.28, 0.28, 0.048), (0, 0, -0.024), 0.006, 2, wood))
    metals.append(lathe('MountCollar', [
        (0.055, -0.048), (0.055, -0.072), (0.032, -0.088),
    ], 16, mat=bronze))

    # Suspension timber shaft + bronze sleeves
    timber.append(box('DropShaft', (0.046, 0.046, 0.94), (0, 0, -0.54), 0.004, 1, wood))
    for zz in (-0.36, -0.72, -0.96):
        metals.append(box(f'Band_{zz:.2f}', (0.064, 0.064, 0.028), (0, 0, zz), 0.003, 1, bronze))

    # Lantern body span: z = -1.04 (eaves) down to -1.78 (base)
    eave_z = -1.06
    base_z = -1.74
    mid_z = (eave_z + base_z) * 0.5
    body_h = eave_z - base_z  # 0.68
    half = 0.34

    # Gently flared cedar eaves roof cap (stepped tiers)
    timber.append(box('EaveTop', (0.48, 0.48, 0.042), (0, 0, eave_z + 0.068), 0.008, 2, wood))
    timber.append(box('EaveMid', (0.76, 0.76, 0.040), (0, 0, eave_z + 0.032), 0.008, 2, wood))
    timber.append(box('EaveLow', (0.92, 0.92, 0.034), (0, 0, eave_z - 0.002), 0.006, 1, wood))

    # Lower perimeter timber base frame
    timber.append(box('BaseRing', (0.80, 0.80, 0.042), (0, 0, base_z), 0.006, 2, wood))
    timber.append(box('BaseCap', (0.62, 0.62, 0.032), (0, 0, base_z - 0.032), 0.006, 1, wood))

    # Corner posts + bronze corner brackets
    for sx in (-half, half):
        for sy in (-half, half):
            timber.append(box(f'Post_{sx:.2f}_{sy:.2f}', (0.042, 0.042, body_h + 0.02),
                              (sx, sy, mid_z), 0.004, 1, wood))
            for zz in (eave_z - 0.032, base_z + 0.034):
                metals.append(box(f'Corner_{sx:.2f}_{sy:.2f}_{zz:.2f}', (0.056, 0.056, 0.040),
                                  (sx, sy, zz), 0.003, 1, bronze))

    # Kumiko shoji lattice bars on all 4 sides
    v_offsets = (-0.17, 0.0, 0.17)
    h_levels = (eave_z - 0.17, mid_z, base_z + 0.17)
    for side in range(4):
        rot_z = side * math.pi * 0.5
        mat_r = Matrix.Rotation(rot_z, 4, 'Z')
        for vx in v_offsets:
            p = box(f'LatV_{side}_{vx:.2f}', (0.018, 0.022, body_h), (0, 0, 0), 0.002, 1, wood)
            p.matrix_world = mat_r @ Matrix.Translation((vx, -half, mid_z))
            timber.append(p)
        for hz in h_levels:
            p = box(f'LatH_{side}_{hz:.2f}', (half * 2.0, 0.022, 0.018), (0, 0, 0), 0.002, 1, wood)
            p.matrix_world = mat_r @ Matrix.Translation((0.0, -half, hz))
            timber.append(p)

    # Lower turned bronze finial (z = -1.78 to -1.92)
    metals.append(lathe('LanternFinial', [
        (0.068, base_z - 0.046), (0.052, base_z - 0.072), (0.028, base_z - 0.105),
        (0.038, base_z - 0.128), (0.018, base_z - 0.155), (0.002, -1.92),
    ], 16, mat=bronze))

    # Inner glowing warm washi paper core prism
    core = box('WashiCore', (half * 1.90, half * 1.90, body_h - 0.03), (0, 0, mid_z), 0.006, 1, washi)

    bpy.context.view_layer.update()
    baked_wood = bake(timber, 'JapanLanternWood', 512, ao_strength=0.38, ao_distance=0.22, metallic=0.0)
    baked_bronze = bake(metals, 'JapanLanternBronze', 256, ao_strength=0.30, metallic=0.82)
    cb.apply_transform(core)
    return [baked_wood, baked_bronze, core]


# ---------------------------------------------------------------------------
# 4. Neoclassical Laurel Planter (planter_laurel.glb)
#    Origin at floor center (0,0,0), H ~1.82m
# ---------------------------------------------------------------------------

def planter_laurel():
    rng = random.Random(1042)
    stone = cb.make_limestone_mat()
    gold = gilding()
    bark = make_bark_mat()
    soil = make_soil_mat()
    foliage = make_foliage_mat(
        'LaurelLeaves',
        dark_rgb=(0.055, 0.125, 0.048),
        mid_rgb=(0.13, 0.235, 0.085),
        bright_rgb=(0.24, 0.36, 0.13),
    )

    stone_parts = []
    # Square stepped plinth + classical fluted-silhouette Medici urn (0..0.78m)
    stone_parts.append(box('PlinthBase', (0.48, 0.48, 0.09), (0, 0, 0.045), 0.010, 2, stone))
    stone_parts.append(box('PlinthCap', (0.42, 0.42, 0.05), (0, 0, 0.115), 0.008, 2, stone))
    urn = lathe('UrnBody', [
        (0.18, 0.14), (0.20, 0.175), (0.135, 0.22), (0.115, 0.29),
        (0.16, 0.34), (0.26, 0.43), (0.295, 0.56), (0.275, 0.67),
        (0.32, 0.725), (0.315, 0.768), (0.265, 0.778), (0.255, 0.70),
    ], 32, mat=stone)
    stone_parts.append(urn)

    # Vertical ornamental ribs around urn belly
    for i in range(16):
        a = i * math.tau / 16
        rib = box(f'Flute_{i}', (0.022, 0.022, 0.22),
                  (0.272 * math.cos(a), 0.272 * math.sin(a), 0.515), 0.005, 1, stone)
        rib.rotation_euler = (0, 0, a)
        stone_parts.append(rib)

    collar = torus('UrnCollar', 0.278, 0.014, 32, 8, (0, 0, 0.675), (0, 0, 0), gold)
    base_ring = torus('UrnBaseRing', 0.162, 0.012, 28, 8, (0, 0, 0.205), (0, 0, 0), gold)

    # Dark soil mound at top of urn
    bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=8, radius=0.258, location=(0, 0, 0.70))
    mound = bpy.context.active_object
    mound.name = 'SoilMound'
    mound.scale = (1.0, 1.0, 0.28)
    cb.set_smooth_shading(mound)
    mound.data.materials.append(soil)

    # Gnarled woody laurel trunk + 5 organic limbs reaching into canopy
    wood_parts = [mound]
    trunk_pts = [
        (0.0, 0.0, 0.70), (0.018, -0.012, 0.88), (-0.015, 0.020, 1.05),
        (0.008, -0.006, 1.18),
    ]
    wood_parts.append(_tapered_branch('Trunk', trunk_pts, [0.056, 0.044, 0.036, 0.028], 10, bark))

    branch_tips = []
    limb_specs = [
        [(0.008, -0.006, 1.14), (0.14, -0.10, 1.29), (0.24, -0.18, 1.44)],
        [(0.004, 0.006, 1.16), (-0.16, -0.11, 1.33), (-0.26, -0.15, 1.50)],
        [(-0.005, 0.010, 1.15), (0.04, 0.17, 1.34), (0.08, 0.27, 1.52)],
        [(0.002, 0.005, 1.17), (-0.11, 0.15, 1.38), (-0.19, 0.22, 1.56)],
        [(0.008, -0.006, 1.17), (0.12, 0.09, 1.42), (0.16, 0.14, 1.62)],
        [(0.006, -0.004, 1.18), (0.0, -0.02, 1.45), (-0.02, 0.02, 1.68)],
    ]
    for idx, pts in enumerate(limb_specs):
        wood_parts.append(_tapered_branch(f'Limb_{idx}', pts, [0.024, 0.016, 0.009], 7, bark))
        branch_tips.append(Vector(pts[1]))
        branch_tips.append(Vector(pts[2]))

    # Natural laurel/olive canopy built from 360 cupped lanceolate leaves around branch tips
    bm = bmesh.new()
    for tip in branch_tips:
        n_leaves = 30
        for k in range(n_leaves):
            az = rng.uniform(0, math.tau)
            el = rng.uniform(-0.35, 0.95)
            r_off = rng.uniform(0.02, 0.20)
            offset = Vector((
                r_off * math.cos(az) * math.cos(el),
                r_off * math.sin(az) * math.cos(el),
                r_off * math.sin(el) * 0.85,
            ))
            pos = tip + offset
            # Gently steer crown toward natural tapered oval silhouette
            out_dir = (pos - Vector((0, 0, 1.40))).normalized()
            dir_v = (out_dir * 0.72 + Vector((rng.uniform(-0.5, 0.5), rng.uniform(-0.5, 0.5), rng.uniform(-0.15, 0.55)))).normalized()
            _add_leaf_blade(
                bm,
                pos,
                dir_v,
                Vector((0, 0, 1)),
                length=rng.uniform(0.12, 0.18),
                width=rng.uniform(0.058, 0.088),
                cup=rng.uniform(0.012, 0.022),
            )
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    leaf_mesh = bpy.data.meshes.new('LaurelCanopy')
    bm.to_mesh(leaf_mesh)
    bm.free()
    canopy_obj = bpy.data.objects.new('LaurelCanopy', leaf_mesh)
    bpy.context.collection.objects.link(canopy_obj)
    cb.set_smooth_shading(canopy_obj)
    canopy_obj.data.materials.append(foliage)

    bpy.context.view_layer.update()
    baked_stone = bake(stone_parts, 'PlanterStone', 512, ao_strength=0.40, ao_distance=0.28, metallic=0.0)
    baked_gold = bake([collar, base_ring], 'PlanterBrass', 256, ao_strength=0.28, metallic=0.86)
    baked_wood = bake(wood_parts, 'PlanterWoodSoil', 256, ao_strength=0.42, ao_distance=0.22, metallic=0.0)
    baked_leaf = bake([canopy_obj], 'PlanterFoliage', 512, ao_strength=0.42, ao_distance=0.18, metallic=0.0)
    for m in baked_leaf.data.materials:
        m.use_backface_culling = False
    cb.ground_and_center_objects([baked_stone, baked_gold, baked_wood, baked_leaf], center_xy=True, ground_z=True)
    return [baked_stone, baked_gold, baked_wood, baked_leaf]


# ---------------------------------------------------------------------------
# 5. Japanese Niwaki Bonsai on Walnut Stand (bonsai_japan.glb)
#    Origin at base center (0,0,0), tabletop/pedestal scale H ~0.62m
# ---------------------------------------------------------------------------

def bonsai_japan():
    rng = random.Random(2088)
    wood = cb.make_walnut_mat('BonsaiStandWood')
    bark = make_bark_mat('BonsaiBark')
    raku = make_raku_ceramic_mat()
    moss = make_moss_mat()
    stone = cb.make_basalt_mat('ZenRock')
    pine = make_foliage_mat(
        'PinePads',
        dark_rgb=(0.04, 0.11, 0.055),
        mid_rgb=(0.095, 0.21, 0.095),
        bright_rgb=(0.17, 0.30, 0.135),
    )

    # Low lacquered display stand (0..0.06m)
    stand_parts = [
        box('StandTop', (0.40, 0.27, 0.024), (0, 0, 0.048), 0.005, 2, wood),
    ]
    for sx in (-0.155, 0.155):
        stand_parts.append(box(f'StandFoot_{sx:.2f}', (0.040, 0.23, 0.040), (sx, 0, 0.020), 0.004, 1, wood))

    # Glazed dark raku ceramic shallow bonsai tray (0.06..0.145m)
    tray_parts = [
        box('TrayBase', (0.33, 0.22, 0.018), (0, 0, 0.069), 0.006, 2, raku),
        box('TrayLipN', (0.35, 0.022, 0.068), (0, 0.105, 0.108), 0.006, 2, raku),
        box('TrayLipS', (0.35, 0.022, 0.068), (0, -0.105, 0.108), 0.006, 2, raku),
        box('TrayLipW', (0.022, 0.23, 0.068), (-0.165, 0, 0.108), 0.006, 2, raku),
        box('TrayLipE', (0.022, 0.23, 0.068), (0.165, 0, 0.108), 0.006, 2, raku),
    ]

    # Moss mound + Zen accent rock
    bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=8, radius=0.145, location=(0, 0, 0.125))
    moss_obj = bpy.context.active_object
    moss_obj.scale = (1.05, 0.68, 0.22)
    cb.set_smooth_shading(moss_obj)
    moss_obj.data.materials.append(moss)

    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=0.045, location=(0.088, -0.02, 0.142))
    rock = bpy.context.active_object
    rock.scale = (1.15, 0.8, 0.65)
    rock.rotation_euler = (0.2, 0.3, 0.5)
    cb.set_smooth_shading(rock)
    rock.data.materials.append(stone)

    # Sinuous windswept bonsai trunk & 3 sculptural limbs
    trunk_pts = [
        (-0.045, 0.0, 0.128), (-0.015, -0.015, 0.21), (-0.075, 0.010, 0.31),
        (-0.025, 0.005, 0.41), (0.025, -0.008, 0.50),
    ]
    trunk = _tapered_branch('BonsaiTrunk', trunk_pts, [0.028, 0.023, 0.019, 0.014, 0.009], 9, bark)
    b1 = _tapered_branch('B1', [(-0.068, 0.008, 0.30), (-0.155, -0.015, 0.335), (-0.215, 0.005, 0.35)],
                         [0.014, 0.010, 0.006], 7, bark)
    b2 = _tapered_branch('B2', [(-0.026, 0.006, 0.39), (0.095, -0.022, 0.41), (0.165, -0.010, 0.425)],
                         [0.012, 0.008, 0.005], 7, bark)
    b3 = _tapered_branch('B3', [(-0.045, 0.010, 0.35), (-0.075, 0.085, 0.42), (-0.095, 0.115, 0.44)],
                         [0.011, 0.007, 0.005], 7, bark)
    b4 = _tapered_branch('B4', [(0.018, -0.006, 0.48), (0.090, 0.048, 0.525)], [0.008, 0.005], 6, bark)
    wood_parts = stand_parts + [trunk, b1, b2, b3, b4]

    # 5 lush layered horizontal cloud-pruned foliage pads made from dense pine leaf tufts
    pads = [
        (Vector((-0.20, 0.005, 0.36)), 0.118, 0.044, 72),
        (Vector((0.155, -0.010, 0.43)), 0.112, 0.042, 68),
        (Vector((-0.090, 0.105, 0.45)), 0.102, 0.038, 60),
        (Vector((0.080, 0.045, 0.535)), 0.098, 0.036, 56),
        (Vector((0.020, -0.008, 0.555)), 0.124, 0.048, 84),
    ]
    bm = bmesh.new()
    for center, rad_xy, rad_z, count in pads:
        for _ in range(count):
            a = rng.uniform(0, math.tau)
            rr = math.sqrt(rng.uniform(0.0, 1.0)) * rad_xy
            zz = rng.uniform(-rad_z * 0.45, rad_z * 0.80) * (1.0 - 0.55 * (rr / rad_xy))
            pos = center + Vector((rr * math.cos(a), rr * math.sin(a) * 0.85, zz))
            dir_v = Vector((math.cos(a) + rng.uniform(-0.35, 0.35),
                            math.sin(a) + rng.uniform(-0.35, 0.35),
                            rng.uniform(0.08, 0.58))).normalized()
            _add_leaf_blade(bm, pos, dir_v, Vector((0, 0, 1)),
                            length=rng.uniform(0.055, 0.082),
                            width=rng.uniform(0.028, 0.044),
                            cup=0.009)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    pmesh = bpy.data.meshes.new('BonsaiFoliage')
    bm.to_mesh(pmesh)
    bm.free()
    pad_obj = bpy.data.objects.new('BonsaiFoliage', pmesh)
    bpy.context.collection.objects.link(pad_obj)
    cb.set_smooth_shading(pad_obj)
    pad_obj.data.materials.append(pine)

    bpy.context.view_layer.update()
    baked_wood = bake(wood_parts, 'BonsaiWood', 256, ao_strength=0.40, ao_distance=0.14, metallic=0.0)
    baked_tray = bake(tray_parts, 'BonsaiTray', 256, ao_strength=0.35, ao_distance=0.12, metallic=0.0)
    baked_base = bake([moss_obj, rock], 'BonsaiMossRock', 256, ao_strength=0.40, ao_distance=0.12, metallic=0.0)
    baked_pads = bake([pad_obj], 'BonsaiFoliage', 512, ao_strength=0.42, ao_distance=0.12, metallic=0.0)
    for m in baked_pads.data.materials:
        m.use_backface_culling = False
    cb.ground_and_center_objects([baked_wood, baked_tray, baked_base, baked_pads], center_xy=True, ground_z=True)
    return [baked_wood, baked_tray, baked_base, baked_pads]


# ---------------------------------------------------------------------------
# 6. Classical Veined Carrara Medici Urn (urn_marble.glb)
#    Origin at base center (0,0,0), H = 0.92m
# ---------------------------------------------------------------------------

def urn_marble():
    marble = cb.make_marble_mat('UrnCarrara', vein_scale=3.8, rough_min=0.20, rough_max=0.36)
    gold = gilding()

    marble_parts = [
        box('PlinthBase', (0.31, 0.31, 0.075), (0, 0, 0.0375), 0.008, 2, marble),
        box('PlinthStep', (0.26, 0.26, 0.040), (0, 0, 0.095), 0.006, 2, marble),
    ]
    body = lathe('CampanaBody', [
        (0.115, 0.115), (0.132, 0.142), (0.095, 0.185), (0.078, 0.245),
        (0.105, 0.29), (0.185, 0.355), (0.225, 0.45), (0.215, 0.56),
        (0.178, 0.64), (0.218, 0.695), (0.232, 0.725), (0.205, 0.735),
        (0.168, 0.71), (0.182, 0.745), (0.145, 0.79), (0.088, 0.822),
        (0.032, 0.835),
    ], 32, mat=marble)
    marble_parts.append(body)

    # Molded gilt-bronze mounts, collars, twin scroll handles & acorn finial
    metal_parts = [
        torus('FootCollar', 0.106, 0.011, 28, 8, (0, 0, 0.175), (0, 0, 0), gold),
        torus('NeckCollar', 0.182, 0.012, 28, 8, (0, 0, 0.642), (0, 0, 0), gold),
        torus('LipRing', 0.228, 0.010, 28, 8, (0, 0, 0.725), (0, 0, 0), gold),
        lathe('LidFinial', [
            (0.045, 0.826), (0.028, 0.848), (0.036, 0.872),
            (0.024, 0.898), (0.002, 0.92),
        ], 18, mat=gold),
    ]
    for side in (-1, 1):
        pts = []
        for s in range(17):
            t = s / 16.0
            rad = 0.210 + 0.084 * math.sin(t * math.pi * 0.92) + 0.012 * math.sin(t * math.tau)
            zz = 0.465 + 0.235 * t + 0.032 * math.sin(t * math.pi * 1.15)
            pts.append((side * rad, 0.0, zz))
        metal_parts.append(pipe(f'ScrollHandle_{side}', pts, 0.013, 3, gold))
        metal_parts.append(torus(f'HandleRosette_{side}', 0.024, 0.008, 12, 6,
                                 (side * 0.216, 0.0, 0.465), (0, math.pi / 2, 0), gold))

    bpy.context.view_layer.update()
    baked_marble = bake(marble_parts, 'UrnMarble', 512, ao_strength=0.35, ao_distance=0.22, metallic=0.0)
    baked_gold = bake(metal_parts, 'UrnGilt', 256, ao_strength=0.30, ao_distance=0.18, metallic=0.86)
    cb.ground_and_center_objects([baked_marble, baked_gold], center_xy=True, ground_z=True)
    return [baked_marble, baked_gold]


# ---------------------------------------------------------------------------
# 7. Museum Info Lectern with Open Folio (lectern_info.glb)
#    Origin at floor center (0,0,0), reading front -Y Blender -> +Z Three.js, H ~1.16m
# ---------------------------------------------------------------------------

def lectern_info():
    wood = make_vertical_walnut_mat('LecternWalnut')
    gold = gilding()
    folio_mat = make_folio_mat()

    timber = [
        box('Plinth1', (0.44, 0.36, 0.055), (0, 0, 0.0275), 0.008, 2, wood),
        box('Plinth2', (0.34, 0.28, 0.045), (0, 0, 0.0775), 0.006, 2, wood),
        box('Shaft', (0.145, 0.125, 0.80), (0, 0, 0.50), 0.012, 2, wood),
        box('Capital', (0.26, 0.22, 0.052), (0, 0, 0.926), 0.006, 2, wood),
    ]
    metals = [
        box('PlinthTrim', (0.365, 0.302, 0.016), (0, 0, 0.062), 0.003, 1, gold),
        box('BaseCollar', (0.175, 0.155, 0.024), (0, 0, 0.112), 0.004, 1, gold),
        box('CapCollar', (0.185, 0.165, 0.024), (0, 0, 0.888), 0.004, 1, gold),
    ]

    # Sloped reading desk facing toward -Y (visitor standing at -Y reads down at ~32 deg)
    slope = math.radians(32.0)
    desk_mat = Matrix.Translation((0.0, 0.0, 1.035)) @ Matrix.Rotation(slope, 4, 'X')

    desk_parts = [
        box('DeskBoard', (0.54, 0.42, 0.032), (0, 0, 0), 0.006, 2, wood),
    ]
    for p in desk_parts:
        p.matrix_world = desk_mat @ p.matrix_world
        timber.append(p)

    # Brass book-stop rail along the bottom edge (-Y) & decorative corner brackets
    stop_bar = box('BookStop', (0.50, 0.020, 0.034), (0, -0.194, 0.026), 0.004, 1, gold)
    stop_bar.matrix_world = desk_mat @ stop_bar.matrix_world
    metals.append(stop_bar)
    for sx in (-0.245, 0.245):
        for sy in (-0.185, 0.185):
            corner = box(f'DeskCorner_{sx:.2f}_{sy:.2f}', (0.045, 0.045, 0.036), (sx, sy, 0.001), 0.003, 1, gold)
            corner.matrix_world = desk_mat @ corner.matrix_world
            metals.append(corner)

    # Open leather-bound folio resting on top of DeskBoard (z=+0.016 in desk local)
    cover = box('FolioCover', (0.42, 0.30, 0.010), (0, 0.01, 0.021), 0.002, 1, wood)
    cover.matrix_world = desk_mat @ cover.matrix_world
    timber.append(cover)

    # Single UV-mapped cream page plane mapped directly 0..1 to folio_mat
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('UVMap')
    pw, ph = 0.395, 0.278
    pz = 0.027
    py0 = 0.01
    verts = [
        bm.verts.new((-pw * 0.5, py0 - ph * 0.5, pz)),
        bm.verts.new((pw * 0.5, py0 - ph * 0.5, pz)),
        bm.verts.new((pw * 0.5, py0 + ph * 0.5, pz)),
        bm.verts.new((-pw * 0.5, py0 + ph * 0.5, pz)),
    ]
    face = bm.faces.new(verts)
    uvs = [(0, 0), (1, 0), (1, 1), (0, 1)]
    for loop, uv in zip(face.loops, uvs):
        loop[uv_layer].uv = uv
    pmesh = bpy.data.meshes.new('FolioPages')
    bm.to_mesh(pmesh)
    bm.free()
    pages_obj = bpy.data.objects.new('FolioPages', pmesh)
    bpy.context.collection.objects.link(pages_obj)
    pages_obj.matrix_world = desk_mat
    pages_obj.data.materials.append(folio_mat)

    bpy.context.view_layer.update()
    baked_wood = bake(timber, 'LecternWalnut', 512, ao_strength=0.38, ao_distance=0.22, metallic=0.0)
    baked_gold = bake(metals, 'LecternBrass', 256, ao_strength=0.28, ao_distance=0.15, metallic=0.86)
    cb.apply_transform(pages_obj)
    cb.ground_and_center_objects([baked_wood, baked_gold, pages_obj], center_xy=True, ground_z=True)
    return [baked_wood, baked_gold, pages_obj]


if __name__ == '__main__':
    targets = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    builders = (
        chandelier_classic,
        chandelier_modern,
        lantern_japan,
        planter_laurel,
        bonsai_japan,
        urn_marble,
        lectern_info,
    )
    for build in builders:
        if targets and build.__name__ not in targets:
            continue
        cb.clear_scene()
        cb.enable_cycles_gpu()
        cb.export_glb(build(), str(OUTPUT / (build.__name__ + '.glb')))
