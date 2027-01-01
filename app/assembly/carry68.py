"""Preserve only the exact transform dependencies of kept body vertices.
No transfer to a new eye, no duplicate old head mesh, no renormalized substitutions.
"""
import numpy as np
from copy import deepcopy

def retain(B,w,mapping,joints,inverse):
    head=B.m['head']
    active=set()
    rows=set()
    for pr,(_,tri) in zip(B.main,B.parts,strict=True):
        if not tri.size:continue
        ix=np.unique(tri); a=pr['attributes']
        js=B.get(a['JOINTS_0'])[ix]; ws=B.get(a['WEIGHTS_0'])[ix]
        if not np.isfinite(ws).all() or (ws<0).any() or (ws.sum(1)<=0).any():
            raise ValueError('invalid body weights')
        unresolved=[int(x) for x in np.unique(js[ws>0]) if B.joints[int(x)] not in mapping]
        if not unresolved:continue
        influence=(ws*np.isin(js,unresolved)).sum(1)
        full=influence>=.999*ws.sum(1)
        if np.any(full):
            # A full-weight earbud can travel only after the complete accessory is reunited.
            allowed={name for x in B.accessory71 if x['rule']=='body-cord' and x['owner']=='B' and B.main[x['primitive']] is pr for name in x['bones']}
            approved=[k for k in unresolved if B.name(B.joints[k]) in allowed and B.joints[k] in B.transferred71]
            if not approved or not np.all((ws[full]*np.isin(js[full],approved)).sum(1)>=.999*ws[full].sum(1)):
                raise ValueError('dependent piece requires classification')
        rows.update(map(int,ix[influence>0]))
        active.update(B.joints[x] for x in unresolved)
    if not active:return None
    if head not in mapping or not active<=B.headset:raise ValueError('unresolved outside head')
    group={}
    def keep(i):
        if i==head:return mapping[i]
        if i in group:return group[i]
        if i not in B.headset or i in mapping or i not in B.parents:raise ValueError('unresolved ancestry')
        parent=keep(B.parents[i])
        raw=B.ns[i]
        if any(k in raw for k in ('skin','mesh','camera','weights','extensions')):raise ValueError('non-transform dependency')
        m=B.world(i)
        if not np.isfinite(m).all() or abs(np.linalg.det(m[:3,:3]))<1e-8:raise ValueError('invalid dependency bind')
        node={k:deepcopy(raw[k]) for k in ('matrix','translation','rotation','scale') if k in raw}
        node['name']=f'BodyLink68_{i}'
        if any(n.get('name')==node['name'] for n in w.ns):raise ValueError('duplicate dependency name')
        j=len(w.ns)
        w.ns.append(node); w.ns[parent].setdefault('children',[]).append(j)
        mapping[i]=group[i]=j
        if i in active:
            joints.append(j);inverse.append(np.linalg.inv(m).T.reshape(-1))
        return j
    for i in sorted(active):keep(i)
    if len(joints)>65535:raise ValueError('joint capacity')
    return dict(nodes=group,active=sorted(active),vertices=len(rows),names=[B.name(i) for i in sorted(active)],
                originalHead=head,newHead=mapping[head],sharedEdge=len(rows&{int(v) for k in range(8) for v in B.slots[k][1]}))

def verify(B,gl,info):
    carry=info.get('retained')
    if not carry:return
    nodes=carry['nodes']
    chain={**nodes,carry['originalHead']:carry['newHead']}
    skin=gl.g['skins'][0]
    js=skin['joints'];ib=gl.get(skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
    for i,j in nodes.items():
        assert gl.parents[j]==chain[B.parents[i]] and gl.name(j)==f'BodyLink68_{i}'
        assert 'mesh' not in gl.ns[j] and 'skin' not in gl.ns[j]
        assert np.allclose(gl.world(j),B.world(i),atol=1e-6,rtol=0)
        if i in carry['active']:
            assert np.allclose(gl.world(j)@ib[js.index(j)],np.eye(4),atol=2e-6,rtol=0)
    # Native channels keep the body clock. Verify times and values after serialization.
    for a in gl.g.get('animations',[]):
        original,=[x for x in B.g['animations'] if x['name']==a['name']]
        outputs={(c['target']['node'],c['target']['path']):a['samplers'][c['sampler']] for c in a['channels']}
        for c in original['channels']:
            i=c['target']['node']
            if i not in nodes:continue
            path=c['target']['path']; assert path in ('translation','rotation','scale')
            sm=original['samplers'][c['sampler']];dst=outputs[(nodes[i],path)]
            assert sm.get('interpolation','LINEAR')==dst.get('interpolation','LINEAR')
            for k in ('input','output'):
                assert np.array_equal(gl.get(dst[k]),B.get(sm[k])) and np.isfinite(gl.get(dst[k])).all()
    # Both UV copies of the seam deliberately share the first body's weights.
    ref={int(v):B.slots[k][1][0] for k in range(8) for v in B.slots[k][1]}
    mesh=gl.g['meshes'][gl.ns[info['mainNode']]['mesh']]['primitives']
    slot=0; observed=set()
    for pr,(_,tri) in zip(B.main,B.parts,strict=True):
        if not tri.size:continue
        a=pr['attributes']; out=mesh[slot]['attributes']; slot+=1
        ix=np.unique(tri); src_ix=ix.copy()
        for k in np.flatnonzero(np.isin(ix,list(ref))):src_ix[k]=ref[ix[k]]
        si=B.get(a['JOINTS_0'])[src_ix]; sw=B.get(a['WEIGHTS_0'])[src_ix].copy()
        dj=gl.get(out['JOINTS_0']); dw=gl.get(out['WEIGHTS_0'])
        expected=sw/sw.sum(1,keepdims=True)
        stamp=gl.g['asset']['extras']['assembly46'].get('seamMotion75')
        if stamp:
            import apply75
            spec=apply75.plans[stamp['base']]
            assert stamp['mode']==spec['blend'] and stamp['step']==spec['step']
            # Only the explicitly certified collar copies may use the new anatomical weights.
            for q,edge in enumerate(info['seam']):
                for part,k in edge['B']:
                    if part!=slot-1:continue
                    assert int(ix[k]) in ref
                    target=spec['weights'][q]
                    actual={gl.name(js[int(j)]):float(w)for j,w in zip(dj[k],dw[k]) if w>0}
                    assert set(actual)<=set(spec['joints']) and np.allclose([actual.get(n,0)for n in spec['joints']],target,atol=2e-7,rtol=0)
                    expected[k]=sorted(target,reverse=True)+[0]
        assert np.allclose(dw,expected,atol=2e-7,rtol=0)
        for i in carry['active']:
            used=(si==B.joints.index(i)) & (sw>0)
            if used.any():observed.add(i)
            assert np.array_equal(used,(dj==js.index(nodes[i])) & (dw>0))
    assert observed==set(carry['active']),'lost retained body influence'
