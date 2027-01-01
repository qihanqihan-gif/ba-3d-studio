"""Reproducible graft route for different local collar-width profiles.
Only for certified pairs in the candidate. Enforces the previous rigid travel envelope,
plus checks of every serialized UV seam corner, all surrounding faces and native takes.
"""
from pathlib import Path
import sys,types,functools,collections,itertools,math
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import rules91 as rg,fan91 as fan,bound91 as bd
import numpy as np
from numpy.linalg import norm
e=rg.e;c=e.collar74
with e.scripts():import sample72
need(Path(sample72.__file__).resolve()==S/'sample72.py','bad sampler')
def plan(H,B,A):
    answer=fan.choice(H,B,A)
    if not answer:raise ValueError('fan91: no closed seam meeting adjacent-face limits')
    trial,fit=answer
    h,b=c.collar71.ring(H,B,trial)
    fit['fan91']['body']=b.tolist()
    return trial,fit
def anchor(h,b,fit):
    plan=fit['fan91']
    rows=np.where(norm(np.array(plan['body'])-b,axis=1)<1.e-7)[0]
    need(len(rows)==1,'ambiguous welded corner')
    i=rows[0];p=np.asarray(plan['target'][i])
    need(norm(h+(b-h)*plan['shares'][i]-p)<1e-7,'point recomputation')
    return p
def fan_table(gl):
    m=gl.g;tag=m['asset']['extras']['assembly46']
    primitives=m['meshes'][gl.ns[tag['mainNode']]['mesh']]['primitives']
    slots={}
    for k,p in enumerate(tag['seam']):
        need(len(p['B']) and len(p['H']),'open seam')
        allpoints=[]
        for i,v in p['H']+p['B']:
            slots.setdefault(i,{})[v]=k
            attr=primitives[i]['attributes']
            allpoints.append(np.r_[gl.get(attr['POSITION'])[v],gl.get(attr['JOINTS_0'])[v],gl.get(attr['WEIGHTS_0'])[v]])
        need(all(np.array_equal(allpoints[0],w)for w in allpoints),'seam can detach')
    points=[];joints=[];weights=[];triangles=[];corners=[]
    total=0
    for i,ids in sorted(slots.items()):
        p=primitives[i];a=p['attributes']
        need(not p.get('targets') and not p.get('extensions'),'unsupported animation at seam')
        tri=gl.get(p['indices']).reshape(-1,3)
        tri=tri[np.isin(tri,list(ids)).any(1)]
        used,idx=np.unique(tri.ravel(),return_inverse=True)
        triangles.append(idx.reshape(-1,3)+total)
        corners.extend(ids.get(int(n),-1)for n in used)
        points.append(gl.get(a['POSITION'])[used].astype(float))
        joints.append(gl.get(a['JOINTS_0'])[used].astype(int))
        weights.append(gl.get(a['WEIGHTS_0'])[used].astype(float))
        total+=len(used)
    return [np.concatenate(x)for x in (points,joints,weights,triangles)]+[np.array(corners)]
def verify(H,B,gl,info):
    rec=info['collar71'];record=rec['fan91']
    need(rec==gl.g['asset']['extras']['assembly46']['collar71'],'unrecorded fit')
    A=np.array(info['headMatrix']);h,b=c.collar71.ring(H,B,A)
    w=np.asarray(record['shares']);t=h+(b-h)*w[:,None]
    need(len(w)==8 and min(w)>=.2 and max(w)<=.8 and max(abs(w-np.roll(w,1)))<=.15000001,'share transition')
    need(max(norm(t-h,axis=1).max(),norm(t-b,axis=1).max())<=.006,'max shift')
    c.collar71.verify(H,B,gl,info,expected=t)
    fanpos,sub=c._fans(H,B,A);want=fanpos.copy();want[sub>=0]=t[sub[sub>=0]]
    points,_,_,tri,_=fan_table(gl)
    actual=points[tri]
    need(len(actual)==rec['faces'] and np.allclose(want,actual,atol=2e-6,rtol=0),'readback fan mismatch')
    need(c._quality(fanpos,actual[None])[3][0],'fan quality after serialization')
    need(len(gl.g['skins'])==1 and len(gl.g['asset']['extras']['assembly46']['seam'])==8,'topology')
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
    corners=[np.where(corners==i)[0]for i in range(8)]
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
def accepted(checks):
    # Filter extreme collapse, stretching and sudden reversals. Passing isn't a visual approval.
    return all(q['minDot']>=.25 and q['minArea']>=.25 and q['maxArea']<=3.5 and
            q['minEdge']>=.45 and q['maxEdge']<=1.8 and q['splitMM']<=.0001 for q in checks)
