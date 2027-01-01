"""Experimental, immutable local collar blend for a previously impossible seam.
One vector per ring corner shared by both surfaces and all poses. Strictly subordinate
to geometric correspondence, serialized round-trip and native moving-face guards.
No standalone weight-only edits or origin edits.
"""
import sys,inspect,itertools,functools,collections
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import fit91 as f
from fit91 import np,norm
parse=f.e.e.r.GLB
JOINT=['Bip001 Head','Bip001 Neck','Bip001 Spine1']
def trust(g):
    x=g.g
    need(len(x['skins'])==1,'skin')
    sk=x['skins'][0]
    labels=[g.name(n)for n in sk['joints']]
    need(all(labels.count(n)==1 for n in JOINT),'neck palette')
    return sk,np.array([labels.index(n)for n in JOINT],dtype=int)
def read_arc(g):
    sk,pal=trust(g)
    p,j,w,tri,c=f.fan_table(g)
    seam=np.array([np.where(c==k)[0][0]for k in range(8)])
    weights=np.stack([((j[seam]==v)*w[seam]).sum(1) for v in pal],axis=-1)
    need(np.allclose(weights.sum(1),1,rtol=0,atol=1e-7),'external bone at weld')
    return sk,pal,p,j,w,tri,c,seam,weights
def paths(g,rate=30):
    sk,pal,p,j,w,tri,c,seam,weights=read_arc(g)
    ids=np.unique(np.r_[j[w>0],pal])
    ib=g.get(sk['inverseBindMatrices']).astype(float).reshape(-1,4,4).transpose(0,2,1)
    pos=np.c_[p,np.ones(len(p))]
    factors=np.stack([(pos@ib[k].T)*((j==k)*w).sum(1)[:,None]for k in ids],1).reshape(len(p),-1)
    axes=np.stack([pos[seam]@ib[k].T for k in pal],0)
    takeList=g.g.get('animations',[])
    need(takeList,'empty')
    counts=[];base=[];degrees=[];tim=[]
    for z,take in enumerate(takeList):
        end=float(max(g.get(x['input']).max()for x in take['samplers']))
        ts=np.linspace(0,end,1+int(np.ceil(rate*end-0.0001)))
        counts.append(len(ts));tim.extend((z,float(t))for t in ts)
        get=f.sample72.worlds(g,take,ts)
        stack=np.stack([get(sk['joints'][k])[:,:3]for k in ids],axis=2)
        v=(stack.reshape(len(ts)*3,-1)@factors.T).reshape(len(ts),3,len(p)).transpose(0,2,1)
        d=np.einsum('tcbp,bkp->tkbc',stack[:,:,np.searchsorted(ids,pal)],axes)
        base.append(v);degrees.append(d)
    base=np.concatenate(base);degrees=np.concatenate(degrees)
    adjacent=np.ones(len(base)-1,bool)
    adjacent[np.cumsum(counts)[:-1]-1]=False
    need(np.allclose(np.einsum('tkbc,kb->tkc',degrees,weights),base[:,seam],rtol=0,atol=1e-8),'blend mismatch')
    fit=tuple(tuple(sorted(set(v[v>=0].tolist())))for v in c[tri])
    pairs={tuple(sorted((k,(k+1)%8)))for k in range(8)}
    need(pairs<=set(fit)<=({(k,)for k in range(8)}|pairs),'unexpected fan topology')
    return p,tri,c,seam,weights,base,degrees,adjacent,fit,tim
