"""Mixed 10/8 pilot using the frozen in-memory corner interpolation.
Compilation is isolated from the normal worker. Re-evaluate all ten animated welds.
"""
from pathlib import Path
import sys,functools,collections
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import rules91 as rg, rings91 as ring,fit91 as f
import numpy as np
from numpy.linalg import norm
e=rg.e;sample72=f.sample72;fan_table=f.fan_table
@functools.lru_cache(None)
def lib():
    bd,a=ring.load()
    import assembly92_10to8 as mix
    need(Path(mix.__file__).resolve()==D/'assembly92_10to8.py' and mix._a is a,'wrong split engine')
    return bd,mix
@functools.lru_cache(None)
def roster():
    return {r['id']:r['label'] for r in read(V/'registry.json')},ring.plan()[1],set(read(V/'segments.json'))
def playback(blob,rate=30):
    """Actual animated skin matrices, not unskinned source node distances. All clips in this file."""
    gl=e.e.r.GLB(blob);m=gl.g;sk=m['skins'][0]
    ibms=gl.get(sk['inverseBindMatrices']).astype(float).reshape(-1,4,4).transpose(0,2,1)
    p,j,w,tri,corners=fan_table(gl)
    ids,ix=np.unique(j[w>0],return_inverse=True)
    palette=ibms[ids]
    positions=np.c_[p,np.ones(len(p))]
    # Collapse static weights & inverse binds, then animate only the genuinely used palette.
    factors=np.zeros((len(p),len(ids),4))
    for i,k in enumerate(ids):
        factors[:,i]=(positions@palette[i].T)*np.sum(w*(j==k),axis=1)[:,None]
    factors=factors.reshape(len(p),-1)
    corners=[np.where(corners==i)[0]for i in range(len(m['asset']['extras']['assembly46']['seam']))]
    need(len(corners)==10 and all(len(row)>=2 for row in corners),'incomplete moving seam')
    def metrics(t):
        edge=np.roll(t,-1,axis=-2)-t
        cross=np.cross(edge[...,0,:],edge[...,1,:])
        return norm(edge,axis=-1),cross,norm(cross,axis=-1)
    original,_,size=metrics(p[tri])
    summary=[]
    for take in m.get('animations',[]):
        end=float(max(gl.get(x['input']).max()for x in take['samplers']))
        need(0<end<40,'clip length')
        ts=np.linspace(0,end,1+int(np.ceil(rate*end-0.0001)))
        get=sample72.worlds(gl,take,ts)
        palette=np.stack([get(sk['joints'][k])[:,:3]for k in ids],axis=2).reshape(len(ts)*3,-1)
        v=(palette@factors.T).reshape(len(ts),3,len(p)).transpose(0,2,1)
        crack=float(max(abs(v[:,row]-v[:,row[:1]]).max() for row in corners))
        need(np.isfinite(v).all()and crack<1e-7,'moving seam split')
        edges,n,area=metrics(v[:,tri])
        er=edges/original;ar=area/size
        unit=n/np.maximum(area[...,None],1e-19)
        cos=(unit[1:]*unit[:-1]).sum(-1)
        row,face=map(int,np.unravel_index(cos.argmin(),cos.shape))
        summary.append(dict(clip=take['name'],samples=len(ts),duration=end,rate=rate,
           minEdge=float(er.min()),maxEdge=float(er.max()),minArea=float(ar.min()),maxArea=float(ar.max()),
           minDot=float(cos.min()),at=float(ts[row+1]),face=face,splitMM=1000*crack))
    return summary

def solve(h,b,recipe=None):
    start=time.perf_counter();bd,mix=lib()
    names,ten,pool=roster();x=dict(rule='split')
    data=item=None
    try:
        need(h in ten and b in pool or b in ten and h in pool,'uncertified segment count')
        data,info=mix.assemble_10_to_8(h,b)
        token=digest(data)
        x['assembly']=token
        quality=info['adjacentFaceQuality']
        q=bd.deepread(data,token,h,b)
        gl=e.e.r.GLB(data);tag=gl.g['asset']['extras']['assembly46']
        need(quality['oneSkin'] and quality['serializedPositionMatch'] and quality['seamCopiesWeightMaxDelta']<1e-6 and
             quality['seamCopiesPositionMaxDelta']<=1.e-7 and len(tag['seam'])==10,'seam serialization')
        need(q['sha256']==token==info['sha256'] and len(q['clips'])==len(info['sharedTakes']) and info['seamPoints']==10,'native output')
        need(max(info['restGapBeforeMm'])<=8.000001,'collar-gap')
        x.update(quality=quality,restMm=max(info['restGapBeforeMm']),triangles=info['mainFaces'])
        results=[]
        for rate in [30,60]:
            results.extend(playback(data,rate))
        x.update(checks=results)
        if not f.accepted(results):
            import arcTen91 as arc
            x['first']={'code':'moving-collar','stage':'before-arc'}
            detail={};x['detail']=detail
            if recipe:
                need(token==recipe['assembly'],'base mismatch')
                a,w=arc.read_arc(gl)[-1],np.asarray(recipe['weights'])
            else:
                z=arc.solve_path(gl,detail)
                need(z is not None,'moving-collar')
                a,w=z
            new,patch=arc.update(data,a,w)
            evidence=bd.deepread(new,digest(new),h,b)
            revised=playback(new,30)+playback(new,60)
            need(f.accepted(revised)and evidence['clips']==q['clips'],'moving-collar')
            x.update(revised=revised,weights=w.tolist())
            q=evidence;data=new;token=digest(new)
        if recipe:need(token==recipe['sha256'],'unaligned recipe')
        n=len(q['clips'])
        item=dict(head=h,body=b,bytes=len(data),name=names[h]+'头 × '+names[b]+'身',sha256=token,route91='split',
           native=n,joints=q['joints'],notes=['八点领口补两个边点，已核贴图和邻面']+([]if n else ['没有自带动作，可借演']),
           mainFaces=info['mainFaces'],coatFaces=0,check91={k:q[k]for k in ['weightedJoints','maxIBError','maxWeightError','independentBinds','rigid']})
        item['ms']=int((time.perf_counter()-start)*1000)
        x.update(native=n,sha256=token)
    except (RuntimeError,ValueError,KeyError,AssertionError,IndexError,TypeError)as ex:
        data=item=None
        err=rg.error(ex)
        if 'moving-collar'in str(ex):err['code']='moving-collar'
        if 'interpolated correspondence'in str(ex):err['code']='collar-gap'
        x.update(error=err)
    finally:mix._a.clear_caches()
    x['ms']=round(1000*(time.perf_counter()-start),2)
    return data,item,[x]
