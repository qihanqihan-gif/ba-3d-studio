"""Material roles derived from the GLB, with an immutable copy used only for partition.
Exports retain the actual source material, texture bytes, UV and face membership.
"""
from pathlib import Path
import sys,copy,functools,types,collections,csv,re,time
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import rules91 as rg
import numpy as np
e=rg.e;g=e.e
def guard(x,why):
    if not x:raise ValueError(why)
def outside():
    rows=read(Q/'materials.json')
    return {r['ID']:r for r in rows if r['057最早记录位置'] in ['build49.py:17','build49.py:25','extend.py:25','extend.py:31','extend.py:35']}
def uniform_kind(name,tag,head,body):
    if tag in ('face','body','hair','eyebrow','eyemouth'):return tag
    if head and not body:return 'eyebrow'
    if body and not head and not re.search('eye|hair|mouth',name,re.I):return 'body'
    raise ValueError('supplementary ownership ambiguous')
def role(part,name,i,owner,names,materials,hmin,hmax):
    tag=name.rsplit('_',1)[-1].lower()
    allhead=(hmin>.99999 and part['head']==part['triangles'] and not part['mixed'] and not part['body'])
    allbody=(hmax<.00001 and part['body']==part['triangles'] and not part['mixed'] and not part['head'])
    if name!=part['name']:
        guard(owner<i and allhead and tag=='face' and re.fullmatch(re.escape(name)+r'_[2-9]\d*',part['name']),'unproven material alias')
        return 'eyebrow','same-material-face-page'
    if tag=='2' and re.search('_Hair_2$',name,re.I):
        guard(allhead and not any(q.lower().endswith('_hair')for q in names),'alternative hair stream')
        return 'hair','unique-head-hair-variant'
    if tag in ('face','body','hair','eyebrow','eyemouth'):
        guard(owner==i and list(names).count(name)==1 or owner==i and tag=='face' and materials.count(materials[i])==names.count(name),'primary ambiguity')
        return tag,'primary'
    if tag=='alpha' and part['mixed']>0 and not part['head'] and hmax<=.08 and part['body']>0:
        return 'body','whole-body-layer'
    if re.search('_eyemouth_mouth_[0-9]+$',name,re.I) and part['head'] and not part['body'] and hmin>=.95:
        return 'eyebrow','whole-mouth-layer'
    return uniform_kind(name,tag,allhead,allbody),'pure-supplement'
class Surface(g.Actual):
    def partition(self,strip):
        guard(len(self.main)>1,'single stream left to single-material policy')
        s=copy.copy(self)
        s.m=dict(self.m,parts=[dict(u)for u in self.m['parts']])
        s.g=dict(self.g,materials=[])
        s.main=[dict(p)for p in self.main]
        material=[pr['material']for pr in self.main]
        names=[self.g['materials'][j]['name'] for j in material]
        kinds=[];ev=[]
        for i,(p,m)in enumerate(zip(s.main,s.m['parts'],strict=True)):
            guard(p['attributes']==self.main[0]['attributes'] and not p.get('targets')and not p.get('extensions')and p.get('mode',4)==4,'stream or morph not shared')
            guard(not set(p['attributes'])-{'POSITION','NORMAL','TEXCOORD_0','JOINTS_0','WEIGHTS_0'},'extra attribute')
            ids=np.unique(self.get(p['indices']));v=self.score[ids]
            guard(len(v)and np.isfinite(v).all(),'bad part')
            low,hi=map(float,(v.min(),v.max()))
            tag,rule=role(m,names[i],i,material.index(material[i]),names,material,low,hi)
            ev.append(dict(index=i,source=names[i],sourceMat=material[i],record=m['name'],faces=m['triangles'],
                        vertices=len(ids),minHead=low,maxHead=hi,handling=rule,side=tag))
            kinds.append(tag)
            p['material']=i;m['name']='role_'+tag
            s.g['materials'].append(dict(self.g['materials'][material[i]],name=m['name']))
        guard(all(kinds.count(k)==1 for k in ('face','hair','body') if k!='body') and
              sum(t['side']=='body'and t['handling']=='primary' for t in ev)==1,'primary parts ambiguous')
        guard(any(t['handling']!='primary' for t in ev),'no supplementary evidence')
        self.classified=ev
        return g.r.Input.partition(s,strip)
    def ring(self,debug=False):
        if hasattr(self,'slots'):return
        g.r.Input.ring(self,debug)
        seam={int(k) for p in self.slots.values() for s in [0,1] for k in p[s]}
        for i,(m,(up,down)) in enumerate(zip(self.classified,self.parts,strict=True)):
            guard(len(up)+len(down)==m['faces'],'face allocation')
            if m['handling']=='primary':continue
            own=int(m['side']=='body');tri=self.parts[i][own]
            guard(len(tri)==m['faces'] and seam.isdisjoint(tri.ravel()),'supplement crosses seam')
            other={int(v)for j,p in enumerate(self.parts) if i!=j for v in p[1-own].ravel()}
            guard(other.isdisjoint(tri.ravel()),'cross-side supplementary dependency')
            if m['handling'] in ('whole-body-layer','whole-mouth-layer'):
                # Every connected sheet must have undisputed own vertices. No sampling or amputation.
                comps=e.ownership70.components(tri,self.pos)
                for _,ii in comps:
                    scores=self.score[list(ii)]
                    guard((float(scores.min())<1e-5 if own else float(scores.max())>.99999),'unanchored mixed island')