def sparse_fames(base,p,tri,adj):
    # a sparse prefix only rules out candidates. Accepted ones still face both full samplings.
    edges=np.roll(base[:,tri],-1,axis=2)-base[:,tri]
    norms=norm(edges,axis=-1)
    raw=np.roll(p[tri],-1,axis=1)-p[tri]
    er=norms/norm(raw,axis=-1)
    n=np.cross(edges[:,:,0],edges[:,:,1])
    area=norm(n,axis=-1)
    ar=area/norm(np.cross(raw[:,0],raw[:,1]),axis=-1)
    u=n/np.maximum(area[:,:,None],1e-20)
    d=(u[1:]*u[:-1]).sum(-1)
    d[~adj]=1
    ids=np.unique(np.r_[np.arange(0,len(base),max(1,len(base)//26)),er.min(2).argmin(0),er.max(2).argmax(0),ar.argmin(0),ar.argmax(0),d.argmin(0),d.argmin(0)+1])
    return ids
def solve_path(g,detail):
    p,tri,c,seam,weights,base,d,adj,fit,tim=paths(g)
    opts=[];curves=[];costs=[]
    # Preserve unit sum. Changes occur only at the shared 8-corner weld.
    for k in range(8):
        start=weights[k]
        states=np.array([start]+[[a/20,(20-a-b)/20,b/20] for b in [0,2,4] for a in range(20-b,-1,-1)])
        states=np.unique(np.round(states,9),axis=0)
        states=states[np.max(abs(states-start),axis=1)<=.59999999]
        paths0=np.einsum('tbc,nb->ntc',d[:,k],states)
        delta=paths0-base[:,seam[k]]
        ok=norm(delta,axis=2).max(1)<=.0125
        costs.append(((states[ok]-start)**2).sum(1)+(delta[ok]**2).sum(2).mean(1)*15000)
        opts.append(states[ok]);curves.append(paths0[ok])
    sparse=sparse_fames(base,p,tri,adj)
    def feasible(key,ways):
        ix=[i for i,v in enumerate(fit) if set(v)==set(key)]
        if not ix:
            need(len(key)==1,'no adjoining faces')
            return ways
        tid=tri[ix];slots=c[tid]
        where=[np.where(slots==k) for k in key]
        ref=p[tid]
        e0=np.roll(ref,-1,axis=1)-ref
        r0=(e0**2).sum(2)
        a0=(np.cross(e0[:,0],e0[:,1])**2).sum(-1)
        for frames in [sparse,np.arange(len(base))]:
            if not len(ways):break
            adj1=adj[frames[:-1]]&(np.diff(frames)==1)
            val=base[frames][:,tid]
            done=[]
            for off in range(0,len(ways),24):
                cur=ways[off:off+24]
                z=np.broadcast_to(val,(len(cur),*val.shape)).copy()
                for j,(a,b) in enumerate(where):z[:,:,a,b,:]=curves[key[j]][cur[:,j]][:,frames,None,:]
                e=np.roll(z,-1,axis=3)-z
                q=np.einsum('btfij,btfij->btfi',e,e)
                permit=((q>=.45**2*r0)&(q<=1.8**2*r0)).all(axis=(1,2,3))
                if not permit.any():continue
                e=e[permit]
                normal=np.cross(e[:,:,:,0],e[:,:,:,1])
                size=np.einsum('btfk,btfk->btf',normal,normal)
                turn=np.einsum('btfk,btfk->btf',normal[:,1:],normal[:,:-1])
                smooth=turn[:,adj1]>=.25*np.sqrt(size[:,1:][:,adj1]*size[:,:-1][:,adj1])
                valid=((size>=.25**2*a0)&(size<=3.5**2*a0)).all((1,2))&smooth.all((1,2))
                if valid.any():done.append(cur[permit][valid])
            ways=np.concatenate(done) if done else np.empty((0,len(key)),int)
        return ways
    valid=[];detail['samples']=len(base);detail['freeList']=[]
    for k in range(8):
        ids=feasible([k],np.arange(len(opts[k]))[:,None]).ravel()
        detail['freeList'].append(len(ids))
        if not len(ids):return None
        valid.append(ids)
    table=[];detail['pairList']=[]
    for j in range(8):
        k=(j+1)%8
        ways=np.array(list(itertools.product(valid[j],valid[k])),int)
        diff=abs(opts[j][ways[:,0]]-opts[k][ways[:,1]])
        lim=max(.155,np.max(abs(weights[j]-weights[k]))+.015)
        ways=feasible([j,k],ways[diff.max(1)<=lim])
        detail['pairList'].append(len(ways))
        if not len(ways):return None
        cost=np.full((len(opts[j]),len(opts[k])),np.inf)
        for a,b in ways:
            cost[a,b]=costs[j][a]+.32*np.sum((opts[k][b]-opts[j][a])**2)
        table.append(cost)
    # shortest feasible closed ring, all solutions use one static palette for every clip
    dp=table[0];back=[]
    for t in table[1:]:
        comb=dp[:,:,None]+t[None]
        dp=comb.min(1);back.append(comb.argmin(1))
    diag=dp.diagonal()
    if not np.isfinite(diag).any():return None
    a=int(diag.argmin());idx=[a]
    for rec in reversed(back):idx.append(int(rec[a,idx[-1]]))
    idx=[a]+idx[:0:-1]
    output=np.array([opts[i][idx[i]] for i in range(8)])
    pred=np.einsum('tkbc,kb->tkc',d,output)
    change=norm(pred-base[:,seam],axis=-1)*1000
    detail['maxTravel']=float(change.max())
    detail['idx']=idx
    return weights,output
def update(data,weights,solution):
    key=digest(data)
    fn=f.e.apply75.apply
    need(Path(inspect.getsourcefile(fn)).resolve()==S/'apply75.py','patcher')
    code=inspect.getsource(fn)
    line="info['seamMotion75']=dict(base=key,mode=x['blend'],step=x['step'],checked=6,review=[x['clips'][i]for i in x['review']])"
    need(code.count(line)==1,'unsupported version')
    arg=dict(weights=solution.tolist(),before=weights.tolist(),joints=JOINT,blend='anatomical-arc91',step=.05)
    local={**fn.__globals__,'plans':{key:arg}}
    exec(compile(code.replace(line,"info['seamMotion91']=dict(base=key,mode=x['blend'],step=x['step'],checked=len(g.get('animations',[])))"),'arc91','exec'),local)
    new,info=local['apply'](data,parse)
    after=read_arc(parse(new))[-1]
    need(np.allclose(after,solution,rtol=0,atol=2e-7),'stored joints')
    return new,info
def evaluate(h,b,history,permit=None):
    need(history[0]['rule']=='075' and history[0]['error'].get('code')=='collar-gap' and history[-1]['error'].get('code')=='moving-collar','invalid branch')
    need(history[-2]['rule']=='neck','only plain neck geometry')
    t=time.perf_counter()
    raw,item=f.route(False)(h,b,{})
    need(digest(raw)==history[-2]['sha256'],'different shape')
    evidence={}
    if permit:
        a=read_arc(parse(raw))[-1];z=np.asarray(permit)
    else:
        result=solve_path(parse(raw),evidence)
        if result is None:return None,None,dict(rule='arc',error=dict(code='moving-collar',at='no-fit'),detail=evidence,ms=round((time.perf_counter()-t)*1000,2))
        a,z=result
    new,patch=update(raw,a,z)
    result=f.bd.deepread(new,digest(new),h,b)
    checks=[f.playback(new,rate)for rate in (30,60)]
    success=all(f.accepted(rows)for rows in checks)
    note=dict(rule='arc',native=item['native'],ms=round((time.perf_counter()-t)*1000,2),detail=evidence,raw=digest(raw),
              checks=checks,sha256=digest(new) if success else None,before=a.tolist(),weights=z.tolist(),patch=patch)
    if not success:
        note['error']=dict(code='moving-collar',at='both-rates')
        return None,None,note
    need(item['native']==len(result['clips'])>0,'clips')
    item['route91']='arc'
    item['sha256']=note['sha256']
    item['bytes']=len(new)
    item['notes']=['分段贴合，领口随动作校正。请复看提起时的侧面。']+item['notes']
    return new,item,note
