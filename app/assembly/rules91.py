"""Pure 075 → 088 branches. The web server never modifies a running compiler.
Only static, project-owned dependencies may be imported. No model-supplied code.
"""
from pathlib import Path
import sys, types, functools, time, json
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import R,S,E,V,snapshot,need,digest,read,reason,sha
e,h=snapshot()
import numpy as np
from route73 import Code,Rejected
def clone(fn,**changes):
    """Private immutable binding graph, no monkeypatching of shared modules."""
    need(set(changes)<=set(fn.__globals__),str(fn))
    return types.FunctionType(fn.__code__,{**fn.__globals__,**changes},fn.__name__,fn.__defaults__,fn.__closure__)
@functools.lru_cache(maxsize=1)
def inherited():
    bind,source,compiled=h.patch_link88()
    need(e.e.assemble is e.build49.assemble and e.build49.compile_rig is e.compiler74.compile_rig,'wrong 075')
    compile88=clone(e.compiler74.compile_rig,bridge_head=bind)
    build88=clone(e.build49.assemble,compile_rig=compile88)
    isolated=types.SimpleNamespace(**{**vars(e.e),'assemble':build88})
    return clone(e.assemble,e=isolated,verify_head=h.verify88)
def error(exc):
    err=e.e.err(exc)
    if isinstance(exc,Rejected):err['code']=exc.code.value
    return err
def solve(head,body,enabled=True):
    """Return (bytes or None, engine item, attempt evidence). Unknown errors propagate."""
    evidence=[]
    for rule in ('075','088'):
        start=time.perf_counter()
        trace={}
        try:
            blob,info=(e.assemble if rule=='075' else inherited())(head,body,trace)
        except (ValueError,AssertionError,KeyError,IndexError) as exc:
            evidence.append({'rule':rule,'ms':round((time.perf_counter()-start)*1000,2),
                'first':trace.get('first'),'retry':trace.get('retry'),'error':error(exc)})
            if rule=='075' and enabled and isinstance(exc,Rejected) and exc.code==Code.FRAME:continue
            return None,None,evidence
        need(info['head']==head and info['body']==body and info['sha256']==digest(blob),'identity')
        if rule=='088':
            need(any(row.get('anchorNode88') is not None for row in info['bridges']),'088 used without retained anchor')
            info['notes'].insert(0,'保留头部原挂点，建议查看发梢与手臂。')
        info['route91']=rule
        evidence.append({'rule':rule,'ms':round((time.perf_counter()-start)*1000,2),'native':info['native'],
            'first':trace.get('first'),'retry':trace.get('retry'),'applied':trace.get('applied',[]),
            'sha256':info['sha256']})
        return blob,info,evidence
def deepread(blob,expected=None):
    """Reparse, walk actual mesh bindings, verify finite geometry and channel destinations."""
    g=e.e.r.GLB(blob);m=g.g
    need(len(m['skins'])==1 and (expected is None or digest(blob)==expected),'digest/skin')
    skin=m['skins'][0];joint=skin['joints'];n=len(joint)
    need(len(set(joint))==n and all(0<=i<len(g.ns) for i in joint),'joints')
    inv=g.get(skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
    need(len(inv)==n and np.isfinite(inv).all(),'invalid IBM')
    d=float(np.max(np.abs(np.asarray([g.world(i) for i in joint])@inv-np.eye(4))))
    need(d<.0001,('IBM drift',d))
    active=set(); maxw=0;meshes=[];rigid=[];mat=[];faces=0;vertices=0
    main=m['asset']['extras']['assembly46']['mainNode']
    need(g.ns[main].get('skin')==0,'main driver')
    for i,node in enumerate(g.ns):
        if 'mesh' not in node:continue
        if 'skin' not in node:
            need(i in g.parents and np.isfinite(g.world(i)).all(),('unparented rigid attachment',i))
            for pr in m['meshes'][node['mesh']]['primitives']:
                need(not any(k.startswith(('JOINTS_','WEIGHTS_')) for k in pr['attributes']) and np.isfinite(g.get(pr['attributes']['POSITION'])).all(),'rigid attachment')
            rigid.append([i,node.get('name'),g.parents[i]])
            continue
        need(node.get('skin')==0,('unexpected skin',i))
        meshes.append(i)
        for pr in m['meshes'][node['mesh']]['primitives']:
            a=pr['attributes'];j,w,p=[g.get(a[x]) for x in ['JOINTS_0','WEIGHTS_0','POSITION']]
            need(j.shape==w.shape and len(p)==len(j) and np.isfinite(p).all() and np.isfinite(w).all(),'attrs')
            need(w.min()>=0 and j.min()>=0 and j.max()<n,'index/weight')
            maxw=max(maxw,float(np.max(np.abs(w.sum(axis=1)-1))))
            ix=g.get(pr['indices']).reshape(-1)
            need(len(ix)%3==0 and ix.min()>=0 and ix.max()<len(p),'indices')
            vertices+=len(p);faces+=len(ix)//3
            active.update(map(int,np.unique(j[w>0])))
            mat.append(m['materials'][pr['material']]['name'])
    need(meshes and active and maxw<1e-4,'mesh bindings')
    animations={}
    for a in m.get('animations',[]):
        seen=set()
        for c in a['channels']:
            t=c['target'];k=(t['node'],t['path']);sm=a['samplers'][c['sampler']]
            need(k not in seen and 0<=k[0]<len(g.ns),'duplicate/missing target')
            seen.add(k);tm=g.get(sm['input']).reshape(-1)
            need(np.isfinite(tm).all() and (np.diff(tm)>0).all() and np.isfinite(g.get(sm['output'])).all(),'invalid motion')
        animations[a['name']]=len(seen)
    need(len(animations)==len(m.get('animations',[])),'duplicate clips')
    return dict(sha256=digest(blob),bytes=len(blob),skins=1,joints=n,weightedJoints=len(active),meshNodes=meshes,rigid=rigid,
                totalVertices=vertices,triangles=faces,materials=mat,maxWeightError=maxw,maxIBError=d,clips=animations)
