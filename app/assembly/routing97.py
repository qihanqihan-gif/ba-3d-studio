"""Run one certified assembly. Search, candidate generation and DLLs are offline only.
The execution path imports no optimizer and does not change a previous recipe."""
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
import core97 as a,recipe97 as legacy,stock97 as s,band97
from core97 import need
def build(h,b,rec):
    need(h!=b and h in a.idx and b in a.idx and rec['path']in ('socket','divide'),'unrelated recipe')
    need((a.nseam(h)==a.nseam(b))==(rec['path']=='socket'),'inconsistent contour counts')
    if 'visibility'in rec:
        import quiet97
        need(isinstance(rec['visibility'],str)and len(rec['visibility'])==64,'missing visibility facts')
        return quiet97.build(h,b,{},rec)
    if 'seat'in rec:
        import slide97
        return slide97.build(h,b,{},rec)
    if 'mount'in rec:
        import mount97
        return mount97.build(h,b,{},rec)
    return legacy.build(h,b,{},rec)
def replay(h,b,rec,expected):
    try:
        raw,item=build(h,b,rec)
        need(a.digest(raw)==item['sha256']==rec['base']and len(expected)==64,'unverified registration')
        if rec.get('kept'):
            import keep97
            data=keep97.apply(raw,item,rec)
        else:data,item=legacy.adjust(raw,item,rec.get('weights'))
        if rec.get('band')and not rec.get('kept'):
            need(rec.get('weights'),'transition without ring')
            if rec.get('layer'):
                import layer97
                data=layer97.apply(data,rec['band'])
            else:data=band97.apply(data,rec['band'])
        need(a.digest(data)==expected,'assembly output differs from measured GLB')
        meta=s.bd.deepread(data,expected,h,b)
        need(len(meta['clips'])==item['native']and item['head']==h and item['body']==b,'wrong joints or clips')
        need(('leg97'in item)==(b in a.leg['hit']),'lower-body partition')
        item.update(route91='project97',bytes=len(data),sha256=expected)
        return data,item
    finally:s.clear()
