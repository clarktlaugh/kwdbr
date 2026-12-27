"""Denoise the baked lighting and pack it for the web.

    python art/pack.py BAKEDIR public/scene src/scene/bake.json

Each texture is stored as sqrt(linear / scale) in 8-bit WebP; scales go to bake.json.
"""
import json, os, shutil, sys
import numpy as np
from PIL import Image
import pyoidn

src, out, info = sys.argv[1:4]
os.makedirs(out, exist_ok=True)


def load(n, p):
    return np.ascontiguousarray(np.nan_to_num(np.load(f"{src}/{n}_{p}.npy").astype("f4")))


def fit(a, shape):
    """Resize a float rgb image to (height, width)."""
    if a.shape[:2] == shape:
        return a
    return np.ascontiguousarray(np.stack([np.asarray(Image.fromarray(a[..., i]).resize(shape[::-1], Image.BOX)) for i in range(3)], -1))


def grow(a, shape):
    return np.stack([np.asarray(Image.fromarray(np.ascontiguousarray(a[..., i])).resize(shape[::-1], Image.BICUBIC)) for i in range(3)], -1).clip(0)


def denoise(n, p):
    # The guides keep stone grain and leather cracks sharp while the lighting is smoothed.
    c = np.clip(load(n, p), 0, 50)
    size = c.shape[:2]
    return np.asarray(pyoidn.denoise(c, albedo=fit(np.clip(load(n, "albedo"), 0, 1), size), normal=fit(load(n, "normal") * 2 - 1, size), hdr=True, clean_aux=True))


scales, raw = {}, {}
for n in ("table", "wall", "candle", "dish", "cover", "boards", "block", "leaves", "window", "bars", "pageL", "pageR"):
    scales[n] = []
    for p in ("amb", "A", "B", "sky", "sun"):
        a = np.clip(denoise(n, p), 0, None)
        if p == "B":
            # Baked at half size; borrow the fine detail of A, lit from almost the same place.
            A = raw[n, "A"]
            soft = grow(fit(A, a.shape[:2]), A.shape[:2])
            a = grow(a, A.shape[:2]) * np.clip((A + 1e-4) / (soft + 1e-4), 0.35, 2.5)
        raw[n, p] = a
        s = float(max(np.percentile(a, 99.9), 1e-4))
        im = Image.fromarray((np.sqrt(np.clip(a / s, 0, 1)) * 255 + 0.5).astype("u1"))
        im.save(f"{out}/{n}_{p}.webp", quality=93 if n.startswith("page") or (n in ("block", "boards", "cover", "wall", "table") and p == "A") else 84 if p == "A" else 76, method=6)
        scales[n].append(round(s, 5))

# Calibrate the turning sheet's analytic light against the right-hand page.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
W, H, C = 2.0, 2.8, np.array([-2.85, 1.95, 2.02])
A = raw["pageR", "A"]
h, w, _ = A.shape
u, v = np.meshgrid((np.arange(w) + 0.5) / w, 1 - (np.arange(h) + 0.5) / h)
sel = (u > 0.35) & (u < 0.95) & (np.abs(v - 0.5) < 0.42)
P = np.stack([u * W * 0.95, (v - 0.5) * H, np.full_like(u, 0.66)], -1)
d = C - P
r2 = (d ** 2).sum(-1)
g = d[..., 2] / np.sqrt(r2) / r2
candle = [float(np.median(A[..., i][sel] / g[sel])) for i in range(3)]
amb = [float(np.median(raw["pageR", "amb"][..., i])) for i in range(3)]


# Parchment
def noise(shape, cells, rng):
    small = rng.random((max(2, int(cells * shape[0] / shape[1])), max(2, cells)))
    return np.asarray(Image.fromarray((small * 65535).astype("f4")).resize(shape[::-1], Image.BICUBIC)) / 65535


