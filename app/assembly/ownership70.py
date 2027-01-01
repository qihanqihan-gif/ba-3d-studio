"""Resolve disconnected body details and supported secondary drivers on the source mesh."""
import re,hashlib
from copy import deepcopy
import numpy as np
from islands70 import components
TORSO={'Bip001 Pelvis','Bip001 Spine','Bip001 Spine1'}
CLOTH=re.compile(r'(?:bone_(?:[BLRF]_)?skirt\w*|bone_(?:cloth|haori|cardigan|backpack|chest)\w*|Bip001 [LR] (?:Thigh|Calf|Clavicle|UpperArm)|Joint [LR] UpperArm|Bone [LR] UpperArm Twist)',re.I)
def canon(s):
 return re.sub('[^a-z0-9]','',s.lower())
def support(s,i):
 """Follow only simple, transform-only secondary chains to a torso anchor."""
 path=[]
 while s.name(i) not in TORSO and i not in getattr(s,'mount71',()):
  if i in path or i in s.headset or i not in s.parents or len(path)>6: return None
  if set(s.ns[i])-{'name','translation','rotation','scale','children'}:return None
  path.append(i);i=s.parents[i]
 return path,i
def digest(rows):
 return hashlib.sha256(np.ascontiguousarray(rows,dtype='<u4').tobytes()).hexdigest()
def classify(s):
 stamp=[];aux=set()
 seam={int(v) for k in range(8) for side in (0,1) for v in s.slots[k][side]}
 for i,(pr,(t,b)) in enumerate(zip(s.main,s.parts,strict=True)):
  mat=s.g['materials'][pr['material']]['name']
  if not mat.lower().endswith('_hair') or not t.size or b.size or pr.get('mode',4)!=4:continue
  if pr['attributes']!=s.main[0]['attributes'] or 'extensions' in pr:continue
  if s.score[t].min()>.99999:continue
  j=s.main_attr('JOINTS_0');w=s.main_attr('WEIGHTS_0')
  owned=np.zeros(len(t),bool)
  # A trim sewn to an existing BODY primitive with the same vertex stream
  # is allowed to stay on the body. Never cut through a second head primitive.
  outside=set(int(v)for q,pair in enumerate(s.parts)if q!=i for v in pair[0].ravel())
  bodyshared=set(int(v)for q,pair in enumerate(s.parts)if q!=i for v in pair[1].ravel())
  if any(q['attributes']!=pr['attributes'] for q in s.main):continue
  for rows,vs in components(t,s.pos):
   if s.score[vs].min()>.99999 or not seam.isdisjoint(vs) or not outside.isdisjoint(vs):continue
   if not np.isfinite(w[vs]).all() or (w[vs]<0).any() or not np.allclose(w[vs].sum(1),1,atol=1e-4):raise ValueError('invalid component weights')
   nodes={s.joints[int(k)] for k in np.unique(j[vs][w[vs]>0])}
   ext={n for n in nodes if n not in s.headset and s.name(n) not in TORSO}
   if not ext:continue
   paths={n:support(s,n) for n in ext}
   if not all(paths.values()):continue
   cat=None
   if not (nodes&s.headset) and not pr.get('targets') and all(all(CLOTH.fullmatch(s.name(p)) for p in path) for path,_ in paths.values()):
    # Only full islands. Body details may use the very same texture as the hair.
    if len(rows)==len(t):continue
    cat='body-detail';owned[rows]=True
   elif (nodes&s.headset)=={s.m['head']} and not pr.get('targets') and all(
      s.name(anchor)=='Bip001 Spine1' and all('jacket' in canon(s.name(p)) for p in path)
      for path,anchor in paths.values()):
    # A continuous hair panel attached to Head at the top and coat chains below.
    # Do not move it to the body, duplicate the jacket mesh, or reweight it.
    y=s.pos[vs,1];q=s.score[vs]
    if min(q)>1e-5 or max(q)<.99999 or np.mean(q)<.15 or y[q>.99999].mean()<=s.head[1,3] or y[q<.00001].mean()>=s.head[1,3]:continue
    if len(vs)<16 or len(rows)==len(t):continue
    cat='shared-drape';aux.update(ext)
   elif min(s.score[vs])>=.875 and s.score[vs].mean()>=.95 and all(
      s.name(anchor)=='Bip001 Pelvis' and all('skirt' in canon(s.name(p)) for p in path)
      for path,anchor in paths.values()):
    cat='hair-skirt-tip';aux.update(ext)
   if cat and cat!='body-detail' and not bodyshared.isdisjoint(vs):raise ValueError('shared component')
   if cat:
    stamp.append(dict(primitive=i,material=mat,rule=cat,faces=len(rows),vertices=len(vs),indexHash=digest(t[rows]),
      outside=sorted(s.name(n) for n in ext),_rows=rows))
  if owned.any():
   if owned.all() or np.intersect1d(t[owned],t[~owned]).size:raise ValueError('ambiguous component')
   s.parts[i]=(t[~owned],t[owned])
 s.components70=stamp
 s.aux70=aux
 return s
