"""FundaOS film v4, RUNWAY world. One 165-frame shot, 30 fps.
Blender -b --factory-startup -P scene.py -- --out DIR --w 1920 --h 1080 --samples N --start 0 --end 164 [--vertical]
Animation is a pure function of the frame number (keyframes baked at build time)."""
import bpy, sys, os, math, random, argparse, time
import numpy as np
from mathutils import Vector, Euler, Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
argv = sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else sys.argv[1:]
ap = argparse.ArgumentParser()
ap.add_argument("--out", default=os.path.join(HERE, "out")); ap.add_argument("--w", type=int, default=0); ap.add_argument("--h", type=int, default=0)
ap.add_argument("--samples", type=int, default=64); ap.add_argument("--start", type=int, default=0); ap.add_argument("--end", type=int, default=164)
ap.add_argument("--step", type=int, default=1); ap.add_argument("--frames", default=""); ap.add_argument("--vertical", action="store_true")
ap.add_argument("--threads", type=int, default=0); ap.add_argument("--cpu", action="store_true"); ap.add_argument("--save", default=""); ap.add_argument("--border", default="", help="x0,x1,y0,y1 crop for tests")
A = ap.parse_args(argv)
VERT = A.vertical
W = A.w or (1080 if VERT else 1920); H = A.h or (1920 if VERT else 1080)
FPS = 30; NF = 165
AMBER = (1.0, .50, .13)

bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene; COL = S.collection
S.render.fps = FPS; S.frame_start = 0; S.frame_end = NF-1
rng = random.Random(7); nr = np.random.default_rng(7)

# ------------------------------------------------------------------ helpers
def sm(a, b, x):
    t = min(1, max(0, (x-a)/(b-a))); return t*t*t*(t*(6*t-15)+10)
def lerp(a, b, t): return a+(b-a)*t
def curves(idb):
    act = idb.animation_data.action
    if hasattr(act, "fcurves") and len(getattr(act, "fcurves", [])): return list(act.fcurves)
    out = []
    for l in act.layers:
        for s in l.strips:
            for cb in s.channelbags: out += list(cb.fcurves)
    return out
def linear(idb):
    for fc in curves(idb):
        for k in fc.keyframe_points: k.interpolation = 'LINEAR'
def link(ob): COL.objects.link(ob); return ob
def mesh(name, v, f, mat=None, smooth=False):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(p) for p in v], [], f); me.update()
    if mat: me.materials.append(mat)
    if smooth: me.polygons.foreach_set("use_smooth", [True]*len(me.polygons))
    return me
def obj(name, data, loc=(0, 0, 0)):
    o = bpy.data.objects.new(name, data); o.location = loc; return link(o)
def rays(o, shadow=True, diffuse=True, glossy=True, trans=True, camera=True):
    o.visible_shadow, o.visible_diffuse, o.visible_glossy, o.visible_transmission, o.visible_camera = shadow, diffuse, glossy, trans, camera

class N:
    """terse node builder"""
    def __init__(s, tree): s.t = tree
    def new(s, typ, inp=None, **kw):
        n = s.t.nodes.new(typ)
        for k, v in kw.items(): setattr(n, k, v)
        for k, v in (inp or {}).items():
            sock = n.inputs[k]
            if hasattr(v, "is_output") or isinstance(v, bpy.types.NodeSocket): s.t.links.new(v, sock)
            else: sock.default_value = v
        return n
    def m(s, op, a, b=0., c=None, clamp=False):
        i = {0: a, 1: b}
        if c is not None: i[2] = c
        return s.new("ShaderNodeMath", i, operation=op, use_clamp=clamp).outputs[0]
    def mix(s, f, a, b):   # float
        return s.new("ShaderNodeMix", {0: f, 2: a, 3: b}).outputs[0]
    def mixc(s, f, a, b, mode='MIX'):
        n = s.new("ShaderNodeMix", None, data_type='RGBA', blend_type=mode)
        for sock, v in ((n.inputs[0], f), (n.inputs[6], a), (n.inputs[7], b)):
            if isinstance(v, bpy.types.NodeSocket): s.t.links.new(v, sock)
            else: sock.default_value = v
        return n.outputs[2]
    def ss(s, x, a, b, lo=0., hi=1.):
        return s.new("ShaderNodeMapRange", {0: x, 1: a, 2: b, 3: lo, 4: hi}, interpolation_type='SMOOTHSTEP').outputs[0]
    def noise(s, vec, scale, detail=3., rough=.5, dist=0.):
        return s.new("ShaderNodeTexNoise", {"Vector": vec, "Scale": scale, "Detail": detail, "Roughness": rough, "Distortion": dist}).outputs[0]
    def scale(s, vec, v):
        return s.new("ShaderNodeVectorMath", {0: vec, 1: v}, operation='MULTIPLY').outputs[0]
    def ramp(s, x, stops):
        n = s.new("ShaderNodeValToRGB", {0: x}); e = n.color_ramp.elements
        while len(e) < len(stops): e.new(.5)
        for el, (p, c) in zip(e, stops): el.position = p; el.color = (*c, 1)
        return n.outputs[0]

FOGC = (.020, .030, .050)
def material(name, build, fog=.0075, sample=False):
    """build(n)->shader socket. Adds cheap analytic aerial fog in the shader (noise free)."""
    mt = bpy.data.materials.new(name); mt.use_nodes = True; t = mt.node_tree; t.nodes.clear(); n = N(t)
    sh = build(n); out = t.nodes.new("ShaderNodeOutputMaterial")
    if fog:
        lp = n.new("ShaderNodeLightPath")
        d = n.new("ShaderNodeCameraData").outputs["View Distance"]
        fac = n.m('SUBTRACT', 1., n.m('EXPONENT', n.m('MULTIPLY', d, -fog)))
        fac = n.m('MULTIPLY', fac, n.m('MAXIMUM', lp.outputs["Is Camera Ray"], n.m('MULTIPLY', lp.outputs["Is Glossy Ray"], .8)))
        em = n.new("ShaderNodeEmission", {0: (*FOGC, 1), 1: 1.})
        mx = n.new("ShaderNodeMixShader", {0: fac}); t.links.new(sh, mx.inputs[1]); t.links.new(em.outputs[0], mx.inputs[2]); sh = mx.outputs[0]
    t.links.new(sh, out.inputs[0])
    if not sample: mt.cycles.emission_sampling = 'NONE'
    return mt
def principled(n, **k):
    return n.new("ShaderNodeBsdfPrincipled", {a.replace("_", " "): b for a, b in k.items()}).outputs[0]

