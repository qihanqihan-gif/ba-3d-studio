"""Offline assembly for a frozen set of local sources. No client-provided paths or transforms."""
from pathlib import Path
import os, sys, re, time, json, threading, hashlib
from collections import Counter
from contextlib import contextmanager
HOME=Path(__file__).resolve().parent
SRC=ARCHIVE=HOME
@contextmanager
def scripts():
    original=sys.path[:]
    sys.path[:0]=[str(HOME),str(ARCHIVE)]
    try:yield
    finally:sys.path[:]=original
with scripts():
    import apply75
    import ownership70,verify70,accessories71,sparse71,collar71,collar74
    import extend as e, build49, compiler74, follow72, hat72, route73, garment60
    build49.compile_rig=compiler74.compile_rig
    from garment60 import fix
    from carry68 import verify as verify_links
    from link73 import verify as verify_head
    from parts68 import Extra68
assert Path(e.__file__).parent==ARCHIVE
hashof=lambda x:hashlib.sha256(x).hexdigest()
read=lambda f:json.loads(f.read_text('utf8'))
COAT=garment60.BODY_ID
catalog={q['id']:q for q in read(ARCHIVE/'造型清单.json')if q.get('ring')}
assert len(catalog)==214 and set(catalog)<=e.verified
def include(rows):
    for r in rows:
        uid=r['id']
        assert uid not in catalog and uid in e.verified and r['label']==e.rows[uid]['label']
        assert r['sourceHash']==e.rows[uid]['sha256'] and len(r['ring']['head'])==len(r['ring']['body'])==8
        catalog[uid]=r
if (SRC/'extra68.json').is_file():include(read(SRC/'extra68.json'))
ledger70=read(SRC/'部件清单70.json')
ledger71=read(SRC/'核准71.json')
assert set(ledger70)==set(catalog)==set(ledger71)
def load_part(uid,side):
    cls=Extra68 if catalog[uid].get('sourceHash') else e.Extra
    s=cls(uid,side,e.raw(uid))
    plan=ledger70[uid]
    assert plan['sha']==s.m['sha256']
    s.components70=[];s.aux70=set();s.coat70=plan['coat']
    if plan['parts']:
        ownership70.classify(s)
        assert ownership70.describe(s)==plan['parts']
    entry=ledger71[uid]
    assert entry['sha']==s.m['sha256'] and entry['label']==s.m['label']
    assert accessories71.plan(s)==entry['accessory']
    s.patch71=None
    return s
def aux(uid,head):
    """Only indicate a risk. An outline or a weapon alone is not a missing coat."""
    if uid==COAT:return False
    a=catalog[uid]
    relevant={'ear','hair','mask'} if head else {'skirt','tail','coat','bag'}
    return any(x['auxOnly'] and (x['owner']=='head')==head for x in a['parts']) or any(relevant.intersection(x['hints']) for x in a['extras'])
def verify_source(s):
    assert s.m['sha256']==e.rows[s.m['id']]['sha256']
    assert s.m['label']==catalog[s.m['id']]['label']
def verify_full(gl,info,H,B):
    groups=e.check(gl,info)
    expected=Counter();seen=Counter()
    active={(g['anchor'],n) for g in groups for n in g['active']}
    for a in info['accessories']:
        more=e.partscan(gl,a['node'])
        active.update((g['anchor'],n)for g in more for n in g['active'])
    for s,side in [(H,0),(B,1)]:
        for pr,parts in zip(s.main,s.parts,strict=True):
            if len(parts[side]):expected[s.g['materials'][pr['material']]['name']]+=len(parts[side])
        for g in catalog[s.m['id']]['parts']:
            if not g['anchor'] or (g['owner']=='head')!=(side==0):continue
            for n in g['active']:
                if s.byName.get(n) in s.transferred71:continue
                if (g['anchor'],n) not in active:raise ValueError('lost-weight '+n)
    for ni in [info['mainNode']]+[a['node'] for a in info['accessories']]:
        for pr in gl.g['meshes'][gl.ns[ni]['mesh']]['primitives']:
            seen[gl.g['materials'][pr['material']]['name']]+=len(gl.get(pr['indices']))//3
    assert seen==expected
    assert len(gl.g['skins'])==1 and len(gl.g.get('animations',[]))==len(info['sharedTakes'])
    assert len(gl.g['asset']['extras']['assembly46']['seam'])==8
    assert all(n.get('skin',0)==0 for n in gl.ns)
    return sum(seen.values())
