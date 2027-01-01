"""Join the previously disjoint source registries. Existing recipes use the 096 route."""
from pathlib import Path
import sys,ast,re,copy,types,functools
sys.path.insert(0,str(Path(__file__).resolve().parent))
import core97 as a
import socket97 as t
from socket97 import e,f,rg,fork,loops,need,check
import mouth91 as mouth,bound91 as bd
import numpy as np
import separate95 as leg
import adorn91 as ad,leaf91 as leaf,pendant91 as pendant
glb=e.e.r.GLB
def namespace(x,**attrs):return types.SimpleNamespace(**{**vars(x),**attrs})
@functools.lru_cache(None)
def source_class():
    # Use only the flexible source class. No process-wide ring overrides here.
    from flexible_source import FlexibleSource
    return FlexibleSource
classify=loops(e.ownership70.classify,'s',1)
accessory=loops(e.accessories71.plan,'s',1)
@functools.lru_cache(60)
def source(uid,side):
    row=a.pool[uid]
    if row.get('loop91') or a.nseam(uid)!=8:
        x=source_class()(uid,side,e.e.raw(uid))
        x.coat70=[n for n in x.byName if re.match('^bone_jacket_',n,re.I)]
        classify(x);x.ap91=accessory(x)
    else:x=mouth.prepare(uid,side)
    need(x.m['sha256']==row['source69']==e.e.rows[uid]['sha256']and len(x.slots)==a.nseam(uid),'wrong version or boundary')
    return x
def freeze(src):
    x=copy.copy(src)
    x.slots=dict(x.slots)
    x.ring=lambda debug=False:None
    return x
@functools.lru_cache(45)
def profile(uid):
    s=source(uid,'H')
    return dict(id=uid,label=s.m['label'],sourceHash=s.m['sha256'],group=a.pool[uid]['group'],parts=e.e.partscan(s,s.m['body']),extras=[])
def table(h,b):
    extra={uid:profile(uid)for uid in (h,b) if uid not in e.catalog}
    cat={**e.catalog,**extra}
    ledger={**e.ledger71,**{k:dict(label=v['label'],sha=v['sourceHash'],proposal=[],certified=False,accessory=source(k,'H').ap91)for k,v in extra.items()}}
    return cat,ledger
@functools.lru_cache(6)
def compile_fn(inherit,model=t):
    orig=rg.inherited()if inherit else e.assemble
    build=orig.__globals__['e'].assemble
    old=build.__globals__['compile_rig']
    br=old.__globals__['bridge_head'];retain=old.__globals__['retain']
    old_needed=br.__globals__['needed']
    needed=loops(old_needed,'H',1)
    bridge=rg.clone(br,needed=needed)
    ctor=loops(old,'B',3,collar74=model.proxy,Writer=mouth.Writer,bridge_head=bridge,retain=loops(retain,'B',1))
    api=namespace(e.e,assemble=rg.clone(build,compile_rig=ctor))
    share="(info.get('collar71') or {}).get('share74',.5)"
    verify=loops(e.verify70.verify,'B',1,[(share,"info['collar71']['fan91']['shares'][k]",1)])
    geometry=fork(e.e.check,[("len(info['seam'])==8","7<=len(info['seam'])<=36",1)])
    vf=fork(e.verify_full,[("['seam'])==8","['seam'])==len(B.slots)",1)],e=namespace(e.e,check=geometry))
    return rg.clone(orig,e=api,collar74=model.proxy,verify70=namespace(e.verify70,verify=verify),
                    verify_links=loops(e.verify_links,'B',1),verify_full=vf)
def pair(h,b,H,B,trace,inherit=False,model=t):
    cat,ledger=table(h,b)
    def current(key,side):
        if side=='H' and key==h:return H
        if side=='B' and key==b:return B
        raise ValueError('unidentified side')
    fn=compile_fn(inherit,model)
    return rg.clone(fn,catalog=cat,ledger71=ledger,load_part=current,verify_source=rg.clone(e.verify_source,catalog=cat),
                    verify_full=rg.clone(fn.__globals__['verify_full'],catalog=cat),aux=rg.clone(e.aux,catalog=cat))(h,b,trace)
@functools.lru_cache(1)
def mount():
    # Detached static halos belong to the measured origin of the transplanted head.
    # Original unshifted Head may be several cm away. Preserve the source-relative offset.
    derive=fork(ad.derive,[('k=heads[0]',"k,=[i for i in range(len(before.ns))if before.name(i)=='GraftOrigin71' and before.parents.get(i)==heads[0]]",1)])
    adp=namespace(ad,derive=derive)
    flat=fork(leaf.derive,[("v.get('name')=='Bip001 Head'","v.get('name')==('GraftOrigin71' if s is gl else 'Bip001 Head')",1)],ad=adp)
    pin=fork(pendant.derive,[("m.get('name')=='Bip001 Head'","m.get('name')==('GraftOrigin71' if src is q else 'Bip001 Head')",1)],ad=adp,leaf=namespace(leaf,derive=flat))
    return derive,flat,pin
@functools.lru_cache(66)
def style(h):
    src=ad.raw(h)
    if ad.special(src):return 0
    if leaf.prepare(src):return 1
    if pendant.normalize(src):return 2
    return 0
def appearance(blob,h,b,item):
    orig=a.digest(blob);gl=glb(blob)
    row=a.pool[h]
    has=lambda z:any('halo'in v.get('name','').lower()and ('mesh'in v or v.get('name')=='HaloRoot')for v in z.ns)
    src=source(h,'H')
    if not has(gl)and has(src)or ad.usage(gl.g)-set(gl.g.get('extensionsUsed',[])):
        blob,proof=mount()[style(h)](blob,h,b)
        if proof['halo']:item['halo97']=proof['haloNodes']
        if proof['extensions']:item['extensions97']=proof['extensions']
    if has(src):
        check(has(glb(blob)),'appearance: source halo not retained')
    if b in a.leg['hit']:
        blob,note=leg.derive(blob,ad.raw(b));item['leg97']=note
    return blob
def build(h,b,trace,inherit=None,split=None,model=t):
    H,B=freeze(source(h,'H')),freeze(source(b,'B'))
    if split:H,B=split(H,B,trace)
    t.phase(H,B)
    for mode in ([inherit]if inherit is not None else [False,True]):
        trace['inherited']=mode
        step=trace.setdefault('trials',[])
        note={};step.append(note)
        try:
            data,item=pair(h,b,H,B,note,mode,model)
        except rg.Rejected as ex:
            if ex.code==rg.Code.FRAME and not mode and inherit is None:continue
            raise
        if mode:need(any(q.get('anchorNode88')is not None for q in item['bridges']),'inactive retained anchor')
        need(item['sha256']==a.digest(data) and item['head']==h and item['body']==b,'assembly mismatch')
        if a.pool[h].get('mouth91')or a.pool[b].get('mouth91'):
            item['mouth97']=mouth.recheck(data,h,b)
        data=appearance(data,h,b,item)
        item.update(sha256=a.digest(data),bytes=len(data),route91='socket97')
        item['notes']=['已按实际领口对齐。建议旋转查看颈部、头发和衣领。']+[s for s in item['notes'] if '已平移头部'not in s]
        return data,item
    raise AssertionError('unreachable')
def clear():
    mouth.Writer.mat.cache_clear();glb.world.cache_clear();e.e.r.Writer.mat.cache_clear()
