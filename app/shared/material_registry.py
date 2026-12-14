"""Portable material registry access. Everything resolves below selected material roots."""
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
import runpy
from threading import Lock
from time import monotonic
from urllib.parse import quote, unquote

LIBRARY=runpy.run_path(str(Path(__file__).resolve().parent.parent/"library_paths.py"))

MATERIAL_PREFIX='/material-assets/'
PREVIEW_PREFIX='/material-previews/'

# The material definitions are rebuilt for every request in the room server.
# Reuse them briefly so a cold page load does not pay the disk walk per module.
CACHE_TTL=10.0

# The room server answers requests on several threads, so the per-performance
# cache is read and written under one module lock.
_CACHE_LOCK=Lock()

def _stat_stamp(performance,relatives):
    """规格串可以写旧名；按根归一成磁盘实际名后再 stat，否则改名后恒为 (0,0)。"""
    rows=[]
    for root in performance.roots():
        for relative in relatives:
            relative=LIBRARY["map_relative"](root,relative)
            try:
                stat=(root/relative).stat()
                rows.append((str(root),relative,stat.st_mtime_ns,stat.st_size))
            except OSError:
                rows.append((str(root),relative,0,0))
    return tuple(rows)

def _remember(performance,name,relatives,build):
    cache=getattr(performance,'_material_cache',{})
    stamp=_stat_stamp(performance,relatives)
    with _CACHE_LOCK:
        entry=cache.get(name)
        if entry and entry[0]==stamp and monotonic()-entry[1]<CACHE_TTL:
            return entry[2]
    value=build()
    with _CACHE_LOCK:
        cache[name]=(stamp,monotonic(),value)
        performance._material_cache=cache
    return value

def pinned_file(performance, root, spec):
    if isinstance(spec,str): spec={'path':spec}
    if not isinstance(spec,dict):return None
    path=performance.file(root,spec.get('path',''))
    if not path:return None
    expected=spec.get('sha256')
    if expected:
        stat=path.stat();key=(path,stat.st_size,stat.st_mtime_ns,expected)
        cache=getattr(performance,'_material_hashes',{})
        if key not in cache:
            with path.open('rb') as stream:
                import hashlib
                cache[key]=hashlib.file_digest(stream,'sha256').hexdigest()==expected
            performance._material_hashes=cache
        if not cache[key]:return None
    return path

def _native_room(performance):
    groups,files={},{}
    for root in performance.roots():
        data=performance.definition(root,LIBRARY["rel"](root,"performance","索引","原生入房互动.json"))
        routes=data.get('routeAssets',{})
        checks=data.get('assetChecksums',{})
        for ident,source in data.get('definitions',{}).items():
            if not isinstance(source,dict) or source.get('id')!=ident:continue
            row=deepcopy(source)
            needed=[row.get('furniture'),*(v.get('url') for v in row.get('pairedRoles',{}).values()),*(v.get('url') for v in row.get('props',[]))]
            resolved={url:pinned_file(performance,root,{'path':routes.get(url,''),'sha256':checks.get(url)}) for url in needed}
            if not row.get('pairedRoles') or not all(resolved.values()):continue
            row.update(previewOnly=False,allowRetarget=False)
            groups[ident]=row;files.update(resolved)
    return groups,files

def native_room(performance):
    return _remember(performance,'native_room',('演出库/索引/原生入房互动.json',),
                     lambda: _native_room(performance))

def _victory_routes(performance):
    files={}
    for root in performance.roots():
        for route,spec in performance.definition(root,LIBRARY["rel"](root,"performance","索引","联合胜利资源.json")).get('routeAssets',{}).items():
            if isinstance(route,str) and route.startswith(('/interaction/victory/clips/','/models/')):
                if path:=pinned_file(performance,root,spec):files[route]=path
    return files

def victory_routes(performance):
    return _remember(performance,'victory_routes',('演出库/索引/联合胜利资源.json',),
                     lambda: _victory_routes(performance))

def _preview_records(performance):
    rows={}
    for root in performance.roots():
        for row in performance.definition(root,LIBRARY["rel"](root,"performance","索引","演出预览图.json")).get('items',[]):
            if isinstance(row,dict) and (path:=pinned_file(performance,root,row)):
                rows[(row.get('kind'),str(row.get('key')))]=(row,path)
    return rows

def preview_records(performance):
    return _remember(performance,'preview_records',('演出库/索引/演出预览图.json',),
                     lambda: _preview_records(performance))

def preview_url(performance,kind,key):
    item=preview_records(performance).get((kind,str(key)))
    return PREVIEW_PREFIX+quote(item[0]['file']) if item else None

def preview_file(performance,route):
    if not route.startswith(PREVIEW_PREFIX):return None
    name=unquote(route[len(PREVIEW_PREFIX):])
    return next((path for row,path in preview_records(performance).values() if row.get('file')==name),None)

