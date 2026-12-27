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


def page_wave(side, u, v):
    """Height added by a cockled old leaf; u from the spine, v from the foot. Mirrors pageCurve.ts."""
    k = 0.0 if side == "R" else 2.1
    w = 0.020 * np.sin(6.3 * v + 1.1 + k) * np.sin(3.1 * u + 0.4 * k) + 0.011 * np.sin(13.0 * v - 4.0 * u + k) + 0.007 * np.sin(21.0 * v + 9.0 * u + 2 * k)
    curl = 0.05 * u ** 7 * ((1 - v) ** 5 if side == "R" else v ** 5)
    return u ** 1.4 * w + curl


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
def grid(name, P, U=None, extra=None, wear=None):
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
    for k, a in (wear or {}).items():
        me.attributes.new(k, "FLOAT", "POINT").data.foreach_set("value", a.reshape(-1).astype("f4"))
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

    def attr(self, name):
        n = self.t.nodes.new("ShaderNodeAttribute")
        n.attribute_name = name
        return n.outputs["Fac"]

    def warp(self, scale, amount):
        """Object coordinates pushed about by noise, so no pattern reads as a grid."""
        n = self.t.nodes.new("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = 6
        self.t.links.new(self.co, n.inputs["Vector"])
        m = self.t.nodes.new("ShaderNodeVectorMath")
        m.operation = "MULTIPLY_ADD"
        self.t.links.new(n.outputs[1], m.inputs[0])
        m.inputs[1].default_value = (amount,) * 3
        self.t.links.new(self.co, m.inputs[2])
        return m.outputs[0]

    def mix(self, fac, a, b):
        n = self.t.nodes.new("ShaderNodeMix")
        n.data_type = "RGBA"
        self.t.links.new(fac, n.inputs[0])
        for i, c in ((6, a), (7, b)):
            if isinstance(c, tuple):
                n.inputs[i].default_value = (*c, 1)
            else:
                self.t.links.new(c, n.inputs[i])
        return n.outputs[2]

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

    def voronoi(self, scale, feature="F1", co=None):
        n = self.t.nodes.new("ShaderNodeTexVoronoi")
        n.feature = feature
        n.inputs["Scale"].default_value = scale
        self.t.links.new(co or self.co, n.inputs["Vector"])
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
    """Weathered limestone: nearly even in colour, with the interest in its relief."""
    m = Mat(name)
    T = lambda r, gr, b: (r * tint, gr * tint, b * tint)
    broad = m.noise(0.35, 5, 0.55, dist=0.5)
    mid = m.noise(2.6, 15, 0.62)
    grit = m.noise(75, 4, 0.75)
    speck = m.voronoi(60, co=m.warp(20, 0.03))
    c = m.ramp(broad, [(0.32, T(0.27, 0.235, 0.19)), (0.5, T(0.36, 0.32, 0.262)), (0.68, T(0.43, 0.395, 0.335))])
    c = m.mul(c, m.ramp(mid, [(0.30, g(0.62)), (0.45, g(0.92)), (0.7, g(1.12))]))
    c = m.mul(c, m.ramp(grit, [(0.30, g(0.55)), (0.45, g(0.96)), (0.70, g(1.22))]))
    c = m.mul(c, m.ramp(speck, [(0.0, g(0.45)), (0.10, g(0.8)), (0.2, g(1))]), 0.7)
    # soot and old spills
    c = m.mul(c, m.ramp(m.noise(0.8, 9, 0.7, dist=1.2), [(0.33, (0.42, 0.35, 0.28)), (0.44, g(1))]), 0.75)
    m.link(c, "Base Color")
    m.link(m.ramp(mid, [(0.3, g(0.95)), (0.7, g(0.66))]), "Roughness")
    n = m.bump(m.noise(7, 12, 0.72), 1.0, 0.055)
    n = m.bump(grit, 0.9, 0.011, n)
    pits = m.ramp(m.voronoi(17, co=m.warp(5, 0.12)), [(0.0, g(0)), (0.13, g(0.5)), (0.24, g(1))])
    n = m.bump(pits, 0.75, 0.035, n)
    scratches = m.ramp(m.noise(1, 3, 0.5, co=m.warp(0.6, 0.25), stretch=(1.4, 34, 1)), [(0.27, g(0)), (0.32, g(1))])
    m.bump(scratches, 0.4, 0.012, n)
    return m.m


def leather():
    """Goatskin: a pebbled grain, polished on top and dark in the creases, dried out and scuffed through at the edges.

    Mesh attributes: "wear", "rim" (distance in from the edge) and "run" (distance along it, straps only).
    """
    m = Mat("leather")
    ridge = lambda n: m.math("ABSOLUTE", m.math("SUBTRACT", n, 0.5), 0)
    M, A, S = (lambda op: lambda a, b: m.math(op, a, b))("MULTIPLY"), (lambda a, b: m.math("ADD", a, b)), (lambda a, b: m.math("SUBTRACT", a, b))
    line = lambda d, at, w: m.ramp(M(ridge(A(S(d, at), 0.5)), 1 / w), [(0.0, g(1)), (1.0, g(0))])

    # Grain: irregular cells of two sizes, each a little dome.
    w = m.warp(16, 0.030)
    big = m.ramp(m.voronoi(30, "DISTANCE_TO_EDGE", w), [(0.0, g(0)), (0.10, g(0.62)), (0.36, g(1))])
    small = m.ramp(m.voronoi(68, "DISTANCE_TO_EDGE", w), [(0.0, g(0)), (0.12, g(0.7)), (0.40, g(1))])
    grain = A(M(big, 0.6), M(small, 0.4))
    # Creases where the hide has dried and flexed; long, thin, broken.
    fold = ridge(m.noise(3.4, 6, 0.60, co=m.warp(3.0, 0.16), dist=0.8))
    crease = m.ramp(fold, [(0.0, g(0)), (0.010, g(1))])

    tone, fine = m.noise(1.7, 5, 0.55), m.noise(46, 6, 0.7)
    hide = m.ramp(tone, [(0.30, (0.062, 0.026, 0.013)), (0.50, (0.102, 0.042, 0.019)), (0.70, (0.150, 0.066, 0.030))])
    c = m.mul(hide, m.ramp(grain, [(0.10, (0.36, 0.30, 0.27)), (0.50, g(0.85)), (0.95, (1.5, 1.42, 1.30))]))
    # Scuffs take the tops of the grain first, then go through to the pale suede beneath.
    scuff = m.noise(2.4, 9, 0.72, stretch=(1.0, 2.6, 1.0))
    wear = A(A(A(m.attr("wear"), 0.07), M(S(scuff, 0.5), 1.9)), M(S(grain, 0.55), 0.42))
    c = m.mix(m.ramp(wear, [(0.40, g(0)), (0.70, g(0.62))]), c, m.ramp(fine, [(0.3, (0.21, 0.098, 0.046)), (0.7, (0.30, 0.155, 0.078))]))
    c = m.mix(m.ramp(wear, [(0.76, g(0)), (0.98, g(0.85))]), c, m.ramp(fine, [(0.3, (0.30, 0.19, 0.115)), (0.7, (0.44, 0.31, 0.20))]))
    c = m.mul(c, m.ramp(fold, [(0.0, (0.30, 0.24, 0.20)), (0.006, g(0.75)), (0.016, g(1))]))

    # A double fillet pressed round the boards; two rows of waxed thread along the straps.
    rim, run = m.attr("rim"), m.attr("run")
    strap = m.ramp(run, [(0.0, g(0)), (0.001, g(1))])
    board = S(1.0, strap)
    tool = M(A(line(rim, 0.082, 0.0085), M(line(rim, 0.110, 0.0055), 0.8)), board)
    c = m.mul(c, m.ramp(tool, [(0.0, g(1)), (1.0, (0.34, 0.27, 0.23))]))
    dash = m.ramp(ridge(m.math("FRACT", M(run, 21.0), 0)), [(0.34, g(1)), (0.42, g(0))])
    thread = M(M(line(rim, 0.026, 0.0085), dash), strap)
    c = m.mix(m.ramp(thread, [(0.15, g(0)), (0.45, g(1))]), c, (0.36, 0.255, 0.135))
    m.link(c, "Base Color")
    m.link(m.ramp(A(M(wear, 0.55), M(S(1.0, grain), 0.5)), [(0.10, g(0.34)), (0.45, g(0.55)), (0.80, g(0.88))]), "Roughness")

    # The bake is seen from other angles too, so keep the window's glare off the hide.
    m.set(Specular_IOR_Level=0.14)

    n = m.bump(grain, 0.75, 0.0085)
    n = m.bump(crease, 0.7, 0.012, n)
    n = m.bump(m.ramp(tool, [(0.0, g(1)), (0.7, g(0))]), 0.9, 0.012, n)
    n = m.bump(thread, 0.9, 0.012, n)
    m.bump(fine, 0.35, 0.004, n)
    return m.m


def iron():
    """Forge-black iron with rust in the hollows and bare metal on the arrises; lead around the feet."""
    m = Mat("iron").set(Metallic=0.55)
    a, f = m.noise(5, 8, 0.7), m.noise(42, 6, 0.7)
    scale = m.noise(11, 6, 0.65, stretch=(1, 1, 0.35))
    c = m.ramp(a, [(0.32, (0.022, 0.020, 0.019)), (0.50, (0.048, 0.042, 0.038)), (0.68, (0.105, 0.092, 0.082))])
    c = m.mix(m.ramp(scale, [(0.50, g(0)), (0.64, g(0.85))]), c, m.ramp(f, [(0.3, (0.065, 0.025, 0.011)), (0.7, (0.150, 0.062, 0.025))]))
    c = m.mix(m.ramp(m.attr("wear"), [(0.35, g(0)), (0.65, g(0.9))]), c, (0.20, 0.20, 0.205))
    m.link(c, "Base Color")
    m.link(m.ramp(scale, [(0.42, g(0.42)), (0.62, g(0.85))]), "Roughness")
    n = m.bump(m.voronoi(13, "SMOOTH_F1", m.warp(4, 0.05)), 0.45, 0.022)
    n = m.bump(scale, 0.6, 0.012, n)
    m.bump(f, 0.45, 0.005, n)
    return m.m


def brass():
    m = Mat("brass").set(Metallic=1.0)
    a, f = m.noise(3.0, 9, 0.7), m.noise(30, 5, 0.6)
    m.link(m.ramp(a, [(0.36, (0.050, 0.036, 0.022)), (0.50, (0.20, 0.125, 0.052)), (0.66, (0.42, 0.275, 0.11)), (0.8, (0.62, 0.43, 0.19))]), "Base Color")
    m.link(m.ramp(a, [(0.38, g(0.72)), (0.7, g(0.30))]), "Roughness")
    n = m.bump(m.noise(6, 4, 0.5), 0.35, 0.03)
    m.bump(f, 0.30, 0.012, n)
    return m.m


def wax():
    m = Mat("wax").set(Base_Color=(0.78, 0.58, 0.33, 1), Roughness=0.42, Subsurface_Weight=1.0,
                       Subsurface_Radius=(0.55, 0.26, 0.10), Subsurface_Scale=0.42)
    m.bump(m.noise(5, 5, 0.55), 0.16, 0.05)
    return m.m


SHEETS, GATHER = 66, 6  # visible sheets in the block, and how many to a sewn gathering


def page_edges():
    """The trimmed ends of the sheets: each has its own tint, length and wobble, with dark gaps between."""
    m = Mat("edges").set(Roughness=0.92)
    M, A, S = (lambda a, b: m.math("MULTIPLY", a, b)), (lambda a, b: m.math("ADD", a, b)), (lambda a, b: m.math("SUBTRACT", a, b))
    uv = m.t.nodes.new("ShaderNodeUVMap")
    uv.uv_map = "strata"
    uv = uv.outputs[0]
    sep = m.t.nodes.new("ShaderNodeSeparateXYZ")
    m.t.links.new(uv, sep.inputs[0])
    along, up = sep.outputs[0], sep.outputs[1]

    def rand(i, seed, x=None, scale=1.0):
        """Per-sheet randomness; with x, noise running along each sheet."""
        com = m.t.nodes.new("ShaderNodeCombineXYZ")
        if x is None:
            n = m.t.nodes.new("ShaderNodeTexWhiteNoise")
            n.noise_dimensions = "3D"
            out = n.outputs[0]
        else:
            n = m.t.nodes.new("ShaderNodeTexNoise")
            n.inputs["Scale"].default_value, n.inputs["Detail"].default_value = 1.0, 4
            out = n.outputs[0]
            m.t.links.new(M(x, scale), com.inputs[0])
        m.t.links.new(M(i, 7.31), com.inputs[1])
        com.inputs[2].default_value = seed
        m.t.links.new(com.outputs[0], n.inputs["Vector"])
        return out

    # Sheets lie nearly parallel, bowing a little together and packed unevenly.
    y = A(M(up, float(SHEETS)), M(S(m.noise(1.3, 4, 0.5, co=uv, stretch=(1.0, 3.0, 1.0)), 0.5), 5.0))
    i = m.math("FLOOR", y, 0)
    f = m.math("FRACT", y, 0)
    gi = m.math("FLOOR", M(y, 1.0 / GATHER), 0)
    gf = M(m.math("FRACT", M(y, 1.0 / GATHER), 0), float(GATHER))
    edge = m.math("MINIMUM", f, S(1.0, f))
    gap = m.ramp(A(edge, M(S(rand(i, 3.0, along, 9.0), 0.5), 0.55)), [(0.02, g(0)), (0.24, g(1))])
    fold = m.ramp(m.math("MINIMUM", gf, S(float(GATHER), gf)), [(0.10, g(0)), (0.55, g(1))])
    # how far each sheet stands out: some were cut short, some have crept forward
    out = A(A(M(rand(i, 1.0), 0.45), M(rand(i, 5.0, along, 3.0), 0.75)), M(rand(gi, 9.0), 0.25))

    c = m.ramp(A(M(rand(i, 2.0), 0.55), M(rand(i, 4.0, along, 5.0), 0.5)), [(0.18, (0.38, 0.255, 0.13)), (0.42, (0.58, 0.42, 0.24)), (0.66, (0.70, 0.54, 0.335)), (0.90, (0.80, 0.65, 0.44))])
    c = m.mul(c, m.ramp(out, [(0.35, (0.42, 0.33, 0.25)), (0.62, g(0.92)), (0.9, g(1.08))]))
    c = m.mul(c, m.ramp(gap, [(0.0, (0.15, 0.10, 0.065)), (1.0, g(1))]))
    c = m.mul(c, m.ramp(fold, [(0.0, (0.24, 0.17, 0.12)), (1.0, g(1))]))
    # handling and damp, across many sheets at once
    c = m.mul(c, m.ramp(m.noise(1.5, 7, 0.62), [(0.36, (0.46, 0.35, 0.26)), (0.58, g(1.0))]), 0.85)
    m.link(c, "Base Color")
    n = m.bump(fold, 0.8, 0.016)
    n = m.bump(gap, 0.9, 0.010, n)
    m.bump(out, 0.5, 0.012, n)
    return m.m


def old_leaf():
    m = Mat("leaf").set(Roughness=0.92)
    m.link(m.ramp(m.noise(5, 9, 0.7), [(0.3, (0.17, 0.095, 0.042)), (0.5, (0.37, 0.245, 0.125)), (0.7, (0.52, 0.38, 0.215))]), "Base Color")
    m.bump(m.noise(14, 6, 0.6), 0.5, 0.02)
    return m.m


def page_white():
    """Baked as plain white so the app can multiply parchment and ink into it; relief only."""
    m = Mat("page").set(Base_Color=(0.8, 0.8, 0.8, 1), Roughness=0.95)
    n = m.bump(m.noise(2.2, 6, 0.55, dist=0.6), 0.55, 0.055)
    crease = m.ramp(m.voronoi(1.1, "DISTANCE_TO_EDGE", m.warp(1.5, 0.5)), [(0.0, g(0)), (0.012, g(1))])
    n = m.bump(crease, 0.35, 0.010, n)
    m.bump(m.noise(40, 6, 0.75), 0.45, 0.008, n)
    return m.m


def plain(name, col, rough=0.9):
    return Mat(name).set(Base_Color=(*col, 1), Roughness=rough).m


def silk():
    m = Mat("silk").set(Roughness=0.5, Sheen_Weight=0.5)
    m.link(m.ramp(m.noise(4, 5), [(0.3, (0.075, 0.010, 0.008)), (0.7, (0.21, 0.030, 0.020))]), "Base Color")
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
    warp_ = fbm(x * 0.8, t * 0.8, 3, 61)
    ledges = fbm(x * 0.5 + warp_, t * 0.9 + warp_, 5, 63)
    d = 0.05 * fbm(x * 0.7, t * 0.7, 5, 3) + 0.045 * (np.abs(fbm(x * 2.3, t * 2.3, 6, 9)) - 0.12)
    # shallow flaked layers, as sedimentary stone breaks
    for lv in (-0.06, 0.05, 0.13):
        d -= 0.016 / (1 + np.exp(-(ledges - lv) / 0.004))
    chips = np.clip(fbm(x * 1.7, t * 1.3, 4, 21) - 0.04, 0, 1)
    d -= edge * chips * 1.1
    crack = np.abs(fbm(x * 0.42 + 0.5 * fbm(x, t, 3, 5), t * 0.42, 4, 31))
    d -= 0.05 * np.exp(-(crack / 0.0035) ** 2) * (fbm(x * 0.3, t * 0.3, 2, 40) > 0.0)
    # Keep the slab level where the book and dish sit so nothing floats.
    d = d - np.quantile(d[(t < top) & (np.abs(x) < 3.5)], 0.97)
    face = np.clip((t - top) / 0.4, 0, 1)
    d += face * 0.16 * fbm(x * 1.6, t * 2.4, 5, 55)
    P = np.stack([x, y + ny_ * d, z + nz_ * d], -1)
    U = np.stack([(x + TABLE_X) / (2 * TABLE_X), t / total], -1)
    return grid("table", P[::-1], U[::-1])


WALL_X, WALL_Z = 14.0, 9.0


def wall(q=1.0):
    nx, nz = int(1100 * q), int(420 * q)
    x, z = np.meshgrid(np.linspace(-WALL_X, WALL_X, nx), np.linspace(-0.6, WALL_Z, nz))
    zz = z + 0.16 * fbm(x * 0.35, z * 0.5, 3, 2) + 0.05 * np.sin(z * 2.1)
    bh = 1.35
    row = np.floor((zz + 0.35) / bh)
    fz = (zz + 0.35) / bh - row
    bw = 1.7 + 1.3 * np.modf(np.abs(np.sin(row * 12.99) * 437.5))[0]
    xs = x / bw + np.modf(np.abs(np.sin(row * 78.2) * 137.5))[0] + 0.03 * fbm(x, z * 1.5, 3, 8)
    col = np.floor(xs)
    fx = xs - col
    ed = np.minimum(np.minimum(fx, 1 - fx) * bw, np.minimum(fz, 1 - fz) * bh) + 0.16 * fbm(x * 2.2, z * 2.2, 6, 12)
    prof = 1 - np.exp(-np.clip(ed - 0.02, 0, None) / 0.035)
    rnd = np.modf(np.abs(np.sin(row * 91.7 + col * 37.3) * 951.3))[0]
    d = prof * (0.17 + 0.12 * rnd) + prof * 0.30 * fbm(x * 1.3 + rnd * 9, z * 1.3, 7, 66) + 0.04 * fbm(x * 7, z * 7, 3, 71)
    # Sink the masonry behind the surround, then cut the opening.
    ob = grid("wall", np.stack([x, TABLE_BACK + 0.25 - d * (1 - 0.8 * in_window(x, z, 0.30)), z], -1))
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    gone = [f for f in bm.faces if in_window(*(np.array([c]) for c in f.calc_center_median().xz), 0.12)[0]]
    bmesh.ops.delete(bm, geom=gone, context="FACES")
    bm.to_mesh(ob.data)
    bm.free()
    return ob


# ---- the window: a round-headed opening with a splayed stone surround
WIN_X, WIN_HALF, WIN_SILL, WIN_SPRING = 2.55, 1.0, 0.78, 2.05
WIN_TOP = WIN_SPRING + WIN_HALF
WALL_FACE = TABLE_BACK - 0.02
GLASS_Y = TABLE_BACK + 0.85


def in_window(x, z, grow=0.0):
    dx, h = np.abs(x - WIN_X), WIN_HALF + grow
    return (z > WIN_SILL - grow) & np.where(z < WIN_SPRING, dx < h, np.hypot(dx, z - WIN_SPRING) < h)


def window(q=1.0):
    # Closed outline, anticlockwise from the sill's left corner: point and outward direction.
    H, side = WIN_HALF, WIN_SPRING - WIN_SILL
    segs = [2 * H, side, math.pi * H, side]
    total = sum(segs)
    nu, nv = int(900 * q) + 60, int(150 * q) + 16
    u = np.linspace(0, total, nu)
    px, pz, ox, oz = (np.zeros(nu) for _ in range(4))
    a, b, c = segs[0], segs[0] + segs[1], segs[0] + segs[1] + segs[2]
    for i, t in enumerate(u):
        if t <= a:
            px[i], pz[i], ox[i], oz[i] = -H + t, WIN_SILL, 0, -1
        elif t <= b:
            px[i], pz[i], ox[i], oz[i] = H, WIN_SILL + t - a, 1, 0
        elif t <= c:
            th = (t - b) / H
            px[i], pz[i], ox[i], oz[i] = H * math.cos(th), WIN_SPRING + H * math.sin(th), math.cos(th), math.sin(th)
        else:
            px[i], pz[i], ox[i], oz[i] = -H, WIN_SPRING - (t - c), -1, 0
    # Mitre the two square corners.
    for t0, sx in ((0, -1), (a, 1), (total, -1)):
        k = np.abs(u - t0) < total / nu * 1.5
        ox[k], oz[k] = sx, -1
    prof = np.array([(0.40, 0.30), (0.36, -0.04), (0.32, -0.08), (0.05, -0.08), (0.0, -0.03), (-0.17, 0.80), (-0.17, 0.90)])
    d = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(prof, axis=0).T))])
    v = np.linspace(0, d[-1], nv)
    off, dep = np.interp(v, d, prof[:, 0]), np.interp(v, d, prof[:, 1])
    UU, OFF = np.meshgrid(u, off)
    _, DEP = np.meshgrid(u, dep)
    _, V = np.meshgrid(u, v)
    # separate dressed blocks, chipped along their joints
    n = 15
    f = UU / total * n + 0.12 * np.sin(np.floor(UU / total * n) * 7.7)
    j = np.abs(f - np.round(f)) * total / n
    rough = 0.05 * fbm(UU * 2.2, V * 2.2, 6, 141) + 0.022 * fbm(UU * 8, V * 8, 4, 143)
    cut = 0.045 * np.exp(-(j + 0.05 * fbm(UU * 5, V * 5, 3, 145)) ** 2 / 0.0007)
    front = np.clip(1 - np.abs(DEP + 0.08) / 0.1, 0, 1)
    k = rough + 0.03 * np.sin(np.round(f) * 5.3) * front - cut
    DEP2 = WALL_FACE + DEP - k * front
    OFF2 = OFF - k * (1 - front) * (OFF < 0.1)
    P = np.stack([WIN_X + px[None] + ox[None] * OFF2, DEP2, pz[None] + oz[None] * OFF2], -1)
    ob = grid("window", P, np.stack([UU / total, V / d[-1]], -1))
    return ob


