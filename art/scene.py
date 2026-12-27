"""Builds the desk scene in Blender (bpy) and either previews it or bakes its lighting.

    python art/scene.py preview out.png [samples] [width]
    python art/scene.py bake OUTDIR [scale] [objects,comma,separated]
    python art/scene.py export OUTDIR

Units are decimetres, z up. The page curve constants must match src/scene/pageCurve.ts.
"""
import sys, math, os
import numpy as np
import bpy

rng = np.random.default_rng(7)

# ---------------------------------------------------------------- page curve
PAGE_W, PAGE_H = 2.0, 2.8
GUTTER_Z = 0.20
CURVE = {"R": dict(a=1.45, l=0.33), "L": dict(a=1.25, l=0.25)}
DROOP = 0.05


def page_curve(side, s):
    """(x, z) at arc length s from the gutter; x is unsigned."""
    c = CURVE[side]
    n = 800
    t = np.linspace(0, PAGE_W, n)
    th = c["a"] * np.exp(-t / c["l"]) - DROOP * (t / PAGE_W) ** 2
    dt = t[1] - t[0]
    x = np.concatenate([[0], np.cumsum((np.cos(th[1:]) + np.cos(th[:-1])) / 2 * dt)])
    z = np.concatenate([[0], np.cumsum((np.sin(th[1:]) + np.sin(th[:-1])) / 2 * dt)]) + GUTTER_Z
    return np.interp(s, t, x), np.interp(s, t, z)


# ---------------------------------------------------------------- numpy noise
def vnoise(x, y, seed=0):
    def h(ix, iy):
        n = np.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453
        return n - np.floor(n)
    ix, iy = np.floor(x), np.floor(y)
    fx, fy = x - ix, y - iy
    fx, fy = fx * fx * fx * (fx * (6 * fx - 15) + 10), fy * fy * fy * (fy * (6 * fy - 15) + 10)
    a, b, c, d = h(ix, iy), h(ix + 1, iy), h(ix, iy + 1), h(ix + 1, iy + 1)
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy


def fbm(x, y, oct=5, seed=0, gain=0.5):
    s, a, t = 0, 1.0, 0
    for o in range(oct):
        s = s + a * vnoise(x * 2 ** o + o * 17.3, y * 2 ** o - o * 9.1, seed + o)
        t += a
        a *= gain
    return s / t - 0.5


# ---------------------------------------------------------------- mesh helpers
def grid(name, P, U=None, wrap=False, step=1, extra=None):
    """Mesh from an (ny, nx, 3) array of points, with a UV strip in 0..1."""
    ny, nx, _ = P.shape
    if U is None:
        u, v = np.meshgrid(np.linspace(0, 1, nx), np.linspace(0, 1, ny))
        U = np.stack([u, v], -1)
    idx = np.arange(nx * ny).reshape(ny, nx)
    q = np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]], -1).reshape(-1, 4)
    me = bpy.data.meshes.new(name)
    me.vertices.add(nx * ny)
    me.vertices.foreach_set("co", P.reshape(-1).astype("f4"))
    me.loops.add(q.size)
    me.loops.foreach_set("vertex_index", q.reshape(-1).astype("i4"))
    me.polygons.add(len(q))
    me.polygons.foreach_set("loop_start", np.arange(0, q.size, 4, dtype="i4"))
    uv = me.uv_layers.new(name="bake")
    uv.data.foreach_set("uv", U.reshape(-1, 2)[q.reshape(-1)].reshape(-1).astype("f4"))
    if extra is not None:
        e = me.uv_layers.new(name="strata")
        e.data.foreach_set("uv", extra.reshape(-1, 2)[q.reshape(-1)].reshape(-1).astype("f4"))
    me.update()
    me.validate()
    me.polygons.foreach_set("use_smooth", np.ones(len(q), bool))
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    return ob


def join(name, obs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    return o


def smart_uv(ob):
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    if not ob.data.uv_layers:
        ob.data.uv_layers.new(name="bake")
    ob.data.uv_layers[0].name = "bake"
    ob.data.uv_layers.active = ob.data.uv_layers["bake"]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.006)
    bpy.ops.object.mode_set(mode="OBJECT")