# ------------------------------------------------------------------ layout
LE = 31.            # lamp power, W
HW = 4.0            # half distance between the light rows
SP = 4.15           # light spacing
NA, NB = 24, 3      # pairs ahead, pairs behind the camera
Y0 = 2.6
YEND = Y0+SP*(NA-1)
RISE = 3.2
def gz(y):          # long vertical curve: the far end lifts into view, as real runways do
    y = np.asarray(y, float); t = np.clip(y-8, 0, None)/(YEND-8)
    z = RISE*t*t; k = 1.12
    return np.where(t > k, RISE*(k*k+2*k*.28*(1-np.exp(-(t-k)/.28))), z)
def gzf(y): return float(gz(y))
def slope(y): return (gzf(y+.05)-gzf(y-.05))/.1

# ------------------------------------------------------------------ ground
def img(f, data=True):
    i = bpy.data.images.load(os.path.join(HERE, "assets", f), check_existing=True)
    if data: i.colorspace_settings.name = 'Non-Color'
    return i
# large surface maps are generated once with numpy: far cheaper per sample than stacks of noise nodes
def fbm(h, w, cy, cx, octs=4, gain=.5, seed=0, wrap=False):
    """fractal value noise, cy/cx = cells across height/width of the first octave; normalised to mean .5"""
    g = np.random.default_rng(seed); out = np.zeros((h, w), 'f'); amp, tot = 1., 0.
    for _ in range(octs):
        ny, nx = max(1, int(round(cy))), max(1, int(round(cx)))
        if ny > h or nx > w: break
        G = g.random((ny+1, nx+1)).astype('f')
        if wrap: G[-1] = G[0]; G[:, -1] = G[:, 0]
        Y = np.linspace(0, ny, h, endpoint=False, dtype='f'); X = np.linspace(0, nx, w, endpoint=False, dtype='f')
        y0 = Y.astype(int); x0 = X.astype(int); fy = Y-y0; fx = X-x0; fy = fy*fy*fy*(fy*(6*fy-15)+10); fx = fx*fx*fx*(fx*(6*fx-15)+10)
        R_ = G[:, x0]*(1-fx)+G[:, x0+1]*fx
        out += amp*(R_[y0]*(1-fy)[:, None]+R_[y0+1]*fy[:, None]); tot += amp; amp *= gain; cy *= 2; cx *= 2
    return out/tot
def npimg(name, chans, wrap=False, srgb=False, flt=False):
    h, w = chans[0].shape; a = np.ones((h, w, 4), 'f')
    for k, c in enumerate(chans): a[..., k] = c
    im = bpy.data.images.new(name, w, h, alpha=True, float_buffer=flt, is_data=not srgb); im.alpha_mode = 'CHANNEL_PACKED'
    im.pixels.foreach_set(a.ravel()); im.update(); im.pack(); return im
def nstr(a, lo, hi): return np.clip((a-lo)/(hi-lo), 0, 1)
MW, MY0, MY1 = 5.2, -20., 124.; mw, mh = 832, 11520; mL = MY1-MY0; mB = 2*MW
def cells(per): return mL/per, mB/per       # feature size in metres
_x = np.linspace(-MW, MW, mw, dtype='f')[None]; _y = np.linspace(MY0, MY1, mh, dtype='f')[:, None]
_pud = fbm(mh, mw, mL/3.6, mB/1.5, 6, .5, 3)*.8+fbm(mh, mw, mL/14., mB/5., 2, .5, 4)*.2
_wear = fbm(mh, mw, *cells(.16), 4, .72, 5)
_rub = nstr(fbm(mh, mw, mL/16., mB/.13, 4, .65, 6), .44, .62)*np.clip((np.abs(_x)-.1)/.4, 0, 1)*np.clip((2.7-np.abs(_x))/1.4, 0, 1)
_damp = fbm(mh, mw, mL/1.6, mB/.7, 5, .6, 8)
_unev = fbm(mh, mw, *cells(.8), 2, .4, 9)
_w2 = (fbm(mh, 1, mL/.6, 1, 5, .6, 10)-.5)*.10
_line = np.exp(-(((np.abs(_x+.15+_w2)-1.95)/.011)**2))
_iso = fbm(mh, mw, *cells(3.4), 5, .55, 12); _line = np.maximum(_line, np.clip(1-np.abs(_iso-.5)/.0016, 0, 1)*(fbm(mh, mw, *cells(5.), 2, .5, 13) > .52))
IM_A = npimg("mapA", (_pud, _wear, _rub)); IM_B = npimg("mapB", (_damp, _unev, _line))
def asphalt(n):
    pos = n.new("ShaderNodeNewGeometry").outputs["Position"]
    sx = n.new("ShaderNodeSeparateXYZ", {0: pos}); x, y = sx.outputs[0], sx.outputs[1]
    d = n.new("ShaderNodeCameraData").outputs["View Distance"]
    near = n.m('DIVIDE', 1., n.m('ADD', 1., n.m('MULTIPLY', d, .10)))      # detail fade with distance
    flat = n.new("ShaderNodeCombineXYZ", {0: x, 1: y, 2: 0.}).outputs[0]
    uv = n.scale(flat, (.30, .30, 0))
    T = lambda f, data=True: n.new("ShaderNodeTexImage", {0: uv}, image=img(f, data)).outputs[0]
    diff = T("asphalt_track_diff_2k.jpg", False); nor = T("asphalt_track_nor_gl_2k.jpg"); rgh = T("asphalt_track_rough_2k.jpg")
    muv = n.new("ShaderNodeVectorMath", {0: flat, 1: (MW, -MY0, 0), }, operation='ADD').outputs[0]; muv = n.scale(muv, (1/mB, 1/mL, 0))
    ma = n.new("ShaderNodeSeparateColor", {0: n.new("ShaderNodeTexImage", {0: muv}, image=IM_A, extension='EXTEND').outputs[0]}).outputs
    mb = n.new("ShaderNodeSeparateColor", {0: n.new("ShaderNodeTexImage", {0: muv}, image=IM_B, extension='EXTEND').outputs[0]}).outputs
    pn, wear, rubber = ma[0], ma[1], ma[2]; damp, unev, lines = mb[0], mb[1], mb[2]
    ax = n.m('ABSOLUTE', x)
    pud = n.ss(pn, .545, .575); rim = n.ss(pn, .47, .56)
    def band(v, c, hw, e=.012): return n.ss(n.m('ABSOLUTE', n.m('SUBTRACT', v, c)), hw+e, hw-e)
    cy = n.m('PINGPONG', n.m('ADD', y, 2.2), 5.)                            # 10 m period, dashes 5.4 m
    dash = n.m('MULTIPLY', band(x, 0., .15), n.ss(cy, 2.72, 2.70))
    edge = band(ax, 3.45, .11)
    keys = n.m('MULTIPLY', n.ss(n.m('PINGPONG', n.m('SUBTRACT', ax, .62), .36), .158, .182), n.m('MULTIPLY', n.ss(ax, .60, .62), n.ss(ax, 3.18, 3.16)))
    keys = n.m('MULTIPLY', keys, n.m('MULTIPLY', n.ss(y, 3.0, 3.03), n.ss(y, 13.03, 13.0)))
    aim = n.m('MULTIPLY', band(ax, 1.75, .55), n.m('MULTIPLY', n.ss(y, 34., 34.05), n.ss(y, 42.05, 42.)))
    paint = n.m('MAXIMUM', n.m('MAXIMUM', dash, edge), n.m('MAXIMUM', keys, aim))
    worn = n.ss(n.m('ADD', wear, n.m('MULTIPLY', n.m('SUBTRACT', damp, .5), .5)), .36, .50)
    paintf = n.m('MULTIPLY', n.m('MULTIPLY', paint, worn), n.m('SUBTRACT', 1., n.m('MULTIPLY', rubber, .8)))
    lum = n.new("ShaderNodeRGBToBW", {0: diff}).outputs[0]
    # colour: wet asphalt is dark, chips catch a little light
    base = n.mixc(1., diff, (.34, .37, .42, 1), 'MULTIPLY')
    base = n.mixc(n.m('MULTIPLY', rubber, .8), base, (.005, .005, .0055, 1))
    base = n.mixc(n.m('MULTIPLY', lines, .9), base, (.003, .003, .003, 1))
    base = n.mixc(paintf, base, n.mixc(n.ss(lum, .02, .12), (.36, .37, .37, 1), (.70, .71, .70, 1)))
    base = n.mixc(n.m('MULTIPLY', rim, .5), base, (.004, .0045, .0055, 1))
    # roughness
    r = n.m('ADD', n.m('MULTIPLY', rgh, .16), n.ss(damp, .30, .68, .04, .24))
    r = n.m('ADD', r, n.m('MULTIPLY', n.m('SUBTRACT', 1., near), .05))
    r = n.m('SUBTRACT', r, n.m('MULTIPLY', rubber, .07))
    r = n.m('ADD', r, n.m('MULTIPLY', paintf, .04))
    r = n.mix(pud, r, .03)
    dry = n.m('SUBTRACT', 1., pud)
    nm = n.new("ShaderNodeNormalMap", {0: n.m('MULTIPLY', n.m('MULTIPLY', near, dry), 4.5), 1: nor}, space='TANGENT', uv_map="UV").outputs[0]
    groove = n.m('MULTIPLY', n.ss(n.m('PINGPONG', y, .021), .007, .002), n.m('MULTIPLY', dry, n.ss(d, 9., 2.)))
    hgt = n.m('SUBTRACT', n.m('MULTIPLY', paintf, .0012), n.m('ADD', n.m('MULTIPLY', groove, .0007), n.m('MULTIPLY', lines, .004)))
    hgt = n.m('ADD', hgt, n.m('MULTIPLY', unev, .012))   # gentle unevenness bends the streaks
    bp = n.new("ShaderNodeBump", {"Strength": 1., "Distance": 1., "Height": hgt, "Normal": nm}).outputs[0]
    return principled(n, Base_Color=base, Roughness=r, IOR=1.36, Normal=bp, Specular_IOR_Level=.62)
