"""An independently indexed UV set must not detach the mouth or overwrite the face.
Only the temporary geometric partition uses a shared attribute descriptor.
The serializer and the proof always use the original material and UV accessor.
"""
from pathlib import Path
import sys,copy,functools,collections
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import surface91 as sf,surfaceTest91 as sa,bound91 as bd
from surface91 import e,g,rg,np,guard
@functools.lru_cache(None)
def source():
    ids={r['ID']:r for r in read(Q/'materials.json')}
    keys={k:r for k,r in ids.items()if any(m['name'].lower().endswith('fieldmouth')for m in g.rows[k]['parts'])}
    return keys
class Mouth(g.Actual):
    def partition(self,strip):
        x=copy.copy(self)
        x.main=[dict(p)for p in self.main]
        x.m=dict(self.m,parts=[dict(r)for r in self.m['parts']])
        x.g=dict(self.g,materials=[])
        standard=self.main[0]['attributes']
        fields={'POSITION','NORMAL','TEXCOORD_0','JOINTS_0','WEIGHTS_0'}
        guard(set(standard)==fields,'missing base attributes')
        hits=[];labels=[]
        for j,(pr,p) in enumerate(zip(x.main,x.m['parts'],strict=True)):
            attr=pr['attributes']
            name=self.g['materials'][pr['material']]['name']
            tag=name.rsplit('_',1)[-1].lower()
            guard(p['name']==name and set(attr)==fields and not pr.get('extensions')and not pr.get('targets')and pr.get('mode',4)==4,'ambiguous surface')
            if tag=='fieldmouth':
                # Equal decoded geometry is checked even when local accessor numbers differ.
                for f in fields-{'TEXCOORD_0'}:guard(np.array_equal(self.get(attr[f]),self.get(standard[f])),'mouth has independent skin')
                ix=self.get(pr['indices']).ravel();ids=np.unique(ix)
                uv=self.get(attr['TEXCOORD_0']);body_uv=self.get(standard['TEXCOORD_0'])
                guard(uv.shape==body_uv.shape and np.isfinite(uv[ids]).all() and np.any(uv[ids]!=body_uv[ids]),'unconfirmed texture layer')
                own=self.score[ids];guard(own.min()>=.95 and own.max()>=.99999 and p['body']==0,'cross-body layer')
                hits.append(dict(index=j,vertices=len(ids),faces=len(ix)//3,material=pr['material'],headMin=float(own.min()),
                           baseUV=standard['TEXCOORD_0'],sourceUV=attr['TEXCOORD_0'],mixed=int((own<.99999).sum())))
                pr['attributes']=standard
                tag='eyemouth'
            else:
                guard(attr==standard and tag in ('body','face','eyebrow','eyemouth','hair'),'other UV or unsupported tag')
                labels.append(tag)
            pr['material']=j;p['name']='semantic_'+tag
            x.g['materials'].append(dict(self.g['materials'][self.main[j]['material']],name=p['name']))
        guard(len(hits)==1 and labels.count('body')==1 and labels.count('hair')==1 and labels.count('face')<=1,'not single mouth')
        self.detail=hits[0]
        return g.r.Input.partition(x,strip)
    def ring(self,debug=False):
        if hasattr(self,'slots'):return
        g.r.Input.ring(self,debug);j=self.detail['index']
        f,b=self.parts[j]
        ids=set(f.ravel());bad={v for q in self.parts for v in q[1].ravel()}
        seam={v for slot in self.slots.values()for p in (0,1)for v in slot[p]}
        guard(len(f)==self.detail['faces']and not len(b)and ids.isdisjoint(bad|seam),'mouth touches body or collar')
        # Mixed vertices must be a connected area supported by vertices fully owned by the head.
        if self.detail['mixed']:
            for _,ii in e.ownership70.components(f,self.pos):guard(self.score[list(ii)].max()>=.99999,'unsupported mouth island')
@functools.lru_cache(30)
def prepare(k,side):
    if k in e.catalog:return e.load_part(k,side)
    if k not in source():return sf.prepare(k,side)
    x=Mouth(k,side,g.raw(k))
    x.components70=[];x.aux70=set()
    x.coat70=[n for n in x.byName if re.match('^bone_jacket_',n,re.I)]
    e.ownership70.classify(x);x.ap91=e.accessories71.plan(x);x.patch71=None
    return x
