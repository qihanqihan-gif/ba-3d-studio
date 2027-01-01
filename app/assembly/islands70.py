"""Topology probes. Weld same-source UV splits only for classification, never for output."""
import numpy as np
def components(tri,pos,join=True):
    used,ids=np.unique(tri.reshape(-1),return_inverse=True)
    if not used.size:return
    inverse=ids.reshape(-1,3)
    if join:
        _,table=np.unique(np.round(pos[used],5),axis=0,return_inverse=True)
        inverse=table.reshape(-1)[inverse]
    roots=np.arange(int(inverse.max())+1)
    for _ in range(len(roots)+1):
        jj=roots[inverse]
        if (jj==jj[:,0:1]).all():break
        np.minimum.at(roots,jj,jj.min(1)[:,None])
        roots=roots[roots]
    else:raise ValueError('islands failed')
    key=roots[inverse[:,0]]
    for i in np.unique(key):
        rows=np.flatnonzero(key==i)
        yield rows,np.unique(tri[rows])
def probe(s,join=True):
    out=[]
    for i,(p,(t,b)) in enumerate(zip(s.main,s.parts)):
        if not len(t) or not (s.score[t]<.99).any():continue
        j,w=(s.get(p['attributes'][v]) for v in ['JOINTS_0','WEIGHTS_0'])
        for rows,vs in components(t,s.pos,join):
            if s.score[vs].min()>.99:continue
            bones={s.name(s.joints[int(x)]):round(float(z/len(vs)),4) for x,z in enumerate(np.bincount(j[vs].ravel(),weights=w[vs].ravel())) if z>1e-6}
            out.append(dict(prim=i,m=s.g['materials'][p['material']]['name'],tri=len(rows),verts=len(vs),lo=round(float(s.score[vs].min()),3),avg=round(float(s.score[vs].mean()),3),hi=round(float(s.score[vs].max()),3),bones=bones))
    return out
