"""FundaOS launch film v4 - GATE world.  Self-contained, no external assets.
Blender -b --factory-startup -P scene.py -- --shot stuck|flood --out DIR --w 1920 --h 1080 --samples N --start 1 --end 135 [--vertical]
stuck = frames 1..135, flood = frames 1..105, 30 fps.  1 BU = 2 cm = one block."""
import bpy, sys, os, math, argparse, time
import numpy as np
from mathutils import Vector, Matrix

ap = argparse.ArgumentParser()
ap.add_argument('--shot', choices=['stuck', 'flood'], default='stuck')
ap.add_argument('--out', default='//out'); ap.add_argument('--w', type=int); ap.add_argument('--h', type=int)
ap.add_argument('--samples', type=int, default=96)
ap.add_argument('--start', type=int, default=1); ap.add_argument('--end', type=int)
ap.add_argument('--step', type=int, default=1); ap.add_argument('--frames', default='')
ap.add_argument('--vertical', action='store_true'); ap.add_argument('--threads', type=int, default=0)
ap.add_argument('--check', action='store_true')
A = ap.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:])
STUCK = A.shot == 'stuck'
NF = 135 if STUCK else 105
A.w = A.w or (1080 if A.vertical else 1920); A.h = A.h or (1920 if A.vertical else 1080)
if A.vertical and A.w > A.h: A.w, A.h = A.h, A.w
A.end = min(A.end or NF, NF)

# ------------------------------------------------------------------ maths
def cl(x): return np.clip(x, 0., 1.)
def ss(x): x = cl(x); return x * x * (3 - 2 * x)
def sss(x): x = cl(x); return x ** 3 * (x * (6 * x - 15) + 10)
def lerp(a, b, t): return a + (b - a) * t

# ------------------------------------------------------------------ the 6,000 blocks: position = f(frame)
N, PASSED, P, BEAT = 6000, 7, 1.065, 15          # P = pitch of the final perfect grid
rng = np.random.default_rng(11)
cells = []
for v in range(1, 90):
    m = int(1.05 * v + .5)
    cells += [(u, v) for u in range(-m, m + 1) if u != 0]
side = np.array(cells[:])
nl = 0
# choose V so that wedge + lane == N exactly
for V in range(60, 90):
    k = (side[:, 1] <= V).sum() + V + PASSED + 1
    if k >= N: break
side = side[side[:, 1] <= V]
lane = np.stack([np.zeros(V + PASSED + 1, int), np.arange(0, V + PASSED + 1)], 1)   # lane rank 0 = block resting in slot at start
drop = len(side) + len(lane) - N
last = np.where(side[:, 1] == V)[0]
last = last[np.argsort(-np.abs(side[last, 0]))][:drop]                     # trim the far corners only
side = np.delete(side, last, 0)
U = np.concatenate([lane[:, 0], side[:, 0]]).astype(float)
VV = np.concatenate([lane[:, 1], side[:, 1]]).astype(float)
isl = np.zeros(N, bool); isl[:len(lane)] = True
r1, r2, r3, r4, r5 = rng.random((5, N))
g1, g2, g3 = rng.normal(size=(3, N)).clip(-2, 2)
amb = np.zeros(N)
order = rng.permutation(N); taken = []
gx, gy = U * P, np.where(isl, VV - PASSED, VV) * P
for i in order:                                                            # blue-noise amber picks (no shape)
    if len(taken) >= 170: break
    if isl[i] and VV[i] < 12: continue
    if all((gx[i] - gx[j]) ** 2 + (gy[i] - gy[j]) ** 2 > 22 for j in taken): taken.append(i)
amb[taken] = 1; amb[1:8] = 0; amb[0] = 1; amb[4] = 1

def rowdepth(v):                                                           # queue is tight at the slot, looser far out
    v = np.maximum(v, 0); return 1.16 * v + .0016 * v ** 2
def lane_y(s):                                                             # s = rank in line; 0 = in the slot, <0 = already through
    return np.where(s >= 0, -np.where(s < 1, s * 2.12, .96 + rowdepth(s)), np.where(s > -1, -s * 3.4, 3.4 + (-s - 1) * 2.35)) - .30
def click(t):                                                              # crisp mechanical move, tiny overshoot, 7 frames
    x = cl(t / 6.); e = 1 - (1 - x) ** 3.2; return e + .055 * np.sin(np.pi * cl((t - 2) / 7.)) * (t > 2)
T0 = 5
def steps(f):
    return sum(click(f - (T0 + BEAT * k)) if f > T0 + BEAT * k else 0. for k in range(PASSED))
def tw(f, period, phase, seed):                                            # impatient twitch: rests, then a quick little nudge
    c = f / period + phase; n = np.floor(c); x = c - n
    h = np.sin(n * 12.9898 + seed * 78.233) * 43758.5453; h = h - np.floor(h)
    h0 = np.sin((n - 1) * 12.9898 + seed * 78.233) * 43758.5453; h0 = h0 - np.floor(h0)
    return lerp(h0, h, ss(x / .22)) - .5
