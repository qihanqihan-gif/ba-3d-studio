"""Scale only the coordinates of a single static, non-skinned pendant.
No raw joint, controller, skin, mask or source file can enter this transform.
"""
from pathlib import Path
import copy, functools, sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import adorn91 as ad, numpy as np, rules91 as rg
r=ad.r
def point(m,p):
    return p@m[:3,:3].T+m[:3,3]
def normal(m,n):
    v=n@np.linalg.inv(m[:3,:3]);ll=np.linalg.norm(v,axis=1)
    need((ll>1.e-8).all(),'missing normal')
    return v/ll[:,None]
def slots(s):
    root=[i for i,n in enumerate(s.ns)if n.get('name')=='HaloRoot']
    if len(root)!=1:return None
    ch=[i for i in s.ns[root[0]].get('children',[]) if 'mesh'in s.ns[i]]
    if len(ch)!=1:return None
    leaf=ch[0];n=s.ns[leaf]
    if 'scale'not in n or any(x in n for x in ['matrix','skin','children','weights','extensions']):return None
    if 'halo'not in n.get('name','').lower()or ad.special(s):return None
    sc=np.asarray(n['scale'],dtype=float)
    if not (sc.shape==(3,) and np.isfinite(sc).all()and .03<=np.min(abs(sc))and np.max(abs(sc))<=4):return None
    if np.max(abs(sc-1))<1e-5:return None
    if any(leaf in skin['joints']for skin in s.g['skins']):return None
    if any(c['target'].get('node')==leaf for anim in s.g.get('animations',[])for c in anim['channels']):return None
    if sum(m.get('mesh')==n['mesh']for m in s.ns)!=1:return None
    mesh=s.g['meshes'][n['mesh']]
    if len(mesh['primitives'])!=1 or set(mesh)-{'name','primitives','extras'}:return None
    pr=mesh['primitives'][0];attrs=pr['attributes']
    if not({'POSITION','NORMAL'}<=set(attrs)<={'POSITION','NORMAL','TEXCOORD_0','TEXCOORD_1'}):return None
    if set(pr)-{'attributes','material','mode','indices'}or pr.get('mode',4)!=4 or 'indices'not in pr:return None
    for key,ix in attrs.items():
        acc=s.g['accessors'][ix]
        if acc['componentType']!=5126 or 'sparse'in acc or acc.get('normalized'):return None
    if s.g['accessors'][pr['indices']]['componentType']not in (5121,5123,5125):return None
    return leaf,n,sc,pr
def prepare(s):
    info=slots(s)
    if info is None:return None
    leaf,n,sc,pr=info;v=pr['attributes']
    w=r.Writer();w.g=copy.deepcopy(s.g);w.ns=w.g['nodes'];w.bin=bytearray(s.bin)
    w.ns[leaf].pop('scale')
    new=w.g['meshes'][n['mesh']]['primitives'][0]
    p=s.get(v['POSITION']).astype(float);norm=s.get(v['NORMAL']).astype(float)
    need(len(p)==len(norm)and len(p)>0 and len(p)<=8192,'ambient scale limit')
    tri=s.get(pr['indices']).reshape(-1,3)
    need(tri.min()>=0 and tri.max()<len(p),'bad index')
    new['attributes']['POSITION']=w.acc(p*sc,5126,34962)
    new['attributes']['NORMAL']=w.acc(normal(np.diag([*sc,1.]),norm),5126,34962)
    flip=bool(np.prod(sc)<0)
    if flip:new['indices']=w.acc(tri[:,[0,2,1]].reshape(-1),s.g['accessors'][pr['indices']]['componentType'],34963)
    working=r.GLB(w.done())
    cert=ad.special(working)
    if not cert:return None
    need(leaf==cert[1] and ad.isrigid(working.world(leaf)),'nonrigid escaped')
    return working,dict(leaf=leaf,s=sc.tolist(),reversed=flip,verts=len(p),triangles=len(tri))
def derive(data,h,b):
    src=ad.raw(h);result=prepare(src)
    need(result is not None,'not an isolated leaf')
    draft,note=result
    run=rg.clone(ad.derive,raw=lambda k:draft if k==h else ad.raw(k))
    out,receipt=run(data,h,b)
    if not receipt['halo']:return out,receipt
    gl=r.GLB(out)
    i=note['leaf'];k=receipt['haloNodes'][1]
    def matrices(s,i):
        head=[j for j,v in enumerate(s.ns)if v.get('name')=='Bip001 Head']
        need(len(head)==1,'source head ambiguous')
        q=s.g['meshes'][s.ns[i]['mesh']]['primitives'][0]
        return np.linalg.inv(s.world(head[0]))@s.world(i),{name:s.get(ix).astype(float)for name,ix in q['attributes'].items()},s.get(q['indices']).reshape(-1,3),q
    A,v,x,original=matrices(src,i);B,w,y,dest=matrices(gl,k)
    need(ad.isrigid(B)and ad.isrigid(gl.world(k)) and 'scale'not in gl.ns[k]and 'skin' not in gl.ns[k],'scale propagated')
    need(np.array_equal(x[:,[0,2,1]]if note['reversed']else x,y),'winding lost')
    need(set(v)==set(w)and all(np.array_equal(v[a],w[a])for a in v if a.startswith('TEXCOORD')),'uv changed')
    e=float(np.max(np.linalg.norm(point(A,v['POSITION'])-point(B,w['POSITION']),axis=1)))
    n=float(np.max(np.linalg.norm(normal(A,v['NORMAL'])-normal(B,w['NORMAL']),axis=1)))
    need(e<3e-6 and n<3e-6,'wrong rotation or space')
    def pixels(s,pr):
        mat=s.g['materials'][pr['material']]
        idx=mat['pbrMetallicRoughness'].get('baseColorTexture',{}).get('index')
        if idx is None:return None
        return digest(s.view(s.g['images'][s.g['textures'][idx]['source']]['bufferView']))
    need(pixels(src,original)==pixels(gl,dest),'changed halo texture')
    note.update(maxPositionMM=e*1000,maxNormal=n,texture=pixels(gl,dest))
    receipt['bakeProof']=note
    return out,receipt
