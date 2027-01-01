"""Bridge small secondary influences of the graft onto one body-driven rig.
Only a whitelisted anatomical path may own motion. A leaf helper has its own TRS.
No data selection by student ID, no dropped or renormalized orphan weights.
"""
import re
from route73 import Rejected,Code
from copy import deepcopy
from collections import Counter
import numpy as np
from rig46 import matrix
CORE=re.compile(r'Bip001 ([LR]) (Clavicle|UpperArm|Forearm|Hand|Thigh|Calf)')
HELPER=re.compile(r'Bip001_B_([LR]) (UpperArm Twist|Wrist)|bone_Hand_([LR])_Acc_00')
PARENT={'Clavicle':'Spine1','UpperArm':'Clavicle','Forearm':'UpperArm','Hand':'Forearm','Thigh':'Pelvis','Calf':'Thigh',
 'UpperArm Twist':'UpperArm','Wrist':'Forearm','Acc':'Hand'}
def needed(H,sync):
    border=[v for k in range(8) for v in H.slots[k][0]] if sync else []
    for pr,(tri,_) in zip(H.main,H.parts,strict=True):
        if tri.size:yield pr,np.setdiff1d(np.unique(tri),border)
    for j in H.m['mouths']:
        for pr in H.g['meshes'][H.ns[j]['mesh']]['primitives']:
            yield pr,np.unique(H.get(pr['indices']))

def bind(H,B,sync,align,w,lut,joints,inverse):
    used={};groups=[]
    for pr,ix in needed(H,sync):
        attr=pr['attributes'];j=H.get(attr['JOINTS_0'])[ix];weights=H.get(attr['WEIGHTS_0'])[ix]
        if not np.isfinite(weights).all() or (weights<0).any() or not np.allclose(weights.sum(1),1,atol=1e-4):raise ValueError('invalid head weights')
        rows={int(k):H.joints[int(k)] for k in np.unique(j[weights>0])}
        missing={k:i for k,i in rows.items() if i not in lut[H]}
        if not missing:continue
        unknown=[H.name(i) for i in missing.values() if not CORE.fullmatch(H.name(i)) and not HELPER.fullmatch(H.name(i))]
        if unknown:raise Rejected(Code.MISSING,'unresolved joint '+unknown[0])
        # Include even previously matched limb influences when bounding the total.
        external=[k for k,i in rows.items() if i not in H.headset and (CORE.fullmatch(H.name(i)) or HELPER.fullmatch(H.name(i)))]
        fraction=(weights*np.isin(j,external)).sum(1)/weights.sum(1)
        if np.any(fraction>.125):raise Rejected(Code.DOMINANT,'dominant external limb influence')
        groups.append((missing,j,weights))
        for k,i in missing.items():
            counts=used.setdefault(i,[0,0.])
            counts[0]+=int(np.any((j==k)&(weights>0),axis=1).sum())
            counts[1]=max(counts[1],float(weights[j==k].max()))
    if not used:return [],set()
    names={s:Counter(n.get('name') for n in s.ns) for s in (H,B)}
    delta={};local=set();bridges=[]
    def core(i):
        name=H.name(i)
        m=CORE.fullmatch(name)
        if not m or names[H][name]!=1 or names[B][name]!=1:raise Rejected(Code.MISSING,'unresolved joint '+name)
        if name not in B.byName:raise Rejected(Code.UNWEIGHTED,'unweighted limb anchor')
        j=B.byName[name];side,role=m.groups()
        pi,pj=H.parents.get(i),B.parents.get(j)
        part=PARENT[role]
        expected='Bip001 '+(part if part in ('Spine1','Pelvis') else side+' '+part)
        if (pi is None or pj is None or H.name(pi)!=expected or B.name(pj)!=expected or
                j not in lut[B] or i in H.headset or j in B.headset):raise ValueError('limb ancestry')
        if part in ('Spine1','Pelvis'):
            if pi not in lut[H] or lut[H][pi]!=lut[B].get(pj):raise ValueError('limb anchor mismatch')
        elif core(pi)!=pj:raise ValueError('limb chain mismatch')
        if i in lut[H] and lut[H][i]!=lut[B][j]:raise ValueError('ambiguous joint')
        a=align@H.world(i);b=B.world(j)
        if not all(np.isfinite(v).all() and abs(np.linalg.det(v[:3,:3])-1)<1e-4 for v in (a,b)):raise ValueError('invalid limb frame')
        dist=float(np.linalg.norm(a[:3,3]-b[:3,3]))
        if dist>.025 or np.linalg.norm(a[:3,:3]-b[:3,:3],ord=2)>.12:raise Rejected(Code.FRAME,'incompatible limb frame')
        delta[i]=dist
        return j
    for i in sorted(used):
        name=H.name(i);m=HELPER.fullmatch(name)
        if m:
            side=m[1] or m[3];role=m[2] or 'Acc';pi=H.parents[i]
            if H.name(pi)!='Bip001 '+side+' '+PARENT[role] or names[H][name]!=1:raise ValueError('helper ancestry')
            j=core(pi)
            n=H.ns[i]
            if set(n)-{'name','translation','rotation','scale','children'} or i in H.headset:raise ValueError('not a local helper')
            localmatrix=matrix(n)
            if not np.isfinite(localmatrix).all() or abs(np.linalg.det(localmatrix[:3,:3])-1)>1e-4:raise ValueError('invalid helper frame')
            anchor=B.world(j)@localmatrix
            delta[i]=float(np.linalg.norm((align@H.world(i))[:3,3]-anchor[:3,3]))
            if delta[i]>.025:raise ValueError('helper anchor distance')
            clone={k:deepcopy(v) for k,v in n.items() if k not in ('name','children')}
            clone['name']=f'HeadLink69_{i}'
            if any(t.get('name')==clone['name'] for t in w.ns):raise ValueError('duplicate helper')
            out=len(w.ns);w.ns.append(clone);w.ns[lut[B][j]].setdefault('children',[]).append(out)
            joints.append(out);inverse.append(np.linalg.inv(anchor).T.reshape(-1))
            local.add(i)
        else:
            j=core(i);out=lut[B][j]
            if out not in joints:raise Rejected(Code.UNWEIGHTED,'unweighted limb anchor')
        lut[H][i]=out
        bridges.append(dict(source=i,name=name,node=out,body=j,anchor=B.name(j),method='local' if m else 'body',
            refs=used[i][0],maxWeight=used[i][1],deltaMm=delta[i]*1000))
    for missing,j,weights in groups:
        budget=sum((weights*(j==k)).sum(1)*delta[i] for k,i in missing.items())
        if not np.isfinite(budget).all() or (budget>.0015).any():raise Rejected(Code.OFFSET,'weighted anchor distance')
    if len(joints)>65535:raise ValueError('joint capacity')
    return bridges,local

