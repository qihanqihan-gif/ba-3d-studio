"""Separate single-use worker only. The archived 10-point compiler binds private copies at import."""
import sys,collections,contextlib
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
lib=D/'assembly91.py'
def plan():
    src=sourcefiles();r=read(D/'joins.json')
    rows={(v['headId'],v['bodyId']):v for v in r}
    need(len(rows)==len(r)==196,'10pt rows')
    keys=set()
    for (h,b),v in rows.items():
        need(v['headSourceSha']==src[h]['sha256'] and v['bodySourceSha']==src[b]['sha256'],'ring source')
        if h!=b and v['status']=='PASS' and rows[b,h]['status']=='PASS':keys.update([h,b])
    need(len(keys)==3 and all(rows[k,k]['status']=='PASS'for k in keys),'ring source membership')
    return rows,keys
def load():
    # This compiler must never run in an ordinary multi-request worker.
    import bound91 as bd
    sys.path.insert(0,str(lib.parent))
    import assembly91
    need(Path(assembly91.__file__).resolve()==lib,'ring build')
    return bd,assembly91
def solve(h,b):
    start=time.perf_counter()
    table,keys=plan()
    need(h in keys and b in keys,'other ring size has not been verified')
    result=table[(h,b)]
    need(result['status']=='PASS','outside ring closure')
    bd,lib=load()
    try:
        data,raw=lib.assemble_with_info(h,b)
        need(raw['sha256']==result['outSha']==digest(data) and len(data)==int(result['bytes']),'ring result changed')
        q=bd.deepread(data,digest(data),h,b);n=len(q['clips'])
        need(n==len(raw['sharedTakes'])==len(json.loads(result['sharedNativeNames'])),'shared clips')
        need(raw['seamPoints']==10 and max(raw['restGapBeforeMm'])<8.000001,'gap')
        item=dict(head=h,body=b,bytes=len(data),name=result['headLabel']+'头 × '+result['bodyLabel']+'身',sha256=digest(data),route91='ring',
           native=n,joints=q['joints'],notes=['10 点领口 · 仅限同结构组，请查看侧面']+([]if n else ['无自带动作，入场后可借演']),
           mainFaces=raw['mainFaces'],coatFaces=0,check91={k:q[k]for k in ['weightedJoints','maxIBError','maxWeightError','independentBinds','rigid']})
        ms=round((time.perf_counter()-start)*1000,2);item['ms']=int(ms)
        return data,item,[dict(rule='ring',sha256=digest(data),native=n,ms=ms,faces=item['mainFaces'],correspondence=raw['correspondence'])]
    finally:lib.clear_caches()
