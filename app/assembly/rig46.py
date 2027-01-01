"""R27.046. Compile a self-contained skin from two cataloged, user-provided GLBs.
Subset under test: embedded resources, one main weighted mesh, standard SD neck.
"""
from pathlib import Path
from copy import deepcopy
from collections import defaultdict,Counter
from functools import lru_cache
import json, hashlib, struct, math, re, sys
import numpy as np
TAKES=['Cafe_Idle','Cafe_Walk','Cafe_Reaction','Formation_Idle','Formation_Pickup']
HASH=lambda buf:hashlib.sha256(buf).hexdigest()
DTS={5126:'<f4',5125:'<u4',5123:'<u2',5121:'u1'}
DIM={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}
def matrix(n):
 if 'matrix'in n:return np.array(n['matrix'],float).reshape(4,4).T
 x,y,z,w=np.array(n.get('rotation',[0,0,0,1]))/np.linalg.norm(n.get('rotation',[0,0,0,1]))
 a=np.eye(4)
 a[:3,:3]=np.array([[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],[2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],[2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]])@np.diag(n.get('scale',[1]*3))
 a[:3,3]=n.get('translation',[0]*3)
 return a
def unit(v):return v/np.maximum(np.linalg.norm(v,axis=-1,keepdims=True),1e-12)
def desc(nodes,i):
 yield i
 for j in nodes[i].get('children',[]):yield from desc(nodes,j)
class GLB:
 def __init__(self,data):
  magic,ver,L,k,typ=struct.unpack_from('<4s4I',data)
  assert magic==b'glTF' and ver==2 and L==len(data) and typ==0x4e4f534a
  self.g=g=json.loads(data[20:20+k]); self.bin=data[28+k:]
  self.ns=g['nodes'];self.parents={j:i for i,n in enumerate(self.ns)for j in n.get('children',[])}
  assert len(g['buffers'])==1 and 'uri' not in g['buffers'][0] and all('uri' not in i for i in g['images'])
 def view(self,i):
  v=self.g['bufferViews'][i];off=v.get('byteOffset',0)
  assert v.get('buffer',0)==0 and not v.get('byteStride')
  return self.bin[off:off+v['byteLength']]
 def get(self,i):
  a=self.g['accessors'][i];assert not a.get('normalized') and 'sparse' not in a
  return np.frombuffer(self.view(a['bufferView']),DTS[a['componentType']],offset=a.get('byteOffset',0),count=a['count']*DIM[a['type']]).reshape(a['count'],-1)
 @lru_cache(None)
 def world(self,i):
  m=matrix(self.ns[i])
  return self.world(self.parents[i])@m if i in self.parents else m
 def name(self,i):return self.ns[i].get('name','')
class Input(GLB):
 def main_attr(self,k):return self.get(self.main[0]['attributes'][k])
 def pre(self,pr):
  a=pr['attributes'];ix=self.get(a['JOINTS_0']);wt=self.get(a['WEIGHTS_0'])
  assert np.allclose(wt.sum(axis=1),1,atol=1e-4) and np.min(wt)>=0
  return np.einsum('ij,ijkl->ikl',wt,self.bind[ix])
 def partition(self,strip):
  out=[]
  for pr,part in zip(self.main,self.m['parts'],strict=True):
   assert self.g['materials'][pr['material']]['name']==part['name']
   assert pr['attributes']==self.main[0]['attributes']
   tri=self.get(pr['indices']).reshape(-1,3)
   assert len(tri)==part['triangles']
   suffix=part['name'].split('_',1)[-1].lower()
   if suffix in ['hair','eyemouth','eyebrow']:sel=np.ones(len(tri),bool)
   elif suffix=='face':
    groups=np.arange(len(self.score))
    def root(i):
     while groups[i]!=i:i=groups[i]
     return i
    for a,b,c in tri:
     a,b,c=map(root,(a,b,c));groups[b]=groups[c]=a
    islands=defaultdict(set)
    for j in np.unique(tri):islands[root(j)].add(j)
    low=set(); fused=set()
    for r,vs in islands.items():
     v=self.score[list(vs)]
     if v.min()<.001 and v.mean()<.5:low.add(r)
     if v.min()<.001 and v.mean()>.75:fused.add(r)
    sel=np.array([root(j) not in low for j in tri[:,0]])
    cut=np.array([root(j) in fused for j in tri[:,0]])&(self.score[tri].min(axis=1)<.4)
    if strip and 0<sum(cut)<=64:sel&=~cut
   elif suffix=='body':
    sel=self.score[tri].min(axis=1)>=.999
    assert sum(sel)==part['head']
   else:raise ValueError('unsupported partition '+suffix)
   out.append((tri[sel],tri[~sel]))
  return out
 def ring(self,debug=False):
  pr=self.main[0]
  ps=self.main_attr('POSITION')
  p=np.einsum('ijk,ik->ij',self.pre(pr),np.c_[ps,np.ones(len(ps))])[:,:3]
  anchor=self.head[:3,3];length=np.linalg.norm(anchor-self.world(self.m['neck'])[:3,3])
  for strip in [True,False]:
   parts=self.partition(strip)
   def border(side):
    E=Counter();point=defaultdict(set)
    for i,pair in enumerate(parts):
     if not self.m['parts'][i]['name'].lower().endswith(('_body','_face')):continue
     for tri in pair[side]:
      ks=[]
      for j in tri:
       rel=(p[j]-anchor)/length
       if np.hypot(rel[0],rel[2])>1.55 or not -1.3<rel[1]<.85:ks.append(None);continue
       k=tuple(np.floor(p[j]*1e5+.5).astype(int));point[k].add(int(j));ks.append(k)
      for a,b in zip(ks,ks[1:]+ks[:1]):
       if a and b and a!=b:E[tuple(sorted([a,b]))]+=1
    return {k for k,v in E.items() if v==1},point
   et,pt=border(0);eb,pb=border(1)
   # Never infer a bridge across space. Only resolve quantisation boundaries
   # between matching duplicated UV vertices of the SAME source.
   fix={}
   for k in set(v for e in et for v in e):
    near=[q for q in pb if math.dist(q,k)<2 and np.linalg.norm(p[next(iter(pt[k]))]-p[next(iter(pb[q]))])<1e-5]
    if len(near)==1:fix[k]=near[0]
   assert len(set(fix.values()))==len(fix)
   et={tuple(sorted([fix[a],fix[b]]))for a,b in et if a in fix and b in fix}
   pt={q:pt[k] for k,q in fix.items()}
   edges=et&eb;vertices=set(v for e in edges for v in e)
   if debug: print(self.tag,strip,anchor,length,[(len(a),len(b))for a,b in parts],len(edges),len(vertices))
   if len(edges)!=8 or len(vertices)!=8:continue
   slots={}
   for k in vertices:
    rel=p[next(iter(pt[k]))]-anchor; i=round(math.atan2(rel[0],rel[2])*4/math.pi)%8
    slots[i]=(sorted(pt[k]),sorted(pb[k]),k)
   if len(slots)!=8 or any(tuple(sorted([slots[i][2],slots[(i+1)%8][2]]))not in edges for i in range(8)):continue
   self.parts=parts;self.slots=slots;self.pos=p;self.strip=strip
   return
  raise ValueError('unsupported seam family')

