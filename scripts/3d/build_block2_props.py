"""Build and Cycles-GPU-bake Section 2 era-identity museum models.

Outputs to public/models/:
  - bench_modern.glb          (2.20 x 0.72 x 0.46m Barcelona/Mies brushed dark chrome & quilted charcoal leather)
  - bench_japan.glb           (2.20 x 0.72 x 0.46m slatted dark walnut engawa bench w/ indigo tatami seat cushion)
  - bench_baroque.glb         (2.20 x 0.72 x 0.46m carved walnut banquette w/ gilt trim & deep crimson tufted velvet)
  - sconce_modern.glb         (Minimalist vertical bronze/brass architectural wall bar, backplate Y=0)
  - sconce_japan.glb          (Shoji/kumiko walnut wall lantern w/ glowing washi core, backplate Y=0)
  - sconce_baroque.glb        (Twin-branch gilt-bronze Baroque candelabra sconce w/ flame bulbs, backplate Y=0)
  - bust_classical.glb        (High-to-low Carrara marble classical bust + gilt socle fillet, H=0.78m)
  - vase_porcelain.glb        (Sèvres cobalt-blue & gilt lidded gallery vase, H=0.86m)
  - sculpture_side_modern.glb (Pierced brushed-bronze Hepworth/Brancusi organic form on basalt plinth, H=0.84m)
  - vase_japan.glb            (Indigo-and-gold imari/sometsuke temple jar on walnut lotus stand, H=0.82m)

Usage:
  LD_LIBRARY_PATH=/usr/lib/wsl/lib:$LD_LIBRARY_PATH /home/pedro/.local/bin/blender -b --python scripts/3d/build_block2_props.py [-- target ...]
"""

import math
import os
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import common_blender as cb
from build_arch_props import (
    _bevel_box as box,
    _build_tufted_cushion_mesh,
    _lathe_object as lathe,
    _pipe_tube as pipe,
    _simple_mat_bake_group as bake,
    _torus_ring as torus,
)
from build_block1_props import make_dark_bronze, make_vertical_walnut_mat
from build_furnishings import gilding

OUTPUT = Path(__file__).resolve().parents[2] / 'public' / 'models'
RAW_DIR = Path(
    '/home/pedro/.t3/userdata/providers/antigravity/'
    'ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/'
    'antigravity-acp/brain/a9eeac3c-4dd3-4b4b-b5a9-31de11881404/scratch/3d-work/raw_meshes'
)