def grass(n):
    pos = n.new("ShaderNodeNewGeometry").outputs["Position"]
    a = n.noise(n.scale(pos, (.35, 1., 1.)), .42, 3., .6); b = n.noise(pos, 45., 1., .7)
    c = n.mixc(n.m('MULTIPLY', a, b), (.004, .006, .004, 1), (.05, .06, .035, 1))
    bp = n.new("ShaderNodeBump", {"Strength": n.ss(a, .54, .62, .9, .5), "Distance": .06, "Height": b}).outputs[0]
    return principled(n, Base_Color=c, Roughness=n.ss(a, .54, .62, .65, .30), Normal=bp)
def strip(name, xs, ys, mat, dz=0., bumpy=0.):
    v = [(x, y, float(gz(y))+dz+(bumpy*(rng.random()-.5) if bumpy else 0)) for y in ys for x in xs]; nx = len(xs)
    f = [(j*nx+i, j*nx+i+1, (j+1)*nx+i+1, (j+1)*nx+i) for j in range(len(ys)-1) for i in range(nx-1)]
    me = mesh(name, v, f, mat, True); uv = me.uv_layers.new(name="UV")
    co = np.empty(len(me.loops), int); me.loops.foreach_get("vertex_index", co); P = np.array(v)[co][:, :2]*.30
    uv.data.foreach_set("uv", P.astype('f').ravel()); return obj(name, me)
M_ASPH = material("Asphalt", asphalt); M_GRASS = material("Grass", grass)
ys = np.concatenate([np.arange(-20, YEND+6.01, .75)])
strip("Runway", np.linspace(-5.2, 5.2, 9), ys, M_ASPH)
yg = np.concatenate([np.arange(-20, 130, 2.), np.arange(130, 420, 12.)])
strip("Field", np.concatenate([np.arange(-260, -20, 20.), np.linspace(-20, 20, 21), np.arange(40, 261, 20.)]), yg, M_GRASS, -.05)

# ------------------------------------------------------------------ sky
wd = bpy.data.worlds.new("Sky"); S.world = wd; wd.use_nodes = True; wt = wd.node_tree; wt.nodes.clear(); n = N(wt)
eh, ew = 1024, 2048            # equirect painted in numpy: +Y is the sunset side
_el = np.sin((np.arange(eh)+.5)/eh*np.pi-np.pi/2)[:, None].astype('f'); _az = -((np.arange(ew)+.5)/ew*2*np.pi-np.pi)[None]
_dy = np.cos(_az-np.pi/2)
def tile(o): return np.roll(o, 0, 1)
_c = fbm(eh, ew, 60, 16, 6, .55, 21, True)*.65+fbm(eh, ew, 24, 7, 4, .5, 22, True)*.35
_e2 = _el-.024+(_c-.5)*.05
def cramp(x, st):
    p = [q[0] for q in st]; return np.stack([np.interp(x, p, [q[1][k] for q in st]) for k in range(3)], -1)
_amb = cramp(_e2, [(0., (.055, .032, .026)), (.022, (.20, .078, .026)), (.042, (.30, .125, .042)), (.062, (.17, .090, .058)), (.095, (.050, .054, .080)), (.17, (.017, .034, .074)), (.42, (.0065, .0155, .040)), (1., (.0035, .008, .022))])
_blu = cramp(_e2, [(0., (.016, .024, .040)), (.10, (.018, .030, .056)), (.25, (.012, .025, .056)), (1., (.0035, .008, .022))])
_t = np.clip((_dy-.35)/.65, 0, 1); _t = (_t*_t*(3-2*_t))[..., None]
_sky = _blu*(1-_t)+_amb*_t
_k = (nstr(_c, .50, .66)*np.interp(_el, [.02, .06, .4, .8], [.55, .8, .45, .2]))[..., None]; _sky = _sky*(1-_k)+np.array((.0075, .0115, .020))*_k
IM_SKY = npimg("sky", [_sky[..., k] for k in range(3)], flt=True)
env = n.new("ShaderNodeTexEnvironment", image=IM_SKY)
bg = n.new("ShaderNodeBackground", {0: env.outputs[0], 1: 1.0})
wt.links.new(bg.outputs[0], wt.nodes.new("ShaderNodeOutputWorld").inputs[0])