def crowd(f):
    n = steps(f)
    s = VV - n
    far = cl(VV / 60)
    vv = np.maximum(VV, .5)
    sc = 1.15 + .10 * far
    sag = .56 * U ** 2 / (2 * (vv + .3)) * 1.12
    x = U * sc
    y = -.96 - rowdepth(VV) + sag
    rot = np.arctan(-.56 * 1.12 * U / (vv + .3) / sc) * -1
    dist = np.hypot(x, y)
    # the whole crowd leans in one wave per click
    for k in range(PASSED + 1):
        t = f - (T0 + BEAT * k) - dist * .32
        a = (.13 if k < PASSED else .22) * np.exp(-dist / 30)
        y = y + a * (np.where(t > 0, np.sin(np.minimum(t, 40) * .45) * np.exp(-np.maximum(t, 0) / 7.), 0)) * ~isl
    jit = np.where(isl, .10, .55 + .45 * far) * cl((VV - .5) / 4)
    x = x + jit * (.075 * g1 + .10 * tw(f, 26 + 22 * r1, r2, r3))
    y = y + jit * (.075 * g2 + .10 * tw(f, 24 + 25 * r3, r4, r5))
    rot = rot + jit * (.085 * g3 + .14 * tw(f, 28 + 20 * r5, r1, r2))
    ly = lane_y(s) + np.where(s > 1.5, jit * .3 * g2 * .1, 0)
    lx = np.where(s > 1.5, x, 0)
    x = np.where(isl, lx, x); y = np.where(isl, ly, y); rot = np.where(isl, np.where(s > 1.5, rot * .6, 0), rot)
    return x, y, rot
STUCK_END = 135
DGRID = 84.0                                                               # how far the sheets travel
FV = np.where(isl, VV - PASSED, VV)
SHEET = np.floor((FV + 6) / 6.)
def flow(x):                                                               # quick launch, long soft landing
    x = cl(x); a = .36
    s = np.where(x < a, x ** 2 / a, 0)
    k = 2.35; m = (1 - x) / (1 - a)
    # matched velocity decel
    v0 = 2.; dec = a + v0 * (1 - a) / k * (1 - cl(m) ** k)
    tot = a + v0 * (1 - a) / k
    return np.where(x < a, s, dec) / tot
def flood(f):
    x0, y0, r0 = crowd(STUCK_END + np.minimum(f, 12))
    fx, fy = U * P, DGRID - FV * P
    t0 = 13 + np.maximum(SHEET, 0) * 1.95
    e = flow((f - t0) / 50.)
    a = sss((f - 9 - FV * .16) / 13.)
    return lerp(x0, fx, np.maximum(a * .85, 0) + (1 - .85 * a) * e), lerp(y0, fy, e), lerp(r0, 0, np.maximum(a * .8, e) if 0 else a)
def blocks(f): return crowd(f) if STUCK else flood(f)

# gate: slit blades + the two halves
def blade_gap(f):                                                          # opening on each side of centre
    if not STUCK: return 0.
    rest, op, g = .40, .66, .40
    for k in range(PASSED):
        t = f - (T0 + BEAT * k)
        g = max(g, lerp(rest, op, float(ss((t + 3) / 3.) * (1 - ss((t - 6) / 4.)))))
    s = float(cl((f - 105) / 4.))
    b = 1 - (1 - s) ** 2
    return lerp(g, 0., b) + (.035 * math.sin((f - 109) * 1.2) * math.exp(-(f - 109) / 2.) if f > 109 else 0) * (1 if f < 125 else 0)
def half_open(f):
    if STUCK: return 0.
    t = f - 10
    return .32 * float(ss(t / 2.5)) + 104 * float(flow((t - 2.5) / 42.))

def pose(f):
    t = (f - 1.) / (NF - 1.)
    if STUCK:
        if not A.vertical: a = ((.25, .7, 1.42), 8.6, 27, 12, 56, .014); b = ((7.0, -20.5, 0), 86, 16, 32, 42, .0040)
        else: a = ((.05, .9, 1.35), 12.5, 24, 14, 58, .013); b = ((2, -21, 0), 100, 12, 41, 46, .0035)
        x = min(max(t, 0.), 1.); e = .10 * x + .90 * float(x ** 2.1 * (1 + 1.89 * (1 - x)))
        td = (math.exp(lerp(math.log(a[1]), math.log(b[1]), e)) - a[1]) / (b[1] - a[1])
    else:
        if not A.vertical: a = ((0, 0, 1.9), 19, 21, 13, 40, .007); b = ((-2, 39, 0), 56, 24, 45, 47, .0080)
        else: a = ((0, 0, 2.0), 27, 17, 14, 44, .007); b = ((0, 41, 0), 62, 20, 60, 56, .0070)
        e = .03 * float(ss(f / 26.)) + .955 * float(sss((f - 17) / 68.)) + .015 * t; td = float(sss((f - 14) / 62.)) * .985 + .015 * t
    T = Vector([lerp(p, q, td) for p, q in zip(a[0], b[0])])
    d = math.exp(lerp(math.log(a[1]), math.log(b[1]), e)); az, el, le = (math.radians(lerp(a[2], b[2], e)), math.radians(lerp(a[3], b[3], e)), lerp(a[4], b[4], e))
    k = lerp(a[5], b[5], e)
    L = T + Vector((math.sin(az) * math.cos(el), math.cos(az) * math.cos(el), math.sin(el))) * d
    return L, T, d, le, k

