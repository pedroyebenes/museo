"""Shared Blender 5.3 + Cycles GPU utilities for Museo Virtual 3D asset pipeline."""

import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def enable_cycles_gpu(samples=32):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'GPU'
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.02
    scene.cycles.use_denoising = False

    prefs = bpy.context.preferences
    cycles_addon = prefs.addons.get('cycles')
    if cycles_addon is None:
        bpy.ops.preferences.addon_enable(module='cycles')
        cycles_addon = prefs.addons['cycles']
    cprefs = cycles_addon.preferences

    selected_backend = None
    enabled_devices = []

    for backend in ('OPTIX', 'CUDA'):
        try:
            cprefs.compute_device_type = backend
            cprefs.get_devices()
        except Exception as exc:
            print(f'[cycles] Backend {backend} unavailable: {exc}')
            continue

        gpu_found = False
        names = []
        for dev in cprefs.devices:
            if dev.type == backend:
                dev.use = True
                gpu_found = True
                names.append(f'{dev.name} ({dev.type})')
            else:
                dev.use = False
        if gpu_found:
            selected_backend = backend
            enabled_devices = names
            break

    if not selected_backend:
        raise RuntimeError(
            'No OPTIX or CUDA GPU device detected by Blender Cycles! '
            'Check NVIDIA driver / WSL libcuda / libnvoptix.'
        )

    print(f'[cycles] Active backend: {selected_backend}, devices: {enabled_devices}')
    return selected_backend, enabled_devices


def set_smooth_shading(obj, auto_angle_deg=None):
    mesh = obj.data
    if auto_angle_deg is None:
        mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
        mesh.update()
        return

    # Use bmesh edge angle marking + EdgeSplit modifier or smooth with sharp edges
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.edges.ensure_lookup_table()
    thresh = math.radians(auto_angle_deg)
    for e in bm.edges:
        if len(e.link_faces) == 2:
            ang = e.calc_face_angle(0.0)
            e.smooth = ang < thresh
        else:
            e.smooth = False
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()


def apply_transform(obj, location=False, rotation=True, scale=True):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=location, rotation=rotation, scale=scale)


def world_bbox(objs):
    if not isinstance(objs, (list, tuple)):
        objs = [objs]
    min_v = Vector((1e9, 1e9, 1e9))
    max_v = Vector((-1e9, -1e9, -1e9))
    for obj in objs:
        if obj.type != 'MESH':
            continue
        for corner in obj.bound_box:
            wc = obj.matrix_world @ Vector(corner)
            min_v.x = min(min_v.x, wc.x)
            min_v.y = min(min_v.y, wc.y)
            min_v.z = min(min_v.z, wc.z)
            max_v.x = max(max_v.x, wc.x)
            max_v.y = max(max_v.y, wc.y)
            max_v.z = max(max_v.z, wc.z)
    return min_v, max_v


def ground_and_center_objects(objs, center_xy=True, ground_z=True):
    if not isinstance(objs, (list, tuple)):
        objs = [objs]
    bpy.context.view_layer.update()
    min_v, max_v = world_bbox(objs)
    dx = -(min_v.x + max_v.x) * 0.5 if center_xy else 0.0
    dy = -(min_v.y + max_v.y) * 0.5 if center_xy else 0.0
    dz = -min_v.z if ground_z else 0.0
    shift = Vector((dx, dy, dz))
    for obj in objs:
        if obj.parent is None:
            obj.location += shift
    bpy.context.view_layer.update()
    return min_v + shift, max_v + shift


def smart_uv_unwrap(obj, angle_limit_deg=66.0, island_margin=0.015):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    if not obj.data.uv_layers:
        obj.data.uv_layers.new(name='UVMap')
    obj.data.uv_layers.active_index = 0
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(
        angle_limit=math.radians(angle_limit_deg),
        island_margin=island_margin,
        area_weight=0.0,
        correct_aspect=True,
        scale_to_bounds=True,
    )
    bpy.ops.object.mode_set(mode='OBJECT')


