"""FOLD: the email card folds itself into the paper plane and flies away. 90 frames, 30 fps.
Blender -b --factory-startup -P scene.py -- --out DIR --w 1920 --h 1080 --samples 48 --start 0 --end 89 [--vertical] [--alpha]
Everything is a pure function of the frame number.

Fold model: every crease of the dart is a ray from the nose N (top centre of the sheet), so the paper is always a set of rigid
sectors joined by very narrow cones. A cone is developable: the sheet never stretches. Each fold is a bend map applied in
order (corner, long edge, wing, half) to the result of the one before, so folds go through all layers of paper below them.
"""
import bpy, sys, os, math, argparse, tempfile
import numpy as np
HERE=os.path.dirname(os.path.abspath(__file__))
ap=argparse.ArgumentParser(); A=ap.add_argument
A("--out",default=os.path.join(HERE,"out")); A("--w",type=int); A("--h",type=int)
A("--samples",type=int,default=48); A("--start",type=int,default=0); A("--end",type=int,default=89); A("--step",type=int,default=1)
A("--vertical",action="store_true"); A("--alpha",action="store_true",help="write %%05d.png RGBA (straight alpha, shadow included)")
A("--card",default=os.path.join(HERE,"card.png")); A("--frac",type=float,help="card width / frame width at frame 0")
A("--threads",type=int,default=0); A("--cpu",action="store_true"); A("--force",action="store_true")
a=ap.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else sys.argv[1:] if not bpy.app.binary_path else [])
W=a.w or (1080 if a.vertical else 1920); H=a.h or (1920 if a.vertical else 1080)
FRAC=a.frac or (.78 if a.vertical else .52)
BG=np.array([0xFC,0xFC,0xFB])/255.; LAST=86            # from this frame on the picture is empty

# ---------------------------------------------------------------- helpers
def ss(x): x=np.clip(x,0,1); return x*x*x*(x*(6*x-15)+10)
def ease(f,s,e,k=1.0): return float(ss((f-s)/(e-s)))
def snap(f,s,e):                                         # quick start, soft landing, tiny over-press
    x=min(max((f-s)/(e-s),0.),1.); return float(ss(x**.82))
def bump(f,s,e): x=min(max((f-s)/(e-s),0.),1.); return math.sin(math.pi*x)**2
def nrm(v): v=np.asarray(v,float); return v/np.linalg.norm(v)
D=math.radians
# ---------------------------------------------------------------- fold geometry (sheet 1.30 x 1.00, nose at (0,1))
HW=.65; KA,BE,AL=8.2,27.0,45.3                           # keel, wing edge and corner crease, degrees from the centre line
BW=dict(h=.5,k=.9,b=2.8,a=.9)                            # angular width of each crease
TH=.0024
def bearings():
    g=[np.linspace(0,90,61)]
    for c,w in ((KA,BW["k"]),(BE,BW["b"]),(AL,BW["a"]),(2*AL-BE,BW["b"]),(2*AL-KA,BW["k"]),(0,BW["h"])):
        g.append(np.linspace(c-w/2,c+w/2,11))
    cr=math.degrees(math.atan2(HW,1)); g+= [np.linspace(cr-1.4,cr+1.4,29),np.linspace(88,90,17)]
    g=np.unique(np.round(np.concatenate(g),4)); return g[(g>=0)&(g<=90)]
PHI=bearings(); TR=np.array([0,.03,.08,.16,.28,.42,.58,.74,.88,.97,1.])
def outline(phi,rad,spike,taper):
    """distance from the nose to the edge of the sheet along each bearing, with rounded corners"""
    p=np.radians(phi); s,c=np.sin(p),np.maximum(np.cos(p),1e-9); s=np.maximum(s,1e-9)
    R=np.minimum(1/c,HW/s)
    if rad>1e-5:
        for cx,cy,top in ((HW-rad,1-rad,0),(HW-rad,rad,1)):  # centre as (x, distance below the nose)
            b=cx*s+cy*c; disc=b*b-(cx*cx+cy*cy-rad*rad)
            x=b+np.sqrt(np.maximum(disc,0)); X,Y=R*s,R*c
            corner=(X>HW-rad)&((Y>1-rad) if top==0 else (Y<rad))&(disc>0); R=np.where(corner,x,R)
    # trailing edge: where the folded long edges would stick out behind the tail they are tucked away while hidden
    q=np.where(phi>BE,2*BE-phi,phi); lim=1/np.cos(np.radians(np.maximum(q,0)))
    u=np.clip((q-KA)/(BE-KA),0,1); lim=lim*(1-taper*.082*u)
    m=(phi<=BE)&(taper>0); R=np.where(m,np.minimum(R,lim),R)
    m=(phi>BE)&(phi<AL); return np.where(m,R+(np.minimum(R,lim)-R)*spike,R)