def box(name, size, loc, bevel=0.02, seg=3, cuts=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    m = o.modifiers.new("b", "BEVEL")
    m.width, m.segments = bevel, seg
    bpy.ops.object.modifier_apply(modifier="b")
    bpy.ops.object.shade_smooth()
    return o


# ---------------------------------------------------------------- materials
class Mat:
    def __init__(self, name):
        self.m = bpy.data.materials.new(name)
        self.m.use_nodes = True
        self.t = self.m.node_tree
        self.b = next(n for n in self.t.nodes if n.type == "BSDF_PRINCIPLED")
        self.co = self.t.nodes.new("ShaderNodeTexCoord").outputs["Object"]

    def set(self, **kw):
        for k, v in kw.items():
            self.b.inputs[k.replace("_", " ")].default_value = v
        return self

    def link(self, out, key):
        self.t.links.new(out, self.b.inputs[key])

    def noise(self, scale, detail=8, rough=0.6, co=None, dist=0.0, stretch=None):
        n = self.t.nodes.new("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = rough
        n.inputs["Distortion"].default_value = dist
        co = co or self.co
        if stretch:
            mp = self.t.nodes.new("ShaderNodeMapping")
            mp.inputs["Scale"].default_value = stretch
            self.t.links.new(co, mp.inputs["Vector"])
            co = mp.outputs[0]
        self.t.links.new(co, n.inputs["Vector"])
        return n.outputs[0]

    def voronoi(self, scale, feature="F1"):
        n = self.t.nodes.new("ShaderNodeTexVoronoi")
        n.feature = feature
        n.inputs["Scale"].default_value = scale
        self.t.links.new(self.co, n.inputs["Vector"])
        return n.outputs[0]

    def ramp(self, fac, stops):
        n = self.t.nodes.new("ShaderNodeValToRGB")
        e = n.color_ramp.elements
        while len(e) < len(stops):
            e.new(0.5)
        for el, (p, c) in zip(e, stops):
            el.position = p
            el.color = (*c, 1) if len(c) == 3 else c
        self.t.links.new(fac, n.inputs[0])
        return n.outputs[0]

    def math(self, op, a, b):
        n = self.t.nodes.new("ShaderNodeMath")
        n.operation = op
        for i, v in enumerate((a, b)):
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                self.t.links.new(v, n.inputs[i])
        return n.outputs[0]

    def mul(self, a, b, fac=1.0):
        n = self.t.nodes.new("ShaderNodeMix")
        n.data_type, n.blend_type = "RGBA", "MULTIPLY"
        n.inputs[0].default_value = fac
        self.t.links.new(a, n.inputs[6])
        self.t.links.new(b, n.inputs[7])
        return n.outputs[2]

    def bump(self, h, strength, dist, prev=None):
        n = self.t.nodes.new("ShaderNodeBump")
        n.inputs["Strength"].default_value = strength
        n.inputs["Distance"].default_value = dist
        self.t.links.new(h, n.inputs["Height"])
        if prev is not None:
            self.t.links.new(prev, n.inputs["Normal"])
        self.t.links.new(n.outputs[0], self.b.inputs["Normal"])
        return n.outputs[0]


def g(v):
    return (v, v, v)


def stone(name, tint=1.0):
    m = Mat(name)
    big = m.noise(0.5, 7, 0.65, dist=0.8)
    mid = m.noise(4.5, 14, 0.78)
    fine = m.noise(48, 6, 0.8)
    T = lambda r, gr, b: (r * tint, gr * tint, b * tint)
    base = m.ramp(big, [(0.34, T(0.17, 0.145, 0.12)), (0.5, T(0.33, 0.29, 0.235)), (0.66, T(0.47, 0.425, 0.35))])
    c = m.mul(base, m.ramp(mid, [(0.36, g(0.30)), (0.47, g(0.78)), (0.62, g(1.18))]))
    c = m.mul(c, m.ramp(fine, [(0.34, g(0.45)), (0.5, g(0.95)), (0.7, g(1.25))]), 0.85)
    veins = m.ramp(m.noise(1.1, 10, 0.72, dist=1.6), [(0.485, g(1)), (0.5, g(0.45)), (0.515, g(1))])
    c = m.mul(c, veins, 0.7)
    m.link(c, "Base Color")
    m.link(m.ramp(mid, [(0.36, g(0.95)), (0.64, g(0.55))]), "Roughness")
    n = m.bump(mid, 0.9, 0.10)
    n = m.bump(fine, 0.8, 0.016, n)
    pits = m.ramp(m.voronoi(13), [(0.0, g(0)), (0.2, g(1))])
    m.bump(pits, 0.45, 0.025, n)
    return m.m


def leather():
    m = Mat("leather")
    a, f = m.noise(2.2, 8, 0.65), m.noise(26, 8, 0.7)
    c = m.mul(m.ramp(a, [(0.3, (0.040, 0.014, 0.007)), (0.55, (0.105, 0.038, 0.016)), (0.75, (0.20, 0.085, 0.038))]),
              m.ramp(f, [(0.3, g(0.55)), (0.65, g(1.15))]))
    m.link(c, "Base Color")
    m.link(m.ramp(a, [(0.3, g(0.38)), (0.7, g(0.68))]), "Roughness")
    n = m.bump(m.voronoi(42, "DISTANCE_TO_EDGE"), 0.35, 0.010)
    m.bump(f, 0.35, 0.015, n)
    return m.m


def brass():
    m = Mat("brass").set(Metallic=1.0)
    a, f = m.noise(3.0, 9, 0.7), m.noise(30, 5, 0.6)
    m.link(m.ramp(a, [(0.33, (0.075, 0.050, 0.026)), (0.52, (0.34, 0.215, 0.085)), (0.75, (0.56, 0.38, 0.16))]), "Base Color")
    m.link(m.ramp(a, [(0.35, g(0.65)), (0.7, g(0.30))]), "Roughness")
    m.bump(f, 0.18, 0.01)
    return m.m


def wax():
    m = Mat("wax").set(Base_Color=(0.78, 0.58, 0.33, 1), Roughness=0.42, Subsurface_Weight=1.0,
                       Subsurface_Radius=(0.55, 0.26, 0.10), Subsurface_Scale=0.42)
    m.bump(m.noise(5, 5, 0.55), 0.16, 0.05)
    return m.m


def page_edges():
    m = Mat("edges").set(Roughness=0.88)
    uv = m.t.nodes.new("ShaderNodeUVMap")
    uv.uv_map = "strata"
    s = m.noise(1, 3, 0.75, co=uv.outputs[0], stretch=(2.2, 90, 1))
    s2 = m.noise(1, 2, 0.6, co=uv.outputs[0], stretch=(1.0, 24, 1))
    st = m.noise(1.6, 6, 0.6)
    c = m.mul(m.ramp(s, [(0.32, (0.20, 0.125, 0.06)), (0.48, (0.56, 0.42, 0.25)), (0.66, (0.74, 0.60, 0.40))]),
              m.ramp(st, [(0.3, (0.62, 0.52, 0.42)), (0.6, g(1.0))]))
    m.link(c, "Base Color")
    n = m.bump(s2, 0.8, 0.05)
    m.bump(s, 0.7, 0.02, n)
    return m.m


def plain(name, col, rough=0.9):
    return Mat(name).set(Base_Color=(*col, 1), Roughness=rough).m


def silk():
    m = Mat("silk").set(Roughness=0.5, Sheen_Weight=0.5)
    m.link(m.ramp(m.noise(4, 5), [(0.3, (0.13, 0.008, 0.008)), (0.7, (0.30, 0.022, 0.016))]), "Base Color")
    m.bump(m.noise(1, 2, stretch=(60, 2, 2)), 0.25, 0.01)
    return m.m


# ---------------------------------------------------------------- objects
TABLE_X, TABLE_BACK, TABLE_FRONT = 11.0, 4.5, -2.45


def table(q=1.0):
    nx, ny = int(1000 * q), int(560 * q)
    r, drop = 0.16, 1.5
    top = TABLE_BACK - TABLE_FRONT - r
    total = top + r * math.pi / 2 + drop
    x, t = np.meshgrid(np.linspace(-TABLE_X, TABLE_X, nx), np.linspace(0, total, ny))
    y, z, ny_, nz_ = np.empty_like(t), np.empty_like(t), np.empty_like(t), np.empty_like(t)
    a = np.clip((t - top) / r, 0, math.pi / 2)
    y = np.where(t < top, TABLE_BACK - t, TABLE_FRONT + r - r * np.sin(a))
    z = np.where(t < top, 0, -r + r * np.cos(a)) - np.clip(t - top - r * math.pi / 2, 0, None)
    ny_, nz_ = -np.sin(a), np.cos(a)
    edge = np.exp(-((t - top - r * 0.8) / 0.22) ** 2)
    d = 0.07 * fbm(x * 0.7, t * 0.7, 5, 3) + 0.028 * fbm(x * 4, t * 4, 4, 9)
    chips = np.clip(fbm(x * 1.7, t * 1.3, 4, 21) - 0.04, 0, 1)
    d -= edge * chips * 0.75
    crack = np.abs(fbm(x * 0.42 + 0.5 * fbm(x, t, 3, 5), t * 0.42, 4, 31))
    d -= 0.05 * np.exp(-(crack / 0.0035) ** 2) * (fbm(x * 0.3, t * 0.3, 2, 40) > 0.0)
    # Keep the slab level where the book and dish sit so nothing floats.
    d -= 0.02
    face = np.clip((t - top) / 0.4, 0, 1)
    d += face * 0.16 * fbm(x * 1.6, t * 2.4, 5, 55)
    P = np.stack([x, y + ny_ * d, z + nz_ * d], -1)
    U = np.stack([(x + TABLE_X) / (2 * TABLE_X), t / total], -1)
    return grid("table", P[::-1], U[::-1])


WALL_X, WALL_Z = 14.0, 9.0


def wall(q=1.0):
    nx, nz = int(1100 * q), int(420 * q)
    x, z = np.meshgrid(np.linspace(-WALL_X, WALL_X, nx), np.linspace(-0.6, WALL_Z, nz))
    zz = z + 0.10 * fbm(x * 0.5, z * 0.5, 3, 2)
    bh = 1.35
    row = np.floor((zz + 0.35) / bh)
    fz = (zz + 0.35) / bh - row
    bw = 2.5 + 0.7 * np.modf(np.abs(np.sin(row * 12.99) * 437.5))[0]
    xs = x / bw + np.modf(np.abs(np.sin(row * 78.2) * 137.5))[0] + 0.03 * fbm(x, z * 1.5, 3, 8)
    col = np.floor(xs)
    fx = xs - col
    ed = np.minimum(np.minimum(fx, 1 - fx) * bw, np.minimum(fz, 1 - fz) * bh) + 0.07 * fbm(x * 3, z * 3, 4, 12)
    prof = 1 - np.exp(-np.clip(ed - 0.02, 0, None) / 0.07)
    rnd = np.modf(np.abs(np.sin(row * 91.7 + col * 37.3) * 951.3))[0]
    d = prof * (0.17 + 0.12 * rnd) + prof * 0.18 * fbm(x * 1.3 + rnd * 9, z * 1.3, 6, 66) + 0.04 * fbm(x * 7, z * 7, 3, 71)
    return grid("wall", np.stack([x, TABLE_BACK + 0.25 - d, z], -1))


def lathe(name, prof, n=128, disp=None, loc=(0, 0, 0)):
    """prof: (m, 2) of (r, z) from the base upwards."""
    prof = np.asarray(prof, float)
    d = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(prof, axis=0).T))])
    m = max(60, int(d[-1] / 0.02))
    dd = np.linspace(0, d[-1], m)
    r, z = np.interp(dd, d, prof[:, 0]), np.interp(dd, d, prof[:, 1])
    th = np.linspace(0, 2 * math.pi, n + 1)
    T, R = np.meshgrid(th, r)
    _, Z = np.meshgrid(th, z)
    if disp:
        R, Z = disp(T, R, Z)
    P = np.stack([R * np.cos(T) + loc[0], R * np.sin(T) + loc[1], Z + loc[2]], -1)
    return grid(name, P)


