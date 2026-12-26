"""Generate 5 high-resolution untextured base sculpture meshes using Hunyuan3D-2mini (FP16) on RTX 5060.

Uses pure white background matting (fallback when BiRefNet extra deps aren't needed; BiRefNet optional)
so all 5 clean studio white-background photographs convert to crisp RGBA silhouettes reliably.
"""

import gc
import os
import sys
import time
import numpy as np
from PIL import Image
from scipy import ndimage

# Ensure Hunyuan3D-2 repo is importable
HY3D_ROOT = os.path.expanduser('~/.local/opt/Hunyuan3D-2')
if HY3D_ROOT not in sys.path:
    sys.path.insert(0, HY3D_ROOT)

import torch
from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline

BASE_DIR = (
    '/home/pedro/.t3/userdata/providers/antigravity/'
    'ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/'
    'antigravity-acp/brain/a9eeac3c-4dd3-4b4b-b5a9-31de11881404/scratch/3d-work'
)
REFS_DIR = os.path.join(BASE_DIR, 'refs')
OUT_DIR = os.path.join(BASE_DIR, 'raw_meshes')

SCULPTURES = [
    ('sculpture_renacimiento', 42),
    ('sculpture_barroco', 108),
    ('sculpture_neoclasicismo', 202),
    ('sculpture_impresionismo', 307),
    ('sculpture_simbolismo', 514),
]


def remove_white_bg_floodfill(img_rgb: Image.Image, white_thresh: int = 240, soft_band: int = 18) -> Image.Image:
    """Clean border-connected white background removal that preserves white marble inside the sculpture."""
    arr = np.asarray(img_rgb.convert('RGB'), dtype=np.float32)
    h, w, _ = arr.shape
    lum = arr.min(axis=2)
    chroma = arr.max(axis=2) - arr.min(axis=2)
    is_bg_candidate = (lum >= white_thresh) & (chroma <= 18)

    # Flood fill strictly from image border so white marble interior stays 100% opaque
    labeled, _ = ndimage.label(is_bg_candidate)
    border_labels = set(np.unique(np.concatenate([
        labeled[0, :], labeled[-1, :], labeled[:, 0], labeled[:, -1]
    ])))
    border_labels.discard(0)
    bg_mask = np.isin(labeled, list(border_labels))

    # Feather a thin 2px anti-aliased edge on pixels bordering the flood-filled background
    dilated = ndimage.binary_dilation(bg_mask, iterations=2)
    edge = dilated & (~bg_mask)

    alpha = np.where(bg_mask, 0.0, 255.0).astype(np.float32)
    near_white_edge = edge & (lum >= white_thresh - soft_band) & (chroma <= 24)
    if np.any(near_white_edge):
        t = np.clip((white_thresh - lum[near_white_edge]) / float(soft_band), 0.0, 1.0)
        alpha[near_white_edge] = t * 255.0

    # Keep only largest connected foreground component (drops tiny specks if any)
    fg = alpha > 10
    fg_lbl, n_fg = ndimage.label(fg)
    if n_fg > 1:
        sizes = ndimage.sum(fg, fg_lbl, range(1, n_fg + 1))
        keep_id = int(np.argmax(sizes)) + 1
        alpha = np.where(fg_lbl == keep_id, alpha, 0.0)

    rgba = np.dstack([arr.astype(np.uint8), np.clip(alpha, 0, 255).astype(np.uint8)])
    return Image.fromarray(rgba, mode='RGBA')


def center_crop_square(rgba: Image.Image, target_size: int = 512, pad_ratio: float = 0.08) -> Image.Image:
    arr = np.asarray(rgba)
    ys, xs = np.where(arr[:, :, 3] > 20)
    if len(xs) == 0:
        return rgba.resize((target_size, target_size), Image.Resampling.LANCZOS)
    x0, x1 = xs.min(), xs.max()
    y0, y1 = ys.min(), ys.max()
    crop = rgba.crop((x0, y0, x1 + 1, y1 + 1))
    cw, ch = crop.size
    side = int(max(cw, ch) * (1.0 + pad_ratio * 2.0))
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    canvas.paste(crop, ((side - cw) // 2, (side - ch) // 2), crop)
    return canvas.resize((target_size, target_size), Image.Resampling.LANCZOS)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    cutouts_dir = os.path.join(BASE_DIR, 'cutouts')
    os.makedirs(cutouts_dir, exist_ok=True)

    print(f'[hy3d] CUDA available: {torch.cuda.is_available()}')
    if torch.cuda.is_available():
        print(f'[hy3d] Device: {torch.cuda.get_device_name(0)}')
        free_mb, total_mb = (x / (1024 ** 2) for x in torch.cuda.mem_get_info())
        print(f'[hy3d] VRAM free: {free_mb:.0f} / {total_mb:.0f} MB')

    t_load = time.time()
    pipeline = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained(
        'tencent/Hunyuan3D-2mini',
        subfolder='hunyuan3d-dit-v2-mini',
        variant='fp16',
    )
    print(f'[hy3d] Pipeline loaded in {time.time() - t_load:.1f}s')

    num_chunks = int(os.environ.get('HY3D_NUM_CHUNKS', '16000'))
    octree_res = int(os.environ.get('HY3D_OCTREE_RES', '380'))
    steps = int(os.environ.get('HY3D_STEPS', '50'))

    for name, seed in SCULPTURES:
        out_path = os.path.join(OUT_DIR, f'{name}.glb')
        ref_path = os.path.join(REFS_DIR, f'{name}.jpg')
        if os.environ.get('FORCE_REGEN') != '1' and os.path.exists(out_path) and os.path.getsize(out_path) > 50_000:
            print(f'[hy3d] Skipping existing {out_path}')
            continue
        if not os.path.exists(ref_path):
            raise FileNotFoundError(f'Missing reference image: {ref_path}')

        print(f'[hy3d] Generating {name} (seed={seed}, steps={steps}, octree={octree_res}, chunks={num_chunks})...')
        img = Image.open(ref_path).convert('RGB')
        rgba = remove_white_bg_floodfill(img)
        rgba = center_crop_square(rgba, target_size=512, pad_ratio=0.08)
        rgba.save(os.path.join(cutouts_dir, f'{name}.png'))

        t0 = time.time()
        try:
            mesh = pipeline(
                image=rgba,
                num_inference_steps=steps,
                octree_resolution=octree_res,
                num_chunks=num_chunks,
                generator=torch.Generator(device='cuda').manual_seed(seed),
                output_type='trimesh',
            )[0]
        except torch.cuda.OutOfMemoryError:
            print(f'[hy3d] OOM with chunks={num_chunks}; retrying with chunks=8000, octree=320...')
            torch.cuda.empty_cache()
            mesh = pipeline(
                image=rgba,
                num_inference_steps=steps,
                octree_resolution=320,
                num_chunks=8000,
                generator=torch.Generator(device='cuda').manual_seed(seed),
                output_type='trimesh',
            )[0]

        mesh.export(out_path)
        size_mb = os.path.getsize(out_path) / (1024 ** 2)
        print(f'[hy3d] Saved {name}.glb ({len(mesh.vertices)} verts, {len(mesh.faces)} faces, {size_mb:.2f} MB) in {time.time() - t0:.1f}s')

        del mesh
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

    print('[hy3d] All 5 sculptures generated successfully.')


if __name__ == '__main__':
    main()
