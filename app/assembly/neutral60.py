"""Keep a switchable, independently skinned prop hidden when a clip supplies no pose for it.
The verified owner's own takes stay identical, including clips relying on rest scale."""
import numpy as np
def neutralize(H, output, remap, parts, switched):
    changed=[]
    doc=output.g
    for joint in switched:
        nodes=[item for item in parts if item['joint']==H.name(joint)]
        if not nodes:continue
        assert H.ns[joint].get('children',[])==[] and joint in H.headset
        idx=remap[joint]
        n=output.ns[idx]
        assert 'matrix' not in n and 'mesh' not in n
        # No facial expression or other mesh may also be weighted to the switch.
        for i in H.m['mouths']:
            for pr in H.g['meshes'][H.ns[i]['mesh']]['primitives']:
                a=pr['attributes']
                assert not np.any((H.get(a['JOINTS_0'])==H.joints.index(joint))&(H.get(a['WEIGHTS_0'])>0))
        # Body/face primitives were already split, and each remainder checked for any mixed weight.
        samples=[]
        for clip in H.g['animations']:
            if clip['name'] not in ('Cafe_Idle','Cafe_Walk','Cafe_Reaction'):continue
            for ch in clip['channels']:
                if ch['target']!={'node':joint,'path':'scale'}:continue
                sm=clip['samplers'][ch['sampler']]
                keys=H.get(sm['output'])
                if sm.get('interpolation')=='CUBICSPLINE':keys=keys[1::3]
                if np.isfinite(keys).all() and np.abs(keys).max()<.00101 and np.min(keys)>0:
                    samples.append((clip['name'],keys[0].tolist()))
        if not samples:raise ValueError('no verified hidden prop scale')
        previous=n.get('scale',[1.,1.,1.])
        n['scale']=samples[0][1]
        for anim in doc['animations']:
            if any(ch['target']==dict(node=idx,path='scale') for ch in anim['channels']):continue
            # An authored clip without a scale key used the original visible bind scale.
            times=next(a for a in H.g['animations']if a['name']==anim['name'])
            assert any(ch['target']==dict(node=joint,path='translation')for ch in times['channels'])
            sampler=dict(input=output.acc([0.]),output=output.acc([previous]),interpolation='STEP')
            anim['channels'].append(dict(sampler=len(anim['samplers']),target=dict(node=idx,path='scale')))
            anim['samplers'].append(sampler)
        changed.append(dict(node=idx,hiddenFrom=samples[0][0],meshes=[p['node']for p in nodes]))
    return changed
