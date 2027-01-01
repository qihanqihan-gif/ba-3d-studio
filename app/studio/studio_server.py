"""在本机预览自包含 GLB。将角色放入本目录的角色库，再从浏览器刷新。"""
import argparse
from collections import Counter, defaultdict
import hashlib
from http.server import BaseHTTPRequestHandler
import json
import math
import os
from pathlib import Path
import re
import runpy
import shutil
import struct
import threading
from tempfile import NamedTemporaryFile
from urllib.parse import unquote, urlsplit
import webbrowser

HERE = Path(__file__).resolve().parent
APP_ROOT = HERE.parent
import gateway95 as gateway91
JP42 = runpy.run_path(str(APP_ROOT / "shared/increment42.py"))
PROJECT = APP_ROOT

_PATHS = runpy.run_path(str(APP_ROOT / "paths.py"))
_LIBRARY = runpy.run_path(str(APP_ROOT / "library_paths.py"))
_PORTS = runpy.run_path(str(APP_ROOT / "cafe/ports.py"))
ThreadingHTTPServer = _PORTS["LocalServer"]
_asset_category = _PATHS["asset_category"]
ASSET_LIBRARY_PATH = APP_ROOT / "asset_library.py"
ASSET_PREVIEW_PATH = APP_ROOT / "asset_preview.py"
ASSET_LIBRARY = runpy.run_path(str(ASSET_LIBRARY_PATH))
SAVED65 = runpy.run_path(str(APP_ROOT / "shelf63.py"))["Shelf"](_PATHS["user_root"]())


def preview96(key):
    if not re.fullmatch('[a-f0-9]{64}',key):
        raise ValueError('无效预览')
    item = gateway91.recover(key)
    path = gateway91.asset(key)
    if not item or not path:
        raise ValueError('请重新预览。')
    blob = path.read_bytes()
    if len(blob) != item['bytes'] or hashlib.sha256(blob).hexdigest() != key:
        raise ValueError('预览内容已变化')
    return item, path, blob

def saved65_identity(item):
    return dict(id="saved-"+item["sha256"], label=item["name"], sourceName=item["name"],
                sourceKind="assembled", primaryClass="assembled", sourceLabel="我的人物",
                aliases=["我的人物"], userOwned=True, archived=False, contentSha256=item["sha256"], assemblyH91=item["head"], assemblyB91=item["body"])

ASSET_PREVIEWS = runpy.run_path(str(ASSET_PREVIEW_PATH))["AssetPreview"](
    ASSET_LIBRARY, _PATHS["user_root"]() / "thumbnails", bundled=HERE / "samples")
JP42["bind_previews"](ASSET_PREVIEWS)


PERFORMANCES = runpy.run_path(str(APP_ROOT / "shared/performances.py"))["Performances"](ASSET_LIBRARY, APP_ROOT)
CatalogCache = runpy.run_path(str(APP_ROOT / "shared/catalog_cache.py"))["CatalogCache"]


def catalog_dependencies(directories=(), *, use_assets=True):
    user = _PATHS["user_root"]()
    files = [user / "asset-sources.json", user / "performance-sources.json", *ASSET_PREVIEWS._folders(),
             APP_ROOT / "cafe/furniture-catalog.json", APP_ROOT / "cafe/furniture-labels.json"]
    trees = [*directories, APP_ROOT / "cafe/performances", APP_ROOT / "cafe/victory",
             *PERFORMANCES.seat_roots(_asset_category("furniture"))]
    if use_assets:
        # Queue invalidation for additions and for files that disappear or change
        # in place. The shelf enumerates only its own validated metadata.
        files.append(SAVED65.root)
        try:
            for directory in SAVED65.checked(SAVED65.root).iterdir():
                if re.fullmatch("[a-f0-9]{64}", directory.name) and directory.resolve()==directory:
                    files.extend((directory/"actor.json", directory/"actor.glb"))
        except (OSError, ValueError, RuntimeError):
            pass
        # Record the folder for new/deleted entries and only the direct
        # files for in-place updates. Do not walk saves, assembled or caches.
        files.append(user)
        for path in ASSET_LIBRARY["direct_files"]():
            files.extend((path, path.with_suffix(".png"), path.with_suffix(".webp")))
        for root in ASSET_LIBRARY["roots"](include_imports=True):
            if root == ASSET_LIBRARY["USER_IMPORT_ROOT"]:
                trees.extend(root / name for name in ("角色", "家具", "场景"))
                continue
            files.append(root)
            # 只跟踪会影响模型目录的模块，语音库 6233 个文件不进时间戳树。
            trees.extend(root / name for name in (
                *_LIBRARY["module_names"]("role"),
                *_LIBRARY["module_names"]("furniture"),
                *_LIBRARY["module_names"]("scene"),
                *_LIBRARY["module_names"]("performance"),
                "索引"))
        config = ASSET_LIBRARY["read_json"](user / "performance-sources.json", {})
        if isinstance(config, dict):
            for key in ("teaRoot", "furniturePreviewRoot", "furniturePreviewOverrideRoot"):
                raw = config.get(key)
                if isinstance(raw, str) and (path := Path(raw)).is_absolute() and path.parent != path:
                    trees.append(path)
    return files, trees

SHARED_UI = ("field-walk.js", "fitting-stage.js", "fitting-live.js", "fitting-drive.js", "fitting-face.js", "tone-adapter.js", "face58.js", "local-binding.js", "asset-picker.js", "camera-input.js", "stage-transform.js", "motion-labels.js", "halo-material.js", "studio-version.js", "load-progress.js", "motion-events.js", "preview43.js")

ARCHIVE = APP_ROOT / "archive"
MOTION_PACK_FILE = HERE / "motion_pack" / "motion_pack.py"
MOTION_PACK = runpy.run_path(str(MOTION_PACK_FILE)) if MOTION_PACK_FILE.is_file() else {}
VEHICLE_MANIFEST = HERE / "catalog" / "vehicle-materials.json"
VEHICLE_TEXTURES = json.loads(VEHICLE_MANIFEST.read_text(encoding="utf-8")) if VEHICLE_MANIFEST.is_file() else {}
try:
    R09_PREVIEW = runpy.run_path(str(APP_ROOT / "shared" / "seat_preview.py"))
except (FileNotFoundError, OSError):
    R09_PREVIEW = {}
R09_HANDLER = R09_PREVIEW.get("Handler", BaseHTTPRequestHandler)
VENDOR_VIEWER = APP_ROOT / "vendor" / "model-viewer.min.js"
STATIC = {"/interaction/vehicle": APP_ROOT / "cafe" / "performances" / "racing" / "vehicle.html",
          "/studio-export.js": HERE / "studio-export.js",
          "/studio-export-extras.js": HERE / "studio-export-extras.js",
          "/skirt-reference77.js": HERE / "skirt-reference77.js",
          "/studio-voices.js": HERE / "studio-voices.js",
          "/camera-joystick.js": HERE / "camera-joystick.js",
          "/voice-cues.js": APP_ROOT / "shared" / "voice-cues.js",
          "/stage-export.js": APP_ROOT / "shared" / "stage-export.js",
          "/stage-appearance.js": APP_ROOT / "shared" / "stage-appearance.js",
          "/global-settings.js": APP_ROOT / "shared" / "global-settings.js",
          "/bone-borrow.js": APP_ROOT / "shared" / "bone-borrow.js",
          "/viewport-resize.js": APP_ROOT / "shared" / "viewport-resize.js",
          "/stage-lighting.js": APP_ROOT / "shared" / "stage-lighting.js",
          "/cafe": HERE / "cafe.html", "/cafe/": HERE / "cafe.html",
          "/cafe.css": HERE / "cafe.css", "/cafe-room.js": HERE / "cafe-room.js",
          "/cafe-controls.js": HERE / "cafe-controls.js", "/cafe-group.js": HERE / "cafe-group.js",
          "/cafe-placement.js": HERE / "cafe-placement.js", "/cafe-floor-map.js": HERE / "cafe-floor-map.js",
          "/seat-model.js": HERE / "seat-model.js", "/effects.js": HERE / "effects.js",
          "/seat-contact.js": HERE / "seat-contact.js",
          "/seat-pose-skirt.js": HERE / "seat_rig" / "skirt" / "pose-skirt.js",
          "/cafe-interior.glb": APP_ROOT / "cafe" / "rooms" / "room.glb",
          "/vehicle-view.js": HERE / "vehicle-view.js",
          "/vehicle.js": APP_ROOT / "cafe" / "performances" / "racing" / "vehicle.js",
          "/": HERE / "index.html", "/ui.js": HERE / "ui.js", "/style.css": HERE / "style.css",
          "/carry104.js": HERE / "carry104.js", "/attachments.js": HERE / "attachments.js", "/props.js": HERE / "props.js", "/wrist61.js": HERE / "wrist61.js",
          "/face.js": HERE / "face.js", "/toon.js": HERE / "toon.js", "/toon-presets.js": HERE / "toon-presets.js",
          "/gallery.js": HERE / "gallery.js", "/gallery.css": HERE / "gallery.css",
          "/studio-gallery.js": HERE / "studio-gallery.js",
          **{f"/{name}.js": HERE / f"{name}.js" for name in
             ("interactions", "desk-stage", "tea-stage", "seat-actor", "seat-face", "seat-library", "seat-surface", "seat-cloth", "seat-timeline", "seat-particles", "seat-furniture", "seat-grounding", "seat-exit-contact", "actor-cues", "grip-surfaces", "grip-contact", "wheel-surface", "wheel-contact")},
          "/seat-hand-runtime.js": HERE / "seat-hand-runtime.js",
          **{f"/{name}.mjs": HERE / "seat_rig" / "seat_contact" / f"{name}.mjs"
             for name in ("hand-support", "hand-reach")},
          "/engine.js": HERE / "engine.js", "/motion-labels.js": HERE / "motion-labels.js", "/vendor/model-viewer.js":
          VENDOR_VIEWER}
