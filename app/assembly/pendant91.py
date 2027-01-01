"""Normalize a static uniform HaloRoot with a single unskinned child.
Bake into the leaf's own accessory geometry only. No animated parent or reflected joint.
"""
from pathlib import Path
import sys,copy,types,functools
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import leaf91 as leaf,adorn91 as ad,rules91 as rg
import numpy as np
def normalize(s):
    ids=[i for i,n in enumerate(s.ns)if n.get('name')=='HaloRoot']
    if len(ids)!=1:return
    i=ids[0];n=s.ns[i];ch=n.get('children',[])
    if len(ch)!=1 or 'scale'not in n or set(n)-{'scale','name','children','translation','rotation'}:return
    fac=np.array(n['scale'],dtype=float);j=ch[0];p=s.ns[j]
    if not(fac.shape==(3,)and .3<=fac[0]<=2 and np.ptp(fac)<1e-7 and abs(fac[0]-1)>.0001):return
    if 'mesh'not in p or any(k in p for k in ['matrix','skin','children','weights']):return
    if any(c['target'].get('node')in (i,j,s.parents.get(i)) for t in s.g.get('animations',[])for c in t['channels']):return
    if any(i in sk['joints'] or j in sk['joints'] for sk in s.g.get('skins',[])):return
    w=ad.r.Writer();w.g=copy.deepcopy(s.g);w.ns=w.g['nodes'];w.bin=bytearray(s.bin)
    del w.ns[i]['scale']
    w.ns[j]['translation']=(np.array(p.get('translation',[0.,0.,0.]))*fac).tolist()
    w.ns[j]['scale']=(np.array(p.get('scale',[1.,1.,1.]))*fac).tolist()
    q=ad.r.GLB(w.done())
    delta=float(np.max(abs(s.world(j)-q.world(j))))
    need(delta<2e-7,'projected transform drift')
    if not leaf.prepare(q):return
    return q,dict(sourceIndex=i,leafIndex=j,rootScale=fac.tolist(),maxMatrixDelta=delta)
def derive(data,h,b):
    old=ad.raw(h);prep=normalize(old);need(prep is not None,'not a single static uniform accessory')
    s,note=prep
    proxy=types.SimpleNamespace(**{**vars(ad),'raw':lambda key:s if key==h else ad.raw(key)})
    out,a=rg.clone(leaf.derive,ad=proxy)(data,h,b)
    need(a['halo'] and a['bakeProof']['leaf']==note['leafIndex'],'pendant check')
    q=ad.r.GLB(out);j=note['leafIndex']
    pos=lambda src,k:src.get(src.g['meshes'][src.ns[k]['mesh']]['primitives'][0]['attributes']['POSITION'])
    head=lambda src:[i for i,m in enumerate(src.ns) if m.get('name')=='Bip001 Head'][0]
    def rel(v,k):return leaf.point(np.linalg.inv(v.world(head(v)))@v.world(k),pos(v,k))
    realError=float(np.max(np.linalg.norm(rel(old,j)-rel(q,a['haloNodes'][-1]),axis=1)))*1000
    need(realError<.003,'projected point drift')
    note.update(maxMM=realError);a['parentProof']=note
    return out,a