def parchment(seed):
    """Albedo in rgb, ragged outline in alpha; u runs from the spine to the fore-edge."""
    rng = np.random.default_rng(seed)
    sh = (2008, 1434)
    y, x = np.meshgrid(np.linspace(0, 1, sh[0]), np.linspace(0, 1, sh[1]), indexing="ij")
    n = lambda c: (lambda a: (a - a.mean()) / a.std())(noise(sh, c, rng))
    f = 0.55 * n(3) + 0.35 * n(8) + 0.22 * n(21) + 0.15 * n(60) + 0.10 * n(170)
    m = 0.6 * n(5) + 0.35 * n(13) + 0.25 * n(40) + 0.2 * n(120)
    fib = rng.normal(size=sh)
    fib = sum(np.roll(fib, i, 1) for i in range(14)) / 14 + sum(np.roll(fib, i, 0) for i in range(7)) / 7
    mould = 0.4 * np.sin(y * sh[0] / 5.5) * 0.02  # laid lines of the paper mould

    # distance from the free edges (the spine side stays whole), roughened
    d = np.minimum(1 - x, np.minimum(y, 1 - y) * 1.4)
    rag = 0.0040 * n(26) + 0.0026 * n(90) + 0.0014 * n(300)
    alpha = d + rag - 0.0045
    # a few old tears
    for _ in range(6):
        side, at, ln, w = rng.integers(0, 3), rng.uniform(0.12, 0.9), rng.uniform(0.014, 0.035), rng.uniform(0.004, 0.012)
        a, b = ((1 - x), y) if side == 0 else ((y if side == 1 else 1 - y) * 1.4, x)
        alpha = np.minimum(alpha, np.maximum(a - ln, np.abs(b - at + 0.12 * a) - w * np.clip(1 - a / ln, 0, 1)))

    lum = 1 + 0.055 * f + 0.022 * fib + 0.030 * rng.normal(size=sh) * 0.5 + mould
    col = np.stack([0.735 * lum, 0.590 * lum, 0.390 * lum], -1)
    stain = lambda k, tint: np.multiply(col, 1 - np.clip(k, 0, 1)[..., None] * np.array(tint), out=col)
    e = np.clip(d + 0.020 * m, 0, None)
    stain(np.exp(-e / 0.11) * 0.62, (0.28, 0.46, 0.66))          # toning towards the edges
    stain(np.exp(-e / 0.022) * 0.95, (0.58, 0.70, 0.80))         # grime and scorch at the very rim
    stain(np.exp(-np.clip(x, 0, 1) / 0.045) * 0.5, (0.35, 0.45, 0.55))  # dirt in the gutter
    stain(np.clip(m - 0.5, 0, 2) * 0.20, (0.30, 0.48, 0.70))     # blotches
    # thumbed lower corner
    stain(np.exp(-(((1 - x) / 0.20) ** 2 + (y - 1) ** 2 / 0.018)) * 0.55, (0.32, 0.42, 0.52))
    # water: a pale wash ending in a brown tide line
    for cx, cy, r in ((rng.uniform(0.75, 1.1), rng.uniform(-0.05, 0.25), rng.uniform(0.28, 0.42)), (rng.uniform(0.1, 0.6), rng.uniform(0.95, 1.15), rng.uniform(0.2, 0.3))):
        q = np.hypot(x - cx, (y - cy) * 1.4) - r + 0.026 * m + 0.010 * f
        stain(np.exp(-(q / 0.0045) ** 2) * 0.42 + (q < 0) * np.exp(q / 0.045) * 0.24, (0.36, 0.56, 0.78))
    # foxing
    for _ in range(170):
        cx, cy, r, s = rng.random(), rng.random(), rng.uniform(0.0012, 0.009) ** 1.0, rng.uniform(0.10, 0.42)
        x0, x1, y0, y1 = (int(np.clip(v, 0, m_)) for v, m_ in ((( cx - 4 * r) * sh[1], sh[1]), ((cx + 4 * r) * sh[1] + 1, sh[1]), ((cy - 3 * r) * sh[0], sh[0]), ((cy + 3 * r) * sh[0] + 1, sh[0])))
        w = (slice(y0, y1), slice(x0, x1))
        q = np.exp(-((x[w] - cx) ** 2 + ((y[w] - cy) * 1.4) ** 2) / r ** 2 + 0.35 * f[w])
        col[w] *= 1 - np.clip(q * s, 0, 0.8)[..., None] * np.array([0.38, 0.66, 0.88])
    srgb = np.where(col <= 0.0031308, col * 12.92, 1.055 * np.clip(col, 1e-6, None) ** (1 / 2.4) - 0.055)
    a = np.clip(alpha / 0.0014 + 0.5, 0, 1)[..., None]
    return Image.fromarray((np.clip(np.concatenate([srgb, a], -1), 0, 1) * 255 + 0.5).astype("u1"))


parchment(3).save(f"{out}/paperL.webp", quality=84, method=6)
parchment(8).save(f"{out}/paperR.webp", quality=84, method=6)

shutil.copy(f"{src}/desk.glb", f"{out}/desk.glb")
day = {p: [round(float(raw["pageR", p][..., i].mean()), 4) for i in range(3)] for p in ("sky", "sun")}
json.dump({"scale": scales, **day, "candle": [round(c, 4) for c in candle], "ambient": [round(c, 5) for c in amb]}, open(info, "w"), indent=2)
print(json.load(open(info)))
print(sum(os.path.getsize(f"{out}/{f}") for f in os.listdir(out)) / 1e6, "MB")