if A.check:
    if not STUCK:
        for vert, asp in ((0, 16 / 9), (1, 9 / 16)):
            A.vertical = bool(vert); L, T, d, le, k = pose(105); fw = (T - L).normalized(); rt = fw.cross(Vector((0, 0, 1))).normalized(); up = rt.cross(fw); worst = 9e9
            hx = 18 / le if not vert else 18 / le * asp; hy = hx / asp
            for sx, sy in ((-1, -1), (1, -1), (-1, 1), (1, 1), (0, 1), (0, -1)):
                r_ = fw + rt * sx * hx + up * sy * hy; q = L + r_ * (-(L.z - 1) / r_.z); u, v = q.x / P, (DGRID - q.y) / P
                print('vert' if vert else 'horiz', 'corner', sx, sy, 'x %.1f y %.1f' % (q.x, q.y), 'side margin %.1f back margin %.1f' % (1.05 * v - abs(u), V - 1 - v))
        A.vertical = False
    if not STUCK:
        for f in range(8, 100, 2):
            x, y, r = flood(f); m = np.abs(y) < 1.4
            print(f, 'half', round(half_open(f), 1), 'maxx at gate', round(float(np.abs(x[m]).max()), 1) if m.any() else '-', 'ymin', round(y.min(), 1), 'ymax', round(y.max(), 1))
    for f in ([1, 60, 110] if STUCK else [1, 20, 30, 40, 50, 60, 70, 80, 90, 100]):
        x, y, r = blocks(f); X = np.stack([x, y], 1)
        mn = np.full(N, 9.)
        for i in range(0, N, 500):
            d = np.abs(X[i:i + 500, None] - X[None]); d = np.maximum(d[..., 0], d[..., 1]); d[np.arange(len(d)), np.arange(i, i + len(d))] = 9
            mn[i:i + 500] = d.min(1)
        print('frame', f, 'min cheb', mn.min().round(2), 'n<.97', (mn < .97).sum())
    x9 = flood(90); x5 = flood(105); print('residual after 90', np.abs(x9[1] - x5[1]).max(), 'V', V, 'count', len(U)); sys.exit()

# ------------------------------------------------------------------ scene
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
col = sc.collection
def link(o, parent=None):
    col.objects.link(o)
    if parent: o.parent = parent
    return o

# ---- shader helpers
class M:
    def __init__(s, name):
        s.m = bpy.data.materials.new(name)
        try: s.m.use_nodes = True
        except Exception: pass
        s.t = s.m.node_tree; s.t.nodes.clear()
        s.out = s.n('ShaderNodeOutputMaterial'); s.b = s.n('ShaderNodeBsdfPrincipled'); s.l(s.b.outputs[0], s.out.inputs[0])
    def n(s, t, **k):
        x = s.t.nodes.new(t)
        for a, b in k.items(): setattr(x, a, b)
        return x
    def l(s, a, b): s.t.links.new(a, b)
    def set(s, **k):
        for a, v in k.items(): s.b.inputs[a.replace('_', ' ')].default_value = v
        return s
    def coord(s, kind='Object', scale=(1, 1, 1), rot=(0, 0, 0), add=None):
        c = s.n('ShaderNodeTexCoord'); m = s.n('ShaderNodeMapping'); m.inputs['Scale'].default_value = scale; m.inputs['Rotation'].default_value = rot
        s.l(c.outputs[kind], m.inputs['Vector'])
        if add is not None: s.l(add, m.inputs['Location'])
        return m.outputs[0]
    def noise(s, vec, scale, detail=2., rough=.5):
        x = s.n('ShaderNodeTexNoise'); x.inputs['Scale'].default_value = scale; x.inputs['Detail'].default_value = detail; x.inputs['Roughness'].default_value = rough
        s.l(vec, x.inputs['Vector']); return x.outputs[0]
    def ramp(s, v, a, b, c, d):
        x = s.n('ShaderNodeMapRange'); x.inputs[1].default_value = a; x.inputs[2].default_value = b; x.inputs[3].default_value = c; x.inputs[4].default_value = d
        s.l(v, x.inputs[0]); return x.outputs[0]
    def math(s, op, a, b):
        x = s.n('ShaderNodeMath', operation=op)
        for i, v in enumerate((a, b)):
            if isinstance(v, (int, float)): x.inputs[i].default_value = v
            else: s.l(v, x.inputs[i])
        return x.outputs[0]
    def bump(s, h, strength, dist=.02):
        x = s.n('ShaderNodeBump'); x.inputs['Strength'].default_value = strength; x.inputs['Distance'].default_value = dist
        s.l(h, x.inputs['Height']); s.l(x.outputs[0], s.b.inputs['Normal'])
    def mix(s, f, a, b):
        x = s.n('ShaderNodeMix', data_type='RGBA')
        s.l(f, x.inputs[0])
        for i, v in ((6, a), (7, b)):
            if isinstance(v, tuple): x.inputs[i].default_value = v
            else: s.l(v, x.inputs[i])
        return x.outputs[2]
def inst_attr(m, name):
    a = m.n('ShaderNodeAttribute', attribute_type='INSTANCER', attribute_name=name); return a.outputs['Fac']

# ---- tileable maps made with numpy (cheap to sample on the GPU, nothing to download)
def fnoise(n, beta, sx=1., sy=1., seed=0, lo=0.):
    q = np.random.default_rng(seed); k = np.fft.fftfreq(n) * n
    kx, ky = np.meshgrid(k / sx, k / sy); kk = np.hypot(kx, ky); kk[0, 0] = 1e9
    a = np.fft.ifft2(np.fft.fft2(q.normal(size=(n, n))) * np.maximum(kk, 1.) ** -beta * (kk > lo)).real
    return (a / a.std()).astype('f')
def marks(n, cnt, lmin, lmax, seed, ang=None):                             # hair scratches
    q = np.random.default_rng(seed); im = np.zeros((n, n), 'f')
    for i in range(cnt):
        L = int(q.uniform(lmin, lmax)); a = q.uniform(0, math.pi) if ang is None else q.normal(ang, .25); c = q.normal(0, .5) / L
        s = np.arange(L * 2) / 2.; th = a + c * s; x = q.uniform(0, n) + np.cumsum(np.cos(th)) / 2; y = q.uniform(0, n) + np.cumsum(np.sin(th)) / 2
        im[y.astype(int) % n, x.astype(int) % n] = np.maximum(im[y.astype(int) % n, x.astype(int) % n], q.uniform(.15, 1.) ** 2 * np.sin(np.pi * s / L / 1.) ** .5)
    return im
