"""Preserve a verified live dependency in the collar without solving for it.
Evidence links the original body node to the output: no admission on a prefix alone.
Each animation sampler, rest matrix and positive vertex influence stays intact.
"""
from pathlib import Path
import sys,numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parent))
import stock97 as s,skin97 as sw,band97 as band,core97 as a
from stock97 import need,check
from types import SimpleNamespace
def tracks(src,anim,node):
    d={}
    for c in anim['channels']:
        if c['target'].get('node')!=node:continue
        p=c['target']['path']
        check(p in ('translation','rotation','scale')and p not in d and 'extensions'not in c,'reserve: non-TRS or duplicate')
        sm=anim['samplers'][c['sampler']]
        d[p]=(sm.get('interpolation','LINEAR'),src.get(sm['input']),src.get(sm['output']))
    return d

def prove(raw,item):
    g=s.glb(raw)
    old=s.source(item['body'],'B')
    T=g.g['asset']['extras']['assembly46']
    check(T['bodyHash']==old.m['sha256']==a.pool[item['body']]['source69'],'reserve: source')
    sk=g.g['skins'][0];r=item.get('retained',{})
    seats={int(k):v for k,v in r.get('nodes',{}).items()}
    check(seats and len(set(seats.values()))==len(seats)and len(sk['joints'])==len(set(sk['joints'])),'reserve: map')
    live=set(map(int,r['active']));check(live<=seats.keys(),'reserve: incomplete')
    names=set();proof=[]
    p,j,w,tri,slots=s.f.fan_table(g)
    used={int(sk['joints'][q])for q in np.unique(j[(slots[:,None]>=0)&(w>0)])}
    for source in sorted(live):
        target=seats[source]
        if target not in used:continue
        u=source;budget=0;linked=[]
        while u in seats:
            budget+=1;v=seats[u]
            check(budget<=12 and g.name(v)==f'BodyLink68_{u}' and
                  np.allclose(old.world(u),g.world(v),atol=2.e-6,rtol=0),'reserve: hierarchy or bind')
            parent=old.parents[u];new_parent=g.parents[v]
            check((parent in seats and seats[parent]==new_parent)or
                  (parent not in seats and old.name(parent)==g.name(new_parent)=='Bip001 Head' and
                   parent==r['originalHead'] and new_parent==r['newHead'] and
                   np.allclose(old.world(parent),g.world(new_parent),atol=2.e-6,rtol=0)),'reserve: unproven parent')
            count=0
            for clip in g.g.get('animations',[]):
                match,=[q for q in old.g['animations'] if q['name']==clip['name']]
                src=tracks(old,match,u);dst=tracks(g,clip,v)
                check(src.keys()==dst.keys(),'reserve: changed channel')
                for key,(kind,t,x)in src.items():
                    m,T0,y=dst[key]
                    check(kind==m and np.array_equal(t,T0)and np.array_equal(x,y)and
                          np.isfinite(t).all()and np.isfinite(x).all(),'reserve: body track changed')
                    count+=1
            linked.append([u,v,count]);u=parent
        names.add(g.name(target));proof.append([source,old.name(source),linked])
    check(names and len(names)<=4,'reserve: no live local influence')
    return g,proof,names

def private(raw,item,expected=None):
    g,proof,names=prove(raw,item)
    signature=a.digest(a.pack(proof))
    if expected is not None:need(signature==expected,'changed evidence')
    # Only the three existing adjustable joints in skin97 are ever optimized.
    # All other caps, neighbor eligibility and movement tests are unchanged.
    table=s.fork(sw.table,[("check(names[k] in (","check(names[k] in certified or names[k] in (",1)],certified=frozenset(names))
    apply=s.rg.clone(sw.apply,table=table)
    skin=s.namespace(sw,table=table,apply=apply)
    near=s.rg.clone(band.nearby,sw=skin)
    field=s.namespace(band,nearby=near,apply=s.rg.clone(band.apply,nearby=near))
    table(g)
    return SimpleNamespace(skin=skin,band=field,proof=proof,signature=signature,raw=g,names=names)

def audit(local,data):
    g=local.raw;out=s.glb(data)
    for k in ('animations','nodes','skins'):
        need(g.g.get(k)==out.g.get(k),'reserve: changed rig or key')
    sk=g.g['skins'][0]
    links=set(k for k,i in enumerate(sk['joints']) if g.name(i)in local.names)
    tag=g.g['asset']['extras']['assembly46']
    main=g.g['meshes'][g.ns[tag['mainNode']]['mesh']]
    found=0
    for pr in main['primitives']:
        a0=pr['attributes']
        if 'JOINTS_0'not in a0:continue
        j,w=(g.get(a0[k])for k in ('JOINTS_0','WEIGHTS_0'))
        v,t=(out.get(a0[k])for k in ('JOINTS_0','WEIGHTS_0'))
        for ix in links:
            x=np.where(j==ix,w,0).sum(1);y=np.where(v==ix,t,0).sum(1)
            need(np.array_equal(x,y),'reserve: auxiliary influence drift')
            found+=int(np.count_nonzero(x))
    need(found>0,'reserve: no retained weight')
    return found

def apply(raw,item,rec):
    local=private(raw,item,rec['kept'])
    data=local.skin.apply(raw,rec['weights'])
    if rec.get('band'):data=local.band.apply(data,rec['band'])
    audit(local,data)
    item['notes'].insert(0,'接缝保留了原衣服的细小动作。请旋转查看领口与肩部。')
    return data