def bend(P,c,w,ang,curl=0.,cw=20.):
    """rotate everything beyond bearing c by ang (deg, + is toward the viewer) about the ray, over a cone w wide;
    curl is an extra, very wide and soft bend of the flap that follows"""
    if abs(ang)<1e-6 and abs(curl)<1e-6: return P
    lo=max(c-w/2,0.); g=np.unique(np.concatenate([np.linspace(lo,c+w/2,25),np.linspace(c+w/2,c+w/2+cw,25)]))
    ac=ang*np.clip((g-lo)/(c+w/2-lo),0,1)+curl*ss((g-c-w/2)/cw)
    M=[np.eye(3)]
    for i in range(1,len(g)):
        p=D((g[i]+g[i-1])/2); u=(math.sin(p),-math.cos(p),0.); t=D(ac[i]-ac[i-1]); x,y,z=u; K=np.array([[0,-z,y],[z,0,-x],[-y,x,0]])
        M.append(M[-1]@(np.eye(3)+math.sin(t)*K+(1-math.cos(t))*K@K))
    M=np.array(M); psi=np.degrees(np.arctan2(P[...,0],-P[...,1])); psi=np.where(P[...,0]**2+P[...,1]**2<1e-14,0,psi)
    psi=np.where(psi<-90,psi+360,psi); j=np.clip(np.searchsorted(g,psi)-1,0,len(g)-2)
    f=np.clip((psi-g[j])/(g[j+1]-g[j]),0,1)[...,None]
    return np.einsum("...ij,...j",M[j],P)*(1-f)+np.einsum("...ij,...j",M[j+1],P)*f

def angles(f,side):
    """fold angles in degrees for one half of the sheet; side 0 = right, 1 = left (about two frames later)"""
    o=2.2*side
    crease=33*bump(f,2.0,14.0)+3*ease(f,8,14)*(1-ease(f,26,36))
    corner=snap(f,8.5+o,18+o); edge=snap(f,18.+o,27.8+o); half=snap(f,28.,37.5); wing=snap(f,35.2+o*.5,45+o*.5)
    ring=math.exp(-max(f-45.5,0)*.33)*math.sin(max(f-45.5,0)*1.15)*5.0      # wings spring once and settle
    flap=1.7*math.sin(f*.55)*ease(f,50,56)
    th=crease+86.5*half; tk=-(86.5-7.5)*wing
    return dict(h=th+0*ring,k=tk+ring+flap,b=178.6*edge,a=179.2*corner,
        cb=-34*bump(f,18.+o,27.8+o),ca=-40*bump(f,8.5+o,18+o),ck=26*bump(f,35.2+o*.5,45+o*.5)-3.5*wing,ch=-20*bump(f,28.,37.5)-10*bump(f,2,14))
def half_sheet(f,side,z=0.):
    rad=.0182*(1-ease(f,4,13)); R=outline(PHI,rad,ease(f,22,27.5+2.2*side),ease(f,30,43))
    p=np.radians(PHI)[:,None]; r=R[:,None]*TR[None,:]
    P=np.stack([r*np.sin(p),-r*np.cos(p),np.zeros_like(r)],-1); uv=np.stack([.5+(1-2*side)*P[...,0]/(2*HW),1+P[...,1]],-1)
    t=TH*np.clip(r/.42,.12,1)
    if z: P[...,2]=z*t/2*(1 if z>0 else 1)
    g=angles(f,side)
    P=bend(P,AL,BW["a"],g["a"],g["ca"],40); P=bend(P,BE,BW["b"],g["b"],g["cb"],16)
    P=bend(P,KA,BW["k"],g["k"],g["ck"],17); P=bend(P,0,BW["h"],g["h"]*1.,g["ch"],24)
    if side: P=P*np.array([-1,1,1])
    return P,uv
