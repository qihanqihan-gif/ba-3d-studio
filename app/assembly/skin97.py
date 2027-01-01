"""Local ring weights. Kept on original live joints. Any additional skin channel,
such as Clavicle, is immutable. All UV copies receive identical serialized data."""
from pathlib import Path
import sys,json,struct
sys.path.insert(0,str(Path(__file__).resolve().parent))
import core97 as a
from stock97 import glb,need,check,f
import numpy as np
BONES=('Bip001 Head','Bip001 Neck','Bip001 Spine1')
def table(g):
    p,j,w,tri,slots=f.fan_table(g)
    sk=g.g['skins'][0];names=[g.name(i)for i in sk['joints']]
    check(all(names.count(bone)==1 for bone in BONES),'arc: no unique palette')
    pal=np.asarray([names.index(bone)for bone in BONES])
    n=len(g.g['asset']['extras']['assembly46']['seam'])
    seam=np.asarray([np.flatnonzero(slots==k)[0]for k in range(n)])
    weights=np.stack([np.sum((j[seam]==b)*w[seam],axis=1) for b in pal],axis=1)
    outside=(~np.isin(j[seam],pal)) & (w[seam]>0)
    check(np.all(outside.sum(axis=1)<=1)and np.min(weights.sum(axis=1))>=.75,'arc: external influence')
    for k in np.unique(j[seam][outside]):
        check(names[k] in ('Bip001 L Clavicle','Bip001 R Clavicle','Bip001 Spine'),'arc: external joint')
    return p,j,w,tri,slots,sk,pal,seam,weights,outside
def apply(data,solution):
    g=glb(data)
    p,j,w,tri,slots,sk,pal,seam,orig,extra=table(g)
    tag=g.g['asset']['extras']['assembly46']
    values=np.asarray(solution,dtype=float)
    check(orig.shape==values.shape and np.isfinite(values).all()and np.all(values>=0)and np.max(abs(values-orig))<=.6,
          'arc: excessive single-bone change')
    check(np.allclose(values.sum(1),orig.sum(1),atol=1.e-7,rtol=0),'arc: outside weight changed')
    d=abs(values-np.roll(values,1,axis=0)).max(1)
    before=abs(orig-np.roll(orig,1,axis=0)).max(1)
    check(np.all(d<=np.maximum(.155,before+.015)+1.e-7),'arc: excessive step')
    m=g.g;pr=m['meshes'][m['nodes'][tag['mainNode']]['mesh']]['primitives']
    need('seamMotion97'not in tag and len(m['buffers'])==1 and len(m['skins'])==1,'already processed')
    # Omit the JSON header from binary offsets. Collected write ranges are disjoint,
    # in-bounds, and limited to the recorded welded copies.
    buf=bytearray(g.bin);touched={};locations=set()
    def put(i,v,bits,code):
        acc=m['accessors'][i];view=m['bufferViews'][acc['bufferView']]
        size=bits.itemsize*4;local=acc.get('byteOffset',0)+size*v;offset=local+view.get('byteOffset',0)
        need(view.get('buffer',0)==0 and acc['type']=='VEC4'and acc['componentType']==code and 0<=v<acc['count'] and
             0<=local<=view['byteLength']-size and 'sparse' not in acc and not acc.get('normalized') and view.get('byteStride',size)==size,'layout')
        need(not locations.intersection(range(offset,offset+size))and g.get(i)[v].tobytes()==buf[offset:offset+size],'address')
        locations.update(range(offset,offset+size));buf[offset:offset+size]=bits.tobytes()
        touched.setdefault(i,{})[v]=bits
    for k,row in enumerate(tag['seam']):
        entry=[(int(q),float(v))for q,v in zip(pal,values[k])if v>0]
        own=seam[k];entry.extend((int(j[own,u]),float(w[own,u]))for u in np.flatnonzero(extra[k]))
        need(0<len(entry)<=4 and len(set(z[0]for z in entry))==len(entry),'too many influences')
        packed=sorted(entry,key=lambda q:(-q[1],q[0]))+[(0,0.)]*(4-len(entry))
        ji,wt=map(list,zip(*packed))
        for ps,v in row['H']+row['B']:
            attrs=pr[ps]['attributes']
            put(attrs['JOINTS_0'],v,np.array(ji,dtype='<u2'),5123)
            put(attrs['WEIGHTS_0'],v,np.array(wt,dtype='<f4'),5126)
    for i,table0 in touched.items():
        v=g.get(i).copy()
        for k,row in table0.items():v[k]=row
        m['accessors'][i].update(min=v.min(0).tolist(),max=v.max(0).tolist())
    tag['seamMotion97']=dict(source=a.digest(data),policy='local-neighbour-palette',jointNames=BONES,
      externalKept=int(extra.sum()),copies=sum(map(len,touched.values()))//2)
    header=json.dumps(m,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode('utf8')
    header+=b' '*(-len(header)%4)
    need(len(buf)%4==0,'unaligned buffer')
    out=struct.pack('<4sIII4s',b'glTF',2,28+len(header)+len(buf),len(header),b'JSON')+header+struct.pack('<I4s',len(buf),b'BIN\0')+buf
    r=glb(out)
    for i,table0 in touched.items():
        v=r.get(i)
        for k,row in table0.items():need(np.array_equal(row,v[k]),'writeback')
    need(buf==r.bin and r.g['animations']==m['animations'] and r.g['skins']==m['skins'],'serialized skin or motion')
    return out