def specks(n, cnt, seed, rmax=1.6):
    q = np.random.default_rng(seed); im = np.zeros((n, n), 'f')
    for i in range(cnt):
        x, y, rr = q.uniform(0, n), q.uniform(0, n), .5 + rmax * q.random() ** 4; a = q.uniform(.3, 1)
        for dy in range(-3, 4):
            for dx in range(-3, 4): im[int(y + dy) % n, int(x + dx) % n] = max(im[int(y + dy) % n, int(x + dx) % n], a * min(1, max(0, rr + .5 - math.hypot(dx, dy))))
    return im
def tex(name, R, G, B):
    n = R.shape[0]; im = bpy.data.images.new(name, n, n, alpha=False, float_buffer=False); im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(np.stack([R, G, B, np.ones_like(R)], 2).clip(0, 1).astype('f').ravel()); im.pack(); return im
g01 = lambda a, s=.17: .5 + s * a
T_blk = tex('t_blk', g01(fnoise(1024, 1.5, seed=1)), .5 + .06 * fnoise(1024, .3, seed=2, lo=60) + .4 * marks(1024, 260, 40, 500, 3), specks(1024, 520, 4))
T_flr = tex('t_flr', g01(fnoise(2048, 1.6, seed=5)), .4 + .05 * fnoise(2048, .5, seed=6, lo=100) + .6 * marks(2048, 900, 60, 1100, 7), specks(2048, 1500, 8, 1.2))
T_met = tex('t_met', g01(fnoise(1024, .30, sx=.006, sy=1., seed=9)), g01(fnoise(1024, 1.7, seed=10)), marks(1024, 90, 30, 300, 12, 0.))
def sample(m, img, plane, scale, off=None):                                # planar lookup: plane gives 2 dot-product axes on object coords
    c = m.n('ShaderNodeTexCoord'); cx = m.n('ShaderNodeCombineXYZ')
    for i, ax in enumerate(plane):
        d = m.n('ShaderNodeVectorMath', operation='DOT_PRODUCT'); m.l(c.outputs['Object'], d.inputs[0]); d.inputs[1].default_value = [a * scale for a in ax]
        o = d.outputs['Value']
        if off is not None: o = m.math('ADD', o, off[i])
        m.l(o, cx.inputs[i])
    x = m.n('ShaderNodeTexImage'); x.image = img; m.l(cx.outputs[0], x.inputs[0]); s = m.n('ShaderNodeSeparateColor'); m.l(x.outputs[0], s.inputs[0]); return s.outputs

mb = M('block')
rnd, am = inst_attr(mb, 'rnd'), inst_attr(mb, 'amber')
bt = sample(mb, T_blk, ((1, 0, .83), (0, 1, .71)), .22, (mb.math('MULTIPLY', rnd, 91.7), mb.math('MULTIPLY', rnd, 37.3)))
cr = mb.n('ShaderNodeValToRGB'); cr.color_ramp.elements[0].color = (.011, .0115, .0125, 1); cr.color_ramp.elements[1].color = (.036, .037, .039, 1); mb.l(rnd, cr.inputs[0])
base = mb.mix(am, cr.outputs[0], (.95, .33, .005, 1))
mb.l(mb.mix(mb.math('MULTIPLY', bt[2], .30), base, (.5, .48, .45, 1)), mb.b.inputs['Base Color'])
mb.l(mb.math('ADD', mb.math('ADD', mb.ramp(bt[0], .2, .8, .24, .44), mb.math('MULTIPLY', rnd, .05)), mb.math('MULTIPLY', bt[2], .3)), mb.b.inputs['Roughness'])
mb.bump(bt[1], .16, .02)
mb.l(mb.math('MULTIPLY', am, .5), mb.b.inputs['Metallic'])
mb.set(Coat_Weight=.25, Coat_Roughness=.14)

def metal(name, colr, rough, brushed=True, aniso=.5, metallic=1., bump=.06):
    m = M(name); mt = sample(m, T_met, ((1, 0, 0), (0, .9, 1)), .19 if brushed else .23)
    br = mt[0] if brushed else mt[1]
    m.l(m.math('ADD', m.ramp(br, .2, .8, rough - .06, rough + .07), m.ramp(mt[1], .2, .8, -.03, .04)), m.b.inputs['Roughness'])
    m.l(m.mix(m.ramp(br, .2, .8, 0, 1), tuple(x * .82 for x in colr) + (1,), tuple(colr) + (1,)), m.b.inputs['Base Color'])
    if bump: m.bump(m.math('ADD', br, m.math('MULTIPLY', mt[2], .8)), bump, .02)
    m.set(Metallic=metallic, Anisotropic=aniso); return m.m
steel = metal('steel', (.56, .565, .575), .27, bump=.10)
edge = metal('edge', (.80, .81, .82), .15, bump=0)
dark = metal('dark_anod', (.050, .052, .056), .34, brushed=False, aniso=0, metallic=.75, bump=.05)
darke = metal('dark_edge', (.34, .345, .35), .20, bump=0)
polish = metal('polish', (.72, .73, .74), .13, bump=.04)
black = metal('black', (.004, .004, .005), .5, metallic=0, bump=0)

ms = M('strip'); em = ms.n('ShaderNodeEmission'); lw = ms.n('ShaderNodeLayerWeight'); gl = ms.n('ShaderNodeBsdfGlossy'); gl.inputs['Roughness'].default_value = .05
mx = ms.n('ShaderNodeMixShader'); lw.inputs[0].default_value = .35; ms.l(lw.outputs['Fresnel'], mx.inputs[0]); ms.l(em.outputs[0], mx.inputs[1]); ms.l(gl.outputs[0], mx.inputs[2]); ms.l(mx.outputs[0], ms.out.inputs[0])