CANDLE = (-2.85, 1.95)
CANDLE_R, CANDLE_BASE, CANDLE_TOP = 0.36, 0.10, 1.72
FLAME_Z = CANDLE_TOP + 0.27


def candle():
    R0, top = CANDLE_R, CANDLE_TOP
    prof = [(R0 + 0.05, CANDLE_BASE - 0.02), (R0 + 0.02, CANDLE_BASE + 0.05), (R0, CANDLE_BASE + 0.2), (R0 * 0.985, top - 0.06), (R0 * 0.95, top - 0.015),
            (R0 * 0.88, top), (R0 * 0.80, top - 0.02), (R0 * 0.70, top - 0.10), (R0 * 0.4, top - 0.125), (0.0, top - 0.125)]
    drips = [(rng.uniform(0, 2 * math.pi), rng.uniform(0.25, 1.65), rng.uniform(0.07, 0.15), rng.uniform(0.022, 0.05)) for _ in range(17)]
    drips += [(-1.3, 1.25, 0.13, 0.055), (-0.8, 0.7, 0.10, 0.045), (-1.9, 1.7, 0.16, 0.06), (-2.5, 0.9, 0.12, 0.05)]

    def disp(T, R, Z):
        out = np.zeros_like(T)
        for a, ln, w, h in drips:
            da = (T - a - 0.05 * np.sin(Z * 5 + a) + math.pi) % (2 * math.pi) - math.pi
            end = top - ln
            body = 1 / (1 + np.exp(-(Z - end) / 0.018))
            bulb = 1 + 0.9 * np.exp(-((Z - end - 0.05) / 0.06) ** 2)
            out = np.maximum(out, h * bulb * body * np.exp(-(da / (w * (0.85 + 0.25 * (bulb - 1)))) ** 2))
        ang = np.stack([np.cos(T), np.sin(T)])
        lump = 0.05 * fbm(ang[0] * 1.6 + 5, ang[1] * 1.6 + Z * 1.2, 4, 90)
        side = np.clip(R / R0, 0, 1) ** 6
        base = np.exp(-np.clip(Z - CANDLE_BASE, 0, None) / 0.07) * (0.10 + 0.10 * (fbm(ang[0] * 2 + 3, ang[1] * 2, 3, 77) + 0.5))
        rim = 0.09 * fbm(ang[0] * 1.3 + 9, ang[1] * 1.3, 3, 99) * side * np.clip((Z - top + 0.35) / 0.35, 0, 1)
        return R + side * (out + lump + base), Z + rim
    ob = lathe("candle", prof, 256, disp, (*CANDLE, 0))
    return ob


