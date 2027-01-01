"""Common refinement of two ordered neck contours, preserving every original corner.
Only divide incident boundary edges. Rebuild the triangles in original winding and
interpolate the original UV, normal and complete skin influences per side. No
re-topology, edge collapse, ring extrapolation, or writes to the source objects.
"""
from pathlib import Path
import sys,math,copy,collections
sys.path.insert(0,str(Path(__file__).resolve().parent))
import core97 as a
import socket97 as t
from socket97 import check,need,norm
import numpy as np

def measure(p,centre,x,y):
    d=p-centre
    theta=np.arctan2(d@y,d@x)
    span=(np.roll(theta,-1)-theta)%(2*np.pi)
    check(abs(span.sum()-2*np.pi)<1e-6 and .025<span.min() and span.max()<1.65,'divide: ambiguous winding')
    return theta,np.linalg.norm(np.roll(p,-1,axis=0)-p,axis=1)

def gap(a0,a1,n):
    """Skip no vertex. Walk through all original edges from one anchor to the next."""
    return np.arange(a0,a0+(a1-a0)%n+1)%n

def pieces(start,end,length):
    loc=gap(start,end,len(length))
    check(len(loc)>1,'divide: collapsed interval')
    d=np.r_[0.,np.cumsum(length[loc[:-1]])]
    return loc,d/d[-1]

def sample(q,loc,p):
    k=int(np.argmin(abs(p-q)))
    if abs(p[k]-q)<1.e-9:return (int(loc[k]),0.)
    k=int(np.searchsorted(p,q)-1)
    check(0<=k<len(p)-1,'divide: no edge')
    return int(loc[k]),float((q-p[k])/(p[k+1]-p[k]))

def evaluate(p,ls):
    return np.asarray([(1.-f)*p[j]+f*p[(j+1)%len(p)] for j,f in ls])

def options(H,B):
    M,info=t.registration(H,B,B.head@np.linalg.inv(H.head));h,b=t.ring(H,B,M)
    origin,n,_,_=t.measure(h);origin2,m,_,_=t.measure(b)
    normal=(n+m)/norm(n+m);v=h[0]-origin
    v-=v@normal*normal;v/=norm(v);u=np.cross(normal,v)
    x,l=measure(h,origin,v,u);y,w=measure(b,origin2,v,u)
    da=np.abs(np.angle(np.exp(1j*(x[:,None]-y))))
    distance=norm(h[:,None]-b[None,:],axis=2)
    pairs=sorted((da[i,j],i,j) for i,j in enumerate(da.argmin(1)) if da[:,j].argmin()==i and distance[i,j]<.009)
    choices=[];prior=set()
    for cut in (.19,.14,.24,.09,.30,.06,.36):
        anchors=tuple(sorted((int(i),int(j)) for d,i,j in pairs if d<=cut))
        if len(anchors)<3 or anchors in prior:continue
        prior.add(anchors)
        if sum((q[1]-p[1])%len(b)for p,q in zip(anchors,anchors[1:]+anchors[:1]))!=len(b):continue
        U=[];V=[]
        for (k,r),(z,s) in zip(anchors,anchors[1:]+anchors[:1]):
            ii,dh=pieces(k,z,l);jj,db=pieces(r,s,w)
            for q in sorted(set([*dh[:-1],*db[:-1]])):
                U.append(sample(q,ii,dh)); V.append(sample(q,jj,db))
        if len(U)>min(2*max(len(h),len(b)),36):continue
        if any(f>0 and min(f,1.-f)<.075 for _,f in U+V):continue
        hp,bp=evaluate(h,U),evaluate(b,V)
        ds=norm(hp-bp,axis=1)
        ih=norm(hp-np.roll(hp,1,axis=0),axis=1)
        ib=norm(bp-np.roll(bp,1,axis=0),axis=1)
        smallest=min(ih.min(),ib.min())
        if smallest<.0018:continue
        # Favour an accurate pairing with larger child edges and fewer cuts.
        cost=ds.max()+.25*ds.mean()+.00015*(len(U)-max(len(h),len(b)))+.000004/smallest
        choices.append((float(cost),U,V,len(anchors),float(smallest)))
    check(choices,'divide: no common refinement')
    return sorted(choices,key=lambda q:q[0])

def interpolate(stream,i,j,r):
    vals={}
    for field in ('POSITION','TEXCOORD_0','NORMAL'):
        v=stream[field];u=v[i].astype(float)*(1.-r)+v[j].astype(float)*r
        if field=='NORMAL':
            check(norm(u)>.1,'divide: opposed normals')
            u=u/norm(u)
        vals[field]=u.astype(v.dtype)
    js=stream['JOINTS_0'];wt=stream['WEIGHTS_0']
    total=collections.defaultdict(float)
    for p,f in ((i,1.-r),(j,r)):
        for k,x in zip(js[p],wt[p]):
            if x>0:total[int(k)]+=float(x)*f
    check(1<=len(total)<=4 and abs(sum(total.values())-1)<1.e-4,'divide: incompatible joints')
    z=sorted(total.items(),key=lambda e:(-e[1],e[0]))+[(0,0.)]*(4-len(total))
    vals['JOINTS_0']=np.asarray([q for q,_ in z],dtype=js.dtype)
    vals['WEIGHTS_0']=np.asarray([v/sum(total.values()) for _,v in z],dtype=wt.dtype)
    return vals

