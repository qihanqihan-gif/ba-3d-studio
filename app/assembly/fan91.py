"""Local two-sided seam interpolation. Solve an eight-edge closed cycle under both incident fans.
Does not rotate a head, stretch any bone, change topology, weights away from the seam, or change 075.
"""
from pathlib import Path
import sys,functools,collections,itertools
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import rules91 as rg
e=rg.e
import numpy as np
from numpy.linalg import norm
c=e.collar74
def fan_cycle(ref,idx,h,b):
    # Every allowed point is inside the actual segment, and bounded from BOTH source corners.
    ts=np.arange(8,33,dtype=float)/40
    m=len(ts)
    candidates=h[:,None,:]+(b-h)[:,None,:]*ts[None,:,None]
    reach=np.maximum(norm(candidates-h[:,None],axis=2),norm(candidates-b[:,None],axis=2))
    pos=candidates.astype('<f4').astype(float)
    corners=np.maximum(norm(pos-h[:,None],axis=2),norm(pos-b[:,None],axis=2))
    allowed=(np.maximum(reach,corners)<=.006)
    if not allowed.any(axis=1).all():return None
    costs=[]
    delta=abs(ts[:,None]-ts)
    covered=np.zeros(len(ref),int)
    for i in range(8):
        j=(i+1)%8
        mask=(idx==i).any(axis=1)&((idx==i)|(idx==j)|(idx<0)).all(axis=1)
        covered+=mask
        if not mask.any()or not(idx[mask]==j).any():return None
        s=ref[mask];where=idx[mask]
        # For the pair (i, i+1), both a closure triangle and single-corner triangles are checked.
        variants=np.broadcast_to(s,(m,m,*s.shape)).copy()
        variants[:,:,(where==i)]=pos[i,:,None,None,:]
        variants[:,:,(where==j)]=pos[j,None,:,None,:]
        variants=variants.reshape((-1,*s.shape))
        q=c._quality(s,variants)
        if q is None:return None
        lo,hi,cos,ok=(k.reshape((m,m))for k in q)
        score=np.maximum.reduce([(1-lo)/.30,(hi-1)/.30,(1-cos)/.15])
        # No abrupt jumps in local share. Neighbouring slots are a single constrained variable chain.
        valid=ok&allowed[i,:,None]&allowed[j,None,:]&(delta<=.15000001)
        if not valid.any():return None
        costs.append(np.where(valid,score**4+1.8*delta**2+.14*(ts[:,None]-.5)**2,np.inf))
    if not np.all(covered==1):return None
    state=costs[0];backs=[]
    for k in range(1,8):
        extension=state[:,:,None]+costs[k][None,:,:]
        backs.append(extension.argmin(1));state=extension.min(1)
    closed=state.diagonal()
    if not np.isfinite(closed).any():return None
    start=cursor=int(closed.argmin());out=[]
    for back in reversed(backs):
        cursor=int(back[start,cursor]);out.append(cursor)
    out=[start]+out[::-1]
    weights=ts[out];points=candidates[np.arange(8),out]
    changed=ref.copy();changed[idx>=0]=points[idx[idx>=0]]
    check=c._quality(ref,np.stack([changed,changed.astype('<f4').astype(float)]))
    if check is None or not np.all(check[3]):return None
    return dict(shares=weights.tolist(),target=points.tolist(),minimum=float(min(check[0])),maximum=float(max(check[1])),
                minCos=float(min(check[2])),maxShift=float(max(reach[np.arange(8),out]))*1000,score=float(closed[start]))
def choice(H,B,A):
    h,b=c.collar71.ring(H,B,A);v=(b-h).mean(0);before=norm(b-h,axis=1)
    if before.max()<=.008 or before.max()>.012000001 or norm(v)<1e-7:return None
    move=v*min(1.,.004/norm(v));after=norm(b-h-move,axis=1)
    if after.max()>.008 or after.max()>=before.max() or norm(after)>=norm(before):return None
    trial=A.copy();trial[:3,3]+=move
    fans=c._fans(H,B,trial)
    if fans is None:return None
    ref,idx=fans
    score=fan_cycle(ref,idx,h+move,b)
    if not score:return None
    return trial,dict(moveMm=(move*1000).tolist(),beforeMm=1000*float(before.max()),afterMm=1000*float(after.max()),faces=len(ref),
                      shapeMm=1000*float(norm(b-h-v,axis=1).max()),improvedSlots=int(sum(after<before)),fan91=score)