# ------------------------------------------------------------------ runway lights
def lathe(prof, seg=20, cap=True):
    v, f = [], []
    for r, z in prof: v += [(r*math.cos(2*math.pi*i/seg), r*math.sin(2*math.pi*i/seg), z) for i in range(seg)]
    for j in range(len(prof)-1): f += [(j*seg+i, j*seg+(i+1) % seg, (j+1)*seg+(i+1) % seg, (j+1)*seg+i) for i in range(seg)]
    if cap: f += [tuple(range((len(prof)-1)*seg, len(prof)*seg))]
    return v, f
def metal(n):
    p = n.new("ShaderNodeTexCoord").outputs["Object"]; g = n.noise(p, 30., 5., .7)
    z = n.new("ShaderNodeSeparateXYZ", {0: p}).outputs[2]
    yel = n.mixc(n.ss(g, .5, .66), (.55, .24, .025, 1), (.10, .06, .03, 1))
    al = n.mixc(g, (.22, .22, .23, 1), (.5, .5, .5, 1))
    c = n.mixc(n.ss(z, .176, .178), yel, al)
    return principled(n, Base_Color=c, Metallic=n.ss(z, .176, .178), Roughness=n.mix(g, .2, .55))
def glass(n):     # cheap ribbed dome: transparent + fresnel gloss, no refraction noise
    p = n.new("ShaderNodeTexCoord").outputs["Object"]
    w = n.new("ShaderNodeTexWave", {"Vector": p, "Scale": 42.}, bands_direction='Z').outputs[1]
    bp = n.new("ShaderNodeBump", {"Strength": .6, "Distance": .004, "Height": w}).outputs[0]
    fr = n.new("ShaderNodeLayerWeight", {0: .45, "Normal": bp}).outputs["Facing"]
    info = n.new("ShaderNodeObjectInfo").outputs["Color"]
    tr = n.new("ShaderNodeBsdfTransparent", {0: (.95, .9, .8, 1)}).outputs[0]; gl = n.new("ShaderNodeBsdfGlossy", {0: (.9, .9, .9, 1), "Roughness": .06, "Normal": bp}).outputs[0]
    mx = n.new("ShaderNodeMixShader", {0: n.m('ADD', .06, n.m('MULTIPLY', fr, .5)), 1: tr, 2: gl}).outputs[0]
    glow = n.new("ShaderNodeEmission", {0: info, 1: n.m('MULTIPLY', n.m('ADD', .35, w), 5.)}).outputs[0]
    return n.new("ShaderNodeAddShader", {0: mx, 1: glow}).outputs[0]
def core(n):
    info = n.new("ShaderNodeObjectInfo").outputs["Color"]
    return n.new("ShaderNodeEmission", {0: info, 1: 160.}).outputs[0]
def halo(n):
    u = n.new("ShaderNodeTexCoord").outputs["Object"]
    r = n.new("ShaderNodeVectorMath", {0: u}, operation='LENGTH').outputs["Value"]
    g = n.m('POWER', n.m('SUBTRACT', 1., r, clamp=True), 2.)
    c = n.m('DIVIDE', g, n.m('ADD', .02, n.m('MULTIPLY', n.m('MULTIPLY', r, r), 3.)))
    info = n.new("ShaderNodeObjectInfo").outputs["Color"]
    em = n.new("ShaderNodeEmission", {0: info, 1: n.m('MULTIPLY', c, .020)}).outputs[0]
    return n.new("ShaderNodeAddShader", {0: n.new("ShaderNodeBsdfTransparent").outputs[0], 1: em}).outputs[0]
M_MET = material("Fixture", metal); M_GLASS = material("Dome", glass, 0); M_CORE = material("Core", core, 0); M_HALO = material("Halo", halo, 0)
v, f = lathe([(.0, .0), (.13, .0), (.13, .012), (.12, .022), (.045, .026), (.028, .035), (.026, .13), (.034, .135), (.034, .15), (.026, .155), (.03, .177), (.072, .182), (.080, .19), (.080, .216), (.070, .222), (.0, .222)], 28)
ME_MET = mesh("fixture", v, f, M_MET, False)
v, f = lathe([(.064, .222), (.066, .25), (.060, .29), (.046, .318), (.024, .334), (.004, .338)], 28); ME_DOME = mesh("dome", v, f, M_GLASS, True)
v, f = lathe([(.004, .236), (.020, .240), (.022, .272), (.004, .282)], 12); ME_CORE = mesh("core", v, f, M_CORE, True)
ME_HALO = mesh("halo", [(-1, -1, 0), (1, -1, 0), (1, 1, 0), (-1, 1, 0)], [(0, 1, 2, 3)], M_HALO)

cam_d = bpy.data.cameras.new("Cam"); cam = obj("Cam", cam_d); S.camera = cam
def face_cam(o):
    c = o.constraints.new('COPY_ROTATION'); c.target = cam
def level(f, foff):
    """lamp output after switch-off: filament dies fast then lingers red."""
    if f < foff: return 1., 0.
    t = f-foff; return .62*math.exp(-t/1.6)+.38*math.exp(-t/5.5), 1-math.exp(-t/5.)
def lamp(name, x, y, foff=None, k=1.):
    z = gzf(y); parts = []
    m = obj(name+"_m", ME_MET, (x, y, z)); m.rotation_euler = (math.atan(slope(y)), 0, rng.random()*6)
    d_ = obj(name+"_d", ME_DOME, (x, y, z)); d_.rotation_euler = m.rotation_euler; rays(d_, shadow=False, diffuse=False, glossy=False)
    c = obj(name+"_c", ME_CORE, (x, y, z)); rays(c, shadow=False, diffuse=False, glossy=False)
    h = obj(name+"_h", ME_HALO, (x, y, z+.26)); face_cam(h); rays(h, False, False, False, False)
    L = bpy.data.lights.new(name, 'POINT'); L.energy = LE*k; L.color = (1, .64, .30); L.shadow_soft_size = .045
    lo = obj(name+"_l", L, (x, y, z+.30)); lo.visible_camera = False
    dist = max(3, y+3); hs = .35+.0125*dist; h.scale = (hs,)*3
    hk = k*(1.0+dist*.035)
    v_ = rng.uniform(.88, 1.1)
    def setc(l, red):
        g = lerp(AMBER[1], .16, red); b = lerp(AMBER[2], .015, red)
        c.color = (l*v_, g*l*v_, b*l*v_, 1); d_.color = c.color; h.color = (hk*l*v_, hk*g*l*v_, hk*b*l*v_, 1)
        L.energy = LE*k*l*v_; L.color = (1, lerp(.64, .2, red), lerp(.30, .03, red))
    setc(1., 0.)
    if foff is not None:
        for f_ in [0, foff-1]+list(range(foff, foff+34))+[NF]:
            l, r = level(f_, foff); l = 0 if f_ > foff+32 else l
            setc(l, r)
            for o in (c, d_, h): o.keyframe_insert("color", frame=f_)
            L.keyframe_insert("energy", frame=f_); L.keyframe_insert("color", frame=f_)
        for i in (c, d_, h, L): linear(i)
