"""FundaOS film v4 - SKY world. Shots: open (1-120), final (1-270).
Blender -b --factory-startup -P scene.py -- --shot open --out DIR --w 1920 --h 1080 --samples 256 --start 1 --end 120 [--vertical]
The cloudscape is a true volume render (bake/cloud.c, ray marched offline with full parallax, sun shadows and multiple scattering)
stored as scene-linear log plates; this script renders the paper plane in Cycles inside that light, puts mist, sun and glare in
front of it with the depth-correct front layer, and applies the film tone curve. choreo() is shared with the baker."""
import sys, os, math, argparse
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
LEN = {"open": 120, "final": 270}
LOGMIN, LOGR = -9.0, 14.0                       # plate = (log2(x + 2^LOGMIN) - LOGMIN) / LOGR

# ------------------------------------------------------------------ choreography (pure function of the frame)
def ss(a, b, x):
    x = min(1.0, max(0.0, (x - a) / (b - a))); return x * x * x * (x * (6 * x - 15) + 10)
def mix(a, b, k): return a + (b - a) * k
def pw(keys, x):
    """monotone cubic (PCHIP) through (frame, value) keys: no overshoot, continuous velocity"""
    X = [k[0] for k in keys]; Y = [k[1] for k in keys]; n = len(X)
    if x <= X[0]: return Y[0]
    if x >= X[-1]: return Y[-1]
    h = [X[i+1]-X[i] for i in range(n-1)]; d = [(Y[i+1]-Y[i])/h[i] for i in range(n-1)]; m = [0.0]*n
    for i in range(1, n-1):
        if d[i-1]*d[i] > 0:
            w1 = 2*h[i]+h[i-1]; w2 = h[i]+2*h[i-1]; m[i] = (w1+w2)/(w1/d[i-1]+w2/d[i])
    i = max(j for j in range(n-1) if X[j] <= x); t = (x-X[i])/h[i]
    return ((1+2*t)*(1-t)**2*Y[i] + t*(1-t)**2*h[i]*m[i] + t*t*(3-2*t)*Y[i+1] + t*t*(t-1)*h[i]*m[i+1])
def basis(yaw, pitch, roll=0.0):
    y, p, r = (math.radians(a) for a in (yaw, pitch, roll))
    f = np.array([math.sin(y)*math.cos(p), math.cos(y)*math.cos(p), math.sin(p)]); R = np.array([math.cos(y), -math.sin(y), 0.0]); U = np.cross(R, f)
    return R*math.cos(r)+U*math.sin(r), U*math.cos(r)-R*math.sin(r), f          # right, up, forward

