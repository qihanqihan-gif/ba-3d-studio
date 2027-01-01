"""R27.091. Preserve distinct curves on independent empty leaves, after normal refusal only."""
import sys,functools,time,types,collections,argparse
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import rules91 as rg
import surface91 as sf
import surfaceTest91 as sa
e=rg.e
leaf=(D/'trackfix91.py').resolve(strict=True)
need(leaf==D/'trackfix91.py','isolation')
old_path=sys.path[:]
try:
    sys.path.insert(0,str(leaf.parent))
    import trackfix91 as tr
    need(Path(tr.__file__)==leaf and tr.rt is e,'wrong compiler')
finally: sys.path[:]=old_path
@functools.lru_cache(maxsize=1)
def isolated():
    old=e.compiler74.compile_rig
    need(old is e.e.assemble.__globals__['compile_rig'],'binding before')
    container=types.ModuleType('private_track91')
    container.__file__=str(S/'compiler74.py')
    build=rg.clone(e.e.assemble)
    side=types.SimpleNamespace(compiler74=container,e=types.SimpleNamespace(assemble=build))
    with e.scripts(): local=rg.clone(tr.install_compiler91,rt=side)()
    need(local is build.__globals__['compile_rig'] and old is not local,'binding local')
    need(old is e.compiler74.compile_rig is e.e.assemble.__globals__['compile_rig'],'binding unchanged')
    return types.SimpleNamespace(**{**vars(e.e),'assemble':build})
def eligible(step):
    err=step.get('error',{})
    return err.get('at')=='compiler74.py:310' and 'in dedup' in err.get('why','') and step['rule'] in ('075','surface')
def solve(h,b,enabled=True):
    new=any(k not in e.catalog for k in [h,b])
    if new and not enabled: return None,None,[dict(rule='off',error=dict(at='source',why='未进入旧候选目录'))]
    blob,item,history=sf.solve(h,b) if new else rg.solve(h,b,enabled)
    if blob:
        if new:
            try:sa.audit(blob,h,b)
            except (ValueError,IndexError,KeyError,RuntimeError,AssertionError) as exc:
                history.append(dict(rule='surface-verify',error=dict(at='surfaceTest91.audit',why=str(exc)),ms=0))
                return None,None,history
        return blob,item,history
    if not enabled or not eligible(history[-1]):return None,None,history
    trace={}; t=time.perf_counter()
    rule='surface+track' if new else 'track'
    try:
        fn=rg.clone(sf.routed(h,b) if new else e.assemble,e=isolated())
        blob,item=fn(h,b,trace)
        need((item['head'],item['body'],item['sha256'])==(h,b,digest(blob)),'track ID')
        gl=e.e.r.GLB(blob)
        meta=gl.g['asset']['extras']['assembly46']['trackIsolation91']
        evidence=tr.verify_track_isolation91(blob,meta)
        need(evidence['checked']>0 and all(x['mode']=='conflicting-curves-isolated-to-independent-empty-leaves'for x in meta),'unreviewed duplicate type')
        if new:sa.audit(blob,h,b)
        else:rg.deepread(blob,item['sha256'])
        item['route91']='new-track' if new else 'track'
        item['notes'].insert(0,'同名挂点的不同动画轨已分开保存，未验证道具特效')
        history.append(dict(rule=rule,sha256=item['sha256'],native=item['native'],applied=trace.get('applied',[]),
                       checked=evidence['checked'],ms=round((time.perf_counter()-t)*1000,2)))
        return blob,item,history
    except (ValueError,KeyError,IndexError,RuntimeError,AssertionError) as exc:
        history.append(dict(rule=rule,error=rg.error(exc),ms=round((time.perf_counter()-t)*1000,2)))
        return None,None,history
    finally:
        e.e.r.GLB.world.cache_clear();e.e.r.Writer.mat.cache_clear()