@functools.lru_cache(maxsize=2)
def route(inherit=False):
    orig=rg.inherited() if inherit else e.assemble
    base=orig.__globals__['e'].assemble
    proxy=types.SimpleNamespace(**{**vars(c),'plan':plan,'anchor':anchor,'verify':verify})
    rig=rg.clone(base.__globals__['compile_rig'],collar74=proxy)
    build=rg.clone(base,compile_rig=rig)
    api=types.SimpleNamespace(**{**vars(e.e),'assemble':build})
    # The old ownership test also recomputes a collar coordinate. Feed the local
    # slot's share instead of the former scalar. Leave every assertion in place.
    import inspect
    check=inspect.getsource(e.verify70.verify)
    marker="(info.get('collar71') or {}).get('share74',.5)"
    need(check.count(marker)==1 and Path(inspect.getsourcefile(e.verify70.verify)).resolve()==S/'verify70.py','verify70 signature')
    inside=dict(e.verify70.verify.__globals__)
    exec(compile(check.replace(marker,"info['collar71']['fan91']['shares'][k]"),'verify70-local-share','exec'),inside)
    verifier=types.SimpleNamespace(verify=inside['verify'])
    return rg.clone(orig,e=api,collar74=proxy,verify70=verifier)
def fit(h,b,steps,rate=30):
    initial=steps[-1]
    need(initial.get('error',{}).get('code')=='collar-gap' and initial['rule']in ('075','088'),'not eligible')
    trace={};t0=time.perf_counter()
    kind='neck' if initial['rule']=='075' else 'neck+088'
    try:
        data,item=route(initial['rule']=='088')(h,b,trace)
        if initial['rule']=='088':need(any(x.get('anchorNode88')is not None for x in item['bridges']),'missing inherited anchor')
        meta=bd.deepread(data,item['sha256'],h,b)
        need(meta['sha256']==item['sha256'] and len(meta['clips'])==item['native'],'wrong output')
        checks=playback(data,rate)
        f=item['collar71'];p=f['fan91']
        note=dict(rule=kind,sha256=item['sha256'],native=item['native'],ms=round((time.perf_counter()-t0)*1000,2),
           first=trace.get('first'),retry=trace.get('retry'),clips=checks,fit=dict(beforeMm=f['beforeMm'],afterMm=f['afterMm'],
           travel=norm(f['moveMm']),space=f['shapeMm'],maxShift=p['maxShift'],faces=f['faces'],minEdge=p['minimum'],maxEdge=p['maximum'],cos=p['minCos'],shares=p['shares']))
        steps.append(note)
        if not accepted(checks):
            steps.append(dict(rule='neck-guard',error=dict(at='playback',why='collar dynamic edge or turn',code='moving-collar'),ms=0))
            return None,None,steps
        item['route91']='neck'
        item['notes']=[s for s in item['notes']if s!='已平移头部对齐领口，请查看侧面']
        item['notes'].insert(0,'分段对齐领口，建议转到侧面检查')
        return data,item,steps
    except (RuntimeError,AssertionError,ValueError,IndexError,KeyError)as ex:
        steps.append(dict(rule=kind,error=rg.error(ex),first=trace.get('first'),retry=trace.get('retry'),ms=round((time.perf_counter()-t0)*1000,2)))
        return None,None,steps
    finally:
        e.e.r.GLB.world.cache_clear();e.e.r.Writer.mat.cache_clear()
