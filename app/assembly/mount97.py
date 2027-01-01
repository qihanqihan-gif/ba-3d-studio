"""Alternate in-axis mounts and shares inside the original static bounds.
Depth is in mm. Base orientation, circumference, both sockets and hard gates are invariant.
"""
from pathlib import Path
import sys,functools,types
sys.path.insert(0,str(Path(__file__).resolve().parent))
import core97 as a,stock97 as s,divide97 as d
from core97 import need
import socket97 as t
from socket97 import norm,check
import numpy as np

def custom(h,b,ref,idx,share):
    p=h+(b-h)*share
    fake=ref.copy();fake[idx>=0]=p[idx[idx>=0]]
    verify=t.c._quality(ref,np.stack([fake,fake.astype('<f4').astype(float)]))
    if verify is not None and verify[3].all():
        return dict(shares=[share]*len(h),target=p.tolist(),minimum=float(min(verify[0])),maximum=float(max(verify[1])),
            minCos=float(min(verify[2])),maxShift=float(1000*np.max(norm(b-h,axis=1))*max(1.-share,share)),score=0.)
    return None
@functools.lru_cache(36)
def module(depth,share):
    check(isinstance(depth,(int,float))and abs(depth)<=3.9 and .25<=share<=.75,'mount: envelope')
    def plan(H,B,initial):
        h0,b=t.ring(H,B,initial)
        start,reg=t.registration(H,B,initial);h,_=t.ring(H,B,start)
        # Use direction from body neck joint to body head joint, never global Y.
        axis=B.head[:3,3]-B.world(B.m['neck'])[:3,3];axis/=norm(axis)
        v=axis*(depth*.001);A=start.copy();A[:3,3]+=v
        after=float(max(norm(b-h-v,axis=1)))
        check(after<.00799999,'mount: gap')
        mesh=t.fans(H,B,A)
        check(mesh is not None,'mount: unsupported fan')
        ref,idx=mesh
        fit=t.quality(ref,idx,h+v,b)if share==.5 else custom(h+v,b,ref,idx,share)
        check(fit,'mount: static distortion')
        fit['body']=b.tolist()
        return A,dict(socket97=reg,phase97=getattr(H,'phase97',0),moveMm=(v*1000).tolist(),beforeMm=float(max(norm(b-h0,axis=1))*1000),
            afterMm=after*1000,shapeMm=float(max(norm(b-h,axis=1))*1000),faces=len(ref),fan91=fit)
    return type('AxisMount',(),dict(proxy=s.namespace(t.proxy,plan=plan)))
def build(h,b,trace,rec):
    check(rec.get('path')in ('socket','divide') and (rec['path']=='divide')==(a.nseam(h)!=a.nseam(b)),'mount: path')
    return s.build(h,b,trace,inherit=rec.get('inherited'),split=d.split if rec['path']=='divide'else None,model=module(*rec['mount']))
