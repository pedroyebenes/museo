"""Build and Cycles-GPU-bake precision architectural props for Museo Virtual.

Outputs to public/models/:
  - bench.glb          (2.20m x 0.72m x 0.46m, tufted cognac leather + turned walnut + brass feet)
  - armillary.glb      (Gran Atrio centerpiece, base D=3.30m, H=3.45m)
  - column_rotonda.glb (Ionic fluted marble column, H=6.56m, volutes facing -Y Blender -> +Z Three.js)
  - track_light.glb    (Articulated gallery spotlight, pivot (0,0,0), beam facing -Y Blender -> +Z Three.js)
  - pedestal.glb       (Classical molded gallery pedestal, 0.98m base, H=1.16m exact)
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

MODELS_DIR = os.path.join(SCRIPT_DIR, '..', '..', 'public', 'models')


def _lathe_object(name, profile_rz, segments=48, smooth_angle_deg=55.0, mat=None, cap_bottom=True, cap_top=True):
    """Creates a solid revolved object around Z axis from list of (r, z) points."""
    bm = bmesh.new()
    rings = []
    for r, z in profile_rz:
        ring = []
        rr = max(0.0005, r)
        for i in range(segments):
            a = (i / segments) * math.tau
            ring.append(bm.verts.new((rr * math.cos(a), rr * math.sin(a), z)))
        rings.append(ring)

    for k in range(len(rings) - 1):
        r0, r1 = rings[k], rings[k + 1]
        for i in range(segments):
            j = (i + 1) % segments
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    if cap_bottom and profile_rz[0][0] > 0.001:
        bm.faces.new(list(reversed(rings[0])))
    if cap_top and profile_rz[-1][0] > 0.001:
        bm.faces.new(rings[-1])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    cb.set_smooth_shading(obj, smooth_angle_deg)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def _bevel_box(name, size_xyz, center_xyz=(0, 0, 0), bevel=0.008, segments=2, mat=None):
    bm = bmesh.new()
    sx, sy, sz = size_xyz
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((sx, sy, sz, 1.0)))
    if bevel > 0.0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel,
            segments=segments,
            affect='EDGES',
            clamp_overlap=True,
        )
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.matrix_world = Matrix.Translation(Vector(center_xyz))
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.update()
    cb.set_smooth_shading(obj, 42.0)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def _torus_ring(name, major_r, minor_r, major_seg=72, minor_seg=18, center=(0, 0, 0), rot=(0, 0, 0), mat=None):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major_r,
        minor_radius=minor_r,
        major_segments=major_seg,
        minor_segments=minor_seg,
        location=center,
        rotation=rot,
    )
    obj = bpy.context.active_object
    obj.name = name
    cb.set_smooth_shading(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def _pipe_tube(name, points, radius=0.015, bevel_res=6, mat=None, closed=False):
    curve_data = bpy.data.curves.new(name=f'{name}_curve', type='CURVE')
    curve_data.dimensions = '3D'
    curve_data.bevel_depth = radius
    curve_data.bevel_resolution = bevel_res
    spline = curve_data.splines.new('POLY')
    spline.points.add(len(points) - 1)
    for i, p in enumerate(points):
        spline.points[i].co = (p[0], p[1], p[2], 1.0)
    spline.use_cyclic_u = closed
    cobj = bpy.data.objects.new(name, curve_data)
    bpy.context.collection.objects.link(cobj)
    bpy.ops.object.select_all(action='DESELECT')
    cobj.select_set(True)
    bpy.context.view_layer.objects.active = cobj
    bpy.ops.object.convert(target='MESH')
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    cb.set_smooth_shading(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def _simple_mat_bake_group(objs, name, res=512, ao_strength=0.35, ao_distance=0.25, samples=16, metallic=None):
    joined = cb.join_objects(objs, name=name)
    cb.apply_transform(joined)
    cb.smart_uv_unwrap(joined, angle_limit_deg=66.0, island_margin=0.02)
    cb.bake_single_object_pbr(
        joined,
        name=name,
        res=res,
        ao_strength=ao_strength,
        ao_distance=ao_distance,
        samples_color=samples,
        samples_normal=max(8, samples // 2),
        samples_ao=samples,
        fixed_metallic=metallic,
    )
    return joined


# ---------------------------------------------------------------------------
# 1. Museum Tufted Bench (bench.glb) — 2.20m x 0.72m x 0.46m
# ---------------------------------------------------------------------------

def _build_tufted_cushion_mesh(name, length=2.16, depth=0.69, base_z=0.365, thick=0.095, nx=120, ny=44,
                               tuft_cols=6, tuft_rows=2, with_tuft_relief=True):
    """Builds a plump museum leather seat cushion with diamond button tufting and creases."""
    bm = bmesh.new()
    hw = length * 0.5
    hd = depth * 0.5
    corner_r = 0.042

    # Button grid positions (staggered classic Chesterfield/Mies diamond layout)
    tufts = []
    if with_tuft_relief:
        xs_even = [-length * 0.36 + (i / (tuft_cols - 1)) * (length * 0.72) for i in range(tuft_cols)]
        ys_row = [-depth * 0.20, depth * 0.20]
        for r_idx, ty in enumerate(ys_row):
            for tx in xs_even:
                tufts.append((tx, ty))
        # Center row diamond offset tufts
        for i in range(tuft_cols - 1):
            tx = 0.5 * (xs_even[i] + xs_even[i + 1])
            tufts.append((tx, 0.0))

    def _top_height(x, y):
        # Soft pillow crown falling smoothly to rounded edges
        ux = abs(x) / hw
        uy = abs(y) / hd
        edge_x = 1.0 - max(0.0, (ux - 0.80) / 0.20) ** 2.2
        edge_y = 1.0 - max(0.0, (uy - 0.74) / 0.26) ** 2.2
        crown = max(0.0, edge_x * edge_y)
        z = base_z + thick * (0.36 + 0.56 * math.pow(crown, 0.42))

        if not with_tuft_relief:
            return z

        # Subtle quilted dome between tuft centers
        cell_w = length * 0.72 / (tuft_cols - 1)
        cell_d = depth * 0.40
        puff = 0.011 * (0.5 + 0.5 * math.cos(x / cell_w * math.tau)) * (0.5 + 0.5 * math.cos(y / cell_d * math.tau))
        z += puff * crown

        # Deep tuft dimples + crisp diagonal star fold creases
        min_d = 999.0
        for tx, ty in tufts:
            dx = x - tx
            dy = y - ty
            d = math.hypot(dx, dy)
            if d < 0.095:
                dimple = math.exp(-(d * d) / (0.025 * 0.025))
                z -= 0.036 * dimple
                # Diagonal diamond fold valleys radiating at 45° from button
                ang = math.atan2(dy * 1.15, dx)
                crease = math.pow(abs(math.sin(2.0 * ang)), 8.0)
                fade = math.exp(-(d * d) / (0.068 * 0.068)) * min(1.0, d / 0.016)
                z -= 0.0085 * crease * fade
            min_d = min(min_d, d)

        # Diagonal diamond seam groove linking button centers
        u_d = (x / cell_w + y / cell_d) * math.pi
        v_d = (x / cell_w - y / cell_d) * math.pi
        groove = math.exp(-((math.sin(u_d) ** 2) / 0.018)) + math.exp(-((math.sin(v_d) ** 2) / 0.018))
        if abs(x) < hw * 0.88 and abs(y) < hd * 0.82:
            z -= 0.0042 * min(1.0, groove) * crown

        return z

    def _round_xy(x, y):
        # Slightly round outer corners in XY
        ix = max(0.0, abs(x) - (hw - corner_r))
        iy = max(0.0, abs(y) - (hd - corner_r))
        d = math.hypot(ix, iy)
        if d > corner_r:
            scale = corner_r / d
            sx = math.copysign(hw - corner_r + ix * scale, x)
            sy = math.copysign(hd - corner_r + iy * scale, y)
            return sx, sy
        return x, y

    top_grid = []
    for iy in range(ny + 1):
        y0 = -hd + (iy / ny) * depth
        row = []
        for ix in range(nx + 1):
            x0 = -hw + (ix / nx) * length
            x, y = _round_xy(x0, y0)
            row.append(bm.verts.new((x, y, _top_height(x, y))))
        top_grid.append(row)

    for iy in range(ny):
        for ix in range(nx):
            bm.faces.new((
                top_grid[iy][ix],
                top_grid[iy][ix + 1],
                top_grid[iy + 1][ix + 1],
                top_grid[iy + 1][ix],
            ))

    # Build cushion side skirt down to base_z cleanly from boundary loop
    boundary = (
        [top_grid[0][ix] for ix in range(nx + 1)]
        + [top_grid[iy][nx] for iy in range(1, ny + 1)]
        + [top_grid[ny][ix] for ix in range(nx - 1, -1, -1)]
        + [top_grid[iy][0] for iy in range(ny - 1, 0, -1)]
    )

    mid_ring = []
    bot_ring = []
    for v in boundary:
        # Subtle outward bulge at mid-height of cushion side
        out_dir = Vector((v.co.x / max(0.01, hw), v.co.y / max(0.01, hd), 0.0))
        if abs(v.co.x / hw) > abs(v.co.y / hd):
            out = Vector((math.copysign(1.0, v.co.x), 0.0, 0.0))
        else:
            out = Vector((0.0, math.copysign(1.0, v.co.y), 0.0))
        mid_ring.append(bm.verts.new((v.co.x + out.x * 0.008, v.co.y + out.y * 0.008, base_z + thick * 0.22)))
        bot_ring.append(bm.verts.new((v.co.x * 0.992, v.co.y * 0.992, base_z)))

    nb = len(boundary)
    for i in range(nb):
        j = (i + 1) % nb
        bm.faces.new((boundary[i], mid_ring[i], mid_ring[j], boundary[j]))
        bm.faces.new((mid_ring[i], bot_ring[i], bot_ring[j], mid_ring[j]))

    # Cap bottom
    bm.faces.new(list(reversed(bot_ring)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    cb.set_smooth_shading(obj)
    return obj, tufts


def build_bench():
    print('\n=== Building bench.glb ===')
    cb.clear_scene()
    cb.enable_cycles_gpu(samples=24)

    walnut_mat = cb.make_walnut_mat()
    brass_mat = cb.make_patinated_metal_mat(
        'BrushedBrass',
        crevice_rgb=(0.56, 0.43, 0.21),
        mid_rgb=(0.76, 0.60, 0.30),
        edge_rgb=(0.92, 0.78, 0.44),
        rough_min=0.22,
        rough_max=0.38,
        metallic=0.90,
        pointiness_contrast=0.8,
        noise_scale=22.0,
        bump_strength=0.03,
    )
    leather_mat = cb.make_cognac_leather_mat()

    length = 2.20
    depth = 0.72
    leg_h = 0.33
    leg_x = length * 0.5 - 0.16
    leg_y = depth * 0.5 - 0.11

    walnut_parts = []
    brass_parts = []

    # Turned classical walnut legs + solid brass ferrules
    leg_profile = [
        (0.025, 0.042),
        (0.031, 0.048),
        (0.028, 0.085),
        (0.034, 0.225),
        (0.040, 0.255),
        (0.031, 0.275),
        (0.038, 0.295),
        (0.038, leg_h),
    ]
    ferrule_profile = [
        (0.024, 0.0),
        (0.027, 0.008),
        (0.029, 0.044),
        (0.032, 0.046),
    ]
    for sx in (-1, 1):
        for sy in (-1, 1):
            leg = _lathe_object(f'Leg_{sx}_{sy}', leg_profile, segments=24, mat=walnut_mat)
            leg.location = (sx * leg_x, sy * leg_y, 0.0)
            walnut_parts.append(leg)

            ferrule = _lathe_object(f'Ferrule_{sx}_{sy}', ferrule_profile, segments=24, mat=brass_mat)
            ferrule.location = (sx * leg_x, sy * leg_y, 0.0)
            brass_parts.append(ferrule)

    # Molded walnut apron rails & stretchers
    for sy in (-1, 1):
        walnut_parts.append(_bevel_box(f'RailLong_{sy}', (length - 0.30, 0.044, 0.068), (0, sy * leg_y, leg_h - 0.034), bevel=0.007, mat=walnut_mat))
        # Lower stretcher
        walnut_parts.append(_bevel_box(f'StretchLong_{sy}', (length - 0.32, 0.032, 0.026), (0, sy * leg_y, 0.125), bevel=0.005, mat=walnut_mat))
    for sx in (-1, 1):
        walnut_parts.append(_bevel_box(f'RailShort_{sx}', (0.044, depth - 0.20, 0.068), (sx * leg_x, 0, leg_h - 0.034), bevel=0.007, mat=walnut_mat))
        walnut_parts.append(_bevel_box(f'StretchShort_{sx}', (0.032, depth - 0.22, 0.026), (sx * leg_x, 0, 0.125), bevel=0.005, mat=walnut_mat))

    # Central support stretcher + brass collar plates
    walnut_parts.append(_bevel_box('CenterCross', (0.038, depth - 0.22, 0.028), (0, 0, 0.125), bevel=0.005, mat=walnut_mat))

    # Molded walnut plinth supporting leather seat
    walnut_parts.append(_bevel_box('SeatPlinth', (length, depth, 0.042), (0, 0, leg_h + 0.021), bevel=0.009, segments=3, mat=walnut_mat))
    # Subtle brass reveal fillet running around plinth top perimeter
    for sy in (-1, 1):
        brass_parts.append(_bevel_box(f'PlinthBrassL_{sy}', (length - 0.02, 0.008, 0.008), (0, sy * (depth * 0.5 - 0.004), leg_h + 0.042), bevel=0.001, mat=brass_mat))
    for sx in (-1, 1):
        brass_parts.append(_bevel_box(f'PlinthBrassS_{sx}', (0.008, depth - 0.02, 0.008), (sx * (length * 0.5 - 0.004), 0, leg_h + 0.042), bevel=0.001, mat=brass_mat))

    # Tufted leather cushion: high-poly -> low-poly Cycles GPU bake!
    high_cushion, tufts = _build_tufted_cushion_mesh(
        'Cushion_HP', length=2.14, depth=0.68, base_z=leg_h + 0.038, thick=0.092, nx=130, ny=48, with_tuft_relief=True
    )
    high_cushion.data.materials.append(leather_mat)

    # Tiny real leather tuft buttons seated inside each dimple on high-poly mesh
    btn_objs = [high_cushion]
    for idx, (tx, ty) in enumerate(tufts):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.014, location=(tx, ty, leg_h + 0.038 + 0.056))
        btn = bpy.context.active_object
        btn.scale = (1.0, 1.0, 0.45)
        cb.apply_transform(btn)
        cb.set_smooth_shading(btn)
        btn.data.materials.append(leather_mat)
        btn_objs.append(btn)

    # Perimeter piping welt cord
    hp_pipe_pts = []
    px, py, pz = 2.13 * 0.5, 0.67 * 0.5, leg_h + 0.038 + 0.072
    cr = 0.042
    for corner_ang, cx, cy in [
        (0.0, px - cr, py - cr),
        (math.pi * 0.5, -(px - cr), py - cr),
        (math.pi, -(px - cr), -(py - cr)),
        (math.pi * 1.5, px - cr, -(py - cr)),
    ]:
        for s in range(6):
            a = corner_ang + (s / 5.0) * math.pi * 0.5
            hp_pipe_pts.append((cx + cr * math.cos(a), cy + cr * math.sin(a), pz))
    piping = _pipe_tube('Piping_HP', hp_pipe_pts, radius=0.0085, bevel_res=5, mat=leather_mat, closed=True)
    btn_objs.append(piping)

    hp_joined = cb.join_objects(btn_objs, name='Cushion_HighJoined')

    # Low-poly cushion cage slightly embracing the tufted silhouette
    low_cushion, _ = _build_tufted_cushion_mesh(
        'Bench_Leather', length=2.15, depth=0.69, base_z=leg_h + 0.038, thick=0.092, nx=52, ny=20, with_tuft_relief=False
    )
    low_cushion.data.materials.append(leather_mat.copy())
    cb.smart_uv_unwrap(low_cushion, angle_limit_deg=66.0, island_margin=0.02)

    cb.bake_single_object_pbr(
        low_cushion,
        name='Bench_Leather',
        res=1024,
        high_obj=hp_joined,
        cage_extrusion=0.032,
        max_ray_distance=0.085,
        ao_strength=0.45,
        ao_distance=0.14,
        samples_color=20,
        samples_normal=20,
        samples_ao=24,
        fixed_metallic=0.0,
    )
    bpy.data.objects.remove(hp_joined, do_unlink=True)

    walnut_obj = _simple_mat_bake_group(walnut_parts, 'Bench_Walnut', res=512, ao_strength=0.35, ao_distance=0.20, samples=16, metallic=0.0)
    brass_obj = _simple_mat_bake_group(brass_parts, 'Bench_Brass', res=256, ao_strength=0.25, ao_distance=0.15, samples=12, metallic=0.90)

    cb.ground_and_center_objects([walnut_obj, brass_obj, low_cushion])
    cb.export_glb([walnut_obj, brass_obj, low_cushion], os.path.join(MODELS_DIR, 'bench.glb'))


# ---------------------------------------------------------------------------
# 2. Gran Atrio Armillary Centerpiece (armillary.glb) — base D=3.30m, H~3.45m
# ---------------------------------------------------------------------------

def _fluted_cylinder(name, r_bot, r_top, height, flutes=24, flute_depth=0.024, segs_z=8, z_offset=0.0,
                     entasis=0.0, mat=None, cap_flutes_margin=0.06):
    """Creates a classical cylinder/column shaft with concave real 3D flutes and optional entasis."""
    bm = bmesh.new()
    segs_per_flute = 6
    n_theta = flutes * segs_per_flute
    rings = []

    for iz in range(segs_z + 1):
        t = iz / segs_z
        z = z_offset + t * height
        base_r = r_bot * (1.0 - t) + r_top * t
        # Classical Greek entasis swell peaking around 1/3 height
        if entasis > 0.0:
            base_r += entasis * math.sin(t * math.pi) * (1.0 - 0.35 * t)

        # Fade flute depth smoothly at top and bottom (apophyge termination)
        if cap_flutes_margin > 0.0 and height > 0.2:
            m = cap_flutes_margin
            fade = min(1.0, t / m, (1.0 - t) / m)
            fade = fade * fade * (3.0 - 2.0 * fade)
        else:
            fade = 1.0

        ring = []
        for it in range(n_theta):
            a = (it / n_theta) * math.tau
            u_flute = (it % segs_per_flute) / float(segs_per_flute)
            # Leave narrow flat fillet (arris) between concave semicircular channels
            if 0.14 <= u_flute <= 0.86:
                s = (u_flute - 0.14) / 0.72
                depth = math.sin(s * math.pi) * flute_depth * fade
            else:
                depth = 0.0
            r = base_r - depth
            ring.append(bm.verts.new((r * math.cos(a), r * math.sin(a), z)))
        rings.append(ring)

    for iz in range(segs_z):
        r0, r1 = rings[iz], rings[iz + 1]
        for i in range(n_theta):
            j = (i + 1) % n_theta
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    cb.set_smooth_shading(obj, 42.0)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def build_armillary():
    print('\n=== Building armillary.glb ===')
    cb.clear_scene()
    cb.enable_cycles_gpu(samples=20)

    trav_mat = cb.make_travertine_mat()
    marble_mat = cb.make_marble_mat('ArmMarble', base_rgb=(0.90, 0.87, 0.81), vein_rgb=(0.56, 0.52, 0.48), vein_scale=2.2)
    brass_mat = cb.make_patinated_metal_mat(
        'ArmBrass',
        crevice_rgb=(0.48, 0.35, 0.16),
        mid_rgb=(0.76, 0.59, 0.28),
        edge_rgb=(0.94, 0.80, 0.46),
        rough_min=0.18,
        rough_max=0.38,
        metallic=0.92,
        pointiness_contrast=1.1,
        noise_scale=18.0,
    )
    bronze_mat = cb.make_patinated_metal_mat(
        'ArmBronze',
        crevice_rgb=(0.10, 0.08, 0.06),
        mid_rgb=(0.24, 0.19, 0.13),
        edge_rgb=(0.52, 0.40, 0.24),
        rough_min=0.28,
        rough_max=0.50,
        metallic=0.86,
        pointiness_contrast=1.0,
        noise_scale=14.0,
    )

    trav_parts = []
    marble_parts = []
    ped_brass_parts = []
    ped_bronze_parts = []
    sphere_brass_parts = []
    sphere_bronze_parts = []

    # Stepped travertine & marble classical circular pedestal
    step1_prof = [
        (1.65, 0.0),
        (1.65, 0.095),
        (1.61, 0.125),
        (1.56, 0.14),
        (1.52, 0.14),
    ]
    trav_parts.append(_lathe_object('Ped_Step1', step1_prof, segments=72, smooth_angle_deg=48, mat=trav_mat))

    step2_prof = [
        (1.24, 0.14),
        (1.24, 0.20),
        (1.19, 0.24),
        (1.14, 0.29),
        (1.10, 0.31),
        (0.76, 0.31),
        (0.74, 0.36),
        (0.68, 0.38),
        (0.62, 0.42),
    ]
    marble_parts.append(_lathe_object('Ped_Step2', step2_prof, segments=72, smooth_angle_deg=48, mat=marble_mat))

    # Fluted marble pedestal drum
    drum = _fluted_cylinder('Ped_Drum', 0.61, 0.56, 0.68, flutes=24, flute_depth=0.022, segs_z=12, z_offset=0.42, mat=marble_mat, cap_flutes_margin=0.09)
    marble_parts.append(drum)

    # Molded travertine capital cap (flat top at Z = 1.25)
    cap_prof = [
        (0.56, 1.10),
        (0.62, 1.12),
        (0.68, 1.17),
        (0.74, 1.20),
        (0.74, 1.25),
    ]
    trav_parts.append(_lathe_object('Ped_Cap', cap_prof, segments=72, smooth_angle_deg=48, mat=trav_mat))

    # Brass base/neck collars on pedestal
    ped_brass_parts.append(_torus_ring('Ped_BrassBot', 0.625, 0.022, 64, 14, (0, 0, 0.42), mat=brass_mat))
    ped_brass_parts.append(_torus_ring('Ped_BrassTop', 0.585, 0.024, 64, 14, (0, 0, 1.10), mat=brass_mat))
    ped_brass_parts.append(_torus_ring('Ped_BrassRim', 0.742, 0.015, 64, 12, (0, 0, 1.242), mat=brass_mat))

    # Ornate bronze central stem + 4 S-scroll brackets cradling horizon ring
    sphere_z = 2.34
    horizon_r = 0.92
    stem_prof = [
        (0.24, 1.25),
        (0.20, 1.28),
        (0.11, 1.34),
        (0.16, 1.46),
        (0.08, 1.56),
        (0.095, 1.62),
        (0.06, 1.66),
    ]
    ped_bronze_parts.append(_lathe_object('Arm_Stem', stem_prof, segments=36, mat=bronze_mat))

    for i in range(4):
        ang = (i / 4.0) * math.tau + math.pi * 0.25
        pts = []
        for s in range(18):
            t = s / 17.0
            r = 0.14 + t * (horizon_r - 0.15)
            # Graceful S-scroll rising to meet horizon ring bottom
            z = 1.34 + (sphere_z - 1.36) * (t ** 1.35) + math.sin(t * math.pi * 2.0) * 0.055
            pts.append((r * math.cos(ang), r * math.sin(ang), z))
        ped_bronze_parts.append(_pipe_tube(f'Arm_Scroll_{i}', pts, radius=0.022, bevel_res=6, mat=bronze_mat))
        # Brass rosette finial at bracket attachment
        bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.036,
                                             location=(horizon_r * math.cos(ang), horizon_r * math.sin(ang), sphere_z))
        ros = bpy.context.active_object
        cb.set_smooth_shading(ros)
        ros.data.materials.append(brass_mat)
        ped_brass_parts.append(ros)

    # Outer graduated meridian ring (vertical XZ plane) + tick marks
    meridian_r = 0.86
    sphere_brass_parts.append(_torus_ring('Arm_Meridian', meridian_r, 0.028, 84, 16, (0, 0, sphere_z), (math.pi * 0.5, 0, 0), mat=brass_mat))
    for k in range(36):
        a = (k / 36.0) * math.tau
        tick_len = 0.032 if k % 3 == 0 else 0.018
        tx = (meridian_r + 0.026) * math.cos(a)
        tz = sphere_z + (meridian_r + 0.026) * math.sin(a)
        tick = _bevel_box(f'Tick_{k}', (tick_len, 0.012, 0.012), (0, 0, 0), bevel=0.002, segments=1, mat=bronze_mat)
        tick.matrix_world = Matrix.Translation((tx, 0, tz)) @ Matrix.Rotation(-a, 4, 'Y')
        sphere_bronze_parts.append(tick)

    # Wide bronze Horizon ring
    ped_bronze_parts.append(_torus_ring('Arm_Horizon', horizon_r, 0.026, 84, 16, (0, 0, sphere_z), (0, 0, 0), mat=bronze_mat))
    ped_brass_parts.append(_torus_ring('Arm_HorizonTrim', horizon_r + 0.022, 0.008, 84, 10, (0, 0, sphere_z), (0, 0, 0), mat=brass_mat))

    # Tilted celestial sphere assembly (23.4° obliquity)
    tilt_m = Matrix.Translation((0, 0, sphere_z)) @ Matrix.Rotation(-0.41, 4, 'Y')

    def _add_tilted(obj):
        bpy.context.view_layer.update()
        obj.matrix_world = tilt_m @ obj.matrix_world
        return obj

    sphere_brass_parts.append(_add_tilted(_torus_ring('Arm_Equator', 0.78, 0.017, 72, 12, mat=brass_mat)))
    sphere_brass_parts.append(_add_tilted(_torus_ring('Arm_Colure1', 0.78, 0.015, 72, 12, rot=(math.pi * 0.5, 0, math.pi * 0.5), mat=brass_mat)))
    sphere_brass_parts.append(_add_tilted(_torus_ring('Arm_Colure2', 0.78, 0.015, 72, 12, rot=(math.pi * 0.5, 0, 0), mat=brass_mat)))

    for z_off in (-0.39, 0.39):
        rr = math.sqrt(0.78 ** 2 - z_off ** 2)
        sphere_brass_parts.append(_add_tilted(_torus_ring(f'Arm_Tropic_{z_off:.2f}', rr, 0.012, 64, 10, center=(0, 0, z_off), mat=brass_mat)))

    # Wide Zodiac Ecliptic Band (double-sided solid beveled cylinder band)
    bm_ec = bmesh.new()
    segs = 72
    r_in, r_out, hh = 0.775, 0.802, 0.056
    ring_bi, ring_bo, ring_ti, ring_to = [], [], [], []
    for i in range(segs):
        a = (i / segs) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        ring_bi.append(bm_ec.verts.new((r_in * ca, r_in * sa, -hh)))
        ring_bo.append(bm_ec.verts.new((r_out * ca, r_out * sa, -hh)))
        ring_ti.append(bm_ec.verts.new((r_in * ca, r_in * sa, hh)))
        ring_to.append(bm_ec.verts.new((r_out * ca, r_out * sa, hh)))
    for i in range(segs):
        j = (i + 1) % segs
        bm_ec.faces.new((ring_bo[i], ring_bo[j], ring_to[j], ring_to[i]))
        bm_ec.faces.new((ring_bi[j], ring_bi[i], ring_ti[i], ring_ti[j]))
        bm_ec.faces.new((ring_ti[i], ring_to[i], ring_to[j], ring_ti[j]))
        bm_ec.faces.new((ring_bo[i], ring_bi[i], ring_bi[j], ring_bo[j]))
    bmesh.ops.recalc_face_normals(bm_ec, faces=bm_ec.faces)
    m_ec = bpy.data.meshes.new('Arm_Ecliptic')
    bm_ec.to_mesh(m_ec)
    bm_ec.free()
    ec_obj = bpy.data.objects.new('Arm_Ecliptic', m_ec)
    bpy.context.collection.objects.link(ec_obj)
    cb.set_smooth_shading(ec_obj, 42)
    ec_obj.data.materials.append(brass_mat)
    ec_obj.matrix_world = tilt_m @ Matrix.Rotation(0.41, 4, 'X')
    sphere_brass_parts.append(ec_obj)

    # 12 zodiacal divider studs on the ecliptic band
    for k in range(12):
        a = (k / 12.0) * math.tau
        local_pos = Matrix.Rotation(0.41, 4, 'X') @ Vector((0.808 * math.cos(a), 0.808 * math.sin(a), 0.0))
        stud = _bevel_box(f'ZodiacStud_{k}', (0.016, 0.016, 0.105), bevel=0.003, segments=1, mat=bronze_mat)
        stud.matrix_world = tilt_m @ Matrix.Rotation(0.41, 4, 'X') @ Matrix.Translation((0.806 * math.cos(a), 0.806 * math.sin(a), 0.0)) @ Matrix.Rotation(a, 4, 'Z')
        sphere_bronze_parts.append(stud)

    # Central celestial arrow-spindle + finial tip + sun globe
    spindle_prof = [
        (0.012, -0.92),
        (0.036, -0.88),
        (0.014, -0.82),
        (0.014, 0.82),
        (0.045, 0.86),
        (0.004, 1.02),
    ]
    sphere_bronze_parts.append(_add_tilted(_lathe_object('Arm_Spindle', spindle_prof, segments=20, mat=bronze_mat)))

    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=20, radius=0.14)
    sun = bpy.context.active_object
    sun.name = 'Arm_Sun'
    cb.set_smooth_shading(sun)
    sun.data.materials.append(brass_mat)
    sphere_brass_parts.append(_add_tilted(sun))

    # Meridian base cup seating onto pedestal cap
    cup_prof = [(0.18, 1.25), (0.14, 1.29), (0.06, 1.46)]
    ped_brass_parts.append(_lathe_object('Arm_BaseCup', cup_prof, segments=32, mat=brass_mat))

    # Bake each material group cleanly, keeping static pedestal separate from spinning celestial sphere
    trav_obj = _simple_mat_bake_group(trav_parts, 'Arm_Travertine', res=1024, ao_strength=0.40, ao_distance=0.45, samples=16, metallic=0.0)
    marble_obj = _simple_mat_bake_group(marble_parts, 'Arm_Marble', res=1024, ao_strength=0.42, ao_distance=0.45, samples=16, metallic=0.0)
    ped_brass_obj = _simple_mat_bake_group(ped_brass_parts, 'Arm_PedestalBrass', res=512, ao_strength=0.35, ao_distance=0.30, samples=16, metallic=0.92)
    ped_bronze_obj = _simple_mat_bake_group(ped_bronze_parts, 'Arm_PedestalBronze', res=512, ao_strength=0.38, ao_distance=0.30, samples=16, metallic=0.86)
    sphere_brass_obj = _simple_mat_bake_group(sphere_brass_parts, 'Arm_SphereBrass', res=512, ao_strength=0.35, ao_distance=0.30, samples=16, metallic=0.92)
    sphere_bronze_obj = _simple_mat_bake_group(sphere_bronze_parts, 'Arm_SphereBronze', res=512, ao_strength=0.38, ao_distance=0.30, samples=16, metallic=0.86)

    all_objs = [trav_obj, marble_obj, ped_brass_obj, ped_bronze_obj, sphere_brass_obj, sphere_bronze_obj]
    cb.ground_and_center_objects(all_objs)
    cb.export_glb(all_objs, os.path.join(MODELS_DIR, 'armillary.glb'))


# ---------------------------------------------------------------------------
# 3. Classical Fluted Ionic Column (column_rotonda.glb) — H = 6.56m EXACT
# ---------------------------------------------------------------------------

def _spiral_volute_tube(name, center_xyz, scale_r=0.14, turns=2.35, mat=None, mirror_x=1.0):
    pts = []
    n = 48
    for i in range(n):
        t = i / (n - 1)
        ang = t * turns * math.tau
        r = scale_r * (1.0 - 0.78 * t)
        x = center_xyz[0] + mirror_x * r * math.cos(ang)
        z = center_xyz[2] + r * math.sin(ang)
        # Subtle forward spiral relief protrusion toward -Y (front)
        y = center_xyz[1] - 0.015 * t
        pts.append((x, y, z))
    return _pipe_tube(name, pts, radius=0.022, bevel_res=5, mat=mat)


def build_column():
    print('\n=== Building column_rotonda.glb ===')
    cb.clear_scene()
    cb.enable_cycles_gpu(samples=20)

    marble_mat = cb.make_marble_mat('ColMarble', base_rgb=(0.91, 0.89, 0.84), vein_rgb=(0.58, 0.56, 0.52), vein_scale=1.6)
    stone_mat = cb.make_limestone_mat('ColStone')
    brass_mat = cb.make_patinated_metal_mat(
        'ColBrass',
        crevice_rgb=(0.50, 0.37, 0.17),
        mid_rgb=(0.76, 0.60, 0.30),
        edge_rgb=(0.92, 0.78, 0.44),
        rough_min=0.22,
        rough_max=0.38,
        metallic=0.90,
        noise_scale=18.0,
    )

    marble_parts = []
    stone_parts = []
    brass_parts = []

    # Square molded plinth (Z=0..0.22)
    stone_parts.append(_bevel_box('Col_Plinth', (0.78, 0.78, 0.22), (0, 0, 0.11), bevel=0.018, segments=2, mat=stone_mat))

    # Attic molded base (torus-scotia-torus, Z=0.22..0.46)
    base_prof = [
        (0.385, 0.22),
        (0.405, 0.255),
        (0.378, 0.295),
        (0.328, 0.33),
        (0.345, 0.365),
        (0.362, 0.395),
        (0.342, 0.425),
        (0.312, 0.445),
        (0.305, 0.46),
    ]
    stone_parts.append(_lathe_object('Col_AtticBase', base_prof, segments=48, smooth_angle_deg=55, mat=stone_mat))
    brass_parts.append(_torus_ring('Col_BaseBrass', 0.352, 0.016, 48, 12, (0, 0, 0.395), mat=brass_mat))

    # 20-flute marble shaft with entasis (Z=0.46..6.04)
    shaft = _fluted_cylinder(
        'Col_Shaft',
        r_bot=0.305,
        r_top=0.256,
        height=5.58,
        flutes=20,
        flute_depth=0.022,
        segs_z=16,
        z_offset=0.46,
        entasis=0.014,
        mat=marble_mat,
        cap_flutes_margin=0.035,
    )
    marble_parts.append(shaft)

    # Brass astragal necking ring (Z=6.02..6.08)
    brass_parts.append(_torus_ring('Col_Astragal', 0.270, 0.024, 48, 12, (0, 0, 6.05), mat=brass_mat))

    # Ionic Capital (Z=6.06..6.44)
    echinus_prof = [
        (0.262, 6.06),
        (0.315, 6.13),
        (0.365, 6.21),
        (0.350, 6.27),
        (0.300, 6.32),
    ]
    stone_parts.append(_lathe_object('Col_Echinus', echinus_prof, segments=40, mat=stone_mat))

    # Cushion channel (canalis) connecting the two volutes
    stone_parts.append(_bevel_box('Col_Canalis', (0.76, 0.56, 0.14), (0, 0, 6.34), bevel=0.035, segments=3, mat=stone_mat))

    # Left & Right volute bolster drums along Y axis (sides of Ionic capital)
    for sx in (-1, 1):
        bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.142, depth=0.58, location=(sx * 0.34, 0, 6.27), rotation=(math.pi * 0.5, 0, 0))
        bolster = bpy.context.active_object
        cb.set_smooth_shading(bolster, 50)
        bolster.data.materials.append(stone_mat)
        stone_parts.append(bolster)

        # Cinched decorative band around bolster center
        brass_parts.append(_torus_ring(f'Col_BolsterBand_{sx}', 0.145, 0.012, 32, 10, (sx * 0.34, 0, 6.27), (math.pi * 0.5, 0, 0), mat=brass_mat))

        # Sculpted spiral volute scrolls on FRONT (-Y -> +Z Three.js) and BACK (+Y) faces
        for sy in (-1, 1):
            vol = _spiral_volute_tube(
                f'Col_Volute_{sx}_{sy}',
                (sx * 0.34, sy * 0.295, 6.26),
                scale_r=0.135,
                turns=2.3,
                mat=stone_mat,
                mirror_x=sx,
            )
            if sy == 1:
                # Mirror back protrusion to +Y
                for v in vol.data.vertices:
                    v.co.y = 2.0 * (sy * 0.295) - v.co.y
                vol.data.update()
            stone_parts.append(vol)

    # Molded square abacus (top at Z=6.56 EXACT)
    stone_parts.append(_bevel_box('Col_Abacus', (0.84, 0.84, 0.12), (0, 0, 6.50), bevel=0.016, segments=2, mat=stone_mat))

    marble_obj = _simple_mat_bake_group(marble_parts, 'Col_Marble', res=1024, ao_strength=0.45, ao_distance=0.40, samples=16, metallic=0.0)
    stone_obj = _simple_mat_bake_group(stone_parts, 'Col_Stone', res=1024, ao_strength=0.42, ao_distance=0.35, samples=16, metallic=0.0)
    brass_obj = _simple_mat_bake_group(brass_parts, 'Col_Brass', res=256, ao_strength=0.25, ao_distance=0.20, samples=12, metallic=0.90)

    min_v, max_v = cb.ground_and_center_objects([marble_obj, stone_obj, brass_obj])
    print(f'[column] Final height: {max_v.z - min_v.z:.3f}m')
    cb.export_glb([marble_obj, stone_obj, brass_obj], os.path.join(MODELS_DIR, 'column_rotonda.glb'))


# ---------------------------------------------------------------------------
# 4. Track Spotlight Fixture (track_light.glb) — pivot (0,0,0), faces -Y Blender (+Z Three.js)
# ---------------------------------------------------------------------------

def build_track_light():
    print('\n=== Building track_light.glb ===')
    cb.clear_scene()
    cb.enable_cycles_gpu(samples=16)

    bronze_mat = cb.make_patinated_metal_mat(
        'TrackBronze',
        crevice_rgb=(0.06, 0.055, 0.05),
        mid_rgb=(0.14, 0.125, 0.11),
        edge_rgb=(0.28, 0.24, 0.20),
        rough_min=0.30,
        rough_max=0.48,
        metallic=0.78,
        noise_scale=24.0,
    )
    brass_mat = cb.make_patinated_metal_mat(
        'TrackBrass',
        crevice_rgb=(0.55, 0.42, 0.20),
        mid_rgb=(0.78, 0.62, 0.30),
        edge_rgb=(0.94, 0.80, 0.46),
        rough_min=0.20,
        rough_max=0.35,
        metallic=0.92,
        noise_scale=20.0,
    )
    lens_mat = cb.make_emissive_mat('TrackLens', color=(1.0, 0.94, 0.78), strength=2.2)

    bronze_parts = []
    brass_parts = []

    # Main cylindrical barrel aligned along Y axis: rear at +0.095, front nozzle at -0.095
    barrel_prof = [
        (0.044, -0.095),
        (0.052, -0.088),
        (0.052, 0.055),
        (0.046, 0.072),
        (0.046, 0.092),
        (0.036, 0.098),
    ]
    barrel = _lathe_object('TL_Barrel', barrel_prof, segments=32, smooth_angle_deg=50, mat=bronze_mat)
    # Rotate so local +Z becomes Blender -Y (pointing front toward -Y -> Three.js +Z)
    barrel.rotation_euler = Euler((math.pi * 0.5, 0.0, 0.0))
    cb.apply_transform(barrel)
    bronze_parts.append(barrel)

    # Rear heatsink cooling fins (negative local Z rotates to +Y rear after +pi/2 X rotation)
    for i in range(6):
        fz = -0.048 - i * 0.009
        fin = _lathe_object(f'TL_Fin_{i}', [(0.046, fz - 0.002), (0.058, fz - 0.002), (0.058, fz + 0.002), (0.046, fz + 0.002)],
                            segments=28, smooth_angle_deg=40, mat=bronze_mat, cap_bottom=False, cap_top=False)
        fin.rotation_euler = Euler((math.pi * 0.5, 0.0, 0.0))
        cb.apply_transform(fin)
        bronze_parts.append(fin)

    # Anti-glare front snoot hood extending toward -Y (positive local Z rotates to -Y front)
    snoot = _lathe_object('TL_Snoot', [(0.047, 0.090), (0.052, 0.090), (0.052, 0.125), (0.047, 0.125)],
                          segments=32, smooth_angle_deg=45, mat=bronze_mat, cap_bottom=False, cap_top=False)
    snoot.rotation_euler = Euler((math.pi * 0.5, 0.0, 0.0))
    cb.apply_transform(snoot)
    bronze_parts.append(snoot)

    # Swivel U-yoke bracket rising above barrel (+Z)
    for sx in (-1, 1):
        arm = _bevel_box(f'TL_YokeArm_{sx}', (0.011, 0.022, 0.085), (sx * 0.062, 0.0, 0.042), bevel=0.002, segments=1, mat=bronze_mat)
        bronze_parts.append(arm)
        knob = _bevel_box(f'TL_Knob_{sx}', (0.018, 0.018, 0.018), (sx * 0.072, 0.0, 0.0), bevel=0.005, segments=2, mat=brass_mat)
        brass_parts.append(knob)
    bronze_parts.append(_bevel_box('TL_YokeTop', (0.135, 0.024, 0.011), (0, 0, 0.085), bevel=0.002, segments=1, mat=bronze_mat))
    bronze_parts.append(_bevel_box('TL_Stem', (0.024, 0.024, 0.045), (0, 0, 0.108), bevel=0.003, segments=1, mat=bronze_mat))

    # Front brushed brass trim ring at -Y = -0.094
    brass_parts.append(_torus_ring('TL_Bezel', 0.049, 0.006, 32, 10, (0, -0.094, 0), (math.pi * 0.5, 0, 0), mat=brass_mat))

    # Recessed warm lens disk facing -Y
    bpy.ops.mesh.primitive_circle_add(vertices=28, radius=0.044, fill_type='NGON', location=(0, -0.090, 0), rotation=(math.pi * 0.5, 0, 0))
    lens = bpy.context.active_object
    lens.name = 'TL_Lens'
    lens.data.materials.append(lens_mat)

    bronze_obj = _simple_mat_bake_group(bronze_parts, 'TL_Bronze', res=256, ao_strength=0.30, ao_distance=0.10, samples=12, metallic=0.78)
    brass_obj = _simple_mat_bake_group(brass_parts, 'TL_Brass', res=256, ao_strength=0.20, ao_distance=0.10, samples=10, metallic=0.92)

    # Do NOT ground_and_center — keep pivot EXACTLY at barrel gimbal center (0,0,0) for lookAt!
    cb.export_glb([bronze_obj, brass_obj, lens], os.path.join(MODELS_DIR, 'track_light.glb'))


# ---------------------------------------------------------------------------
# 5. Classical Gallery Pedestal (pedestal.glb) — base 0.98m, H = 1.16m EXACT
# ---------------------------------------------------------------------------

def build_pedestal():
    print('\n=== Building pedestal.glb ===')
    cb.clear_scene()
    cb.enable_cycles_gpu(samples=20)

    stone_mat = cb.make_limestone_mat('PedStone', base_rgb=(0.89, 0.85, 0.78), dark_rgb=(0.74, 0.69, 0.61))
    brass_mat = cb.make_patinated_metal_mat(
        'PedBrass',
        crevice_rgb=(0.50, 0.38, 0.18),
        mid_rgb=(0.76, 0.60, 0.30),
        edge_rgb=(0.92, 0.78, 0.44),
        rough_min=0.22,
        rough_max=0.38,
        metallic=0.90,
    )

    stone_parts = []
    brass_parts = []

    # Stepped molded plinth (Z=0..0.21)
    stone_parts.append(_bevel_box('P_Base1', (0.98, 0.98, 0.11), (0, 0, 0.055), bevel=0.014, segments=2, mat=stone_mat))
    stone_parts.append(_bevel_box('P_Base2', (0.86, 0.86, 0.065), (0, 0, 0.1425), bevel=0.016, segments=3, mat=stone_mat))
    stone_parts.append(_bevel_box('P_Base3', (0.76, 0.76, 0.035), (0, 0, 0.1925), bevel=0.008, segments=2, mat=stone_mat))

    # Central dado block (Z=0.21..0.98)
    dado_z0, dado_z1 = 0.21, 0.98
    dado_h = dado_z1 - dado_z0
    dado_zc = 0.5 * (dado_z0 + dado_z1)
    stone_parts.append(_bevel_box('P_Dado', (0.68, 0.68, dado_h), (0, 0, dado_zc), bevel=0.010, segments=2, mat=stone_mat))

    # Raised 3D bolection frame moldings on all 4 vertical dado faces
    fw, fh, ft = 0.48, 0.56, 0.038
    border = 0.038
    for rot_z in (0.0, math.pi * 0.5, math.pi, math.pi * 1.5):
        m = Matrix.Rotation(rot_z, 4, 'Z')
        bars = [
            ((fw, ft, border), (0, -0.348, dado_zc + fh * 0.5 - border * 0.5)),
            ((fw, ft, border), (0, -0.348, dado_zc - fh * 0.5 + border * 0.5)),
            ((border, ft, fh - border * 2), (-(fw * 0.5 - border * 0.5), -0.348, dado_zc)),
            ((border, ft, fh - border * 2), (fw * 0.5 - border * 0.5, -0.348, dado_zc)),
            # Subtle inner raised tablet inside frame
            ((fw - border * 3.0, 0.018, fh - border * 3.0), (0, -0.344, dado_zc)),
        ]
        for b_sz, b_pos in bars:
            b = _bevel_box('P_FrameBar', b_sz, (0, 0, 0), bevel=0.005, segments=2, mat=stone_mat)
            b.matrix_world = m @ Matrix.Translation(Vector(b_pos))
            stone_parts.append(b)

    # Brass reveal fillet beneath cornice (Z=0.98..1.01)
    brass_parts.append(_bevel_box('P_BrassReveal', (0.72, 0.72, 0.028), (0, 0, 0.994), bevel=0.004, segments=1, mat=brass_mat))

    # Molded cornice cap (flat top at Z=1.16 EXACT)
    stone_parts.append(_bevel_box('P_Cap1', (0.78, 0.78, 0.045), (0, 0, 1.0305), bevel=0.012, segments=2, mat=stone_mat))
    stone_parts.append(_bevel_box('P_Cap2', (0.88, 0.88, 0.055), (0, 0, 1.0805), bevel=0.012, segments=2, mat=stone_mat))
    stone_parts.append(_bevel_box('P_Cap3', (0.92, 0.92, 0.052), (0, 0, 1.134), bevel=0.008, segments=2, mat=stone_mat))

    stone_obj = _simple_mat_bake_group(stone_parts, 'Ped_Stone', res=1024, ao_strength=0.40, ao_distance=0.30, samples=16, metallic=0.0)
    brass_obj = _simple_mat_bake_group(brass_parts, 'Ped_Brass', res=256, ao_strength=0.25, ao_distance=0.15, samples=10, metallic=0.90)

    min_v, max_v = cb.ground_and_center_objects([stone_obj, brass_obj])
    print(f'[pedestal] Final height: {max_v.z - min_v.z:.3f}m')
    cb.export_glb([stone_obj, brass_obj], os.path.join(MODELS_DIR, 'pedestal.glb'))


def main():
    os.makedirs(MODELS_DIR, exist_ok=True)
    targets = set(sys.argv[sys.argv.index('--') + 1:]) if '--' in sys.argv else set()
    builders = {
        'bench': build_bench,
        'armillary': build_armillary,
        'column_rotonda': build_column,
        'track_light': build_track_light,
        'pedestal': build_pedestal,
    }
    for name, fn in builders.items():
        if targets and name not in targets:
            continue
        fn()
    print('\n=== Architectural props complete ===')


if __name__ == '__main__':
    main()
