"""blender -b --python scripts/3d/build_furnishings.py [-- console sconce stanchion]"""
import math
from pathlib import Path
import sys

import bpy
from mathutils import Matrix

sys.path.insert(0, str(Path(__file__).resolve().parent))
import common_blender as cb
from build_arch_props import (
    _bevel_box as box, _lathe_object as lathe, _pipe_tube as pipe,
    _simple_mat_bake_group as bake, _torus_ring as torus,
)

OUTPUT = Path(__file__).resolve().parents[2] / 'public' / 'models'


def gilding():
    return cb.make_patinated_metal_mat(
        'Gilt', (.24, .12, .039), (.65, .41, .15), (.95, .76, .42),
        rough_min=.21, rough_max=.39)


def console():
    """Louis XVI marble console. Origin at floor center. Front is -Y."""
    wood = cb.make_walnut_mat()
    gold = gilding()
    stone = cb.make_marble_mat()
    timber = []
    metal = []
    for x in (-.58, .58):
        for y in (-.163, .163):
            leg = lathe('Spindle', [
                (.024, .053), (.033, .12), (.029, .145), (.033, .16),
                (.047, .54), (.043, .56), (.049, .575), (.053, .60),
                (.048, .618), (.036, .632), (.045, .65), (.053, .672),
            ], 20, mat=wood)
            leg.location.xy = (x, y)
            timber.append(leg)
            for profile in (
                [(.03, 0), (.033, .009), (.031, .022), (.026, .035), (.03, .065)],
                [(.048, .544), (.052, .552), (.05, .562)],
                [(.053, .66), (.058, .676), (.058, .688)],
            ):
                cap = lathe('Mount', profile, 20, mat=gold)
                cap.location.xy = (x, y)
                metal.append(cap)
        timber.append(box('Side stretcher', (.047, .34, .042), (x, 0, .13), mat=wood))
    timber.extend([
        box('Stretcher', (1.16, .055, .046), (0, 0, .13), mat=wood),
        box('Apron', (1.30, .44, .156), (0, 0, .756), mat=wood),
        box('Lip', (1.36, .48, .041), (0, 0, .841), mat=wood),
    ])
    for h in (.692, .82):
        metal.append(box('Stringing', (1.31, .45, .012), (0, 0, h), .003, 1, gold))
    for x in (-.29, .29):
        timber.append(box('Drawer', (.56, .021, .1), (x, -.221, .756), mat=wood))
        metal.append(box('Escutcheon', (.065, .018, .046), (x, -.238, .768), mat=gold))
        metal.append(torus('Drop handle', .032, .005, 20, 6, (x, -.252, .743),
                           (math.pi / 2, 0, 0), gold))
    slab = box('Carrara', (1.4, .51, .055), (0, 0, .8875), .011, 3, stone)
    # Two bound exhibition catalogues, with raised bands on their spines.
    books = []
    paper, _, pages, _ = cb._new_material('Ivory')
    pages.inputs['Base Color'].default_value = (.78, .65, .42, 1)
    for i, angle in enumerate((-.09, .11)):
        cover, _, leather, _ = cb._new_material('Binding')
        leather.inputs['Base Color'].default_value = ((.12, .025, .014, 1), (.02, .055, .058, 1))[i]
        transform = Matrix.Translation((-.28 + i * .02, -.025, .915 + i * .068)) @ Matrix.Rotation(angle, 4, 'Z')
        parts = [
            box('Paper', (.383, .29, .054), (0, 0, .034), .003, 1, paper),
            box('Spine', (.4, .022, .068), (0, -.147, .034), .01, 3, cover),
            *[box('Cover', (.404, .31, .008), (0, 0, h), .002, 1, cover) for h in (.004, .064)],
        ]
        for part in parts:
            part.matrix_world = transform @ part.matrix_world
            books.append(part)
        for x in (-.168, -.144, .144, .168):
            band = box('Band', (.005, .006, .055), (x, -.158, .034), .002, 1, gold)
            band.matrix_world = transform @ band.matrix_world
            metal.append(band)
    bpy.context.view_layer.update()
    return [bake(timber, 'Walnut', 512, metallic=0),
            bake(metal, 'Mounts', 256, metallic=.86),
            bake([slab], 'Marble', 512, metallic=0),
            bake(books, 'Catalogues', 256, metallic=0)]


def sconce():
    """Double opaline wall lamp, backplate against Y=0, origin at its center."""
    brass = gilding()
    glass = cb.make_emissive_mat('Opaline', (1, .84, .54), 1.15)
    plate = lathe('Backplate', [(.095, 0), (.104, .01), (.101, .02), (.085, .024),
                                (.081, .037), (.056, .049), (.028, .06)], 32, mat=brass)
    plate.rotation_euler.x = math.pi / 2
    plate.scale.y = 1.9
    parts = [plate]
    shades = []
    for side in (-1, 1):
        points = []
        for i in range(17):
            t = i / 16
            points.append((side * .204 * math.sin(t * math.pi / 2),
                           -.04 - .184 * math.sin(t * math.pi / 2),
                           -.036 - .09 * math.sin(math.pi * t) + .108 * t**3))
        parts.append(pipe('Scroll', points, .016, 2, brass))
        seat = lathe('Cup', [(.009, .039), (.026, .052), (.023, .071), (.049, .077),
                              (.072, .096), (.076, .105), (.056, .111), (.056, .125)], 24, mat=brass)
        shade = lathe('Flame', [(.052, .12), (.075, .14), (.093, .179), (.097, .219),
                                 (.09, .255), (.07, .296), (.038, .33), (.002, .35)], 24, mat=glass)
        seat.location.xy = shade.location.xy = (side * .204, -.224)
        parts.append(seat)
        shades.append(shade)
    bpy.context.view_layer.update()
    return [bake(parts, 'Scrolls', 256, metallic=.85), cb.join_objects(shades, 'Opaline')]


def stanchion():
    brass = gilding()
    post = lathe('Post', [
        (.148, 0), (.151, .012), (.147, .022), (.136, .026), (.13, .037),
        (.106, .048), (.068, .059), (.051, .071), (.043, .089), (.045, .108),
        (.034, .118), (.026, .146), (.022, .22), (.021, .726), (.035, .746),
        (.035, .762), (.026, .77), (.024, .818), (.038, .826), (.034, .836),
        *[(.054 * math.sin(i * math.pi / 12), .884 + .054 * math.cos(i * math.pi / 12))
          for i in range(10, -1, -1)],
    ], 32, mat=brass)
    return [bake([post], 'Stanchion', 256, metallic=.88)]


if __name__ == '__main__':
    targets = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    for build in (console, sconce, stanchion):
        if targets and build.__name__ not in targets:
            continue
        cb.clear_scene()
        cb.enable_cycles_gpu()
        cb.export_glb(build(), str(OUTPUT / (build.__name__ + '.glb')))
