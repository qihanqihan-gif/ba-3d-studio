"""Trace complete accessory islands across the old head/body cut. No ID-based rules."""
import numpy as np
import re
from islands70 import components
from ownership70 import digest
def plan(s):
 s.accessory71=[];s.transferred71=set();s.mount71=set()
 j=s.main_attr('JOINTS_0');w=s.main_attr('WEIGHTS_0')
 border={int(q) for k in range(8) for t in [0,1] for q in s.slots[k][t]}
 def linked(v):return {s.joints[int(k)] for k in np.unique(j[v][w[v]>0])}
 def under(n):
  path=[]
  while n in s.parents and not s.name(n).startswith('Bip001 '):
   if n in path or len(path)>=8 or set(s.ns[n])-{'name','translation','rotation','scale','children'}:return [],None
   path.append(n);n=s.parents[n]
  return path,n
 def family(n,rx,root):
  path,a=under(n)
  return path and a is not None and s.name(a)==root and all(re.fullmatch(rx,s.name(k),re.I) for k in path)
 def ids(t):return set(map(int,t.ravel()))
 def move(i,which,rows,rule,shared,nodes):
  src=s.parts[i][which];dest=s.parts[i][1-which]
  keep=np.ones(len(src),bool);keep[rows]=False
  part=src[~keep];v=np.unique(part);original=s.get(s.main[i]['indices']).reshape(-1,3)
  if not len(rows) or not border.isdisjoint(v):raise ValueError('neck accessory')
  if not np.isfinite(w[v]).all() or (w[v]<0).any() or not np.allclose(w[v].sum(1),1,atol=.0001):raise ValueError('invalid attachment weights')
  if not ids(part).isdisjoint(ids(src[keep])):raise ValueError('accessory would tear')
  if any(not ids(part).isdisjoint(ids(x[which])) for k,x in enumerate(s.parts) if i!=k):raise ValueError('shared across materials')
  pair=[src[keep],np.vstack((dest,part))]
  if which:pair.reverse()
  if len(pair[0])+len(pair[1])!=len(original) or not ids(pair[0]).isdisjoint(ids(pair[1])):raise ValueError('unresolved split')
  s.parts[i]=tuple(pair)
  s.accessory71.append(dict(rule=rule,primitive=i,owner='HB'[1-which],faces=len(part),vertices=len(v),shared=shared,indexHash=digest(part),bones=sorted(s.name(n) for n in nodes)))
 # No use of nearest geometry across materials. An exact shared index away from the collar is decisive.
 for i,(p,(h,b)) in enumerate(zip(s.main,s.parts)):
  if not len(b) or p['attributes']!=s.main[0]['attributes'] or p.get('targets') or p.get('mode',4)!=4 or 'extensions'in p:continue
  if not s.g['materials'][p['material']]['name'].lower().endswith('_body'):continue
  shared=ids(h)&ids(b)
  if not shared or border&shared:continue
  mixed=[(r,v,linked(v)) for r,v in components(np.vstack((h,b)),s.pos) if not shared.isdisjoint(v)]
  if not mixed or any(not (r.min()<len(h)<=r.max()) or not border.isdisjoint(v) for r,v,_ in mixed):continue
  seed=set.union(*(m[2] for m in mixed))
  old=seed&s.headset
  if not old or s.m['head'] in old:continue
  # A wire or cord with a chest end. Keep the earbud / decorative end with its wire.
  if all(family(n,r'bone_(earphone|hair_Acc)_\w+','Bip001 Head') for n in old):
   other=seed-old
   if not other or not all(s.name(n) in {'Bip001 Spine1','Bip001 Neck','Bip001 L Clavicle','Bip001 R Clavicle'} or family(n,r'bone_earphone_\w+','Bip001 Spine1') for n in other):continue
   if not all(len(v)<=96 and (r>=len(h)).sum()>(r<len(h)).sum() for r,v,_ in mixed):continue
   mask=np.isin(j,[s.joints.index(n) for n in old])
   rows=np.flatnonzero(((mask*w).sum(1)[h]>.99999).all(1))
   if len(rows)>256 or not len(rows) or linked(np.unique(h[rows]))!=old:continue
   if not shared<=ids(h[rows]) or any(old&linked(np.unique(u)) for k,(u,_) in enumerate(s.parts) if k!=i):continue
   if old&linked(np.unique(np.delete(h,rows,axis=0))):continue
   move(i,0,rows,'body-cord',len(shared),old)
   s.transferred71.update(old)
  # A hat and ribbon share attachment points, yet part of the ribbon follows the neck.
  elif all(family(n,r'bone_hat\w*','Bip001 Head') for n in old) and seed-old and all(family(n,r'bone_hat\w*','Bip001 Neck') for n in seed-old):
   rows=[];aux=set()
   for r,v in components(b,s.pos):
    if not border.isdisjoint(v) or len(r)>256:continue
    nodes=linked(v);neck={n for n in nodes if family(n,r'bone_hat\w*','Bip001 Neck')}
    group=neck|{n for n in nodes if family(n,r'bone_hat\w*','Bip001 Head')}
    if not neck or any(s.name(n) not in {'bone_mouth','Bip001 Head','Bip001 Spine1'} for n in nodes-group):continue
    f=(w[v]*np.isin(j[v],[s.joints.index(n) for n in group])).sum(1)
    if f.min()<.70 or f.mean()<.98:continue
    rows.extend(r);aux|=neck
   if not shared<=ids(b[rows]) or not aux:continue
   if len(h)<len(rows) or not all(family(n,r'bone_hat\w*','Bip001 Head') for n in linked(np.unique(h))):continue
   move(i,1,rows,'neck-ribbon',len(shared),aux)
   s.aux70.update(aux);s.mount71.add(s.m['neck'])
 # A lock of hair parented to a clavicle also owns a small, otherwise detached clip.
 for i,(p,(h,b)) in enumerate(zip(s.main,s.parts)):
  if not len(h) or len(b) or not s.g['materials'][p['material']]['name'].lower().endswith('_hair') or p.get('targets'):continue
  outside=linked(np.unique(h))-s.headset
  hair={n for n in outside if any(family(n,r'bone_hair\w*','Bip001 '+side+' Clavicle') for side in ('L','R'))}
  if not hair:continue
  mounts={under(n)[1] for n in hair}
  if len(mounts)!=1:continue
  extra={n for n in outside-hair if s.name(n) not in ('Bip001 Spine1','Bip001 Spine','Bip001 Neck','Bip001 Pelvis')}
  if not all(family(n,r'bone_\w*skirt\w*','Bip001 Pelvis') for n in extra):continue
  if any(not border.isdisjoint(v) or not (linked(v)&s.headset) for r,v in components(h,s.pos) if linked(v)&hair):continue
  for q,(a,(t,u)) in enumerate(zip(s.main,s.parts)):
   if not len(u) or not s.g['materials'][a['material']]['name'].lower().endswith('_body') or a.get('targets') or a['attributes']!=p['attributes'] or a.get('mode',4)!=4:continue
   rows=[k for r,v in components(u,s.pos) if linked(v)<=hair and len(r)<=128 for k in r]
   if not rows or len(rows)>128 or any(hair&linked(np.unique(f)) for l,(_,f) in enumerate(s.parts) if l!=q):continue
   if hair&linked(np.unique(np.delete(u,rows,axis=0))):continue
   move(q,1,rows,'clavicle-lock',0,hair)
   s.transferred71.update(hair);s.aux70.update(hair|extra);s.mount71.update(mounts)
 return s.accessory71
def mount(H,B,lut):
 for n in H.mount71:
  name=H.name(n)
  if name=='Bip001 Neck':
   if lut[H].get(n)!=lut[B][B.m['neck']]:raise ValueError('neck anchor mismatch')
   continue
  if name not in ('Bip001 L Clavicle','Bip001 R Clavicle'):raise ValueError('unverified mount')
  j,=[i for i in lut[B] if B.name(i)==name]
  if H.name(H.parents[n])!='Bip001 Spine1' or lut[H].get(H.parents[n])!=lut[B][B.parents[j]]:raise ValueError('clavicle ancestry')
  if lut[H].setdefault(n,lut[B][j])!=lut[B][j]:raise ValueError('ambiguous clavicle')
