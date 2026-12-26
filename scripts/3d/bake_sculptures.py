"""Process 5 AI sculpture meshes + build 2 precision Blender sculptures, baked with Cycles GPU PBR.

Outputs to public/models/:
  - sculpture_renacimiento.glb   (AI mesh -> Carrara marble, ~1.12m)
  - sculpture_barroco.glb        (AI mesh -> Florentine patinated bronze, ~1.15m)
  - sculpture_neoclasicismo.glb  (AI mesh -> Statuario marble, ~1.12m)
  - sculpture_impresionismo.glb  (AI mesh -> Rodin dark bronze, ~1.15m)
  - sculpture_simbolismo.glb     (AI mesh -> Art Nouveau gilded bronze w/ verdigris, ~1.18m)
  - sculpture_moderno.glb        (Precision Sub-D organic perforated bronze on basalt plinth, ~1.18m)
  - sculpture_japones.glb        (Precision hexagonal Kasuga stone toro lantern, ~1.28m)
"""

import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import common_blender as cb

RAW_DIR = (
    '/home/pedro/.t3/userdata/providers/antigravity/'
    'ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/'
    'antigravity-acp/brain/a9eeac3c-4dd3-4b4b-b5a9-31de11881404/scratch/3d-work/raw_meshes'
)
MODELS_DIR = '/home/pedro/workspaces/museo/public/models'


def _import_raw_mesh(filepath, name):
    bpy.ops.import_scene.gltf(filepath=filepath)
    meshes = [o for o in bpy.context.selected_objects if o.type == 'MESH']
    if not meshes:
        raise RuntimeError(f'No mesh found in {filepath}')
    if len(meshes) > 1:
        obj = cb.join_objects(meshes, name=name)
    else:
        obj = meshes[0]
        obj.name = name

    # Detach parent if any, keeping world transform
    if obj.parent is not None:
        mw = obj.matrix_world.copy()
        obj.parent = None
        obj.matrix_world = mw

    cb.apply_transform(obj, location=True, rotation=True, scale=True)
    return obj


def _scale_to_height(obj, target_h, center_xy=True, ground_z=True):
    min_v, max_v = cb.world_bbox(obj)
    cur_h = max(1e-5, max_v.z - min_v.z)
    s = target_h / cur_h
    obj.scale = (s, s, s)
    cb.apply_transform(obj)
    cb.ground_and_center_objects(obj, center_xy=center_xy, ground_z=ground_z)


