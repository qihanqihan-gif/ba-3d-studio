"""Promote a detached hat with an exclusive two-joint chain to the shared skin."""
import numpy as np
import re
from rig46 import TAKES,unit
def identify(h):
 hits=[]
 for i,n in enumerate(h.ns):
  if not ('mesh' in n and 'skin' in n and re.fullmatch(r'\w+_Hat_Outline',n.get('name',''),re.I)):continue
  skin=h.g['skins'][n['skin']];bones=skin['joints']
  if len(bones)!=2 or set(n)!={'mesh','skin','name'} or i in h.parents:continue
  base,tip=bones
  if base in h.joints or tip in h.joints or not set(bones)<=set(h.headset):continue
  if [h.name(x) for x in bones]!=['bone_hat01','bone_hat02'] or h.parents.get(base)!=h.m['head']:continue
  if h.ns[base].get('children')!=[tip] or h.ns[tip].get('children'):continue
  if any(set(j['joints'])&set(bones) for k,j in enumerate(h.g['skins']) if k!=n['skin']):continue
  if sum(o.get('skin')==n['skin']for o in h.ns)!=1:continue
  m=h.g['meshes'][n['mesh']]
  if m.get('name')!=n['name'] or len(m['primitives'])!=1:continue
  p=m['primitives'][0]
  if set(p)!={'attributes','indices','material'} or set(p['attributes'])!={'POSITION','NORMAL','TEXCOORD_0','JOINTS_0','WEIGHTS_0'}:continue
  ok=[]
  for a in h.g.get('animations',[]):
   if a['name'] not in TAKES:continue
   t=[c['target'] for c in a['channels'] if c['target']['node'] in [i,*bones]]
   if t==[dict(node=tip,path='rotation')]:ok.append(a['name'])
  if sorted(ok)!=sorted(TAKES):continue
  hits.append((i,p,bones,h.get(skin['inverseBindMatrices']).reshape(2,4,4).transpose(0,2,1)))
 if len(hits)==1:return hits[0]
def attach(h,align,w,lut,joints,inverse):
 src=identify(h)
 if src is None:return
 i,p,bones,bind=src
 rest=[h.world(x)@b for x,b in zip(bones,bind,strict=True)]
 assert np.allclose(rest[0],rest[1],atol=2e-6,rtol=0)
 m=align@rest[0];r=m[:3,:3]
 assert np.allclose(r.T@r,np.eye(3),atol=2e-5) and np.linalg.det(r)>.99999
 a={k:h.get(v).copy()for k,v in p['attributes'].items()};ix=h.get(p['indices']).flatten()
 j=a['JOINTS_0'];s=a['WEIGHTS_0']
 assert all(np.isfinite(v).all()for v in a.values()) and s.min()>=0 and np.allclose(s.sum(1),1,atol=1e-6,rtol=0)
 assert set(np.unique(j[s>0]))=={0,1} and ix.size%3==0 and ix.max()<len(j)
 targets=[lut[b] for b in bones]
 assert all(t not in joints and sum(x.get('name')==w.ns[t]['name']for x in w.ns)==1 for t in targets)
 a['POSITION']=a['POSITION']@r.T+m[:3,3];a['NORMAL']=unit(a['NORMAL']@r.T)
 a['JOINTS_0']=np.where(s>0,j.astype(np.int64)+len(joints),0)
 for t,b in zip(targets,bones):
  joints.append(t);inverse.append(np.linalg.inv(align@h.world(b)).T.ravel())
 out=dict(attributes={k:w.acc(v,5123 if k=='JOINTS_0' else 5126,34962)for k,v in a.items()},
          indices=w.acc(ix,5123 if len(j)<65536 else 5125,34963),material=w.mat(h,p['material']))
 name='Assembly_Headwear72'
 node=len(w.ns);w.ns.append(dict(name=name,skin=0,mesh=len(w.g['meshes'])))
 w.g['meshes'].append(dict(name=name,primitives=[out]));w.roots.append(node)
 return dict(source=i,node=node,joints=targets,faces=len(ix)//3,points=len(j))
def verify(h,g,info):
 rec=info.get('headwear72')
 if not rec:return
 src,p,bones,bind=identify(h)
 assert rec==g.g['asset']['extras']['assembly46']['headwear72'] and rec['source']==src
 n=g.ns[rec['node']];assert n['skin']==0 and n['name']=='Assembly_Headwear72'
 out,=g.g['meshes'][n['mesh']]['primitives']
 assert np.array_equal(g.get(out['indices']),h.get(p['indices']))
 assert g.g['materials'][out['material']]['name']==h.g['materials'][p['material']]['name']
 x,y=[{k:obj.get(v)for k,v in pr['attributes'].items()} for obj,pr in [(h,p),(g,out)]]
 assert all(np.array_equal(x[k],y[k])for k in ['TEXCOORD_0','WEIGHTS_0'])
 skin=g.g['skins'][0];ib=g.get(skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
 for k,(b,t) in enumerate(zip(bones,rec['joints'])):
  assert g.name(t)==h.name(b) and skin['joints'].count(t)==1
  assert np.allclose(g.world(t),np.array(info['headMatrix'])@h.world(b),atol=2e-6,rtol=0)
  slot=skin['joints'].index(t)
  affected=(x['JOINTS_0']==k)&(x['WEIGHTS_0']>0)
  assert np.array_equal(affected,(y['JOINTS_0']==slot)&(y['WEIGHTS_0']>0))
  # Equality of the per-joint points implies equality for every weighted pose.
  for key,hom in [('POSITION',1),('NORMAL',0)]:
   def local(a,m):return a[key]@m[:3,:3].T+hom*m[:3,3]
   assert np.allclose(local(x,bind[k]),local(y,ib[slot]),rtol=0,atol=3e-5)
 for clip in g.g.get('animations',[]):
  assert [c['target']for c in clip['channels'] if c['target']['node']in rec['joints']]==[dict(node=rec['joints'][1],path='rotation')]