def append(a,x):a.append(x);return len(a)-1
class Writer:
 def __init__(self):
  self.g={k:[] for k in ('nodes','meshes','skins','animations','accessors','bufferViews','materials','textures','images','samplers')}
  self.g.update(asset={'version':'2.0','generator':'BA 3D Studio · isolated rig 046'},scene=0,scenes=[{'nodes':[]}])
  self.bin=bytearray();self.ns=self.g['nodes'];self.roots=self.g['scenes'][0]['nodes']
 def view(self,data,target=None):
  while len(self.bin)%4:self.bin.append(0)
  v={'buffer':0,'byteOffset':len(self.bin),'byteLength':len(data)}
  if target:v['target']=target
  self.bin.extend(data)
  return append(self.g['bufferViews'],v)
 def acc(self,v,ctype=5126,target=None):
  ar=np.asarray(v,dtype=DTS[ctype])
  if ar.ndim==1:ar=ar[:,None]
  assert len(ar) and np.isfinite(ar).all()
  t=next(k for k,v in DIM.items() if v==ar.shape[1])
  a={'bufferView':self.view(ar.tobytes(),target),'componentType':ctype,'count':len(ar),'type':t}
  if t!='MAT4':a.update(min=ar.min(0).tolist(),max=ar.max(0).tolist())
  return append(self.g['accessors'],a)
 @lru_cache(None)
 def mat(self,src,i):
  m=deepcopy(src.g['materials'][i]);pbr=m['pbrMetallicRoughness']
  assert 'extensions' not in m and not any(k in m for k in ['emissiveTexture','normalTexture','occlusionTexture']) and 'metallicRoughnessTexture' not in pbr
  if 'baseColorTexture' in pbr:
   ref=pbr['baseColorTexture']
   tex=deepcopy(src.g['textures'][ref['index']]);img=deepcopy(src.g['images'][tex['source']])
   img['bufferView']=self.view(src.view(img['bufferView']))
   tex['source']=append(self.g['images'],img)
   if 'sampler'in tex:tex['sampler']=append(self.g['samplers'],src.g['samplers'][tex['sampler']])
   ref['index']=append(self.g['textures'],tex)
  return append(self.g['materials'],m)
 def done(self):
  self.g['buffers']=[{'byteLength':len(self.bin)}]
  meta=json.dumps(self.g,separators=(',',':'),allow_nan=False).encode()
  meta+=b' '*(-len(meta)%4)
  self.bin+=b'\0'*(-len(self.bin)%4)
  return struct.pack('<4s4I',b'glTF',2,28+len(meta)+len(self.bin),len(meta),0x4e4f534a)+meta+struct.pack('<I4s',len(self.bin),b'BIN\0')+self.bin