def _process_ai_sculpture(name, raw_filename, target_h, target_tris, mat_fn, yaw_deg=0.0,
                          metallic=0.0, ao_strength=0.45, ao_distance=0.22,
                          add_plinth_pad=False, smooth_iters=1, tex_res=1024,
                          cage_extrusion=0.009, max_ray_distance=0.032):
    raw_path = os.path.join(RAW_DIR, raw_filename)
    if not os.path.exists(raw_path):
        print(f'[sculpt] SKIPPING {name} (missing {raw_path})')
        return

    print(f'\n=== Baking AI sculpture: {name} ===')
    cb.clear_scene()
    cb.enable_cycles_gpu(samples=24)

    high_obj = _import_raw_mesh(raw_path, f'{name}_HP')

    # Apply orientation correction if specified (Hunyuan3D front is typically +Z or -Y -> align to -Y Blender = +Z Three.js)
    if yaw_deg != 0.0:
        high_obj.rotation_euler = Euler((0.0, 0.0, math.radians(yaw_deg)))
        cb.apply_transform(high_obj)

    _scale_to_height(high_obj, target_h)

    # Slight corrective/smooth pass on high-poly to remove marching-cubes stair-stepping without losing folds
    if smooth_iters > 0:
        sm = high_obj.modifiers.new('Smooth', type='SMOOTH')
        sm.factor = 0.35
        sm.iterations = smooth_iters
        bpy.ops.object.select_all(action='DESELECT')
        high_obj.select_set(True)
        bpy.context.view_layer.objects.active = high_obj
        bpy.ops.object.modifier_apply(modifier=sm.name)

    cb.set_smooth_shading(high_obj)
    high_obj.data.materials.clear()
    high_obj.data.materials.append(mat_fn())

    # Duplicate for low-poly target
    low_obj = high_obj.copy()
    low_obj.data = high_obj.data.copy()
    low_obj.name = name
    bpy.context.collection.objects.link(low_obj)

    cb.decimate_object(low_obj, target_tris)
    cb.set_smooth_shading(low_obj)
    cb.smart_uv_unwrap(low_obj, angle_limit_deg=66.0, island_margin=0.015)

    cb.bake_single_object_pbr(
        low_obj,
        name=name,
        res=tex_res,
        high_obj=high_obj,
        cage_extrusion=cage_extrusion,
        max_ray_distance=max_ray_distance,
        ao_strength=ao_strength,
        ao_distance=ao_distance,
        samples_color=20,
        samples_normal=20,
        samples_ao=24,
        fixed_metallic=metallic,
    )

    bpy.data.objects.remove(high_obj, do_unlink=True)
    export_objs = [low_obj]

    if add_plinth_pad:
        # Thin beveled dark basalt seating disc so irregular base seats flush on pedestal
        min_v, max_v = cb.world_bbox(low_obj)
        pad_r = max(0.20, min(0.38, max(max_v.x - min_v.x, max_v.y - min_v.y) * 0.42))
        bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=pad_r, depth=0.036, location=(0, 0, 0.018))
        pad = bpy.context.active_object
        pad.name = f'{name}_Pad'
        cb.set_smooth_shading(pad, 45.0)
        pad.data.materials.append(cb.make_basalt_mat())
        cb.smart_uv_unwrap(pad)
        cb.bake_single_object_pbr(pad, name=f'{name}_Pad', res=256, ao_strength=0.35, ao_distance=0.15,
                                 samples_color=10, samples_normal=8, samples_ao=10, fixed_metallic=0.0)
        low_obj.location.z += 0.032
        cb.apply_transform(low_obj, location=True)
        export_objs.append(pad)

    cb.ground_and_center_objects(export_objs)
    min_v, max_v = cb.world_bbox(export_objs)
    print(f'[sculpt] {name} dims: X={max_v.x - min_v.x:.3f}, Y={max_v.y - min_v.y:.3f}, Z={max_v.z - min_v.z:.3f}')
    cb.export_glb(export_objs, os.path.join(MODELS_DIR, f'{name}.glb'))


# ---------------------------------------------------------------------------
# 6. Modern Abstract Perforated Bronze Sculpture (sculpture_moderno.glb)
# ---------------------------------------------------------------------------