# ---------------------------------------------------------------- flight and camera
def look(eye,tgt,up=(0,1,0)):
    z=nrm(np.subtract(eye,tgt)); x=nrm(np.cross(up,z)); return np.stack([x,np.cross(z,x),z],1)
LENS=62.; DIST=2*HW/FRAC*LENS/36.
def camera(f):
    e=ease(f,1,52); e2=ease(f,20,90); tilt=D(37*e+3*e2); az=D(-21*e-4*e2)
    d=np.array([math.sin(az),-math.sin(tilt)*math.cos(az),math.cos(tilt)*math.cos(az)])
    t=np.array([0,.015*e,lift(min(f,50))]); dist=DIST*(1-.17*e+.05*ease(f,48,74))
    R=look(t+d*dist,t); return t+d*dist,R
def lift(f): return .10+.12*ease(f,3,22)+.24*ease(f,26,50)
CR=camera(60)[1]; RT,UPV,TW=CR[:,0],CR[:,1],CR[:,2]       # camera right / up / toward camera
def frame_from(nose,up):
    n=nrm(nose); x=nrm(np.cross(n,up)); return np.stack([x,n,np.cross(x,n)],1)
def slerpM(A0,B0,t):
    Q=A0.T@B0; an=math.acos(min(max((np.trace(Q)-1)/2,-1),1))
    if an<1e-6: return A0
    k=np.array([Q[2,1]-Q[1,2],Q[0,2]-Q[2,0],Q[1,0]-Q[0,1]])/(2*math.sin(an)); K=np.array([[0,-k[2],k[1]],[k[2],0,-k[0]],[-k[1],k[0],0]])
    q=an*t; return A0@(np.eye(3)+math.sin(q)*K+(1-math.cos(q))*K@K)
O0=np.eye(3)
O1=frame_from(RT*.62+UPV*.62-TW*.25,TW*.75-RT*.10+UPV*.62)        # turning, banked into the turn
O2=frame_from(RT*.80+UPV*.42+TW*.42,UPV*.78+TW*.50-RT*.35)        # dart
def rx(d): c,s=math.cos(D(d)),math.sin(D(d)); return np.array([[1,0,0],[0,c,-s],[0,s,c]])
def ry(d): c,s=math.cos(D(d)),math.sin(D(d)); return np.array([[c,0,s],[0,1,0],[-s,0,c]])
def body(f):
    """rigid pose of the paper: rotation, translation, pivot (sheet space, nose at origin)"""
    pv=np.array([0,-.5,.10*ease(f,28,46)])
    R=slerpM(O0,O1,ease(f,49,67)); R=slerpM(R,O2,ease(f,61,76))
    # the sheet answers each fold a little
    R=R@rx(3.2*bump(f,9,20)-4*bump(f,18,30)+6*bump(f,34,47))@ry(2.6*bump(f,8.5,17)-2.6*bump(f,12,21)+2.2*bump(f,18,27)-2.2*bump(f,21,31)+7*bump(f,52,66))
    b=ease(f,46,52)*(1-ease(f,64,72)); p=np.array([0,0,lift(f)])+UPV*.045*math.sin((f-47)*.42)*b
    p=p-RT*(.05 if H>W else .17)*ease(f,51,68)-UPV*.07*ease(f,56,69)                    # draws back before the throw
    u=max(f-68.,0)/18.; s=2.75*u**2.25; p=p+(RT*.86+UPV*.50+TW*.66)*s
    return R,p,pv
def sheet(f):
    """vertices of the closed thin sheet: front, back and rim, for both halves, in world space"""
    R,p,pv=body(f); out=[]; uvs=[]
    for side in (0,1):
        for z in (1,-1):
            P,uv=half_sheet(f,side,z); out.append((P-pv)@R.T+p); uvs.append(uv)
    return out,uvs
def topology():
    n,m=len(PHI),len(TR); idx=lambda b,i,j:b*n*m+i*m+j; F=[];Mi=[]
    for b in range(4):
        flip=(b in (1,2))
        for i in range(n-1):
            for j in range(m-1):
                q=[idx(b,i,j),idx(b,i,j+1),idx(b,i+1,j+1),idx(b,i+1,j)]
                if j==0: q=[q[0],q[1],q[2]]
                F.append(q[::-1] if flip else q); Mi.append(b%2)
    base=4*n*m; src=[]                                       # the rim gets its own vertices so the edge shades crisply
    for b in (0,2):
        path=[(i,m-1) for i in range(n)]+[(n-1,j) for j in range(m-2,-1,-1)]
        k0=base+len(src)
        for i,j in path: src+= [idx(b,i,j),idx(b+1,i,j)]
        for k in range(len(path)-1):
            q=[k0+2*k,k0+2*k+1,k0+2*k+3,k0+2*k+2]; F.append(q if b==0 else q[::-1]); Mi.append(2)
    return F,Mi,np.array(src)
