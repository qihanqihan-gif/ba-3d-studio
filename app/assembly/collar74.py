"""Second chance for short seam edges. One scalar per whole ring, constant across animation."""
import numpy as np
import collar71
from numpy.linalg import norm

def anchor(h,b,fit):
    if not fit or 'share74' not in fit:return (b+h)/2
    return h+(b-h)*fit['share74']

def _fans(H,B,A):
    ref=[];indices=[]
    # Same order as the compiled GLB. A detached accessory never touches the seam.
    for s,side in ((B,1),(H,0)):
        table={int(v):k for k in range(8) for v in s.slots[k][side]}
        for pr,parts in zip(s.main,s.parts,strict=True):
            t=parts[side]
            t=t[np.isin(t,list(table)).any(1)]
            if not len(t):continue
            if pr.get('targets') or pr['attributes']!=s.main[0]['attributes']:return None
            p=s.pos[t].astype(float)
            if s is H:p=p@A[:3,:3].T+A[:3,3]
            ref.append(p)
            indices.append(np.array([[table.get(int(i),-1) for i in tri]for tri in t]))
    if sum(map(len,ref))<16:return None
    return np.concatenate(ref),np.concatenate(indices)

def _quality(base,variants):
    def geom(x):
        edges=np.roll(x,-1,axis=-2)-x
        n=np.cross(edges[...,0,:],edges[...,1,:])
        return norm(edges,axis=-1),n,norm(n,axis=-1)
    e,u,m=geom(base);r,v,l=geom(variants)
    if not np.isfinite(e).all() or e.min()<1e-6 or m.min()<1e-10:return None
    q=r/e
    dot=(v*u).sum(-1)/(m*np.maximum(l,1e-30))
    lo=q.min((1,2));hi=q.max((1,2));cos=dot.min(1)
    good=(l.min(1)>=1e-10)&(lo>=.70)&(hi<=1.30)&(cos>=.85)
    return lo,hi,cos,good

def plan(H,B,A):
    old=collar71.plan(H,B,A)
    if old[1] is not None:return old
    h,b=collar71.ring(H,B,A);d=b-h;gap=norm(d,axis=1)
    if gap.max()<=.008:return old
    v=d.mean(0);shape=norm(d-v,axis=1).max()
    if shape>.002 or norm(v)<=0:return old
    move=v*min(1.,.004/norm(v));after=norm(d-move,axis=1)
    if after.max()>.008 or not (after<gap).all():return old
    trial=A.copy();trial[:3,3]+=move
    fans=_fans(H,B,trial)
    if fans is None:return old
    ref,idx=fans
    # The two ends of the range each move at least a fifth of the remaining gap.
    # Include midpoint for diagnosis only. No character IDs or requests control this choice.
    ratios=np.arange(16,65)/80.
    rings=(h+move)[None]+ratios[:,None,None]*(b-(h+move))[None]
    weld=np.broadcast_to(ref,(len(ratios),)+ref.shape).copy()
    mask=idx>=0
    weld[:,mask]=rings[:,idx[mask]]
    # Evaluate both real-valued plan and approximate float32 serialization.
    q=_quality(ref,weld);f=_quality(ref,weld.astype('<f4').astype(float))
    if q is None or f is None:return old
    lo,hi,cos,ok=q
    if ok[24]:return old
    good=ok&f[3]&(np.maximum(ratios,1-ratios)*after.max()<=.006)
    if not good.any():return old
    # Prefer margin on the worst edge or normal, then smaller departure from midpoint.
    cost=np.maximum.reduce([(1-lo)/.30,(hi-1)/.30,(1-cos)/.15])+.15*np.abs(ratios-.5)
    i=int(np.where(good,cost,np.inf).argmin())
    return trial,dict(moveMm=(1000*move).tolist(),beforeMm=1000*float(gap.max()),afterMm=1000*float(after.max()),
        shapeMm=1000*float(shape),faces=len(ref),minimum=float(lo[i]),maximum=float(hi[i]),minCos=float(cos[i]),
        share74=float(ratios[i]),midMin=float(lo[24]),midMax=float(hi[24]),midCos=float(cos[24]))

def verify(H,B,gl,info):
    rec=info.get('collar71') or {}
    if 'share74' not in rec:return collar71.verify(H,B,gl,info)
    assert rec==gl.g['asset']['extras']['assembly46']['collar71']
    t=rec['share74'];assert .2<=t<=.8 and t!=.5
    A=np.array(info['headMatrix']);h,b=collar71.ring(H,B,A)
    expected=(1-t)*h+t*b
    assert max(norm(expected-x,axis=1).max() for x in [h,b])<=.006000001
    assert rec['midMin']<.70 or rec['midMax']>1.30 or rec['midCos']<.85
    collar71.verify(H,B,gl,info,expected=expected)
    # Read the actual serialized index buffer. Test edges of every face touching any UV copy.
    ref,idx=_fans(H,B,A)
    target=ref.copy();target[idx>=0]=expected[idx[idx>=0]]
    pr=gl.g['meshes'][gl.ns[info['mainNode']]['mesh']]['primitives']
    slots={}
    for point in info['seam']:
        weights=[]
        for slot,k in point['H']+point['B']:
            slots.setdefault(slot,set()).add(k)
            attrs=pr[slot]['attributes']
            weights.append(np.r_[gl.get(attrs['JOINTS_0'])[k],gl.get(attrs['WEIGHTS_0'])[k]])
        assert all(np.array_equal(weights[0],w) for w in weights)
    actual=[]
    for slot,keys in sorted(slots.items()):
        p=pr[slot];tri=gl.get(p['indices']).reshape(-1,3)
        tri=tri[np.isin(tri,list(keys)).any(1)]
        actual.append(gl.get(p['attributes']['POSITION'])[tri].astype(float))
    actual=np.concatenate(actual)
    assert len(actual)==rec['faces'] and np.allclose(actual,target,atol=2e-6,rtol=0)
    assert _quality(ref,actual[None])[3][0], 'serialized seam fan outside limits'
