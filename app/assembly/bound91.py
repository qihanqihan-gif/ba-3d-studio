"""Strict geometry readback + exact proof for a source garment palette or an explicitly hidden prop.
This never edits the model, its animation or its bind matrices. Original 091 strict result is retained.
"""
from pathlib import Path
import sys,types
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import rules91 as rg
e=rg.e
import numpy as np

def uses_skin(gl,sk,j):
    by={}
    for i,node in enumerate(gl.ns):
        if node.get('skin')!=sk or 'mesh' not in node:continue
        for p in gl.g['meshes'][node['mesh']]['primitives']:
            a=p['attributes'];ix=gl.get(p['indices']).reshape(-1)
            need(not any(k in a for k in ('WEIGHTS_1','JOINTS_1')),'multi-influence set')
            wt=gl.get(a['WEIGHTS_0'])[ix];joint=gl.get(a['JOINTS_0'])[ix]
            active=(joint==j)&(wt>0)
            if not active.any():continue
            s=np.sum(active*wt,axis=1); f=s[s>0]
            by.setdefault(i,[]).append((int(len(f)),float(f.min()),float(f.max())))
    return by

def garment(gl,src,slots,world,inv):
    fix=e.fix.__globals__
    need(src.m['id']==fix['BODY_ID'] and src.m['sha256']==fix['BODY_SHA'],'not approved auxiliary source')
    aux,=[n for n in src.ns if n.get('name')==fix['AUX_NAME'] and 'skin' in n and 'mesh' in n]
    node,=[i for i,n in enumerate(gl.ns)if n.get('skin')==0 and 'mesh'in n and any(
        'CH0209_Body_Alpha' in gl.g['materials'][p['material']]['name'] for p in gl.g['meshes'][n['mesh']]['primitives'])]
    srcskin=src.g['skins'][aux['skin']];raw=src.get(srcskin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
    lookup=fix['map_body_nodes'](src,gl);index={x:i for i,x in enumerate(gl.g['skins'][0]['joints'])}
    eligible={index[lookup[x]]:i for i,x in enumerate(srcskin['joints']) if x in lookup and lookup[x] in index}
    eligible={i:j for i,j in eligible.items() if node in uses_skin(gl,0,i)}
    need(set(slots)<=set(eligible),'bad slot outside auxiliary palette')
    good=[i for i in eligible if i not in slots]
    need(len(good)>=3,'insufficient independent garment references')
    common=np.array([np.linalg.inv(inv[i].astype(float))@raw[eligible[i]]for i in good])
    basis=np.mean(common,axis=0)
    need(np.isfinite(basis).all() and abs(np.linalg.det(basis[:3,:3]))>1e-6 and np.max(abs(common-basis))<1e-5,'bad garment basis')
    errs=[]
    for i,j in eligible.items():
        if i in slots:need(set(uses_skin(gl,0,i))=={node},'auxiliary joint affects an unrelated mesh')
        need(np.max(abs(src.world(srcskin['joints'][j])-world[i]))<1e-6,'garment body placement')
        errs.append(float(np.max(np.abs(inv[i]@basis-raw[j]))))
    need(max(errs)<1e-5,'garment inverse bind changed')
    triangles=sum(gl.get(p['indices']).size//3 for p in gl.g['meshes'][gl.ns[node]['mesh']]['primitives'])
    need(triangles==fix['EXPECTED_TRIANGLES'],'missing garment triangles')
    return dict(kind='source-garment',mesh=node,triangles=triangles,affected=sorted(slots),checked=len(eligible),maxError=max(errs))

def hidden(gl,src,i,inv):
    j=gl.g['skins'][0]['joints'][i];node=gl.ns[j];name=node.get('name','')
    matching=[x for x in src.headset if src.name(x)==name]
    need(len(matching)==1 and not node.get('children') and 'mesh'not in node and 'matrix'not in node and j in gl.parents,'unrecognised switch')
    si=matching[0];old=src.ns[si]
    need(not old.get('children') and 'matrix'not in old and si in src.joints,'invalid accessory source')
    proof=uses_skin(gl,0,i)
    need(proof and all(gl.ns[k].get('name','').startswith('Assembly_Prop_') and all(x[1]>=.99999 for x in v)for k,v in proof.items()),'hidden prop shares skin weights')
    hits=[]
    for clip in src.g.get('animations',[]):
        if clip['name'] not in ('Cafe_Idle','Cafe_Walk','Cafe_Reaction'):continue
        for ch in clip['channels']:
            if ch['target']!={'node':si,'path':'scale'}:continue
            sm=clip['samplers'][ch['sampler']];raw=src.get(sm['output'])
            values=raw[1::3] if sm.get('interpolation')=='CUBICSPLINE' else raw
            if np.isfinite(values).all() and 0<float(values.min()) and float(values.max())<.00101 and np.array_equal(values[0],node.get('scale')):hits.append(clip['name'])
    need(hits and all(any(ch['target']=={'node':j,'path':'scale'} for ch in clip['channels']) for clip in gl.g.get('animations',[])),'unproved hidden scale')
    expected=gl.world(gl.parents[j])@e.e.r.matrix(old)
    err=float(np.max(abs(expected@inv[i]-np.eye(4))))
    need(err<1e-4,'initial accessory bind changed')
    return dict(kind='authored-prop-switch',slot=i,joint=j,sourceJoint=si,sourceTakes=hits,meshes=list(proof),maxError=err)

def references(gl,world,inv,h,b):
    d=np.max(abs(world@inv-np.eye(4)),axis=(1,2))
    need(np.isfinite(d).all(),'nonfinite bind')
    odd={int(i) for i in np.where(d>=1e-4)[0]}
    if not odd:return []
    need(h and b,'assembly identity required')
    import surface91 as sf
    tag=gl.g['asset']['extras']['assembly46']
    need(tag['headHash']==e.e.rows[h]['sha256'] and tag['bodyHash']==e.e.rows[b]['sha256'],'different inputs')
    hiddenSlots=[i for i in odd if np.max(np.abs(gl.ns[gl.g['skins'][0]['joints'][i]].get('scale',[1,1,1])))<.00101]
    proof=[]
    if hiddenSlots:
        src=sf.prepare(h,'H')
        for i in hiddenSlots:proof.append(hidden(gl,src,i,inv));odd.remove(i)
    if odd:proof.append(garment(gl,sf.prepare(b,'B'),odd,world,inv))
    return proof

def deepread(blob,expected=None,h=None,b=None):
    """Reparse, walk actual mesh bindings, verify finite geometry and channel destinations."""
    g=e.e.r.GLB(blob);m=g.g
    need(len(m['skins'])==1 and (expected is None or digest(blob)==expected),'digest/skin')
    skin=m['skins'][0];joint=skin['joints'];n=len(joint)
    need(len(set(joint))==n and all(0<=i<len(g.ns) for i in joint),'joints')
    inv=g.get(skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
    need(len(inv)==n and np.isfinite(inv).all(),'invalid IBM')
    d=float(np.max(np.abs(np.asarray([g.world(i) for i in joint])@inv-np.eye(4))))
    evidence=references(g,np.asarray([g.world(i) for i in joint]),inv,h,b)
    active=set(); maxw=0;meshes=[];rigid=[];mat=[];faces=0;vertices=0
    main=m['asset']['extras']['assembly46']['mainNode']
    need(g.ns[main].get('skin')==0,'main driver')
    for i,node in enumerate(g.ns):
        if 'mesh' not in node:continue
        if 'skin' not in node:
            need(i in g.parents and np.isfinite(g.world(i)).all(),('unparented rigid attachment',i))
            for pr in m['meshes'][node['mesh']]['primitives']:
                need(not any(k.startswith(('JOINTS_','WEIGHTS_')) for k in pr['attributes']) and np.isfinite(g.get(pr['attributes']['POSITION'])).all(),'rigid attachment')
            rigid.append([i,node.get('name'),g.parents[i]])
            continue
        need(node.get('skin')==0,('unexpected skin',i))
        meshes.append(i)
        for pr in m['meshes'][node['mesh']]['primitives']:
            a=pr['attributes'];j,w,p=[g.get(a[x]) for x in ['JOINTS_0','WEIGHTS_0','POSITION']]
            need(j.shape==w.shape and len(p)==len(j) and np.isfinite(p).all() and np.isfinite(w).all(),'attrs')
            need(w.min()>=0 and j.min()>=0 and j.max()<n,'index/weight')
            maxw=max(maxw,float(np.max(np.abs(w.sum(axis=1)-1))))
            ix=g.get(pr['indices']).reshape(-1)
            need(len(ix)%3==0 and ix.min()>=0 and ix.max()<len(p),'indices')
            vertices+=len(p);faces+=len(ix)//3
            active.update(map(int,np.unique(j[w>0])))
            mat.append(m['materials'][pr['material']]['name'])
    need(meshes and active and maxw<1e-4,'mesh bindings')
    animations={}
    for a in m.get('animations',[]):
        seen=set()
        for c in a['channels']:
            t=c['target'];k=(t['node'],t['path']);sm=a['samplers'][c['sampler']]
            need(k not in seen and 0<=k[0]<len(g.ns),'duplicate/missing target')
            seen.add(k);tm=g.get(sm['input']).reshape(-1)
            need(np.isfinite(tm).all() and (np.diff(tm)>0).all() and np.isfinite(g.get(sm['output'])).all(),'invalid motion')
        animations[a['name']]=len(seen)
    need(len(animations)==len(m.get('animations',[])),'duplicate clips')
    return dict(sha256=digest(blob),bytes=len(blob),skins=1,joints=n,weightedJoints=len(active),meshNodes=meshes,rigid=rigid,
                totalVertices=vertices,triangles=faces,materials=mat,maxWeightError=maxw,maxIBError=d,independentBinds=evidence,clips=animations)

def audit_surface(blob,h,b):
    import surfaceTest91 as sa
    proxy=types.SimpleNamespace(**{**vars(sa.m),'rg':types.SimpleNamespace(deepread=lambda data:deepread(data,h=h,b=b))})
    return rg.clone(sa.audit,m=proxy)(blob,h,b)

def extra_track(h,b,tr,steps):
    t=time.perf_counter()
    try:
        blob,item=rg.clone(e.assemble,e=tr.isolated())(h,b,{})
        gl=e.e.r.GLB(blob)
        groups=gl.g['asset']['extras']['assembly46']['trackIsolation91']
        split=tr.tr.verify_track_isolation91(blob,groups)['checked'];identical=0
        for group in groups:
            if group['mode']=='conflicting-curves-isolated-to-independent-empty-leaves':continue
            need(group['mode']=='deduplicated-exact-equal-curves','unknown curve group')
            for row in group['comparisons']:
                need(all(row[k] for k in ('timeEqualToFirst','valuesEqualToFirst','interpolationEqualToFirst','exactEqualToFirst')),'curves differ')
                take,=[a for a in gl.g['animations'] if a['name']==row['take']]
                channel,=[a for a in take['channels'] if a['target']==dict(node=group['outputNodeBefore'],path=row['path'])]
                sampler=take['samplers'][channel['sampler']]
                key=tr.tr._curve_hash(sampler.get('interpolation','LINEAR'),gl.get(sampler['input']).reshape(-1).astype('<f4'),gl.get(sampler['output']))
                need(key==row['curveHash'],'equal curves not preserved')
                identical+=1
        need(split+identical>0,'missing duplicates')
        valid=deepread(blob,item['sha256'],h,b)
        item['route91']='track'
        item['notes'].insert(0,'按内容区分同一挂点的多条轨道，未验证道具特效')
        steps.append(dict(rule='track-proof',sha256=item['sha256'],checked=split,equal=identical,proof=valid['independentBinds'],native=item['native'],ms=round((time.perf_counter()-t)*1000,2)))
        return blob,item,steps
    except (AssertionError,ValueError,RuntimeError,IndexError,KeyError)as exc:
        steps.append(dict(rule='track-proof',error=rg.error(exc),ms=round((time.perf_counter()-t)*1000,2)))
        return None,None,steps
    finally:
        e.e.r.GLB.world.cache_clear();e.e.r.Writer.mat.cache_clear()
def run(h,b,enabled=True):
    import tracks91 as tr
    data,item,steps=tr.solve(h,b,enabled)
    if enabled and not data and steps[-1]['rule']=='track' and any(word in steps[-1]['error']['why']for word in ['IBM drift','unreviewed duplicate type']):
        return extra_track(h,b,tr,steps)
    if enabled and not data and steps[-1]['rule']=='surface-verify' and 'IBM drift' in steps[-1]['error']['why']:
        import surface91 as sf
        start=time.perf_counter()
        data,item,raw=sf.solve(h,b)
        need(bool(data) and digest(data)==steps[-2]['sha256'],'different prior bytes')
        try:
            proof=audit_surface(data,h,b)
            meta=deepread(data,item['sha256'],h,b)
            steps.append(dict(rule='source-rest',sha256=digest(data),native=item['native'],proof=meta['independentBinds'],ms=round(1000*(time.perf_counter()-start),2)))
        except (AssertionError,ValueError,RuntimeError,KeyError,IndexError)as ex:
            steps.append(dict(rule='source-rest',error=rg.error(ex),ms=round(1000*(time.perf_counter()-start),2)))
            return None,None,steps
    return data,item,steps