def dish():
    prof = [(0.0, 0.012), (0.42, 0.012), (0.46, 0.0), (0.52, 0.02), (0.70, 0.13), (0.735, 0.165), (0.76, 0.170), (0.765, 0.185), (0.75, 0.195),
            (0.725, 0.188), (0.69, 0.155), (0.52, 0.075), (0.46, 0.065), (0.0, 0.062)]

    def disp(T, R, Z):
        k = 0.012 * np.sin(T * 3 + 1) * (R / 0.76) ** 3 + 0.006 * np.sin(T * 7) * (R / 0.76) ** 3
        return R * (1 + 0.01 * np.sin(T * 5)), Z + k
    return lathe("dish", prof, 160, disp, (*CANDLE, 0.0))


def book():
    obs = {}
    LE, MAT_E = [], page_edges()
    zb = 0.055
    for side, sg in (("L", -1), ("R", 1)):
        s = np.linspace(0, PAGE_W, 140)
        x, z = page_curve(side, s)
        # page surface: u = s / W measured from the gutter, v up the page
        S, V = np.meshgrid(np.arange(140), np.linspace(-PAGE_H / 2, PAGE_H / 2, 60))
        P = np.stack([sg * x[S], V, z[S]], -1)
        U = np.stack([S / 139, V / PAGE_H + 0.5], -1)
        if sg < 0:
            P, U = P[:, ::-1], U[:, ::-1]
        obs["page" + side] = grid("page" + side, P, U)
        obs["page" + side].data.materials.append(plain("page", (0.8, 0.8, 0.8)))
        # block: ends (front/back) and fore-edge, each a strip in its own band of the atlas
        band = 0 if sg < 0 else 0.5
        nh = 40
        h = np.linspace(0, 1, nh)
        flare = 0.07
        for k, yy in enumerate((-PAGE_H / 2, PAGE_H / 2)):
            Sg, Hg = np.meshgrid(np.arange(140), h)
            X = x[Sg] * (1 + (1 - Hg) * flare / x[-1])
            Z = zb + (z[Sg] - zb - 0.003) * Hg
            jit = 0.012 * fbm(Sg / 140 * 3, Hg * 30 * z[Sg], 3, 11 + k)
            Y = np.sign(yy) * (abs(yy) - 0.004 + np.minimum(jit, 0.004))
            U = np.stack([Sg / 139 * 0.98 + 0.01, band + (k + 0.04 + Hg * 0.92) / 6], -1)
            E = np.stack([Sg / 139 * PAGE_W, Hg * (z[Sg] - zb) * 1.0 / 0.45], -1)
            P = np.stack([sg * X, Y, Z], -1)
            if (sg > 0) == (k == 1):
                P, U, E = P[:, ::-1], U[:, ::-1], E[:, ::-1]
            LE.append(grid("e", P, U, extra=E))
        Vg, Hg = np.meshgrid(np.linspace(0, 1, 140), h)
        jit = 0.02 * fbm(Vg * 2, Hg * 26, 3, 15)
        X = x[-1] + (1 - Hg) * flare + jit - 0.012 * Hg
        P = np.stack([sg * X, (Vg - 0.5) * (PAGE_H - 0.008), zb + (z[-1] - zb - 0.003) * Hg], -1)
        U = np.stack([Vg * 0.98 + 0.01, band + (2 + 0.04 + Hg * 0.92) / 6], -1)
        E = np.stack([Vg * PAGE_H, Hg * (z[-1] - zb) / 0.45], -1)
        if sg < 0:
            P, U, E = P[:, ::-1], U[:, ::-1], E[:, ::-1]
        LE.append(grid("e", P, U, extra=E))
    for o in LE:
        o.data.materials.append(MAT_E)
    obs["block"] = join("block", LE)

    lea, bra = leather(), brass()
    parts = []
    cw, ch = 2.24, 3.10
    for sg in (-1, 1):
        o = box("board", (cw - 0.12, ch, 0.05), (sg * (cw + 0.12) / 2, 0, 0.027), 0.018, 4)
        o.data.materials.append(lea)
        parts.append(o)
    o = box("spine", (0.40, ch - 0.02, 0.035), (0, 0, 0.022), 0.015, 3)
    o.data.materials.append(lea)
    parts.append(o)
    for sx in (-1, 1):
        for sy in (-1, 1):
            o = box("corner", (0.34, 0.34, 0.064), (sx * (cw - 0.158), sy * (ch / 2 - 0.158), 0.031), 0.012, 3)
            o.data.materials.append(bra)
            parts.append(o)
            bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=10, radius=0.028, location=(sx * (cw - 0.055), sy * (ch / 2 - 0.055), 0.062))
            o = bpy.context.active_object
            bpy.ops.object.shade_smooth()
            o.data.materials.append(bra)
            parts.append(o)
    # straps with brass clasps resting on the stone
    for sy, bend in ((-0.72, 0.10), (0.74, -0.07)):
        t = np.linspace(0, 1, 40)
        L = 0.78
        cx, cy = 2.16 + t * L, sy + bend * t ** 2
        cz = 0.055 * (1 - t) ** 3 + 0.020 + 0.012 * np.sin(t * 7)
        w = np.linspace(-0.12, 0.12, 9)
        T, Wg = np.meshgrid(np.arange(40), w)
        o = grid("strap", np.stack([cx[T], cy[T] + Wg, cz[T] + 0.006 * (1 - (Wg / 0.12) ** 4)], -1))
        md = o.modifiers.new("s", "SOLIDIFY")
        md.thickness, md.offset = 0.022, 0
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier="s")
        o.data.materials.append(lea)
        parts.append(o)
        o = box("clasp", (0.24, 0.29, 0.04), (2.16 + L + 0.02, sy + bend, 0.034), 0.014, 4)
        o.data.materials.append(bra)
        parts.append(o)
    for o in parts:
        while o.data.uv_layers:
            o.data.uv_layers.remove(o.data.uv_layers[0])
    obs["cover"] = join("cover", parts)
    smart_uv(obs["cover"])

    # ribbon from the gutter, over the front edge and across the stone
    pts = np.array([(0.0, -1.30, 0.215), (0.005, -1.42, 0.20), (0.01, -1.50, 0.13), (0.02, -1.58, 0.060), (0.05, -1.70, 0.018), (0.13, -1.95, 0.012),
                    (0.19, -2.10, 0.020), (0.21, -2.32, 0.020), (0.215, -2.49, -0.06), (0.22, -2.53, -0.35), (0.20, -2.54, -0.62)])
    t = np.linspace(0, 1, len(pts))
    tt = np.linspace(0, 1, 90)
    k = np.array([np.interp(tt, t, pts[:, i]) for i in range(3)])
    ker = np.hanning(11); ker /= ker.sum()
    k = np.array([np.convolve(np.pad(c, 5, mode="edge"), ker, "valid") for c in k])
    d = np.gradient(k, axis=1)
    nrm = np.stack([-d[1], d[0]]) / np.hypot(d[0], d[1])
    nrm = np.where(tt > 0.72, np.array([[1.0], [0.0]]), nrm)
    w = np.linspace(-0.062, 0.062, 7)
    T, Wg = np.meshgrid(np.arange(90), w)
    notch = (T > 86) * 0.0
    P = np.stack([k[0][T] + nrm[0][T] * Wg, k[1][T] + nrm[1][T] * Wg, k[2][T] + 0.007 * np.sin(Wg * 30 + T * 0.1) + notch], -1)
    obs["ribbon"] = grid("ribbon", P[:, ::-1])
    obs["ribbon"].data.materials.append(silk())
    return obs