def join_objects(objs, name='Joined'):
    mesh_objs = [o for o in objs if o.type == 'MESH']
    if len(mesh_objs) == 1:
        res = mesh_objs[0]
        res.name = name
        return res
    bpy.ops.object.select_all(action='DESELECT')
    for o in mesh_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    bpy.ops.object.join()
    res = bpy.context.view_layer.objects.active
    res.name = name
    return res


def decimate_object(obj, target_tris):
    tri_count = sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)
    if tri_count <= target_tris:
        return obj
    ratio = max(0.01, min(1.0, target_tris / float(tri_count)))
    mod = obj.modifiers.new(name='Decimate', type='DECIMATE')
    mod.decimate_type = 'COLLAPSE'
    mod.ratio = ratio
    mod.use_collapse_triangulate = False
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    return obj


# ---------------------------------------------------------------------------
# Procedural Museum PBR Materials (Object-space, seamless)
# ---------------------------------------------------------------------------

def _new_material(name):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    out.location = (600, 0)
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.location = (250, 0)
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat, nt, bsdf, out


def _obj_coords(nt, scale=(1.0, 1.0, 1.0)):
    tc = nt.nodes.new('ShaderNodeTexCoord')
    tc.location = (-1000, 0)
    mp = nt.nodes.new('ShaderNodeMapping')
    mp.location = (-800, 0)
    mp.inputs['Scale'].default_value = scale
    nt.links.new(tc.outputs['Object'], mp.inputs['Vector'])
    return mp.outputs['Vector']


