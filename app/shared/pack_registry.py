"""Program-side trust catalog. Pack directories provide data only, never Python code."""
from pathlib import Path
import hashlib, json, os, runpy
HERE=Path(__file__).resolve().parent
HOME=HERE.parents[1]
LOCAL=runpy.run_path(str(HERE.parent/'paths.py'))['asset_root']()
LIB=Path(os.environ.get('ANI002_LIBRARY66') or LOCAL)
catalog=json.loads((HERE/'packs.json').read_bytes())
rows=catalog['packs']
by_id={r['packId']:r for r in rows}
assert catalog['schema']==1 and len(by_id)==len(rows)
def base_index(root):
    current=root/'索引/角色目录.json'
    return current if current.exists() else root/'角色目录.json'
def locate(cfg):
    name=cfg['folder']
    local=LOCAL/name
    if not local.exists():
        return LIB/name
    return local
def manifest(cfg):
    """Accept pre-manifest catalog pins only for explicitly grandfathered exports."""
    path=locate(cfg)
    if not path.exists():return 'absent'
    try:
        if path.resolve()!=path or not path.is_dir():return 'invalid'
        file=path/'pack.json'
        if not os.path.lexists(file) and cfg.get('acceptLegacy'):return 'legacy'
        if file.resolve()!=file or not file.is_file() or file.stat().st_size>65536:return 'invalid'
        data=file.read_bytes()
        if hashlib.sha256(data).hexdigest()!=cfg['manifestSha256']:return 'invalid'
        meta=json.loads(data)
        if any(meta.get(k)!=cfg[k] for k in ('packId','version','displayName','requiresBase','format','catalog','catalogSha256','expected','folder','sources')):return 'invalid'
        return 'ok'
    except (OSError,ValueError,RuntimeError):return 'invalid'
def base_state(cfg,base):
    if cfg['packId']=='base_roles':
        if not base:
            if os.environ.get('ANI002_STANDALONE')=='1':return 'disabled',['当前按独立模式启动。']
            return ('partial',['请检查角色目录与版本，重启后重新读取。']) if base_index(LIB).exists() or (LIB/cfg['folders'][0]).exists() else ('absent',[])
        bad=[]
        for item in base.values():
            f=LIB/item['relativePath']
            try:
                if not f.is_file() or f.stat().st_size!=item['bytes']:bad.append(item['label'])
            except OSError:bad.append(item['label'])
        return ('partial',bad) if bad else ('full',[])
    if not any((LIB/k).exists() for k in cfg['folders']):return 'absent',[]
    errors=[]
    for check in cfg['checks']:
        folder=LIB/check['folder']
        try:
            if (folder.resolve()!=folder or not (folder/'索引/模块.json').is_file()
                or sum(1 for _,_,files in os.walk(folder) for f in files if f.lower().endswith(check['extension']))<check['minimum']):
                errors.append(check['folder'])
        except (OSError,RuntimeError):errors.append(check['folder'])
    return ('partial',errors) if errors else ('detected',[])
def describe(cfg,state,issues=(),**data):
    return dict({k:v for k,v in cfg.items() if k in ('packId','displayName','format','url','archive','sha256','bytes','requiresBase','description','enhancedBy','version','sources','expected','folder')},
                state=state,issues=list(issues)[:3],issueCount=len(issues),**data)
def source(row,cfg):
    meta=row['jp42']
    key=meta.get('pack69')
    if cfg['format']=='parts-v1':
        key='sports' if meta.get('sports68') else 'source58' if meta.get('source58') else 'extra51' if meta.get('overlay51') else 'new46' if meta.get('trial46') else 'new44'
    row['packId']=meta['packId']=cfg['packId']
    # A source can occur in multiple packages. Preserve its catalog key even
    # when the optional display dictionary doesn't list that activity.
    meta['sourceId']=key or cfg['packId']
    meta['sourceLabel']=cfg['sources'].get(key) or meta.get('origin69') or cfg['displayName']