FACES,MIDX,RIM=topology()
def verts(f):
    o,u=sheet(f); V=np.concatenate([x.reshape(-1,3) for x in o]); U=np.concatenate([x.reshape(-1,2) for x in u])
    return np.concatenate([V,V[RIM]]),np.concatenate([U,U[RIM]])

# ---------------------------------------------------------------- scene
def build():
    bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; r=sc.render
    r.engine="CYCLES"; r.resolution_x,r.resolution_y,r.resolution_percentage=W,H,100; r.fps=30; r.film_transparent=True
    r.use_motion_blur=True; r.motion_blur_shutter=.5; r.use_persistent_data=False
    if a.threads: r.threads_mode="FIXED"; r.threads=a.threads
    sc.view_settings.view_transform="Standard"; sc.view_settings.look="None"; sc.display_settings.display_device="sRGB"
    c=sc.cycles; c.samples=a.samples; c.use_adaptive_sampling=True; c.adaptive_threshold=.02; c.use_denoising=True; c.denoiser="OPENIMAGEDENOISE"
    c.max_bounces=5; c.diffuse_bounces=3; c.glossy_bounces=1; c.transmission_bounces=4; c.transparent_max_bounces=4
    c.caustics_reflective=c.caustics_refractive=False; c.sample_clamp_indirect=4; c.device="CPU"
    if not a.cpu:
        try:
            pr=bpy.context.preferences.addons["cycles"].preferences; pr.compute_device_type="METAL"; pr.get_devices()
            for d in pr.devices: d.use=(d.type=="METAL")
            if any(d.type=="METAL" for d in pr.devices): c.device="GPU"
        except Exception: pass
    print("device",c.device)
    w=bpy.data.worlds.new("w"); sc.world=w; w.use_nodes=True; nt=w.node_tree; nt.nodes.clear()
    o=nt.nodes.new("ShaderNodeOutputWorld"); b=nt.nodes.new("ShaderNodeBackground"); b.inputs[0].default_value=(.93,.965,1,1); b.inputs[1].default_value=WORLD
    nt.links.new(b.outputs[0],o.inputs[0])
    for name,loc,size,pw,col in LIGHTS:
        l=bpy.data.lights.new(name,"AREA"); l.shape="DISK"; l.size=size; l.energy=pw; l.color=col; ob=bpy.data.objects.new(name,l); sc.collection.objects.link(ob)
        from mathutils import Matrix; R=look(np.array(loc),(0,0,.3),(0,1,.01)); m=np.eye(4); m[:3,:3]=R; m[:3,3]=loc; ob.matrix_world=Matrix(m.tolist()); ob.visible_glossy=False
    cd=bpy.data.cameras.new("cam"); cd.lens=LENS; cd.sensor_fit="HORIZONTAL"; cd.sensor_width=36; cam=bpy.data.objects.new("cam",cd); cam.rotation_mode="QUATERNION"; sc.collection.objects.link(cam); sc.camera=cam
    me=bpy.data.meshes.new("floor"); s=30; me.from_pydata([(-s,-s,0),(s,-s,0),(s,s,0),(-s,s,0)],[],[(0,1,2,3)]); fl=bpy.data.objects.new("floor",me); sc.collection.objects.link(fl); fl.is_shadow_catcher=True
    m=bpy.data.materials.new("floor"); m.use_nodes=True; p=next(x for x in m.node_tree.nodes if x.type=="BSDF_PRINCIPLED"); p.inputs["Base Color"].default_value=(.9,.9,.9,1); p.inputs["Roughness"].default_value=1; p.inputs["Specular IOR Level"].default_value=0; me.materials.append(m)
    return sc,cam,fl