mf = M('floor')
a_, b_ = sample(mf, T_flr, ((1, .31, 0), (-.31, 1, 0)), 1 / 34.), sample(mf, T_flr, ((.8, -.6, 0), (.6, .8, 0)), 1 / 310.)
ro = mf.math('ADD', mf.ramp(b_[0], .2, .8, .13, .25), mf.math('ADD', mf.ramp(a_[0], .2, .8, -.04, .08), mf.math('ADD', mf.math('MULTIPLY', a_[1], .10), mf.math('MULTIPLY', a_[2], .4))))
mf.l(ro, mf.b.inputs['Roughness']); mf.l(mf.mix(mf.math('MULTIPLY', a_[2], .5), (.0105, .0108, .0115, 1), (.35, .34, .32, 1)), mf.b.inputs['Base Color'])
mf.bump(a_[1], .10, .02)

# ---- mesh helpers
def mesh_obj(name, verts, faces, mats, parent=None, bevel=0., seg=2, loc=(0, 0, 0)):
    me = bpy.data.meshes.new(name); me.from_pydata(verts, [], faces); me.validate()
    for m in mats: me.materials.append(m)
    o = link(bpy.data.objects.new(name, me), parent); o.location = loc
    if bevel:
        b = o.modifiers.new('b', 'BEVEL'); b.width = bevel; b.segments = seg; b.limit_method = 'ANGLE'; b.angle_limit = math.radians(40); b.use_clamp_overlap = True
        if len(mats) > 1: b.material = 1
        b.harden_normals = False
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    w = o.modifiers.new('w', 'WEIGHTED_NORMAL'); w.keep_sharp = False
    return o
def prism(name, poly, y0, y1, mats, parent=None, bevel=.05, seg=2, loc=(0, 0, 0)):   # poly in XZ, counter-clockwise seen from +Y or not: fixed below
    n = len(poly); ar = sum(poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1] for i in range(n))
    if ar > 0: poly = poly[::-1]
    v = [(x, y1, z) for x, z in poly] + [(x, y0, z) for x, z in poly]
    f = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)]
    return mesh_obj(name, v, f, mats, parent, bevel, seg, loc)
def rrect(x0, z0, x1, z1, r, k=6):
    p = []
    for cx, cz, a in ((x1 - r, z1 - r, 0), (x0 + r, z1 - r, 90), (x0 + r, z0 + r, 180), (x1 - r, z0 + r, 270)):
        p += [(cx + r * math.cos(math.radians(a + 90 * i / k)), cz + r * math.sin(math.radians(a + 90 * i / k))) for i in range(k + 1)]
    return p
def fixn(o):
    import bmesh
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free(); return o
def screw(parent, x, y, z, r=.17):
    k = 28; prof = [(r * .84, .10), (r, .07), (r, 0)]
    v, f = [], []
    hexr = [(r * .5 * math.cos(math.radians(60 * i + 15)), r * .5 * math.sin(math.radians(60 * i + 15))) for i in range(6)]
    for rr, h in prof: v += [(rr * math.cos(2 * math.pi * i / k), h, rr * math.sin(2 * math.pi * i / k)) for i in range(k)]
    for j in range(2): f += [(j * k + i, j * k + (i + 1) % k, (j + 1) * k + (i + 1) % k, (j + 1) * k + i) for i in range(k)]
    b = len(v)
    v += [(a, .10, c) for a, c in hexr] + [(a, .02, c) for a, c in hexr]
    for i in range(6):
        i2 = (i + 1) % 6; f.append((b + i, b + i2, b + 6 + i2, b + 6 + i))
        lo, hi = round((60 * i + 15) / 360 * k), round((60 * (i + 1) + 15) / 360 * k)
        f.append(tuple([b + i2, b + i] + [q % k for q in range(lo, hi + 1)]))
    f.append(tuple(range(b + 6, b + 12)))
    o = mesh_obj('screw', v, f, [polish], parent, 0, loc=(x, y, z)); fixn(o)
    o.data.polygons.foreach_set('use_smooth', [False] * len(o.data.polygons)); return o

# ---- block mesh: soft-edged cube with a shallow milled pocket in the top
def block_mesh():
    import bmesh
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.)
    top = [f for f in bm.faces if f.normal.z > .9][0]
    r = bmesh.ops.inset_region(bm, faces=[top], thickness=.17); r2 = bmesh.ops.inset_region(bm, faces=[top], thickness=.03, depth=-.045)
    me = bpy.data.meshes.new('block'); bm.to_mesh(me); bm.free(); me.materials.append(mb.m)
    o = link(bpy.data.objects.new('block', me)); 
    b = o.modifiers.new('b', 'BEVEL'); b.width = .062; b.segments = 3; b.limit_method = 'ANGLE'; b.angle_limit = math.radians(35); b.use_clamp_overlap = True
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons)); w = o.modifiers.new('w', 'WEIGHTED_NORMAL')
    return o
blk = block_mesh(); blk.hide_render = True; blk.location = (0, 0, -500)