def describe(s):
 return [{k:v for k,v in x.items() if k!='_rows'} for x in s.components70]
def attach(H,B,align,w,lut,joints,inverse):
 """Keep only the minimum source drivers. Compensate neutral rest frame once, below a shared ancestor."""
 if not H.aux70:return {},{}
 anchors={};mapping={}
 def put(parent,node):
  if any(x.get('name')==node['name'] for x in w.ns):raise ValueError('duplicate local support')
  index=len(w.ns);w.ns.append(node);w.ns[parent].setdefault('children',[]).append(index)
  return index
 def copy(i):
  if i in mapping:return mapping[i]
  if i in anchors:return anchors[i]
  if H.name(i) in TORSO or i in H.mount71:
   if i not in lut[H] or w.ns[lut[H][i]]['name']!=H.name(i):raise ValueError('torso anchor mismatch')
   bi,=[k for k,j in lut[B].items() if j==lut[H][i]]
   diff=np.linalg.inv(B.world(bi))@align@H.world(i)
   if not np.isfinite(diff).all() or np.linalg.norm(diff[:3,3])>.025 or np.linalg.norm(diff[:3,:3]-np.eye(3),ord=2)>.12 or not np.allclose(diff[:3,:3].T@diff[:3,:3],np.eye(3),atol=.00002):raise ValueError('incompatible support frame')
   anchors[i]=put(lut[H][i],dict(name=f'HeadAnchor70_{i}',matrix=diff.T.ravel().tolist()))
   return anchors[i]
  if i in lut[H] or i in H.headset or support(H,i) is None:raise ValueError('ambiguous support chain')
  parent=copy(H.parents[i])
  node={k:deepcopy(v) for k,v in H.ns[i].items() if k in ('translation','rotation','scale')}
  node['name']=f'HeadLink69_{i}'
  dst=put(parent,node);mapping[i]=lut[H][i]=dst
  m=align@H.world(i)
  if not np.isfinite(m).all() or abs(np.linalg.det(m[:3,:3])-1)>.0002:raise ValueError('support matrix')
  if i in H.aux70:
   inverse.append(np.linalg.inv(m).T.reshape(-1));joints.append(dst)
  return dst
 for i in sorted(H.aux70):copy(i)
 return mapping,anchors
def garment(B,lut):
 # The only opt-in right now is an actual skin-driven jacket chain below the torso.
 if not getattr(B,'coat70',[]):return []
 selected=set()
 for name in B.coat70:
  i=B.byName[name]
  route=support(B,i)
  if not route:continue
  chain,k=route
  if B.name(k) not in TORSO or not all(re.fullmatch('(?:bone_jacket_[A-Za-z0-9_]+|jacket_Root)',B.name(j),re.I) for j in chain):continue
  if all(j in lut for j in chain):selected.update(chain)
 return [dict(node=lut[j],name=B.name(j),role='garment',owner='body') for j in sorted(selected)]