WORLD=.51
LIGHTS=[("key",(-1.0,2.9,5.2),3.6,262,(1,.975,.94)),("rim",(4.2,1.2,1.6),2.0,38,(1,.95,.86))]
def materials():
    img=bpy.data.images.load(a.card) if os.path.exists(a.card) else None; mats=[]; emis=[]
    for kind in ("front","back","rim"):
        m=bpy.data.materials.new(kind); m.use_nodes=True; nt=m.node_tree; N=nt.nodes; L=nt.links; N.clear()
        new=lambda t,**k:N.new(t)
        out=new("ShaderNodeOutputMaterial"); df=new("ShaderNodeBsdfDiffuse"); tr=new("ShaderNodeBsdfTranslucent"); mx=new("ShaderNodeMixShader"); mx.inputs[0].default_value=.17
        em=new("ShaderNodeEmission"); me_=new("ShaderNodeMixShader"); gl=new("ShaderNodeBsdfGlossy"); gl.inputs["Roughness"].default_value=.42; gm=new("ShaderNodeMixShader"); gm.inputs[0].default_value=.018
        paper=(.965,.962,.95,1)
        rgb=new("ShaderNodeMix"); rgb.data_type="RGBA"; rgb.blend_type="MIX"; cin=[s for s in rgb.inputs if s.type=="RGBA"]; cout=[s for s in rgb.outputs if s.type=="RGBA"][0]; fac=rgb.inputs[0]
        cin[0].default_value=paper; cin[1].default_value=paper
        if img:
            t=new("ShaderNodeTexImage"); t.image=img; t.extension="EXTEND"; t.interpolation="Cubic"
            mu=new("ShaderNodeMix"); mu.data_type="RGBA"; mu.blend_type="MULTIPLY"; mu.inputs[0].default_value=1; mi=[s for s in mu.inputs if s.type=="RGBA"]; mi[1].default_value=paper
            L.new(t.outputs[0],mi[0]); L.new([s for s in mu.outputs if s.type=="RGBA"][0],cin[1]); L.new(t.outputs[0],em.inputs[0])
        fac.default_value={"front":1.,"back":.27,"rim":0.}[kind]     # the print shows through a little from behind
        L.new(cout,df.inputs[0]); L.new(cout,tr.inputs[0])
        # paper tooth: faint fibre relief
        tc=new("ShaderNodeUVMap"); mp=new("ShaderNodeMapping"); mp.inputs["Scale"].default_value=(1.3,1,1); ns=new("ShaderNodeTexNoise"); ns.inputs["Scale"].default_value=150; ns.inputs["Detail"].default_value=1.5
        bp=new("ShaderNodeBump"); bp.inputs["Strength"].default_value=.10; bp.inputs["Distance"].default_value=.0012
        L.new(tc.outputs[0],mp.inputs[0]); L.new(mp.outputs[0],ns.inputs[0]); L.new(ns.outputs[0],bp.inputs["Height"]); L.new(bp.outputs[0],df.inputs["Normal"]); L.new(bp.outputs[0],gl.inputs["Normal"])
        L.new(df.outputs[0],mx.inputs[1]); L.new(tr.outputs[0],mx.inputs[2]); L.new(mx.outputs[0],gm.inputs[1]); L.new(gl.outputs[0],gm.inputs[2])
        L.new(gm.outputs[0],me_.inputs[1]); L.new(em.outputs[0],me_.inputs[2]); me_.inputs[0].default_value=0; L.new(me_.outputs[0],out.inputs[0])
        mats.append(m); emis.append(me_.inputs[0])
    return mats,emis
def paper_object(sc,f,mats,times):
    old=bpy.data.objects.get("paper")
    if old: om=old.data; bpy.data.objects.remove(old); bpy.data.meshes.remove(om)
    V,U=verts(f); me=bpy.data.meshes.new("paper"); me.from_pydata(V.tolist(),[],FACES); uv=me.uv_layers.new(name="UV")
    li=np.empty(len(me.loops),int); me.loops.foreach_get("vertex_index",li); uv.data.foreach_set("uv",U[li].astype(np.float32).ravel())
    for m in mats: me.materials.append(m)
    me.polygons.foreach_set("material_index",np.array(MIDX,np.int32)); me.polygons.foreach_set("use_smooth",np.ones(len(me.polygons),bool)); me.update()
    ob=bpy.data.objects.new("paper",me); sc.collection.objects.link(ob); ob.shape_key_add(name="Basis")
    for k,t in enumerate(times):
        if t==f: continue
        sk=ob.shape_key_add(name="k%d"%k); sk.data.foreach_set("co",verts(t)[0].astype(np.float32).ravel())
        for q in times: sk.value=1. if q==t else 0.; sk.keyframe_insert("value",frame=q)
    return ob
