"""Build and Cycles-GPU-bake Section 3 close-up museum detail models.

Outputs to public/models/:
  - display_case.glb           (1.10 x 0.68 x 1.38m glass vitrine cabinet w/ palette, brushes, sketchbook & study urn)
  - frame_corner_ornament.glb  (0.15 x 0.15 x 0.022m gilt-bronze corner clasp in XZ plane, relief -Y Blender -> +Z Three.js)
  - door_handle_ornate.glb     (0.072 x 0.38 x 0.068m gilt-bronze cartouche escutcheon + baluster pull, back at Y=0)

Usage:
  LD_LIBRARY_PATH=/usr/lib/wsl/lib:$LD_LIBRARY_PATH /home/pedro/.local/bin/blender -b --python scripts/3d/build_block3_props.py [-- target ...]
"""

import math
import sys
from pathlib import Path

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
from build_block1_props import make_dark_bronze, make_folio_mat, make_vertical_walnut_mat
from build_furnishings import gilding

OUTPUT = Path(__file__).resolve().parents[2] / 'public' / 'models'


def make_linen_mat(name='ExhibitionLinen'):
    mat, nt, bsdf, _ = cb._new_material(name)
    vec = cb._obj_coords(nt, (12.0, 12.0, 12.0))
    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 26.0
    noise.inputs['Detail'].default_value = 6.0
    nt.links.new(vec, noise.inputs['Vector'])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.2
    ramp.color_ramp.elements[0].color = (0.74, 0.70, 0.63, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (0.85, 0.81, 0.74, 1.0)
    nt.links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.90
    return mat


def make_vitrine_glass_mat(name='VitrineGlass'):
    mat, nt, bsdf, _ = cb._new_material(name)
    bsdf.inputs['Base Color'].default_value = (0.92, 0.96, 0.98, 1.0)
    bsdf.inputs['Roughness'].default_value = 0.08
    bsdf.inputs['Metallic'].default_value = 0.05
    bsdf.inputs['Alpha'].default_value = 0.16
    if hasattr(mat, 'blend_method'):
        mat.blend_method = 'BLEND'
    mat.use_backface_culling = False
    return mat


def make_solid_paint_mat(name, rgb, rough=0.35):
    mat, nt, bsdf, _ = cb._new_material(name)
    bsdf.inputs['Base Color'].default_value = (*rgb, 1.0)
    bsdf.inputs['Roughness'].default_value = rough
    return mat


# ---------------------------------------------------------------------------
# 11. Museum Glass Display Vitrine (display_case.glb)
#     1.10 x 0.68 x 1.38m, origin floor center, front -Y Blender -> +Z Three.js
# ---------------------------------------------------------------------------

def display_case():
    wood = make_vertical_walnut_mat('VitrineWalnut')
    gold = gilding()
    bronze = make_dark_bronze()
    linen = make_linen_mat()
    folio_mat = make_folio_mat('SketchbookFolio')
    glass_mat = make_vitrine_glass_mat()

    timber = []
    metals = []
    darks = []
    artifacts = []

    # Recessed dark-bronze toe kick (0..0.09m)
    darks.append(box('ToeKick', (1.02, 0.60, 0.09), (0, 0, 0.045), 0.005, 1, bronze))

    # Main walnut pedestal cabinet (0.09..0.82m)
    timber.append(box('CabinetCore', (1.08, 0.66, 0.72), (0, 0, 0.45), 0.008, 2, wood))
    # Molded top plinth overhang (0.81..0.85m)
    timber.append(box('TopPlinth', (1.10, 0.68, 0.042), (0, 0, 0.83), 0.006, 2, wood))
    # Recessed gilt brass stringing bands
    metals.append(box('BaseString', (1.092, 0.672, 0.014), (0, 0, 0.115), 0.002, 1, gold))
    metals.append(box('TopString', (1.095, 0.675, 0.014), (0, 0, 0.795), 0.002, 1, gold))
    # Inset mitered framed panels on all 4 cabinet sides
    for sy in (-0.333, 0.333):
        metals.append(box(f'FrontPanelRim_{sy:.2f}', (0.86, 0.012, 0.48), (0, sy, 0.45), 0.003, 1, gold))
        timber.append(box(f'FrontPanelIn_{sy:.2f}', (0.82, 0.016, 0.44), (0, sy, 0.45), 0.004, 1, wood))
    for sx in (-0.543, 0.543):
        metals.append(box(f'SidePanelRim_{sx:.2f}', (0.012, 0.44, 0.48), (sx, 0, 0.45), 0.003, 1, gold))
        timber.append(box(f'SidePanelIn_{sx:.2f}', (0.016, 0.40, 0.44), (sx, 0, 0.45), 0.004, 1, wood))

    # Beveled linen presentation deck (z = 0.85..0.885m)
    deck = box('LinenDeck', (1.01, 0.59, 0.036), (0, 0, 0.868), 0.006, 2, linen)
    deck_z = 0.886

    # --- Artifact 1: Contoured wooden artist's palette with oil-paint dabs & 3 brushes ---
    pal_x, pal_y = -0.29, -0.06
    pal = lathe('PaletteBody', [
        (0.002, 0.0), (0.145, 0.0), (0.150, 0.006), (0.145, 0.013), (0.002, 0.013),
    ], 24, mat=wood)
    pal.scale = (1.28, 0.88, 1.0)
    pal.location = (pal_x, pal_y, deck_z)
    pal.rotation_euler = (0, 0, 0.25)
    timber.append(pal)

    paint_colors = [
        ('Ultramarine', (0.09, 0.22, 0.62)),
        ('Vermilion', (0.76, 0.16, 0.10)),
        ('Ochre', (0.85, 0.60, 0.12)),
        ('Viridian', (0.12, 0.45, 0.28)),
        ('LeadWhite', (0.92, 0.90, 0.84)),
    ]
    for idx, (cname, rgb) in enumerate(paint_colors):
        a = -0.6 + idx * 0.52
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=10, ring_count=6, radius=0.016,
            location=(pal_x + math.cos(a) * 0.11, pal_y + math.sin(a) * 0.075, deck_z + 0.016),
        )
        dab = bpy.context.active_object
        dab.name = f'Dab_{cname}'
        dab.scale = (1.15, 0.95, 0.42)
        cb.set_smooth_shading(dab)
        dab.data.materials.append(make_solid_paint_mat(cname, rgb, 0.22))
        artifacts.append(dab)

    # 3 slender paintbrushes resting next to palette
    for b_idx in range(3):
        by = pal_y - 0.14 + b_idx * 0.028
        ang = -0.18 + b_idx * 0.11
        br_h = box(f'BrushHandle_{b_idx}', (0.24, 0.009, 0.009), (0, 0, 0), 0.002, 1, wood)
        br_h.matrix_world = Matrix.Translation((pal_x + 0.06, by, deck_z + 0.006)) @ Matrix.Rotation(ang, 4, 'Z')
        timber.append(br_h)
        br_f = box(f'BrushFerrule_{b_idx}', (0.030, 0.011, 0.011), (0, 0, 0), 0.002, 1, gold)
        br_f.matrix_world = Matrix.Translation((pal_x + 0.06, by, deck_z + 0.006)) @ Matrix.Rotation(ang, 4, 'Z') @ Matrix.Translation((0.125, 0, 0))
        metals.append(br_f)

    # --- Artifact 2: Open vintage leather sketchbook tilted slightly toward front (-Y) ---
    sb_mat = Matrix.Translation((0.06, 0.04, deck_z + 0.020)) @ Matrix.Rotation(math.radians(10), 4, 'X') @ Matrix.Rotation(-0.14, 4, 'Z')
    sb_cover = box('SketchCover', (0.28, 0.20, 0.014), (0, 0, 0), 0.003, 1, wood)
    sb_cover.matrix_world = sb_mat @ sb_cover.matrix_world
    timber.append(sb_cover)
    sb_pages = box('SketchPages', (0.26, 0.184, 0.012), (0, 0, 0.010), 0.002, 1, folio_mat)
    sb_pages.matrix_world = sb_mat @ sb_pages.matrix_world
    cb.apply_transform(sb_pages)
    # Apply flat planar top UVs to sketchbook pages
    mesh = sb_pages.data
    uv_layer = mesh.uv_layers.new(name='UVMap') if not mesh.uv_layers else mesh.uv_layers[0]
    min_x = min(v.co.x for v in mesh.vertices)
    max_x = max(v.co.x for v in mesh.vertices)
    min_y = min(v.co.y for v in mesh.vertices)
    max_y = max(v.co.y for v in mesh.vertices)
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            co = mesh.vertices[mesh.loops[li].vertex_index].co
            uv_layer.data[li].uv = (
                (co.x - min_x) / max(1e-4, max_x - min_x),
                (co.y - min_y) / max(1e-4, max_y - min_y),
            )

    # --- Artifact 3: Miniature bronze study urn on low dark-bronze plinth ---
    ux, uy = 0.34, -0.02
    darks.append(box('StudyPlinth', (0.125, 0.125, 0.06), (ux, uy, deck_z + 0.03), 0.005, 2, bronze))
    study_urn = lathe('StudyUrn', [
        (0.038, deck_z + 0.06), (0.044, deck_z + 0.072), (0.026, deck_z + 0.095),
        (0.022, deck_z + 0.12), (0.052, deck_z + 0.16), (0.056, deck_z + 0.20),
        (0.040, deck_z + 0.235), (0.048, deck_z + 0.255), (0.032, deck_z + 0.26),
        (0.014, deck_z + 0.285), (0.002, deck_z + 0.305),
    ], 20, mat=gold)
    study_urn.location = (ux, uy, 0)
    metals.append(study_urn)

    # --- Slim dark-bronze frame rails holding the glass vitrine hood (0.85..1.38m) ---
    hood_b = 0.85
    hood_t = 1.38
    hood_h = hood_t - hood_b
    hood_m = (hood_b + hood_t) * 0.5
    hx, hy = 0.515, 0.305
    rail_t = 0.018
    for sx in (-hx, hx):
        for sy in (-hy, hy):
            darks.append(box(f'CornerRail_{sx:.2f}_{sy:.2f}', (rail_t, rail_t, hood_h),
                             (sx, sy, hood_m), 0.002, 1, bronze))
    for zz in (hood_b + 0.009, hood_t - 0.009):
        for sy in (-hy, hy):
            darks.append(box(f'HrailX_{zz:.2f}_{sy:.2f}', (hx * 2 + rail_t, rail_t, rail_t),
                             (0, sy, zz), 0.002, 1, bronze))
        for sx in (-hx, hx):
            darks.append(box(f'HrailY_{zz:.2f}_{sx:.2f}', (rail_t, hy * 2 + rail_t, rail_t),
                             (sx, 0, zz), 0.002, 1, bronze))

    # --- Transparent glass hood panes (unbaked, alphaMode BLEND) ---
    glass_panes = [
        box('GlassFront', (hx * 2 - 0.01, 0.006, hood_h - 0.02), (0, -hy, hood_m), 0.0, 1, glass_mat),
        box('GlassBack', (hx * 2 - 0.01, 0.006, hood_h - 0.02), (0, hy, hood_m), 0.0, 1, glass_mat),
        box('GlassLeft', (0.006, hy * 2 - 0.01, hood_h - 0.02), (-hx, 0, hood_m), 0.0, 1, glass_mat),
        box('GlassRight', (0.006, hy * 2 - 0.01, hood_h - 0.02), (hx, 0, hood_m), 0.0, 1, glass_mat),
        box('GlassTop', (hx * 2 - 0.01, hy * 2 - 0.01, 0.006), (0, 0, hood_t - 0.006), 0.0, 1, glass_mat),
    ]
    glass_obj = cb.join_objects(glass_panes, 'VitrineGlass')
    cb.apply_transform(glass_obj)

    bpy.context.view_layer.update()
    baked_wood = bake(timber, 'VitrineWood', 512, ao_strength=0.38, ao_distance=0.22, metallic=0.0)
    baked_gold = bake(metals, 'VitrineGilt', 256, ao_strength=0.30, metallic=0.86)
    baked_dark = bake(darks, 'VitrineBronze', 256, ao_strength=0.30, metallic=0.82)
    baked_deck = bake([deck], 'VitrineLinen', 256, ao_strength=0.35, ao_distance=0.18, metallic=0.0)
    baked_dabs = bake(artifacts, 'VitrinePaints', 128, ao_strength=0.15, metallic=0.0)
    # Re-apply sketchbook folio cleanly
    objs = [baked_wood, baked_gold, baked_dark, baked_deck, baked_dabs, sb_pages, glass_obj]
    cb.ground_and_center_objects(objs, center_xy=True, ground_z=True)
    return objs