def build_sculpture_moderno():
    print('\n=== Building sculpture_moderno.glb ===')
    cb.clear_scene()
    cb.enable_cycles_gpu(samples=24)

    bronze_mat = cb.make_patinated_metal_mat(
        'ModernBronze',
        crevice_rgb=(0.24, 0.16, 0.07),
        mid_rgb=(0.66, 0.48, 0.22),
        edge_rgb=(0.94, 0.78, 0.42),
        rough_min=0.14,
        rough_max=0.30,
        metallic=0.95,
        pointiness_contrast=1.2,
        noise_scale=9.0,
        bump_strength=0.025,
    )
    basalt_mat = cb.make_basalt_mat('ModernBasalt')

    # Dark stepped basalt gallery plinth
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((0.56, 0.44, 0.14, 1.0)))
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.012, segments=2, affect='EDGES', clamp_overlap=True)
    m_base = bpy.data.meshes.new('Mod_Base')
    bm.to_mesh(m_base)
    bm.free()
    base = bpy.data.objects.new('Mod_Base', m_base)
    base.location = (0, 0, 0.07)
    bpy.context.collection.objects.link(base)
    cb.set_smooth_shading(base, 42)
    base.data.materials.append(basalt_mat)

    # Organic perforated Moebius-loop sculptural monolith (Henry Moore / Brancusi inspiration)
    # Build smooth thick swept closed loop with varying elliptical cross-section and gentle twist!
    bm = bmesh.new()
    n_u = 72
    n_v = 28
    rings = []
    for iu in range(n_u):
        t = (iu / n_u) * math.tau
        # Sweeping asymmetric teardrop figure loop standing upright
        cx = 0.25 * math.sin(t) + 0.045 * math.sin(2.0 * t + 0.4)
        cz = 0.61 + 0.39 * math.cos(t) - 0.03 * math.cos(2.0 * t)
        cy = 0.065 * math.sin(2.0 * t - 0.6)

        # Tangent approximation
        t2 = t + 0.01
        tx = (0.25 * math.sin(t2) + 0.045 * math.sin(2.0 * t2 + 0.4)) - cx
        tz = (0.61 + 0.39 * math.cos(t2) - 0.03 * math.cos(2.0 * t2)) - cz
        ty = (0.065 * math.sin(2.0 * t2 - 0.6)) - cy
        tang = Vector((tx, ty, tz)).normalized()

        # Frame
        up = Vector((0.0, 1.0, 0.0))
        norm = tang.cross(up).normalized()
        binorm = norm.cross(tang).normalized()

        # Sculptural swell: thick grounding waist near bottom, graceful slender crest near top
        swell = 0.72 + 0.42 * math.pow(0.5 - 0.5 * math.cos(t), 0.75)
        r_a = 0.098 * swell * (1.0 + 0.18 * math.sin(t + 0.7))
        r_b = 0.072 * swell * (1.0 + 0.28 * math.cos(t - 0.5))
        twist = 0.65 * math.sin(t)

        ring = []
        for iv in range(n_v):
            phi = (iv / n_v) * math.tau + twist
            offset = norm * (r_a * math.cos(phi)) + binorm * (r_b * math.sin(phi))
            ring.append(bm.verts.new(Vector((cx, cy, cz)) + offset))
        rings.append(ring)

    for iu in range(n_u):
        r0 = rings[iu]
        r1 = rings[(iu + 1) % n_u]
        for iv in range(n_v):
            jv = (iv + 1) % n_v
            bm.faces.new((r0[iv], r1[iv], r1[jv], r0[jv]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m_sc = bpy.data.meshes.new('Mod_Loop')
    bm.to_mesh(m_sc)
    bm.free()
    loop = bpy.data.objects.new('Mod_Loop', m_sc)
    bpy.context.collection.objects.link(loop)
    cb.set_smooth_shading(loop)

    # Add smooth Brancusi-style hovering inner bronze ovoid suspended inside upper void on delicate stem
    bpy.ops.mesh.primitive_uv_sphere_add(segments=28, ring_count=18, radius=0.088, location=(-0.03, 0.0, 0.66))
    ovoid = bpy.context.active_object
    ovoid.scale = (0.76, 0.68, 1.38)
    ovoid.rotation_euler = Euler((0.12, -0.22, 0.0))
    cb.apply_transform(ovoid)
    cb.set_smooth_shading(ovoid)

    # Delicate brass rod supporting ovoid cleanly from bottom of loop
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.011, depth=0.36, location=(-0.01, 0.0, 0.44))
    rod = bpy.context.active_object
    rod.rotation_euler = Euler((0.0, 0.09, 0.0))
    cb.apply_transform(rod)
    cb.set_smooth_shading(rod)

    # Mounting collar joining loop bottom smoothly into basalt plinth
    bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.145, depth=0.08, location=(0.0, 0.0, 0.16))
    collar = bpy.context.active_object
    collar.scale = (1.35, 0.95, 1.0)
    cb.apply_transform(collar)
    cb.set_smooth_shading(collar)

    sculpt = cb.join_objects([loop, ovoid, rod, collar], name='Mod_Bronze')
    sculpt.data.materials.append(bronze_mat)
    # Seat loop into basalt base at Z=0.13
    min_s, max_s = cb.world_bbox(sculpt)
    sculpt.location.z += 0.12 - min_s.z
    cb.apply_transform(sculpt, location=True)

    cb.smart_uv_unwrap(sculpt, angle_limit_deg=66.0, island_margin=0.02)
    cb.bake_single_object_pbr(sculpt, name='Mod_Bronze', res=1024, ao_strength=0.32, ao_distance=0.25,
                             samples_color=20, samples_normal=16, samples_ao=24, fixed_metallic=0.94)

    cb.smart_uv_unwrap(base, angle_limit_deg=66.0, island_margin=0.02)
    cb.bake_single_object_pbr(base, name='Mod_Base', res=512, ao_strength=0.38, ao_distance=0.20,
                             samples_color=14, samples_normal=12, samples_ao=16, fixed_metallic=0.0)

    cb.ground_and_center_objects([base, sculpt])
    min_v, max_v = cb.world_bbox([base, sculpt])
    print(f'[moderno] dims: X={max_v.x - min_v.x:.3f}, Y={max_v.y - min_v.y:.3f}, Z={max_v.z - min_v.z:.3f}')
    cb.export_glb([base, sculpt], os.path.join(MODELS_DIR, 'sculpture_moderno.glb'))