def relight(sc,f):
    """the key slides from above to the left and drops a little, so the white facets separate once the paper leaves the flat UI look"""
    from mathutils import Matrix
    k=LIGHTS[0]; e=ease(f,3,34); loc=np.array([-.35-1.95*e,2.9,5.2-.5*e]); R=look(loc,(0,0,.3),(0,1,.01)); m=np.eye(4); m[:3,:3]=R; m[:3,3]=loc
    o=bpy.data.objects["key"]; o.matrix_world=Matrix(m.tolist()); d=1-.13*ease(f,12,52); o.data.energy=k[3]*d
    next(n for n in sc.world.node_tree.nodes if n.type=="BACKGROUND").inputs[1].default_value=WORLD*(1-.12*ease(f,12,52)); return loc
def border(sc,f,floorz):
    """only trace the paper and its shadow: everything else is the plain page colour"""
    e,R=camera(f); V=np.concatenate([verts(t)[0][::7] for t in (f-.25,f+.25)]); k=relight(sc,f); rad=LIGHTS[0][2]*.55; pts=[V]
    for o in ((0,0),(1,0),(-1,0),(0,1),(0,-1),(.7,.7),(-.7,-.7),(.7,-.7),(-.7,.7)):
        q=k+np.array([o[0]*rad,o[1]*rad,0]); h=(q[2]-floorz)/np.maximum(q[2]-V[:,2],.05); pts.append(q+(V-q)*np.minimum(h,40)[:,None])
    ends=[]
    for P in (pts[0],np.concatenate(pts)):
        c=(P-e)@R; z=np.maximum(-c[:,2],.05); s=LENS/36.; ends.append((c[:,0]/z*s+.5,c[:,1]/z*s*W/H+.5))
    (x0,y0),(x,y)=ends; m=.035; g=lambda v:float(min(max(v,0),1)); r=sc.render
    b=(g(x.min()-m),g(x.max()+m),g(y.min()-m*W/H),g(y.max()+m*W/H))
    if b[1]-b[0]<.01 or b[3]-b[2]<.01: b=(0.,.02,0.,.02)
    r.use_border=True; r.use_crop_to_border=False; r.border_min_x,r.border_max_x,r.border_min_y,r.border_max_y=b
def blur(x,s):
    n=int(3*s)+1; k=np.exp(-.5*(np.arange(-n,n+1)/s)**2); k/=k.sum()
    for ax in (0,1):
        p=[(0,0),(0,0)]; p[ax]=(n,n); q=np.pad(x,p); o=np.zeros_like(x)
        for i,w in enumerate(k): o+=w*(q[i:i+x.shape[0]] if ax==0 else q[:,i:i+x.shape[1]])
        x=o
    return x
def render(sc,cam,fl,mats,emis,f,path):
    from mathutils import Matrix
    times=(f-.25,float(f),f+.25); bpy.context.preferences.edit.keyframe_new_interpolation_type="LINEAR"
    cam.animation_data_clear(); fl.animation_data_clear(); lastq=None
    for t in times:
        e,R=camera(t); q=Matrix(R.tolist()).to_quaternion()
        if lastq and lastq.dot(q)<0: q.negate()
        lastq=q; cam.location=e; cam.rotation_quaternion=q; cam.keyframe_insert("location",frame=t); cam.keyframe_insert("rotation_quaternion",frame=t)
    fl.location=(0,0,-2.2*ease(f,54,80))                      # the ground falls away, so the shadow melts before the exit
    paper_object(sc,f,mats,times); border(sc,f,fl.location[2])
    for s in emis: s.default_value=1-ease(f,0,9)
    sc.frame_set(f); px=shoot(sc,f)
    # second, nearly free pass: a clean denoised coverage mask of the paper, so edges and shadow can be separated exactly
    vl=sc.view_layers[0]; bg=next(n for n in sc.world.node_tree.nodes if n.type=="BACKGROUND"); keep=bg.inputs[1].default_value; n=sc.cycles.samples
    vl.material_override=mask_material(); bg.inputs[1].default_value=0; fl.hide_render=True; sc.render.film_transparent=False; sc.cycles.samples=32
    cov=shoot(sc,f)[...,0]
    vl.material_override=None; bg.inputs[1].default_value=keep; fl.hide_render=False; sc.render.film_transparent=True; sc.cycles.samples=n
    finish(px,cov,f,path)
