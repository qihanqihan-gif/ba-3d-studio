"""Project a demonstrably inactive, full-mesh hide switch in the standard-take scope.

A real facial/body shape, a nonzero default, a driven channel or an ambiguous
additional instance blocks the reduction. No writes to source vertices or GLBs.
"""
from pathlib import Path
import sys,copy,types,functools
sys.path.insert(0,str(Path(__file__).resolve().parent))
import core97 as a, stock97 as s, divide97
import numpy as np
from core97 import need
from socket97 import check
TAKES=frozenset(s.e.compiler74.TAKES)
need(TAKES=={'Formation_Pickup','Formation_Idle','Cafe_Reaction','Cafe_Walk','Cafe_Idle'},'clip policy')
def project(g):
    if not any(pr.get('targets') for pr in g.main):return g,None
    node=g.m['body']
    n=g.ns[node];mesh=g.g['meshes'][n['mesh']]
    check(mesh['primitives']==g.main and [i for i,v in enumerate(g.ns)if v.get('mesh')==n['mesh']]==[node]and
          not mesh.get('extensions')and not mesh.get('weights') and n.get('weights')==[0.],
          'visibility: active or shared mesh')
    tags=[q for q,v in n.get('extras',{}).items()if q.startswith('switch')and v is True]
    check(len(tags)==1,'visibility: no explicit state marker')
    off=[]
    for take in g.g.get('animations',[]):
        for ch in take['channels']:
            target=ch['target']
            if target.get('node')!=node or target.get('path')!='weights':continue
            check(take.get('name')not in TAKES and take.get('name'),'visibility: weight track in standard set')
            off.append(take['name'])
    spread=0.;refs=set();obj=copy.copy(g);obj.main=[]
    for pr in g.main:
        check(len(pr.get('targets',[]))==1 and list(pr['targets'][0])==['POSITION'] and not pr.get('extensions'),
              'visibility: unrelated deformation')
        i=pr['attributes']['POSITION'];j=pr['targets'][0]['POSITION']
        if (i,j)not in refs:
            x=g.get(i).astype(float);dx=g.get(j).astype(float)
            check(x.shape==dx.shape and x.ndim==2 and x.shape[1]==3 and len(x)>=20 and
                  np.isfinite(x).all()and np.isfinite(dx).all() and np.max(np.ptp(x,axis=0))>.01,
                  'visibility: degenerate base')
            radius=np.ptp(x+dx,axis=0)
            spread=max(spread,float(np.linalg.norm(radius)))
            check(spread<.000001,'visibility: not an all-vertex collapse')
            refs.add((i,j))
        obj.main.append({k:v for k,v in pr.items()if k!='targets'})
    need(all(set(p)^set(q)=={'targets'}and p['attributes']==q['attributes']and
          p['indices']==q['indices'] for p,q in zip(obj.main,g.main,strict=True)),'main projection')
    return obj,dict(node=node,source=g.m['sha256'],activity=sorted(off),switch=tags[0],
       collapseUM=round(spread*1.e6,7),primitives=len(g.main),accessors=sorted(map(list,refs)))
@functools.lru_cache(24)
def reduced(k,role):return project(s.source(k,role))
def build(h,b,trace,rec):
    Hu,hp=reduced(h,'H');Bu,bp=reduced(b,'B')
    used={k:f for k,f in [('H',hp),('B',bp)] if f is not None}
    check(bool(used),'visibility: empty projection')
    stamp=a.digest(a.pack(used))
    need(rec.get('visibility')in (True,stamp),'projection facts changed')
    trace['visibility']=used
    def source(k,role):
        if k==h and role=='H':return Hu
        if k==b and role=='B':return Bu
        raise ValueError('unexpected projection')
    make=s.rg.clone(s.build,source=source)
    data,item=make(h,b,trace,inherit=rec.get('inherited'),split=divide97.split if rec['path']=='divide'else None)
    gl=s.glb(data)
    metadata=gl.g['asset']['extras']['assembly46'];actor=metadata['mainNode']
    takes=[z['name'] for z in gl.g.get('animations',[])]
    need(len(takes)==item['native']and set(takes)<=TAKES and len(set(takes))==len(takes),'projection scope')
    need(not any(p.get('targets') for p in gl.g['meshes'][gl.ns[actor]['mesh']]['primitives']),'mixed body shape')
    need(not any(c['target'].get('node')==actor and c['target']['path']=='weights'
             for n in gl.g.get('animations',[])for c in n['channels']),'unbound body weights')
    item['notes'].insert(0,'保留常用动作的可见造型。特殊演出中的整套切换未带入。')
    return data,item
