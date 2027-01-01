from __future__ import annotations

from pathlib import Path
import sys, json, hashlib, types
import numpy as np

SRC=Path(__file__).resolve().parent
import engine60
import link73
import follow72
BASE_VERIFY = link73.verify


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def proper_rigid(m: np.ndarray) -> bool:
    if m.shape != (4,4) or not np.isfinite(m).all():
        return False
    if not np.allclose(m[3], [0,0,0,1], atol=1e-6, rtol=0):
        return False
    r=m[:3,:3]
    return (np.allclose(r.T@r, np.eye(3), atol=1e-4, rtol=0)
            and abs(float(np.linalg.det(r))-1.0) <= 1e-4)


def anchor_guard88(delta: np.ndarray) -> dict:
    """Existing 25 mm / 0.12 limits applied at the actual helper parent endpoint."""
    if not proper_rigid(delta):
        raise ValueError("local anchor is scaled, sheared, reflected or non-finite")
    r=delta[:3,:3]
    axis_dots=np.diag(r).astype(float)
    if float(axis_dots.min()) <= 0:
        raise ValueError("local anchor contains a 90-degree-or-greater axis flip")
    frame_norm=float(np.linalg.norm(r-np.eye(3),ord=2))
    if frame_norm > .12:
        raise ValueError("actual local-helper parent frame exceeds original 0.12 gate")
    pos=float(np.linalg.norm(delta[:3,3]))
    if pos > .025:
        raise ValueError("actual local-helper parent is more than 25 mm away")
    return {"offsetMm":pos*1000,"frameNorm":frame_norm,
            "axisDots":[float(x) for x in axis_dots],"determinant":float(np.linalg.det(r))}


def patch_link88():
    path=SRC/"link73.py"
    original=path.read_text(encoding="utf8")
    start=original.index("    for i in sorted(used):")
    end=original.index("    for missing,j,weights in groups:",start)
    old_loop=original[start:end]
    new_loop='''    for i in sorted(used):
        name=H.name(i);m=HELPER.fullmatch(name);extra={}
        if m:
            side=m[1] or m[3];role=m[2] or 'Acc';pi=H.parents[i]
            if H.name(pi)!='Bip001 '+side+' '+PARENT[role] or names[H][name]!=1:
                raise ValueError('helper ancestry')
            n=H.ns[i]
            if set(n)-{'name','translation','rotation','scale','children'} or i in H.headset:
                raise ValueError('not a local helper')
            localmatrix=matrix(n)
            if not proper_rigid(localmatrix):
                raise ValueError('invalid local helper transform')
            fallback=False
            try:
                j=core(pi)
            except Rejected as exc:
                if exc.code!=Code.FRAME:
                    raise
                j=frame_free_parent(pi)
                fallback=True
            if fallback:
                body_parent=B.world(j)
                head_parent=align@H.world(pi)
                delta_parent=np.linalg.inv(body_parent)@head_parent
                guard=anchor_guard88(delta_parent)
                anchor_name=f'HeadControlParent88_{i}'
                if any(t.get('name')==anchor_name for t in w.ns):
                    raise ValueError('duplicate reference-delta anchor')
                trs=follow72.trs(delta_parent[None,...])
                anchor=dict(name=anchor_name,
                    translation=trs['translation'][0].tolist(),
                    rotation=trs['rotation'][0].tolist(),
                    scale=trs['scale'][0].tolist())
                anchor_out=len(w.ns);w.ns.append(anchor)
                w.ns[lut[B][j]].setdefault('children',[]).append(anchor_out)
                clone={k:deepcopy(v) for k,v in n.items() if k not in ('name','children')}
                clone['name']=f'HeadLink69_{i}'
                if any(t.get('name')==clone['name'] for t in w.ns):
                    raise ValueError('duplicate helper')
                out=len(w.ns);w.ns.append(clone)
                w.ns[anchor_out].setdefault('children',[]).append(out)
                final_anchor=body_parent@delta_parent@localmatrix
                joints.append(out);inverse.append(np.linalg.inv(final_anchor).T.reshape(-1))
                delta[i]=guard['offsetMm']/1000
                extra=dict(route88='body parent -> fixed source reference delta -> preserved source local helper',
                    anchorNode88=anchor_out,anchorDelta88=delta_parent.tolist(),
                    endpointFrameNorm88=guard['frameNorm'],endpointAxisDots88=guard['axisDots'],
                    endpointOffsetMm88=guard['offsetMm'])
            else:
                anchor=B.world(j)@localmatrix
                delta[i]=float(np.linalg.norm((align@H.world(i))[:3,3]-anchor[:3,3]))
                if delta[i]>.025:
                    raise ValueError('helper anchor distance')
                clone={k:deepcopy(v) for k,v in n.items() if k not in ('name','children')}
                clone['name']=f'HeadLink69_{i}'
                if any(t.get('name')==clone['name'] for t in w.ns):
                    raise ValueError('duplicate helper')
                out=len(w.ns);w.ns.append(clone)
                w.ns[lut[B][j]].setdefault('children',[]).append(out)
                joints.append(out);inverse.append(np.linalg.inv(anchor).T.reshape(-1))
            local.add(i)
        else:
            j=core(i);out=lut[B][j]
            if out not in joints:
                raise Rejected(Code.UNWEIGHTED,'unweighted limb anchor')
        lut[H][i]=out
        row=dict(source=i,name=name,node=out,body=j,anchor=B.name(j),
            method='local' if m else 'body',refs=used[i][0],maxWeight=used[i][1],
            deltaMm=delta[i]*1000)
        row.update(extra)
        bridges.append(row)
'''
    helper='''    def frame_free_parent(i):
        """Exact side/name/ancestry check for a local helper fallback only."""
        name=H.name(i);m=CORE.fullmatch(name)
        if not m or names[H][name]!=1 or names[B][name]!=1:
            raise Rejected(Code.MISSING,'unresolved local-helper parent '+name)
        if name not in B.byName:
            raise Rejected(Code.UNWEIGHTED,'unweighted local-helper parent '+name)
        j=B.byName[name];side,role=m.groups()
        pi,pj=H.parents.get(i),B.parents.get(j)
        part=PARENT[role]
        expected='Bip001 '+(part if part in ('Spine1','Pelvis') else side+' '+part)
        if (pi is None or pj is None or H.name(pi)!=expected or B.name(pj)!=expected or
                j not in lut[B] or i in H.headset or j in B.headset):
            raise ValueError('local-helper ancestry')
        if part in ('Spine1','Pelvis'):
            if pi not in lut[H] or lut[H][pi]!=lut[B].get(pj):
                raise ValueError('local-helper root mismatch')
        elif frame_free_parent(pi)!=pj:
            raise ValueError('local-helper chain mismatch')
        if i in lut[H] and lut[H][i]!=lut[B][j]:
            raise ValueError('ambiguous local-helper parent')
        return j

'''
    if old_loop.count("j=core(pi)") != 1 or "bridges.append(dict(" not in old_loop:
        raise RuntimeError("R27.075 helper loop did not match the reviewed patch points")
    changed=original.replace("    def core(i):\n",helper+"    def core(i):\n",1).replace(old_loop,new_loop,1)
    module=types.ModuleType("link88_runtime")
    module.__file__=str(path)
    module.proper_rigid=proper_rigid
    module.anchor_guard88=anchor_guard88
    module.follow72=follow72
    exec(compile(changed,str(path),"exec"),module.__dict__)
    return module.bind,sha(original.encode("utf8")),sha(changed.encode("utf8"))