@functools.lru_cache(maxsize=16)
def prepare(k,side):
    if k in e.catalog:return e.load_part(k,side)
    guard(k in outside(),'not in review set')
    x=Surface(k,side,g.raw(k))
    x.components70=[];x.aux70=set()
    x.coat70=[n for n in x.byName if re.match('^bone_jacket_',n,re.I)]
    e.ownership70.classify(x)
    x.ap91=e.accessories71.plan(x);x.patch71=None
    return x
@functools.lru_cache(maxsize=20)
def entry(k):
    x=prepare(k,'H')
    guard(g.rows[k]['sha256']==x.m['sha256'],'source mismatch')
    return dict(id=k,label=x.m['label'],sourceHash=x.m['sha256'],group=outside()[k]['旧登记组'],
                parts=g.partscan(x,x.m['body']),extras=[],trial=x.classified)
def routed(h,b,inherit=False):
    new={k:entry(k) for k in [h,b]if k not in e.catalog}
    guard(new,'use ordinary compiler for ordinary pairs')
    cat={**e.catalog,**new}
    ledger={**e.ledger71,**{k:dict(label=v['label'],sha=v['sourceHash'],proposal=[],certified=False,accessory=prepare(k,'H').ap91)for k,v in new.items()}}
    fn=rg.inherited()if inherit else e.assemble
    return rg.clone(fn,catalog=cat,ledger71=ledger,load_part=prepare,
           verify_source=rg.clone(e.verify_source,catalog=cat),verify_full=rg.clone(e.verify_full,catalog=cat),
           aux=rg.clone(e.aux,catalog=cat))
def solve(h,b):
    steps=[]
    for rule in ['surface','surface+088']:
        t=time.perf_counter();trace={}
        try:
            blob,item=routed(h,b,rule.endswith('088'))(h,b,trace)
            if rule.endswith('088'):
                guard(any(row.get('anchorNode88')is not None for row in item['bridges']),'unbound anchor')
            guard(digest(blob)==item['sha256'],'bad digest')
            item['route91']='new'
            item['notes'].insert(0,'按实际材质和受力范围分件，请检查发梢、表情与领口')
            steps.append(dict(rule=rule,sha256=item['sha256'],native=item['native'],applied=trace.get('applied',[]),
                first=trace.get('first'),retry=trace.get('retry'),ms=round((time.perf_counter()-t)*1000,2)))
            return blob,item,steps
        except (ValueError,KeyError,IndexError,AssertionError) as exc:
            steps.append(dict(rule=rule,error=rg.error(exc),first=trace.get('first'),retry=trace.get('retry'),ms=round((time.perf_counter()-t)*1000,2)))
            if rule=='surface' and isinstance(exc,rg.Rejected) and exc.code==rg.Code.FRAME:continue
            return None,None,steps
        finally:
            g.r.GLB.world.cache_clear();g.r.Writer.mat.cache_clear()
