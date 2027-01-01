"""Reattach an independently skinned lower body when both feet are absent from the main skin."""
from copy import deepcopy
import hashlib
import numpy as np
import adorn91 as A

r=A.r
HIPS='Bip001 Pelvis'
FEET={'Bip001 L Foot','Bip001 R Foot'}
def check(ok,note):
    if not ok:raise ValueError(str(note))
def identify(s):
    def bones(n):
        return {s.name(j) for j in s.g['skins'][n['skin']]['joints']}
    def parts(n):return s.g['meshes'][n['mesh']]['primitives']
    body=[n for n in s.ns if 'mesh' in n and 'skin' in n and len(parts(n))>1 and
          {'Bip001 Head',HIPS}<=bones(n)]
    if len(body)!=1 or bones(body[0]) & FEET:return None
    nodes=[(i,n)for i,n in enumerate(s.ns) if 'mesh' in n and 'skin' in n
            and FEET|{HIPS,'Bip001 L Calf','Bip001 R Calf'}<=bones(n) and 'Bip001 Head' not in bones(n)]
    if not nodes:return None
    check(len(nodes)==1,'ambiguous lower-body meshes')
    (i,n),=nodes
    check(i in s.g['scenes'][s.g.get('scene',0)]['nodes'] and set(n)<= {'skin','mesh','name'},'not isolated')
    check(not any(c['target'].get('node')==i for a in s.g.get('animations',[])for c in a['channels']),'visibility or independent motion')
    pr,=parts(n)
    check(pr['material'] in {p['material']for p in parts(body[0])},'unshared material')
    check(set(pr)<={'indices','material','attributes','mode'} and pr.get('mode',4)==4,'special primitive')
    return n
def bind(s,skin):
    return s.get(skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
def derive(data,s):
    n=identify(s)
    check(n is not None,'missing secondary leg skin')
    old=r.GLB(data)
    main,=old.g['skins']
    node,=[j for j in old.ns if j.get('skin')==0 and j.get('name')=='Assembly_Body']
    check(not FEET.intersection(old.name(j)for j in main['joints']),'already represented')
    pr,=s.g['meshes'][n['mesh']]['primitives']
    skin=s.g['skins'][n['skin']]
    src=skin['joints']
    a=pr['attributes']
    check(set(a)=={'POSITION','NORMAL','TEXCOORD_0','JOINTS_0','WEIGHTS_0'},'unsupported schema')
    vs={k:s.get(v)for k,v in a.items()}
    ix=vs['JOINTS_0'];wt=vs['WEIGHTS_0'];tri=s.get(pr['indices'])
    check(ix.max()<len(src) and wt.min()>=0 and np.max(abs(wt.sum(1)-1))<1e-5,'skin weights')
    check(len(tri)%3==0 and tri.max()<len(wt) and len(tri)>0,'indices')
    active={s.name(src[i])for i in np.unique(ix[wt>0])}
    check(FEET|{HIPS,'Bip001 R Calf','Bip001 L Calf'}<=active,'inactive legs')
    ref=s.g['materials'][pr['material']]
    mat,=[k for k,m in enumerate(old.g['materials']) if m.get('name')==ref['name']]
    def material(g,m):
        v=deepcopy(m)
        tex=v['pbrMetallicRoughness']['baseColorTexture']
        image=g.g['textures'][tex.pop('index')]['source']
        return v,hashlib.sha256(g.view(g.g['images'][image]['bufferView'])).digest()
    check(material(old,old.g['materials'][mat])==material(s,ref),'body texture mismatch')
    W=r.Writer()
    W.g=deepcopy(old.g);W.ns=W.g['nodes'];W.bin=bytearray(old.bin)
    dest=W.g['skins'][0];joints=dest['joints'];previous=len(joints)
    inverse=list(bind(old,main).transpose(0,2,1).reshape(-1,16))
    mapping=[]
    for j in src:
        target,=[k for k in range(len(old.ns)) if old.name(k)==s.name(j)]
        check(np.max(abs(s.world(j)-old.world(target)))<1e-5,'joint reference mismatch')
        if target not in joints:
            joints.append(target);inverse.append(np.linalg.inv(old.world(target)).T.reshape(-1))
        mapping.append(joints.index(target))
    check(len(set(mapping))==len(src) and len(joints)<65536,'ambiguous mapping')
    dest['inverseBindMatrices']=W.acc(inverse)
    tx=np.stack([s.world(i) for i in src])@bind(s,skin)
    check(np.max(abs(tx-tx[0]))<2e-5 and abs(np.linalg.det(tx[0,:3,:3])-1)<1e-5 and
          np.max(abs(tx[0,:3,:3].T@tx[0,:3,:3]-np.eye(3)))<2e-5,'unsupported bind offsets')
    rest=np.einsum('ij,ijkl->ikl',wt,tx[ix])
    points=np.c_[vs['POSITION'],np.ones(len(wt))]
    vs['POSITION']=np.einsum('ijk,ik->ij',rest,points)[:,:3]
    vs['NORMAL']=r.unit(np.einsum('ijk,ik->ij',rest[:,:3,:3],vs['NORMAL']))
    vs['JOINTS_0']=np.asarray(mapping)[ix]
    extra={'attributes':{k:W.acc(v,5123 if k=='JOINTS_0' else 5126,34962) for k,v in vs.items()},
           'indices':W.acc(tri,5123 if len(wt)<65536 else 5125,34963),'material':mat}
    W.g['meshes'][node['mesh']]['primitives'].append(extra)
    result=W.done();out=r.GLB(result)
    check(out.g['nodes']==old.g['nodes'] and out.g.get('animations')==old.g.get('animations') and
          out.g['materials']==old.g['materials'] and out.bin.startswith(old.bin),'unexpected changes')
    new=out.g['skins'][0]
    check(new['joints'][:previous]==main['joints'] and np.array_equal(bind(out,new)[:previous],bind(old,main)),'prior skin changed')
    for k,v in vs.items():check(np.array_equal(out.get(extra['attributes'][k]),v.astype(np.float32)),'attribute roundtrip')
    check(np.array_equal(out.get(extra['indices']),tri),'index roundtrip')
    # Compare the action of each weighted joint separately, before any animation is applied.
    # Each residual is measured in that joint's own space, so cancellation at rest cannot mask a bad assignment.
    local=np.c_[out.get(extra['attributes']['POSITION']),np.ones(len(wt))]
    errors=[]
    for i,t in enumerate(mapping):
        mask=((ix==i)&(wt>0)).any(1)
        if not mask.any():continue
        d=(points[mask]@bind(s,skin)[i].T)-(local[mask]@bind(out,new)[t].T)
        errors.append(float(np.max(np.linalg.norm(d[:,:3],axis=1)))*1000)
    check(max(errors)<.03,'joint-local drift above 0.03 mm')
    return result,dict(part=n['name'],vertices=len(wt),faces=len(tri)//3,joints=len(mapping),
                       added=len(joints)-previous,localMaxMM=max(errors))
