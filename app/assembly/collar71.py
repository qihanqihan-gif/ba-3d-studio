"""Allow a short, rigid graft translation only for two matching offset rings."""
import numpy as np
def ring(H,B,align):
 h=np.array([(align@np.r_[H.pos[H.slots[k][0][0]],1])[:3] for k in range(8)])
 b=np.array([B.pos[B.slots[k][1][0]] for k in range(8)])
 return h,b
def plan(H,B,align):
 h,b=ring(H,B,align)
 d=b-h;gap=np.linalg.norm(d,axis=1)
 if gap.max()<=.008:return align,None
 center=d.mean(0);offset=np.linalg.norm(center);shape=np.linalg.norm(d-center,axis=1).max()
 if not (0<offset and shape<=.002):return align,None
 move=center*min(1.,.004/offset);after=np.linalg.norm(d-move,axis=1)
 if after.max()>.008 or not (after<gap).all():return align,None
 # Test full individual seam fans, not just the shared eight vertices.
 trial=align.copy();trial[:3,3]+=move
 middle=(h+move+b)/2
 lower=1.;upper=1.;cos=1.;n=0
 for s,side in [(H,0),(B,1)]:
  ref={int(v):k for k in range(8) for v in s.slots[k][side]}
  for pr,pair in zip(s.main,s.parts):
   tri=pair[side];tri=tri[np.isin(tri,list(ref)).any(1)]
   if not len(tri):continue
   if pr.get('targets') or pr['attributes']!=s.main[0]['attributes']:return align,None
   points=s.pos[tri].copy()
   if s is H:points=points@trial[:3,:3].T+trial[:3,3]
   moved=points.copy()
   for v,k in ref.items():moved[tri==v]=middle[k]
   n+=len(tri)
   def geom(p):
    edges=np.roll(p,-1,axis=1)-p
    normals=np.cross(edges[:,0],edges[:,1])
    return np.linalg.norm(edges,axis=2),normals,np.linalg.norm(normals,axis=1)
   a,u,m=geom(points);b1,v,q=geom(moved)
   if min(m.min(),q.min())<1.e-10 or a.min()<1.e-6:return align,None
   ratio=b1/a
   lower=min(lower,float(ratio.min()));upper=max(upper,float(ratio.max()))
   cos=min(cos,float(((u*v).sum(1)/(m*q)).min()))
 if n<16 or lower<.70 or upper>1.30 or cos<.85:return align,None
 return trial,dict(moveMm=(1000*move).tolist(),beforeMm=1000*float(gap.max()),afterMm=1000*float(after.max()),
  shapeMm=1000*float(shape),faces=n,minimum=lower,maximum=upper,minCos=cos)
def verify(H,B,gl,info,*,expected=None):
 record=info.get('collar71')
 if not record:return
 A=np.array(info['headMatrix']);move=np.array(record['moveMm'])*.001
 original=B.head@np.linalg.inv(H.head)
 assert np.allclose(A[:3,3]-original[:3,3],move,atol=1e-8,rtol=0) and np.array_equal(A[:3,:3],original[:3,:3])
 h,b=ring(H,B,A)
 assert np.linalg.norm(move)<=.004000001 and np.linalg.norm(h-b,axis=1).max()<=.008
 assert np.linalg.norm(h-move-b,axis=1).max()>.008
 pivot,=[i for i,n in enumerate(gl.ns) if n.get('name')=='GraftOrigin71']
 assert gl.name(gl.parents[pivot])==B.name(B.m['head']) and pivot not in gl.g['skins'][0]['joints']
 assert np.allclose(gl.world(pivot),A@H.head,atol=2e-6,rtol=0)
 assert all(c['target']['node']!=pivot for a in gl.g.get('animations',[]) for c in a['channels'])
 def subtree(s,k):
  yield k
  for i in s.ns[k].get('children',[]):yield from subtree(s,i)
 source=list(subtree(H,H.m['head']));dest=list(subtree(gl,pivot))
 # Synthetic leaves do not replace any original joint. Validate all before
 # comparing the complete ordered list of original descendants as in 071.
 if info.get('support72'):
  leaves=info['support72']['links']
  assert leaves and len(dest)==len(source)+len(leaves)
  assert dest[len(source):]==[r['node'] for r in leaves]
  for r in leaves:
   n=r['node'];assert gl.parents[n]==pivot and not gl.ns[n].get('children') and gl.name(n)=='HairFollow72_'+str(r['source'])
   assert set(gl.ns[n])=={'name','translation','rotation','scale'} and gl.g['skins'][0]['joints'].count(n)==1
  dest=dest[:len(source)]
 assert len(source)==len(dest)
 for i,j in zip(source[1:],dest[1:]):
  assert H.name(i)==gl.name(j)
  assert np.allclose(gl.world(j),A@H.world(i),atol=2e-6,rtol=0)
 pr=gl.g['meshes'][gl.ns[info['mainNode']]['mesh']]['primitives']
 for k,v in enumerate(info['seam']):
  for slot,j in v['H']+v['B']:
   a=pr[slot]['attributes'];p=gl.get(a['POSITION'])[j]
   assert np.allclose(p,((h[k]+b[k])/2 if expected is None else expected[k]),rtol=0,atol=2e-6)