OFF = {NA-1: 49, NA-2: 61, NA-3: 73}      # 3 of 24 rows = 12.5 % of the visible runway (15.5 -> 13.7 months)
for i in range(-NB, NA):
    y = Y0+SP*i; fo = OFF.get(i)
    for sgn in (-1, 1): lamp(f"L{i}_{sgn}", sgn*HW, y, None if fo is None else fo+(1 if sgn > 0 else 0))
    if i >= NA-4:                          # cross bars on the last rows; the bar that stays lit is the new runway end
        for j, x in enumerate((-2.4, -.8, .8, 2.4)): lamp(f"B{i}_{j}", x, y, None if fo is None else fo+2+j, .7)

# ------------------------------------------------------------------ distance: tree line, tower, far lights
def dark(n): return principled(n, Base_Color=(.006, .008, .010, 1), Roughness=.9)
M_DARK = material("Dark", dark, .006)
def far(n):
    info = n.new("ShaderNodeObjectInfo").outputs["Color"]
    return n.new("ShaderNodeEmission", {0: info, 1: 30.}).outputs[0]
M_FAR = material("Far", far, 0)
v, f = [], []; X = np.arange(-260, 261, 1.6); hh = np.convolve(nr.random(len(X)+40), np.ones(9)/9, 'same')[20:20+len(X)]*4+nr.random(len(X))*.9
gap = np.array([1-math.exp(-((x-4)/22)**2)*.75 for x in X])
for x, q, g in zip(X, hh, gap): yb = 210; v += [(x, yb, gzf(yb)-3), (x, yb, gzf(yb)+(q+.8)*g)]
for i in range(len(X)-1): f.append((2*i, 2*i+2, 2*i+3, 2*i+1))
obj("Trees", mesh("Trees", v, f, M_DARK))
def box(name, c, s, mat):
    x, y, z = c; a, b, h = s; v = [(x+i*a/2, y+j*b/2, z+k*h) for k in (0, 1) for j in (-1, 1) for i in (-1, 1)]
    return obj(name, mesh(name, v, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)], mat))
sph = lathe([(.001, -1), (.5, -.86), (.86, -.5), (1, 0), (.86, .5), (.5, .86), (.001, 1)], 10); ME_SPH = mesh("sph", *sph, M_FAR, True)
def glowdot(x, y, z, r, c):
    o = obj("far", ME_SPH, (x, y, z)); o.scale = (r,)*3; o.color = (*c, 1); rays(o, False, False, True, False); return o
gy = 185; tb = gzf(gy)
box("TowerStem", (41, gy, tb-2), (2.2, 2.2, 11.5), M_DARK); box("TowerCab", (41, gy, tb+9.5), (4.4, 4.4, 1.9), M_DARK); box("TowerMast", (41, gy, tb+11.4), (.15, .15, 2.5), M_DARK)
box("Hall", (-62, 190, tb-2), (60, 12, 6.2), M_DARK); box("Hall2", (78, 190, tb-2), (46, 12, 5.2), M_DARK)
for i in range(7): glowdot(39.4+i*.53, gy-2.3, tb+10.5, .20, (.30, .20, .09))
glowdot(41, gy, tb+14, .22, (1, .06, .02))
for i in range(130):
    x = rng.uniform(-150, 160); y = rng.uniform(150, 182)
    if abs(x-3) < 11: continue
    c = rng.choices([(.9, .42, .11), (.8, .55, .28), (.35, .5, .75), (.9, .05, .02)], [6, 3, 2, .5])[0]; q = rng.uniform(.25, 1)
    glowdot(x, y, gzf(y)+rng.uniform(.3, 3.4), rng.uniform(.07, .17), [q*a for a in c])

for i in range(26):          # blue taxiway lights out in the wet grass
    for x, y in ((13.5+.02*i*i, 4+6.2*i), (-17-.03*i*i, 1+7.*i)):
        if y < 150: glowdot(x, y, gzf(y)+.25, .07, (.05, .16, .75))
# ------------------------------------------------------------------ paper plane (refined copy of plane.py: same silhouette and axes)
def paper(n):
    p = n.new("ShaderNodeTexCoord").outputs["Object"]
    fib = n.noise(n.scale(p, (1., .6, 1.)), 260., 1., .7); cr = n.noise(p, 7., 2., .55, .8)
    vo = n.new("ShaderNodeTexVoronoi", {"Vector": p, "Scale": 5.5}, feature='DISTANCE_TO_EDGE').outputs["Distance"]
    soft = n.ss(vo, .0, .05)
    sx = n.new("ShaderNodeSeparateXYZ", {0: p}); x, y, z = sx.outputs
    ax = n.m('ABSOLUTE', x)
    # printed-in fold line across each wing from the nose
    fl = n.m('ABSOLUTE', n.m('SUBTRACT', ax, n.m('MULTIPLY', n.m('SUBTRACT', .5, y), .155))); fold = n.ss(fl, .004, .0005)
    h = n.m('ADD', n.m('MULTIPLY', fib, .0004), n.m('ADD', n.m('MULTIPLY', cr, .009), n.m('MULTIPLY', soft, .0008)))
    h = n.m('SUBTRACT', h, n.m('MULTIPLY', fold, .0016))
    bp = n.new("ShaderNodeBump", {"Strength": .8, "Distance": 1., "Height": h}).outputs[0]
    damp = n.ss(n.m('ADD', z, n.m('MULTIPLY', cr, .05)), -.10, -.135)       # keel soaked up a little rain
    col = n.mixc(n.m('MULTIPLY', fib, .5), (.90, .885, .85, 1), (.80, .785, .75, 1)); col = n.mixc(n.m('MULTIPLY', damp, .55), col, (.42, .40, .37, 1))
    a = principled(n, Base_Color=col, Roughness=n.mix(damp, .55, .25), Normal=bp, Specular_IOR_Level=.4)
    b = n.new("ShaderNodeBsdfTranslucent", {0: (.88, .80, .66, 1), "Normal": bp}).outputs[0]
    return n.new("ShaderNodeMixShader", {0: .30, 1: a, 2: b}).outputs[0]
