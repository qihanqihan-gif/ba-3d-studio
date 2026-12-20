"""JP 1.75.0 optional, data-only module. Read pinned bytes, never import code from the library."""
import gzip,hashlib,json,os,struct,threading
from pathlib import Path
from functools import lru_cache

# The catalog and trusted roots are supplied by the registry.
HOME=registry['HOME']
LIB=registry['LIB']
MODULE=registry['locate'](config)
PORTRAITS=HOME/'试用预览'
INDEX=registry['by_id']['base_roles']['catalogSha256']
TABLE=config['catalogSha256']
gate=threading.RLock()
entries,overlays,originals,errors,images,recipes={},{},{},{},{},{}
catalog={}
digest=lambda raw:hashlib.sha256(raw).hexdigest()
def need(ok,detail):
    if not ok:raise ValueError(detail)
def checked(f,sha,limit=64*1024**2):
    need(f.is_absolute() and f.resolve()==f and (f.is_relative_to(MODULE) or f.is_relative_to(LIB)),'路径无效')
    need(f.is_file() and f.stat().st_size<=limit,'缺少文件或大小超限')
    data=f.read_bytes()
    need(digest(data)==sha,'文件版本不符')
    return data
def icon_path(ident):
    return images.get(ident,MODULE/'无预览')
def keep_base(rows):
    return [row for row in rows if row['id'].removeprefix('r11:') not in overlays]
def stream_data(index):
    h,n,size=catalog['streams'][index]
    data=checked(MODULE/'数据'/(h+'.gz'),h,n)
    need(len(data)==n,'数据长度有误')
    return data
@lru_cache(maxsize=6)
def stream(index):
    data=gzip.decompress(stream_data(index))
    need(len(data)==catalog['streams'][index][2],'数据块不完整')
    return data
def base_bin(spec):
    item=base[spec['actor']['id']]
    need(item['sha256']==spec['base'],'底库索引不符')
    path=LIB/item['relativePath']
    need(path.is_relative_to(LIB),'底库路径异常')
    raw=checked(path,spec['base'],item['bytes'])
    return raw[28+struct.unpack_from('<I',raw,12)[0]:]
@lru_cache(maxsize=6)
def model(ident):
    spec=recipes[ident]
    chunks=[]
    for part in spec['refs']:
        i,start,length=catalog['parts'][part]
        chunks.append(memoryview(stream(i))[start:start+length])
    raw=b''.join(chunks)
    if spec['base']:
        k=spec['insert']
        raw=raw[:k]+base_bin(spec)+raw[k:]
    need(len(raw)==spec['length'] and digest(raw)==spec['sha'],'重组模型未通过校验')
    return raw

def startup():
    global catalog
    if os.environ.get('ANI002_SKIP66')=='1':return 'disabled'
    if not MODULE.exists():return 'absent'
    if registry['manifest'](config)=='invalid':
        errors['module']='分包清单与当前程序不匹配'
        return 'invalid'
    try:
        catalog=json.loads(gzip.decompress(checked(MODULE/config['catalog'],TABLE,8*1024**2)))
    except (OSError,ValueError,RuntimeError) as ex:
        errors['module']='目录不完整或版本不符'
        return 'invalid'
    filters=os.environ.get('ANI002_TEST_GROUPS')
    groups=set(filters.split(',')) if filters is not None else None
    streams={}
    for spec in catalog['models']:
        actor=spec['actor']
        ident=actor['id']
        meta=actor['jp42']
        if (meta.get('overlay51') and not base) or (groups is not None and meta['group'] not in groups):
            continue
        try:
            refs={catalog['parts'][p][0] for p in spec['refs']}
            for i in refs:
                if i not in streams:
                    streams[i]=False
                    stream_data(i)
                    streams[i]=True
                need(streams[i],'共用数据块缺失')
            if spec['base']:base_bin(spec)
        except (KeyError,ValueError,OSError,RuntimeError) as ex:
            errors[ident]=actor['label']+' · '+str(ex)[:36]
            continue
        if spec.get('picture'):
            h,suffix=spec['picture']
            path=MODULE/'图鉴'/(ident+suffix)
            try:
                checked(path,h,4*1024**2)
                images[ident]=path
            except (ValueError,OSError,RuntimeError):
                actor['icon']=''
                errors['icon_'+ident]=actor['label']+' · 缩略图不可用'
        entries[ident]=actor
        recipes[ident]=spec
        if meta.get('overlay51'):overlays[ident]=actor
        if meta.get('source58'):originals[ident]=actor
    return 'partial' if errors else 'selected' if groups is not None else 'full' if base else 'independent'

base={}
if os.environ.get('ANI002_READ44')=='1':
    try:
        base={r['id']:r for r in json.loads(checked(registry['base_index'](LIB),INDEX))['entries']}
    except (OSError,ValueError,RuntimeError):
        errors['base']='原角色索引与本批不符，未加载依赖原库的条目'
mode=startup()
def status66():
    reused=sum(ident in base for ident in entries)
    plus=sum(len(row['jp42']['clips'])-row['jp42'].get('baseCount',0) for row in entries.values())
    return dict(mode=mode,baseCatalog=len(base),newModels=len(entries)-reused,reused=reused,
                extraClips=plus,expected=config['expected'] if base else 75,problems=len(errors))
