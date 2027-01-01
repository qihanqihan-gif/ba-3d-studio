"""A second, shorter transition for a first-ring edge very near a third fixed row.
Expand only connected, neck-driven, unmorphed topology. Keep the same world-space
envelope as the single band. No new seam or material assignment."""
from pathlib import Path
import sys,collections,types
sys.path.insert(0,str(Path(__file__).resolve().parent))
import core97 as a,band97 as band,skin97 as sw
from stock97 import need,check,glb
import numpy as np
from numpy.linalg import norm
def nearby(g):
    z=band.nearby(g)
    tag=g.g['asset']['extras']['assembly46']
    prim=g.g['meshes'][g.ns[tag['mainNode']]['mesh']]['primitives']
    # Adjacent *body* skin only. Hair, face and shoulder-driven vertices are ineligible.
    alpha=z['roles'];front={int(i)for i in z['movable']if alpha[i]<0}
    mask=np.isin(z['tri'][z['nface']:],list(front))
    tris=z['tri'][z['nface']:][mask.any(1)]
    p=z['p'];mass=z['mass'];x=z['dis'];sl=z['slots']
    candidates={}
    for face in tris:
        for u in face:
            if u in front or u<z['near'] or mass[u,1]<.65 or mass[u].sum()<.99999 or z['aux'][u].any():continue
            for v in face:
                if v not in front:continue
                length=float(norm(p[u]-p[v]))
                if not (.0005<length<.012 and x[v]+length<.026):continue
                if float(np.min(norm(p[u]-p[z['seam']],axis=1)))<=x[v]*.70:continue
                candidates[u]=min(candidates.get(u,(10.,)),(length,int(v)))
    check(candidates,'layer: no second row')
    refs=list(z['refs']);by={q:i for i,q in enumerate(refs)}
    groups=[list(q)for q in z['groups']];occupied={band.address(p[x]) for x in range(z['near'])}|{band.address(p[x])for x in z['movable']}
    bucket=collections.defaultdict(list)
    for u,(r,v) in candidates.items():
        key=band.address(p[u])
        if key not in occupied:bucket[key].append((r,u,v))
    check(bucket,'layer: no clear margin')
    data=[];faces=[];copies=collections.defaultdict(list)
    xyz=p[list(candidates)];lo=xyz.min(0)-2e-6;hi=xyz.max(0)+2e-6
    for j,pr in enumerate(prim):
        points,joint,weight=[g.get(pr['attributes'][k])for k in ('POSITION','JOINTS_0','WEIGHTS_0')]
        data.append((points,joint,weight))
        faces.append(g.get(pr['indices']).reshape(-1,3))
        for i in np.flatnonzero(((points>=lo)&(points<=hi)).all(1)):
            key=band.address(points[i])
            if key in bucket:copies[key].append((j,int(i)))
    def extend(q):
        if q not in by:by[q]=len(refs);refs.append(q)
        return by[q]
    def sig(j,w):return sorted((int(i),float(v)) for i,v in zip(j,w)if v>0.)
    positions={};picked=collections.defaultdict(list)
    for key,options in bucket.items():
        r,u,v=min(options)
        group=copies[key];expected=sig(z['j'][u],z['w'][u])
        if not group or any(prim[i].get('targets') or prim[i].get('extensions')or norm(data[i][0][k]-p[u])>1e-7 or
           sig(data[i][1][k],data[i][2][k])!=expected for i,k in group):continue
        added=[]
        for i,k in group:
            loc=extend((i,k));need(loc not in positions,'layer: duplicate')
            positions[loc]=(r,v);added.append(loc);picked[i].append(k)
        groups.append(added)
    check(positions,'layer: locked secondary points')
    ext=[];prior=collections.defaultdict(set)
    for u in np.r_[z['movable'],np.flatnonzero(sl>=0)]:
        i,k=refs[u];prior[i].add(k)
    for i,indices in picked.items():
        q=faces[i];active=np.isin(q,indices).any(1)&~np.isin(q,list(prior[i])).any(1)
        for row in q[active]:
            ext.append([extend((i,int(k)))for k in row])
    tri=z['tri'] if not ext else np.vstack((z['tri'],np.asarray(ext,dtype=int)))
    xyz,js,wt=[np.asarray([data[i][k][j]for i,j in refs],dtype=typ)for k,typ in zip((0,1,2),(float,int,float))]
    n=len(p);pad=len(refs)-n
    need(n<=len(refs)and all(np.array_equal(c[:n],z[k])for c,k in ((xyz,'p'),(js,'j'),(wt,'w'))),'layer: prior rows changed')
    slots=np.r_[sl,np.full(pad,-1,dtype=int)];roles=np.r_[alpha,np.zeros(pad,dtype=int)]
    dis=np.r_[x,np.full(pad,np.inf)];target=np.r_[z['weldby'],np.full(pad,-1,dtype=int)]
    for i,(r,v)in positions.items():roles[i]=-1;dis[i]=r;target[i]=target[v]
    fields=np.stack([((js==k)*wt).sum(1)for k in z['pal']],1)
    return dict(z,p=xyz,j=js,w=wt,slots=slots,roles=roles,dis=dis,weldby=target,mass=fields,
        refs=refs,movable=np.asarray(sorted(set(z['movable'])|set(positions))),groups=groups,tri=tri,
        aux=(~np.isin(js,z['pal']))&(wt>0),second=positions)
def allowed(z,edits):
    ii={z['refs'][i]:i for i in z['second']}
    for i,v,w in edits:
        if (i,v) in ii:need(np.max(abs(np.asarray(w)-z['mass'][ii[i,v]]))<=.22501,'outer weight limit')
def apply(data,edits):
    g=glb(data);z=nearby(g)
    allowed(z,edits)
    return band.update(g,z,edits)
