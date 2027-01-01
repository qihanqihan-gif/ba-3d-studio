"""Explicit decision boundary for detached headwear, hair recovery and exceptions.
Python-only experiment over the 072 input set. No model-supplied code is loaded.
"""
from dataclasses import dataclass
from enum import Enum
import numpy as np

class Code(str,Enum):
    MISSING='missing-joint'
    FRAME='limb-frame'
    UNWEIGHTED='anchor-unweighted'
    OFFSET='anchor-offset'
    DOMINANT='external-weight'
    COLLAR='collar-gap'

class Rejected(ValueError):
    def __init__(self,code,message,**facts):
        super().__init__(message)
        self.code=Code(code)
        self.facts=facts

@dataclass(frozen=True)
class Remedy:
    key:str
    codes:frozenset
    # The two hair remedies own the same vertices. Only one may run.
    def proposal(self,H,proof):
        if self.key=='hair-neighbor':
            if proof['certified']:return proof['proposal'][0]
        elif self.key=='hair-local':
            import follow72
            return follow72.inspect(H)
        else:raise KeyError(self.key)

REMEDIES=(Remedy('hair-neighbor',frozenset([Code.MISSING,Code.FRAME,Code.UNWEIGHTED,Code.OFFSET])),
          Remedy('hair-local',frozenset([Code.MISSING,Code.DOMINANT])))

def choose(code,H,proof):
    # Same precedence as 072, one retry. Unknown/other errors never enter this function.
    for rule in REMEDIES:
        if code in rule.codes:
            request=rule.proposal(H,proof)
            if request is not None:return rule.key,request
    return None

def compile_pair(build,B,H,proof,trace):
    import sparse71,follow72
    try:
        data,info=build(B,H)
    except Rejected as exc:
        trace['first']=exc.code.value
        trace['firstFacts']=exc.facts
        route=choose(exc.code,H,proof)
        if route is None:raise
        key,request=route
        trace['retry']=key
        H={'hair-neighbor':sparse71.apply,'hair-local':follow72.prepare}[key](H,request)
        data,info=build(B,H)
    return H,data,info

def special_garment(body):
    from garment60 import BODY_ID,BODY_SHA
    # Keep the only validated alpha layer pinned. Never infer alpha cloth from alpha alone.
    if body.m['id']!=BODY_ID:return False
    if body.tag!='B' or body.m['sha256']!=BODY_SHA:raise ValueError('uncertified garment source')
    return True

def detached(h,takes):
    """Discover a two-joint head appendage by structure, independent of names.
    This is not permission to attach it or to call the object a hat.
    """
    hits=[]
    for i,n in enumerate(h.ns):
        if 'mesh' not in n or 'skin' not in n or i in h.parents or set(n)-{'name','mesh','skin'}:continue
        skin=h.g['skins'][n['skin']];bones=skin['joints']
        if len(bones)!=2 or len(set(bones))!=2 or set(bones)&set(h.joints) or not set(bones)<=set(h.headset):continue
        base,tip=bones
        if h.parents.get(base)!=h.m['head'] or h.parents.get(tip)!=base:continue
        if h.ns[base].get('children')!=[tip] or h.ns[tip].get('children'):continue
        if any(set(sk['joints'])&set(bones) for k,sk in enumerate(h.g['skins']) if k!=n['skin']):continue
        if sum(o.get('skin')==n['skin'] for o in h.ns)!=1:continue
        mesh=h.g['meshes'][n['mesh']]
        if len(mesh['primitives'])!=1:continue
        p=mesh['primitives'][0]
        if set(p)!={'attributes','indices','material'} or set(p['attributes'])!={'POSITION','NORMAL','TEXCOORD_0','JOINTS_0','WEIGHTS_0'}:continue
        clips=[a for a in h.g.get('animations',[]) if a['name'] in takes]
        if sorted(a['name'] for a in clips)!=sorted(takes):continue
        if any([c['target'] for c in a['channels'] if c['target']['node'] in [i,*bones]]!=[dict(node=tip,path='rotation')] for a in clips):continue
        v={k:h.get(ref) for k,ref in p['attributes'].items()}
        j,w=v['JOINTS_0'],v['WEIGHTS_0'];ix=h.get(p['indices']).ravel()
        if not ix.size or ix.size%3 or ix.min()<0 or ix.max()>=len(j):continue
        if not all(len(a)==len(j) and np.isfinite(a).all() for a in v.values()):continue
        if w.shape!=j.shape or w.min()<0 or not np.allclose(w.sum(1),1,atol=1e-6,rtol=0):continue
        if set(np.unique(j[ix][w[ix]>0]))!={0,1} or not np.isin(j[w>0],[0,1]).all():continue
        ib=h.get(skin['inverseBindMatrices']).reshape(2,4,4).transpose(0,2,1)
        a,b=(h.world(x)@m for x,m in zip(bones,ib,strict=True))
        if not np.isfinite([a,b]).all() or not np.allclose(a,b,atol=2e-6,rtol=0):continue
        hits.append(i)
    return tuple(hits)

def headwear(h,hat):
    hits=detached(h,hat.TAKES)
    signed=hat.identify(h)
    if signed is not None:
        if hits!=(signed[0],):raise ValueError('detached part conflict')
        return 'attach',hits
    return ('review' if hits else 'none'),hits

def collar_facts(H,B):
    import collar71
    q=B.head@np.linalg.inv(H.head)
    h,b=collar71.ring(H,B,q)
    d=(b-h)*1000;center=d.mean(0)
    norm=lambda a:np.linalg.norm(a,axis=-1)
    gap=float(norm(d).max());offset=float(norm(center));shape=float(norm(d-center).max())
    trial=center*min(1.,4/offset) if offset else center
    after=norm(d-trial)
    if gap<=8:label='inside'
    elif shape>2:label='shape'
    elif not offset or after.max()>8 or not (after<norm(d)).all():label='offset'
    else:label='fan-check'
    return dict(group=label,maxMm=round(gap,4),centersMm=round(offset,4),shapeMm=round(shape,4),trialMm=round(float(after.max()),4))