# ---------------------------------------------------------------- lights + camera
CAM_POS, CAM_AT, CAM_FOV = (0.0, -7.6, 4.7), (0.0, 0.55, 0.62), 33.0
FLAME = {"A": (CANDLE[0] - 0.035, CANDLE[1], FLAME_Z + 0.02), "B": (CANDLE[0] + 0.075, CANDLE[1] - 0.05, FLAME_Z + 0.10)}


def lights():
    out = {}
    for k, p in FLAME.items():
        l = bpy.data.lights.new("candle" + k, "POINT")
        l.energy, l.color, l.shadow_soft_size = 330, (1.0, 0.50, 0.19), 0.06
        o = bpy.data.objects.new("candle" + k, l)
        o.location = p
        bpy.context.collection.objects.link(o)
        out[k] = [o]
    amb = []
    for name, loc, size, e, col in (("moon", (6.5, 1.0, 7.5), 3.5, 42, (0.42, 0.60, 1.0)), ("fill", (-1.0, -7.0, 8.0), 6.0, 34, (1.0, 0.76, 0.55))):
        l = bpy.data.lights.new(name, "AREA")
        l.energy, l.size, l.color = e, size, col
        o = bpy.data.objects.new(name, l)
        o.location = loc
        bpy.context.collection.objects.link(o)
        from mathutils import Vector
        o.rotation_euler = (Vector((0, 0.5, 0)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        amb.append(o)
    out["amb"] = amb
    return out


def build(q=1.0):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.world = bpy.data.worlds.new("w")
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.max_bounces = 6
    sc.cycles.caustics_reflective = sc.cycles.caustics_refractive = False
    sc.cycles.sample_clamp_indirect = 4
    obs = {}
    obs["table"] = table(q)
    obs["table"].data.materials.append(stone("stone"))
    obs["wall"] = wall(q)
    obs["wall"].data.materials.append(stone("wallstone", 0.8))
    obs["candle"] = candle()
    obs["candle"].data.materials.append(wax())
    obs["dish"] = dish()
    obs["dish"].data.materials.append(brass())
    obs.update(book())
    from mathutils import Vector
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.location = CAM_POS
    cam.rotation_euler = (Vector(CAM_AT) - Vector(CAM_POS)).to_track_quat("-Z", "Y").to_euler()
    cam.data.sensor_fit = "VERTICAL"
    cam.data.angle = math.radians(CAM_FOV)
    bpy.context.collection.objects.link(cam)
    sc.camera = cam
    return obs, lights()


def use(ls, which):
    for k, group in ls.items():
        for o in group:
            o.hide_render = k not in which


# ---------------------------------------------------------------- bake
SIZES = {"table": (4096, 1700), "wall": (2048, 720), "candle": (1024, 1024), "dish": (1024, 512), "cover": (2048, 2048), "block": (2048, 1536),
         "ribbon": (1024, 128), "pageL": (512, 720), "pageR": (512, 720)}
SPP = {"table": 24, "wall": 32, "candle": 96, "dish": 96, "cover": 32, "block": 32, "ribbon": 64, "pageL": 128, "pageR": 128}  # denoised afterwards


def bake(outdir, scale, names, passes=("amb", "A", "B")):
    os.makedirs(outdir, exist_ok=True)
    obs, ls = build()
    sc = bpy.context.scene
    b = sc.render.bake
    b.view_from = "ACTIVE_CAMERA"
    b.margin = 8
    for n in names or SIZES:
        o = obs[n]
        w, h = (max(64, int(v * scale)) for v in SIZES[n])
        for p in passes:
            use(ls, [p])
            im = bpy.data.images.new(f"{n}_{p}", w, h, float_buffer=True, alpha=False)
            for ms in o.material_slots:
                t = ms.material.node_tree
                node = t.nodes.new("ShaderNodeTexImage")
                node.image = im
                for x in t.nodes:
                    x.select = False
                node.select = True
                t.nodes.active = node
            bpy.ops.object.select_all(action="DESELECT")
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
            o.data.uv_layers.active = o.data.uv_layers["bake"]
            sc.cycles.samples = max(8, int(SPP[n] * (scale if scale < 1 else 1)))
            bpy.ops.object.bake(type="COMBINED", uv_layer="bake")
            px = np.empty(w * h * 4, "f4")
            im.pixels.foreach_get(px)
            np.save(os.path.join(outdir, f"{n}_{p}.npy"), px.reshape(h, w, 4)[::-1, :, :3].astype("f2"))
            bpy.data.images.remove(im)
            print("BAKED", n, p, flush=True)


if __name__ == "__main__":
    mode = sys.argv[1]
    if mode == "preview":
        obs, ls = build(0.6)
        use(ls, ["amb", "A"])
        sc = bpy.context.scene
        sc.cycles.samples = int(sys.argv[3]) if len(sys.argv) > 3 else 48
        sc.cycles.use_denoising = True
        sc.render.resolution_x = int(sys.argv[4]) if len(sys.argv) > 4 else 1280
        sc.render.resolution_y = sc.render.resolution_x * 9 // 16
        sc.view_settings.view_transform = "AgX"
        sc.render.filepath = os.path.abspath(sys.argv[2])
        bpy.ops.render.render(write_still=True)
    elif mode == "bake":
        bake(sys.argv[2], float(sys.argv[3]) if len(sys.argv) > 3 else 1.0, sys.argv[4].split(",") if len(sys.argv) > 4 else None)
    elif mode == "export":
        # Low-poly runtime meshes: same UVs, so the full-detail bake maps straight on.
        obs, _ = build(0.16)
        bpy.ops.object.select_all(action="DESELECT")
        for n, o in obs.items():
            if n.startswith("page"):
                continue
            if n in ("block", "candle"):
                bpy.context.view_layer.objects.active = o
                m = o.modifiers.new("d", "DECIMATE")
                m.ratio = 0.35 if n == "candle" else 0.3
                bpy.ops.object.modifier_apply(modifier="d")
            for u in [u for u in o.data.uv_layers if u.name != "bake"]:
                o.data.uv_layers.remove(u)
            o.data.materials.clear()
            o.select_set(True)
        bpy.ops.export_scene.gltf(filepath=os.path.join(sys.argv[2], "desk.glb"), use_selection=True, export_materials="NONE",
                                  export_normals=False, export_yup=True)
