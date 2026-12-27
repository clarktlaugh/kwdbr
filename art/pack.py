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


def denoise(a):
    return np.asarray(pyoidn.denoise(np.ascontiguousarray(a, "f4"), hdr=True))


# Shadow-sway (B) and ambient carry little fine detail, so they ship smaller.
SHRINK = {"amb": 0.5, "B": 0.5, "A": 1.0}
scales, raw = {}, {}
for n in ("table", "wall", "candle", "dish", "cover", "block", "ribbon", "pageL", "pageR"):
    scales[n] = []
    for p in ("amb", "A", "B"):
        a = np.nan_to_num(np.load(f"{src}/{n}_{p}.npy").astype("f4"))
        a = np.clip(denoise(np.clip(a, 0, 50)), 0, None)
        raw[n, p] = a
        s = float(max(np.percentile(a, 99.9), 1e-4))
        im = Image.fromarray((np.sqrt(np.clip(a / s, 0, 1)) * 255 + 0.5).astype("u1"))
        k = SHRINK[p] if not n.startswith("page") else 1
        if k != 1:
            im = im.resize((int(im.width * k), int(im.height * k)), Image.LANCZOS)
        im.save(f"{out}/{n}_{p}.webp", quality=95 if n.startswith("page") else 84, method=6)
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
amb = [float(np.median(raw["pageR", "amb"][..., i][sel])) for i in range(3)]


# Parchment
def noise(shape, cells, rng):
    small = rng.random((max(2, int(cells * shape[0] / shape[1])), max(2, cells)))
    return np.asarray(Image.fromarray((small * 65535).astype("f4")).resize(shape[::-1], Image.BICUBIC)) / 65535


rng = np.random.default_rng(3)
sh = (1434, 1024)
f = sum(noise(sh, c, rng) * a for c, a in ((3, 0.5), (7, 0.26), (18, 0.14), (50, 0.10)))
f = (f - f.mean()) / f.std()
fib = rng.normal(size=sh)
fib = sum(np.roll(fib, i, 1) for i in range(9)) / 9 + sum(np.roll(fib, i, 0) for i in range(5)) / 5
grain = rng.normal(size=sh) * 0.5 + fib
y, x = np.meshgrid(np.linspace(0, 1, sh[0]), np.linspace(0, 1, sh[1]), indexing="ij")
wob = 0.018 * f
edge = np.minimum(np.minimum(1 - x, 10 * x + 0.05), np.minimum(y, 1 - y) * 1.4) + wob
burn = np.exp(-np.clip(edge, 0, None) / 0.035)
lum = 1 + 0.035 * f + 0.014 * grain
col = np.stack([0.86 * lum, 0.765 * lum - 0.012 * np.clip(f, 0, 3), 0.60 * lum - 0.03 * np.clip(f, 0, 3)], -1)
col *= 1 - burn[..., None] * np.array([0.30, 0.42, 0.55])
for _ in range(46):  # foxing
    cx, cy, r, s = rng.random(), rng.random(), rng.uniform(0.002, 0.010), rng.uniform(0.05, 0.20)
    q = np.exp(-(((x - cx) * 1.0) ** 2 + ((y - cy) * 1.4) ** 2) / r ** 2)
    col *= 1 - q[..., None] * s * np.array([0.35, 0.65, 0.9])
srgb = np.where(col <= 0.0031308, col * 12.92, 1.055 * np.clip(col, 1e-6, None) ** (1 / 2.4) - 0.055)
Image.fromarray((np.clip(srgb, 0, 1) * 255 + 0.5).astype("u1")).save(f"{out}/paper.webp", quality=88, method=6)

shutil.copy(f"{src}/desk.glb", f"{out}/desk.glb")
json.dump({"scale": scales, "candle": [round(c, 4) for c in candle], "ambient": [round(c, 5) for c in amb]}, open(info, "w"), indent=2)
print(json.load(open(info)))
print(sum(os.path.getsize(f"{out}/{f}") for f in os.listdir(out)) / 1e6, "MB")
