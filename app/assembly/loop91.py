"""Only for a certified equal-count boundary in a disposable worker.
Legacy 8-corner counterparts retain the original ownership and accessory plans.
"""
from pathlib import Path
import copy,sys,functools
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import rings91 as rings
import numpy as np
import rules91 as rg
e=rg.e;g=e.e
@functools.lru_cache(None)
def candidates():
    table=read(D/'loops.json')
    src=sourcefiles()
    accepted={}
    for r in table:
        if r['当前核验']!='RING_READY' or not r['环点'] or int(r['环点'])==10:continue
        k=r['ID'];need(k not in e.catalog and src[k]['sha256']==r['源SHA256'],'new source')
        accepted[k]=dict(id=k,label=r['登记造型'],group=r['原登记组'],seamN=int(r['环点']),source69=r['源SHA256'])
    need(len(accepted)==16,'supply')
    return accepted
def count(k):return 8 if k in e.catalog else candidates()[k]['seamN']
@functools.lru_cache(16)
def get(k,side):
    if k in e.catalog:return e.load_part(k,side)
    src=candidates()[k];bd,mod=rings.load()
    x=mod._load_source(k,side)
    need(len(x.slots)==src['seamN'] and x.m['sha256']==src['source69'],'unrecognized boundary')
    if len(x.slots)==8:
        x.coat70=[n for n in x.byName if re.match('^bone_jacket_',n,re.I)]
        e.ownership70.classify(x)
        x.ap91=e.accessories71.plan(x)
        x.patch71=None
    return x
@functools.lru_cache(16)
def profile(k):
    x=get(k,'H')
    return dict(id=k,label=x.m['label'],sourceHash=x.m['sha256'],group=candidates()[k]['group'],parts=g.partscan(x,x.m['body']),extras=[])
def eight(h,b,H,B,trace):
    new={k:profile(k)for k in (h,b)if k not in e.catalog}
    cat={**e.catalog,**new}
    ledger={**e.ledger71,**{k:dict(label=v['label'],sha=v['sourceHash'],proposal=[],certified=False,accessory=get(k,'H').ap91)for k,v in new.items()}}
    def current(key,side):
        if side=='H' and key==h:return H
        if side=='B' and key==b:return B
        raise ValueError('unidentified side')
    fn=rg.clone(e.assemble,catalog=cat,ledger71=ledger,load_part=current,
               verify_source=rg.clone(e.verify_source,catalog=cat),verify_full=rg.clone(e.verify_full,catalog=cat),
               aux=rg.clone(e.aux,catalog=cat))
    return fn(h,b,trace)
def checks(blob,H,B):
    import surfaceTest91 as sa
    gl=g.r.GLB(blob);m=gl.g;tag=m['asset']['extras']['assembly46']
    pr=m['meshes'][gl.ns[tag['mainNode']]['mesh']]['primitives']
    need(len(tag['seam'])==len(H.slots)==len(B.slots),'lost boundary')
    for seam in tag['seam']:
        pos=[]
        for slot,j in seam['B']+seam['H']:
            a=pr[slot]['attributes']
            pos.append(np.concatenate([gl.get(a[n])[j]for n in ('POSITION','JOINTS_0','WEIGHTS_0')]))
        need(pos and all(np.array_equal(pos[0],p) for p in pos),'moving corner mismatch')
    expected=[]
    for src,side in [(B,1),(H,0)]:
        for orig,seg in zip(src.main,src.parts,strict=True):
            if len(seg[side]):expected.append((sa.token(src,orig['material']),sa.hashrows([sa.make_rows(src,orig,seg[side])])))
    output=[(sa.token(gl,p['material']),sa.hashrows([sa.make_rows(gl,p,gl.get(p['indices']))]))for p in pr]
    need(output==expected,'loop attributes or texture mismatch')
    return digest(packed(output))
def solve(h,b):
    t=time.perf_counter()
    need(h in candidates() or b in candidates(),'only new source')
    bd,lib=rings.load();ex={};cor=None
    try:
        H=copy.copy(get(h,'H'));B=copy.copy(get(b,'B'))
        cor=lib._align_ring_correspondence(H,B)
        n=len(H.slots)
        if n==8:
            data,item=eight(h,b,H,B,ex)
        else:
            data,raw=lib.assemble_with_info(h,b)
            need(raw['correspondence']==cor and len(raw['seam'])==n,'unstable match')
            item=dict(head=h,body=b,bytes=len(data),name=candidates()[h]['label']+'头 × '+candidates()[b]['label']+'身',sha256=digest(data),
                      native=len(raw['sharedTakes']),notes=[],mainFaces=raw['mainFaces'],coatFaces=0)
        proof=checks(data,H,B)
        q=bd.deepread(data,digest(data),h,b)
        need(item['sha256']==digest(data) and item['native']==len(q['clips']),'reopen or action mismatch')
        item.update(route91='loop',joints=q['joints'],check91={k:q[k]for k in ['weightedJoints','maxIBError','maxWeightError','independentBinds','rigid']})
        item['notes'].insert(0,f'{n} 点领口 · 按连续边界匹配，请检查衣领和头发')
        if not item['native']:item['notes'].append('无自带片段，可另借动作')
        step=dict(rule='loop',sha256=item['sha256'],native=item['native'],faces=item['mainFaces'],attributeProof=proof,applied=ex.get('applied',[]))
        item['ms']=int((time.perf_counter()-t)*1000)
    except (ValueError,RuntimeError,AssertionError,KeyError,IndexError)as err:
        data=item=None
        step=dict(rule='loop',error=rg.error(err),first=ex.get('first'))
    finally:lib.clear_caches()
    step.update(correspondence=cor,ms=round((time.perf_counter()-t)*1000,2))
    return data,item,[step]