def mask_material():
    m=bpy.data.materials.get("mask")
    if not m:
        m=bpy.data.materials.new("mask"); m.use_nodes=True; nt=m.node_tree; nt.nodes.clear(); e=nt.nodes.new("ShaderNodeEmission"); e.inputs[0].default_value=(1,1,1,1); o=nt.nodes.new("ShaderNodeOutputMaterial"); nt.links.new(e.outputs[0],o.inputs[0])
    return m
def shoot(sc,f):
    tmp=os.path.join(tempfile.gettempdir(),"fold_%d_%05d.exr"%(os.getpid(),f)); im=sc.render.image_settings
    im.file_format="OPEN_EXR"; im.color_mode="RGBA"; im.color_depth="32"; im.exr_codec="ZIP"; sc.render.filepath=tmp; sc.render.use_file_extension=False
    bpy.ops.render.render(write_still=True)
    i=bpy.data.images.load(tmp); px=np.empty(W*H*4,np.float32); i.pixels.foreach_get(px); bpy.data.images.remove(i); os.remove(tmp)
    return px.reshape(H,W,4)
def srgb(x): return np.where(x<=.0031308,x*12.92,1.055*np.maximum(x,1e-9)**(1/2.4)-.055)
INK=np.array([.094,.080,.062])
def finish(px,c,f,path):
    at=np.clip(px[...,3],0,1); c=np.where(c>.997,1,np.where(c<.003,0,np.clip(c,0,1)))
    P=np.maximum(px[...,:3],0)                                     # light from the paper (the shadow is black)
    col=srgb(np.clip(P/np.maximum(c,.02)[...,None],0,1))
    s0=np.clip((at-c)/np.maximum(1-c,.05),0,1); m=np.where(c<.9,(1-c)**2,0); q=W/1920*5 if W>H else W/1080*4
    sh=blur(s0*m,q)/np.maximum(blur(m,q),1e-4)                                      # average out the shadow's sampling noise
    sh=np.clip(sh-.02,0,1); sh=sh*sh/(sh+.02)*SHADOW                                # soft knee: the far tail reaches exactly zero
    al=c+(1-c)*sh; al[al<.002]=0; rgb=(col*c[...,None]+INK*((1-c)*sh)[...,None])/np.maximum(al,1e-4)[...,None]
    n=(np.random.default_rng(f).random((H,W,1))-.5)/255*((al>0)&(al<.997))[...,None]  # dither the shadow, no banding
    if a.alpha: o=np.concatenate([rgb,al[...,None]+n],-1)
    else: o=np.concatenate([rgb*al[...,None]+BG*(1-al[...,None])+n,np.ones((H,W,1))],-1)
    save(o,path)
SHADOW=.62
def save(o,path):
    i=bpy.data.images.new("out",W,H,alpha=True); i.colorspace_settings.name="Non-Color"; i.alpha_mode="CHANNEL_PACKED"; i.pixels.foreach_set(np.clip(o,0,1).astype(np.float32).ravel())
    i.file_format="PNG" if a.alpha else "JPEG"; i.filepath_raw=path; i.save(quality=95) if not a.alpha else i.save(); bpy.data.images.remove(i)
def main():
    os.makedirs(a.out,exist_ok=True); sc,cam,fl=build(); mats,emis=materials(); import time
    for f in range(a.start,a.end+1,a.step):
        path=os.path.join(os.path.abspath(a.out),"%05d.%s"%(f,"png" if a.alpha else "jpg"))
        if os.path.exists(path) and not a.force: continue
        t=time.time()
        if f>=LAST: save(np.concatenate([np.broadcast_to(BG,(H,W,3)) if not a.alpha else np.zeros((H,W,3)),np.full((H,W,1),0. if a.alpha else 1.)],-1),path)
        else: render(sc,cam,fl,mats,emis,f,path)
        print("FRAME",f,"%.1fs"%(time.time()-t),flush=True)
if __name__=="__main__": main()
