"""R27.097 — Attach at a measured material boundary, in each source's own head frame.

The source pivot may sit inside the neck or above it. The attachment point is the
line integral over the *closed* mesh boundary, invariant to collinear subdivisions.
A pair may NOT move either source's skeleton, change proportions, or spend its
raw bone-to-boundary difference as a vertex deformation budget.
"""
from pathlib import Path
import sys,copy,functools,types,inspect,textwrap,math
sys.path.insert(0,str(Path(__file__).resolve().parent))
import core97 as a
import numpy as np
from numpy.linalg import norm
import rules91 as rg,fit91 as f,fan91 as fan
e=rg.e;c=e.collar74
need=a.need
def fork(fn,changes=(),**bindings):
    """Pin private function copies. Never mutate the frozen compiler's globals."""
    p=Path(inspect.getsourcefile(fn)).resolve(strict=True)
    need(p.parent==a.A,p)
    text=textwrap.dedent(inspect.getsource(fn))
    for old,new,count in changes:
        need(text.count(old)==count,('signature',p.name,fn.__name__,old))
        text=text.replace(old,new)
    env={**fn.__globals__,**bindings}
    exec(compile(text,str(p)+'#'+fn.__name__+'-097','exec'),env)
    return env[fn.__name__]
def loops(fn,arg,count,extra=(),**env):
    return fork(fn,[('range(8)',f'range(len({arg}.slots))',count),*extra],**env)
class Stop(ValueError):
    def __init__(self,why,**facts):
        self.facts=facts
        super().__init__(why)
def check(ok,why,**facts):
    if not ok:raise Stop(why,**facts)
def points(s,side):
    return np.asarray([s.pos[s.slots[j][side][0]] for j in range(len(s.slots))],dtype=float)
def ring(H,B,T):
    h=points(H,0)
    return h@T[:3,:3].T+T[:3,3],points(B,1)
def measure(p):
    q=np.roll(p,-1,axis=0);length=norm(q-p,axis=1)
    check(7<=len(p)<=36 and np.isfinite(p).all()and length.min()>1e-5,'socket: degenerate contour')
    centre=((p+q)*length[:,None]).sum(axis=0)/float(2*length.sum())
    v=p-centre;w=q-centre
    area=np.cross(v,w);n=area.sum(0)
    check(norm(n)>1e-6 and np.min(area@n)>1.e-14,'socket: non-simple or unordered boundary')
    n=n/norm(n)
    radius=norm(v,axis=1)
    check(max(radius)<3*min(radius)and max(abs(v@n))<.25*min(radius),'socket: uneven section')
    return centre,n,float(length.sum()),float(np.max(norm(p[:,None]-p,axis=2)))
def origin(s,side):
    p=points(s,side);centre,n,length,d=measure(p)
    tags=s.m;H=s.head;J=s.world(tags['neck'])[:3,3];K=H[:3,3]
    check(s.parents[tags['head']]==tags['neck'] and 0<d and np.isfinite(H).all(),'socket: no direct head-neck segment')
    axis=K-J;L=float(norm(axis));delta=centre-K
    check(L>1e-5 and .30*d<L<1.6*d and abs(n@axis)>L*.58,'socket: unexpected neck axis')
    along=float(delta@(axis/L));sideways=float(norm(delta-axis*(along/L)))
    # Boundary must be on or near the actual short neck, never a shoulder, sleeve or chin.
    check(-L<=along<=.29*d and sideways<=.34*d and norm(delta)<.65*d,'socket: not near neck',along=along,L=L,d=d,lateral=sideways)
    return centre,n,length,d,L
def registration(H,B,initial):
    p,n,u,x,hl=origin(H,0);q,m,v,y,bl=origin(B,1)
    r=initial[:3,:3]
    check(.78<=u/v<=1/.78 and .78<=x/y<=1/.78 and float(m@r@n)>=.90,'socket: different contour axes or scale',ratio=u/v,cos=float(m@r@n))
    trial=initial.copy()
    # Equality of independently measured mounting points. The rigid orientation stays EXACTLY the original.
    trial[:3,3]=q-r@p
    delta=trial[:3,3]-initial[:3,3]
    check(norm(delta)<=min(.55*min(x,y),max(hl,bl)),'socket: independent pivot mismatch out of proportion',mm=float(norm(delta)*1000))
    check(np.allclose(r.T@r,np.eye(3),rtol=0,atol=1e-5)and np.linalg.det(r)>0,'socket: nonrigid')
    return trial,dict(mountH=p.tolist(),mountB=q.tolist(),deltaMm=(1000*delta).tolist(),lengthRatio=u/v,diameterMm=[1000*x,1000*y],normalDot=float(m@r@n))
def phase(H,B):
    n=len(H.slots);check(n==len(B.slots),'socket: different boundary counts')
    T,_=registration(H,B,B.head@np.linalg.inv(H.head));h,b=ring(H,B,T)
    scores=[(float(norm(np.roll(h,-s,axis=0)-b)),s) for s in range(n)]
    shift=min(scores)[1]
    if shift:H.slots={j:H.slots[(j+shift)%n]for j in range(n)}
    H.phase97=shift
    return shift