POS = {"open": (2789.0, 4120.0), "final": (6405.0, 2680.0)}
def choreo(shot, f, vertical=False):
    """camera (pos, yaw, pitch, roll, vfov), plane (pos, yaw, pitch, roll) and sun elevation at (fractional) frame f"""
    s = (f-1)/30.0; asp = 9/16 if vertical else 16/9; x0, y0 = POS[shot]
    if shot == "open":
        c = dict(pos=np.array([x0+2.0*s, y0+26.0*s, 128.0+1.0*s]), yaw=1.5-0.6*s, pitch=6.2, roll=0.5-0.25*s, vfov=54.0 if vertical else 42.0, sunel=1.1)
        k = (f-1)/119.0; e = 0.62*k+0.38*ss(-.25, 1.25, k)
        u = mix(-0.80, 0.50, e); v = mix(-0.66, -0.13, e**1.25)+0.012*math.sin(s*2.1); d = mix(4.6, 6.4, e)
        if vertical: u = mix(-0.95, 0.55, e); v = mix(-0.52, -0.16, e**1.25)+0.008*math.sin(s*2.1); d = mix(5.6, 7.6, e)
        p = dict(yaw=c["yaw"]+mix(52, 34, e)+2*math.sin(s*1.3), pitch=mix(3, 6, e)+2.0*math.sin(s*1.9+1), roll=mix(-34, -20, e)+4*math.sin(s*1.6))
    else:
        el = pw([(1, -1.6), (26, -0.9), (44, 0.35), (75, 1.3), (130, 2.7), (185, 4.3), (212, 4.8), (270, 4.8)], f)
        z = pw([(1, -26.0), (13, 4.0), (27, 52.0), (48, 92.0), (80, 104.0), (160, 104.0), (270, 118.0)], f)
        yy = pw([(1, 0.0), (30, 62.0), (60, 108.0), (120, 182.0), (200, 270.0), (270, 338.0)], f)
        k = ss(60, 208, f)
        yaw = mix(pw([(1, -16.0), (45, -13.0), (120, -7.0), (208, 0.0)], f), 0.0, k)
        pit = mix(pw([(1, 9.0), (24, 3.0), (50, -6.5), (90, -5.5), (208, 4.0)], f), el, k)
        vf0 = 58.0 if vertical else 46.0
        c = dict(pos=np.array([x0+6*math.sin(s*.35), y0+yy, z]), yaw=yaw, pitch=pit, roll=pw([(1, -4.0), (40, 3.0), (110, -1.2), (200, 0.0)], f), vfov=pw([(1, vf0), (60, vf0), (212, 24.0), (270, 24.0)], f), sunel=el)
        d = math.exp(pw([(1, math.log(2.6)), (40, math.log(3.3)), (95, math.log(3.5)), (145, math.log(6.0)), (188, math.log(14)), (215, math.log(36)), (238, math.log(190)), (270, math.log(700))], f))
        # screen position, blending into the sun's own screen position
        R, U, F = basis(c["yaw"], c["pitch"], c["roll"]); sd = np.array([0, math.cos(math.radians(el)), math.sin(math.radians(el))])
        tv = math.tan(math.radians(c["vfov"])/2); su = sd@R/(sd@F)/tv/asp; sv = sd@U/(sd@F)/tv
        u = pw([(1, 0.12), (30, -0.04), (95, -0.34), (145, -0.20), (190, 0.0), (232, 0.0)], f); v = pw([(1, -0.55), (22, -0.14), (45, 0.05), (90, 0.19), (120, 0.28), (150, 0.20), (232, 0.0)], f)
        u += 0.02*math.sin(s*1.7)*(1-ss(120, 200, f)); q = ss(125, 222, f); u = mix(u, su, q); v = mix(v, sv, q)
        p = dict(yaw=c["yaw"]*(1-ss(60, 200, f))+pw([(1, 8.0), (40, -7.0), (95, 9.0), (150, -4.0), (210, 0.0)], f), pitch=pw([(1, 36.0), (22, 32.0), (50, 15.0), (90, 13.0), (150, 15.0), (205, 27.0)], f),
                 roll=pw([(1, -24.0), (26, 14.0), (62, -24.0), (108, 26.0), (155, -14.0), (200, 3.0), (235, 0.0)], f))
    R, U, F = basis(c["yaw"], c["pitch"], c["roll"]); tv = math.tan(math.radians(c["vfov"])/2)
    r = F+u*tv*asp*R+v*tv*U; p["pos"] = c["pos"]+r/np.linalg.norm(r)*d; p["dist"] = d; c["plane"] = p; return c

# ------------------------------------------------------------------ film tone curve (invertible; linear -> sRGB display)
INSET =np.array([[.92,.05,.03],[.04,.92,.04],[.01,.03,.96]], np.float32)
def tone(x):
    x = np.maximum(x@INSET.T, 0); y = np.clip((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14), 0, 1)
    return np.where(y < .0031308, 12.92*y, 1.055*np.power(np.maximum(y, 1e-9), 1/2.4)-.055)


# ------------------------------------------------------------------ Blender
def nd(t, kind, inp=None, **kw):
    n = t.nodes.new(kind)
    for k, v in kw.items(): setattr(n, k, v)
    for k, v in (inp or {}).items():
        s = n.inputs[k]
        if hasattr(v, "is_output"): t.links.new(v, s)
        else: s.default_value = v
    return n
def mth(t, op, a, b=0.0, clamp=False): return nd(t, "ShaderNodeMath", {0: a, 1: b}, operation=op, use_clamp=clamp).outputs[0]
def cmix(t, fac, a, b):
    n = nd(t, "ShaderNodeMix", {0: fac, 6: a, 7: b}, data_type="RGBA"); return n.outputs[2]
def build_plane(bpy):
    """same silhouette, axes and scale as plane.py; wings subdivided so the paper can flex a little"""
    import bmesh
    v = [(0,.5,0),(0,-.5,-.15),(-.014,-.5,0),(-.31,-.47,.045),(.014,-.5,0),(.31,-.47,.045)]; f = [(0,2,1),(0,3,2),(0,1,4),(0,4,5)]
    me = bpy.data.meshes.new("PaperPlane"); me.from_pydata(v, [], f); bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=14, use_grid_fill=True)
    for w in bm.verts:
        x, y, z = w.co
        if z >= -1e-4 and abs(x) > .0145:
            tail = max(0, .5-y); w.co.z += .09*x*x*tail + .002*math.sin(19*x+7*y)*tail
        elif z < -1e-4: w.co.x += .003*math.sin(9*y)*(-z/.15)
    bm.to_mesh(me); bm.free()
    for p in me.polygons: p.use_smooth = False
    ob = bpy.data.objects.new("PaperPlane", me); bpy.context.collection.objects.link(ob)
    m = ob.modifiers.new("solid", "SOLIDIFY"); m.thickness = .0016
    return ob
