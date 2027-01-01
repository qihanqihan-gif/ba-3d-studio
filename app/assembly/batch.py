"""Two-way real assembly with a fixed control. Never falls back to a different character or downloads assets."""
from sources import *
import traceback,collections,re,math
os.environ['OPENBLAS_NUM_THREADS']='1'
os.environ['OMP_NUM_THREADS']='1'
from build49 import r, Source49, assemble
import numpy as np
rows={m['id']:m for m in read(P/'inputs.json')}
verified=set(rows)
anchor='ap9dTY_mLr2sHn2e'
assert rows[anchor]['label']=='夏' and anchor in verified
def raw(uid):
 assert uid in verified
 digest=rows[uid]['sha256']
 path=K/'inputs'/(digest+'.glb')
 assert path.resolve(strict=True)==path
 data=path.read_bytes()
 assert sha(data)==digest
 return data
class Actual(Source49):
 """Byte-input equivalent of rig46.Input, with no network/cache writes or special cases keyed by label."""
 def __init__(self,uid,tag,data):
  row=rows[uid]
  self.m=row; self.tag=tag
  r.GLB.__init__(self,data)
  n=self.ns[row['body']]
  self.main=self.g['meshes'][n['mesh']]['primitives']
  skin=self.g['skins'][n['skin']]
  self.joints=skin['joints']
  self.headset=set(r.desc(self.ns,row['head']))
  self.head=self.world(row['head'])
  self.inv=self.get(skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
  self.bind=np.array([self.world(j) for j in self.joints])@self.inv
  self.byName={self.name(j):j for j in self.joints}
  assert len(self.byName)==len(self.joints),'duplicate joint names'
  assert self.parents[row['head']]==row['neck'],'neck hierarchy'
  self.score=np.isin(self.main_attr('JOINTS_0'),[i for i,j in enumerate(self.joints) if j in self.headset])
  self.score=(self.score*self.main_attr('WEIGHTS_0')).sum(axis=1)
  self.ring()
 def ring(self,debug=False):
  if not hasattr(self,'slots'):super().ring(debug)
def err(e):
 t=traceback.extract_tb(e.__traceback__)[-1]
 return {'at':Path(t.filename).name+':'+str(t.lineno),'why':type(e).__name__+': '+(str(e) or t.line)[:124]}
def rootkind(src):
 loc=src['location']
 if loc:return loc[-1]
 return src['group']
def partscan(gl,main):
 # Restrict to vertices actually referenced by triangles. A glTF may give several primitives the same accessor.
 N=gl.ns; named=gl.name
 core=re.compile(r'^(?:bip001)?(?:head|neck|hips|pelvis|spine\d*|[lr](?:hand|foot|thigh|calf|upperarm|forearm|clavicle))$')
 canon=lambda s:re.sub('[_. -]','',s.lower())
 roles={}
 for i in range(len(N)):
  s=canon(named(i))
  if re.fullmatch(r'(?:bip001|bone)?tail[lr]?\d*',s):roles[i]='tail'
  elif re.fullmatch(r'bone(?:(?:cat|mouse|bunny|rabbit|fox)?ear[lr]|[lr]ear)\d*',s):roles[i]='ear'
  elif re.fullmatch(r'(?:bone)?mask[lr]?\d*',s):roles[i]='mask'
  elif m:=re.match(r'bone(hair|bag|coat|skirt)',s):roles[i]=m[1]
 w=np.zeros((2,len(N)))
 for i,n in enumerate(N):
  if 'mesh' not in n or 'skin' not in n:continue
  js=gl.g['skins'][n['skin']]['joints']
  for pr in gl.g['meshes'][n['mesh']]['primitives']:
   a=pr['attributes'];ix=gl.get(a['JOINTS_0']);wt=gl.get(a['WEIGHTS_0'])
   used=np.unique(gl.get(pr['indices'])) if 'indices'in pr else np.arange(len(ix))
   assert not any(k in a for k in ['JOINTS_1','WEIGHTS_1'])
   assert np.all(np.isfinite(wt[used])) and wt[used].min()>=0 and ix[used].max()<len(js)
   w[int(i!=main),js]+=np.bincount(ix[used].ravel(),weights=wt[used].ravel(),minlength=len(js))
 groups=[]
 for i,role in roles.items():
  if roles.get(gl.parents.get(i))==role:continue
  j=gl.parents.get(i)
  while j is not None and not core.fullmatch(canon(named(j))):j=gl.parents.get(j)
  mount=canon(named(j)) if j is not None else ''
  own='head' if mount in ('bip001head','head') else 'pelvis' if mount in ('bip001pelvis','pelvis','hips','bip001hips') else 'other'
  ids=[u for u in r.desc(N,i) if roles.get(u)==role]
  weighted=[u for u in ids if w[0,u]>1e-5]
  actions=[];switch=[]
  for a in gl.g.get('animations',[]):
   if a['name'] not in r.TAKES:continue
   for ch in a['channels']:
    if ch['target'].get('node') not in ids:continue
    if ch['target']['path']=='rotation':actions.append(a['name'])
    if ch['target']['path']=='scale':
     s=a['samplers'][ch['sampler']];vs=gl.get(s['output'])
     if s.get('interpolation')=='CUBICSPLINE':vs=vs[1::3]
     switch.extend(abs(vs).max(axis=1).tolist())
  groups.append(dict(role=role,name=named(i),anchor=named(j) if j is not None else '',owner=own,
    direct=j is not None and j==gl.parents.get(i),joints=len(ids),weighted=len(weighted),
    active=[named(q) for q in weighted],auxOnly=not weighted and bool(w[1,ids].sum()>1e-5),
    rotation=sorted(set(actions)),switch=bool(switch and min(switch)<.00101 and max(switch)>.5)))
 return groups
def check(gl,info):
 g=gl.g;assert len(g['skins'])==1
 live=set()
 for root in g['scenes'][g.get('scene',0)]['nodes']:
  for i in r.desc(gl.ns,root):
   assert i not in live,'duplicate node path'
   live.add(i)
 assert set(g['skins'][0]['joints'])<=live
 assert all(i in live for i,n in enumerate(gl.ns) if 'mesh' in n)
 for a in g.get('animations',[]):
  for ch in a['channels']:
   assert ch['target']['node'] in live
   t=gl.get(a['samplers'][ch['sampler']]['input']).flatten()
   assert t[0]>=0 and np.all(np.diff(t)>0)
 assert len(info['seam'])==8
 return partscan(gl,info['mainNode'])
