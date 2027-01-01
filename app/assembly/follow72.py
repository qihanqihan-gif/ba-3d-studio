"""Head-relative virtual joints. No visible donor body or second actor clock.
Only a narrow, fully attested hair island may take this fallback.
"""
import re, hashlib, functools
from copy import copy
import numpy as np
from sample72 import worlds
from rig46 import TAKES,matrix

BASE={'Bip001 Neck','Bip001 Pelvis','Bip001 Spine','Bip001 Spine1'}
def route(s,n):
 path=[]
 while s.name(n) not in BASE:
  if n in s.headset or n in path or len(path)>=5 or n not in s.parents or set(s.ns[n])-{'name','children','translation','rotation','scale'}:return
  path.append(n);n=s.parents[n]
 names=[s.name(i) for i in reversed(path)]
 if s.name(n)=='Bip001 Pelvis' and all(re.fullmatch(r'bone_(?:[BLRF]_)*skirt_\d+',x,re.I) for x in names):return 'skirt'
 if s.name(n)!='Bip001 Spine1':return
 if all(re.fullmatch(r'bone_wing_[LR]_\d+',x,re.I) for x in names):return 'wing'
 for side in 'LR':
  root=['Bip001 '+side+' Clavicle','Bip001 '+side+' UpperArm']
  if names in (root[:1],root,root+['Bip001 '+side+' Forearm'],root+['Bip001_B_'+side+' UpperArm Twist']):return 'shoulder'
def inspect(s):
 if s.tag!='H' or s.components70 or s.accessory71 or s.patch71:return
 if any(sum(c['name']==k for c in s.g['animations'])!=1 for k in TAKES):return
 j=s.main_attr('JOINTS_0');w=s.main_attr('WEIGHTS_0')
 ext=np.array([n not in s.headset and s.name(n) not in BASE for n in s.joints])
 score=(w*ext[j]).sum(1)
 border={int(q) for k in range(8) for side in (0,1) for q in s.slots[k][side]}
 found=[]
 for i,(p,(t,b)) in enumerate(zip(s.main,s.parts,strict=True)):
  if not t.size:continue
  v=np.unique(t);u=v[score[v]>0]
  if not len(u):continue
  if len(b) or not s.g['materials'][p['material']]['name'].lower().endswith('_hair'):return
  if p['attributes']!=s.main[0]['attributes'] or p.get('mode',4)!=4 or 'extensions' in p:return
  if len(u)>32 or len(u)>.025*len(v) or score[u].max()>1/3 or not np.allclose(w[u].sum(1),1,atol=1e-5) or (w[u]<0).any():return
  if any(np.isin(q,u).any() for idx,pair in enumerate(s.parts) if idx!=i for q in pair):return
  area=t[np.isin(t,u).any(1)]
  if not border.isdisjoint(area.ravel()):return
  if any(set(z)!={'POSITION'} or not np.isfinite(s.get(z['POSITION'])[v]).all() for z in p.get('targets',[])):return
  kept={s.joints[k] for k in np.unique(j[u][(w[u]>0)&~ext[j[u]]])}
  if not kept or not all(n in s.headset and 'hair' in s.name(n).lower() for n in kept):return
  ns=sorted(s.joints[k] for k in np.unique(j[u][(w[u]>0)&ext[j[u]]]))
  if not ns or not all(route(s,n) for n in ns) or len(ns)>6:return
  # A single virtual joint must not become the driver of an unrelated face/mouth mesh.
  for z in s.m['mouths']:
   for pr in s.g['meshes'][s.ns[z]['mesh']]['primitives']:
    a=pr['attributes'];q=np.unique(s.get(pr['indices']))
    if np.isin(s.get(a['JOINTS_0'])[q][s.get(a['WEIGHTS_0'])[q]>0],[s.joints.index(n) for n in ns]).any():return
  # Source inverse binds can disagree at a shared point. Only allow a
  # residual if a single virtual joint controls just that one corner.
  bindError=max(float(np.linalg.norm((s.bind[k]@np.r_[s.main_attr('POSITION')[q],1])[:3]-s.pos[q])) for q in u for k,z in zip(j[q],w[q]) if z>0)
  patch=bindError>0.000002
  if patch and (len(ns)!=1 or len(u)!=1 or p.get('targets') or score[u[0]]<.05):return
  found.append(dict(primitive=i,vertices=u.tolist(),basis=[s.name(n) for n in ns],source=ns,
      families=sorted(set(route(s,n) for n in ns)),peak=float(score[u].max()),morphs=len(p.get('targets',[])),
      compensate=bool(patch),area=hashlib.sha256(area.astype('<u4').tobytes()).hexdigest()))
 if len(found)==1:return found[0]

