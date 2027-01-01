"""Apply a fixed, content-bound collar profile. Reject any missing or changed geometry."""
import hashlib,struct,json
from pathlib import Path
import numpy as np
HOME=Path(__file__).resolve().parent
def profiles():
 plans={}
 for n in ('动作校准75.json',):
  p=HOME/n;assert p.resolve(strict=True)==p
  for x in json.loads(p.read_text('utf8')):
   if x['status']!='candidate':continue
   assert x['sha'] not in plans and min(q['dot']for q in x['prior']+x['dense'])<0
   failures=set()
   for before,after in [(x['prior'],x['after']),(x['dense'],x['afterDense'])]:
    assert len(before)==len(after)==6
    for k,(r,v) in enumerate(zip(before,after)):
     assert v['maxEdge']<=r['maxEdge']*1.06 and v['shiftMm']<=12.5 and v['dot']>0 and v['area']>1e-5
     if v['dot']<=.84 or v['area']<max(.085,r['area']*.88):failures.add(k)
   assert sorted(failures)==x['review'] and len(failures)<=1
   for k in failures:
    assert k>=3
    for name,limit in [('dot',.15),('area',0)]:
     assert min(x[f][k][name]for f in ('after','afterDense'))>max(limit,min(x[f][k][name]for f in ('prior','dense')))
   plans[x['sha']]=x
 return plans
plans=profiles()
def apply(data,parse):
 key=hashlib.sha256(data).hexdigest()
 if key not in plans:return data,None
 x=plans[key]
 model=parse(data);g=model.g
 assert len(g['skins'])==1 and len(g['buffers'])==1
 info=g['asset']['extras']['assembly46'];pr=g['meshes'][g['nodes'][info['mainNode']]['mesh']]['primitives']
 names=[g['nodes'][i]['name']for i in g['skins'][0]['joints']]
 assert x['joints']==['Bip001 Head','Bip001 Neck','Bip001 Spine1']
 assert all(names.count(j)==1 for j in x['joints'])
 picks=[names.index(j) for j in x['joints']]
 w=np.array(x['weights']);base=np.array(x['before'])
 assert w.shape==base.shape==(8,3) and w.min()>=0 and np.max(abs(w-base))<=.60 and np.allclose(w.sum(1),1,atol=1e-7,rtol=0)
 assert len(info['seam'])==8
 pos=28+struct.unpack_from('<I',data,12)[0]
 assert data[pos-4:pos]==b'BIN\0'
 buf=bytearray(data);regions=[];expect=[]
 def put(a,j,v,dt,ct):
  acc=g['accessors'][a];view=g['bufferViews'][acc['bufferView']]
  assert acc['type']=='VEC4' and acc['componentType']==ct and 0<=j<acc['count']
  assert not view.get('buffer',0) and 'sparse' not in acc and not acc.get('normalized')
  step=np.dtype(dt).itemsize*4;assert view.get('byteStride',step)==step
  local=acc.get('byteOffset',0)+j*step
  assert 0<=local<=view['byteLength']-step
  k=pos+view.get('byteOffset',0)+local
  assert k+step<=len(data) and data[k:k+step]==model.get(a)[j].tobytes()
  assert all(k+step<=l or k>=r for l,r in regions)
  regions.append((k,k+step));arr=np.array(v,dtype=dt);buf[k:k+step]=arr.tobytes();expect.append((a,j,arr))
 for i,s in enumerate(info['seam']):
  assert s['H'] and s['B']
  ranked=sorted(zip(picks,w[i]),key=lambda v:-v[1])
  js=[p if z>0 else 0 for p,z in ranked]+[0];ws=[z for p,z in ranked]+[0]
  for slot,j in s['H']+s['B']:
   attrs=pr[slot]['attributes'];ja=attrs['JOINTS_0'];wa=attrs['WEIGHTS_0']
   orig=np.zeros(3)
   for bone,weight in zip(model.get(ja)[j],model.get(wa)[j]):
    if weight>0:orig[picks.index(bone)]+=weight
   assert np.allclose(base[i],orig,atol=2e-7,rtol=0)
   put(ja,j,js,'<u2',5123);put(wa,j,ws,'<f4',5126)
 edited=parse(bytes(buf))
 for a in {k for k,_,_ in expect}:
  v=edited.get(a);acc=g['accessors'][a]
  acc.update(min=v.min(0).tolist(),max=v.max(0).tolist())
 info['seamMotion75']=dict(base=key,mode=x['blend'],step=x['step'],checked=6,review=[x['clips'][i]for i in x['review']])
 header=json.dumps(g,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode()
 header+=b' '*(-len(header)%4)
 tail=bytes(buf[pos-8:])
 blob=struct.pack('<4sIII4s',b'glTF',2,20+len(header)+len(tail),len(header),b'JSON')+header+tail
 new=parse(blob)
 assert blob!=data and new.g==g and new.bin==edited.bin
 for a,j,v in expect:assert np.array_equal(new.get(a)[j],v)
 return blob,dict(base=key,copies=len(regions)//2,blend=x['blend'],step=x['step'])