@functools.lru_cache(24)
def entry(k):
    if k not in source():return sf.entry(k)
    x=prepare(k,'H')
    need(g.rows[k]['sha256']==x.m['sha256'],'wrong source')
    return dict(id=k,label=x.m['label'],group=source()[k]['旧登记组'],sourceHash=x.m['sha256'],parts=g.partscan(x,x.m['body']),extras=[],trial=x.detail)
def recheck(blob,h,b):
    gl=g.r.GLB(blob)
    tag=gl.g['asset']['extras']['assembly46']
    pr=gl.g['meshes'][gl.ns[tag['mainNode']]['mesh']]['primitives']
    mouths=[p for p in pr if gl.g['materials'][p['material']]['name'].lower().endswith('fieldmouth')]
    need(len(mouths)==int(h in source()),'mouth duplicated or lost')
    if mouths:need('KHR_materials_unlit'in gl.g.get('extensionsUsed',[]),'unlit not declared')
    # An original body/face material can occur twice on self rebuilds. Match on
    # the full triangle UV multiset and the original material, then consume that occurrence.
    pool=collections.Counter((sa.token(gl,p['material']),sa.hashrows([sa.make_rows(gl,p,gl.get(p['indices']))]))for p in pr)
    records=[]
    for k,side in [(b,1),(h,0)]:
        if k not in source():continue
        src=prepare(k,('H','B')[side])
        for uid,(face,seg) in enumerate(zip(src.main,src.parts,strict=True)):
            if not len(seg[side]):continue
            key=sa.token(src,face['material']);expected=sa.hashrows([sa.make_rows(src,face,seg[side])])
            need(pool[key,expected]>0,'material or UV mismatch')
            pool[key,expected]-=1
            records.append((k,uid,key,expected))
    if h in source() and b in source():need(not sum(pool.values()),'unexpected geometry')
    return digest(packed(records))
class Writer(g.r.Writer):
    @functools.lru_cache(128)
    def mat(self,src,i):
        m=src.g['materials'][i]
        if 'extensions'not in m:return super().mat(src,i)
        guard(m.get('name')=='FieldMouth'and m['extensions']=={'KHR_materials_unlit':{}} and
              'KHR_materials_unlit'in src.g.get('extensionsUsed',[]),'unsupported material extension')
        # The upstream writer remaps the image buffer and texture references.
        # Add the source's zero-parameter unlit declaration back to this same output.
        tmp=copy.copy(src);tmp.g=dict(src.g,materials=list(src.g['materials']))
        tmp.g['materials'][i]={k:v for k,v in m.items()if k!='extensions'}
        ix=super().mat(tmp,i)
        self.g['materials'][ix]['extensions']=copy.deepcopy(m['extensions'])
        self.g['extensionsUsed']=sorted({'KHR_materials_unlit',*self.g.get('extensionsUsed',[])})
        return ix
def route(h,b,inherit):
    import types
    fn=rg.clone(sf.routed,prepare=prepare,entry=entry)(h,b,inherit)
    api=fn.__globals__['e']
    old=api.assemble;new=rg.clone(old.__globals__['compile_rig'],Writer=Writer)
    wrap=types.SimpleNamespace(**{**vars(api),'assemble':rg.clone(old,compile_rig=new)})
    return rg.clone(fn,e=wrap)
def solve(h,b):
    started=time.perf_counter()
    need(h in source() or b in source(),'not in scope')
    go=rg.clone(sf.solve,routed=route)
    data,item,steps=go(h,b)
    for q in steps:q['rule']=q['rule'].replace('surface','mouth')
    try:
        if data:
            proof=bd.deepread(data,item['sha256'],h,b)
            need(proof['sha256']==digest(data) and len(proof['clips'])==item['native'],'reopen')
            steps[-1]['preservedUV']=recheck(data,h,b)
            item['notes'][0]='已复核分离贴图与嘴部网格，表情时序请另看'
            item['route91']='mouth'
    except(ValueError,AssertionError,RuntimeError,KeyError,IndexError)as error:
        steps.append(dict(rule='mouth-guard',error=rg.error(error)))
        data=item=None
    finally:g.r.GLB.world.cache_clear();g.r.Writer.mat.cache_clear();Writer.mat.cache_clear()
    steps[-1]['overallMS']=round((time.perf_counter()-started)*1000,2)
    return data,item,steps
