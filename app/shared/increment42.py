"""Registry-backed expansion readers. Storage formats keep their own verification rules."""
from pathlib import Path
import json,runpy
from collections import Counter
HERE=Path(__file__).resolve().parent
registry=runpy.run_path(str(HERE/'pack_registry.py'))
describe=registry['describe']
configs=registry['rows']
parts,=[cfg for cfg in configs if cfg['format']=='parts-v1']
_state=runpy.run_path(str(HERE/'module66.py'),init_globals={'registry':registry,'config':parts})
for _key in ('MODULE','LIB','PORTRAITS','checked','entries','overlays','originals','errors','images','model','gate','icon_path','keep_base','status66'):
    globals()[_key]=_state[_key]
_legacy_model, _legacy_status = model, status66
entries=entries.copy()
_readers={}
_pack_status={}
_owners={}
_addon=runpy.run_path(str(HERE/'module69.py'))
for cfg in configs:
    pid=cfg['packId']
    for ident in cfg.get('members',[]):
        if ident in _owners:raise ValueError('分包重复登记造型')
        _owners[ident]=pid
    if cfg['format']=='base':
        state,problems=registry['base_state'](cfg,_state['base'])
        _pack_status[pid]=describe(cfg,state,problems)
    elif cfg['format']=='parts-v1':
        stat=_legacy_status()
        for item in _state['entries'].values():registry['source'](item,cfg)
        _pack_status[pid]=describe(cfg,stat['mode'],list(errors.values()),count=stat['newModels'],reused=stat['reused'],clips=stat['extraClips'])
    elif cfg['format']=='model-zip-v1':
        active,load_model,info=_addon['load'](entries,cfg,registry)
        _pack_status[pid]=describe(cfg,info['mode'],info['issues'],count=info['count'],clips=info['clips'])
        if pid=='activity_enemies':_pack_info=info
        for ident,item in active.items():
            registry['source'](item,cfg)
            meta=item['jp42']
            _pack_status[pid]['sources']={**_pack_status[pid]['sources'],meta['sourceId']:meta['sourceLabel']}
            _readers[ident]=load_model
            thumb=PORTRAITS/cfg['folder']/(ident+'.webp')
            try:
                if thumb.resolve()==thumb and thumb.is_file() and 24 < thumb.stat().st_size <= 256*1024:
                    with thumb.open('rb') as f:header=f.read(12)
                    if header[:4]==b'RIFF' and header[8:]==b'WEBP':
                        images[ident]=thumb
                        item['icon']='/portraits46/'+ident+'.webp'
            except (OSError,RuntimeError):
                pass
        entries.update(active)
    elif cfg['format']=='experiment':
        _pack_status[pid]=describe(cfg,'experiment')
    else:raise ValueError('不支持的分包存储格式')
def model(ident):
    return _readers.get(ident,_legacy_model)(ident)

def status66():
    # Preserve the old diagnostics API used by offline verification tools.
    return dict(_legacy_status(),local69=_pack_info['count'],localClips69=_pack_info['clips'],pack69=_pack_info)

def pack_status():
    return dict(packs=list(_pack_status.values()),aliases=registry['catalog'].get('aliases',{}),owners=_owners,baseCount=len(_state['base']),
                baseExpected=registry['by_id']['base_roles']['expected'],homepage=registry['catalog']['homepage'])

def url(x):
    return "/models/"+x["id"]+"?v="+x["jp42"]["revision"]

# The URLs remain on the normal, verified model route. Opening the thumbnail
# list must not inflate the packed GLBs or copy them into the player's library.
_previews = None

def bind_previews(cache):
    global _previews
    _previews = cache
    for ident, row in entries.items():
        spec = _state['recipes'].get(ident)
        digest = spec['sha'] if spec else row['jp42']['revision']
        size = spec['length'] if spec else row['bytes']
        cache.register_role(ident, row['label'], url(row), digest, size,
                            row.get('icon') if ident in images else None,
                            spec.get('base') if spec else None, row['packId'])

def with_icon(row):
    if _previews is None or row.get('icon'):
        return row
    icon = _previews.pack_icon(row['id'])
    if icon:
        return dict(row, icon='/pack-preview/'+row['id']+'?v='+icon.name[-69:-5])
    return row

def actor(ident):
    row=entries[ident]
    meta=row["jp42"]
    counts=Counter(x["name"] for x in meta["clips"])
    clips=[dict(index=i,sourceIndex=i,sourceKey="main",kind="embedded",ready=True,
                duplicate=counts[x["name"]]>1,name=x["name"],label=x["label"],labelZh=x["label"],
                duration=x["duration"],jp42Id=x["id"],fieldExtra=bool(x.get("extra51"))) for i,x in enumerate(meta["clips"])]
    if ident in _readers:size=row['bytes']
    else:
        with gate: size=len(model(ident))
    return dict(with_icon(row),clips=clips,url=url(row),bytes=size)