# ---------------------------------------------------------------------------
# 7. Japanese Hexagonal Carved Stone Lantern — Kasuga Toro (sculpture_japones.glb)
# ---------------------------------------------------------------------------

def _hex_prism_lathe(name, profile_rz, segments=6, twist_deg=0.0, mat=None):
    bm = bmesh.new()
    rings = []
    for r, z in profile_rz:
        ring = []
        rr = max(0.002, r)
        for i in range(segments):
            a = (i / segments) * math.tau + math.radians(twist_deg)
            ring.append(bm.verts.new((rr * math.cos(a), rr * math.sin(a), z)))
        rings.append(ring)
    for k in range(len(rings) - 1):
        r0, r1 = rings[k], rings[k + 1]
        for i in range(segments):
            j = (i + 1) % segments
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    cb.set_smooth_shading(obj, 38.0)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def build_sculpture_japones():
    print('\n=== Building sculpture_japones.glb ===')
    cb.clear_scene()
    cb.enable_cycles_gpu(samples=24)

    granite_mat = cb.make_granite_moss_mat('JapaneseGranite')
    parts = []

    # 1. Hexagonal stepped stone base (Kiso)
    parts.append(_hex_prism_lathe('Toro_Kiso', [
        (0.32, 0.0),
        (0.32, 0.075),
        (0.28, 0.115),
        (0.22, 0.145),
        (0.18, 0.155),
    ], segments=6, mat=granite_mat))

    # Lotus base petals (Kaeshibana)
    for i in range(6):
        a = (i / 6.0) * math.tau
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.068,
                                             location=(0.175 * math.cos(a), 0.175 * math.sin(a), 0.135))
        petal = bpy.context.active_object
        petal.scale = (1.1, 0.72, 0.55)
        petal.rotation_euler = Euler((0.0, 0.42, a))
        cb.apply_transform(petal)
        cb.set_smooth_shading(petal)
        parts.append(petal)

    # 2. Central shaft (Sao) with subtle waist entasis & raised ring collar (Fushi)
    parts.append(_hex_prism_lathe('Toro_Sao', [
        (0.118, 0.155),
        (0.105, 0.22),
        (0.092, 0.34),
        (0.112, 0.375),
        (0.112, 0.405),
        (0.092, 0.44),
        (0.105, 0.56),
        (0.120, 0.625),
    ], segments=18, mat=granite_mat))

    # 3. Middle platform (Chudai) carved like inverted hexagonal lotus
    parts.append(_hex_prism_lathe('Toro_Chudai', [
        (0.13, 0.625),
        (0.20, 0.665),
        (0.255, 0.725),
        (0.265, 0.765),
        (0.250, 0.785),
    ], segments=6, mat=granite_mat))

    # Subtle carved lotus petals curving upward around Chudai
    for i in range(6):
        a = (i / 6.0) * math.tau + math.pi / 6.0
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.062,
                                             location=(0.195 * math.cos(a), 0.195 * math.sin(a), 0.705))
        petal = bpy.context.active_object
        petal.scale = (1.15, 0.80, 0.50)
        petal.rotation_euler = Euler((0.0, -0.45, a))
        cb.apply_transform(petal)
        cb.set_smooth_shading(petal)
        parts.append(petal)

    # 4. Pierced hexagonal fire box (Hibukuro) — 6 solid carved corner pillars + lattice windows + floor/ceiling slabs
    parts.append(_hex_prism_lathe('Toro_HibFloor', [(0.19, 0.785), (0.19, 0.815)], segments=6, mat=granite_mat))
    parts.append(_hex_prism_lathe('Toro_HibCeil', [(0.19, 0.995), (0.19, 1.028)], segments=6, mat=granite_mat))
    for i in range(6):
        a = (i / 6.0) * math.tau
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((0.044, 0.044, 0.19, 1.0)))
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.006, segments=2, affect='EDGES', clamp_overlap=True)
        mp = bpy.data.meshes.new(f'Toro_Post_{i}')
        bm.to_mesh(mp)
        bm.free()
        post = bpy.data.objects.new(f'Toro_Post_{i}', mp)
        post.location = (0.165 * math.cos(a), 0.165 * math.sin(a), 0.905)
        post.rotation_euler = Euler((0, 0, a))
        bpy.context.collection.objects.link(post)
        cb.set_smooth_shading(post, 40)
        parts.append(post)

        # Delicate stone horizontal lattice crossbars inside 3 alternating faces
        if i % 2 == 1:
            a_mid = ((i + 0.5) / 6.0) * math.tau
            for bar_z in (0.875, 0.935):
                bm2 = bmesh.new()
                bmesh.ops.create_cube(bm2, size=1.0, matrix=Matrix.Diagonal((0.018, 0.135, 0.016, 1.0)))
                mb = bpy.data.meshes.new(f'Toro_Bar_{i}_{bar_z}')
                bm2.to_mesh(mb)
                bm2.free()
                bar = bpy.data.objects.new(f'Toro_Bar_{i}_{bar_z}', mb)
                bar.location = (0.145 * math.cos(a_mid), 0.145 * math.sin(a_mid), bar_z)
                bar.rotation_euler = Euler((0, 0, a_mid))
                bpy.context.collection.objects.link(bar)
                parts.append(bar)

    # 5. Sweeping curved hexagonal roof (Kasa) with upturned eaves (Warabite)
    kasa_prof = [
        (0.18, 1.025),
        (0.355, 1.035),
        (0.382, 1.068),
        (0.310, 1.095),
        (0.220, 1.132),
        (0.135, 1.175),
        (0.088, 1.202),
    ]
    parts.append(_hex_prism_lathe('Toro_Kasa', kasa_prof, segments=6, mat=granite_mat))

    # 6 upturned corner scroll tips (Warabite)
    for i in range(6):
        a = (i / 6.0) * math.tau
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.028,
                                             location=(0.375 * math.cos(a), 0.375 * math.sin(a), 1.076))
        tip = bpy.context.active_object
        cb.set_smooth_shading(tip)
        parts.append(tip)

    # 6. Sacred lotus jewel finial (Hoju) at peak (Z up to ~1.30m)
    hoju_prof = [
        (0.072, 1.198),
        (0.095, 1.215),
        (0.068, 1.230),
        (0.062, 1.255),
        (0.038, 1.285),
        (0.008, 1.315),
    ]
    parts.append(_hex_prism_lathe('Toro_Hoju', hoju_prof, segments=18, mat=granite_mat))

    toro = cb.join_objects(parts, name='Japanese_Toro')
    cb.apply_transform(toro)
    cb.set_smooth_shading(toro, 40.0)
    toro.data.materials.clear()
    toro.data.materials.append(granite_mat)
    cb.smart_uv_unwrap(toro, angle_limit_deg=66.0, island_margin=0.015)

    cb.bake_single_object_pbr(
        toro,
        name='Japanese_Toro',
        res=1024,
        ao_strength=0.45,
        ao_distance=0.22,
        samples_color=20,
        samples_normal=16,
        samples_ao=24,
        fixed_metallic=0.0,
    )

    cb.ground_and_center_objects([toro])
    min_v, max_v = cb.world_bbox([toro])
    print(f'[japones] dims: X={max_v.x - min_v.x:.3f}, Y={max_v.y - min_v.y:.3f}, Z={max_v.z - min_v.z:.3f}')
    cb.export_glb([toro], os.path.join(MODELS_DIR, 'sculpture_japones.glb'))