def subdivide(src,grid):
    old=src.slots;N=len(old);attrs=src.main[0]['attributes'];p0=src.pos
    check(sorted(k for k,r in grid if r==0)==list(range(N)),'divide: original corner coverage')
    requests=collections.defaultdict(list)
    slots={}
    for i,(k,r) in enumerate(grid):
        if not r:slots[i]=old[k]
        else:
            requests[k].append((r,i))
            slots[i]=([],[],None)
    if not requests:
        src.slots=slots
        return src,dict(vertices=0,addedPerSide=0,maxErrorMM=0.)
    check(set(attrs)=={'POSITION','NORMAL','JOINTS_0','WEIGHTS_0','TEXCOORD_0'},'divide: unclassified stream')
    streams={k:src.get(v)for k,v in attrs.items()}
    need(all(len(x)==len(p0) for x in streams.values()),'wrong stream')
    original_get=src.get
    rows=[];newpoints=[];scores=[];hits=collections.Counter();new_parts=list(src.parts)
    for who in (0,1):
        at=np.full(len(p0),-1,dtype=np.int32)
        for idx,v in old.items():at[v[who]]=idx
        for item,(pr,pp) in enumerate(zip(src.main,src.parts,strict=True)):
            tris=pp[who]
            if not len(tris):continue
            around=at[tris]
            matches=np.isin(around,list(requests))|np.isin(around,[(k+1)%N for k in requests])
            cand=np.flatnonzero(matches.sum(1)>=2)
            edits={}
            for face in cand:
                tri=tris[face];ind=around[face]
                for j in range(3):
                    u,v=map(int,(ind[j],ind[(j+1)%3]))
                    if min(u,v)<0:continue
                    k=u if (v-u)%N==1 else v if (u-v)%N==1 else -1
                    if k not in requests:continue
                    check(pr['attributes']==attrs and not pr.get('targets') and not pr.get('extensions'),'divide: morph at boundary')
                    check(face not in edits,'divide: multiple cut edges')
                    i,jj,j3=map(int,(tri[j],tri[(j+1)%3],tri[(j+2)%3]))
                    a0,a1=(i,jj)if k==u else(jj,i)
                    route=[i]
                    for r,slot in sorted(requests[k],reverse=k!=u):
                        vid=len(p0)+len(rows)
                        check(vid<65535,'divide: vertex budget')
                        rows.append(interpolate(streams,a0,a1,r))
                        newpoints.append((1.-r)*p0[a0]+r*p0[a1])
                        scores.append((1.-r)*src.score[a0]+r*src.score[a1])
                        route.append(vid);slots[slot][who].append(vid)
                    route.append(jj)
                    edits[int(face)]=np.asarray([[a,b,j3]for a,b in zip(route,route[1:])],dtype=tris.dtype)
                    hits[who,k]+=1
            if edits:
                tail=0;pieces0=[]
                for i,patch in sorted(edits.items()):
                    pieces0.extend((tris[tail:i],patch));tail=i+1
                new=list(new_parts[item]);new[who]=np.concatenate(pieces0+[tris[tail:]])
                new_parts[item]=tuple(new)
    check(all(hits[i,k]==1 for i in (0,1) for k in requests),'divide: non-manifold boundary')
    need(len(rows)==2*(len(grid)-N),'unexpected child count')
    # Keep all other accessor ranges intact, even when body and head share a raw vertex.
    src.g=dict(src.g,accessors=list(src.g['accessors']))
    virtual={};extended={}
    for key,acc in attrs.items():
        values=np.concatenate([streams[key],np.stack([r[key] for r in rows])])
        token=len(src.g['accessors']);virtual[token]=values;extended[key]=token
        src.g['accessors'].append(dict(src.g['accessors'][acc],count=len(values),min=values.min(0).tolist(),max=values.max(0).tolist()))
    def get(acc):
        return virtual[acc] if acc in virtual else original_get(acc)
    src.get=get
    src.main=[dict(pr,attributes=extended) if pr['attributes']==attrs else pr for pr in src.main]
    src.parts=new_parts;src.slots=slots
    src.score=np.r_[src.score,scores]
    pose=src.pre(src.main[0])[-len(rows):]
    points=np.einsum('ijk,ik->ij',pose,np.c_[src.get(extended['POSITION'])[-len(rows):],np.ones(len(rows))])[:,:3]
    dist=norm(points-np.array(newpoints),axis=1)
    check(max(dist)<.000001,'divide: interpolation leaves edge')
    src.pos=np.vstack((p0,points))
    for i,(k,r) in enumerate(grid):
        if r:slots[i]=(slots[i][0],slots[i][1],i)
    return src,dict(vertices=len(rows),addedPerSide=len(grid)-N,maxErrorMM=float(1000*max(dist)))
def split(H,B,trace):
    old=(len(H.slots),len(B.slots))
    check(old[0]!=old[1],'divide: use equal-ring path')
    opts=options(H,B);errors=[]
    for cost,U,V,pins,smallest in opts:
        try:
            h,ih=subdivide(copy.copy(H),U)
            b,ib=subdivide(copy.copy(B),V)
            t.phase(h,b)
            # Keep only a topology whose *actual* new triangles pass existing edge/cosine limits.
            t.plan(h,b,b.head@np.linalg.inv(h.head))
            trace.update(divide=dict(source=old,points=len(U),anchors=pins,minimumChildMM=1000*smallest,head=ih,body=ib))
            return h,b
        except t.Stop as err:errors.append(str(err))
    raise t.Stop(errors[0],attempts=errors)
