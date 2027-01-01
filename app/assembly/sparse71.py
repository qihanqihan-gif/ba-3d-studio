"""Probe an alternative only for isolated hair outliers. Never patch the raw accessor."""
import numpy as np, re, hashlib
from islands70 import components
from ownership70 import digest
from copy import copy
def propose(s):
 if s.accessory71 or s.components70 or s.tag!='H':return
 js=s.main_attr('JOINTS_0');ws=s.main_attr('WEIGHTS_0')
 external=np.array([n not in s.headset and s.name(n) not in {'Bip001 Pelvis','Bip001 Spine','Bip001 Spine1','Bip001 Neck'} for n in s.joints])
 limb=re.compile(r'Bip001 [LR] (Clavicle|UpperArm|Forearm|Hand|Thigh|Calf)|Bip001_B_[LR] UpperArm Twist|bone_(handgun|wing_\w+|\w*skirt\w*)',re.I)
 score=(ws*external[js]).sum(1)
 border={int(q) for k in range(8) for side in (0,1) for q in s.slots[k][side]}
 for i,(p,(h,b)) in enumerate(zip(s.main,s.parts)):
  if not len(h) or len(b) or not s.g['materials'][p['material']]['name'].lower().endswith('_hair'):continue
  if p.get('mode',4)!=4 or 'extensions' in p or p['attributes']!=s.main[0]['attributes']:continue
  active=np.unique(h);vs=active[score[active]>0]
  if not len(vs) or len(vs)>32 or len(vs)>.025*len(active) or score[vs].max()>1/3:continue
  if not border.isdisjoint(vs) or any(np.isin(u,vs).any() for k,pair in enumerate(s.parts) if i!=k for u in pair):continue
  if any(t.keys()!={'POSITION'} or np.any(s.get(t['POSITION'])[vs]) for t in p.get('targets',[])):continue
  donors=[s.name(s.joints[k]) for k in np.unique(js[vs][(ws[vs]>0)&external[js[vs]]])]
  if not all(limb.fullmatch(n) for n in donors):continue
  left=[s.joints[k] for k in np.unique(js[vs][(ws[vs]>0)&~external[js[vs]]])]
  if not left or not all(n in s.headset and 'hair' in s.name(n).lower() for n in left):continue
  if not np.allclose(ws[vs].sum(1),1,atol=1e-5) or np.any(ws[vs]<0):continue
  # Require whole local neighborhoods on hair, excluding boundary and mixed primitives.
  ring=h[np.isin(h,vs).any(1)];vicinity=np.unique(ring)
  if not border.isdisjoint(vicinity):continue
  clean=vicinity[score[vicinity]==0]
  if not len(clean) or any(not set(v)&set(clean) for _,v in components(ring,s.pos)):continue
  if not all(any(np.any((js[clean]==s.joints.index(n))&(ws[clean]>0)) for n in [s.joints[k] for k in js[v][(ws[v]>0)&~external[js[v]]]]) for v in vs):continue
  nw=ws[vs].copy();nw[external[js[vs]]]=0;nw/=nw.sum(1,keepdims=True)
  if not np.isfinite(nw).all():continue
  yield dict(primitive=i,vertices=vs.tolist(),indices=digest(ring),donors=donors,peak=float(score[vs].max()),neighbors=len(clean),weights=hashlib.sha256(nw.astype('<f4').tobytes()).hexdigest()),nw
def apply(s,proof):
 (rec,nw),=propose(s)
 assert rec==proof
 h=copy(s)
 v=rec['vertices'];i=rec['primitive'];pr=s.main[i];key=pr['attributes']['WEIGHTS_0']
 out=s.get(key).copy();out[v]=nw;out.setflags(write=False)
 h.get=lambda k:out if k==key else s.get(k)
 # Positions, normals and deltas are always computed from the untouched input's bind frames.
 h.pre=s.pre
 h.patch71=rec
 return h