pm = bpy.data.meshes.new('pts'); pm.vertices.add(N)
for nme, t in (('vel', 'FLOAT_VECTOR'), ('rotz', 'FLOAT_VECTOR'), ('rvel', 'FLOAT_VECTOR'), ('f0', 'FLOAT'), ('rnd', 'FLOAT'), ('amber', 'FLOAT')): pm.attributes.new(nme, t, 'POINT')
pm.attributes['rnd'].data.foreach_set('value', r4.astype('f')); pm.attributes['amber'].data.foreach_set('value', amb.astype('f'))
crowd_o = link(bpy.data.objects.new('crowd', pm))
gn = bpy.data.node_groups.new('inst', 'GeometryNodeTree')
gn.interface.new_socket('Geometry', in_out='INPUT', socket_type='NodeSocketGeometry'); gn.interface.new_socket('Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
def gnn(t, **k):
    x = gn.nodes.new(t)
    for a, b in k.items(): setattr(x, a, b)
    return x
def attr(name, t):
    a = gnn('GeometryNodeInputNamedAttribute', data_type=t); a.inputs[0].default_value = name; return a.outputs[0]
gi, go = gnn('NodeGroupInput'), gnn('NodeGroupOutput'); tm = gnn('GeometryNodeInputSceneTime')
dt = gnn('ShaderNodeMath', operation='SUBTRACT'); gn.links.new(tm.outputs['Frame'], dt.inputs[0]); gn.links.new(attr('f0', 'FLOAT'), dt.inputs[1])
def scaled(a):
    m = gnn('ShaderNodeVectorMath', operation='SCALE'); gn.links.new(attr(a, 'FLOAT_VECTOR'), m.inputs[0]); gn.links.new(dt.outputs[0], m.inputs['Scale']); return m.outputs[0]
sp_ = gnn('GeometryNodeSetPosition'); gn.links.new(gi.outputs[0], sp_.inputs['Geometry']); gn.links.new(scaled('vel'), sp_.inputs['Offset'])
ad = gnn('ShaderNodeVectorMath', operation='ADD'); gn.links.new(attr('rotz', 'FLOAT_VECTOR'), ad.inputs[0]); gn.links.new(scaled('rvel'), ad.inputs[1])
oi = gnn('GeometryNodeObjectInfo'); oi.inputs['Object'].default_value = blk; oi.inputs['As Instance'].default_value = True
ip = gnn('GeometryNodeInstanceOnPoints'); gn.links.new(sp_.outputs[0], ip.inputs['Points']); gn.links.new(oi.outputs['Geometry'], ip.inputs['Instance']); gn.links.new(ad.outputs[0], ip.inputs['Rotation'])
gn.links.new(ip.outputs[0], go.inputs[0])
crowd_o.modifiers.new('gn', 'NODES').node_group = gn
def set_blocks(f):
    h = .25
    x, y, r = blocks(f); xa, ya, ra = blocks(f - h); xb, yb, rb = blocks(f + h)
    z = np.full(N, .503)
    def put(n, a, b, c): pm.attributes[n].data.foreach_set('vector', np.stack([a, b, c], 1).astype('f').ravel())
    pm.vertices.foreach_set('co', np.stack([x, y, z], 1).astype('f').ravel())
    o = np.zeros(N); put('vel', (xb - xa) / (2 * h), (yb - ya) / (2 * h), o); put('rotz', o, o, r); put('rvel', o, o, (rb - ra) / (2 * h))
    pm.attributes['f0'].data.foreach_set('value', np.full(N, f, 'f')); pm.update()

# ---- the gate: two mirrored halves
SW, SH, HX, HZ, YB, YF = .70, 1.30, 6.6, 3.5, -.92, .92
halves, blades = [], []
for sgn in (1, -1):
    e = link(bpy.data.objects.new('half', None)); halves.append((e, sgn))
    def X(p): return [(sgn * a, b) for a, b in p]
    # main body, L shaped so that the two halves form one slot
    body = X([(.012, SH), (SW - .12, SH), (SW, SH - .12), (SW, .04), (HX, .04), (HX, HZ - .5), (HX - .5, HZ), (.012, HZ)])
    prism('body', body, YB, YF, [steel, edge], e, .07, 3)
    # dark cover plate, raised, polished chamfer
    cover = X([(1.62, .34), (HX - .34, .34), (HX - .34, 2.0), (HX - .62, 2.28), (1.62, 2.28)])
    prism('cover', cover, YF - .02, YF + .13, [dark, darke], e, .035, 2)
    for x, z in ((1.9, .62), (1.9, 2.0), (HX - .62, .62), (HX - .85, 2.0)): screw(e, sgn * x, YF + .12, z, .135)
    # milled louvres
    for i in range(9):
        cx = 2.72 + i * .26
        prism('louvre', X(rrect(cx - .055, .82, cx + .055, 1.80, .054, 5)), YF + .125, YF + .165, [darke], e, 0)
    # slot jamb liner, polished, with a lead-in chamfer
    jam = X([(SW - .02, .05), (1.36, .05), (1.36, 1.78), (.012, 1.78), (.012, SH - .02), (SW - .14, SH - .02), (SW - .02, SH - .14)])
    prism('jamb', jam, YF - .03, YF + .22, [polish, edge], e, .05, 3)
    screw(e, sgn * 1.03, YF + .21, .36, .11); screw(e, sgn * 1.03, YF + .21, 1.44, .11)
    # status strip: dark channel + glass bar
    prism('chan', X([(.012, 2.60), (HX - .9, 2.60), (HX - .9, 3.02), (.012, 3.02)]), YF - .02, YF + .07, [dark, darke], e, .03, 2)
    st = prism('strip', X([(.03, 2.745), (HX - 1.1, 2.745), (HX - 1.1, 2.875), (.03, 2.875)]), YF + .03, YF + .135, [ms.m], e, .045, 3)
    # top: cap rail, screws and lifting pads
    top = mesh_obj('cap', [(sgn * a, b, c) for c in (HZ - .01, HZ + .13) for a, b in ((.3, -.6), (HX - .8, -.6), (HX - .8, .6), (.3, .6))], [(0, 1, 2, 3), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], [dark, darke], e, .04, 2); fixn(top)
    for x in (.75, 2.2, 3.9, HX - 1.25):
        for y in (-.36, .36):
            s = screw(e, sgn * x, y, HZ + .12, .12); s.rotation_euler = (math.radians(90), 0, 0)
    # long low wings, in bolted segments
    for i in range(9):
        a = HX + .03 + i * 9.5; b = a + 9.44
        prism('wing', X([(a, .04), (b, .04), (b, 1.42), (a, 1.42)]), -.62, .62, [steel, edge], e, .06, 2)
        prism('wplate', X(rrect(a + .5, .36, b - .5, 1.08, .12)), .6, .68, [dark, darke], e, .025, 2)
        if i < 4:
            for x in (a + .85, b - .85): screw(e, sgn * x, .67, .72, .12)
            for x in (a + .5, b - .5): s = screw(e, sgn * x, 0, 1.41, .14); s.rotation_euler = (math.radians(90), 0, 0)
    # sliding blade inside the slot
    bl = prism('blade', X([(0, .05), (1.5, .05), (1.5, SH + .2), (0, SH + .2)]), .27, .42, [polish, edge], e, .025, 2)
    blades.append((bl, sgn))
    prism('bladegroove', X([(.10, .20), (.14, .20), (.14, 1.18), (.10, 1.18)]), .415, .424, [black], bl, 0)
fixall = [o for o in col.objects if o.type == 'MESH' and o.name.split('.')[0] in ('body', 'cover', 'jamb', 'chan', 'strip', 'wing', 'wplate', 'blade', 'louvre', 'bladegroove')]
for o in fixall: fixn(o)
# flush track the halves ride on
tr = mesh_obj('track', [(-160, -.3, .004), (160, -.3, .004), (160, .3, .004), (-160, .3, .004)], [(0, 1, 2, 3)], [dark])
for y in (-.3, .3): mesh_obj('trackline', [(-160, y - .02, .006), (160, y - .02, .006), (160, y + .02, .006), (-160, y + .02, .006)], [(0, 1, 2, 3)], [edge])
mesh_obj('floor', [(-600, -600, 0), (600, -600, 0), (600, 600, 0), (-600, 600, 0)], [(0, 1, 2, 3)], [mf.m])

# ---- floating dust
md = M('mote'); md.set(Base_Color=(.8, .78, .74, 1), Roughness=.6)
import bmesh
bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.); dm = bpy.data.meshes.new('mote'); bm.to_mesh(dm); bm.free(); dm.materials.append(md.m)
motes = []
if STUCK:
    for i in range(90):
        o = link(bpy.data.objects.new('mote', dm)); s = .006 + .010 * rng.random() ** 2; o.scale = (s, s, s)
        motes.append((o, Vector((rng.uniform(-6, 7), rng.uniform(1.6, 9), rng.uniform(.4, 5))), rng.random(3)))