# ---------------------------------------------------------------------------
# 12. Gilt-Bronze Frame Corner Clasp (frame_corner_ornament.glb)
#     XZ plane, origin (0,0,0) at top-right outer corner, arms -X and -Z_B, relief -Y_B (+Z_T)
# ---------------------------------------------------------------------------

def frame_corner_ornament():
    gold = gilding()
    parts = []

    # Stepped L-bracket arms extending along -X and -Z from corner (0,0,0)
    parts.append(box('ArmHBase', (0.145, 0.012, 0.036), (-0.064, -0.006, -0.010), 0.003, 1, gold))
    parts.append(box('ArmVBase', (0.036, 0.012, 0.145), (-0.010, -0.006, -0.064), 0.003, 1, gold))
    parts.append(box('ArmHStep', (0.118, 0.009, 0.020), (-0.058, -0.012, -0.010), 0.002, 1, gold))
    parts.append(box('ArmVStep', (0.020, 0.009, 0.118), (-0.010, -0.012, -0.058), 0.002, 1, gold))

    # Central raised corner rosette medallion facing -Y
    rosette = lathe('CornerRosette', [
        (0.002, -0.022), (0.012, -0.020), (0.021, -0.015), (0.026, -0.008), (0.028, 0.0),
    ], 16, mat=gold)
    rosette.rotation_euler = (-math.pi / 2, 0, 0)
    rosette.location = (-0.010, -0.002, -0.010)
    parts.append(rosette)

    # Outer bezel ring around rosette
    parts.append(torus('RosetteBead', 0.024, 0.004, 16, 6, (-0.010, -0.010, -0.010),
                       (math.pi / 2, 0, 0), gold))

    # Beaded pearls + foliate acanthus end-scroll buds along each arm
    for i, d in enumerate((0.048, 0.072, 0.096)):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=0.0065,
                                             location=(-d, -0.016, -0.010))
        sp_h = bpy.context.active_object
        cb.set_smooth_shading(sp_h)
        sp_h.data.materials.append(gold)
        parts.append(sp_h)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=0.0065,
                                             location=(-0.010, -0.016, -d))
        sp_v = bpy.context.active_object
        cb.set_smooth_shading(sp_v)
        sp_v.data.materials.append(gold)
        parts.append(sp_v)

    for sign_arm in ('H', 'V'):
        pts = []
        for s in range(9):
            t = s / 8.0
            a = t * math.pi * 1.4
            if sign_arm == 'H':
                pts.append((-0.115 - 0.026 * math.sin(t * math.pi * 0.8),
                            -0.014 - 0.005 * math.sin(t * math.pi),
                            -0.010 - 0.018 * (1 - math.cos(a)) * 0.55))
            else:
                pts.append((-0.010 - 0.018 * (1 - math.cos(a)) * 0.55,
                            -0.014 - 0.005 * math.sin(t * math.pi),
                            -0.115 - 0.026 * math.sin(t * math.pi * 0.8)))
        parts.append(pipe(f'Scroll_{sign_arm}', pts, 0.0055, 2, gold))

    bpy.context.view_layer.update()
    baked = bake(parts, 'FrameCornerOrnament', 256, ao_strength=0.35, ao_distance=0.08, metallic=0.88)
    return [baked]