REHEARSAL_ASSETS = APP_ROOT / "cafe"
VICTORY_ASSETS = REHEARSAL_ASSETS / "victory"
VICTORY_CLIP_PREFIX = "/interaction/victory/clips/"
STATIC["/studio-ensemble.js"] = HERE / "studio-ensemble.js"
STATIC.update({"/shared/" + name: (HERE if name == "motion-labels.js" else APP_ROOT / "shared") / name
               for name in SHARED_UI})
STATIC["/motion-effects.js"] = APP_ROOT / "shared/motion-effects.js"
STATIC["/interaction/victory/groups.json"] = VICTORY_ASSETS / "groups.json"
EX_SAMPLE = REHEARSAL_ASSETS / "performances" / "ex"
EX_BROKER_LOCK = threading.Lock()
SHARED_UI += ("scene-gallery.js","look-capabilities69.js","pair91.js")
STATIC["/shared/pair91.js"] = APP_ROOT / "shared/pair91.js"
STATIC["/shared/look-capabilities69.js"] = APP_ROOT / "shared/look-capabilities69.js"
_CAPABILITY69 = runpy.run_path(str(APP_ROOT / 'capabilities69.py'))['capabilities']
STATIC["/shared/scene-gallery.js"] = APP_ROOT / "shared/scene-gallery.js"
STATIC["/fitting-stage.css"] = APP_ROOT / "shared/fitting-stage.css"
_WARDROBE = HERE / 'wardrobe'
STATIC['/catalog'] = _WARDROBE/'catalog.json'
STATIC['/wardrobe/local-motion70.mjs'] = _WARDROBE/'local-motion70.mjs'
for _name in ('studio62.js','studio62.css','drive.js','flow.js','trial.js','neck.js','guard.js',
              'tone65.js','tone65_v2.js','tone103.js','contract74.js','seeds62.json','curves.json','look.js','player69.js'):
    STATIC['/'+_name] = _WARDROBE/_name
for _name in ('three.module.js','three.core.js','vendor/GLTFLoader.js','utils/BufferGeometryUtils.js'):
    STATIC['/'+_name] = APP_ROOT/'cafe/performances/racing/vendor'/Path(_name).name
for _name in ('fitting.html','fitting.js','fitting-data.js','fitting-parts.js','fitting-neck.js',
              'fitting-runtime.js','fitting-height.js'):
    STATIC['/expanded/'+_name] = HERE/'expanded'/_name
for filename in ("fitting-runtime.js", "fitting.html", "fitting.js", "fitting-data.js", "fitting-parts.js", "fitting-neck.js", "fitting-ring-axis.js", "fitting-height.js", "fitting.css"):
    STATIC["/" + filename] = HERE / filename
STATIC["/studio/ex/"] = EX_SAMPLE / "index.html"
STATIC.update({"/studio/ex/" + name: EX_SAMPLE / name for name in
               ("player.js", "ex-connection.js", "catalog.json")})
# The player and the portable recipe both use the same registered sample files.
ex_catalog = EX_SAMPLE / "catalog.json"
if ex_catalog.is_file():
    for sample in json.loads(ex_catalog.read_text(encoding="utf-8"))["samples"]:
        for filename in (sample["scene"], sample["camera"], *sample.get("assets", [])):
            if not re.fullmatch(r"(?:[\w-]+/)*[\w-]+\.(?:json|glb)", filename):
                raise ValueError(f"EX 演出文件路径无效：{filename}")
            STATIC["/studio/ex/" + filename] = EX_SAMPLE / filename
STATIC.update({"/studio/ex/vendor/" + url: REHEARSAL_ASSETS / "performances" / "racing" / "vendor" / Path(url).name for url in
               ("three.module.js", "three.core.js", "controls/OrbitControls.js", "loaders/GLTFLoader.js",
                "utils/BufferGeometryUtils.js")})
MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".glb": "model/gltf-binary",
        ".json":"application/json; charset=utf-8", ".png":"image/png", ".webp":"image/webp"}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def capped_model_viewer(content):
    """Keep model-viewer's CSS-space camera and picking; cap its draw buffer."""
    # Optional bridge for the exact bundled viewer. Expose the existing
    # constructors, never install a second renderer or Three in this window.
    # On a vendor upgrade only live fitting should become unavailable.
    # Git archives use LF and a Windows checkout may use CRLF. Pin the same source in both.
    if hashlib.sha256(content.replace(b'\r\n',b'\n')).hexdigest() == '140233fbf767b3e2d0269813c8013ada4e59803d5ccbdc07ce399ab50264f1be':
        content = content.replace(b'e.ModelViewerElement=XE,',
            b'e.Fitting=Object.freeze({Vector3:wi,Group:qr,Matrix3:ei,Matrix4:nn,BufferGeometry:fr,'
            b'BufferAttribute:ar,MeshBasicMaterial:Zn,MeshStandardMaterial:sa,Mesh:Tr,DoubleSide:2,'
            b'GLTFLoader:gu}),e.ModelViewerElement=XE,',1)
    replacements = (
        (b"this.dpr=window.devicePixelRatio", b"this.dpr=ani002StageDpr()"),
        (b"updateRendererSize(){var e;const t=window.devicePixelRatio",
         b"updateRendererSize(){var e;const t=ani002StageDpr()"),
        (b"const i=window.devicePixelRatio;this.externalRenderer.resize(",
         b"const i=ani002StageDpr();this.externalRenderer.resize("),
        (b'?"No meta viewport tag":""', b'?"DPR limit":""'),
    )
    for original, replacement in replacements:
        if content.count(original) != 1:
            raise ValueError("model-viewer renderer source changed")
        content = content.replace(original, replacement)
    return (b'const ani002StageTouch=matchMedia("(pointer:coarse)");'
            b'const ani002StageDpr=()=>Math.min(window.devicePixelRatio,ani002StageTouch.matches||document.documentElement.hasAttribute("data-stage-low-render")?1.5:2);\n'
            + content)


def victory_clip_path(route):
    return PERFORMANCES.victory_clip(route)


def single_seats():
    return PERFORMANCES.seats(_asset_category("furniture"))