def actors(full=False):
    return [actor(k) if full else with_icon(x) for k,x in entries.items()]

def gallery():
    return [dict(with_icon(x),id="r11:"+k,library=True,url=url(x),
                 motionText={c["name"]:{"labelZh":c["label"]} for c in x["jp42"]["clips"]})
            for k,x in entries.items()]

def handle(handler,route):
    if route.startswith('/pack-preview/'):
        ident=route.removeprefix('/pack-preview/')
        image=_previews.pack_icon(ident) if _previews and ident in entries else None
        if image:
            handler.reply(image.read_bytes(),'image/webp')
        else:
            handler.cafe_json(404,{'error':'缩略图已失效，请刷新素材库'})
        return True
    if route=='/api/packs':
        handler.cafe_json(200,pack_status())
        return True
    if route in ('/api/field-show51','/api/field-show52','/api/field-show56','/api/field-show59'):
        try:
            name,digest,count=(
                ('关卡四人.json','08e645afb6ad409ae318462309547fae33a1cb38a103f581682777575cc6e033',4)
                if route.endswith('59') else
                ('关卡同场.json','bfdc5336ba2ef3361ff3532b4df55bc1212628c6034399c4d702eeae98c38da4',4)
                if route.endswith('56') else
                ('持枪与收枪.json','6bd7e91b928591bed9c5406bc6f089923df86553347af53b6c0807b0971f00ac',4)
                if route.endswith('52') else
                ('关卡五位.json','b56232842aa5b91f3c9c877fc8b02d19175cc32f2ba87e1a6aacf8706f9ec527',5))
            raw=checked(MODULE/'示例'/name,digest)
            scene=json.loads(raw)
            if len(scene['objects'])!=count:raise ValueError('示例对象数量不符')
            for x in scene['objects']:
                meta=(originals if route.endswith('59') else overlays)[x['asset']['id']]['jp42']
                saved=x['asset']['jp42']
                if (any(saved[k]!=meta[k] for k in ('key','group','revision')) or not 0<=x['clip']<len(meta['clips'])
                        or meta['clips'][x['clip']]['id']!=saved['clipId']):
                    raise ValueError('试装版本不符')
            handler.cafe_json(200,scene)
        except (KeyError,OSError,ValueError):
            handler.cafe_json(409,{'error':'未装入对应版本的关卡小队'})
        return True
    if route.startswith('/portraits46/'):
        ident=route.removeprefix('/portraits46/').removesuffix('.webp')
        icon=images.get(ident)
        if ident in entries and icon and icon.resolve()==icon and icon.is_file():
            handler.reply(icon.read_bytes(),'image/webp')
        else:handler.cafe_json(404,{'error':'未找到试装缩略图'})
        return True
    if route.startswith("/portraits44/"):
        name=route.removeprefix("/portraits44/")
        if name.endswith(".png") and name[:-4] in entries:
            icon=icon_path(name[:-4])
            if icon.resolve()==icon and icon.is_file():
                handler.reply(icon.read_bytes(),"image/png")
                return True
        handler.cafe_json(404,{"error":"无此预览图"})
        return True
    if route=="/api/jp42":
        handler.cafe_json(200,dict(label="0.4.1-rc.1",actors=len(entries),clips=sum(len(x["jp42"]["clips"]) for x in entries.values()),
            groups=list(dict.fromkeys(x["jp42"]["group"]for x in entries.values())),errors=errors,module=status66()))
        return True
    if not (route.startswith(("/models/jp42_","/stage-models/jp42_","/api/studio-actor/jp42_","/api/r12-motion/jp42_"))
            or route.rsplit('/',1)[0] in ('/models','/stage-models','/api/studio-actor','/api/r12-motion') and route.rsplit('/',1)[-1] in overlays):
        return False
    ident=route.rsplit("/",1)[1]
    if ident not in entries:
        handler.cafe_json(404,{"error":"试装造型不可用，请检查增量包。"})
        return True
    try:
        if route.startswith("/api/"):
            row=actor(ident)
            handler.cafe_json(200,row if route.startswith("/api/studio-") else {"clips":row["clips"]})
        else:
            with gate: raw=model(ident)
            handler.reply(raw,"model/gltf-binary")
    except (BrokenPipeError,ConnectionResetError):pass
    except Exception as e:
        print("JP42",ident,type(e).__name__,str(e)[:120],flush=True)
        handler.cafe_json(409,{"error":"增量模型校验失败，请检查来源和修订号。"})
    return True