def assemble(head,body,trace=None):
    if trace is None:trace={}
    if head not in catalog or body not in catalog:raise ValueError('invalid pair')
    start=time.perf_counter()
    try:
        H=load_part(head,'H');B=load_part(body,'B')
        verify_source(H);verify_source(B)
        special=route73.special_garment(B)
        trace['policy']='pinned-alpha' if special else 'ordinary'
        H,data,info=route73.compile_pair(e.assemble,B,H,ledger71[head],trace)
        if info.get('repairAliases'):
            assert hashof(data)=='44edd71e355e5cc7b17532890532cea1a51d9a55e643511751747c0542744c8b'
        if special:
            data,detail=fix(B,data)
        data,profile=apply75.apply(data,e.r.GLB)
        if profile:trace["profile75"]=profile
        gl=e.r.GLB(data)
        faces=verify_full(gl,info,H,B)
        collar74.verify(H,B,gl,info)
        verify_links(B,gl,info)
        verify_head(H,B,gl,info)
        follow72.verify(H,gl,info)
        hat72.verify(H,gl,info)
        ownership=verify70.verify(H,B,gl,info)
        if special:
            coat,=[n for n in gl.ns if n.get('skin')==0 and 'mesh' in n and any('CH0209_Body_Alpha' in gl.g['materials'][p['material']]['name'] for p in gl.g['meshes'][n['mesh']]['primitives'])]
            assert sum(len(gl.get(pr['indices']))//3 for pr in gl.g['meshes'][coat['mesh']]['primitives'])==3164
        trace['applied']=[code for code,value in [
            ('headwear', info.get('headwear72')),('alpha',special),('collar',info.get('collar71')),
            ('hair-local',info.get('support72')),('hair-neighbor',H.patch71),('whole-piece',info.get('parts71')),
            ('accessory',info.get('accessories')),('local-bones',ownership and ownership['local']),
            ('body-piece',ownership and ownership['body']),('retain-chain',info.get('retained')),('bridge',info.get('bridges')),
            ('neck',info.get('promotedNeck')),('alias',info.get('repairAliases'))] if value]
        if 'retry' in trace:assert trace['retry'] in trace['applied']
        notes=[]
        if profile:notes.append("六段动作已复核，未花提起时领口仍可能压扁" if apply75.plans[profile['base']]['review'] else "已复核六段动作的领口，其他动作仍需观察")
        if info.get('support72'):notes.append('已保留发丝原有的局部牵动，建议检查发梢')
        if info.get('collar71'):notes.append('已平移头部对齐领口，请查看侧面')
        if (info.get('collar71') or {}).get('share74'):
            notes.append('已按两侧网格调整接缝，请检查领口动作')
            trace['fit74']=info['collar71']
        if H.patch71:notes.append('局部发丝已改跟随发骨，建议检查发梢')
        if info.get('parts71'):notes.append('已按整件归属保留配饰，请查看发饰、耳机或帽带')
        if ownership and ownership['local']:notes.append('已保留头发依赖的局部骨骼')
        if ownership and ownership['body']:notes.append('已还原身体的独立衣片')
        if info.get('bridges'):notes.append('已连接头部与身体的局部骨骼，建议查看肩部和发梢')
        if info.get('retained'):notes.append('已保留身体局部骨骼，建议查看动作')
        if info.get('promotedNeck'):notes.append('已补上颈部蒙皮关节')
        if any(catalog[k].get('sourceHash') for k in (head,body)):notes.append('新识别的部件，建议查看衣物')
        if info.get('headwear72'):notes.append('已将独立帽子接入人物骨架')
        if aux(head,True):notes.append('部分头饰未验证')
        if aux(body,False):notes.append('附加部件可能缺失')
        if not info['sharedTakes']:notes.append('没有自带动作，入场后可借用')
        if info['repairAliases']:notes.append('使用已复测的肩部映射')
        return data,dict(head=head,body=body,name=H.m['label']+'头 × '+B.m['label']+'身',sha256=hashof(data),
            **({'headwear72':info['headwear72']} if 'headwear72' in info else {}),bytes=len(data),native=len(info['sharedTakes']),joints=len(gl.g['skins'][0]['joints']),notes=notes,parts70=ownership,
            parts71=info.get('parts71'),support72=info.get('support72'),patch71=H.patch71,collar71=info.get('collar71'),neckJoint=info.get('promotedNeck',[]),retained=info.get('retained'),bridges=info.get('bridges',[]),mainFaces=faces,coatFaces=3164 if special else 0,ms=round((time.perf_counter()-start)*1000))
    finally:
        e.r.GLB.world.cache_clear();e.r.Writer.mat.cache_clear()