def verify88(H,B,gl,info):
    edges=info.get("bridges",[])
    fallback=[r for r in edges if "anchorNode88" in r]
    normal=[r for r in edges if "anchorNode88" not in r]
    link_rows=info.get("_links69",[])
    normal_nodes={r["node"] for r in normal}
    local_nodes={r["node"] for r in fallback}
    normal_info=dict(info)
    normal_info["bridges"]=normal
    normal_info["_links69"]=[x for x in link_rows if x[2] in normal_nodes]
    BASE_VERIFY(H,B,gl,normal_info)
    if not fallback:
        return
    skin=gl.g["skins"][0]
    joint_list=skin["joints"]
    ib=gl.get(skin["inverseBindMatrices"]).reshape(-1,4,4).transpose(0,2,1)
    for row in fallback:
        n=row["node"];h=row["source"];b=row["body"];anchor=row["anchorNode88"]
        assert joint_list.count(n)==1 and gl.name(n)==f'HeadLink69_{h}'
        assert gl.name(anchor)==f'HeadControlParent88_{h}'
        assert gl.parents.get(anchor) is not None and gl.name(gl.parents[anchor])==B.name(b)
        assert gl.parents.get(n)==anchor
        delta=np.asarray(row["anchorDelta88"],dtype=float)
        assert proper_rigid(delta)
        rest=B.world(b)@delta@link73.matrix(H.ns[h])
        assert np.allclose(gl.world(n),rest,atol=2e-6,rtol=0)
        assert np.allclose(rest@ib[joint_list.index(n)],np.eye(4),atol=2e-6,rtol=0)
        for take in gl.g.get("animations",[]):
            source_take,=[a for a in H.g["animations"] if a["name"]==take["name"]]
            body_take,=[a for a in B.g["animations"] if a["name"]==take["name"]]
            def tracks(anim,node):
                return {c["target"]["path"]:anim["samplers"][c["sampler"]]
                        for c in anim["channels"] if c["target"]["node"]==node}
            before,after=tracks(source_take,h),tracks(take,n)
            assert before.keys()==after.keys()
            body_duration=max(float(B.get(sm["input"])[-1,0]) for sm in body_take["samplers"])
            source_duration=max(float(H.get(sm["input"])[-1,0]) for sm in source_take["samplers"])
            factor=body_duration/source_duration
            for path,sm in before.items():
                ds=after[path];interp=sm.get("interpolation","LINEAR")
                assert ds.get("interpolation","LINEAR")==interp
                raw_times=H.get(sm["input"]).reshape(-1).astype(float)
                expected=(raw_times*factor).astype('<f4')
                for k in range(len(expected)-2,-1,-1):
                    if expected[k]>=expected[k+1]:
                        expected[k]=np.nextafter(expected[k+1],np.float32(-np.inf))
                assert np.array_equal(gl.get(ds["input"]).reshape(-1),expected)
                vin=H.get(sm["output"]).copy();vout=gl.get(ds["output"])
                if interp=="CUBICSPLINE":
                    vin[0::3]/=factor;vin[2::3]/=factor
                assert np.array_equal(vin,vout)
    visited=set()
    for mesh,primitive,joint,verts,slots,values in link_rows:
        if joint not in local_nodes:
            continue
        pr=gl.g["meshes"][gl.ns[mesh]["mesh"]]["primitives"][primitive]
        attrs=pr["attributes"]
        assert np.all(gl.get(attrs["JOINTS_0"])[verts,slots]==joint_list.index(joint))
        assert np.allclose(gl.get(attrs["WEIGHTS_0"])[verts,slots],values,atol=2e-7,rtol=0)
        visited.add(joint)
    assert visited==local_nodes
