"""060 fork of R27_046 rig46.compile_rig. Only additional joint verification and explicit take list."""
from rig46 import *
from neutral60 import neutralize
from carry68 import retain
import route73
from link73 import bind as bridge_head
import hat72,follow72,ownership70,accessories71,collar74
def compile_rig(B,H,sync,TAKES,trace=None):
 B.ring();H.ring()
 w=Writer();g=w.g;holder=None
 # Use the body's original Head transform. Graft the foreign head's child
 # bones and rigid halo below this joint. No duplicate transform hierarchies.
 align=B.head@np.linalg.inv(H.head)
 assert np.allclose(align[:3,:3].T@align[:3,:3],np.eye(3),atol=1e-5)
 align,fit71=collar74.plan(H,B,align)
 bh=B.m['head'];hh=H.m['head']
 lut={B:{},H:{}};joints=[];inverse=[]
 def add_subtree(src,idx,parent=None):
  nonlocal holder
  if src==B and idx in B.headset and idx!=bh:return
  n={k:deepcopy(v)for k,v in src.ns[idx].items() if k in ['translation','rotation','scale','name','matrix']}
  out=append(w.ns,n);lut[src][idx]=out
  if parent is None:w.roots.append(out)
  else:w.ns[parent].setdefault('children',[]).append(out)
  if idx in src.joints:
   joints.append(out)
   inverse.append(np.linalg.inv((align if src==H else np.eye(4))@src.world(idx)).T.reshape(-1))
  if src==B and idx==bh:
   lut[H][hh]=out
   holder=out
   if fit71:
    assert not any(t.name(i)=='GraftOrigin71' for t in (B,H) for i in range(len(t.ns)))
    shift=(np.linalg.inv(B.head)@align@H.head)[:3,3].tolist()
    holder=append(w.ns,dict(name='GraftOrigin71',translation=shift))
    w.ns[out].setdefault('children',[]).append(holder)
   for ch in H.ns[hh].get('children',[]):add_subtree(H,ch,holder)
  else:
   for ch in src.ns[idx].get('children',[]):add_subtree(src,ch,out)
  return out
 # A prop can own another bone_root. Require the unique ancestral root of THIS body.
 root,=[i for i,n in enumerate(B.ns)if n.get('name')=='bone_root' and bh in set(desc(B.ns,i))]
 # Preserve the root node above bone_root if present (framework local coordinates).
 if root in B.parents:
  r=B.parents[root]; assert r not in B.parents
  top=append(w.ns,{k:v for k,v in B.ns[r].items() if k!='children'});lut[B][r]=top;w.roots.append(top)
  add_subtree(B,root,top)
  # Some straps have a sibling chain under the original model node.
  # Preserve only disjoint transform-only subtrees containing this skin's joints.
  for i in B.ns[r].get('children',[]):
   if i==root:continue
   branch=set(desc(B.ns,i))
   if not branch.intersection(B.joints):continue
   if branch.intersection(lut[B]) or any(set(B.ns[j]).intersection(('mesh','skin','camera','extensions')) for j in branch):
    raise ValueError('ambiguous sibling branch')
   add_subtree(B,i,top)
 else:top=add_subtree(B,root)
 assert set(H.m['halo'])<=lut[H].keys()
 jnames=[w.ns[i]['name'] for i in joints];assert len(set(jnames))==len(jnames)
 for j in B.joints:
  if j not in B.headset:assert j in lut[B],B.name(j)
 # Foreign head/neck cross-weights may only reference verified common ancestors.
 hparent=H.m['neck'];bparent=B.m['neck']
 while H.name(hparent)==B.name(bparent):
  lut[H][hparent]=lut[B][bparent]
  if hparent not in H.parents or bparent not in B.parents:break
  hparent=H.parents[hparent];bparent=B.parents[bparent]
 # Cross-weight on the shoulder line is permitted only with a verified identical
 # anatomical chain in neutral pose. Do not transfer the donor's shoulder animation.
 shared=[]
 for name in ('Bip001 L Clavicle','Bip001 R Clavicle'):
  left,right=H.byName.get(name),B.byName.get(name)
  if left is None or right is None:continue
  hp,bp=H.parents.get(left),B.parents.get(right)
  if hp not in lut[H] or bp not in lut[B] or right not in lut[B] or lut[H][hp]!=lut[B][bp]:continue
  a=align@H.world(left);b=B.world(right)
  delta=float(np.linalg.norm(a[:3,3]-b[:3,3]))
  if delta>1e-5 or not np.allclose(a[:3,:3],b[:3,:3],atol=1e-5,rtol=0):continue
  lut[H][left]=lut[B][right];shared.append(dict(name=name,restDeltaMm=delta*1000))
 # Before considering aliases, preserve the body's actual local transform dependencies.
 retained=retain(B,w,lut[B],joints,inverse)
 # R27.058 conservative active-weight alias.
 aliases=[]
 def _key(s):return re.sub(r'[^a-z0-9]','',s.lower())
 def _frame(src,j):return align@src.world(j) if src==H else src.world(j)
 def _anchor(src,j):
  while j in src.parents:
   j=src.parents[j]
   if j in lut[src]:return lut[src][j]
  return None
 def _active(src,side):
  out=set()
  for pr,pair in zip(src.main,src.parts):
   ids=pair[side].reshape(-1)
   if len(ids):
    js=src.get(pr['attributes']['JOINTS_0'])[ids];ws=src.get(pr['attributes']['WEIGHTS_0'])[ids]
    out.update(src.joints[int(k)] for k in np.unique(js[ws>0]))
  return out
 def _vertices(src,side,j):
  out=set();ji=src.joints.index(j)
  for pr,pair in zip(src.main,src.parts):
   ids=pair[side].reshape(-1)
   if len(ids):
    js=src.get(pr['attributes']['JOINTS_0'])[ids];ws=src.get(pr['attributes']['WEIGHTS_0'])[ids]
    out.update(int(v) for v in ids[np.any((js==ji)&(ws>0),axis=1)])
  return out
 for src,side,other in ((B,1,H),(H,0,B)):
  seam={int(v) for k in range(8) for v in src.slots[k][side]}
  for j in sorted(_active(src,side),key=lambda q:src.name(q)):
   if j in lut[src]:continue
   cands=[q for q in other.joints if q in lut[other] and _key(other.name(q))==_key(src.name(j))]
   if len(cands)!=1:continue
   q=cands[0];sp=src.parents.get(j);op=other.parents.get(q)
   if sp is None or op is None or _key(src.name(sp))!=_key(other.name(op)):continue
   if _anchor(src,sp) is None or _anchor(src,sp)!=_anchor(other,op):continue
   if not np.allclose(_frame(src,sp),_frame(other,op),atol=1e-5,rtol=0):continue
   affected=_vertices(src,side,j)
   if not affected or affected&seam:continue
   a=_frame(src,j);b=_frame(other,q)
   if not np.isfinite(a).all() or not np.isfinite(b).all() or abs(np.linalg.det(a[:3,:3]))<1e-8 or abs(np.linalg.det(b[:3,:3]))<1e-8:continue
   # Reject approximate substitutions except one previously verified pair.
   # Never synthesize motion on a remapped body eye/hair. Audit-only permits
   # checking whether the original two channels actually agree.
   if trace is None:
    if not (src is H and src.name(j) in ('Bip001 L Clavicle','Bip001 R Clavicle')
            and (H.m['id'], B.m['id']) == ('C-QdHGxGF_rud6oF','hGOGib7P179ymrJq')):continue
   lut[src][j]=lut[other][q]
   aliases.append({'source':src.tag,'name':src.name(j),'target':other.name(q),'parent':src.name(sp),'outputNode':lut[src][j],
    'restDeltaMaxAbs':float(np.max(np.abs(a-b))),'affectedVertices':len(affected),'neckBoundaryVertices':0,
    'weights':'original nonzero values kept; composite target rest/IBM used'})
 accessories71.mount(H,B,lut)
 linked70,anchors70=ownership70.attach(H,B,align,w,lut,joints,inverse)
 floating=follow72.attach(H,align,holder,w,lut,joints,inverse)
 if floating:shared=[x for x in shared if x["name"] not in floating["basis"]]
 bridges,local69=bridge_head(H,B,sync,align,w,lut,joints,inverse)
 local69.update(linked70)
 witnesses70=[]
 links69=[]
 # Find scale-switched head accessories. Never rebind a face / hair bone to
 # zero scale, or hide a whole head primitive together with its attachment.
 switched=[]
 for j in H.joints:
  if j not in H.headset or not re.search(r'(?:^|[_. -])mask(?:[_. 0-9-]|$)',H.name(j),re.I):continue
  records=[]
  for a in H.g['animations']:
   if a['name'] not in ('Cafe_Idle','Cafe_Walk','Cafe_Reaction','Formation_Idle','Formation_Pickup'):continue
   for ch in a['channels']:
    if ch['target']=={'node':j,'path':'scale'}:
     sampler=a['samplers'][ch['sampler']]
     v=H.get(sampler['output'])
     if sampler.get('interpolation')=='CUBICSPLINE':v=v[1::3]
     records.extend(np.abs(v).max(axis=1))
  if records and min(records)<.00101 and max(records)>.5:switched.append(j)
 # The recipient neck can be a transform with no directly weighted vertices.
 # If the new head needs it, keep that actual node, its own parent and its own bind.
 promoted=[]
 for i in sorted(_active(H,0)):
  if i not in lut[H] or lut[H][i] in joints:continue
  j=B.m['neck']
  if i!=H.m['neck'] or lut[H][i]!=lut[B][j] or B.name(j)!='Bip001 Neck':continue
  if j in B.joints or B.parents[bh]!=j or not np.isfinite(B.world(j)).all():raise ValueError('invalid physical neck')
  joints.append(lut[B][j]);inverse.append(np.linalg.inv(B.world(j)).T.reshape(-1))
  promoted.append(lut[B][j])
 policy,_=route73.headwear(H,hat72)
 if policy=='review':raise ValueError('detached head part needs review')
 hat=hat72.attach(H,align,w,lut[H],joints,inverse) if policy=='attach' else None
 assert bool(hat)==(policy=='attach')
 append(g['skins'],{'name':'SharedRig','joints':joints,'inverseBindMatrices':w.acc(inverse),'skeleton':top})
 def mapping(src,i):
  n=src.joints[i];assert n in lut[src],('unresolved joint',src.name(n))
  return joints.index(lut[src][n])
 def weights(src,pr,ix):
  a=pr['attributes'];js=src.get(a['JOINTS_0'])[ix];ws=src.get(a['WEIGHTS_0'])[ix].copy()
  result=np.zeros(js.shape,dtype=np.uint16)
  for k in np.unique(js[ws>0]):
   result[(js==k)&(ws>0)]=mapping(src,int(k))
  return result,ws/ws.sum(1,keepdims=True)
 # Keep separate UV corners. Pair the two closed edge loops by angular sector.
 anchor={B:{},H:{}};dists=[]
 for k in range(8):
  bi=B.slots[k][1][0];hi=H.slots[k][0][0]
  bp=B.pos[bi];hp=(align@np.r_[H.pos[hi],1])[:3]
  dists.append(float(np.linalg.norm(bp-hp)))
  p=collar74.anchor(hp,bp,fit71)
  bjs,bws=weights(B,B.main[0],[bi])
  for src,side in [(B,1),(H,0)]:
   for j in src.slots[k][side]:anchor[src][j]=(p,bjs[0],bws[0],k)
 if max(dists)>.008:raise route73.Rejected(route73.Code.COLLAR,'outside the narrow rest-pose test range',**route73.collar_facts(H,B))
 seam=[{'B':[],'H':[]} for k in range(8)]
 def geometry(src,pr,tri,slot,mode):
  # Prune all unused vertices (including the unused donor body and face).
  used,ind=np.unique(tri.ravel(),return_inverse=True)
  ind=ind.reshape(-1)
  a=pr['attributes']
  vs={k:src.get(v)[used].copy() for k,v in a.items()}
  assert set(vs)<=set(['POSITION','NORMAL','TEXCOORD_0','JOINTS_0','WEIGHTS_0'])
  target=[]
  if mode!='halo':
   pre=src.pre(pr)[used]
   if src==H:pre=align@pre
   linear=pre[:,:3,:3]
   def mul(x):return np.einsum('ijk,ik->ij',linear,x)
   vs['POSITION']=mul(vs['POSITION'])+pre[:,:3,3]
   vs['NORMAL']=unit(mul(vs['NORMAL']))
   if sync and src is H and mode=='main' and any(int(v) in anchor[src] for v in used):
    # Welded UV corners take the full body vector below. Never resolve a
    # discarded influence on the head copy before that assignment.
    keep=np.array([int(v) not in anchor[src] for v in used],dtype=bool)
    js=np.zeros_like(vs['JOINTS_0'],dtype=np.uint16);ws=np.zeros_like(vs['WEIGHTS_0'])
    if keep.any():js[keep],ws[keep]=weights(src,pr,used[keep])
   else:js,ws=weights(src,pr,used)
   if mode=='main':
    for v,j in enumerate(used):
     if j in anchor[src]:
      pt,jr,wr,k=anchor[src][j];vs['POSITION'][v]=pt
      if sync:js[v]=jr;ws[v]=wr
      seam[k][src.tag].append([slot,v])
   vs['JOINTS_0']=js;vs['WEIGHTS_0']=ws
   for t in pr.get('targets',[]):
    assert list(t)==['POSITION']
    target.append({'POSITION':w.acc(mul(src.get(t['POSITION'])[used]),target=34962)})
  out={'attributes':{k:w.acc(v,5123 if k=='JOINTS_0' else 5126,34962)for k,v in vs.items()},
       'indices':w.acc(ind,5123 if len(used)<65536 else 5125,34963),'material':w.mat(src,pr['material'])}
  if target:out['targets']=target
  if bridges and src==H and mode!='halo':
   indices=H.get(a['JOINTS_0'])[used];original=H.get(a['WEIGHTS_0'])[used]
   skip=np.isin(used,list(anchor[H])) if sync and mode=='main' else np.zeros(len(used),bool)
   for row in bridges:
    v,s=np.nonzero((indices==H.joints.index(row['source'])) & (original>0) & ~skip[:,None])
    if v.size:
     values=original[v,s]/original[v].sum(1)
     links69.append((id(out),row['node'],v,s,values))
  return out
 main=[];accessories=[]
 for src,side in [(B,1),(H,0)]:
  for i,(pr,pair) in enumerate(zip(src.main,src.parts)):
   tri=pair[side].reshape(-1,3)
   if src==H and len(tri):
    for bone in switched:
     ix=H.get(pr['attributes']['JOINTS_0']);wt=H.get(pr['attributes']['WEIGHTS_0'])
     part=(wt*(ix==H.joints.index(bone))).sum(1)[tri]
     full=(part>.99999).all(axis=1)
     if (part[~full]>1e-6).any():raise ValueError('accessory shares weighted faces with wearer')
     if not full.any():continue
     if any(int(v)in anchor[src]for v in tri[full].ravel()):raise ValueError('accessory crosses neck')
     item=geometry(src,pr,tri[full],-1,'accessory')
     nm=f'Assembly_Prop_{len(accessories)}'
     mid=append(g['meshes'],{'name':nm,'primitives':[item]})
     k=append(w.ns,{'name':nm,'skin':0,'mesh':mid});w.roots.append(k)
     accessories.append({'node':k,'joint':H.name(bone),'triangles':int(full.sum())})
     tri=tri[~full]
   if len(tri):
    slot=len(main)
    main.append(geometry(src,pr,tri,slot,'main'))
    if any(x['primitive']==i for x in src.components70+src.accessory71) or (src is H and (src.mount71 or src.patch71 or floating) and src.g['materials'][pr['material']]['name'].lower().endswith('_hair')):
     if not np.array_equal(tri,pair[side]):raise ValueError('overlapping accessory')
     witnesses70.append((src.tag,i,slot,tri,lut[src]))
 assert all(item['B'] and item['H'] for item in seam)
 bodyMesh=append(g['meshes'],{'name':'Assembly_Body','primitives':main})
 mainNode=append(w.ns,{'name':'Assembly_Body','skin':0,'mesh':bodyMesh})
 w.roots.append(mainNode)
 for mode,nodes in [('mouth',H.m['mouths']),('halo',H.m['halo'])]:
  for i in nodes:
   n=H.ns[i];m=H.g['meshes'][n['mesh']]
   ps=[geometry(H,pr,H.get(pr['indices']),-1,mode)for pr in m['primitives']]
   mid=append(g['meshes'],{**m,'primitives':ps})
   if mode=='halo':w.ns[lut[H][i]]['mesh']=mid
   else:
    j=append(w.ns,{**n,'mesh':mid,'skin':0});w.roots.append(j);lut[H][i]=j
 # A single-joint prop can be attached rigidly. Bake its inverse bind into
 # the prop only, keeping both the main skin and the root hierarchy unique.
 # Require a recorded visibility track and a dedicated non-skin leaf.
 attachments={}
 for i,n in enumerate(B.ns):
  if 'mesh' not in n or 'skin' not in n:continue
  sk=B.g['skins'][n['skin']]
  if len(sk['joints'])!=1:continue
  bone=sk['joints'][0]
  if bone not in lut[B] or bone in B.joints or B.ns[bone].get('children'):continue
  if not re.search(r'(?:^|_)milk(?:_|$)',B.name(bone),re.I):continue
  assert np.allclose(B.world(i),np.eye(4),atol=1e-6)
  bind=B.get(sk['inverseBindMatrices']).reshape(4,4).T.astype(float)
  assert np.allclose(bind[:3,:3].T@bind[:3,:3],np.eye(3),atol=1e-5)
  m=B.g['meshes'][n['mesh']];ps=[]
  for pr in m['primitives']:
   assert not pr.get('targets')
   v={k:B.get(a)for k,a in pr['attributes'].items()}
   assert set(v)=={'POSITION','NORMAL','TEXCOORD_0','JOINTS_0','WEIGHTS_0'}
   assert not v.pop('JOINTS_0').any() and np.allclose(v.pop('WEIGHTS_0').sum(1),1)
   v['POSITION']=v['POSITION']@bind[:3,:3].T+bind[:3,3]
   v['NORMAL']=unit(v['NORMAL']@bind[:3,:3].T)
   ps.append({'indices':w.acc(B.get(pr['indices']),5123,34963),'material':w.mat(B,pr['material']),
              'attributes':{k:w.acc(arr,5126,34962)for k,arr in v.items()}})
  j=lut[B][bone];assert j not in attachments
  w.ns[j]['mesh']=append(g['meshes'],{**m,'primitives':ps})
  attachments[j]=B.ns[bone].get('scale',[1.,1.,1.])
  w.ns[j]['scale']=[.0001]*3
 # Body owns the chain through Head. Head-local channels are re-timed to the
 # same normalized phase, including native morph tracks. No repeated clock.
 for name in TAKES:
  ba,=[a for a in B.g['animations'] if a['name']==name]
  ha,=[a for a in H.g['animations'] if a['name']==name]
  def duration(src,a):return max(float(src.get(q['input'])[-1,0])for q in a['samplers'])
  total=duration(B,ba);ha_t=duration(H,ha)
  samplers=[];channels=[];dedup=set();timeTable={};normalized={}
  for src,anim,factor in [(B,ba,1.),(H,ha,total/ha_t)]:
   for ch in anim['channels']:
    i=ch['target']['node'];path=ch['target']['path']
    if i not in lut[src] or (src==H and (i==hh or (i not in H.headset and i not in H.m['mouths'] and i not in local69))):continue
    j=lut[src][i]
    if trace is None:assert (j,path)not in dedup
    dedup.add((j,path));sm=anim['samplers'][ch['sampler']]
    tick=(src.tag,sm['input'])
    if tick not in timeTable:
     src_times=src.get(sm['input']).reshape(-1).astype(float)
     assert np.all(np.diff(src_times)>0) and factor>0
     times=(src_times*factor).astype('<f4')
     # Close source keys at the clip end can round to one float32 timestamp.
     # Keep the last instant exact and separate ties by one representable step.
     for u in range(len(times)-2,-1,-1):
      if times[u]>=times[u+1]:
       times[u]=np.nextafter(times[u+1],np.float32(-np.inf))
     assert times[0]>=0 and np.all(np.diff(times)>0) and np.max(abs(times-src_times*factor))<2e-6
     timeTable[tick]=w.acc(times)
    values=src.get(sm['output'])
    if sm.get('interpolation')=='CUBICSPLINE' and factor!=1.0:
     # dy/dt' = (dy/dt) / factor. Each key is [in, value, out].
     # For morph weights each item spans all morph targets.
     values=values.copy()
     keys=values.reshape(len(src.get(sm['input'])),3,-1)
     keys[:,0,:]/=factor;keys[:,2,:]/=factor
    if trace is not None:
     key=(j,path)
     actual_times=(src.get(sm['input']).reshape(-1).astype(float)*factor).astype('<f4')
     for u in range(len(actual_times)-2,-1,-1):
      if actual_times[u]>=actual_times[u+1]:actual_times[u]=np.nextafter(actual_times[u+1],np.float32(-np.inf))
     curve=(src.tag,sm.get('interpolation','LINEAR'),actual_times,values)
     if key in normalized:
      prior=normalized[key]
      identical=prior[1]==curve[1] and np.array_equal(prior[2],curve[2]) and np.array_equal(prior[3],curve[3])
      trace.append({'take':name,'bone':src.name(i),'path':path,'sides':prior[0]+src.tag,
        'same':identical,'sizes':[len(prior[2]),len(curve[2])],'timeEqual':np.array_equal(prior[2],curve[2]),
        'valuesEqual':np.array_equal(prior[3],curve[3])})
      continue
     normalized[key]=curve
    k=append(samplers,{**sm,'input':timeTable[tick],'output':w.acc(values)})
    channels.append({'sampler':k,'target':{'node':j,'path':path}})
  follow72.animate(H,floating,name,total,w,channels,samplers)
  for j,scale in attachments.items():
   if (j,'scale') not in dedup:
    k=append(samplers,{'input':w.acc([0,total]),'output':w.acc([scale,scale]),'interpolation':'LINEAR'})
    channels.append({'sampler':k,'target':{'node':j,'path':'scale'}})
  append(g['animations'],{'name':name,'channels':channels,'samplers':samplers})
 report={'repairAliases':aliases,'extraVerifiedAncestors':shared,'type':'assembly46','outputSkinJoints':len(joints),'head':H.m['label'],'body':B.m['label'],
   'inputs':[{k:src.m[k] for k in ['label','id','sha256']}for src in [B,H]],'headMatrix':align.tolist(),
   'synchronized':sync,'restGapBeforeMm':[d*1000 for d in dists],'seam':seam,'accessories':accessories,'mainNode':mainNode,
   'skin':0,'primitiveCount':len(main),'mouthNodes':[lut[H][j]for j in H.m['mouths']],
   'rigidProps':[w.ns[i]['name'] for i in attachments],
   'native':{a['name']:len(a['channels']) for a in g['animations']}}
 if retained:report['retained']=retained
 if bridges:
  refs={id(p):(j,k) for j,n in enumerate(w.ns) if 'mesh' in n for k,p in enumerate(g['meshes'][n['mesh']]['primitives'])}
  report['bridges']=bridges
  report['_links69']=[(*refs[pr],*data) for pr,*data in links69]
 if promoted:report['promotedNeck']=promoted
 g['asset']['extras']={'assembly46':{'schema':1,'bodyHash':B.m['sha256'],'headHash':H.m['sha256'],'seam':seam,'mainNode':mainNode}}
 if hat:g['asset']['extras']['assembly46']['headwear72']=report['headwear72']=hat
 if floating:g['asset']['extras']['assembly46']['support72']=report['support72']=floating
 if bridges:g['asset']['extras']['assembly46']['crossLinks69']=bridges
 coat70=ownership70.garment(B,lut[B])
 if coat70:g['asset']['extras']['assembly46']['localMotion70']={'schema':1,'nodes':coat70}
 families={s.tag:s.accessory71 for s in (H,B) if s.accessory71}
 if families:g['asset']['extras']['assembly46']['parts71']=report['parts71']=families
 if fit71:g['asset']['extras']['assembly46']['collar71']=report['collar71']=fit71
 if H.patch71:g['asset']['extras']['assembly46']['hair71']=H.patch71
 report['_check70']=(linked70,anchors70,witnesses70,coat70)
 if linked70:
  g['asset']['extras']['assembly46']['secondary70']=[dict(node=n,name=H.name(i),owner='head',weighted=i in H.aux70) for i,n in linked70.items()]
 if trace is not None:return None,report  # never emit a model from the diagnostic branch
 if switched:
  report['switches']=neutralize(H,w,lut[H],accessories,switched)
  report['native']={a['name']:len(a['channels'])for a in g['animations']}
 return w.done(),report