def bars():
    """Four hand-forged uprights, let into the stone of sill and arch halfway through the wall."""
    depth = 0.38
    inset = 0.17 * (depth + 0.03) / 0.83  # how far the splay has closed in by there
    y0, sill, R = WALL_FACE + depth, WIN_SILL + inset, WIN_HALF - inset
    n, nz, nt = 4, 220, 48
    out = []
    for i in range(n):
        dx = (i - (n - 1) / 2) * 2 * R / n
        lo, hi = sill - 0.09, WIN_SPRING + math.sqrt(R * R - dx * dx) + 0.09
        T, Q = np.meshgrid(np.linspace(0, 1, nz), np.linspace(0, 2 * math.pi, nt))
        z = lo + (hi - lo) * T
        # square stock, its arrises knocked back, turned a little and never quite straight
        q = Q + 0.62 + 0.20 * (i % 2) + 0.10 * np.sin(z * 2.1 + i)
        square = (np.abs(np.cos(Q)) ** 7 + np.abs(np.sin(Q)) ** 7) ** (-1 / 7)
        side = np.floor((Q / (2 * math.pi) * 4 + 0.5) % 4)
        dents = vnoise(z * 7.5 + side * 9.7, side * 3.1 + i * 5.3, 151) - 0.5
        rad = 0.040 * square * (1 + 0.17 * dents + 0.10 * fbm(z * 2.2, z * 0 + i, 3, 153))
        # swollen where the lead was run in around each end
        rad = rad + 0.020 * (np.exp(-((z - sill) / 0.030) ** 4) + np.exp(-((z - hi + 0.09) / 0.030) ** 4)) * (0.8 + 0.8 * vnoise(Q * 2, z * 20 + i, 157))
        x = WIN_X + dx + 0.012 * np.sin(z * 1.7 + i * 2.3) + rad * np.cos(q)
        yy = y0 + 0.010 * np.sin(z * 2.3 + i) + rad * np.sin(q)
        U = np.stack([0.005 + 0.99 * T, (i + 0.03 + 0.94 * Q / (2 * math.pi)) / n], -1)
        lead = np.exp(-((z - sill) / 0.034) ** 4) + np.exp(-((z - hi + 0.09) / 0.034) ** 4)
        out.append(grid("bar", np.stack([x, yy, z], -1)[::-1], U[::-1], wear={"wear": lead[::-1]}))
    return join("bars", out)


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
    drips = [(rng.uniform(0, 2 * math.pi), rng.uniform(0.25, 1.65), rng.uniform(0.07, 0.15), rng.uniform(0.025, 0.07)) for _ in range(30)]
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
        rim = -0.10 * np.exp(-((((T + 1.1 + math.pi) % (2 * math.pi)) - math.pi) / 0.6) ** 2) * side * np.clip((Z - top + 0.25) / 0.25, 0, 1) + 0.13 * fbm(ang[0] * 1.3 + 9, ang[1] * 1.3, 3, 99) * side * np.clip((Z - top + 0.35) / 0.35, 0, 1)
        return R + side * (out + lump + base), Z + rim
    ob = lathe("candle", prof, 256, disp, (*CANDLE, 0))
    return ob