def decorate(performance,payload):
    value=deepcopy(payload);records=preview_records(performance)
    furniture={key:PREVIEW_PREFIX+quote(row['file']) for (kind,key),(row,_) in records.items() if kind=='furniture'}
    victory={key:PREVIEW_PREFIX+quote(row['file']) for (kind,key),(row,_) in records.items() if kind=='victory'}
    def visit(node):
        if isinstance(node,list):
            for item in node:visit(item)
        elif isinstance(node,dict):
            ident=str(node.get('sourceId',node.get('furnitureId',node.get('id','')))).removeprefix('cafe-').removeprefix('native-group-')
            image=furniture.get(ident)
            if image:node.update(previewImage=image,previewUrl=image)
            if isinstance(node.get('groups'),dict):
                for key,group in node['groups'].items():
                    if key in victory:group.update(previewImage=victory[key],previewUrl=victory[key])
            for item in node.values():visit(item)
    visit(value);return value

def _appearance(performance):
    """Merge material styles/decor while translating portable paths to local routes."""
    content={};files={}
    for root in performance.roots():
        raw=performance.definition(root,LIBRARY["rel"](root,"furniture","索引","咖啡厅内容.json"))
        if raw:
            raw=deepcopy(raw)
            def translate(value):
                if isinstance(value,list):return [translate(v) for v in value]
                if isinstance(value,dict):return {k:translate(v) for k,v in value.items()}
                if isinstance(value,str) and value.startswith('/candidate-assets/'):
                    relative=LIBRARY["rel"](root,"furniture","assets",value.removeprefix('/candidate-assets/'))
                    if path:=performance.file(root,relative):
                        url=MATERIAL_PREFIX+quote(relative,safe='/');files[url]=path;return url
                return value
            content=translate(raw)
        scene=performance.definition(root,LIBRARY["rel"](root,"scene","索引","场景外观.json"))
        if scene:
            styles=deepcopy(scene.get('styles',{}))
            for rows in styles.values():
                for row in rows:
                    for key,relative in list(row.get('parts',{}).items()):
                        if path:=performance.file(root,relative):
                            url=MATERIAL_PREFIX+quote(relative,safe='/');files[url]=path;row['parts'][key]=url
                    if relative:=row.get('image'):
                        if path:=performance.file(root,relative):
                            url=MATERIAL_PREFIX+quote(relative,safe='/');files[url]=path;row['image']=url
            content['styles']=styles
    return content,files

def appearance(performance):
    return _remember(performance,'appearance',
                     ('家具库/索引/咖啡厅内容.json','场景库/索引/场景外观.json'),
                     lambda: _appearance(performance))

def _legacy_catalog(performance):
    result={"actors":[],"scenes":[]}
    for root in performance.roots():
        row=performance.definition(root,LIBRARY["rel"](root,"performance","旧单席样本","catalog.json"))
        if row:result=deepcopy(row)
    return result

def legacy_catalog(performance):
    # The room server extends the returned scenes, so hand every caller its own copy.
    catalog=deepcopy(_remember(performance,'legacy_catalog',('演出库/旧单席样本/catalog.json',),
                               lambda: _legacy_catalog(performance)))
    # Older desk packs can list an optional particle pair that was never shipped.
    # Check the live routes after copying, so a refreshed pack restores effects.
    for scene in catalog.get('scenes', ()):
        fx=scene.get('particles')
        if scene.get('id')=='desk' and isinstance(fx,dict):
            if not all(legacy_file(performance,fx.get(key)) for key in ('sprites','emitters')):
                scene.pop('particles')
    return catalog

def legacy_file(performance,route):
    if not isinstance(route,str) or route.count('/')!=1:return None
    allowed={"/catalog.json","/desk.glb","/bench.glb","/shiroko.glb","/shiroko-halo.glb",
             "/CH0181.glb","/CH0181_halo.glb","/CH0193.glb","/CH0193_halo.glb",
             "/effects-sprites.glb","/effects-emitters.json","/desk-events.json","/timeline.json",
             "/bench-motion.json","/shiroko-halo-source.json"}
    if route not in allowed:return None
    for root in reversed(performance.roots()):
        if path:=performance.file(root,LIBRARY["rel"](root,"performance","旧单席样本")+route):return path
    return None

def material_asset(performance,route):
    if route!="/catalog.json" and (path:=legacy_file(performance,route)):return path
    if route.startswith('/interaction/native-group/'):
        return native_room(performance)[1].get(route)
    if route.startswith('/interaction/victory/clips/'):
        return victory_routes(performance).get(route)
    if route.startswith(PREVIEW_PREFIX):return preview_file(performance,route)
    if route.startswith(MATERIAL_PREFIX):return appearance(performance)[1].get(route)
    # The two room models retain original app fallbacks until external data exists.
    tails={'/room.glb':'room.glb','/room20.glb':'room-20x20.glb'}
    if route in tails:
        for root in reversed(performance.roots()):
            if path:=performance.file(root,LIBRARY["rel"](root,"scene","房间模块",tails[route])):return path
    return None