def main():
    os.makedirs(MODELS_DIR, exist_ok=True)
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    yaw_overrides = {}
    targets = set()
    for a in args:
        if a.startswith('yaw:'):
            k, v = a[4:].split('=')
            yaw_overrides[k] = float(v)
        else:
            targets.add(a)

    jobs = [
        ('sculpture_renacimiento', lambda: _process_ai_sculpture(
            'sculpture_renacimiento', 'sculpture_renacimiento.glb',
            target_h=1.10, target_tris=20000,
            mat_fn=lambda: cb.make_marble_mat('RenMarble', base_rgb=(0.93, 0.89, 0.82), vein_rgb=(0.76, 0.71, 0.65), vein_scale=1.9, rough_min=0.28, rough_max=0.46, bump_strength=0.025),
            yaw_deg=yaw_overrides.get('sculpture_renacimiento', 0.0),
            metallic=0.0, ao_strength=0.48, ao_distance=0.20, smooth_iters=1,
        )),
        ('sculpture_barroco', lambda: _process_ai_sculpture(
            'sculpture_barroco', 'sculpture_barroco.glb',
            target_h=1.14, target_tris=20000,
            mat_fn=lambda: cb.make_patinated_metal_mat('BaroqueBronze',
                crevice_rgb=(0.055, 0.038, 0.022), mid_rgb=(0.18, 0.125, 0.072), edge_rgb=(0.46, 0.33, 0.18),
                rough_min=0.28, rough_max=0.54, metallic=0.84, pointiness_contrast=1.25),
            yaw_deg=yaw_overrides.get('sculpture_barroco', 0.0),
            metallic=0.84, ao_strength=0.48, ao_distance=0.20, smooth_iters=1,
        )),
        ('sculpture_neoclasicismo', lambda: _process_ai_sculpture(
            'sculpture_neoclasicismo', 'sculpture_neoclasicismo.glb',
            target_h=1.10, target_tris=20000,
            mat_fn=lambda: cb.make_marble_mat('NeoMarble', base_rgb=(0.95, 0.94, 0.91), vein_rgb=(0.82, 0.82, 0.83), vein_scale=1.7, rough_min=0.24, rough_max=0.42, bump_strength=0.02),
            yaw_deg=yaw_overrides.get('sculpture_neoclasicismo', 0.0),
            metallic=0.0, ao_strength=0.48, ao_distance=0.18, smooth_iters=1,
            cage_extrusion=0.008, max_ray_distance=0.028,
        )),
        ('sculpture_impresionismo', lambda: _process_ai_sculpture(
            'sculpture_impresionismo', 'sculpture_impresionismo.glb',
            target_h=1.08, target_tris=20000,
            mat_fn=lambda: cb.make_patinated_metal_mat('RodinBronze',
                crevice_rgb=(0.048, 0.036, 0.024), mid_rgb=(0.16, 0.11, 0.064), edge_rgb=(0.40, 0.28, 0.15),
                rough_min=0.32, rough_max=0.58, metallic=0.82, pointiness_contrast=1.35, noise_scale=15.0, bump_strength=0.07),
            yaw_deg=yaw_overrides.get('sculpture_impresionismo', 0.0),
            metallic=0.82, ao_strength=0.50, ao_distance=0.20, smooth_iters=1,
        )),
        ('sculpture_simbolismo', lambda: _process_ai_sculpture(
            'sculpture_simbolismo', 'sculpture_simbolismo.glb',
            target_h=1.16, target_tris=20000,
            mat_fn=lambda: cb.make_patinated_metal_mat('NouveauBronze',
                crevice_rgb=(0.09, 0.17, 0.13), mid_rgb=(0.36, 0.27, 0.13), edge_rgb=(0.68, 0.54, 0.24),
                rough_min=0.24, rough_max=0.50, metallic=0.86, pointiness_contrast=1.25),
            yaw_deg=yaw_overrides.get('sculpture_simbolismo', 0.0),
            metallic=0.86, ao_strength=0.45, ao_distance=0.18, smooth_iters=1,
            cage_extrusion=0.008, max_ray_distance=0.028,
        )),
        ('sculpture_moderno', build_sculpture_moderno),
        ('sculpture_japones', build_sculpture_japones),
    ]

    for name, fn in jobs:
        if targets and name not in targets:
            continue
        fn()
    print('\n=== All sculptures baked ===')


if __name__ == '__main__':
    main()
