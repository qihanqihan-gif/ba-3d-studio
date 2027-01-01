"""Jointly choose a small symmetric head translation and a continuous collar weld.
Probe only earlier collar-gap refusals. Recompute geometric and both animation gates.
Moves are tested in the body's local sagittal plane; the 4/8/6 mm caps never change.
"""
from pathlib import Path
import sys,types,collections,functools
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import balance91 as arc, fit91 as f
from fit91 import np,norm
def offsets(delta,B):
    # units m, most stable average first; discrete minimax alternatives in the symmetry plane
    v=delta.mean(0)
    axis=B.head[:3,:2]
    m=axis.T@v
    need(np.allclose(axis.T@axis,np.eye(2),atol=1e-5),'body plane')
    lines=[]
    phi=np.arctan2(m[1],m[0])
    for travel in [.004,.00325,.0025,.00175,.001]:
        for a in np.arange(-100,101,5):
            angle=phi+np.radians(a)
            move=travel*(axis@np.array([np.cos(angle),np.sin(angle)]))
            move*=min(1.,.004/norm(move))
            residual=norm(delta-move,axis=1)
            if max(residual)>.007999995 or norm(residual)>=norm(delta):continue
            lines.append((float(max(residual)+.09*norm(residual)),move))
    lines.sort(key=lambda u:u[0])
    ans=[];old=v*min(1.,.004/max(norm(v),1e-10))
    for tolerance in [.00125,.00042,.00013]:
        for score,move in lines:
            if len(ans)>=15:break
            if min(norm(move-p)for p in [*ans,old])<tolerance:continue
            ans.append(move)
    return ans
def choose(H,B,A,move):
    h,b=f.c.collar71.ring(H,B,A);v=b-h
    before=norm(v,axis=1);after=norm(v-move,axis=1)
    if before.max()<=.008 or after.max()>.008 or norm(after)>=norm(before)or norm(move)>.0040000001 or abs(move@B.head[:3,2])>1e-7:return None
    trial=A.copy();trial[:3,3]+=move
    strip=f.c._fans(H,B,trial)
    if strip is None:return None
    ref,idx=strip
    val=f.fan.fan_cycle(ref,idx,h+move,b)
    if not val:return None
    val['body']=b.tolist()
    return trial,dict(moveMm=(move*1000).tolist(),beforeMm=1000*float(before.max()),afterMm=1000*float(after.max()),faces=len(ref),
            shapeMm=1000*float(norm(v-v.mean(0),axis=1).max()),improvedSlots=int(sum(after<before)),fan91=val)
def compiler(pair):
    src=f.route(False)
    cfg=types.SimpleNamespace(**{**vars(f.c),'plan':lambda H,B,A:pair,'anchor':f.anchor,'verify':f.verify})
    base=src.__globals__['e'].assemble
    rig=f.rg.clone(base.__globals__['compile_rig'],collar74=cfg)
    build=f.rg.clone(base,compile_rig=rig)
    api=types.SimpleNamespace(**{**vars(f.e.e),'assemble':build})
    return f.rg.clone(src,e=api,collar74=cfg)
def attempt(h,b,certificate=None,limit=5):
    start=time.perf_counter()
    H=f.e.load_part(h,'H');B=f.e.load_part(b,'B')
    H.ring();B.ring()
    A=B.head@np.linalg.inv(H.head)
    head,body=f.c.collar71.ring(H,B,A)
    opts=[np.asarray(certificate['move'])] if certificate else offsets(body-head,B)
    attempts=[];viable=[]
    for move in opts:
        pair=choose(H,B,A,move)
        if pair:
            val=pair[1]['fan91']['score'];viable.append((val,move,pair))
    viable.sort(key=lambda z:z[0])
    proposals=[]
    for threshold in [.00125,.0002,.0]:
        for z in viable:
            if len(proposals)>=limit:break
            if not any(norm(z[1]-a[1])<=threshold for a in proposals):proposals.append(z)
    for val,move,pair in proposals:
        receipt=dict(score=val,move=move.tolist(),travel=float(norm(move)*1000))
        attempts.append(receipt)
        try:
            data,item=compiler(pair)(h,b,{})
            receipt['raw']=digest(data)
            if certificate:need(receipt['raw']==certificate['raw'],'geometry digest')
            f.bd.deepread(data,receipt['raw'],h,b)
            gl=arc.parse(data)
            quick=f.playback(data,30)
            receipt['baseFails']=[q['clip']for q in quick if not f.accepted([q])]
            if certificate:
                choice=certificate.get('weights')
                if choice is not None:
                    m=arc.read_arc(gl)[-1]
                    data,patch=arc.update(data,m,np.array(choice))
                    receipt.update(weights=choice,patch=patch)
            elif not f.accepted(quick):
                d={}
                ans=arc.solve_path(gl,d)
                if ans is None:
                    receipt['blocked']=d;continue
                a,z=ans
                data,patch=arc.update(data,a,z)
                receipt.update(weights=z.tolist(),patch=patch,weightDetail=d)
            checks=[f.playback(data,k)for k in (30,60)]
            if not all(f.accepted(v) for v in checks):
                receipt['motionFail']=[q['clip']for rows in checks for q in rows if not f.accepted([q])]
                continue
            token=digest(data)
            if certificate:need(token==certificate['sha256'],'variant changed')
            need(len(f.bd.deepread(data,token,h,b)['clips'])==item['native'],'clips')
            item.update(bytes=len(data),sha256=token,route91='sweep')
            item['notes']=['已核对领口相邻面和随动，请复看外借动作。']+item['notes']
            return data,item,dict(rule='sweep',native=item['native'],sha256=token,checks=checks,viable=len(viable),
                recipe=dict(move=receipt['move'],raw=receipt['raw'],weights=receipt.get('weights'),sha256=token),attempts=attempts,
                ms=round((time.perf_counter()-start)*1000,2))
        except (ValueError,RuntimeError,AssertionError,KeyError,IndexError)as exc:
            if certificate:raise
            receipt['error']=type(exc).__name__+' '+str(exc)[:180]
        finally:
            f.e.e.r.GLB.world.cache_clear()
            f.e.e.r.Writer.mat.cache_clear()
    return None,None,dict(rule='sweep',attempts=attempts,error=dict(code='moving-collar',at='offset',why='no closed variant'),viable=len(viable),ms=round((time.perf_counter()-start)*1000,2))
