"""Appearance pass for the derived player product. Never edits the assembled base.
Copy only a unique, inert, unskinned, rigid sibling halo. Do not synthesize particles.
Declare the original material's existing KHR texture transform if lost on serialization.
"""
import sys,copy,functools
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import bound91 as bd,rules91
import numpy as np
r=rules91.e.e.r
@functools.lru_cache(maxsize=1)
def sources():return sourcefiles()
def isrigid(m):
    return np.isfinite(m).all() and np.max(abs(m[3]-[0,0,0,1]))<2e-7 and abs(np.linalg.det(m[:3,:3])-1)<1e-5 and (np.abs(m[:3,:3].T@m[:3,:3]-np.eye(3))<1e-5).all()
def raw(h):
    key=sources()[h]['sha256'];path=F/'inputs'/(key+'.glb')
    need(path.resolve(strict=True)==path,'source path')
    data=path.read_bytes();need(digest(data)==key,'source hash')
    return r.GLB(data)
def special(s):
    idx=[i for i,n in enumerate(s.ns)if n.get('name')=='HaloRoot']
    if len(idx)!=1:return None
    a=idx[0];root=s.parents.get(a)
    if root not in s.g['scenes'][s.g.get('scene',0)]['nodes'] or root in s.parents:return None
    ch=s.ns[a].get('children',[])
    children=[i for i in ch if 'mesh'in s.ns[i]]
    if len(children)!=1 or any('mesh'in s.ns[x] or s.ns[x].get('children')for x in ch if x!=children[0]):return None
    b=children[0]
    if 'halo' not in s.name(b).lower() or any(k in s.ns[a] for k in ('mesh','skin')) or any(k in s.ns[b]for k in ('skin','children','weights')):return None
    head=[i for i,v in enumerate(s.ns)if v.get('name')=='Bip001 Head']
    if len(head)!=1:return None
    # A source travelling through a separate animated branch cannot use this shortcut.
    if any(c['target'].get('node')in [root,a,*ch] for t in s.g.get('animations',[])for c in t['channels']):return None
    if any(x in sk['joints'] for x in [a,b]for sk in s.g.get('skins',[])):return None
    if not all(isrigid(s.world(i))for i in [root,a,b,head[0]]):return None
    off=np.linalg.inv(s.world(head[0]))@s.world(a)
    if not isrigid(off) or not .075<np.linalg.norm(off[:3,3])<.85:return None
    mesh=s.g['meshes'][s.ns[b]['mesh']]
    if len(mesh['primitives'])!=1 or 'weights'in mesh:return None
    part=mesh['primitives'][0]
    if set(part)-{'material','attributes','mode','indices'} or part.get('mode',4)!=4 or 'indices'not in part or 'material'not in part:return None
    attrs=set(part['attributes'])
    if 'POSITION'not in attrs or attrs-{'POSITION','NORMAL','TEXCOORD_0','TEXCOORD_1','TANGENT'}:return None
    if any(s.g['accessors'][i].get('normalized') or 'sparse'in s.g['accessors'][i] for i in [*part['attributes'].values(),part['indices']]):return None
    mat=s.g['materials'][part['material']]
    if not set(mat.get('extensions',{}))<={'KHR_materials_unlit'} or any(k in mat for k in ['normalTexture','occlusionTexture','emissiveTexture']):return None
    pbr=mat.get('pbrMetallicRoughness',{})
    if 'metallicRoughnessTexture' in pbr:return None
    return a,b,off,part
def usage(g):
    ext=set()
    for m in g['materials']:
        ext.update(m.get('extensions',{}))
        for k,t in m.get('pbrMetallicRoughness',{}).items():
            if k.endswith('Texture'):ext.update(t.get('extensions',{}))
    return ext
def copyMat(src,w,m):
    new=copy.deepcopy(src.g['materials'][m])
    pbr=new.get('pbrMetallicRoughness',{})
    if 'baseColorTexture' in pbr:
        ref=pbr['baseColorTexture'];t=copy.deepcopy(src.g['textures'][ref['index']])
        need('extensions'not in t and 'source'in t,'unknown halo texture')
        im=copy.deepcopy(src.g['images'][t['source']]);im['bufferView']=w.view(src.view(im['bufferView']))
        t['source']=len(w.g['images']);w.g['images'].append(im)
        if 'sampler'in t:
            sampler=copy.deepcopy(src.g['samplers'][t['sampler']])
            t['sampler']=len(w.g['samplers']);w.g['samplers'].append(sampler)
        ref['index']=len(w.g['textures']);w.g['textures'].append(t)
    w.g['materials'].append(new)
    return len(w.g['materials'])-1