M_PAPER = material("Paper", paper, 0)
PS = 2.0
def tri_panel(a, b, c, k=14, bend=None):
    a, b, c = map(Vector, (a, b, c)); v, f, id_ = [], [], {}
    for i in range(k+1):
        for j in range(k+1-i):
            u, w = i/k, j/k; p = a*(1-u-w)+b*u+c*w
            if bend: p = p+Vector(bend(p, u, w))
            id_[i, j] = len(v); v.append(p)
    for i in range(k):
        for j in range(k-i):
            f.append((id_[i, j], id_[i+1, j], id_[i, j+1]))
            if j < k-i-1: f.append((id_[i+1, j], id_[i+1, j+1], id_[i, j+1]))
    return v, f
PV, PF = [], []
def addp(vf):
    o = len(PV); PV.extend(vf[0]); PF.extend([tuple(i+o for i in q) for q in vf[1]])
for s in (-1, 1):
    wb = lambda p, u, w, s=s: (0, 0, .020*(abs(p.x)/.31)**2*(.5-p.y)-.007*math.sin(math.pi*min(1, abs(p.x)/.31))*(.5-p.y))
    addp(tri_panel((0, .5, 0), (s*.014, -.5, 0), (s*.31, -.47, .045), 18, wb))
    lay = lambda p, u, w, s=s: tuple(Vector(wb(p, u, w))+Vector((0, 0, -.0032*min(1, (.5-p.y)*4))))
    addp(tri_panel((0, .5, 0), (s*.014, -.485, -.0005), (s*.165, -.44, .023), 12, lay))
    kb = lambda p, u, w, s=s: (s*.004*math.sin(math.pi*u)*math.sin(math.pi*w), 0, 0)
    addp(tri_panel((0, .5, 0), (0, -.5, -.15), (s*.014, -.5, 0), 14, kb))
    addp(tri_panel((s*.0025, .47, -.004), (s*.005, -.46, -.085), (s*.017, -.485, -.002), 10, kb))
me = mesh("PaperPlane", PV, PF, M_PAPER, True)
plane = obj("PaperPlane", me); plane.scale = (PS,)*3; plane.rotation_mode = 'YXZ'
mod = plane.modifiers.new("solid", 'SOLIDIFY'); mod.thickness = .0016; mod.offset = 0
# rain beads
def bead(n):
    return principled(n, Base_Color=(1, 1, 1, 1), Roughness=.02, IOR=1.33, Transmission_Weight=1.)
v, f = [], []; bs = lathe([(1, 0), (.93, .35), (.70, .62), (.38, .78), (.01, .84)], 10)
for i in range(300):
    s = rng.choice((-1, 1)); y = .42-.88*math.sqrt(rng.random()); xm = .31*(.5-y)/.97; x = xm*rng.uniform(.06, .94); r = .0016+.0042*rng.random()**3
    z = .045*(x/.31)+.020*(x/.31)**2*(.5-y)-.007*math.sin(math.pi*min(1, x/.31))*(.5-y)+.0008; o = len(v)
    v += [(s*x+a*r, y+b*r*rng.uniform(.95, 1.05), z+c*r) for a, b, c in bs[0]]; f += [tuple(q+o for q in t) for t in bs[1]]
beads = obj("Beads", mesh("Beads", v, f, material("Bead", bead, 0), True)); beads.parent = plane; rays(beads, shadow=False)

# ------------------------------------------------------------------ motion: pure functions of frame
F0 = 85
def psi(f): return max(0., (f-F0)/(NF-1-F0))
def plane_y(f): return 57*psi(f)**1.95
def plane_state(f):
    t = psi(f); y = plane_y(f); lift = 5.3*sm(.41, 1.08, t)/sm(.41, 1.08, 1.)
    level_ = sm(0, .22, t); br = math.sin(f*.17)*.35+math.sin(f*.41+1)*.2
    pitch = lerp(2.0+br*.3, 3.0, sm(.05, .36, t))+8.*sm(.36, .58, t)-3*sm(.7, 1., t)
    roll = lerp(19+br, 0, level_)+math.sin(f*.33)*1.6*level_*(1-sm(.5, .9, t))+24*sm(.62, 1.0, t)
    yaw = -7*sm(.66, 1., t)
    x = 1.5*sm(.62, 1.05, t)**1.4
    zc = lerp(.315, .33, sm(.05, .36, t))      # keel on the ground, then riding up on it
    return Vector((x, y, gzf(y)+zc+lift)), pitch+math.degrees(math.atan(slope(y)))*(1-sm(.4, .8, t)), roll, yaw
def cam_state(f):
    t = psi(f); a = min(1., f/84.)
    dz = sm(38, 80, f)                     # dolly zoom: pull back and zoom in, plane keeps its size, runway end grows
    X, g0, g1 = (1.30, 4.05-.42*a, 5.9) if not VERT else (.80, 4.95-.42*a, 7.2)
    gap = lerp(g0, g1, dz); X = lerp(X, X*g1/g0*.84, dz); L = 30*lerp(1, g1/g0, dz)
    gap = lerp(gap, 5.55 if not VERT else 6.4, sm(.0, .5, t))
    y = plane_y(f)-gap
    hgt = .33+.24*dz+.10*sm(.05, .3, t)+5.3*sm(.42, 1.10, t)/sm(.42, 1.10, 1.)
    x = lerp(X, .55, sm(.0, .6, t))+.35*sm(.6, 1., t)
    yaw = lerp(lerp(9.0, 6.6, dz) if not VERT else lerp(6.6, 5.6, dz), 0., sm(.0, .55, t))+1.2*sm(.6, 1, t)
    pitch = lerp(lerp(.5, 1.2, dz), -2.6, sm(.3, 1., t)) if not VERT else lerp(5.4, 4.6, sm(.0, .8, t))
    shake = .16*sm(.05, .3, t)*(1-.5*sm(.5, 1, t))
    yaw += shake*(math.sin(f*1.1)+.6*math.sin(f*1.93+2)); pitch += shake*(math.sin(f*1.37+1)+.5*math.sin(f*2.3))
    lens = lerp(L, 27, sm(.0, .5, t))
    if VERT: lens *= lerp(2.25, 1.9, sm(.0, .8, t))
    p = Vector((x, y, gzf(max(y, 0))+hgt)); pd = (plane_state(f)[0]-p).length
    rack = sm(44, 54, f)*(1-sm(80, 92, f)); foc = 1/lerp(1/max(.5, pd-.25), 1/70., rack)
    fst = lerp(2.6, 3.5, sm(.1, .5, t))
    return p, pitch, yaw, lens, foc, fst