def verify(H,B,gl,info):
    edges=info.get('bridges')
    if not edges:return
    skin=gl.g['skins'][0];joints=skin['joints'];ib=gl.get(skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
    for row in edges:
        n=row['node'];b=row['body'];h=row['source'];helper=row['method']=='local'
        assert joints.count(n)==1 and gl.name(n)==(f'HeadLink69_{h}' if helper else H.name(h))
        if helper:assert gl.name(gl.parents[n])==B.name(b) and 'mesh' not in gl.ns[n]
        rest=B.world(b)@matrix(H.ns[h]) if helper else B.world(b)
        assert np.allclose(gl.world(n),rest,atol=2e-6,rtol=0) and np.allclose(rest@ib[joints.index(n)],np.eye(4),atol=2e-6,rtol=0)
        for take in gl.g.get('animations',[]):
            src,i=(H,h) if helper else (B,b)
            orig,=[a for a in src.g['animations'] if a['name']==take['name']]
            def tracks(a,j):return {c['target']['path']:a['samplers'][c['sampler']] for c in a['channels'] if c['target']['node']==j}
            before,after=tracks(orig,i),tracks(take,n)
            assert before.keys()==after.keys()
            for path,sm in before.items():
                ds=after[path];interp=sm.get('interpolation','LINEAR')
                assert ds.get('interpolation','LINEAR')==interp
                vin=src.get(sm['output']);vout=gl.get(ds['output'])
                ts=src.get(sm['input']).flatten().astype(float)
                rendered=gl.get(ds['input']).flatten()
                scale=1.
                if helper:
                    def length(obj,a):return max(float(obj.get(s['input'])[-1,0]) for s in a['samplers'])
                    target,=[a for a in B.g['animations'] if a['name']==orig['name']]
                    scale=length(B,target)/length(H,orig)
                expected=(ts*scale).astype('<f4')
                for k in range(len(expected)-2,-1,-1):
                    if expected[k]>=expected[k+1]:expected[k]=np.nextafter(expected[k+1],np.float32(-np.inf))
                assert np.isfinite(rendered).all() and np.array_equal(expected,rendered)
                if interp=='CUBICSPLINE':
                    vin=vin.copy()
                    assert len(vin)==3*len(ts)
                    vin[0::3]/=scale
                    vin[2::3]/=scale
                assert np.isfinite(vout).all() and np.array_equal(vin,vout)
    # Re-read each affected slot from the serialized file, including separate mouth meshes.
    visited=set()
    for mesh,primitive,joint,verts,slots,values in info['_links69']:
        pr=gl.g['meshes'][gl.ns[mesh]['mesh']]['primitives'][primitive];attrs=pr['attributes']
        assert np.all(gl.get(attrs['JOINTS_0'])[verts,slots]==joints.index(joint))
        assert np.allclose(gl.get(attrs['WEIGHTS_0'])[verts,slots],values,atol=2e-7,rtol=0)
        visited.add(joint)
    assert visited=={x['node'] for x in edges}