def derive(data,h,b):
    before=r.GLB(data)
    tag=before.g['asset']['extras']['assembly46']
    need('appearance91'not in tag and tag['headHash']==sources()[h]['sha256'] and tag['bodyHash']==sources()[b]['sha256'],'foreign or already derived source')
    src=raw(h)
    w=r.Writer();w.g=copy.deepcopy(before.g);w.ns=w.g['nodes'];w.bin=bytearray(before.bin)
    receipt={'base':digest(data),'halo':False,'extensions':[]}
    candidate=special(src)
    if candidate and not any('halo'in n.get('name','').lower()and ('mesh'in n or n.get('name')=='HaloRoot')for n in before.ns):
        a,leaf,off,part=candidate
        heads=[i for i in w.g['skins'][0]['joints']if before.name(i)=='Bip001 Head']
        need(len(heads)==1 and isrigid(before.world(heads[0])),'ambiguous assembled head')
        k=heads[0]
        newroot=len(w.ns);w.ns[k].setdefault('children',[]).append(newroot)
        w.ns.append(dict(name='HaloRoot',matrix=off.T.ravel().tolist(),children=[newroot+1]))
        node={x:copy.deepcopy(v)for x,v in src.ns[leaf].items()if x in ('name','matrix','scale','translation','rotation')};node['mesh']=len(w.g['meshes'])
        w.ns.append(node)
        def acc(i,target):return w.acc(src.get(i),src.g['accessors'][i]['componentType'],target)
        pr=dict(mode=4,indices=acc(part['indices'],34963),attributes={name:acc(key,34962)for name,key in part['attributes'].items()},material=copyMat(src,w,part['material']))
        idx=src.get(part['indices'])
        need(len(idx)%3==0 and idx.max()<len(src.get(part['attributes']['POSITION'])),'halo topology')
        w.g['meshes'].append(dict(name=src.name(leaf),primitives=[pr]))
        receipt.update(halo=True,haloNodes=[newroot,newroot+1],sourceNodes=[a,leaf],parent=k,triangles=len(idx)//3)
    declared=set(w.g.get('extensionsUsed',[]))
    add=usage(w.g)-declared
    need(add<={'KHR_texture_transform','KHR_materials_unlit'},'unproven GLB extension')
    if add:
        need(add<=set(src.g.get('extensionsUsed',[]))|set(raw(b).g.get('extensionsUsed',[])),'non-source extension')
        w.g['extensionsUsed']=sorted(add|declared);receipt['extensions']=sorted(add)
    if not receipt['halo']and not add:return data,receipt
    w.g['asset']['extras']['assembly46']['appearance91']=receipt
    out=w.done();q=r.GLB(out)
    for field in ('materials','textures','images','samplers','accessors','bufferViews','meshes','skins','animations','scenes'):
        old=before.g.get(field,[])
        need(q.g.get(field,[])[:len(old)]==old,'rewritten older asset '+field)
    need(q.bin.startswith(before.bin),'changed original weights, pixels, geometry or curves')
    for i,n in enumerate(before.ns):
        m=copy.deepcopy(q.ns[i])
        if i==receipt.get('parent'):
            need(m['children'].pop()==receipt['haloNodes'][0],'halo in wrong space')
            if 'children'not in n:del m['children']
        need(m==n,'skeleton changed')
    if receipt['halo']:
        anch=np.linalg.inv(q.world(k))@q.world(newroot+1)
        need(np.allclose(anch,off@np.linalg.inv(src.world(a))@src.world(leaf),rtol=0,atol=1e-7),'attachment shift')
        for key,t in part['attributes'].items():need(np.array_equal(q.get(pr['attributes'][key]),src.get(t)),'missing halo attribute')
        need(np.array_equal(q.get(pr['indices']),idx),'halo indices')
    need(usage(q.g)<=set(q.g.get('extensionsUsed',[])),'texture extension')
    bd.deepread(out,digest(out),h,b)
    return out,receipt