def dish():
    prof = [(0.0, 0.012), (0.42, 0.012), (0.46, 0.0), (0.52, 0.02), (0.70, 0.13), (0.735, 0.165), (0.76, 0.170), (0.765, 0.185), (0.75, 0.195),
            (0.725, 0.188), (0.69, 0.155), (0.52, 0.075), (0.46, 0.065), (0.0, 0.062)]

    def disp(T, R, Z):
        k = 0.012 * np.sin(T * 3 + 1) * (R / 0.76) ** 3 + 0.006 * np.sin(T * 7) * (R / 0.76) ** 3
        return R * (1 + 0.01 * np.sin(T * 5)), Z + k
    body = lathe("dish", prof, 160, disp, (*CANDLE, 0.0))
    uv = body.data.uv_layers["bake"].data
    a = np.empty(len(uv) * 2, "f4")
    uv.foreach_get("uv", a)
    a[1::2] = 0.42 + a[1::2] * 0.58
    uv.foreach_set("uv", a)
    # Ring: a hand-forged loop standing on the rim, thicker where it was riveted on.
    ang = math.radians(-112)
    out, side = np.array([math.cos(ang), math.sin(ang), 0]), np.array([-math.sin(ang), math.cos(ang), 0])
    up = np.array([0, 0, 1.0])
    R, nT, nP = 0.25, 120, 20
    T, Q = np.meshgrid(np.linspace(0, 2 * math.pi, nT), np.linspace(0, 2 * math.pi, nP))
    rad = 0.036 * (1 + 0.45 * np.exp(-((T - math.pi) / 0.55) ** 2) + 0.06 * np.sin(T * 9))
    ctr = np.array([*CANDLE, 0.0]) + out * (0.735 + R) + up * (0.185 + 0.045)
    ring = (np.cos(T) * (R + rad * np.cos(Q)))[..., None] * out + (0.90 * np.sin(T) * (R + rad * np.cos(Q)))[..., None] * up
    P = ctr + ring + (rad * 1.35 * np.sin(Q))[..., None] * side
    loop = grid("loop", P[::-1], np.stack([T / (2 * math.pi), 0.02 + Q / (2 * math.pi) * 0.17], -1)[::-1])
    # Thumb rest: a curled leaf of metal over the ring.
    A, B = np.meshgrid(np.linspace(0, 1, 40), np.linspace(-1, 1, 24))
    wide = 0.125 * np.sqrt(np.clip(1 - (2 * A - 0.95) ** 2 * 0.86, 0, 1))
    th = 0.017 * np.sqrt(np.clip(1 - B ** 2, 0, 1))
    base = np.array([*CANDLE, 0.0]) + up * (0.185 + 0.045 + 0.90 * R + 0.040)
    plates = []
    for k, sg in enumerate((1, -1)):
        P = base + (out[None, None] * (0.70 + 0.36 * A)[..., None]) + side * (B * wide)[..., None]
        P = P + up * (0.085 * (A - 0.35) ** 2 + 0.02 * B ** 2 + sg * th - 0.09 * np.exp(-A / 0.09))[..., None]
        U = np.stack([0.02 + 0.48 * k + A * 0.44, 0.22 + (B + 1) * 0.085], -1)
        plates.append(grid("thumb", P if sg > 0 else P[::-1], U if sg > 0 else U[::-1]))
    return join("dish", [body, loop, *plates])