cam_d.sensor_width = 36; cam_d.sensor_fit = 'HORIZONTAL'; cam_d.clip_end = 900; cam_d.clip_start = .02
cam_d.dof.use_dof = True; cam_d.dof.aperture_blades = 9; cam_d.dof.aperture_rotation = .3
if VERT: cam_d.shift_y = 0.
cam.rotation_mode = 'XYZ'
for f_ in range(-1, NF+1):
    p, pi_, ro, ya = plane_state(f_); plane.location = p; plane.rotation_euler = (math.radians(pi_), math.radians(ro), math.radians(ya))
    plane.keyframe_insert("location", frame=f_); plane.keyframe_insert("rotation_euler", frame=f_)
    p, pi_, ya, le, fo, fs = cam_state(f_); cam.location = p; cam.rotation_euler = (math.radians(90+pi_), 0, math.radians(ya))
    cam.keyframe_insert("location", frame=f_); cam.keyframe_insert("rotation_euler", frame=f_)
    cam_d.lens = le; cam_d.dof.focus_distance = fo; cam_d.dof.aperture_fstop = fs
    cam_d.keyframe_insert("lens", frame=f_); cam_d.keyframe_insert("dof.focus_distance", frame=f_); cam_d.keyframe_insert("dof.aperture_fstop", frame=f_)
for i in (plane, cam, cam_d): linear(i)

# soft cool key that travels with the plane: an apron floodlight far behind us
K = bpy.data.lights.new("Key", 'SPOT'); K.energy = 3600; K.color = (.62, .78, 1.); K.shadow_soft_size = .9; K.spot_size = math.radians(38); K.spot_blend = 1.
ko = obj("Key", K); ko.rotation_mode = 'QUATERNION'
for f_ in range(-1, NF+1):
    p = plane_state(f_)[0]; o_ = Vector((6.5, -7.5, 6.)); ko.location = p+o_; ko.rotation_quaternion = (-o_).to_track_quat('-Z', 'Y')
    ko.keyframe_insert("location", frame=f_); ko.keyframe_insert("rotation_quaternion", frame=f_)
linear(ko)
# ------------------------------------------------------------------ mist and spray (lit cards, no volumes)
IM_PUFF = npimg("puff", [fbm(1024, 1024, 8, 8, 6, .56, 31, True)]*3)
def mist(n):
    tc = n.new("ShaderNodeTexCoord").outputs["Object"]; inf = n.new("ShaderNodeObjectInfo"); rnd = inf.outputs["Random"]
    r = n.new("ShaderNodeVectorMath", {0: tc}, operation='LENGTH').outputs["Value"]
    off = n.new("ShaderNodeVectorMath", {0: n.scale(tc, (.16, .16, 0)), 1: n.new("ShaderNodeCombineXYZ", {0: n.m('MULTIPLY', rnd, 9.1), 1: n.m('MULTIPLY', rnd, 23.7), 2: 0.}).outputs[0]}, operation='ADD').outputs[0]
    ns = n.new("ShaderNodeTexImage", {0: off}, image=IM_PUFF).outputs[0]
    a = n.m('MULTIPLY', n.ss(r, 1., .1), n.ss(ns, .36, .72))
    a = n.m('MULTIPLY', a, n.m('MULTIPLY', inf.outputs["Alpha"], n.ss(n.new("ShaderNodeCameraData").outputs["View Distance"], 1.5, 4.5)))
    df = n.new("ShaderNodeBsdfDiffuse", {0: (.85, .88, .92, 1)}).outputs[0]; tl = n.new("ShaderNodeBsdfTranslucent", {0: (.85, .88, .92, 1)}).outputs[0]
    b = n.new("ShaderNodeAddShader", {0: df, 1: tl}).outputs[0]
    em = n.new("ShaderNodeEmission", {0: (.030, .042, .066, 1), 1: 1.}).outputs[0]; b = n.new("ShaderNodeAddShader", {0: b, 1: em}).outputs[0]
    return n.new("ShaderNodeMixShader", {0: a, 1: n.new("ShaderNodeBsdfTransparent").outputs[0], 2: b}).outputs[0]
M_MIST = material("Mist", mist, 0)
ME_CARD = mesh("card", [(.98*math.cos(i*math.pi/5), .98*math.sin(i*math.pi/5), 0) for i in range(10)], [tuple(range(10))], M_MIST)
def card(loc, sc, a):
    o = obj("mist", ME_CARD, loc); o.scale = sc; o.color = (1, 1, 1, a); face_cam(o); rays(o, False, False, False, False); return o
for i in range(16):          # still ground mist
    y = 9+i*6.2; x = rng.uniform(-3, 3); o = card((x, y, gzf(y)+.35), (rng.uniform(5, 8), rng.uniform(.7, 1.25), 1), rng.uniform(.10, .20))
    dr = rng.uniform(.25, .6)*rng.choice((-1, 1))
    for f_ in (0, NF): o.location.x = x+dr*f_/30; o.keyframe_insert("location", index=0, frame=f_)
    a0 = o.color[3]
    for f_, q in ((0, 1.), (112, 1.), (136, .25), (NF, .15)): o.color[3] = a0*q; o.keyframe_insert("color", frame=f_)   # thins out as we climb above it
    linear(o)
TL = F0+.40*(NF-1-F0)        # about where the keel leaves the ground
for i in range(46):          # wake
    fb = F0+4+i*1.13; pr = plane_y(fb); sp_ = plane_y(fb+1)-pr; pw = min(1, sp_/.7)
    if fb > TL+16: break
    air = sm(TL, TL+16, fb); side = rng.choice((-1, 1)); vx = side*rng.uniform(.5, 2.0)*(.4+pw); vz = rng.uniform(.15, .75)*(.4+pw); vy = sp_*30*rng.uniform(.10, .28)
    o = card((0, 0, -50), (1, 1, 1), 0); s0 = rng.uniform(.10, .22); amp = (.48+.80*pw)*(1-.75*air)*rng.uniform(.6, 1.1)
    f1 = math.ceil(fb); last = min(NF, f1+36)
    for f_ in [f1-1]+list(range(f1, last+1, 2)):
        t = max(0, (f_-fb)/30); dcy = 1-math.exp(-t*2.6)
        o.location = (side*.06+vx*dcy/2.6, pr-1.5+vy*dcy/2.6, gzf(pr)+.05+vz*dcy/2.6+s0+.12*t); q = s0+(.55+.5*pw)*dcy; o.scale = (q*1.25, q, 1)
        o.color = (1, 1, 1, amp*min(1, t*8)*math.exp(-t*1.9)*sm(36, 20, f_-f1))
        o.keyframe_insert("location", frame=f_); o.keyframe_insert("scale", frame=f_); o.keyframe_insert("color", frame=f_)
    for f_, q in ((0, True), (f1-1, False), (last, True)): o.hide_render = q; o.keyframe_insert("hide_render", frame=f_)
    linear(o)
def drop(n):
    g = n.new("ShaderNodeBsdfGlossy", {0: (.9, .92, .95, 1), "Roughness": .15}).outputs[0]; t = n.new("ShaderNodeBsdfTranslucent", {0: (.9, .9, .9, 1)}).outputs[0]
    return n.new("ShaderNodeMixShader", {0: .6, 1: g, 2: t}).outputs[0]