# ------------------------------------------------------------------ light
w = bpy.data.worlds.new('w'); sc.world = w
try: w.use_nodes = True
except Exception: pass
bg = [n for n in w.node_tree.nodes if n.type == 'BACKGROUND'][0]; bg.inputs[0].default_value = (.55, .62, .75, 1); bg.inputs[1].default_value = .006
def area(name, loc, tgt, size, power, colr=(1, 1, 1), spread=180):
    l = bpy.data.lights.new(name, 'AREA'); l.shape = 'RECTANGLE'; l.size, l.size_y = size; l.energy = power; l.color = colr; l.spread = math.radians(spread)
    o = link(bpy.data.objects.new(name, l)); o.location = loc; o.rotation_euler = (Vector(tgt) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); return o
LIGHTS = {}
if STUCK:
    ky = area('key', (-40, -84, 60), (0, -24, 0), (70, 22), 90000, (.93, .96, 1.))
    fr = area('front', (-8.5, 12, 7.5), (0, 0, 1.4), (7, 7), 900, (1., .975, .94))
    kk = area('kick', (12, 7, 2.6), (0, 0, 1.4), (.7, 6), 300, (.82, .90, 1.))
    area('rimL', (52, -20, 6), (0, -20, 0), (1.5, 60), 15000, (.80, .89, 1.))
    area('rimR', (-52, -34, 9), (0, -22, 0), (1.5, 60), 15000, (1., .95, .88))
else:
    ky = area('key', (-62, -46, 58), (0, 18, 0), (52, 16), 74000, (.93, .96, 1.))
    fr = area('front', (-8.5, 12, 7.5), (0, 0, 1.4), (7, 7), 900, (1., .975, .94))
    kk = area('kick', (12, 7, 2.6), (0, 0, 1.4), (.7, 6), 300, (.82, .90, 1.))
    area('rimL', (100, 20, 12), (0, 20, 0), (1.5, 90), 46000, (.80, .89, 1.))
    area('rimR', (-90, 30, 16), (0, 25, 0), (2., 90), 52000, (1., .95, .88))
sl = area('slot', (1.2, 6.5, 1.5), (0, 0, .7), (.9, .9), 16, (1., .97, .93), 28)
for o in col.objects:
    if o.type == 'LIGHT': o.visible_camera = False