def book(lod=1.0):
    obs = {}
    LE, MAT_E, LEAVES = [], page_edges(), []
    white, leafm = page_white(), old_leaf()
    zb = 0.055
    nv = 90
    for side, sg in (("L", -1), ("R", 1)):
        s = np.linspace(0, PAGE_W, 140)
        x, z = page_curve(side, s)
        # page surface: u = s / W measured from the gutter, v up the page
        S, V = np.meshgrid(np.arange(140), np.linspace(0, 1, nv))
        wave = page_wave(side, S / 139, V)
        P = np.stack([sg * x[S], (V - 0.5) * PAGE_H, z[S] + wave], -1)
        U = np.stack([S / 139, V], -1)
        flip = (lambda a: a[:, ::-1]) if sg < 0 else (lambda a: a)
        obs["page" + side] = grid("page" + side, flip(P), flip(U))
        obs["page" + side].data.materials.append(white)

        # The next few leaves down, ragged and proud of the top one in places.
        for k in range(3):
            sd = 200 + 10 * k + (5 if sg > 0 else 0)
            u, v = S / 139, V
            over = 0.012 + 0.010 * k
            rag = lambda t, q: 0.040 * fbm(t * 5, t * 0 + q, 6, sd) + 0.018 * fbm(t * 40, t * 0 + q, 3, sd + 3)
            X = x[S] + u ** 5 * (over + rag(v, 1.5)) * sg ** 2
            Y = (v - 0.5) * PAGE_H + (2 * v - 1) ** 9 * (over * 0.7 + np.where(v > 0.5, rag(u, 5.5), rag(u, 9.5)))
            Z = z[S] + wave - 0.007 * (k + 1) - u ** 6 * 0.010 * (k + 1) * (0.6 + fbm(v * 4, v * 0 + k, 3, sd + 7))
            q = 2 * v - 1
            U = np.stack([(k + 0.02 + 0.96 * (0.4 * u + 0.6 * u ** 8)) / 3, ((sg > 0) + 0.02 + 0.96 * (0.5 + 0.5 * (0.5 * q + 0.5 * q ** 9))) / 2], -1)
            LEAVES.append(grid("leaf", flip(np.stack([sg * X, Y, Z], -1)), flip(U)))

        # block: ends (front/back) and fore-edge, each a strip in its own band of the atlas.
        # Signatures have crept in and out of line over the years.
        band = 0 if sg < 0 else 0.5
        nh = 72
        h = np.linspace(0, 1, nh)
        flare = 0.07
        creep = lambda a, b, q: 0.034 * (vnoise(a * 1.4 + q, b * 11, 40 + q) - 0.62) + 0.012 * (vnoise(a * 5 + q, b * 33, 50 + q) - 0.5)
        for k, vv in enumerate((0.0, 1.0)):
            Sg, Hg = np.meshgrid(np.arange(140), h)
            top = z[Sg] + page_wave(side, Sg / 139, vv) - 0.026 - 0.02 * (Sg / 139) ** 6
            X = x[Sg] * (1 + (1 - Hg) * flare / x[-1])
            Z = zb + (top - zb) * Hg
            Y = np.sign(vv - 0.5) * (PAGE_H / 2 - 0.004 + creep(Sg / 139, Hg * (z[Sg] - zb) / 0.5, k + sg) * np.clip(Sg / 14, 0, 1))
            U = np.stack([Sg / 139 * 0.98 + 0.01, band + (k + 0.04 + Hg * 0.92) / 6], -1)
            E = np.stack([Sg / 139 * PAGE_W + 5 * k + 9 * sg, Hg], -1)
            P = np.stack([sg * X, Y, Z], -1)
            if (sg > 0) == (k == 1):
                P, U, E = P[:, ::-1], U[:, ::-1], E[:, ::-1]
            LE.append(grid("e", P, U, extra=E))
        Vg, Hg = np.meshgrid(np.linspace(0, 1, 140), h)
        top = z[-1] + page_wave(side, 1.0, Vg) - 0.046
        X = x[-1] + (1 - Hg) * flare + creep(Vg * 1.4, Hg * (z[-1] - zb) / 0.5, 7 + sg)
        P = np.stack([sg * X, (Vg - 0.5) * (PAGE_H - 0.008), zb + (top - zb) * Hg], -1)
        U = np.stack([Vg * 0.98 + 0.01, band + (2 + 0.04 + Hg * 0.92) / 6], -1)
        E = np.stack([Vg * PAGE_H + 20 + 9 * sg, Hg], -1)
        LE.append(grid("e", flip(P), flip(U), extra=flip(E)))
    for o in LE:
        o.data.materials.append(MAT_E)
    obs["block"] = join("block", LE)
    for o in LEAVES:
        o.data.materials.append(leafm)
    obs["leaves"] = join("leaves", LEAVES)

    lea, bra = leather(), brass()
    cw, ch = 2.24, 3.10

    # Boards: one sheet of hide folded over a warped plank, with bruised corners.
    boards = []
    for sg in (-1, 1):
        sk, th = 0.07, 0.055
        nx, ny = int(330 * lod) + 20, int(460 * lod) + 28
        _, r_ = np.meshgrid(np.arange(nx), np.linspace(-ch / 2 - sk, ch / 2 + sk, ny))
        a_ = np.linspace(0, cw + sk, nx)[None, :].repeat(ny, 0)
        X = np.minimum(a_, cw)
        Y = np.clip(r_, -ch / 2, ch / 2)
        # round the corners off, as a century of shelves would
        cr = 0.13
        qx, qy = np.clip(X - (cw - cr), 0, None), np.clip(np.abs(Y) - (ch / 2 - cr), 0, None)
        L = np.maximum(np.hypot(qx, qy), 1e-6)
        k = np.minimum(1, cr / L)
        X = np.where((qx > 0) & (qy > 0), cw - cr + qx * k, X)
        Y = np.where((qx > 0) & (qy > 0), np.sign(Y) * (ch / 2 - cr + qy * k), Y)
        rim = np.minimum(cw - a_, ch / 2 - np.abs(r_))
        drop = np.clip(-rim, 0, sk) / sk
        X = X + np.clip(1 - np.abs(rim) / 0.1, 0, 1) * 0.045 * fbm(r_ * 2.2, r_ * 0 + sg, 5, 81)
        Y = Y + np.clip(1 - np.abs(rim) / 0.1, 0, 1) * 0.045 * fbm(a_ * 2.2, a_ * 0 + sg + np.sign(r_), 5, 83)
        Z = th * (1 - drop ** 1.6) - 0.018 * np.exp(-np.clip(rim, 0, None) / 0.03) + 0.018 * fbm(a_ * 1.5, r_ * 1.5, 5, 85 + sg) + 0.004 * fbm(a_ * 9, r_ * 9, 3, 88)
        wear = np.exp(-np.abs(rim) / 0.055) * 0.74 + 0.6 * np.exp(-np.hypot(cw - a_, ch / 2 - np.abs(r_)) / 0.16)
        P = np.stack([sg * X, Y, np.maximum(Z, 0.001)], -1)
        U = np.stack([((sg > 0) + 0.01 + a_ / (cw + sk) * 0.98) / 2, 0.01 + (r_ + ch / 2 + sk) / (ch + 2 * sk) * 0.98], -1)
        flip = (lambda a: a[:, ::-1]) if sg < 0 else (lambda a: a)
        boards.append(grid("board", flip(P), flip(U), wear={"wear": flip(wear), "rim": flip(rim)}))
    for o in boards:
        o.data.materials.append(lea)
    obs["boards"] = join("boards", boards)

    parts = []
    for sx in (-1, 1):
        for sy in (-1, 1):
            if (sx, sy) == (1, -1):
                continue  # lost long ago
            o = box("corner", (0.34, 0.34, 0.074), (sx * (cw - 0.150), sy * (ch / 2 - 0.150), 0.036), 0.02, 4)
            o.rotation_euler = (0, 0, sx * sy * 0.03)
            o.data.materials.append(bra)
            parts.append(o)
            bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=10, radius=0.028, location=(sx * (cw - 0.055), sy * (ch / 2 - 0.055), 0.070))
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
        w = np.linspace(-0.098, 0.098, 15)
        T, Wg = np.meshgrid(np.arange(40), w)
        edge = 0.098 - np.abs(Wg)
        # hand-cut edges, a slight cupping, and a sag between book and stone
        cut = Wg * (1 + 0.05 * fbm(T * 0.16, T * 0 + np.sign(Wg), 4, 97))
        o = grid("strap", np.stack([cx[T], cy[T] + cut, cz[T] + 0.010 * (1 - np.exp(-edge / 0.012)) - 0.006 * (1 - (Wg / 0.098) ** 2)], -1),
                 wear={"wear": 0.02 + 0.50 * np.exp(-edge / 0.010) + 0.22 * np.exp(-((t[T] - 0.45) / 0.10) ** 2), "rim": edge, "run": 0.01 + t[T] * L})
        md = o.modifiers.new("s", "SOLIDIFY")
        md.thickness, md.offset = 0.016, 0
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
    obs["ribbon"] = grid("ribbon", P)
    obs["ribbon"].data.materials.append(silk())
    return obs


