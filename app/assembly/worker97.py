"""Single-use isolated compiler. The gateway supplies a measured recipe, never an HTTP path."""
from pathlib import Path
import os,sys,contextlib,json
if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve(strict=True).parent))
    import core97 as a
    h,b,mode,hint=sys.argv[1:]
    a.need(mode=='candidate'and hint=='p' and h!=b,'bad compiler invocation')
    raw=sys.stdin.buffer.read(131073);a.need(0<len(raw)<=131072,'bad compiler record')
    cfg=json.loads(raw)
    a.need(cfg['key']==a.key(h,b) and len(cfg['sha'])==64 and cfg['schema']==1,'wrong request')
    with contextlib.redirect_stdout(sys.stderr):
        import routing97
        data,item=routing97.replay(h,b,cfg['recipe'],cfg['sha'])
        a.need(len(cfg['clips'])==item['native'],'unexpected takes')
        ev={'rule':'measured97','path':cfg['recipe']['path'],'sha256':item['sha256'],
            'weights':bool(cfg['recipe'].get('weights')),'neighbours':len(cfg['recipe'].get('band',[]))}
    sys.stdout.buffer.write(a.pack(dict(item=item,evidence=[ev]))+b'\n'+data)