# ------------------------------------------------------------------ camera: (target, distance, azimuth deg from +Y toward +X, elevation deg, lens, blur k)
cam = bpy.data.cameras.new('cam'); co = link(bpy.data.objects.new('cam', cam)); sc.camera = co
cam.clip_start = .05; cam.clip_end = 2000; cam.dof.use_dof = True; cam.dof.aperture_blades = 9; cam.sensor_fit = 'HORIZONTAL' if not A.vertical else 'VERTICAL'; cam.sensor_height = 36
bpy.context.preferences.edit.keyframe_new_interpolation_type = 'LINEAR'
prev = None
for f in range(0, NF + 2):
    L, T, d, le, k = pose(f); co.location = L; eu = (T - L).to_track_quat('-Z', 'Y').to_euler('XYZ', prev) if prev else (T - L).to_track_quat('-Z', 'Y').to_euler(); prev = eu.copy(); co.rotation_euler = eu
    co.keyframe_insert('location', frame=f); co.keyframe_insert('rotation_euler', frame=f)
    for h, s in halves: h.location = (s * half_open(f), 0, 0); h.keyframe_insert('location', frame=f)
    for b, s in blades: b.location = (s * blade_gap(f), 0, 0); b.keyframe_insert('location', frame=f)
    if f % 15 == 0 or f == NF + 1:
        for o, p0, q in motes: o.location = p0 + Vector(((q[0] - .5) * .02, (q[1] - .5) * .02, (q[2] - .3) * .012)) * f; o.keyframe_insert('location', frame=f)

def strip_state(f):
    W, R, G = np.array((1., .93, .84)), np.array((1., .012, .008)), np.array((.01, 1., .20))
    if STUCK: x = float(ss((f - 104) / 2.)); return lerp(W, R, x), lerp(1.25 + 1.6 * float(ss((f - 25) / 60.)), 2.3, x) * (1 + .6 * math.exp(-max(f - 106, 0) / 4.) * (f >= 106))
    x = float(ss((f - 7) / 2.)); return lerp(R, G, x), lerp(2.3, 1.7, x) * (1 + .9 * math.exp(-max(f - 9, 0) / 4.) * (f >= 9))

# ------------------------------------------------------------------ render
sc.render.engine = 'CYCLES'; cy = sc.cycles
dev = 'CPU'
try:
    pr = bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type = 'METAL'; pr.get_devices()
    for d in pr.devices: d.use = d.type == 'METAL'
    if any(d.type == 'METAL' for d in pr.devices): dev = 'GPU'
except Exception as ex: print('no metal:', ex)
cy.device = dev; cy.samples = A.samples; cy.use_adaptive_sampling = True; cy.adaptive_threshold = .03
cy.use_denoising = True; cy.denoiser = 'OPENIMAGEDENOISE'
try: cy.denoising_use_gpu = dev == 'GPU'
except Exception: pass
cy.max_bounces = 5; cy.diffuse_bounces = 2; cy.glossy_bounces = 4; cy.transmission_bounces = 2; cy.caustics_reflective = False; cy.caustics_refractive = False
cy.sample_clamp_indirect = 4; cy.sample_clamp_direct = 0
r = sc.render; r.resolution_x, r.resolution_y, r.resolution_percentage = A.w, A.h, 100; r.fps = 30
r.use_motion_blur = True; r.motion_blur_shutter = .5; r.use_persistent_data = True
if A.threads: r.threads_mode = 'FIXED'; r.threads = A.threads
r.image_settings.file_format = 'JPEG'; r.image_settings.quality = 95; r.use_file_extension = False
sc.view_settings.view_transform = 'AgX'
try: sc.view_settings.look = 'AgX - Medium High Contrast'
except Exception as ex: print(ex)
sc.view_settings.exposure = 0.
for a_, v_ in (('compositor_device', 'CPU'), ('compositor_denoise_device', 'CPU')):
    try: setattr(r, a_, v_)
    except Exception: pass
# soft bloom on the strip
try:
    cg = bpy.data.node_groups.new('comp', 'CompositorNodeTree'); cg.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    rl = cg.nodes.new('CompositorNodeRLayers'); gla = cg.nodes.new('CompositorNodeGlare'); o_ = cg.nodes.new('NodeGroupOutput')
    gla.inputs['Type'].default_value = 'Bloom'; gla.inputs['Threshold'].default_value = 1.0; gla.inputs['Strength'].default_value = .32; gla.inputs['Size'].default_value = .55
    cg.links.new(rl.outputs['Image'], gla.inputs['Image']); cg.links.new(gla.outputs['Image'], o_.inputs[0]); sc.compositing_node_group = cg; r.use_compositing = True
except Exception as ex: print('bloom off:', ex)

out = os.path.abspath(bpy.path.abspath(A.out)); os.makedirs(out, exist_ok=True)
sc.frame_start, sc.frame_end = 1, NF
fl = [int(x) for x in A.frames.split(',')] if A.frames else list(range(A.start, A.end + 1, A.step))
for f in fl:
    fp = os.path.join(out, '%05d.jpg' % f)
    if os.path.exists(fp) and os.path.getsize(fp) > 0: continue
    t = time.time()
    set_blocks(f); c, s = strip_state(f); em.inputs[0].default_value = (*c, 1); em.inputs[1].default_value = s
    sl.data.energy = 16. * float(1 - ss((f - 20) / 50.)) if STUCK else 0.
    if not STUCK: ky.data.energy = 74000. * float(np.interp(f, [22, 40, 62, 88], [1., .5, .5, .8])); fr.data.energy = 1500. * lerp(1., .04, float(ss((f - 20) / 14.))); kk.data.energy = 300. * lerp(1., .1, float(ss((f - 14) / 18.)))
    L, T, d, le, k = pose(f); cam.lens = le; cam.dof.focus_distance = d * (1 if STUCK else 1.0); cam.dof.aperture_fstop = le * 1e-3 / (2 * k * d)
    cy.seed = f
    sc.frame_set(f)
    r.filepath = fp + '.part'; bpy.ops.render.render(write_still=True); os.replace(fp + '.part', fp)
    print('FRAME', f, round(time.time() - t, 1), 's', flush=True)