fans=loops(c._fans,'s',1)
cycle=fork(fan.fan_cycle,[('range(8)','range(len(h))',3),('%8','%len(h)',1),('range(1,8)','range(1,len(h))',1)])
def quality(ref,idx,h,b):
    p=h+(b-h)*.5
    var=ref.copy();var[idx>=0]=p[idx[idx>=0]]
    q=c._quality(ref,np.stack([var,var.astype('<f4').astype(float)]))
    if q is not None and q[3].all():
        return dict(shares=[.5]*len(h),target=p.tolist(),minimum=float(min(q[0])),maximum=float(max(q[1])),
            minCos=float(min(q[2])),maxShift=float(max(norm(p-h,axis=1)))*1000,score=0.)
    return cycle(ref,idx,h,b)
def small_moves(d):
    z=np.zeros(3)
    yield z
    # Convex feasibility for the small residual only. Never correct a whole
    # mismatched contour by simply extending the admissible gap.
    if np.max(norm(d[:,None]-d,axis=2))>.016000001:return
    v=d.mean(0)
    for _ in range(48):
        r=d-v;l=norm(r,axis=1);i=int(l.argmax())
        if l[i]<.0079998:break
        v+=r[i]*(1-.0079997/l[i])
        v*=min(1.,.0039999/max(1e-12,norm(v)))
    if norm(v)<.004 and norm(v)>1e-7:yield v
def plan(H,B,initial):
    h0,b=ring(H,B,initial)
    start,reg=registration(H,B,initial);h,_=ring(H,B,start)
    d=b-h;raw=float(max(norm(b-h0,axis=1)));shape=float(max(norm(d,axis=1)))
    good=False
    for v in small_moves(d):
        after=float(max(norm(d-v,axis=1)))
        if after>.00799999:continue
        A=start.copy();A[:3,3]+=v
        mesh=fans(H,B,A)
        check(mesh is not None,'socket: unsupported fan')
        good=True
        ref,idx=mesh
        fit=quality(ref,idx,h+v,b)
        if not fit:continue
        fit['body']=b.tolist()
        return A,dict(socket97=reg,phase97=getattr(H,'phase97',0),moveMm=(v*1000).tolist(),beforeMm=raw*1000,
                      afterMm=after*1000,shapeMm=shape*1000,faces=len(ref),fan91=fit)
    raise Stop('socket: fan distortion' if good else 'socket: gap',before=raw*1000,shape=shape*1000)
def recompute(H,B,record):
    frame,info=registration(H,B,B.head@np.linalg.inv(H.head))
    need(info==record['socket97'],'different source centrelines')
    return frame
# Preserve the original graft-child, matrix, track and per-corner checks; the
# precondition "old collar >8mm" pertains only to the 071 fallback branch.
verify_pivot=fork(c.collar71.verify,[('original=B.head@np.linalg.inv(H.head)','original=recompute97(H,B,record)',1),
    ('assert np.linalg.norm(h-move-b,axis=1).max()>.008',
     "assert abs(1000*np.linalg.norm(h-move-b,axis=1).max()-record['shapeMm'])<1.e-5",1)],recompute97=recompute,ring=ring)
def verify(H,B,gl,info):
    rec=info['collar71'];details=rec['fan91'];n=len(H.slots)
    need(rec==gl.g['asset']['extras']['assembly46']['collar71'],'socket not embedded')
    T=np.asarray(info['headMatrix']);h,b=ring(H,B,T)
    w=np.asarray(details['shares']);p=h+(b-h)*w[:,None]
    need(len(w)==len(B.slots)==n and w.min()>=.2 and w.max()<=.8 and max(abs(w-np.roll(w,1)))<=.15000001,'bad adjacent shares')
    verify_pivot(H,B,gl,info,expected=p)
    base,idx=fans(H,B,T);ref=base.copy();ref[idx>=0]=p[idx[idx>=0]]
    pos,_,_,tri,slots=f.fan_table(gl)
    actual=pos[tri]
    need(len(actual)==rec['faces'] and np.allclose(ref,actual,atol=2e-6,rtol=0),'wrong serialized fan')
    need(c._quality(base,actual[None])[3][0],'static stretch after readback')
    z=np.array([pos[np.flatnonzero(slots==j)[0]]for j in range(n)])
    need(max(norm(z-h,axis=1).max(),norm(z-b,axis=1).max())<=.006,'serialized displacement')
    need(len(gl.g['skins'])==1 and len(gl.g['asset']['extras']['assembly46']['seam'])==n,'weld count')
proxy=types.SimpleNamespace(**{**vars(c),'plan':plan,'anchor':f.anchor,'verify':verify})
playback=fork(f.playback,[('range(8)',"range(len(m['asset']['extras']['assembly46']['seam']))",1)])