def trs(m):
 # Convert near-rigid affines via a vectorized largest-component quaternion.
 r=m[:,:3,:3];s=np.linalg.norm(r,axis=1)
 if not np.isfinite(m).all() or np.max(abs(s-1))>.0002:raise ValueError('invalid local scale')
 r=r/s[:,None,:]
 if np.max(abs(r.transpose(0,2,1)@r-np.eye(3)))>.0001 or np.linalg.det(r).min()<.9999:raise ValueError('non-rigid local motion')
 x,y,z=r[:,0,0],r[:,1,1],r[:,2,2]
 xy,xz,yz=r[:,0,1]+r[:,1,0],r[:,0,2]+r[:,2,0],r[:,1,2]+r[:,2,1]
 xw,yw,zw=r[:,2,1]-r[:,1,2],r[:,0,2]-r[:,2,0],r[:,1,0]-r[:,0,1]
 a=np.array([[1+x-y-z,xy,xz,xw],[xy,1-x+y-z,yz,yw],[xz,yz,1-x-y+z,zw],[xw,yw,zw,1+x+y+z]]).transpose(2,0,1)
 q=a[np.arange(len(m)),np.argmax(np.diagonal(a,axis1=1,axis2=2),axis=1)]
 q=q/np.linalg.norm(q,axis=1)[:,None]
 q[1:]*=np.cumprod(np.where(np.sum(q[1:]*q[:-1],axis=1)<0,-1,1))[:,None]
 return dict(translation=m[:,:3,3],rotation=q,scale=s)
def source_motion(s,rec,clip):
 take,=[a for a in s.g['animations'] if a['name']==clip]
 length=max(float(s.get(y['input'])[-1,0]) for y in take['samplers'])
 if not .01<length<60:raise ValueError('invalid hair clip duration')
 t=np.linspace(0,length,int(np.ceil(length*120))+1)
 g=worlds(s,take,t);parent=np.linalg.inv(g(s.m['head']))
 values={n:trs(parent@g(n)) for n in rec['source']}
 if rec['compensate']:
  # Preserve both rest geometry and the source deformed trajectory. Calculate
  # the lost contribution of each original inverse bind in the head frame.
  n,=rec['source'];v,=rec['vertices']
  raw=np.r_[s.main_attr('POSITION')[v],1];joined=np.r_[s.pos[v],1]
  residual=np.zeros((len(t),3));total=0
  for k,z in zip(s.main_attr('JOINTS_0')[v],s.main_attr('WEIGHTS_0')[v]):
   if z<=0:continue
   node=s.joints[k]
   diff=s.inv[k]@raw-np.linalg.solve(s.world(node),joined)
   residual+=float(z)*((parent@g(node))@diff)[:,:3]
   if node==n:total+=float(z)
  if total<.05 or not np.isfinite(residual).all():raise ValueError('uncertain local bind')
  values[n]['translation']+=residual/total
 return t/length,values
def prepare(s,rec):
 if inspect(s)!=rec:raise ValueError('invalid hair proof')
 h=copy(s);h.follow72=rec;h.source72=s
 return h
def attach(H,align,holder,w,lut,joints,inverse):
 rec=getattr(H,'follow72',None)
 if not rec:return
 links=[]
 for i in rec['source']:
  name='HairFollow72_'+str(i)
  if any(o.get('name')==name for o in w.ns):raise ValueError('duplicate hair follow')
  m=align@H.world(i)
  node={k:v[0].tolist() for k,v in trs((np.linalg.inv(H.head)@H.world(i))[None]).items()}
  node['name']=name
  if not np.allclose(align@H.head@matrix(node),m,atol=.000002,rtol=0):raise ValueError('virtual rest mismatch')
  dst=len(w.ns);w.ns.append(node);w.ns[holder].setdefault('children',[]).append(dst)
  lut[H][i]=dst;joints.append(dst);inverse.append(np.linalg.inv(m).T.ravel())
  links.append(dict(node=dst,name=H.name(i),source=i,weighted=True))
 return dict(**rec,links=links,holder=holder,hz=120)
def animate(H,report,name,total,w,channels,samplers):
 if not report:return
 phase,batch=bake(H,name)
 ticks=(total*phase).astype('<f4')
 if not np.all(np.diff(ticks)>0):raise ValueError('local phase timestamps')
 time=w.acc(ticks)
 for x in report['links']:
  for prop,v in batch[x['source']].items():
   channels.append(dict(sampler=len(samplers),target=dict(node=x['node'],path=prop)))
   samplers.append(dict(input=time,output=w.acc(v),interpolation='LINEAR'))
@functools.lru_cache(32)
def cached(source,clip):
 return source_motion(source,inspect(source),clip)
def bake(H,clip):
 return cached(H.source72,clip)
def verify(H,gl,info):
 r=info.get('support72')
 if not r:return
 assert r==gl.g['asset']['extras']['assembly46']['support72']
 skin=gl.g['skins'][0];joints=skin['joints']
 ib=gl.get(skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
 for x in r['links']:
  n=x['node'];i=x['source']
  assert gl.name(n)=='HairFollow72_'+str(i) and gl.parents[n]==r['holder'] and joints.count(n)==1
  assert np.allclose(gl.world(n),np.array(info['headMatrix'])@H.world(i),atol=2e-6,rtol=0)
  assert np.allclose(gl.world(n)@ib[joints.index(n)],np.eye(4),atol=2e-6,rtol=0)
 for take in gl.g.get('animations',[]):
  phase,batch=bake(H,take['name'])
  total=max(float(gl.get(y['input'])[-1,0]) for y in take['samplers'])
  for x in r['links']:
   channels=[c for c in take['channels'] if c['target']['node']==x['node']]
   assert len(channels)==3 and {c['target']['path'] for c in channels}==set(batch[x['source']])
   for c in channels:
    sm=take['samplers'][c['sampler']]
    assert sm['interpolation']=='LINEAR' and np.array_equal(gl.get(sm['input']).ravel(),(phase*total).astype('<f4'))
    assert np.array_equal(gl.get(sm['output']),batch[x['source']][c['target']['path']].astype('<f4'))