def make_leather_variant(name, dark_rgb, bright_rgb, rough_min=0.38, rough_max=0.60, bump_str=0.14):
    mat, nt, bsdf, _ = cb._new_material(name)
    vec = cb._obj_coords(nt, (3.8, 3.8, 3.8))
    grain = nt.nodes.new('ShaderNodeTexVoronoi')
    grain.inputs['Scale'].default_value = 78.0
    nt.links.new(vec, grain.inputs['Vector'])
    mott = nt.nodes.new('ShaderNodeTexNoise')
    mott.inputs['Scale'].default_value = 5.5
    mott.inputs['Detail'].default_value = 6.0
    nt.links.new(vec, mott.inputs['Vector'])
    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 16
    ao.inputs['Distance'].default_value = 0.08
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.25
    ramp.color_ramp.elements[0].color = (*dark_rgb, 1.0)
    ramp.color_ramp.elements[1].position = 0.80
    ramp.color_ramp.elements[1].color = (*bright_rgb, 1.0)
    nt.links.new(mott.outputs['Fac'], ramp.inputs['Fac'])
    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.blend_type = 'MULTIPLY'
    mix.inputs['Factor'].default_value = 0.65
    nt.links.new(ramp.outputs['Color'], mix.inputs[6])
    nt.links.new(ao.outputs['AO'], mix.inputs[7])
    nt.links.new(mix.outputs[2], bsdf.inputs['Base Color'])
    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value = rough_min
    mr.inputs['To Max'].default_value = rough_max
    nt.links.new(mott.outputs['Fac'], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])
    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = bump_str
    bump.inputs['Distance'].default_value = 0.002
    nt.links.new(grain.outputs['Distance'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def make_woven_tatami_mat(name='IndigoTatami'):
    mat, nt, bsdf, _ = cb._new_material(name)
    vec = cb._obj_coords(nt, (8.0, 8.0, 8.0))
    wave = nt.nodes.new('ShaderNodeTexWave')
    wave.wave_type = 'BANDS'
    wave.bands_direction = 'Y'
    wave.inputs['Scale'].default_value = 22.0
    wave.inputs['Distortion'].default_value = 0.6
    nt.links.new(vec, wave.inputs['Vector'])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.2
    ramp.color_ramp.elements[0].color = (0.065, 0.085, 0.125, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (0.145, 0.175, 0.235, 1.0)
    nt.links.new(wave.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.88
    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.18
    bump.inputs['Distance'].default_value = 0.003
    nt.links.new(wave.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def make_glazed_ceramic(name, dark_rgb, bright_rgb, rough_min=0.14, rough_max=0.28):
    mat, nt, bsdf, _ = cb._new_material(name)
    vec = cb._obj_coords(nt, (4.2, 4.2, 4.2))
    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 5.0
    noise.inputs['Detail'].default_value = 6.0
    noise.inputs['Distortion'].default_value = 1.6
    nt.links.new(vec, noise.inputs['Vector'])
    wave = nt.nodes.new('ShaderNodeTexWave')
    wave.wave_type = 'BANDS'
    wave.bands_direction = 'DIAGONAL'
    wave.inputs['Scale'].default_value = 2.6
    wave.inputs['Distortion'].default_value = 5.5
    nt.links.new(vec, wave.inputs['Vector'])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.22
    ramp.color_ramp.elements[0].color = (*dark_rgb, 1.0)
    ramp.color_ramp.elements[1].position = 0.82
    ramp.color_ramp.elements[1].color = (*bright_rgb, 1.0)
    nt.links.new(wave.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value = rough_min
    mr.inputs['To Max'].default_value = rough_max
    nt.links.new(noise.outputs['Fac'], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])
    return mat


def make_brushed_chrome():
    return cb.make_patinated_metal_mat(
        'BrushedPewter',
        (0.14, 0.145, 0.155),
        (0.42, 0.43, 0.45),
        (0.70, 0.72, 0.74),
        rough_min=0.18,
        rough_max=0.34,
        metallic=0.90,
    )


# ---------------------------------------------------------------------------
# 1. bench_modern.glb (2.20 x 0.72 x 0.46m)
# ---------------------------------------------------------------------------

def bench_modern():
    chrome = make_brushed_chrome()
    leather = make_leather_variant(
        'CharcoalLeather',
        (0.045, 0.048, 0.054),
        (0.115, 0.122, 0.132),
        rough_min=0.34,
        rough_max=0.52,
    )
    frame_parts = []
    # Minimalist Barcelona-inspired sled legs + longitudinal under-rails
    for sx in (-0.86, 0.86):
        pts = [
            (sx, -0.32, 0.015),
            (sx, -0.32, 0.34),
            (sx, 0.32, 0.34),
            (sx, 0.32, 0.015),
        ]
        frame_parts.append(box(f'SledBot_{sx:.2f}', (0.042, 0.68, 0.022), (sx, 0, 0.011), 0.004, 2, chrome))
        for sy in (-0.31, 0.31):
            frame_parts.append(box(f'SledLeg_{sx:.2f}_{sy:.2f}', (0.042, 0.024, 0.34), (sx, sy, 0.18), 0.004, 2, chrome))
        frame_parts.append(box(f'SledTop_{sx:.2f}', (0.042, 0.66, 0.024), (sx, 0, 0.348), 0.004, 2, chrome))
    for sy in (-0.28, 0.0, 0.28):
        frame_parts.append(box(f'LongRail_{sy:.2f}', (2.10, 0.036, 0.030), (0, sy, 0.348), 0.004, 1, chrome))
    frame_parts.append(box('SeatDeck', (2.16, 0.70, 0.022), (0, 0, 0.365), 0.004, 1, chrome))

    # Crisp gridded charcoal tufted leather cushion (3x2 grid buttons)
    cushion, _ = _build_tufted_cushion_mesh(
        'ModernCushion', length=2.18, depth=0.71, base_z=0.372, thick=0.088,
        nx=80, ny=32, tuft_cols=6, tuft_rows=2, with_tuft_relief=True,
    )
    cushion.data.materials.append(leather)

    bpy.context.view_layer.update()
    baked_frame = bake(frame_parts, 'BenchModernMetal', 256, ao_strength=0.28, metallic=0.88)
    baked_cushion = bake([cushion], 'BenchModernLeather', 512, ao_strength=0.45, ao_distance=0.14, metallic=0.0)
    cb.ground_and_center_objects([baked_frame, baked_cushion], center_xy=True, ground_z=True)
    return [baked_frame, baked_cushion]


# ---------------------------------------------------------------------------
# 2. bench_japan.glb (2.20 x 0.72 x 0.46m)
# ---------------------------------------------------------------------------

def bench_japan():
    wood = make_vertical_walnut_mat('EngawaCedar')
    bronze = make_dark_bronze()
    tatami = make_woven_tatami_mat()

    timber = []
    metals = []
    # Flared mortise-and-tenon trestle legs + lower stretcher rail
    for sx in (-0.82, 0.82):
        for sy in (-0.24, 0.24):
            leg = box(f'Leg_{sx:.2f}_{sy:.2f}', (0.075, 0.075, 0.385), (0, 0, 0), 0.006, 2, wood)
            tilt = -0.10 if sy < 0 else 0.10
            leg.matrix_world = Matrix.Translation((sx, sy, 0.192)) @ Matrix.Rotation(tilt, 4, 'X')
            timber.append(leg)
            metals.append(box(f'Foot_{sx:.2f}_{sy:.2f}', (0.082, 0.082, 0.020), (sx, sy * 1.07, 0.010), 0.003, 1, bronze))
        timber.append(box(f'CrossBar_{sx:.2f}', (0.068, 0.56, 0.055), (sx, 0, 0.14), 0.005, 1, wood))
        timber.append(box(f'TopBeam_{sx:.2f}', (0.085, 0.68, 0.052), (sx, 0, 0.365), 0.006, 2, wood))
    timber.append(box('CenterStretcher', (1.84, 0.058, 0.048), (0, 0, 0.14), 0.005, 1, wood))
    # Bronze mortise pins
    for sx in (-0.82, 0.82):
        for sy in (-0.26, 0.26):
            metals.append(box(f'Pin_{sx:.2f}_{sy:.2f}', (0.020, 0.016, 0.020), (sx, sy * 1.03, 0.365), 0.002, 1, bronze))

    # Slatted overhanging engawa planks (5 crisp slats along X)
    for i in range(5):
        py = -0.28 + i * 0.14
        timber.append(box(f'Plank_{i}', (2.20, 0.122, 0.036), (0, py, 0.408), 0.006, 2, wood))

    # Low woven indigo tatami seat cushion pad centered on planks
    pad = box('TatamiCushion', (1.82, 0.60, 0.036), (0, 0, 0.442), 0.010, 2, tatami)
    rim_parts = [
        box('PadTrimN', (1.84, 0.018, 0.032), (0, 0.295, 0.440), 0.003, 1, bronze),
        box('PadTrimS', (1.84, 0.018, 0.032), (0, -0.295, 0.440), 0.003, 1, bronze),
    ]
    metals.extend(rim_parts)

    bpy.context.view_layer.update()
    baked_wood = bake(timber, 'BenchJapanWood', 512, ao_strength=0.40, ao_distance=0.22, metallic=0.0)
    baked_metal = bake(metals, 'BenchJapanBronze', 256, ao_strength=0.28, metallic=0.82)
    baked_pad = bake([pad], 'BenchJapanTatami', 256, ao_strength=0.35, ao_distance=0.14, metallic=0.0)
    cb.ground_and_center_objects([baked_wood, baked_metal, baked_pad], center_xy=True, ground_z=True)
    return [baked_wood, baked_metal, baked_pad]


# ---------------------------------------------------------------------------
# 3. bench_baroque.glb (2.20 x 0.72 x 0.46m)
# ---------------------------------------------------------------------------

def bench_baroque():
    wood = cb.make_walnut_mat('BaroqueWalnut')
    gold = gilding()
    velvet = make_leather_variant(
        'CrimsonVelvet',
        (0.18, 0.022, 0.034),
        (0.38, 0.055, 0.072),
        rough_min=0.72,
        rough_max=0.92,
        bump_str=0.06,
    )

    timber = []
    metals = []
    # Turned baluster walnut legs (6 legs for regal 2.2m Baroque banquette)
    for sx in (-0.94, 0.0, 0.94):
        for sy in (-0.26, 0.26):
            leg = lathe(f'Baluster_{sx:.2f}_{sy:.2f}', [
                (0.028, 0.0), (0.034, 0.020), (0.026, 0.048), (0.036, 0.075),
                (0.028, 0.115), (0.048, 0.175), (0.052, 0.215), (0.038, 0.26),
                (0.046, 0.285), (0.048, 0.345),
            ], 18, mat=wood)
            leg.location.xy = (sx, sy)
            timber.append(leg)
            metals.append(torus(f'FootCollar_{sx:.2f}_{sy:.2f}', 0.034, 0.007, 16, 6,
                                (sx, sy, 0.048), (0, 0, 0), gold))
            metals.append(torus(f'TopCollar_{sx:.2f}_{sy:.2f}', 0.046, 0.007, 16, 6,
                                (sx, sy, 0.285), (0, 0, 0), gold))
        timber.append(box(f'CrossRail_{sx:.2f}', (0.045, 0.52, 0.042), (sx, 0, 0.105), 0.005, 1, wood))
    timber.append(box('SpineStretcher', (1.88, 0.048, 0.042), (0, 0, 0.105), 0.005, 1, wood))
    # Molded walnut apron frame with gilt bead trim
    timber.append(box('Apron', (2.16, 0.68, 0.085), (0, 0, 0.340), 0.008, 2, wood))
    metals.append(box('ApronBeadBot', (2.175, 0.695, 0.013), (0, 0, 0.304), 0.003, 1, gold))
    metals.append(box('ApronBeadTop', (2.185, 0.705, 0.014), (0, 0, 0.378), 0.003, 1, gold))

    # Gilt upholstery stud pins around cushion skirt
    for i in range(11):
        px = -0.96 + i * 0.192
        for sy in (-0.348, 0.348):
            bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=0.0085,
                                                 location=(px, sy, 0.382))
            stud = bpy.context.active_object
            cb.set_smooth_shading(stud)
            stud.data.materials.append(gold)
            metals.append(stud)

    # Rich deep crimson tufted velvet cushion
    cushion, _ = _build_tufted_cushion_mesh(
        'BaroqueCushion', length=2.16, depth=0.69, base_z=0.375, thick=0.088,
        nx=80, ny=32, tuft_cols=6, tuft_rows=2, with_tuft_relief=True,
    )
    cushion.data.materials.append(velvet)

    bpy.context.view_layer.update()
    baked_wood = bake(timber, 'BenchBaroqueWood', 512, ao_strength=0.40, ao_distance=0.22, metallic=0.0)
    baked_gold = bake(metals, 'BenchBaroqueGilt', 256, ao_strength=0.30, metallic=0.88)
    baked_velvet = bake([cushion], 'BenchBaroqueVelvet', 512, ao_strength=0.48, ao_distance=0.14, metallic=0.0)
    cb.ground_and_center_objects([baked_wood, baked_gold, baked_velvet], center_xy=True, ground_z=True)
    return [baked_wood, baked_gold, baked_velvet]


# ---------------------------------------------------------------------------
# 4. sconce_modern.glb (backplate against Y=0, protrudes -Y)
# ---------------------------------------------------------------------------

def sconce_modern():
    dark = make_dark_bronze()
    brass = gilding()
    opal = cb.make_emissive_mat('ModernSconceOpal', (0.96, 0.98, 1.0), 1.40)

    dark_parts = [
        box('BackBar', (0.095, 0.022, 0.56), (0, -0.011, 0), 0.004, 1, dark),
        box('TopCap', (0.105, 0.072, 0.026), (0, -0.036, 0.275), 0.003, 1, dark),
        box('BotCap', (0.105, 0.072, 0.026), (0, -0.036, -0.275), 0.003, 1, dark),
    ]
    brass_parts = [
        box('SideTrimL', (0.010, 0.056, 0.525), (-0.044, -0.034, 0), 0.002, 1, brass),
        box('SideTrimR', (0.010, 0.056, 0.525), (0.044, -0.034, 0), 0.002, 1, brass),
    ]
    diffuser = box('OpalTube', (0.074, 0.042, 0.520), (0, -0.044, 0), 0.006, 2, opal)

    bpy.context.view_layer.update()
    baked_dark = bake(dark_parts, 'SconceModernBronze', 256, ao_strength=0.30, metallic=0.82)
    baked_brass = bake(brass_parts, 'SconceModernBrass', 128, ao_strength=0.25, metallic=0.88)
    cb.apply_transform(diffuser)
    return [baked_dark, baked_brass, diffuser]


# ---------------------------------------------------------------------------
# 5. sconce_japan.glb (backplate against Y=0, protrudes -Y)
# ---------------------------------------------------------------------------

def sconce_japan():
    wood = make_vertical_walnut_mat('ShojiSconceWood')
    bronze = make_dark_bronze()
    washi = cb.make_emissive_mat('ShojiWashi', (1.0, 0.89, 0.68), 1.30)

    timber = [
        box('MountBack', (0.20, 0.026, 0.44), (0, -0.013, 0), 0.004, 1, wood),
        box('EaveTop', (0.31, 0.24, 0.028), (0, -0.125, 0.205), 0.005, 1, wood),
        box('BaseFrame', (0.27, 0.20, 0.028), (0, -0.11, -0.205), 0.005, 1, wood),
        # Front vertical & horizontal kumiko bars (offset MidV by 0.003 Y to avoid coplanar overlap dots)
        box('PostL', (0.024, 0.024, 0.40), (-0.112, -0.195, 0), 0.003, 1, wood),
        box('PostR', (0.024, 0.024, 0.40), (0.112, -0.195, 0), 0.003, 1, wood),
        box('MidV', (0.014, 0.018, 0.39), (0, -0.198, 0), 0.002, 1, wood),
        box('MidH1', (0.225, 0.018, 0.014), (0, -0.195, 0.068), 0.002, 1, wood),
        box('MidH2', (0.225, 0.018, 0.014), (0, -0.195, -0.068), 0.002, 1, wood),
        # Side kumiko bars
        box('SideH1L', (0.018, 0.175, 0.014), (-0.112, -0.112, 0.068), 0.002, 1, wood),
        box('SideH2L', (0.018, 0.175, 0.014), (-0.112, -0.112, -0.068), 0.002, 1, wood),
        box('SideH1R', (0.018, 0.175, 0.014), (0.112, -0.112, 0.068), 0.002, 1, wood),
        box('SideH2R', (0.018, 0.175, 0.014), (0.112, -0.112, -0.068), 0.002, 1, wood),
    ]
    metals = [
        box('BracketTop', (0.055, 0.048, 0.022), (0, -0.026, 0.228), 0.003, 1, bronze),
        box('BracketBot', (0.055, 0.048, 0.022), (0, -0.026, -0.228), 0.003, 1, bronze),
    ]
    core = box('WashiCore', (0.205, 0.160, 0.375), (0, -0.106, 0), 0.004, 1, washi)

    bpy.context.view_layer.update()
    baked_wood = bake(timber, 'SconceJapanWood', 256, ao_strength=0.38, ao_distance=0.14, metallic=0.0)
    baked_metal = bake(metals, 'SconceJapanBronze', 128, ao_strength=0.25, metallic=0.82)
    cb.apply_transform(core)
    return [baked_wood, baked_metal, core]


# ---------------------------------------------------------------------------
# 6. sconce_baroque.glb (backplate against Y=0, protrudes -Y)
# ---------------------------------------------------------------------------

def sconce_baroque():
    brass = gilding()
    ivory = cb._new_material('CandleWax')[0]
    ivory.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.94, 0.89, 0.78, 1.0)
    ivory.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.55
    flame = cb.make_emissive_mat('CandleFlame', (1.0, 0.86, 0.56), 1.35)

    plate = lathe('MedallionPlate', [
        (0.115, 0), (0.125, 0.012), (0.112, 0.024), (0.095, 0.032),
        (0.068, 0.048), (0.036, 0.062), (0.012, 0.070),
    ], 24, mat=brass)
    plate.rotation_euler.x = math.pi / 2
    cb.apply_transform(plate)
    plate.scale.z = 1.65
    cb.apply_transform(plate)
    metal_parts = [plate]
    # Crown crest & bottom drop finial overlapping solidly into the oval medallion rim (±0.206)
    crest = lathe('Crest', [(0.018, 0.175), (0.032, 0.205), (0.024, 0.232), (0.002, 0.262)], 14, mat=brass)
    crest.location = (0, -0.016, 0)
    drop = lathe('Drop', [(0.002, -0.272), (0.016, -0.238), (0.030, -0.205), (0.018, -0.175)], 14, mat=brass)
    drop.location = (0, -0.016, 0)
    metal_parts.extend([crest, drop])

    wax_parts = []
    flame_parts = []
    for side in (-1, 1):
        pts = []
        for i in range(15):
            t = i / 14.0
            pts.append((
                side * 0.225 * math.sin(t * math.pi * 0.58),
                -0.04 - 0.175 * math.sin(t * math.pi * 0.52),
                -0.055 - 0.095 * math.sin(t * math.pi) + 0.115 * (t ** 1.8),
            ))
        metal_parts.append(pipe(f'BaroqueScroll_{side}', pts, 0.015, 2, brass))
        cx, cy = side * 0.218, -0.215
        bobeche = lathe(f'Bobeche_{side}', [
            (0.012, -0.005), (0.035, 0.008), (0.068, 0.022),
            (0.072, 0.032), (0.048, 0.036), (0.028, 0.042),
        ], 20, mat=brass)
        bobeche.location = (cx, cy, 0.01)
        metal_parts.append(bobeche)

        sleeve = lathe(f'Candle_{side}', [
            (0.022, 0.040), (0.022, 0.195), (0.018, 0.202),
        ], 14, mat=ivory)
        sleeve.location = (cx, cy, 0)
        wax_parts.append(sleeve)

        bulb = lathe(f'Flame_{side}', [
            (0.016, 0.198), (0.029, 0.222), (0.032, 0.252),
            (0.024, 0.292), (0.010, 0.328), (0.002, 0.348),
        ], 14, mat=flame)
        bulb.location = (cx, cy, 0)
        flame_parts.append(bulb)

    bpy.context.view_layer.update()
    baked_brass = bake(metal_parts, 'SconceBaroqueGilt', 256, ao_strength=0.35, metallic=0.86)
    baked_wax = bake(wax_parts, 'SconceBaroqueWax', 128, ao_strength=0.20, metallic=0.0)
    joined_flames = cb.join_objects(flame_parts, 'SconceBaroqueFlames')
    return [baked_brass, baked_wax, joined_flames]


# ---------------------------------------------------------------------------
# 7. obelisk_classical.glb (Grand Tour Rosso Antico porphyry & Carrara obelisk, H=0.92m)
# ---------------------------------------------------------------------------

def obelisk_classical():
    porphyry = cb.make_marble_mat(
        'RossoAnticoPorphyry',
        base_rgb=(0.30, 0.085, 0.095),
        vein_rgb=(0.56, 0.34, 0.30),
        vein_scale=4.2,
        rough_min=0.18,
        rough_max=0.34,
        bump_strength=0.02,
    )
    carrara = cb.make_marble_mat('ObeliskCarrara', vein_scale=3.4, rough_min=0.22, rough_max=0.36)
    bronze = make_dark_bronze()
    gold = gilding()

    marble_parts = [
        box('PlinthFoot', (0.31, 0.31, 0.045), (0, 0, 0.0225), 0.006, 2, carrara),
        box('PlinthDado', (0.26, 0.26, 0.075), (0, 0, 0.0825), 0.006, 2, carrara),
        box('PlinthCap', (0.29, 0.29, 0.028), (0, 0, 0.134), 0.005, 2, carrara),
    ]
    bronze_parts = [
        box('SubPlinth', (0.24, 0.24, 0.036), (0, 0, 0.166), 0.004, 1, bronze),
    ]
    gilt_parts = [
        box('PlinthBandLow', (0.270, 0.270, 0.011), (0, 0, 0.052), 0.002, 1, gold),
        box('PlinthBandHigh', (0.272, 0.272, 0.011), (0, 0, 0.118), 0.002, 1, gold),
    ]

    # 4 gilt-bronze spheres supporting the obelisk shaft corners (z = 0.184..0.236)
    for sx in (-0.074, 0.074):
        for sy in (-0.074, 0.074):
            bpy.ops.mesh.primitive_uv_sphere_add(
                segments=14, ring_count=10, radius=0.026,
                location=(sx, sy, 0.204),
            )
            sph = bpy.context.active_object
            sph.name = f'SupportBall_{sx:.2f}_{sy:.2f}'
            cb.set_smooth_shading(sph)
            sph.data.materials.append(gold)
            gilt_parts.append(sph)

    # Tapered 4-sided porphyry shaft (z = 0.22..0.76) + pyramidion cap (0.76..0.87)
    bm = bmesh.new()
    b0, b1 = 0.095, 0.053
    v_b = [
        bm.verts.new((-b0, -b0, 0.22)),
        bm.verts.new((b0, -b0, 0.22)),
        bm.verts.new((b0, b0, 0.22)),
        bm.verts.new((-b0, b0, 0.22)),
    ]
    v_t = [
        bm.verts.new((-b1, -b1, 0.76)),
        bm.verts.new((b1, -b1, 0.76)),
        bm.verts.new((b1, b1, 0.76)),
        bm.verts.new((-b1, b1, 0.76)),
    ]
    v_apex = bm.verts.new((0.0, 0.0, 0.875))
    bm.faces.new(list(reversed(v_b)))
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((v_b[i], v_b[j], v_t[j], v_t[i]))
        bm.faces.new((v_t[i], v_t[j], v_apex))
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.004, segments=2, affect='EDGES', clamp_overlap=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    smesh = bpy.data.meshes.new('ObeliskShaft')
    bm.to_mesh(smesh)
    bm.free()
    shaft = bpy.data.objects.new('ObeliskShaft', smesh)
    bpy.context.collection.objects.link(shaft)
    cb.set_smooth_shading(shaft, 35.0)
    shaft.data.materials.append(porphyry)

    # Gilt-bronze collar at base of shaft & pyramidion neck + apex orb finial (0.87..0.92m)
    gilt_parts.append(box('ShaftCollar', (0.205, 0.205, 0.016), (0, 0, 0.228), 0.003, 1, gold))
    gilt_parts.append(box('ApexCollar', (0.118, 0.118, 0.012), (0, 0, 0.760), 0.002, 1, gold))
    finial = lathe('ApexFinial', [
        (0.016, 0.865), (0.012, 0.878), (0.025, 0.896),
        (0.024, 0.910), (0.010, 0.920), (0.002, 0.924),
    ], 16, mat=gold)
    gilt_parts.append(finial)

    bpy.context.view_layer.update()
    baked_shaft = bake([shaft], 'ObeliskPorphyry', 512, ao_strength=0.35, ao_distance=0.18, metallic=0.0)
    baked_marble = bake(marble_parts, 'ObeliskCarrara', 256, ao_strength=0.36, ao_distance=0.16, metallic=0.0)
    baked_bronze = bake(bronze_parts, 'ObeliskBronze', 128, ao_strength=0.28, metallic=0.82)
    baked_gold = bake(gilt_parts, 'ObeliskGilt', 256, ao_strength=0.30, metallic=0.86)
    cb.ground_and_center_objects([baked_shaft, baked_marble, baked_bronze, baked_gold], center_xy=True, ground_z=True)
    return [baked_shaft, baked_marble, baked_bronze, baked_gold]


# ---------------------------------------------------------------------------
# 8. vase_porcelain.glb (Sèvres cobalt-blue & gilt lidded vase, H=0.86m)
# ---------------------------------------------------------------------------

def vase_porcelain():
    cobalt = make_glazed_ceramic(
        'SevresCobalt',
        dark_rgb=(0.035, 0.068, 0.24),
        bright_rgb=(0.095, 0.175, 0.48),
        rough_min=0.14,
        rough_max=0.26,
    )
    gold = gilding()

    body = lathe('PorcelainBody', [
        (0.098, 0.11), (0.088, 0.17), (0.145, 0.28), (0.205, 0.42),
        (0.202, 0.54), (0.145, 0.63), (0.105, 0.68), (0.128, 0.72),
        (0.110, 0.73), (0.085, 0.715), (0.102, 0.75), (0.062, 0.79), (0.025, 0.80),
    ], 32, mat=cobalt)

    metals = [
        box('FootPlinth', (0.26, 0.26, 0.055), (0, 0, 0.0275), 0.006, 2, gold),
        lathe('FootBell', [(0.115, 0.055), (0.128, 0.075), (0.095, 0.115)], 28, mat=gold),
        torus('BellyBand', 0.204, 0.009, 32, 8, (0, 0, 0.48), (0, 0, 0), gold),
        torus('NeckBand', 0.109, 0.010, 28, 8, (0, 0, 0.675), (0, 0, 0), gold),
        torus('LipBand', 0.126, 0.009, 28, 8, (0, 0, 0.722), (0, 0, 0), gold),
        lathe('PineFinial', [(0.036, 0.796), (0.022, 0.818), (0.030, 0.838), (0.002, 0.862)], 16, mat=gold),
    ]
    for side in (-1, 1):
        pts = []
        for s in range(15):
            t = s / 14.0
            rad = 0.195 + 0.068 * math.sin(t * math.pi * 0.90) - 0.082 * (t ** 2.2)
            zz = 0.48 + 0.215 * t + 0.028 * math.sin(t * math.pi)
            pts.append((side * rad, 0.0, zz))
        metals.append(pipe(f'VaseHandle_{side}', pts, 0.011, 2, gold))

    bpy.context.view_layer.update()
    baked_body = bake([body], 'VasePorcelainBody', 512, ao_strength=0.30, metallic=0.0)
    baked_gold = bake(metals, 'VasePorcelainGilt', 256, ao_strength=0.30, metallic=0.88)
    cb.ground_and_center_objects([baked_body, baked_gold], center_xy=True, ground_z=True)
    return [baked_body, baked_gold]


# ---------------------------------------------------------------------------
# 9. sculpture_side_modern.glb (Pierced bronze organic form, H=0.84m)
# ---------------------------------------------------------------------------

def sculpture_side_modern():
    basalt = cb.make_basalt_mat('ModernPlinthBasalt')
    bronze = cb.make_patinated_metal_mat(
        'ModernBrushedBronze',
        (0.16, 0.12, 0.07),
        (0.46, 0.36, 0.20),
        (0.80, 0.65, 0.36),
        rough_min=0.22,
        rough_max=0.38,
        metallic=0.88,
    )

    plinth = box('BasaltBase', (0.36, 0.30, 0.12), (0, 0, 0.06), 0.008, 2, basalt)
    neck = lathe('Stem', [(0.065, 0.12), (0.048, 0.175), (0.062, 0.22)], 18, mat=bronze)

    # Sculpted pierced vertical torus-ribbon organic form (Hepworth/Brancusi silhouette)
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.22, minor_radius=0.095,
        major_segments=36, minor_segments=18,
        location=(0, 0, 0.50), rotation=(math.pi / 2, 0, 0),
    )
    form = bpy.context.active_object
    form.name = 'OrganicForm'
    form.scale = (0.86, 0.85, 1.38)
    # Gentle sculptural twist & taper
    for v in form.data.vertices:
        t = (v.co.z + 0.31) / 0.62
        ang = 0.28 * (t - 0.5)
        x = v.co.x * math.cos(ang) - v.co.y * math.sin(ang)
        y = v.co.x * math.sin(ang) + v.co.y * math.cos(ang)
        v.co.x = x * (1.0 - 0.16 * max(0.0, t - 0.4))
        v.co.y = y * (0.92 + 0.15 * math.sin(t * math.pi))
    cb.set_smooth_shading(form)
    form.data.materials.append(bronze)

    bpy.context.view_layer.update()
    baked_plinth = bake([plinth], 'SideModernBasalt', 256, ao_strength=0.32, metallic=0.0)
    baked_form = bake([neck, form], 'SideModernBronze', 512, ao_strength=0.40, ao_distance=0.18, metallic=0.86)
    cb.ground_and_center_objects([baked_plinth, baked_form], center_xy=True, ground_z=True)
    return [baked_plinth, baked_form]


# ---------------------------------------------------------------------------
# 10. vase_japan.glb (Indigo & gold temple jar on walnut lotus stand, H=0.82m)
# ---------------------------------------------------------------------------

def vase_japan():
    indigo = make_glazed_ceramic(
        'SometsukeIndigo',
        dark_rgb=(0.045, 0.065, 0.16),
        bright_rgb=(0.14, 0.22, 0.40),
        rough_min=0.16,
        rough_max=0.30,
    )
    wood = make_vertical_walnut_mat('LotusStandWalnut')
    gold = gilding()

    # Low carved walnut lotus stand (0..0.11m)
    stand_parts = [
        lathe('StandBase', [
            (0.185, 0.0), (0.195, 0.024), (0.165, 0.052),
            (0.148, 0.075), (0.172, 0.095), (0.168, 0.112), (0.132, 0.112),
        ], 24, mat=wood),
    ]
    # Temple jar body (0.11..0.72m) + domed lid (0.72..0.82m)
    jar = lathe('TempleJar', [
        (0.118, 0.110), (0.155, 0.19), (0.225, 0.34), (0.242, 0.48),
        (0.212, 0.60), (0.138, 0.665), (0.112, 0.695), (0.125, 0.725),
        (0.105, 0.735), (0.088, 0.722), (0.102, 0.748), (0.055, 0.785), (0.018, 0.795),
    ], 32, mat=indigo)
    metals = [
        torus('ShoulderGold', 0.222, 0.008, 32, 8, (0, 0, 0.575), (0, 0, 0), gold),
        torus('NeckGold', 0.118, 0.007, 28, 8, (0, 0, 0.695), (0, 0, 0), gold),
        lathe('JarFinial', [(0.028, 0.790), (0.022, 0.808), (0.002, 0.826)], 16, mat=gold),
    ]

    bpy.context.view_layer.update()
    baked_stand = bake(stand_parts, 'VaseJapanStand', 256, ao_strength=0.38, metallic=0.0)
    baked_jar = bake([jar], 'VaseJapanGlaze', 512, ao_strength=0.32, metallic=0.0)
    baked_gold = bake(metals, 'VaseJapanGold', 128, ao_strength=0.25, metallic=0.88)
    cb.ground_and_center_objects([baked_stand, baked_jar, baked_gold], center_xy=True, ground_z=True)
    return [baked_stand, baked_jar, baked_gold]


if __name__ == '__main__':
    targets = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    builders = (
        bench_modern,
        bench_japan,
        bench_baroque,
        sconce_modern,
        sconce_japan,
        sconce_baroque,
        obelisk_classical,
        vase_porcelain,
        sculpture_side_modern,
        vase_japan,
    )
    for build in builders:
        if targets and build.__name__ not in targets:
            continue
        cb.clear_scene()
        cb.enable_cycles_gpu()
        res = build()
        if res:
            cb.export_glb(res, str(OUTPUT / (build.__name__ + '.glb')))