def make_marble_mat(name='CarraraMarble', base_rgb=(0.88, 0.85, 0.79), vein_rgb=(0.48, 0.45, 0.42),
                    vein_scale=2.8, rough_min=0.22, rough_max=0.40, bump_strength=0.04):
    mat, nt, bsdf, _ = _new_material(name)
    vec = _obj_coords(nt, (vein_scale, vein_scale, vein_scale))

    noise1 = nt.nodes.new('ShaderNodeTexNoise')
    noise1.inputs['Scale'].default_value = 3.2
    noise1.inputs['Detail'].default_value = 8.0
    noise1.inputs['Roughness'].default_value = 0.58
    noise1.inputs['Distortion'].default_value = 1.4
    nt.links.new(vec, noise1.inputs['Vector'])

    wave = nt.nodes.new('ShaderNodeTexWave')
    wave.wave_type = 'BANDS'
    wave.bands_direction = 'DIAGONAL'
    wave.wave_profile = 'SIN'
    wave.inputs['Scale'].default_value = 1.8
    wave.inputs['Distortion'].default_value = 6.5
    wave.inputs['Detail'].default_value = 6.0
    wave.inputs['Detail Scale'].default_value = 2.0
    nt.links.new(vec, wave.inputs['Vector'])

    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (*vein_rgb, 1.0)
    e1 = ramp.color_ramp.elements.new(0.18)
    e1.color = (*((base_rgb[i] * 0.72 + vein_rgb[i] * 0.28) for i in range(3)), 1.0)
    ramp.color_ramp.elements[-1].position = 0.52
    ramp.color_ramp.elements[-1].color = (*base_rgb, 1.0)
    nt.links.new(wave.outputs['Fac'], ramp.inputs['Fac'])

    # Subtle micro tone variation
    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.blend_type = 'MULTIPLY'
    mix.inputs['Factor'].default_value = 0.14
    nt.links.new(ramp.outputs['Color'], mix.inputs[6])
    nt.links.new(noise1.outputs['Fac'], mix.inputs[7])
    nt.links.new(mix.outputs[2], bsdf.inputs['Base Color'])

    # Roughness variation
    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['From Min'].default_value = 0.25
    mr.inputs['From Max'].default_value = 0.75
    mr.inputs['To Min'].default_value = rough_min
    mr.inputs['To Max'].default_value = rough_max
    nt.links.new(noise1.outputs['Fac'], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = bump_strength
    bump.inputs['Distance'].default_value = 0.005
    nt.links.new(noise1.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    bsdf.inputs['Metallic'].default_value = 0.0
    return mat


def make_travertine_mat(name='Travertine'):
    mat, nt, bsdf, _ = _new_material(name)
    vec = _obj_coords(nt, (1.8, 1.8, 4.5))

    wave = nt.nodes.new('ShaderNodeTexWave')
    wave.wave_type = 'BANDS'
    wave.bands_direction = 'Z'
    wave.inputs['Scale'].default_value = 2.6
    wave.inputs['Distortion'].default_value = 3.8
    wave.inputs['Detail'].default_value = 7.0
    nt.links.new(vec, wave.inputs['Vector'])

    pores = nt.nodes.new('ShaderNodeTexNoise')
    pores.inputs['Scale'].default_value = 28.0
    pores.inputs['Detail'].default_value = 8.0
    pores.inputs['Roughness'].default_value = 0.72
    nt.links.new(vec, pores.inputs['Vector'])

    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.15
    ramp.color_ramp.elements[0].color = (0.64, 0.56, 0.45, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (0.86, 0.80, 0.70, 1.0)
    nt.links.new(wave.outputs['Fac'], ramp.inputs['Fac'])

    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.blend_type = 'MULTIPLY'
    mix.inputs['Factor'].default_value = 0.16
    nt.links.new(ramp.outputs['Color'], mix.inputs[6])
    nt.links.new(pores.outputs['Fac'], mix.inputs[7])
    nt.links.new(mix.outputs[2], bsdf.inputs['Base Color'])

    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value = 0.44
    mr.inputs['To Max'].default_value = 0.72
    nt.links.new(pores.outputs['Fac'], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.12
    bump.inputs['Distance'].default_value = 0.004
    nt.links.new(pores.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def make_limestone_mat(name='Limestone', base_rgb=(0.86, 0.82, 0.74), dark_rgb=(0.72, 0.67, 0.59)):
    mat, nt, bsdf, _ = _new_material(name)
    vec = _obj_coords(nt, (2.2, 2.2, 2.2))

    n_macro = nt.nodes.new('ShaderNodeTexNoise')
    n_macro.inputs['Scale'].default_value = 4.5
    n_macro.inputs['Detail'].default_value = 6.0
    n_macro.inputs['Roughness'].default_value = 0.6
    nt.links.new(vec, n_macro.inputs['Vector'])

    n_micro = nt.nodes.new('ShaderNodeTexNoise')
    n_micro.inputs['Scale'].default_value = 34.0
    n_micro.inputs['Detail'].default_value = 8.0
    n_micro.inputs['Roughness'].default_value = 0.75
    nt.links.new(vec, n_micro.inputs['Vector'])

    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.2
    ramp.color_ramp.elements[0].color = (*dark_rgb, 1.0)
    ramp.color_ramp.elements[1].position = 0.82
    ramp.color_ramp.elements[1].color = (*base_rgb, 1.0)
    nt.links.new(n_macro.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])

    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value = 0.58
    mr.inputs['To Max'].default_value = 0.82
    nt.links.new(n_micro.outputs['Fac'], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.14
    bump.inputs['Distance'].default_value = 0.004
    nt.links.new(n_micro.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def make_patinated_metal_mat(
    name='PatinatedBronze',
    crevice_rgb=(0.11, 0.08, 0.05),
    mid_rgb=(0.28, 0.20, 0.12),
    edge_rgb=(0.66, 0.49, 0.26),
    rough_min=0.22,
    rough_max=0.52,
    metallic=0.88,
    pointiness_contrast=1.0,
    noise_scale=12.0,
    bump_strength=0.06,
):
    mat, nt, bsdf, _ = _new_material(name)
    vec = _obj_coords(nt, (noise_scale, noise_scale, noise_scale))

    geom = nt.nodes.new('ShaderNodeNewGeometry')
    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 1.6
    noise.inputs['Detail'].default_value = 7.0
    noise.inputs['Roughness'].default_value = 0.62
    nt.links.new(vec, noise.inputs['Vector'])

    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 16
    ao.inputs['Distance'].default_value = 0.22

    # Combine Pointiness (edges bright) with AO (crevices dark) + organic noise
    pramp = nt.nodes.new('ShaderNodeValToRGB')
    span = 0.075 / max(0.3, pointiness_contrast)
    pramp.color_ramp.elements[0].position = max(0.0, 0.50 - span)
    pramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    pramp.color_ramp.elements[1].position = min(1.0, 0.50 + span)
    pramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(geom.outputs['Pointiness'], pramp.inputs['Fac'])

    mix_wear = nt.nodes.new('ShaderNodeMix')
    mix_wear.data_type = 'FLOAT'
    mix_wear.inputs['Factor'].default_value = 0.35
    nt.links.new(pramp.outputs['Color'], mix_wear.inputs[2])
    nt.links.new(noise.outputs['Fac'], mix_wear.inputs[3])

    mix_ao = nt.nodes.new('ShaderNodeMix')
    mix_ao.data_type = 'FLOAT'
    mix_ao.inputs['Factor'].default_value = 0.45
    nt.links.new(mix_wear.outputs[0], mix_ao.inputs[2])
    nt.links.new(ao.outputs['AO'], mix_ao.inputs[3])

    cramp = nt.nodes.new('ShaderNodeValToRGB')
    cramp.color_ramp.elements[0].position = 0.20
    cramp.color_ramp.elements[0].color = (*crevice_rgb, 1.0)
    em = cramp.color_ramp.elements.new(0.54)
    em.color = (*mid_rgb, 1.0)
    cramp.color_ramp.elements[-1].position = 0.80
    cramp.color_ramp.elements[-1].color = (*edge_rgb, 1.0)
    nt.links.new(mix_ao.outputs[0], cramp.inputs['Fac'])
    nt.links.new(cramp.outputs['Color'], bsdf.inputs['Base Color'])

    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['From Min'].default_value = 0.20
    mr.inputs['From Max'].default_value = 0.80
    mr.inputs['To Min'].default_value = rough_max
    mr.inputs['To Max'].default_value = rough_min
    nt.links.new(mix_ao.outputs[0], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])

    bsdf.inputs['Metallic'].default_value = metallic

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = bump_strength
    bump.inputs['Distance'].default_value = 0.003
    nt.links.new(noise.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def make_granite_moss_mat(name='CarvedGranite'):
    mat, nt, bsdf, _ = _new_material(name)
    vec = _obj_coords(nt, (5.5, 5.5, 5.5))

    n1 = nt.nodes.new('ShaderNodeTexNoise')
    n1.inputs['Scale'].default_value = 6.0
    n1.inputs['Detail'].default_value = 10.0
    n1.inputs['Roughness'].default_value = 0.72
    nt.links.new(vec, n1.inputs['Vector'])

    n2 = nt.nodes.new('ShaderNodeTexVoronoi')
    n2.inputs['Scale'].default_value = 32.0
    nt.links.new(vec, n2.inputs['Vector'])

    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 16
    ao.inputs['Distance'].default_value = 0.25

    cramp = nt.nodes.new('ShaderNodeValToRGB')
    cramp.color_ramp.elements[0].position = 0.22
    cramp.color_ramp.elements[0].color = (0.34, 0.34, 0.31, 1.0)
    e1 = cramp.color_ramp.elements.new(0.55)
    e1.color = (0.53, 0.52, 0.48, 1.0)
    cramp.color_ramp.elements[-1].position = 0.85
    cramp.color_ramp.elements[-1].color = (0.68, 0.66, 0.61, 1.0)
    nt.links.new(n1.outputs['Fac'], cramp.inputs['Fac'])

    # Subtle weathered olive-moss tint inside deep crevices only
    moss_mix = nt.nodes.new('ShaderNodeMix')
    moss_mix.data_type = 'RGBA'
    moss_mix.inputs[6].default_value = (0.28, 0.33, 0.22, 1.0)
    nt.links.new(ao.outputs['AO'], moss_mix.inputs['Factor'])
    nt.links.new(cramp.outputs['Color'], moss_mix.inputs[7])
    nt.links.new(moss_mix.outputs[2], bsdf.inputs['Base Color'])

    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value = 0.68
    mr.inputs['To Max'].default_value = 0.92
    nt.links.new(n2.outputs['Distance'], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.22
    bump.inputs['Distance'].default_value = 0.005
    nt.links.new(n1.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def make_basalt_mat(name='Basalt'):
    mat, nt, bsdf, _ = _new_material(name)
    vec = _obj_coords(nt, (6.0, 6.0, 6.0))
    n = nt.nodes.new('ShaderNodeTexNoise')
    n.inputs['Scale'].default_value = 14.0
    n.inputs['Detail'].default_value = 8.0
    n.inputs['Roughness'].default_value = 0.68
    nt.links.new(vec, n.inputs['Vector'])

    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.25
    ramp.color_ramp.elements[0].color = (0.09, 0.095, 0.105, 1.0)
    ramp.color_ramp.elements[1].position = 0.80
    ramp.color_ramp.elements[1].color = (0.18, 0.185, 0.20, 1.0)
    nt.links.new(n.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])

    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value = 0.56
    mr.inputs['To Max'].default_value = 0.82
    nt.links.new(n.outputs['Fac'], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.12
    bump.inputs['Distance'].default_value = 0.003
    nt.links.new(n.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def make_walnut_mat(name='WalnutWood'):
    mat, nt, bsdf, _ = _new_material(name)
    vec = _obj_coords(nt, (2.2, 8.5, 2.2))
    wave = nt.nodes.new('ShaderNodeTexWave')
    wave.wave_type = 'RINGS'
    wave.rings_direction = 'X'
    wave.inputs['Scale'].default_value = 3.6
    wave.inputs['Distortion'].default_value = 4.2
    wave.inputs['Detail'].default_value = 6.0
    nt.links.new(vec, wave.inputs['Vector'])

    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.15
    ramp.color_ramp.elements[0].color = (0.12, 0.068, 0.036, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (0.28, 0.165, 0.095, 1.0)
    nt.links.new(wave.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])

    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value = 0.34
    mr.inputs['To Max'].default_value = 0.54
    nt.links.new(wave.outputs['Fac'], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.06
    bump.inputs['Distance'].default_value = 0.002
    nt.links.new(wave.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def make_cognac_leather_mat(name='CognacLeather'):
    mat, nt, bsdf, _ = _new_material(name)
    vec = _obj_coords(nt, (3.5, 3.5, 3.5))

    grain = nt.nodes.new('ShaderNodeTexVoronoi')
    grain.inputs['Scale'].default_value = 72.0
    nt.links.new(vec, grain.inputs['Vector'])

    mott = nt.nodes.new('ShaderNodeTexNoise')
    mott.inputs['Scale'].default_value = 5.0
    mott.inputs['Detail'].default_value = 6.0
    nt.links.new(vec, mott.inputs['Vector'])

    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 16
    ao.inputs['Distance'].default_value = 0.09

    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.25
    ramp.color_ramp.elements[0].color = (0.24, 0.115, 0.055, 1.0)
    ramp.color_ramp.elements[1].position = 0.80
    ramp.color_ramp.elements[1].color = (0.44, 0.225, 0.105, 1.0)
    nt.links.new(mott.outputs['Fac'], ramp.inputs['Fac'])

    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.blend_type = 'MULTIPLY'
    mix.inputs['Factor'].default_value = 0.72
    nt.links.new(ramp.outputs['Color'], mix.inputs[6])
    nt.links.new(ao.outputs['AO'], mix.inputs[7])
    nt.links.new(mix.outputs[2], bsdf.inputs['Base Color'])

    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value = 0.40
    mr.inputs['To Max'].default_value = 0.62
    nt.links.new(mott.outputs['Fac'], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.14
    bump.inputs['Distance'].default_value = 0.002
    nt.links.new(grain.outputs['Distance'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def make_emissive_mat(name='WarmLens', color=(1.0, 0.94, 0.80), strength=2.6):
    mat, nt, bsdf, _ = _new_material(name)
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Emission Color'].default_value = (*color, 1.0)
    bsdf.inputs['Emission Strength'].default_value = strength
    bsdf.inputs['Roughness'].default_value = 0.2
    return mat


# ---------------------------------------------------------------------------
# Baking helpers (Cycles GPU)
# ---------------------------------------------------------------------------

def _create_image(name, width, height, non_color=False, float_buffer=False):
    img = bpy.data.images.new(name=name, width=width, height=height, alpha=False, float_buffer=float_buffer)
    img.colorspace_settings.name = 'Non-Color' if non_color else 'sRGB'
    return img


def _insert_active_bake_node(mat, img):
    nt = mat.node_tree
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = img
    for n in nt.nodes:
        n.select = False
    tex.select = True
    nt.nodes.active = tex
    return tex


def _remove_bake_nodes(mats, nodes):
    for mat, node in zip(mats, nodes):
        if mat and node and node.name in mat.node_tree.nodes:
            mat.node_tree.nodes.remove(node)


def bake_single_object_pbr(
    obj,
    name,
    res=1024,
    high_obj=None,
    cage_extrusion=0.025,
    max_ray_distance=0.08,
    ao_strength=0.38,
    ao_distance=0.35,
    samples_color=20,
    samples_normal=16,
    samples_ao=24,
    bake_metallic=True,
    fixed_metallic=None,
    metallic_val=0.0,
):
    """Bakes procedural material on obj (or from high_obj -> obj) into clean PBR maps and assigns a glTF-ready material."""
    scene = bpy.context.scene
    scene.render.bake.margin = 12
    scene.render.bake.margin_type = 'EXTEND'
    scene.render.bake.use_clear = True

    src_obj = high_obj if high_obj is not None else obj
    src_mats = [m for m in src_obj.data.materials if m and m.use_nodes]
    if not src_mats:
        raise ValueError(f'{src_obj.name} has no node material to bake')

    # Temporary target image node on obj's own materials (for non-selected-to-active)
    albedo_img = _create_image(f'{name}_albedo', res, res, non_color=False)
    rough_img = _create_image(f'{name}_rough', res, res, non_color=True)
    ao_img = _create_image(f'{name}_ao', res, res, non_color=True)
    norm_img = _create_image(f'{name}_normal', res, res, non_color=True)

    # Ensure obj has at least one material slot
    if len(obj.data.materials) == 0:
        temp_mat, _, _, _ = _new_material(f'{name}_temp')
        obj.data.materials.append(temp_mat)

    def _select_for_bake(selected_to_active):
        bpy.ops.object.select_all(action='DESELECT')
        if selected_to_active and high_obj is not None:
            high_obj.select_set(True)
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj

    def _run_emit_bake(out_img, samples, hook_fn, selected_to_active):
        saved_links = []
        temp_nodes = []
        active_bake_nodes = []
        target_mats = src_mats if selected_to_active else [m for m in obj.data.materials if m and m.use_nodes]

        # Prepare active image node on obj materials (Cycles always reads active image from destination object)
        obj_mats = [m for m in obj.data.materials if m and m.use_nodes]
        for m in obj_mats:
            active_bake_nodes.append(_insert_active_bake_node(m, out_img))

        for m in src_mats:
            nt = m.node_tree
            out_node = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None)
            bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
            if not out_node or not bsdf:
                saved_links.append(None)
                temp_nodes.append([])
                continue
            prev_from = out_node.inputs['Surface'].links[0].from_socket if out_node.inputs['Surface'].is_linked else None
            emit = nt.nodes.new('ShaderNodeEmission')
            created = [emit]
            hook_fn(nt, bsdf, emit, created)
            nt.links.new(emit.outputs['Emission'], out_node.inputs['Surface'])
            saved_links.append((nt, out_node, prev_from))
            temp_nodes.append(created)

        scene.cycles.samples = samples
        _select_for_bake(selected_to_active)
        if selected_to_active:
            bpy.ops.object.bake(
                type='EMIT',
                use_selected_to_active=True,
                cage_extrusion=cage_extrusion,
                max_ray_distance=max_ray_distance,
                margin=12,
                use_clear=True,
            )
        else:
            bpy.ops.object.bake(type='EMIT', margin=12, use_clear=True)

        for info, created in zip(saved_links, temp_nodes):
            if info is not None:
                nt, out_node, prev_from = info
                if prev_from is not None:
                    nt.links.new(prev_from, out_node.inputs['Surface'])
                for tn in created:
                    if tn.name in nt.nodes:
                        nt.nodes.remove(tn)
        _remove_bake_nodes(obj_mats, active_bake_nodes)

    use_s2a = high_obj is not None

    def hook_albedo(nt, bsdf, emit, created):
        inp = bsdf.inputs['Base Color']
        if inp.is_linked:
            nt.links.new(inp.links[0].from_socket, emit.inputs['Color'])
        else:
            emit.inputs['Color'].default_value = inp.default_value

    def hook_rough(nt, bsdf, emit, created):
        inp = bsdf.inputs['Roughness']
        if inp.is_linked:
            nt.links.new(inp.links[0].from_socket, emit.inputs['Color'])
        else:
            v = inp.default_value
            emit.inputs['Color'].default_value = (v, v, v, 1.0)

    def hook_ao(nt, bsdf, emit, created):
        ao_n = nt.nodes.new('ShaderNodeAmbientOcclusion')
        ao_n.samples = 16
        ao_n.inputs['Distance'].default_value = ao_distance
        created.append(ao_n)
        nt.links.new(ao_n.outputs['AO'], emit.inputs['Color'])

    print(f'[bake] {name}: albedo ({res}x{res})...')
    _run_emit_bake(albedo_img, samples_color, hook_albedo, use_s2a)
    print(f'[bake] {name}: roughness...')
    _run_emit_bake(rough_img, max(8, samples_color // 2), hook_rough, use_s2a)
    print(f'[bake] {name}: ambient occlusion...')
    _run_emit_bake(ao_img, samples_ao, hook_ao, use_s2a)

    # Bake tangent-space Normal map
    print(f'[bake] {name}: normal...')
    obj_mats = [m for m in obj.data.materials if m and m.use_nodes]
    active_bake_nodes = [_insert_active_bake_node(m, norm_img) for m in obj_mats]
    scene.cycles.samples = samples_normal
    _select_for_bake(use_s2a)
    if use_s2a:
        bpy.ops.object.bake(
            type='NORMAL',
            normal_space='TANGENT',
            use_selected_to_active=True,
            cage_extrusion=cage_extrusion,
            max_ray_distance=max_ray_distance,
            margin=12,
            use_clear=True,
        )
    else:
        bpy.ops.object.bake(
            type='NORMAL',
            normal_space='TANGENT',
            margin=12,
            use_clear=True,
        )
    _remove_bake_nodes(obj_mats, active_bake_nodes)

    # Blend subtle AO into albedo so recessed folds/flutes read beautifully under real-time lighting
    if ao_strength > 0.0:
        import numpy as np
        alb = np.array(albedo_img.pixels[:], dtype=np.float32)
        ao_px = np.array(ao_img.pixels[:], dtype=np.float32)
        factor = (1.0 - ao_strength) + ao_strength * ao_px[0::4]
        alb[0::4] = np.clip(alb[0::4] * factor, 0.0, 1.0)
        alb[1::4] = np.clip(alb[1::4] * factor, 0.0, 1.0)
        alb[2::4] = np.clip(alb[2::4] * factor, 0.0, 1.0)
        albedo_img.pixels[:] = alb.tolist()
        albedo_img.pack()
    else:
        albedo_img.pack()

    rough_img.pack()
    norm_img.pack()
    ao_img.pack()

    # Build clean Principled BSDF material for glTF 2.0 export
    final_mat, nt, bsdf, _ = _new_material(f'Mat_{name}')
    tex_alb = nt.nodes.new('ShaderNodeTexImage')
    tex_alb.image = albedo_img
    nt.links.new(tex_alb.outputs['Color'], bsdf.inputs['Base Color'])

    tex_rough = nt.nodes.new('ShaderNodeTexImage')
    tex_rough.image = rough_img
    nt.links.new(tex_rough.outputs['Color'], bsdf.inputs['Roughness'])

    if fixed_metallic is not None:
        bsdf.inputs['Metallic'].default_value = float(fixed_metallic)
    elif bake_metallic:
        # Read metallic value from primary source material
        src_bsdf = next((n for n in src_mats[0].node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        bsdf.inputs['Metallic'].default_value = (
            float(src_bsdf.inputs['Metallic'].default_value) if src_bsdf else float(metallic_val)
        )
    else:
        bsdf.inputs['Metallic'].default_value = float(metallic_val)

    tex_norm = nt.nodes.new('ShaderNodeTexImage')
    tex_norm.image = norm_img
    norm_node = nt.nodes.new('ShaderNodeNormalMap')
    norm_node.inputs['Strength'].default_value = 1.0
    nt.links.new(tex_norm.outputs['Color'], norm_node.inputs['Color'])
    nt.links.new(norm_node.outputs['Normal'], bsdf.inputs['Normal'])

    # Assign final material to obj
    obj.data.materials.clear()
    obj.data.materials.append(final_mat)
    return final_mat


def _detect_gltf_webp_support():
    prop = bpy.ops.export_scene.gltf.get_rna_type().properties.get('export_image_format')
    if prop is None:
        return 'AUTO'
    items = {i.identifier for i in prop.enum_items}
    if 'WEBP' in items:
        return 'WEBP'
    return 'AUTO'


def export_glb(objs, filepath, draco=True, image_format='WEBP', image_quality=84):
    os.makedirs(os.path.dirname(filepath), exist_ok=True)
    if not isinstance(objs, (list, tuple)):
        objs = [objs]
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]

    chosen_fmt = image_format
    if chosen_fmt == 'WEBP':
        chosen_fmt = _detect_gltf_webp_support()

    kwargs = dict(
        filepath=filepath,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format=chosen_fmt,
    )
    if chosen_fmt == 'WEBP':
        prop_names = {p.identifier for p in bpy.ops.export_scene.gltf.get_rna_type().properties}
        if 'export_image_quality' in prop_names:
            kwargs['export_image_quality'] = image_quality
        elif 'export_webp_fallback' in prop_names:
            pass
    if draco:
        kwargs.update(
            export_draco_mesh_compression_enable=True,
            export_draco_mesh_compression_level=6,
            export_draco_position_quantization=14,
            export_draco_normal_quantization=10,
            export_draco_texcoord_quantization=12,
        )

    bpy.ops.export_scene.gltf(**kwargs)
    size_kb = os.path.getsize(filepath) / 1024.0
    tris = sum(sum(max(0, len(p.vertices) - 2) for p in o.data.polygons) for o in objs if o.type == 'MESH')
    print(f'[export] {filepath} ({size_kb:.1f} KB, {tris} tris, fmt={chosen_fmt}, draco={draco})')
