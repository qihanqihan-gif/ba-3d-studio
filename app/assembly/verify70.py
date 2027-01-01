"""Decode the compiled model. Confirm UV, vertex assignment, weights, bind frames, phase and tangents."""
import numpy as np
import ownership70
def curves(source,gl,src,dst):
 for clip in gl.g.get('animations',[]):
  orig,=[x for x in source.g['animations'] if x['name']==clip['name']]
  def tracks(a,j):return {c['target']['path']:a['samplers'][c['sampler']] for c in a['channels'] if c['target']['node']==j}
  a,b=tracks(orig,src),tracks(clip,dst)
  assert a.keys()==b.keys()
  for k,x in a.items():
   assert k in ('translation','rotation','scale')
   y=b[k];interp=x.get('interpolation','LINEAR')
   assert interp==y.get('interpolation','LINEAR')
   ratio=1.
   if source.tag=='H':
    # Match the actual body clock, not the longest channel on a particular accessory.
    body,=[m for m in source.bodyTakes70 if m['name']==clip['name']]
    ratio=body['duration']/max(float(source.get(z['input'])[-1,0]) for z in orig['samplers'])
   tt=(source.get(x['input']).reshape(-1).astype(float)*ratio).astype('<f4')
   for j in range(len(tt)-2,-1,-1):
    if tt[j]>=tt[j+1]:tt[j]=np.nextafter(tt[j+1],np.float32(-np.inf))
   assert np.array_equal(tt,gl.get(y['input']).flatten())
   val=source.get(x['output']).copy()
   if interp=='CUBICSPLINE':
    assert len(val)==3*len(tt)
    val[0::3]/=ratio;val[2::3]/=ratio
   assert np.isfinite(val).all() and np.array_equal(val,gl.get(y['output']))
def verify(H,B,gl,info):
 linked,anchors,checks,coat=info['_check70']
 if not (linked or checks or coat):return None
 m=gl.g['asset']['extras']['assembly46']
 skin=gl.g['skins'][0];joints=skin['joints']
 ib=gl.get(skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
 align=np.array(info['headMatrix'])
 assert set(anchors.values()).isdisjoint(joints)
 assert len(linked)==len(m.get('secondary70',[]))
 if linked:
  H.bodyTakes70=[dict(name=x['name'],duration=max(float(B.get(q['input'])[-1,0])for q in x['samplers'])) for x in B.g['animations'] if x['name'] in info['sharedTakes']]
 for i,j in anchors.items():
  assert gl.name(gl.parents[j])==H.name(i) and np.allclose(gl.world(j),align@H.world(i),atol=2e-6,rtol=0)
 for i,j in linked.items():
  assert gl.name(j)==f'HeadLink69_{i}' and 'mesh' not in gl.ns[j]
  assert gl.parents[j]=={**anchors,**linked}[H.parents[i]]
  assert np.allclose(gl.world(j),align@H.world(i),atol=2e-6,rtol=0)
  assert (j in joints)==(i in H.aux70)
  if j in joints:assert np.allclose(gl.world(j)@ib[joints.index(j)],np.eye(4),atol=2e-6,rtol=0)
  curves(H,gl,i,j)
 assert coat==m.get('localMotion70',{}).get('nodes',[])
 for entry in coat:
  j=entry['node'];n=entry['name']
  i,=[k for k,v in enumerate(B.ns) if v.get('name')==n]
  assert gl.name(j)==n and np.allclose(gl.world(j),B.world(i),rtol=0,atol=2e-6)
  curves(B,gl,i,j)
 ps=gl.g['meshes'][gl.ns[info['mainNode']]['mesh']]['primitives']
 touched=set()
 for tag,i,slot,tri,lut in checks:
  src=H if tag=='H' else B
  original=src.main[i];p=ps[slot]
  vs,indices=np.unique(tri.ravel(),return_inverse=True)
  assert np.array_equal(gl.get(p['indices']).reshape(-1),indices.reshape(-1))
  a=original['attributes'];b=p['attributes']
  assert src.g['materials'][original['material']]['name']==gl.g['materials'][p['material']]['name']
  if tag=='H' and info.get('support72') and i==info['support72']['primitive']:
   assert len(original.get('targets',[]))==len(p.get('targets',[]))
   for old,new in zip(original.get('targets',[]),p.get('targets',[]),strict=True):
    target=np.einsum('ijk,ik->ij',(align@src.pre(original)[vs])[:,:3,:3],src.get(old['POSITION'])[vs])
    assert np.allclose(gl.get(new['POSITION']),target,atol=2e-6,rtol=0)
  assert np.array_equal(src.get(a['TEXCOORD_0'])[vs],gl.get(b['TEXCOORD_0']))
  # The serializer welds the original eight collar slots (including their UV copies).
  # Check those against the body reference at the certified seam, everything else against its own source.
  border={int(z):k for k in range(8) for z in src.slots[k][int(tag=='B')]}
  keep=np.array([int(z) not in border for z in vs])
  for at in np.flatnonzero(~keep):
   k=border[int(vs[at])]
   assert [slot,int(at)] in info['seam'][k][tag]
   bp=B.pos[B.slots[k][1][0]];hp=(align@np.r_[H.pos[H.slots[k][0][0]],1])[:3]
   assert np.linalg.norm(hp-bp)<=.008 and np.allclose(gl.get(b['POSITION'])[at],(hp+(bp-hp)*(info.get('collar71') or {}).get('share74',.5)),atol=2e-6,rtol=0)
  vs=vs[keep]
  jw=src.get(a['WEIGHTS_0'])[vs];w=gl.get(b['WEIGHTS_0'])[keep]
  assert np.allclose(w,jw/jw.sum(1,keepdims=True),atol=2e-7,rtol=0)
  jj=src.get(a['JOINTS_0'])[vs];o=gl.get(b['JOINTS_0'])[keep]
  for k in np.unique(jj[jw>0]):
   n=lut[src.joints[int(k)]]
   if tag=='H':touched.add(n)
   assert np.all(o[(jj==k)&(jw>0)]==joints.index(n))
  assert gl.get(b['POSITION']).shape[0]==len(keep)
  pre=src.pre(original)[vs]
  if src is H:pre=align@pre
  xyz=np.einsum('ijk,ik->ij',pre,np.c_[src.get(a['POSITION'])[vs],np.ones(len(vs))])
  assert np.allclose(gl.get(b['POSITION'])[keep],xyz[:,:3],rtol=0,atol=2e-6)
 assert {linked[x] for x in H.aux70}<=touched
 return dict(head=ownership70.describe(H),body=[x for x in ownership70.describe(B) if x['rule']=='body-detail'],
             local=len(linked),weighted=len(H.aux70),jacket=len(coat))