# ---------------------------------------------------------------------------
# 13. Ornate Gilt-Bronze Door Handle & Cartouche Escutcheon (door_handle_ornate.glb)
#     Origin (0,0,0) center-back flush on Y=0 Blender, protrudes -Y Blender (+Z Three.js)
# ---------------------------------------------------------------------------

def door_handle_ornate():
    gold = gilding()
    bronze = make_dark_bronze()
    gilt_parts = []
    dark_parts = []

    # Sculpted baroque/neoclassical cartouche escutcheon plate (0.068 x 0.36m)
    gilt_parts.append(box('EscPlate', (0.060, 0.010, 0.28), (0, -0.005, 0), 0.004, 2, gold))
    gilt_parts.append(box('EscRim', (0.048, 0.008, 0.25), (0, -0.010, 0), 0.003, 1, gold))

    # Top and bottom sculpted floral rosettes / stepped finials
    for sz in (-0.155, 0.155):
        cap = lathe(f'EscFinial_{sz:.2f}', [
            (0.002, -0.018), (0.014, -0.016), (0.024, -0.010), (0.029, 0.0),
        ], 16, mat=gold)
        cap.rotation_euler = (-math.pi / 2, 0, 0)
        cap.location = (0, 0.0, sz)
        gilt_parts.append(cap)
        gilt_parts.append(torus(f'EscBead_{sz:.2f}', 0.026, 0.004, 16, 6, (0, -0.008, sz),
                                (math.pi / 2, 0, 0), gold))

    # Recessed dark-bronze keyhole slot below grip
    dark_parts.append(lathe('KeyRound', [(0.008, -0.016), (0.008, -0.008)], 12, mat=bronze))
    dark_parts[-1].rotation_euler = (-math.pi / 2, 0, 0)
    dark_parts[-1].location = (0, 0, -0.068)
    dark_parts.append(box('KeySlot', (0.006, 0.008, 0.020), (0, -0.012, -0.080), 0.001, 1, bronze))

    # Twin curved gooseneck standoffs
    for sz in (-0.095, 0.095):
        sign = 1 if sz > 0 else -1
        pts = [
            (0, -0.008, sz + sign * 0.012),
            (0, -0.028, sz + sign * 0.005),
            (0, -0.050, sz),
        ]
        gilt_parts.append(pipe(f'Standoff_{sz:.2f}', pts, 0.009, 2, gold))
        gilt_parts.append(torus(f'StandoffCollar_{sz:.2f}', 0.015, 0.004, 12, 6,
                                (0, -0.014, sz + sign * 0.009), (math.pi / 2, 0, 0), gold))

    # Tapered baluster pull bar with central ring boss & turned end finials
    bar = lathe('PullBar', [
        (0.002, -0.148), (0.011, -0.142), (0.017, -0.132), (0.013, -0.120),
        (0.011, -0.095), (0.015, -0.050), (0.017, -0.018), (0.021, 0.0),
        (0.017, 0.018), (0.015, 0.050), (0.011, 0.095), (0.013, 0.120),
        (0.017, 0.132), (0.011, 0.142), (0.002, 0.148),
    ], 18, mat=gold)
    bar.location = (0, -0.052, 0)
    gilt_parts.append(bar)
    gilt_parts.append(torus('PullRing', 0.022, 0.004, 16, 6, (0, -0.052, 0), (0, 0, 0), gold))

    bpy.context.view_layer.update()
    baked_gold = bake(gilt_parts, 'DoorHandleGilt', 256, ao_strength=0.35, ao_distance=0.10, metallic=0.88)
    baked_dark = bake(dark_parts, 'DoorHandleKeyhole', 128, ao_strength=0.25, metallic=0.80)
    return [baked_gold, baked_dark]


if __name__ == '__main__':
    targets = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    builders = (
        display_case,
        frame_corner_ornament,
        door_handle_ornate,
    )
    for build in builders:
        if targets and build.__name__ not in targets:
            continue
        cb.clear_scene()
        cb.enable_cycles_gpu()
        cb.export_glb(build(), str(OUTPUT / (build.__name__ + '.glb')))