# ---------------------------------------------------------------- lights + camera
CAM_POS, CAM_AT, CAM_FOV = (0.0, -8.3, 4.75), (0.0, 0.40, 1.0), 33.0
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
    for name, loc, size, e, col in (("moon", (6.5, 1.0, 7.5), 3.5, 42, (0.42, 0.60, 1.0)), ("fill", (-1.0, -7.0, 8.0), 6.0, 85, (1.0, 0.70, 0.46))):
        l = bpy.data.lights.new(name, "AREA")
        l.energy, l.size, l.color = e, size, col
        o = bpy.data.objects.new(name, l)
        o.location = loc
        bpy.context.collection.objects.link(o)
        from mathutils import Vector
        o.rotation_euler = (Vector((0, 0.5, 0)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        amb.append(o)
    out["amb"] = amb
    from mathutils import Vector
    # Daylight, baked neutral; the app colours it by the hour.
    l = bpy.data.lights.new("sky", "AREA")
    l.shape, l.size, l.size_y, l.energy, l.color = "RECTANGLE", 2 * WIN_HALF, WIN_TOP - WIN_SILL, 300, (1, 1, 1)
    o = bpy.data.objects.new("sky", l)
    o.location = (WIN_X, GLASS_Y - 0.08, (WIN_SILL + WIN_TOP) / 2)
    o.rotation_euler = Vector((0, -1, -0.12)).to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(o)
    out["sky"] = [o]
    l = bpy.data.lights.new("sun", "SUN")
    l.energy, l.angle, l.color = 3.0, math.radians(0.7), (1, 1, 1)
    o = bpy.data.objects.new("sun", l)
    o.rotation_euler = Vector((-2.35, -4.9, -1.62)).to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(o)
    out["sun"] = [o]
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
    obs["window"] = window(max(q, 0.45))
    obs["window"].data.materials.append(stone("dressed", 1.05))
    obs["bars"] = bars()
    obs["bars"].data.materials.append(iron())
    obs["candle"] = candle()
    obs["candle"].data.materials.append(wax())
    obs["dish"] = dish()
    obs["dish"].data.materials.append(brass())
    obs.update(book(q))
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
SIZES = {"window": (2048, 512), "bars": (1024, 512), "table": (3584, 1500), "wall": (2048, 720), "candle": (1024, 1024), "dish": (1024, 512), "cover": (1024, 1024), "block": (2048, 2048),
         "ribbon": (1024, 128), "pageL": (1024, 1434), "pageR": (1024, 1434), "boards": (2048, 1400), "leaves": (2048, 1400)}
# Low counts: pack.py denoises, guided by the albedo and normal bakes.
SPP = {"window": 24, "bars": 40, "table": 12, "wall": 14, "candle": 40, "dish": 48, "cover": 32, "block": 16, "ribbon": 32, "pageL": 24, "pageR": 24, "boards": 14, "leaves": 10}


def bake(outdir, scale, names, passes=("amb", "A", "B", "sky", "sun", "albedo", "normal")):
    os.makedirs(outdir, exist_ok=True)
    obs, ls = build()
    sc = bpy.context.scene
    b = sc.render.bake
    b.view_from = "ACTIVE_CAMERA"
    b.margin = 8
    for n in names or SIZES:
        o = obs[n]
        # The top page would black out the leaves its torn edges reveal.
        for k in ("pageL", "pageR"):
            obs[k].hide_render = n == "leaves"
        for p in passes:
            lit = p not in ("albedo", "normal")
            use(ls, [p] if lit else [])
            # The window's glare belongs to one viewpoint; on leather it would stay put as the camera moves.
            ls["sky"][0].visible_glossy = ls["sun"][0].visible_glossy = n not in ("boards", "cover")
            # The world's faint grey fills the candle-lit passes only.
            bg = next(x for x in sc.world.node_tree.nodes if x.type == "BACKGROUND")
            bg.inputs[1].default_value = 0.0 if p in ("sky", "sun") else 1.0
            # Ambient and the second flame position are soft, so half size is plenty.
            w, h = (max(64, int(v * scale * (0.5 if p in ("amb", "B", "sky") or (p == "sun" and n not in ("table", "pageL", "pageR")) else 1))) for v in SIZES[n])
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
            sc.cycles.samples = (SPP[n] // 2 if p == "sun" else SPP[n]) if lit else 4
            if lit:
                bpy.ops.object.bake(type="COMBINED", uv_layer="bake")
            elif p == "albedo":
                bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, uv_layer="bake")
            else:
                bpy.ops.object.bake(type="NORMAL", normal_space="OBJECT", uv_layer="bake")
            px = np.empty(w * h * 4, "f4")
            im.pixels.foreach_get(px)
            np.save(os.path.join(outdir, f"{n}_{p}.npy"), px.reshape(h, w, 4)[::-1, :, :3].astype("f2"))
            bpy.data.images.remove(im)
            print("BAKED", n, p, flush=True)


if __name__ == "__main__":
    mode = sys.argv[1]
    if mode == "preview":
        obs, ls = build(0.6)
        use(ls, (sys.argv[5] if len(sys.argv) > 5 else "amb,A").split(","))
        sc = bpy.context.scene
        sc.cycles.samples = int(sys.argv[3]) if len(sys.argv) > 3 else 48
        sc.cycles.use_denoising = True
        sc.render.resolution_x = int(sys.argv[4]) if len(sys.argv) > 4 else 1280
        sc.render.resolution_y = sc.render.resolution_x * 9 // 16
        if sys.argv[6:] == ["window"]:  # just that corner of the desk view
            sc.render.use_border = sc.render.use_crop_to_border = True
            sc.render.border_min_x, sc.render.border_max_x, sc.render.border_min_y, sc.render.border_max_y = 0.57, 0.81, 0.62, 1.0
        elif len(sys.argv) > 6:  # x,y,height: a close look down at one spot
            x, y, h = map(float, sys.argv[6].split(","))
            sc.camera.location, sc.camera.rotation_euler = (x, y - 0.6, h), (math.atan2(0.6, h), 0, 0)
            sc.render.resolution_y = sc.render.resolution_x * 5 // 8
        sc.view_settings.view_transform = "AgX"
        sc.render.filepath = os.path.abspath(sys.argv[2])
        bpy.ops.render.render(write_still=True)
    elif mode == "bake":
        bake(sys.argv[2], float(sys.argv[3]) if len(sys.argv) > 3 else 1.0, sys.argv[4].split(",") if len(sys.argv) > 4 else None, *([sys.argv[5].split(",")] if len(sys.argv) > 5 else []))
    elif mode == "export":
        # Low-poly runtime meshes: same UVs, so the full-detail bake maps straight on.
        obs, _ = build(0.16)
        bpy.ops.object.select_all(action="DESELECT")
        for n, o in obs.items():
            if n.startswith("page"):
                continue
            keep = {"block": 0.10, "candle": 0.35, "leaves": 0.12, "dish": 0.4, "boards": 0.5, "cover": 0.6, "window": 0.4, "bars": 0.2}.get(n)
            if keep:
                bpy.context.view_layer.objects.active = o
                m = o.modifiers.new("d", "DECIMATE")
                m.ratio = keep
                bpy.ops.object.modifier_apply(modifier="d")
            for u in [u for u in o.data.uv_layers if u.name != "bake"]:
                o.data.uv_layers.remove(u)
            o.data.materials.clear()
            o.select_set(True)
        bpy.ops.export_scene.gltf(filepath=os.path.join(sys.argv[2], "desk.glb"), use_selection=True, export_materials="NONE",
                                  export_normals=False, export_yup=True)
