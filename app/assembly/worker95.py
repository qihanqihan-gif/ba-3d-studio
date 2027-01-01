"""Assemble using the prior player, then rebind only preflight-confirmed split legs."""
from pathlib import Path
import sys,json,contextlib,hashlib
G=Path(__file__).resolve().parent
R=G.parents[1]
if __name__=='__main__':
    sys.path.insert(0,str(G))
    from player91 import compile_one,need,packed,block,digest
    from separate95 import derive,A
    h,b,route,hint=sys.argv[1:]
    assert route=='candidate'
    with contextlib.redirect_stdout(sys.stderr):
        meta=json.loads((G/'legs.json').read_bytes())
        need(b in meta['hit'] and meta['hit'][b]['source']==A.sources()[b]['sha256'],'source changed')
        data,item,ev=compile_one(h,b,True,hint)
        rec=dict(item=item,evidence=ev)
        if not data:
            rec['failure']=block(ev[-1].get('error'))
        else:
            mark=meta['results'].get(h+'|'+b)
            original=digest(data)
            need(original==item['sha256'] and (not mark or mark['old']==original),'unexpected base')
            data,detail=derive(data,A.raw(b))
            key=digest(data)
            need(not mark or key==mark['new'],'unexpected skin output')
            item.update(sha256=key,bytes=len(data))
            item['notes'].append('已接入独立腿部网格')
            ev.append(dict(rule='split-lower-body',base=original,sha256=key,receipt=detail))
    sys.stdout.buffer.write(packed(rec)+b'\n'+(data or b''))