def main():
    import bpy, time
    from mathutils import Matrix
    ap = argparse.ArgumentParser(); A = ap.add_argument
    A("--shot", choices=list(LEN), default="open"); A("--out", default="out"); A("--w", type=int, default=1920); A("--h", type=int, default=1080)
    A("--samples", type=int, default=256); A("--start", type=int, default=1); A("--end", type=int, default=0); A("--step", type=int, default=1)
    A("--vertical", action="store_true"); A("--threads", type=int, default=0); A("--grain", type=float, default=1.0)
    a = ap.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else sys.argv[1:])
    if a.vertical and a.w > a.h: a.w, a.h = a.h, a.w
    end = a.end or LEN[a.shot]; tag = a.shot+("_v" if a.vertical else ""); out = os.path.abspath(a.out); os.makedirs(out, exist_ok=True)
    N = LEN[a.shot]; Z = np.load(os.path.join(HERE, "assets", tag+".npz")); front = np.cumsum(Z["front"].astype(np.int32), axis=2).astype(np.float32)/4095.0; LT = Z["light"]
    front[..., :3] = np.exp2(front[..., :3]*LOGR+LOGMIN)-2**LOGMIN
    bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; sc.render.engine = "CYCLES"; cy = sc.cycles
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = a.w, a.h, 100; sc.render.fps = 30
    if a.threads: sc.render.threads_mode = "FIXED"; sc.render.threads = a.threads
    try:
        pr = bpy.context.preferences.addons["cycles"].preferences; pr.compute_device_type = "METAL"; pr.get_devices()
        for d in pr.devices: d.use = d.type == "METAL"
        if any(d.use for d in pr.devices): cy.device = "GPU"
    except Exception as e: print("CPU render:", e)
    cy.samples = a.samples; cy.use_adaptive_sampling = True; cy.adaptive_threshold = .008; cy.adaptive_min_samples = 16; cy.use_denoising = False
    cy.pixel_filter_type = "BOX"; cy.filter_width = 1.0; cy.max_bounces = 4; cy.sample_clamp_indirect = 4
    sc.render.use_motion_blur = True; sc.render.motion_blur_shutter = .5
    sc.view_settings.view_transform = "Raw" if "Raw" in [i.identifier for i in sc.view_settings.bl_rna.properties["view_transform"].enum_items] else "Standard"
    o0 = np.array([*POS[a.shot], 0.0])
    # world: camera rays see the cloud plate, everything else a soft dome with the same light
    w = bpy.data.worlds.new("W"); sc.world = w; w.use_nodes = True; t = w.node_tree; t.nodes.clear()
    try: w.cycles.sampling_method = "NONE"
    except Exception: pass
    img = bpy.data.images.load(os.path.join(HERE, "assets", tag+".mov")); img.colorspace_settings.name = "Non-Color"
    tc = nd(t, "ShaderNodeTexCoord"); it = nd(t, "ShaderNodeTexImage", {"Vector": tc.outputs["Window"]}); it.image = img
    it.interpolation = "Closest" if tuple(img.size) == (a.w, a.h) else "Linear"; it.extension = "EXTEND"
    iu = it.image_user; iu.frame_duration = N; iu.frame_start = 1; iu.frame_offset = 0; iu.use_auto_refresh = True
    sp = nd(t, "ShaderNodeSeparateColor", {0: it.outputs[0]})
    ch = [mth(t, "SUBTRACT", mth(t, "POWER", 2.0, mth(t, "ADD", mth(t, "MULTIPLY", sp.outputs[i], LOGR), LOGMIN)), 2**LOGMIN) for i in range(3)]
    plate = nd(t, "ShaderNodeCombineColor", {0: ch[0], 1: ch[1], 2: ch[2]}).outputs[0]
    sx = nd(t, "ShaderNodeSeparateXYZ", {0: tc.outputs["Generated"]}); rgb = [nd(t, "ShaderNodeRGB") for _ in range(4)]   # up, sun side, back side, below
    side = mth(t, "POWER", mth(t, "ADD", mth(t, "MULTIPLY", sx.outputs[1], .5), .5, True), 4.0)
    hor = cmix(t, side, rgb[2].outputs[0], rgb[1].outputs[0])
    upk = nd(t, "ShaderNodeMapRange", {0: sx.outputs[2], 1: 0.0, 2: .65}, interpolation_type="SMOOTHSTEP").outputs[0]; dk = nd(t, "ShaderNodeMapRange", {0: sx.outputs[2], 1: -.25, 2: .02}, interpolation_type="SMOOTHSTEP").outputs[0]
    dome = cmix(t, dk, rgb[3].outputs[0], cmix(t, upk, hor, rgb[0].outputs[0]))
    lp = nd(t, "ShaderNodeLightPath"); bg = nd(t, "ShaderNodeBackground", {0: cmix(t, lp.outputs[0], dome, plate), 1: 1.0}); t.links.new(bg.outputs[0], nd(t, "ShaderNodeOutputWorld").inputs[0])
    # front layer image: mist and glare between lens and plane, alpha = transmittance
    fh, fw = front.shape[1:3]; fi = bpy.data.images.new("front", fw, fh, alpha=True, float_buffer=True); fi.colorspace_settings.name = "Non-Color"; fi.alpha_mode = "CHANNEL_PACKED"
    # paper
    pl = build_plane(bpy); m = bpy.data.materials.new("Paper"); m.use_nodes = True; t = m.node_tree; t.nodes.clear(); pl.data.materials.append(m)
    tc = nd(t, "ShaderNodeTexCoord"); ob = tc.outputs["Object"]
    fib = nd(t, "ShaderNodeTexNoise", {"Vector": ob, "Scale": 55.0, "Detail": 6.0, "Roughness": .7}).outputs[0]; crk = nd(t, "ShaderNodeTexNoise", {"Vector": ob, "Scale": 5.0, "Detail": 3.0}).outputs[0]
    sxx = nd(t, "ShaderNodeSeparateXYZ", {0: ob}); ax = mth(t, "ABSOLUTE", sxx.outputs[0]); ln = mth(t, "ADD", mth(t, "MULTIPLY", mth(t, "SUBTRACT", .5, sxx.outputs[1]), .155), .002)
    cr = mth(t, "ABSOLUTE", mth(t, "SUBTRACT", ax, ln)); crease = mth(t, "SUBTRACT", 1.0, mth(t, "DIVIDE", cr, .0035, True), True)
    hgt = mth(t, "ADD", mth(t, "ADD", mth(t, "MULTIPLY", fib, .00002), mth(t, "MULTIPLY", crk, .012)), mth(t, "MULTIPLY", crease, -.0022))
    bmp = nd(t, "ShaderNodeBump", {"Height": hgt, "Distance": 1.0, "Strength": .55}).outputs[0]
    base = cmix(t, mth(t, "MULTIPLY", crease, .35), (.90, .885, .85, 1), (.70, .68, .64, 1)); trc = cmix(t, mth(t, "MULTIPLY", fib, .8), (.97, .88, .72, 1), (.88, .77, .60, 1))
    pb = nd(t, "ShaderNodeBsdfPrincipled", {"Base Color": base, "Roughness": .55, "Normal": bmp, "Specular IOR Level": .35}); tr = nd(t, "ShaderNodeBsdfTranslucent", {"Color": trc, "Normal": bmp})
    paper = nd(t, "ShaderNodeMixShader", {0: .46, 1: pb.outputs[0], 2: tr.outputs[0]}).outputs[0]
    ft = nd(t, "ShaderNodeTexImage", {"Vector": tc.outputs["Window"]}); ft.image = fi; ft.interpolation = "Cubic"; ft.extension = "EXTEND"
    ho = nd(t, "ShaderNodeEmission", {0: (0, 0, 0, 1), 1: 0.0}); fr = nd(t, "ShaderNodeMixShader", {0: ft.outputs[1], 1: ho.outputs[0], 2: paper}); ad = nd(t, "ShaderNodeAddShader", {0: fr.outputs[0], 1: nd(t, "ShaderNodeEmission", {0: ft.outputs[0], 1: 1.0}).outputs[0]})
    lp = nd(t, "ShaderNodeLightPath"); surf = nd(t, "ShaderNodeMixShader", {0: lp.outputs[0], 1: paper, 2: ad.outputs[0]}); vis = nd(t, "ShaderNodeValue"); fin = nd(t, "ShaderNodeMixShader", {0: vis.outputs[0], 1: nd(t, "ShaderNodeBsdfTransparent").outputs[0], 2: surf.outputs[0]}); t.links.new(fin.outputs[0], nd(t, "ShaderNodeOutputMaterial").inputs[0])
    # sun, camera, motion
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN")); sc.collection.objects.link(sun); sun.data.angle = math.radians(2.2); sun.rotation_mode = "QUATERNION"
    cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam")); sc.collection.objects.link(cam); sc.camera = cam; cam.data.sensor_fit = "VERTICAL"; cam.data.clip_start = .05; cam.data.clip_end = 5000
    cam.rotation_mode = pl.rotation_mode = "QUATERNION"
    def pose(ob, pos, R, U, F, f, prev, isc):
        M = Matrix((R, U, -F)).transposed() if isc else Matrix((R, F, U)).transposed()
        q = M.to_quaternion()
        if prev is not None and q.dot(prev) < 0: q.negate()
        ob.location = pos-o0; ob.rotation_quaternion = q; ob.keyframe_insert("location", frame=f); ob.keyframe_insert("rotation_quaternion", frame=f); return q
    bpy.context.preferences.edit.keyframe_new_interpolation_type = "LINEAR"; q1 = q2 = None
    for f in range(a.start-1, end+2):
        c = choreo(a.shot, f, a.vertical); p = c["plane"]; q1 = pose(cam, c["pos"], *basis(c["yaw"], c["pitch"], c["roll"]), f, q1, True); q2 = pose(pl, p["pos"], *basis(p["yaw"], p["pitch"], p["roll"]), f, q2, False)
        cam.data.angle = math.radians(c["vfov"]); cam.data.keyframe_insert("lens", frame=f)
    from mathutils import Vector
    sc.render.image_settings.file_format = "OPEN_EXR"; sc.render.image_settings.color_mode = "RGB"; sc.render.image_settings.color_depth = "16"; sc.render.use_file_extension = False
    for f in range(a.start, end+1, a.step):
        dst = os.path.join(out, "%05d.jpg" % f)
        if os.path.exists(dst): continue
        t0 = time.time(); sc.frame_set(f); L = LT[f-1]; c = choreo(a.shot, f, a.vertical); e = math.radians(c["sunel"])
        s = max(float(L[0].max()), 1e-6); sun.data.energy = s*(3.2 if a.shot == 'open' else mix(4.2, .55, ss(168, 200, f))); sun.data.color = [float(x)/s for x in L[0]]; e += math.radians(24*ss(-1.0, 1.5, c['sunel'])); sun.rotation_quaternion = Vector((0, math.cos(e), math.sin(e))).to_track_quat("Z", "Y")
        for k in range(4): rgb[k].outputs[0].default_value = (*(float(x)*(2.7 if a.shot == 'open' else mix(1.5, .45, ss(168, 200, f))) for x in L[k+1]), 1)
        vis.outputs[0].default_value = 1.0 if a.shot == 'open' else .06+.94*ss(4, 27, f)-ss(229, 238, f)   # the paper lifts out of the mist
        F = front[f-1][::-1]
        fi.pixels.foreach_set(F.ravel()); fi.update()
        tmp = os.path.join(out, "_tmp_%05d_%d.exr" % (f, os.getpid())); sc.render.filepath = tmp; bpy.ops.render.render(write_still=True)
        im = bpy.data.images.load(tmp); im.colorspace_settings.name = im.colorspace_settings.name; px = np.empty(a.w*a.h*4, np.float32); im.pixels.foreach_get(px); bpy.data.images.remove(im); os.remove(tmp)
        x = px.reshape(a.h, a.w, 4)[..., :3]
        if f == a.start:   # guards against a codec or colour-management difference between Blender builds
            r = np.exp2(Z["ref"][f-1]*LOGR+LOGMIN)-2**LOGMIN; g = x[a.h-1-a.h//4, a.w//4]; print("plate check: expected", r, "got", g, "OK" if np.all(np.abs(np.log2((g+.002)/(r+.002))) < .25) else "MISMATCH", flush=True)
        d = tone(x)
        rng = np.random.default_rng(f*7919); g = rng.standard_normal((a.h, a.w), np.float32); g = (g+.5*(np.roll(g, 1, 0)+np.roll(g, 1, 1)))/1.22   # fine grain, also dithers the sky
        d = np.clip(d+(g*(.0052*a.grain)*(1-.55*d.mean(-1)))[..., None], 0, 1)
        o = np.ones((a.h, a.w, 4), np.float32); o[..., :3] = d; j = bpy.data.images.new("o", a.w, a.h); j.pixels.foreach_set(o.ravel()); j.file_format = "JPEG"; j.filepath_raw = dst+".part"; j.save(quality=95); bpy.data.images.remove(j); os.replace(dst+".part", dst)
        print("frame %d %.1fs" % (f, time.time()-t0), flush=True)
if __name__ == "__main__": main()
