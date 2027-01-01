"""Replay only. A rigid translation and a convex cut between the original contours.
Serialized readback repeats the unaltered static and motion tests."""
from pathlib import Path
import sys,functools,numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parent))
import core97 as a,stock97 as s,socket97 as t,divide97 as d
from socket97 import norm,check
@functools.lru_cache(8)
def adapter(offset,mix):
    v=np.array(offset,dtype=float)*.001;u=np.array(mix,dtype=float)
    check(v.shape==(3,)and np.isfinite(v).all()and norm(v)<.004,'seat: translation')
    def plan(H,B,T):
        h0,b=t.ring(H,B,T)
        inv,reg=t.registration(H,B,T);h,_=t.ring(H,B,inv)
        check(u.shape==(len(h),)and np.isfinite(u).all()and u.min()>=.2 and u.max()<=.8 and
              np.max(abs(u-np.roll(u,1)))<=.15,'seat: interpolation')
        start=inv.copy();start[:3,3]+=v
        gap=float(max(norm(h+v-b,axis=1)))
        check(gap<=.008,'seat: gap')
        hp=h+v;p=hp+(b-hp)*u[:,None]
        delta=float(max(max(norm(p-hp,axis=1)),max(norm(p-b,axis=1))))
        check(delta<.006,'seat: shift')
        ref,ix=t.fans(H,B,start)
        target=ref.copy();target[ix>=0]=p[ix[ix>=0]]
        raw=t.c._quality(ref,np.stack((target,target.astype('<f4').astype(float))))
        check(raw is not None and raw[3].all(),'seat: geometric distortion')
        fit=dict(shares=u.tolist(),target=p.tolist(),body=b.tolist(),minimum=float(min(raw[0])),
                 maximum=float(max(raw[1])),minCos=float(min(raw[2])),maxShift=delta*1000,score=0.)
        return start,dict(socket97=reg,phase97=getattr(H,'phase97',0),moveMm=list(offset),
          beforeMm=float(max(norm(b-h0,axis=1))*1000),afterMm=gap*1000,
          shapeMm=float(max(norm(b-h,axis=1))*1000),faces=len(ref),fan91=fit)
    return type('DynamicSeat',(),dict(proxy=s.namespace(t.proxy,plan=plan)))

def build(h,b,trace,rec):
    check(rec.get('path')in ('socket','divide') and (a.nseam(h)!=a.nseam(b))==(rec['path']=='divide'),'seat: path')
    v,u=rec['seat']
    return s.build(h,b,trace,inherit=rec.get('inherited'),split=d.split if rec['path']=='divide' else None,
                   model=adapter(tuple(v),tuple(u)))