M_DROP = material("Drop", drop, 0)
oct_v = [(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)]; oct_f = [(0, 2, 4), (2, 1, 4), (1, 3, 4), (3, 0, 4), (2, 0, 5), (1, 2, 5), (3, 1, 5), (0, 3, 5)]
for i in range(48):          # droplets: velocity cloud as a shape key, gravity as object motion
    fb = F0+3+i*.75; pr = plane_y(fb); sp_ = plane_y(fb+1)-pr; pw = min(1, sp_/.6)
    if fb > TL+2: break
    v, f, V = [], [], []
    for k in range(int(20+45*pw)):
        r = .0025+.006*rng.random()**3; o_ = len(v); s = rng.choice((-1, 1)); vel = (s*rng.uniform(.15, 2.0)*(.35+pw), sp_*30*rng.uniform(.05, .45), rng.uniform(.4, 2.4)*(.35+pw))
        p0 = (s*.03, rng.uniform(-.9, .5), .01)
        for a in oct_v: v.append([p0[j]+a[j]*r for j in range(3)]); V.append(vel)
        f += [tuple(q+o_ for q in t) for t in oct_f]
    me = mesh("drops", v, f, M_DROP, True); o = obj("drops", me); o.shape_key_add(name="b"); kb = o.shape_key_add(name="v"); kb.slider_max = 10
    kb.data.foreach_set("co", (np.array(v)+np.array(V)).astype('f').ravel()); rays(o, False, False, False, False); f1 = math.ceil(fb)
    for f_ in [f1-1]+list(range(f1, f1+22)):
        t = max(0, (f_-fb)/30); kb.value = t; o.location = (0, pr, gzf(pr)-4.9*t*t-(0 if f_ >= f1 else 30)); kb.keyframe_insert("value", frame=f_); o.keyframe_insert("location", frame=f_)
        o.hide_render = f_ < f1 or f_ >= f1+21; o.keyframe_insert("hide_render", frame=f_)
    linear(o); linear(me.shape_keys)

# ------------------------------------------------------------------ render
S.render.engine = 'CYCLES'; C = S.cycles
C.samples = A.samples; C.use_adaptive_sampling = True; C.adaptive_threshold = .02; C.adaptive_min_samples = max(8, A.samples//4)
C.use_denoising = True; C.denoiser = 'OPENIMAGEDENOISE'; C.denoising_input_passes = 'RGB_ALBEDO_NORMAL'
try: C.denoising_use_gpu = False
except Exception: pass
C.max_bounces = 6; C.diffuse_bounces = 0; C.glossy_bounces = 2; C.transmission_bounces = 4; C.transparent_max_bounces = 64; C.volume_bounces = 0
C.caustics_reflective = False; C.caustics_refractive = False; C.sample_clamp_indirect = 3.; C.sample_clamp_direct = 0; C.use_light_tree = True; C.blur_glossy = .3
R = S.render; R.resolution_x, R.resolution_y, R.resolution_percentage = W, H, 100; R.use_motion_blur = True; R.motion_blur_shutter = .5; R.use_persistent_data = True
R.image_settings.file_format = 'JPEG'; R.image_settings.quality = 95; R.dither_intensity = 1.3; R.use_file_extension = True
if A.border: R.use_border = True; R.use_crop_to_border = True; R.border_min_x, R.border_max_x, R.border_min_y, R.border_max_y = map(float, A.border.split(','))
if A.threads: R.threads_mode = 'FIXED'; R.threads = A.threads
C.device = 'CPU'
if not A.cpu:
    try:
        pr = bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type = 'METAL'; pr.get_devices()
        g = [d for d in pr.devices if d.type == 'METAL']
        for d in pr.devices: d.use = d.type == 'METAL'
        if g: C.device = 'GPU'
    except Exception as e: print("no METAL, using CPU:", e)
print("device", C.device)
vs = S.view_settings; S.display_settings.display_device = 'sRGB'; vs.view_transform = 'AgX'
for l in ('AgX - Medium High Contrast', 'AgX - High Contrast'):
    try: vs.look = l; break
    except Exception: pass
vs.exposure = .9
def compositor():
    t = bpy.data.node_groups.new("Comp", 'CompositorNodeTree'); S.compositing_node_group = t
    t.interface.new_socket("Image", in_out='OUTPUT', socket_type='NodeSocketColor')
    rl = t.nodes.new('CompositorNodeRLayers'); out = t.nodes.new('NodeGroupOutput'); last = rl.outputs[0]
    def glare(typ, **k):
        nonlocal last
        g = t.nodes.new('CompositorNodeGlare'); g.inputs['Type'].default_value = typ; g.inputs['Quality'].default_value = 'High'
        for a, b in k.items(): g.inputs[a.replace('_', ' ')].default_value = b
        t.links.new(last, g.inputs['Image']); last = g.outputs['Image']
    glare('Bloom', Threshold=1.2, Smoothness=.3, Strength=.35, Size=.55, Maximum=30.)
    t.links.new(last, out.inputs[0]); R.use_compositing = True
R.compositor_device = 'CPU'
try: compositor()
except Exception as e: print("compositor skipped:", e)
if A.save: bpy.ops.wm.save_as_mainfile(filepath=A.save)
if os.environ.get("RWCHECK"):
    from bpy_extras.object_utils import world_to_camera_view as wv
    P = []
    for f_ in range(NF):
        S.frame_set(f_); q = [wv(S, cam, plane.matrix_world @ Vector(c)) for c in ((0, .5, 0), (-.31, -.47, .045), (.31, -.47, .045), (0, -.5, -.15))]
        P.append([min(a.x for a in q), max(a.x for a in q), 1-max(a.y for a in q), 1-min(a.y for a in q), *cam.location, *plane.location])
        if f_ % 8 == 4: print('%.1f' % cam_d.lens, end=' '); print(f_, " ".join("%.2f" % a for a in P[-1]))
    P = np.array(P); d2 = np.abs(np.diff(P, 2, axis=0)); print("max 2nd diff", d2.max(0).round(4), "at", d2.argmax(0)); sys.exit()
for k_ in os.environ.get("RWHIDE", "").split(","):
    for o in (list(COL.objects) if k_ else []):
        if o.name.startswith(k_): COL.objects.unlink(o)
os.makedirs(A.out, exist_ok=True)
frames = [int(q) for q in A.frames.split(",")] if A.frames else range(A.start, A.end+1, A.step)
for f_ in frames:
    p = os.path.join(A.out, "%05d.jpg" % f_)
    if os.path.exists(p) and os.path.getsize(p) > 0: continue
    t0 = time.time(); S.frame_set(f_); R.filepath = p; bpy.ops.render.render(write_still=True); print("frame", f_, "%.1fs" % (time.time()-t0), flush=True)
