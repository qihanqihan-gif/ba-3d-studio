"""R27.049. Narrow extension of the unchanged 046 builder. Role aliases live only on a shallow read proxy."""
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from probe import *
from compiler74 import compile_rig
from copy import copy
import struct
class Source49(r.Input):
 def partition(self,strip):
  proxy=copy(self);proxy.m=dict(self.m);proxy.g=dict(self.g)
  proxy.m['parts']=[dict(p) for p in self.m['parts']]
  proxy.g['materials']=[dict(m) for m in self.g['materials']]
  seen=set()
  for pr,p in zip(self.main,proxy.m['parts'],strict=True):
   material=proxy.g['materials'][pr['material']]
   assert material['name']==p['name']
   tag=p['name'].rsplit('_',1)[-1].lower()
   if tag=='eyebrow02':
    if p['head']!=p['triangles']:raise ValueError('secondary brow touches non-head bones')
    tag='eyebrow'
   elif tag in seen or tag not in {'body','face','hair','eyebrow','eyemouth'}:raise ValueError('unverified material '+p['name'])
   seen.add(tag)
   material['name']=p['name']='role_'+tag
  if not {'body','face','hair'}<=seen:raise ValueError('missing class')
  return r.Input.partition(proxy,strip)
def assemble(b,h,sync=True):
 orig=r.TAKES
 def heads(s):return [a['name']for a in s.g.get('animations',[])]
 a1,a2=heads(b),heads(h)
 used=[k for k in orig if a1.count(k)==1 and a2.count(k)==1]
 data,info=compile_rig(b,h,sync,used)
 if not used:
  # A rig without shared source clips has no native motion. Never invent an empty glTF animation array.
  gl=r.GLB(data);g=gl.g
  assert not g.pop('animations')
  meta=json.dumps(g,separators=(',',':'),allow_nan=False).encode()
  meta+=b' '*(-len(meta)%4)
  data=struct.pack('<4s4I',b'glTF',2,28+len(meta)+len(gl.bin),len(meta),0x4e4f534a)+meta+struct.pack('<I4s',len(gl.bin),b'BIN\0')+gl.bin
 info.update(sha256=sha(data),bytes=len(data),sharedTakes=used,missingTakes=[n for n in orig if n not in used])
 gl=r.GLB(data);g=gl.g
 assert len(g['skins'])==1 and len(g.get('animations',[]))==len(used)
 assert len(g['skins'][0]['joints'])==info['outputSkinJoints']
 for a in g.get('animations',[]):
  targets=[(t['target']['node'],t['target']['path']) for t in a['channels']]
  assert len(set(targets))==len(targets) and all(0<=i<len(g['nodes']) for i,_ in targets)
 primitives=g['meshes'][g['nodes'][info['mainNode']]['mesh']]['primitives']
 def read(ref,key):return gl.get(primitives[ref[0]]['attributes'][key])[ref[1]]
 for s in info['seam']:
  for j in s['B']+s['H']:
   for key in ['POSITION']+(['JOINTS_0','WEIGHTS_0'] if sync else []):assert np.array_equal(read(j,key),read(s['B'][0],key))
 return data,info