def seat_background():
    binary = struct.pack("<9f", -0.6, 0, -0.4, 0.6, 0, -0.4, 0, 1.25, 0.4)
    doc = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}],
           "nodes": [{"mesh": 0}], "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "material": 0}]}],
           "materials": [{"alphaMode": "BLEND", "pbrMetallicRoughness": {"baseColorFactor": [0, 0, 0, 0]}}],
           "buffers": [{"byteLength": len(binary)}], "bufferViews": [{"buffer": 0, "byteLength": len(binary)}],
           "accessors": [{"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3",
                          "min": [-0.6, 0, -0.4], "max": [0.6, 1.25, 0.4]}]}
    header = json.dumps(doc, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    return (struct.pack("<4sII", b"glTF", 2, 28 + len(header) + len(binary))
            + struct.pack("<I4s", len(header), b"JSON") + header
            + struct.pack("<I4s", len(binary), b"BIN\0") + binary)


def studio_furniture(catalog, archived, origin):
    installed = {a["id"]: a for a in catalog["actors"] if a.get("available", a.get("ready"))}
    registered = single_seats()
    seat_file = PERFORMANCES.seat_resolver(_asset_category("furniture"))
    seat_actors = {a["id"]: a for a in registered["seatActors"] if seat_file(a.get("url"))}
    drivers = {d["id"]: d["model"] for d in registered["drivers"]}
    furniture_labels = studio_furniture_names()
    matches = defaultdict(list)
    choices = []
    for scene in registered["scenes"]:
        owner_key = scene["defaultActor"]
        owner_id = owner_key.removeprefix("r11:")
        owner = installed.get(owner_id) or seat_actors.get(owner_key)
        timeline = seat_file(scene.get("timeline"))
        files = [scene["furniture"], drivers.get(scene["donor"]), scene.get("timeline")]
        files.extend(scene[key] for key in ("idleTimeline", "handSupport", "exitContact") if scene.get(key))
        if scene.get("sidecar"):
            files.append(scene["sidecar"]["url"])
        if scene.get("particles"):
            files.extend(scene["particles"][key] for key in ("sprites", "emitters", "idleWindows", "interactionWindows")
                         if scene["particles"].get(key))
        if not owner or not timeline or not all(map(seat_file, files)):
            continue
        prefab = scene.get("communityFurniture", Path(scene["furniture"]).stem).casefold()
        label = furniture_labels.get(prefab) or scene["name"]
        owner_name = owner.get("label") or owner.get("name") or scene.get("studentLabel")
        entry = {"id": scene["id"], "name": label, "defaultActor": owner_key, "owner": owner_name,
                 "memberId": owner_id, "sourceKey": scene.get("communityInteraction", scene["id"]),
                 "prefab": prefab}
        if owner.get("icon"):
            entry["icon"] = owner["icon"]
        choices.append(entry)
        declared = {clip["name"]: clip for clip in scene["archiveClips"]}
        for segment in read_json(timeline).get("actor", []):
            match = {**entry, "start": segment["start"], "duration": segment["duration"],
                     "clipIn": segment.get("clipIn", 0), "speed": segment.get("speed", 1),
                     "declared": declared, "type": "single"}
            matches[owner_id, segment["clip"].casefold()].append(match)
            for link in declared.values():
                if link.get("clip") == segment["clip"] and link.get("archiveSource"):
                    matches[owner_id, link["archiveSource"].casefold()].append({**match, "alias": link["name"]})
    if R09_PREVIEW:
        for owner, source, ident, seat, label in (
            ("Aj5e1umXFG0vrkh1", "Shiroko_Original_Cafe_my_abydosclassroom_01_desk_05_01", "desk", None, "白子课桌"),
            ("gJF9iWrGv571hLWp", "CH0069_my_event15_teapartytable", "tea", 0, "三人茶会"),
            ("BWeY6QDqG8wxk--F", "my_event15_teapartytable_CH0070", "tea", 1, "三人茶会"),
            ("YjkxVwxBu56-wdnN", "my_event15_teapartytable_Nagisa", "tea", 2, "三人茶会"),
        ):
            if owner in installed:
                matches[owner, source.casefold()].append({"id": ident, "name": label, "seat": seat, "type": "fixed"})
    if origin:
        studio_native_furniture(matches, installed, origin)
    bindings = {}
    for owner_id in installed.keys() & archived.keys():
        rows = []
        for clip in archived[owner_id]["clips"]:
            if clip["kind"] != "cafe":
                continue
            candidates = matches[owner_id, clip["sourceName"].casefold()]
            match, note = select_furniture_clip(candidates, clip)
            row = {"name": clip["name"], "sourceName": clip["sourceName"]}
            if isinstance(match, list):
                row["choices"] = match
            elif match:
                row["scene"] = match
            else:
                row["note"] = note
            rows.append(row)
        if rows:
            bindings[owner_id] = rows
    return choices, bindings


def studio_seat_file(url):
    return PERFORMANCES.seat_file(_asset_category("furniture"), url)


def studio_furniture_names():
    mounted = PERFORMANCES.furniture_labels()
    table = REHEARSAL_ASSETS / "furniture-catalog.json"
    translated = REHEARSAL_ASSETS / "furniture-labels.json"
    if not table.is_file() or not translated.is_file():
        return mounted
    locale = read_json(translated)
    translated_names = {Path(row["prefab"]).name.casefold(): (locale["names"].get(str(row["id"])) or row["name"])
                        for row in read_json(table) + locale.get("supplementRows", []) if row.get("prefab")}
    return {**mounted, **translated_names}


def native_furniture_groups():
    for folder in sorted((REHEARSAL_ASSETS / "performances").glob("native*")):
        if not re.fullmatch(r"native(?:[_-]\d{2,})?", folder.name):
            continue
        manifest = folder / "manifest.json"
        if not manifest.is_file():
            continue
        for key, group in read_json(manifest).items():
            files = [group["device"], *(role["file"] for role in group["pairedRoles"].values()),
                     *(prop["file"] for prop in group.get("props", []))]
            if all(re.fullmatch(r"[a-z0-9_-]+\.glb", file) and (folder / file).is_file() for file in files):
                yield folder, {**group, "sourceId": int(group.get("sourceId", key))}, files


def studio_native_furniture(matches, installed, origin):
    for _, group, _ in native_furniture_groups():
        roles = group["pairedRoles"]
        if any(role["model"].removeprefix("r11:") not in installed for role in roles.values()):
            continue
        for seat, role in roles.items():
            for segment in role["segments"]:
                owner_id = role["model"].removeprefix("r11:")
                matches[owner_id, segment["clip"].casefold()].append({
                    "id": group["id"], "name": group["name"], "type": "native", "seat": seat,
                    "owner": role["label"], "href": f'{origin}/interaction/furniture-group/?group={group["id"]}',
                    "start": segment["start"], "duration": segment["duration"],
                    "clipIn": segment["clipIn"], "speed": segment["timeScale"],
                })


def select_furniture_clip(candidates, clip):
    for entry in candidates:
        if entry["type"] == "fixed":
            return entry, None
    valid, declared = [], []
    for row in candidates:
        if row.get("alias", clip["name"]) != clip["name"]:
            continue
        link = row.get("declared", {}).get(clip["name"])
        pinned = link and abs(link["time"] - row["start"]) <= .001
        matched_duration = abs(row["duration"] * row["speed"] - clip["duration"]) <= .05 and abs(row["clipIn"]) <= .05
        verified_window = pinned and "archiveDuration" in link and abs(link["archiveDuration"] - clip["duration"]) <= .001
        if matched_duration or verified_window:
            entry = {**row, "sourceWindow": bool(verified_window and not matched_duration)}
            valid.append(entry)
            if pinned:
                declared.append(entry)
    if not valid:
        return None, "原片时长与场景轨道有差异" if candidates else "尚未接入对应场景"
    verified = declared or valid
    # Repeated instances of the same full source clip open at the first occurrence.
    distinct = {}
    for row in sorted(verified, key=lambda entry: entry["start"]):
        key = row["id"], row.get("seat")
        distinct.setdefault(key, {name: row[name] for name in
            ("id", "name", "owner", "type", "seat", "href", "start", "sourceWindow") if name in row})
    entries = list(distinct.values())
    return (entries[0] if len(entries) == 1 else entries), None


def checked_cafe_layout(value):
    if not isinstance(value, dict) or type(value.get("version")) is not int or value["version"] != 1:
        raise ValueError("无法识别这个咖啡厅组合版本")
    groups = value.get("groups")
    allowed = {"desk", "beanbagwhite", *(row["id"] for row in single_seats()["scenes"] if not row.get("previewOnly"))}
    if not isinstance(groups, list) or not 2 <= len(groups) <= len(allowed):
        raise ValueError("组合席位数量无效")
    by_scene = {}
    for row in groups:
        if not isinstance(row, dict) or not isinstance(row.get("scene"), str) or row["scene"] not in allowed:
            raise ValueError("未知的家具席位")
        actor = row.get("actor")
        if not isinstance(actor, str) or not re.fullmatch(r"r11:[\w~-]{1,100}", actor):
            raise ValueError("演员编号无效")
        entry = {"scene": row["scene"], "actor": actor}
        for key, limit in (("x", 2), ("z", 1.25), ("yaw", 180)):
            n = row.get(key)
            if type(n) not in (int, float) or not -limit <= n <= limit:
                raise ValueError("家具位置或朝向超出房间范围")
            entry[key] = n
        by_scene[row["scene"]] = entry
    if len(by_scene) != len(groups):
        raise ValueError("组合里有重复的家具席位")
    if not {"desk", "beanbagwhite"}.issubset(by_scene):
        raise ValueError("组合缺少课桌或豆袋椅")
    return {"version": 1, "groups": list(by_scene.values())}


def archive_catalog():
    if not (ARCHIVE / "kivostory_metadata_extracted.json").is_file():
        return {}
    catalog = read_json(ARCHIVE / "kivostory_metadata_extracted.json")
    labels = read_json(ARCHIVE / "model_index_from_165.json")
    menu = read_json(HERE.parent / "R10_全库换角范围/原站主位组合.json")
    ids = {entry["id"] for entry in menu["studentRows"]}
    actors = {}
    for row in catalog["2350_Jn"]["Jn"]:
        ident = row["id"]
        if ident not in ids:
            continue
        clips = [{"name": a["name"], "index": a["index"], "duration": a["duration"],
                  "ready": False, "kind": "embedded"} for a in row["animations"]]
        label = labels.get(ident, {}).get("display", {}).get("zh") or row["sourceName"]
        names = labels.get(ident, {})
        actors[ident] = {"id": ident, "sourceName": row["sourceName"], "label": label,
                         "aliases": list(dict.fromkeys([*names.get("ja", []), *names.get("zh", []), row["name"]])),
                         "archived": True, "ready": False, "url": None, "clips": clips}
    for key, field, kind in (("1069823_Ml", "Ml", "cafe"), ("794645_WT", "WT", "jointVictory")):
        for action in catalog[key][field]:
            for ident in action["modelIds"]:
                if ident in actors:
                    entry = {"name": action["name"], "index": None, "duration": action["duration"],
                             "kind": kind, "ready": False}
                    if kind == "cafe":
                        entry["sourceName"] = action["sourceName"]
                    actors[ident]["clips"].append(entry)
    return actors


def keyframe_end(doc, stream, bin_start, index):
    accessor = doc["accessors"][index]
    if accessor.get("max"):
        value = float(accessor["max"][0])
    else:
        # Animation input times are monotonically increasing scalar floats.
        if accessor["type"] != "SCALAR" or accessor["componentType"] != 5126 or "sparse" in accessor:
            raise ValueError("片段时间轴缺少可读的结束时间")
        view = doc["bufferViews"][accessor["bufferView"]]
        offset = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        offset += (accessor["count"] - 1) * view.get("byteStride", 4)
        stream.seek(bin_start + offset)
        value, = struct.unpack("<f", stream.read(4))
    if not math.isfinite(value) or value < 0:
        raise ValueError("动作时长无效")
    return value


def scan_model(path, stat):
    with path.open("rb") as stream:
        header = stream.read(20)
        if len(header) != 20:
            raise ValueError("GLB 文件头不完整")
        magic, version, size, json_len, kind = struct.unpack("<4sIII4s", header)
        if (magic, version, kind) != (b"glTF", 2, b"JSON") or size != stat.st_size or json_len > size - 20:
            raise ValueError("需要完整的 GLB 2.0 文件")
        doc = json.loads(stream.read(json_len))
        if not isinstance(doc, dict) or not doc.get("meshes"):
            raise ValueError("文件缺少可显示的网格")
        for item in [*doc.get("images", []), *doc.get("buffers", [])]:
            uri = item.get("uri", "")
            if uri and not uri.lower().startswith("data:"):
                raise ValueError("依赖外部纹理或缓冲区，请导出自包含 GLB")
        animations = doc.get("animations", [])
        names = [a.get("name") or f"animation_{i}" for i, a in enumerate(animations)]
        repeats = Counter(names)
        clips = []
        for i, animation in enumerate(animations):
            times = {s["input"] for s in animation["samplers"]}
            end = max((keyframe_end(doc, stream, 28 + json_len, k) for k in times), default=0)
            clips.append({"name": names[i], "index": i, "kind": "embedded", "duration": end,
                          "sourceKey": "main", "sourceIndex": i, "duplicate": repeats[names[i]] > 1,
                          "ready": bool(end > 0 and animation.get("channels"))})
        return clips


def join_catalogue(local, archived):
    # The archive labelled successive clips "Recorded (2)", while the GLB
    # names all of them "Recorded". Keep the alias searchable on its actual row.
    by_index = {c["index"]: c for c in archived if c["kind"] == "embedded"}
    represented = set()
    occurrences = Counter()
    result = []
    for clip in local:
        name = clip["name"]
        occurrences[name] += 1
        represented.add(name)
        old = by_index.get(clip["index"])
        if (old and occurrences[name] > 1 and old["name"] == f"{name} ({occurrences[name]})"
                and math.isclose(old["duration"], clip["duration"], abs_tol=1e-5)):
            represented.add(old["name"])
            clip = {**clip, "archiveName": old["name"]}
        result.append(clip)
    result.extend(c for c in archived if c["kind"] != "embedded" or c["name"] not in represented)
    return result


def vehicle_material_variant(path, config):
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != config["sha256"]:
        return None

    json_length, = struct.unpack_from("<I", raw, 12)
    doc = json.loads(raw[20:20 + json_length])
    materials = {material["name"]: material for material in doc["materials"]}
    binary = bytearray(raw[28 + json_length:])
    images_by_digest = {}
    added = False
    for name, spec in config["maps"].items():
        material = materials.get(name)
        if material is None:
            continue
        pbr = material.get("pbrMetallicRoughness", {})
        if "baseColorTexture" in pbr:
            continue
        try:
            image = (HERE / spec["file"]).read_bytes()
        except FileNotFoundError:
            continue
        digest = hashlib.sha256(image).hexdigest()
        if digest != spec["sha256"]:
            continue

        if digest not in images_by_digest:
            binary.extend(b"\0" * (-len(binary) % 4))
            view = {"buffer": 0, "byteOffset": len(binary), "byteLength": len(image)}
            doc["bufferViews"].append(view)
            images_by_digest[digest] = len(doc["images"])
            doc["images"].append({"name": name, "mimeType": "image/png",
                                  "bufferView": len(doc["bufferViews"]) - 1})
            binary.extend(image)
        sampler_index = 0
        if "sampler" in spec:
            sampler = spec["sampler"]
            if sampler not in doc["samplers"]:
                doc["samplers"].append(sampler)
            sampler_index = doc["samplers"].index(sampler)
        texture = {"sampler": sampler_index, "source": images_by_digest[digest]}
        if texture not in doc["textures"]:
            doc["textures"].append(texture)
        binding = {"index": doc["textures"].index(texture)}
        if "transform" in spec:
            binding["extensions"] = {"KHR_texture_transform": spec["transform"]}
            extensions = doc.setdefault("extensionsUsed", [])
            if "KHR_texture_transform" not in extensions:
                extensions.append("KHR_texture_transform")
        material.setdefault("pbrMetallicRoughness", {})["baseColorTexture"] = binding
        added = True

    if not added:
        return None
    doc["buffers"][0]["byteLength"] = len(binary)
    binary.extend(b"\0" * (-len(binary) % 4))
    header = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    header += b" " * (-len(header) % 4)
    total = 28 + len(header) + len(binary)
    derived = (struct.pack("<4sIII4s", b"glTF", 2, total, len(header), b"JSON") + header
               + struct.pack("<I4s", len(binary), b"BIN\0") + binary)
    return "paint-" + hashlib.sha256(derived).hexdigest()[:16], derived


def read_only_roles44():
    # Only the two catalog readers use this overlay. Never add it to asset roots,
    # folder discovery, downloads, cache, imports, exports or player settings.
    if os.environ.get("ANI002_READ44")!="1": return (), ()
    root=JP42["LIB"]
    index=JP42["registry"]["base_index"](root)
    if root.resolve()!=root or index.resolve()!=index or not index.is_file(): return (), ()
    raw=index.read_bytes()
    if hashlib.sha256(raw).hexdigest()!="d9ca264d351a87da125ad740e81f58618b17fb2971d7bc570d08fa02fa3b7ce2":
        return (), ()
    rows=[]
    for row in json.loads(raw)["entries"]:
        path=ASSET_LIBRARY["safe_file"](root,row["relativePath"],".glb")
        if not path: continue
        meta=dict(row.get("sourceIndexEntry") or {})
        meta.update({k:row[k] for k in ("id","label","kind","aliases") if k in row})
        meta["indexSha256"]=row.get("sha256")
        record=ASSET_LIBRARY["make_entry"](path,"role",meta)
        if record: rows.append(record)
    return (root,), rows


def default_library_roots():
    base = _PATHS["startup_category"]("role")
    base.mkdir(parents=True, exist_ok=True)
    # Bundled examples remain in the app package; user downloads go through
    # app/paths.py into the player-owned asset root.  Keep both roots so a
    # fresh portable copy has examples while subsequent downloads persist.
    bundled = HERE / "samples"
    return [base, bundled] if bundled.resolve() != base.resolve() else [base]


class Library:
    def __init__(self, directories, *, use_asset_library=False):
        self.use_asset_library = use_asset_library
        self.directories = tuple(dict.fromkeys(p.resolve(strict=True) for p in directories))
        if not all(p.is_dir() for p in self.directories):
            raise ValueError("角色库路径须为目录")
        groups_file = HERE / "catalog" / "character-groups.json"
        groups = read_json(groups_file) if groups_file.is_file() else {}
        self.appearances = groups.get("models", {})
        self.archived = {ident: self.display_identity(actor) for ident, actor in archive_catalog().items()}
        self.known = {a["sourceName"].casefold(): ident for ident, a in self.archived.items()}
        self.model_labels = {}
        self.files = {}
        self.icons = {}
        self.cache = {}
        self.material_cache = {}
        self.motion_files = {}
        self.library_motion_entries = {}
        self.library_motion_error = None
        self.studio_paths = None
        self.studio_catalog = CatalogCache()
        self.lock = threading.RLock()

    def material_variant(self, ident, path):
        source_name = self.archived.get(ident, {}).get("sourceName")
        config = VEHICLE_TEXTURES.get(source_name)
        if not config:
            return None
        with self.lock:
            stat = path.stat()
            dependencies = []
            for spec in config["maps"].values():
                try:
                    texture = (HERE / spec["file"]).stat()
                    dependencies.append((texture.st_size, texture.st_mtime_ns))
                except FileNotFoundError:
                    dependencies.append(None)
            stamp = (path, stat.st_size, stat.st_mtime_ns, tuple(dependencies))
            cached = self.material_cache.get(ident)
            if cached is None or cached[0] != stamp:
                cached = stamp, vehicle_material_variant(path, config)
                self.material_cache[ident] = cached
            return cached[1]

    def discover(self):
        found = defaultdict(list)
        self.base_icons44 = {}
        self.model_labels.clear()
        for folder in self.directories:
            index = folder / "model-index.json"
            if not index.is_file():
                index = folder / "造型索引.json"
            if index.is_file() and index.resolve().parent == folder:
                try:
                    rows = read_json(index).get("models", {})
                    if isinstance(rows, dict):
                        self.model_labels.update({(folder, name.casefold()): row for name, row in rows.items()
                                                  if isinstance(row, dict)})
                except (OSError, ValueError, AttributeError):
                    pass  # Individual GLBs can still be discovered by filename.
            for path in folder.glob("*.glb"):
                if path.is_file() and path.resolve().parent == folder:
                    key = path.stem.casefold()
                    alias = self.model_labels.get((folder, key), {}).get("id")
                    local_id = alias if isinstance(alias, str) and re.fullmatch(r"local-[0-9a-f]{24}", alias) else None
                    ident = self.known.get(key) or local_id or "local-" + hashlib.sha256(key.encode()).hexdigest()[:24]
                    found[ident].append(path)
        if self.use_asset_library:
            extra_roots, indexed_roles=read_only_roles44()
            for record in indexed_roles:
                sha = record["metadata"]["indexSha256"]
                preview = JP42["PORTRAITS"] / "原库" / (sha + ".webp")
                if preview.is_file() and preview.resolve() == preview:
                    self.base_icons44[record["path"]] = preview
            if MOTION_PACK:
                try:
                    self.library_motion_entries = MOTION_PACK["library_entries"](tuple(dict.fromkeys((*ASSET_LIBRARY["roots"](), *extra_roots))))
                    self.library_motion_error = None
                except (OSError, ValueError, TypeError, KeyError) as error:
                    self.library_motion_entries = {}
                    self.library_motion_error = str(error)
            path_ids = {path: ident for ident, paths in found.items() for path in paths}
            registered_hashes = {}
            for record in ASSET_LIBRARY["scan"]():
                if record["kind"] != "role":
                    continue
                path = record["path"]
                key = path.stem.casefold()
                metadata_key = (path.parent, key)
                metadata = dict(self.model_labels.get(metadata_key, {}))
                metadata.update(record.get("metadata") or {})
                expected = metadata.pop("indexSha256", None)
                if isinstance(expected, str) and re.fullmatch(r"[0-9a-fA-F]{64}", expected):
                    registered_hashes[path] = expected.lower()
                if record.get("label") and (record["label"] != path.stem or "label" not in metadata):
                    metadata["label"] = record["label"]
                declared = record.get("assetId") or metadata.get("id")
                authoritative = declared if isinstance(declared, str) and re.fullmatch(r"[\w~-]{1,100}", declared) else None
                if authoritative:
                    metadata["id"] = authoritative
                self.model_labels[metadata_key] = metadata
                # A personal filename must never claim an archive ID or shadow a legacy loose GLB.
                # NUL cannot be part of a legacy filename. The personal ID survives a folder move.
                if metadata.get("userOwned"):
                    prefix = b"user:drop-role\0" if path.parent == ASSET_LIBRARY["USER_DIR"] else b"user:role\0"
                    ident = "local-" + hashlib.sha256(prefix + key.encode()).hexdigest()[:24]
                else:
                    ident = self.known.get(key) or authoritative or "local-" + hashlib.sha256(key.encode()).hexdigest()[:24]
                # A registered version supplies its stable ID in place of legacy discovery.
                previous = path_ids.get(path)
                if previous is not None and previous != ident:
                    found[previous].remove(path)
                    if not found[previous]:
                        del found[previous]
                if path not in found[ident]:
                    found[ident].append(path)
            for ident, paths in found.items():
                if len(paths) < 2:
                    continue
                try:
                    # Some packages keep the previous GLB in the parent folder.
                    # Prefer a unique verified, explicitly indexed child. Never choose
                    # between multiple indexed versions or unrelated extra libraries.
                    indexed = [p for p in paths if p in registered_hashes]
                    if len(indexed) == 1:
                        candidate = indexed[0]
                        if (all(p == candidate or p == candidate.parent.parent / candidate.name for p in paths)
                                and ASSET_LIBRARY["fingerprint"](candidate) == registered_hashes[candidate]):
                            found[ident] = [candidate]
                            continue
                    digests = {ASSET_LIBRARY["fingerprint"](path) for path in paths}
                    if None not in digests and len(digests) == 1:
                        found[ident] = paths[:1]
                except (OSError, ValueError):
                    pass
        return found

    def display_identity(self, actor):
        display = self.appearances.get(actor["id"], {})
        label = display.get("label")
        if not isinstance(label, str) or not label:
            return actor
        aliases = [actor["label"], *actor.get("aliases", []), *display.get("aliases", [])]
        return {**actor, "label": label, "aliases": list(dict.fromkeys(aliases))}

    def identity(self, ident, paths):
        if ident.startswith("preview-"):
            row,_,_=preview96(ident[8:])
            return dict(saved65_identity(row),id=ident,clips=[],preview96=True,sourceLabel="本次预览",aliases=[],primaryClass="temporary",userOwned=False)
        if ident.startswith("saved-"):
            item = SAVED65.metadata(ident[6:])
            if not item:
                raise ValueError("找不到这份个人底模。")
            return dict(saved65_identity(item), clips=[])
        if ident in self.archived:
            actor = dict(self.archived[ident])
            if paths:
                meta = self.model_labels.get((paths[0].parent, paths[0].stem.casefold()), {})
                if meta.get("kind") in {"student", "npc", "enemy", "other"}:
                    actor["primaryClass"] = meta["kind"]
                if meta.get("motionPolicy") == "native-only":
                    actor["motionPolicy"] = "native-only"
            return actor
        name = paths[0].stem
        meta = self.model_labels.get((paths[0].parent, name.casefold()), {})
        label = meta.get("label")
        aliases = meta.get("aliases", [])
        actor = {"id": ident, "label": label if isinstance(label, str) and label else name, "sourceName": name,
                 "aliases": [s for s in aliases if isinstance(s, str)] if isinstance(aliases, list) else [],
                 "archived": False, "clips": []}
        # Source classification is explicit metadata from the scanner.  In
        # particular, never use local-* IDs here: those IDs are also assigned
        # to unregistered files that already live in the shipped library.
        source_kind = meta.get("sourceKind")
        if meta.get("userOwned"):
            actor["userOwned"] = True
        if source_kind in {"persistent", "library"}:
            actor["sourceKind"] = source_kind
            if source_kind == "persistent":
                actor["sourceLabel"] = meta.get("sourceLabel") or "本地导入 · 素材库"
        if meta.get("kind") in {"student", "npc", "enemy", "other"}:
            actor["primaryClass"] = meta["kind"]
        if meta.get("motionPolicy") == "native-only":
            actor["motionPolicy"] = "native-only"
        return self.display_identity(actor)

    def motion_text(self, path):
        metadata = self.model_labels.get((path.parent, path.stem.casefold()), {})
        motions = metadata.get("motionText")
        if not isinstance(motions, dict):
            return {}
        return {
            name: {key: value.strip() for key, value in entry.items()
                   if key in ("labelZh", "descriptionZh") and isinstance(value, str) and value.strip()}
            for name, entry in motions.items() if isinstance(entry, dict)
        }

    def add_sidecar_icon(self, row, path, icons):
        icon = ASSET_PREVIEWS.sidecar(path)
        if not icon and self.use_asset_library:
            icon = self.base_icons44.get(path) or ASSET_PREVIEWS.cached(path, "role")
        if icon:
            icons[row["id"]] = icon
            row["icon"] = f"/icons/{row['id']}?v={icon.stat().st_mtime_ns:x}"

    def prepare_actor(self, ident, paths, files, icons, motion_files):
        actor = self.identity(ident, paths)
        path = paths[0]
        try:
            if len(paths) != 1:
                raise ValueError("多个角色库内的造型文件同名，请保留一个来源")
            if path.resolve().parent != path.parent:
                raise ValueError("模型已移出角色库")
            stat = path.stat()
            stamp = (stat.st_mtime_ns, stat.st_size)
            if path not in self.cache or self.cache[path][0] != stamp:
                self.cache[path] = stamp, scan_model(path, stat)
            local = self.cache[path][1]
            motion_text = self.motion_text(path)
            if motion_text:
                local = [{**clip, **motion_text.get(clip["name"], {})} for clip in local]
            external_rows = ()
            external_profile = None
            if self.library_motion_error:
                actor["motionPackError"] = self.library_motion_error
            if registration := self.library_motion_entries.get(ident):
                try:
                    library_labels, external_rows, external_profile = MOTION_PACK["library_profile"](
                        path, registration, {clip["name"] for clip in local if clip.get("ready")})
                    local = [{**clip, **library_labels.get(clip["name"], {})} for clip in local]
                except (OSError, ValueError, TypeError, KeyError, IndexError, struct.error) as error:
                    actor["motionPackError"] = str(error)
            actor["clips"] = join_catalogue(local, actor["clips"])
            actor.update(ready=True, bytes=stat.st_size,
                         url=f"/models/{ident}?v={stamp[0]:x}-{stamp[1]:x}")
            variant = self.material_variant(ident, path)
            if variant:
                actor["url"] += "-" + variant[0]
                actor["bytes"] = len(variant[1])
            # Optional motion packages remain pinned to the original GLB.
            if MOTION_PACK:
                try:
                    extra = MOTION_PACK["catalogue"](path)
                except (OSError, MOTION_PACK["MotionPackError"]) as error:
                    actor["motionPackError"] = str(error)
                    extra = []
                clip_index = len(local)
                for rows, profile in ((extra, None), (external_rows, external_profile)):
                    if not rows:
                        continue
                    route = f"/motion-models/{ident}/{rows[0]['revision']}"
                    previous = self.motion_files.get(route)
                    source = (path, stamp, profile)
                    motion_files[route] = previous if previous and previous[:3] == source else (*source, None)
                    for entry in rows:
                        self.append_motion_clip(actor, entry, route, clip_index)
                        clip_index += 1

            files[ident] = path
            self.add_sidecar_icon(actor, path, icons)
        except (OSError, ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError, struct.error) as error:
            message = error.strerror if isinstance(error, OSError) else str(error)
            actor.update(ready=False, url=None, error=f"模型未就绪：{message}")
        return actor

    @staticmethod
    def append_motion_clip(actor, entry, route, index):
        actor["clips"].insert(index, {"name": entry["name"], "kind": "supplemental",
            "index": index, "sourceIndex": entry["source_index"],
            "sourceKey": entry["id"].split(":", 1)[0], "sourceName": entry["sourceName"],
            "sourceLabel": entry["origin"], "duration": entry["duration"],
            **({key: entry[key] for key in ("framing", "equivalentMainIndex", "playbackIndex",
                                           "playbackName", "labelZh", "descriptionZh") if key in entry}),
            "ready": True, "playbackUrl": route})

    def refresh(self):
        with self.lock:
            entries = dict(self.archived)
            files, icons, motion_files = {}, {}, {}
            for ident, paths in self.discover().items():
                entries[ident] = self.prepare_actor(ident, paths, files, icons, motion_files)
            self.cache = {p: v for p, v in self.cache.items() if p in files.values()}
            self.material_cache = {k: v for k, v in self.material_cache.items() if k in files}
            self.files = files
            self.icons = icons
            self.motion_files = motion_files
            actors = sorted(entries.values(), key=lambda a: (not a["ready"], a["sourceName"].casefold()))
            return {"actors": actors}

    def studio_choices(self):
        with self.lock:
            self.studio_paths = self.discover()
            rows = []
            for ident in self.archived.keys() | self.studio_paths.keys():
                paths = self.studio_paths.get(ident, [])
                actor = self.identity(ident, paths)
                row = {key: actor[key] for key in ("id", "label", "sourceName", "archived")}
                for key in ("sourceKind", "sourceLabel", "userOwned", "temporaryComposite", "contentSha256"):
                    if actor.get(key):
                        row[key] = actor[key]
                if actor.get("motionPolicy") == "native-only":
                    row["motionPolicy"] = "native-only"
                if actor.get("primaryClass"):
                    row["primaryClass"] = actor["primaryClass"]
                row["aliases"] = actor.get("aliases", [])
                row["available"] = len(paths) == 1
                if row["available"]:
                    self.add_sidecar_icon(row, paths[0], self.icons)
                rows.append(row)
            if self.use_asset_library:
                try:
                    rows.extend(dict(saved65_identity(item), available=True) for item in SAVED65.listing()["items"])
                except (OSError, ValueError, RuntimeError):
                    pass  # A broken personal folder must not prevent loading the main library.
            return sorted(rows, key=lambda row: (not row["available"], row["sourceName"].casefold()))

    def studio_actor(self, ident):
        with self.lock:
            if self.use_asset_library and re.fullmatch("preview-[a-f0-9]{64}",ident):
                try:
                    _,path,_=preview96(ident[8:])
                    return self.prepare_actor(ident,[path],{},{},{})
                except (KeyError,TypeError,OSError,ValueError,RuntimeError):
                    return {"id":ident,"ready":False,"error":"预览已过期，请重新预览。"}
            if self.use_asset_library and re.fullmatch("saved-[a-f0-9]{64}", ident):
                entry, path = SAVED65.retrieve(ident[6:])
                if not entry:
                    return {"id": ident, "ready": False, "error": "个人底模已移动或内容变化，请检查我的人物。"}
                try:
                    return self.prepare_actor(ident, [path], {}, {}, {})
                except (OSError, ValueError, RuntimeError):
                    return {"id": ident, "ready": False, "error": "读取个人底模失败，请刷新角色库。"}
            if self.studio_paths is None:
                self.studio_paths = self.discover()
            paths = self.studio_paths.get(ident)
            if not paths:
                return self.archived.get(ident)
            # Use the same preparation and serving maps as the full catalogue.
            # Only entries associated with this clicked model are initialized.
            files, icons, motion_files = {}, {}, {}
            actor = self.prepare_actor(ident, paths, files, icons, motion_files)
            self.files.pop(ident, None)
            self.icons.pop(ident, None)
            self.files.update(files)
            self.icons.update(icons)
            for route in [r for r in self.motion_files if r.startswith(f"/motion-models/{ident}/")]:
                del self.motion_files[route]
            self.motion_files.update(motion_files)
            return actor

    def motion_model(self, route):
        with self.lock:
            item = self.motion_files.get(route)
            if not item:
                return None
            path, stamp, profile, data = item
            stat = path.stat()
            if stamp != (stat.st_mtime_ns, stat.st_size):
                return None
            if data is None:
                if profile is None:
                    data = MOTION_PACK["compose"](path)
                else:
                    data = MOTION_PACK["compose_library_native"](path, profile)
                self.motion_files[route] = (path, stamp, profile, data)
            return data


class Handler(R09_HANDLER):
    # R27.74 74-C：本机资源改用 HTTP/1.1 持久连接，减少 6 页并发重载时按请求新建连接造成的端口/排队压力。
    protocol_version = "HTTP/1.1"
    timeout = 65

    def end_headers(self):
        # A rejected write may still have an unread body. Reuse only bodyless reads.
        headers = getattr(self, "headers", {}) or {}
        if (self.command not in ("GET", "HEAD") or headers.get("Transfer-Encoding")
                or headers.get("Content-Length", "0") != "0"):
            if not self.close_connection:
                self.send_header("Connection", "close")
            self.close_connection = True
        super().end_headers()

    def do_POST(self):
        route = urlsplit(self.path).path
        prefix = "/api/ex-control/"
        if route.startswith(prefix) and not hasattr(self.server, "scene_broker"):
            operation = route[len(prefix):]
            if operation not in ("open", "close", "poll", "reply", "call"):
                return self.send_error(404)
            # The studio can be launched independently or by the cafe launcher.
            # Give each listening server its own session registry in both cases.
            with EX_BROKER_LOCK:
                if not hasattr(self.server, "ex_broker"):
                    broker = runpy.run_path(str(REHEARSAL_ASSETS / "scene_broker.py"))
                    self.server.ex_broker = broker["SceneBroker"](read_json(EX_SAMPLE / "ex-contract.json"))
            return self.server.ex_broker.handle(self, operation)
        parent = getattr(super(), "do_POST", None)
        return parent() if parent else self.send_error(404)

    def reply(self, data, mime):
        self.headers_for(mime, len(data))
        try:
            self.wfile.write(data)
        except (ConnectionResetError, BrokenPipeError):
            pass

    def cafe_json(self, status, obj, *, etag=None):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", MIME[".json"])
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        if etag is not None:
            self.send_header("ETag", etag)
        self.end_headers()
        self.wfile.write(data)

    def do_PUT(self):
        if urlsplit(self.path).path != "/api/cafe-layout":
            return self.send_error(404)
        if self.headers.get_content_type() != "application/json":
            return self.cafe_json(415, {"error": "请使用 JSON 保存组合"})
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= 8192:
                raise ValueError("组合文件为空或过大")
            layout = checked_cafe_layout(json.loads(self.rfile.read(length)))
        except (ValueError, RecursionError):
            return self.cafe_json(400, {"error": "组合格式、演员或摆位无效"})
        dest = self.server.cafe_layout_file
        temp = None
        try:
            with NamedTemporaryFile(dir=dest.parent, prefix=".cafe-", suffix=".tmp", delete=False,
                                    mode="w", encoding="utf-8") as stream:
                temp = Path(stream.name)
                json.dump(layout, stream, ensure_ascii=False, indent=2)
            os.replace(temp, dest)
        except OSError:
            return self.cafe_json(500, {"error": "无法保存组合，请检查保存目录是否可写"})
        finally:
            if temp is not None:
                temp.unlink(missing_ok=True)
        self.cafe_json(200, {"ok": True})

    def log_message(self, *args):
        pass

    def studio_catalog_payload(self, *, full=False):
        library = self.server.library
        if library.use_asset_library:
            ASSET_LIBRARY["scan"](force=True)
        catalog = library.refresh() if full else {"actors": library.studio_choices()}
        catalog["actors"] = JP42["actors"](full) + JP42["keep_base"](catalog["actors"])
        origin = getattr(self.server, "workbench_origin", None)
        catalog["singleSeats"], catalog["furnitureClips"] = studio_furniture(
            catalog, self.server.library.archived, origin)
        installed = {a["id"] for a in catalog["actors"] if a.get("available", a.get("ready"))}
        catalog["groupSeats"] = []
        catalog["fixedSingleSeats"] = ["desk", "bench"] if R09_PREVIEW else [
            row["id"] for row in (PERFORMANCES.legacy_catalog() or {}).get("scenes", ())
        ]
        catalog["exAvailable"] = STATIC["/studio/ex/"].is_file()
        if R09_PREVIEW or PERFORMANCES.tea_assets():
            catalog["groupSeats"].append({"id":"tea", "name":"茶会桌", "furnitureId":207312,
                "members":["gJF9iWrGv571hLWp","BWeY6QDqG8wxk--F","YjkxVwxBu56-wdnN"],
                "owners":["未花","圣娅","渚"],"groupCategory":True,
                "prefab":"my_event15_teapartytable"})
        group_furniture = getattr(self.server, "studio_group_furniture", None)
        if origin and group_furniture:
            catalog["groupSeats"].extend(group_furniture(installed, origin))
        icons = {actor["id"]: actor.get("icon") for actor in catalog["actors"]}
        for row in catalog["singleSeats"] + catalog["groupSeats"]:
            if row.get("members"):
                row["icons"] = [icons.get(member) for member in row["members"]]
            if not row.get("previewUrl") and row.get("prefab") and PERFORMANCES.furniture_preview(row["prefab"]):
                row["previewUrl"] = "/seat-furniture-preview/" + row["prefab"]
        if origin:
            groups = PERFORMANCES.victory()["groups"]
            catalog["victoryGroups"] = []
            for key, group in groups.items():
                members = [a.get("stableId") or a["model"].removeprefix("/models/") for a in group["actors"]]
                clip_paths = [a.get("performanceModel") for a in group["actors"] if a.get("performanceModel")]
                if members and installed.issuperset(members) and all(map(victory_clip_path, clip_paths)):
                    clips = {actor: row["menuClips"] for actor, row in zip(members, group["actors"])
                             if row.get("menuClips")}
                    catalog["victoryGroups"].append({"key": key, "actors": members, "clips": clips, "label": group["label"],
                        "owners":[row["label"] for row in group["actors"]],
                        "icons":[actor.get("icon") for actor in catalog["actors"] if actor["id"] in members],
                        "url": f"{origin}/interaction/victory/?group={key}",
                        **({"previewUrl": group["previewUrl"]} if group.get("previewUrl") else {})})
        for category in ("singleSeats", "groupSeats"):
            catalog[category] = PERFORMANCES.decorate_previews(catalog[category])
        return catalog

    def do_GET(self):
        request = urlsplit(self.path)
        route = request.path
        if route == '/api/assembly60':
            return self.cafe_json(200,gateway91.live())
        expanded = route.startswith(('/expanded/fitting-source/','/expanded/api/fitting-samples'))
        if expanded:
            route = route.removeprefix('/expanded')
        wardrobe = route.startswith('/wardrobe-source/')
        if wardrobe:
            route = '/fitting-source/' + route.removeprefix('/wardrobe-source/')
        capability = route == "/api/look-capabilities69"
        if capability: route = "/api/fitting-samples"
        if route == "/api/fitting-samples" or route.startswith("/fitting-source/"):
            try:
                sources = read_json(HERE / "fitting-sources.json")
                root = JP42["LIB"]
                def locate(src, verify=True):
                    kind = src["origin"]
                    if kind == "increment":
                        return None
                    if kind == "derived":
                        bases = [_PATHS["asset_root"]() / "试穿补件", root / "试穿补件"]
                    elif kind == "base":
                        bases = [root]
                    else:
                        return None
                    for base in dict.fromkeys(bases):
                        relative = _LIBRARY["map_relative"](base, src["relativePath"]) if kind == "base" else src["relativePath"]
                        path = ASSET_LIBRARY["safe_file"](base, relative, ".glb")
                        if not path or path.resolve() != path or path.stat().st_size > 64 * 1024**2:
                            continue
                        if verify and kind == "derived" and hashlib.sha256(path.read_bytes()).hexdigest() != src["sha256"]:
                            continue
                        return path
                    return None

                rows = read_json(_WARDROBE/'catalog.json') if wardrobe else read_json(HERE / "fitting-data.json")
                # R27.74 74-B：目录条目只要在来源登记表里就保留；SHA 不一致不再 404/409，而是由下方 /fitting-source/
                # 返回 200 + X-Fitting-Degraded 头，客户端自动降级原套并给出友好提示。
                selected = [m for m in rows if m["id"] in sources]
                if route == "/api/fitting-samples":
                    def available(m):
                        try:
                            src=sources[m["id"]]
                            if src["origin"] == "increment":
                                return m["id"] in JP42["entries"]
                            return locate(src, False) is not None
                        except (OSError, RuntimeError, ValueError):
                            return False
                    preview = [m for m in selected if available(m)]
                    if capability:
                        return self.cafe_json(200, _CAPABILITY69(preview, sources,
                            read_json(_WARDROBE/'catalog.json'), gateway91.live()))
                    return self.cafe_json(200, preview)
                ident = route.removeprefix("/fitting-source/")
                row = next((m for m in selected if m["id"] == ident), None)
                if row is None:
                    return self.send_error(404)
                src = sources[ident]
                degraded = bool(row.get("sha256")) and row.get("sha256") != src.get("sha256")
                if src.get("origin") == "increment":
                    data = JP42["model"](ident)
                else:
                    path = locate(src) or locate(src, False)
                    if not path:
                        return self.send_error(404)
                    data = path.read_bytes()
                actual_sha = hashlib.sha256(data).hexdigest()
                degraded = degraded or actual_sha != src.get("sha256")
                if degraded:
                    self.send_response(200)
                    self.send_header("Content-Type", MIME[".glb"])
                    self.send_header("Content-Length", str(len(data)))
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("X-Fitting-Degraded", "sha-mismatch")
                    self.send_header("X-Fitting-Expected-Sha", str(src.get("sha256") or ""))
                    self.send_header("X-Fitting-Actual-Sha", actual_sha)
                    self.end_headers()
                    try:
                        self.wfile.write(data)
                    except (ConnectionResetError, BrokenPipeError):
                        pass
                    return
                return self.reply(data, MIME[".glb"])
            except (OSError, ValueError, KeyError, TypeError, RuntimeError):
                return self.send_error(404)
        if JP42["handle"](self,route):
            return
        if route.startswith("/voice-pack/") and hasattr(self.server, "serve_workbench_voice"):
            return self.server.serve_workbench_voice(self, route.removeprefix("/voice-pack/"))
        try:
            if route.startswith("/material-previews/"):
                path = PERFORMANCES.preview_file(route)
                return self.serve_static_file(path, "image/webp") if path else self.send_error(404)
            if route.startswith("/material-assets/"):
                path = PERFORMANCES.material_asset(route)
                return self.serve_static_file(path) if path else self.send_error(404)
            if route.startswith("/interaction/native-group/") and route.endswith(".glb"):
                _, assets = PERFORMANCES.native_previews()
                if path := assets.get(route):
                    return self.serve_static_file(path)
            if route == "/api/launcher":
                identity = getattr(self.server, "launcher_identity", None)
                return self.cafe_json(200, identity) if identity else self.send_error(404)
            if route in ("/cafe", "/cafe/") and getattr(self.server, "workbench_origin", None):
                if not self.server.cafe_layout_file.is_file():
                    self.send_response(302)
                    self.send_header("Location", self.server.workbench_origin + "/stages#cafe")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
            if route in ("/", "/cafe", "/cafe/"):
                page = STATIC[route].read_text(encoding="utf-8")
                origin = getattr(self.server, "workbench_origin", None)
                entry = (f'<a id="room-entry" class="cafe-entry" target="_top" href="{origin}/stages#cafe">进入咖啡厅</a>'
                         if origin else '<small>要布置咖啡厅，请从「打开双入口」启动工作台。</small>')
                if not origin and route == "/":
                    entry += ' <a href="/cafe">旧版固定席位排演室</a>'
                if origin and route == "/":
                    page = page.replace("</head>", f'<meta name="ba-appearance-bridge" content="{origin}/appearance-bridge"></head>', 1)
                data = page.replace("<!--workbench-cafe-->", entry).encode("utf-8")
                self.headers_for(MIME[".html"], len(data))
                self.wfile.write(data)
                return
            if route == "/api/cafe-layout":
                try:
                    layout = checked_cafe_layout(read_json(self.server.cafe_layout_file))
                except FileNotFoundError:
                    layout = None
                except (ValueError, RecursionError, OSError):
                    return self.cafe_json(422, {"error": "已存组合暂时无法读取"})
                return self.cafe_json(200, {"layout": layout})
            if route == "/catalog.json":
                catalog = (read_json(R09_PREVIEW["single"]["FILES"]["/catalog.json"][0])
                           if R09_PREVIEW else PERFORMANCES.legacy_catalog() or {"actors": [], "scenes": []})
                extension = single_seats()
                catalog["scenes"].extend(extension["scenes"])
                catalog["actors"].extend(extension.get("seatActors", []))
                catalog["drivers"] = extension["drivers"]
                catalog["seatHandSupportVersion"] = 1
                catalog["roomSeats"] = [s["id"] for s in extension["scenes"] if not s.get("previewOnly")]
                return self.reply(json.dumps(catalog, ensure_ascii=False).encode(), MIME[".json"])
            if route == "/interaction/victory/groups.json":
                return self.cafe_json(200, PERFORMANCES.victory())
            if route.startswith("/seat-assets/"):
                path = studio_seat_file(route)
                return self.serve_static_file(path) if path else self.send_error(404)
            if route == "/studio/ensemble-stage.glb" or (route == "/stage.glb" and not R09_PREVIEW):
                return self.reply(seat_background(), MIME[".glb"])
            if route in ("/interaction/tea", "/interaction/tea/"):
                if not R09_PREVIEW:
                    return (self.serve_static_file(HERE / "tea-preview.html") if PERFORMANCES.tea_assets()
                            else self.send_error(404, "Tea performance data not installed"))
                source = (R09_PREVIEW["HERE"] / "index.html").read_text(encoding="utf-8")
                source = source.replace('href="/single"', 'href="/interaction/single"')
                return self.reply(source.replace('src="/tea/stage.js"', 'src="/tea-stage.js"').encode("utf-8"),
                                  "text/html; charset=utf-8")
            if route in ("/interaction/single", "/interaction/single/", "/single", "/single/"):
                if not R09_PREVIEW:
                    return self.serve_static_file(HERE / "seat-preview.html")
                source = R09_PREVIEW["single"]["FILES"]["/"][0].read_text(encoding="utf-8")
                return self.reply(source.replace('src="/stage.js"', 'src="/desk-stage.js"').encode("utf-8"), "text/html; charset=utf-8")
            if route.startswith("/seat-furniture-preview/"):
                path = PERFORMANCES.furniture_preview(route.rsplit("/", 1)[-1])
                return self.serve_static_file(path) if path else self.send_error(404)
            if route.startswith("/tea/") and not R09_PREVIEW:
                linked = PERFORMANCES.tea_assets().get(route)
                return self.serve_static_file(linked) if linked else self.send_error(404)
            if PERFORMANCES.tea_assets() and route in {
                    "/CH0181.glb", "/CH0193.glb", "/CH0181_halo.glb", "/CH0193_halo.glb",
                    "/shiroko.glb", "/shiroko-halo.glb", "/shiroko-halo-source.json"}:
                for root in PERFORMANCES.roots():
                    path = PERFORMANCES.file(root, _LIBRARY["rel"](root, "performance", "旧单席样本") + route)
                    if path:
                        return self.serve_static_file(path)
            if R09_PREVIEW and route.startswith("/interaction/tea/"):
                self.path = "/tea/" + route[len("/interaction/tea/"):]
                return R09_HANDLER.do_GET(self)
            if R09_PREVIEW and route.startswith("/interaction/single/"):
                self.path = "/" + route[len("/interaction/single/"):]
                return R09_HANDLER.do_GET(self)
            if R09_PREVIEW and (route == "/stage.glb" or route.startswith("/tea/") or
                               (route != "/" and route in R09_PREVIEW["single"]["FILES"]) or
                               re.fullmatch(r"/effects-[A-Za-z0-9_-]+\.(?:json|glb|png)", route)):
                return R09_HANDLER.do_GET(self)
            if route == "/api/seat-actors":
                choices = self.server.library.studio_choices()
                return self.cafe_json(200, {"actors": [
                    {key: actor[key] for key in ("id", "label", "sourceName")}
                    for actor in choices if actor["available"]
                ]})
            if route == "/api/catalog":
                self.server.library.studio_catalog.clear()
                return self.cafe_json(200, self.studio_catalog_payload(full=True))
            if route == "/api/studio-actors":
                library = self.server.library
                return self.cafe_json(200, library.studio_catalog.get(
                    lambda: catalog_dependencies(library.directories, use_assets=library.use_asset_library),
                    self.studio_catalog_payload, force=request.query == "refresh=1"))
            if re.fullmatch(r"/api/studio-actor/[\w~-]{1,100}", route):
                actor = self.server.library.studio_actor(route.rsplit("/", 1)[-1])
                if actor is None:
                    return self.cafe_json(404, {"error": "角色库没有此造型，请刷新角色库。"})
                return self.cafe_json(200, actor)
            if route.startswith("/motion-models/"):
                try:
                    data = self.server.library.motion_model(route)
                except ValueError:
                    return self.send_error(409, "Animation package does not match the model")
                if data is None:
                    return self.send_error(404, "Animation package unavailable")
                self.headers_for(MIME[".glb"], len(data))
                self.wfile.write(data)
                return
            if route == "/vendor/model-viewer.js":
                try:
                    viewer = capped_model_viewer(VENDOR_VIEWER.read_bytes())
                except ValueError:
                    return self.send_error(503, "Unsupported renderer vendor revision")
                return self.reply(viewer, MIME[".js"])
            if route.startswith(VICTORY_CLIP_PREFIX):
                path = victory_clip_path(route)
                if path is None or not path.is_file():
                    return self.send_error(404)
                return self.serve_static_file(path)
            path = STATIC.get(route)
            if route.startswith("/gallery/"):
                name = unquote(route[len("/gallery/"):])
                if re.fullmatch(r"[\w ().-]+\.(?:json|png|webp)",name):
                    gallery = HERE / "catalog"
                    selected = (gallery / name).resolve()
                    if selected.parent == gallery.resolve():
                        path = selected
            if self.server.library.use_asset_library and re.fullmatch("/models/preview-[a-f0-9]{64}",route):
                try:
                    _,_,blob=preview96(route[-64:])
                except (KeyError,TypeError,OSError,ValueError,RuntimeError):
                    return self.send_error(404)
                self.headers_for(MIME[".glb"],len(blob))
                self.wfile.write(blob)
                return
            if route.startswith("/models/"):
                if self.server.library.use_asset_library and re.fullmatch("/models/saved-[a-f0-9]{64}", route):
                    key = route[-64:]
                    try:
                        item = SAVED65.metadata(key)
                        if item:
                            file = SAVED65.checked(SAVED65.root / key / "actor.glb")
                            with file.open("rb") as stream:
                                blob = stream.read(item["bytes"]+1)
                            if len(blob)==item["bytes"] and hashlib.sha256(blob).hexdigest()==key:
                                self.headers_for(MIME[".glb"], len(blob))
                                self.wfile.write(blob)
                                return
                    except (ValueError, OSError, RuntimeError):
                        pass
                    return self.send_error(409, "Saved model changed")
                with self.server.library.lock:
                    ident = route[8:].split("?", 1)[0]
                    path = self.server.library.files.get(ident)
                    variant = self.server.library.material_variant(ident, path) if path else None
                if variant:
                    self.headers_for(MIME[".glb"], len(variant[1]))
                    self.wfile.write(variant[1])
                    return
            elif route.startswith("/icons/"):
                with self.server.library.lock:
                    path = self.server.library.icons.get(route[7:])
            if path is None:
                path = PERFORMANCES.material_asset(route)
            if path is None:
                self.send_error(404)
                return
            self.serve_static_file(path)
        except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
            pass
        except FileNotFoundError:
            self.send_error(404)

    def serve_static_file(self, path, content_type=None):
        with path.open("rb") as stream:
            stat = os.fstat(stream.fileno())
            tag = f'W/"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
            matched = tag in self.headers.get("If-None-Match", "").split(", ")
            self.send_response(304 if matched else 200)
            self.send_header("ETag", tag)
            self.send_header("Cache-Control", "no-cache")
            if not matched:
                self.send_header("Content-Type", content_type or MIME[path.suffix])
                self.send_header("Content-Length", str(stat.st_size))
            self.end_headers()
            if not matched:
                shutil.copyfileobj(stream, self.wfile)

    def headers_for(self, kind, size):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--no-open", action="store_true", help="仅启动服务")
    parser.add_argument("--cafe-layout-file", type=Path, default=_PATHS["save_file"]("studio"),
                        help="咖啡厅排演室的组合存档")
    parser.add_argument("--library", action="append", type=Path, help="替代默认角色库，可重复指定目录")
    args = parser.parse_args()
    directories = args.library or default_library_roots()
    identity = _PORTS["service_identity"](Path(__file__), "studio", args.cafe_layout_file, libraries=args.library or [])
    httpd, port = _PORTS["open_instance"](Handler, args.port, identity)
    if httpd is None:
        url = f"http://127.0.0.1:{port}/"
        print(url, flush=True)
        if not args.no_open:
            webbrowser.open(url)
        raise SystemExit(0)
    with httpd as server:
        server.launcher_identity = identity
        server.library = Library(directories, use_asset_library=not args.library)
        server.cafe_layout_file = args.cafe_layout_file.resolve()
        url = f"http://127.0.0.1:{server.server_port}/"
        print(url, flush=True)
        if not args.no_open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
