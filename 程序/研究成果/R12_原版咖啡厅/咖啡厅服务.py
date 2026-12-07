"""R12 local JP asset viewer. R11 supplies the actor library and furniture player."""
import argparse
from collections import defaultdict
from functools import lru_cache
import json
from hashlib import sha256
import os
import struct
from pathlib import Path
import re
import runpy
import shutil
import threading
from http.server import ThreadingHTTPServer
from tempfile import NamedTemporaryFile
from urllib.parse import parse_qs, unquote, urlencode, urlsplit
import webbrowser

HERE = Path(__file__).resolve().parent
R11 = HERE.parent / "R11_角色动作通用预览"
R11_SERVICE = R11 / "角色服务.py"
BASE = runpy.run_path(str(R11_SERVICE))
_PORT_TOOLS = runpy.run_path(str(HERE / "启动端口.py"))
service_identity = _PORT_TOOLS["service_identity"]
ASSET_CACHE_VERSION = 2
GLB_MIME = "model/gltf-binary"
SEAT_ASSETS = (R11 / "单席家具").resolve()
PLAYER_TOOLS = HERE.parent / "R13_PC候选"
CANDIDATE_CAFE = PLAYER_TOOLS / "咖啡厅内容补齐候选02"
CANDIDATE_CONTENT = CANDIDATE_CAFE / "咖啡厅内容.json"
CAFE_CONTENT = BASE["read_json"](CANDIDATE_CONTENT) if CANDIDATE_CONTENT.is_file() else {}
BASE_ROOM_CONTENT = {
    "version": "R12 base room",
    "defaults": {"wall": "default", "floor": "default"},
    "styles": {
        "wall": [{"id": "my_defaultroom_wall_right", "catalogId": 1, "label": "原木墙纸"}],
        "floor": [{"id": "my_defaultroom_tile", "catalogId": 2, "label": "原木地板"}],
        "background": [],
    },
}
CONTENT_ASSETS = frozenset(CAFE_CONTENT.get("assets", ()))
CONTENT_STYLES = {kind: {row["id"] for row in rows} for kind, rows in CAFE_CONTENT.get("styles", {}).items()}
CONTENT_MODULES = {"/candidate-placement.js", "/candidate-surfaces.js", "/candidate-wander.js"}
LOCAL_VOICE_PACK = PLAYER_TOOLS / "本机角色语音02"
LOCAL_VOICE_PACKS = (LOCAL_VOICE_PACK, PLAYER_TOOLS / "本机日配角色语音04", PLAYER_TOOLS / "本机日配隐形态04",
                     PLAYER_TOOLS / "本机语音补证05", PLAYER_TOOLS / "本机日配动作语音06",
                     PLAYER_TOOLS / "本机日配多事件语音08")
LOCAL_VOICE_TYPES = {".ogg": "audio/ogg", ".opus": "audio/ogg", ".wav": "audio/wav",
                     ".mp3": "audio/mpeg", ".m4a": "audio/mp4"}
SINGLE_FILES = BASE.get("R09_PREVIEW", {}).get("single", {}).get("FILES", {})
RACING_ROLES = {"hifumi": "local-ac08c279bd107daaa64c2e96", "azusa": "local-8a58995c6be5a6b9b9e6484e"}
RACING_KIND = {"id": "racing-211321", "name": "双人赛车机", "racing": True,
               "furniture": "/interaction/racing/device.glb"}
RACING_PREVIEW = {
    "href": "/interaction/racing/",
    "label": "预览赛车机实演",
    "detail": "独立预览 · 梓、日富美可选单席或双席 · 屏幕特效和原音待接",
    "aliases": ["赛车梓", "梓（赛车）", "赛车日富美", "日富美（赛车）", "CH0379", "CH0380"],
}
FILES = {
    "/room-scene-control.js": ("room-scene-control.js", "text/javascript; charset=utf-8"),
    "/": ("index.html", "text/html; charset=utf-8"),
    "/room.js": ("room.js", "text/javascript; charset=utf-8"),
    "/room-path.js": ("room-path.js", "text/javascript; charset=utf-8"),
    "/room-cast.js": ("room-cast.js", "text/javascript; charset=utf-8"),
    "/room-visibility.js": ("room-visibility.js", "text/javascript; charset=utf-8"),
    "/room-camera.js": ("room-camera.js", "text/javascript; charset=utf-8"),
    "/room-motion.js": ("room-motion.js", "text/javascript; charset=utf-8"),
    "/room-pick.js": ("room-pick.js", "text/javascript; charset=utf-8"),
    "/room-gizmo.js": ("room-gizmo.js", "text/javascript; charset=utf-8"),
    "/room-viewport.js": ("room-viewport.js", "text/javascript; charset=utf-8"),
    "/room-performance.js": ("room-performance.js", "text/javascript; charset=utf-8"),
    "/room-racing.js": ("room-racing.js", "text/javascript; charset=utf-8"),
    "/room-paired-furniture.js": ("room-paired-furniture.js", "text/javascript; charset=utf-8"),
    "/room-surfaces.js": ("room-surfaces.js", "text/javascript; charset=utf-8"),
    "/local-models.js": ("local-models.js", "text/javascript; charset=utf-8"),
    "/free-actor.js": ("free-actor.js", "text/javascript; charset=utf-8"),
    "/room.css": ("room.css", "text/css; charset=utf-8"),
    "/room.glb": ("房间模块/room.glb", GLB_MIME),
    "/room-config.json": ("房间模块/room-config.json", "application/json"),
    "/room20.glb": ("房间模块/展示20x20/room.glb", GLB_MIME),
    "/room20-config.json": ("房间模块/展示20x20/room-config.json", "application/json"),
    "/room20-initial.json": ("房间模块/展示20x20/room-initial.json", "application/json"),
    "/furniture-index.json": ("家具目录.json", "application/json"),
    "/furniture-previews/desk.png": ("家具预览/desk.png", "image/png"),
    "/furniture-previews/workdesk.png": ("家具预览/workdesk.png", "image/png"),
    "/furniture-previews/beachswing.png": ("家具预览/beachswing.png", "image/png"),
    "/furniture-previews/bench.png": ("家具预览/bench.png", "image/png"),
    "/model-import-guide.md": ("人形模型骨骼与导入指南.md", "text/markdown; charset=utf-8"),
}
RACING_FILES = {
    "": ("index.html", "text/html; charset=utf-8"),
    "manifest.json": ("manifest.json", "application/json"),
    "device.glb": ("my_event097_racinggame.glb", GLB_MIME),
    "vendor/LICENSE": ("LICENSE", "text/plain; charset=utf-8"),
}
RACING_FILES.update({url: (url.rsplit("/", 1)[-1], "text/javascript; charset=utf-8") for url in (
    "player.js", "vendor/three.module.js", "vendor/three.core.js", "vendor/OrbitControls.js",
    "vendor/loaders/GLTFLoader.js", "vendor/utils/BufferGeometryUtils.js",
)})
FILES.update({"/interaction/racing/" + url: ("家具演出/赛车机/" + file, mime)
              for url, (file, mime) in RACING_FILES.items()})
NATIVE_GROUP_URL = "/interaction/native-group/"
NATIVE_PREVIEWS = {}
room_seat_file = HERE / "房间模块/原班互动席位.json"
room_seat_plan = BASE["read_json"](room_seat_file) if room_seat_file.is_file() else {}
room_placeable = set(room_seat_plan.get("placeable", []))
room_retarget = set(room_seat_plan.get("retarget", []))
for folder, entry, assets in BASE["native_furniture_groups"]():
    if entry["id"] in room_placeable:
        entry = {**entry, "previewOnly": False, "allowRetarget": entry["id"] in room_retarget}
        unnamed = room_seat_plan.get("unboundAccessoryNames", {}).get(entry["id"], {})
        if unnamed:
            entry["pairedRoles"] = {role: {**value, "unboundAccessoryNames": unnamed[role]} if role in unnamed else value
                                    for role, value in entry["pairedRoles"].items()}
    NATIVE_PREVIEWS[entry["id"]] = {**entry, "furniture": NATIVE_GROUP_URL + entry["device"]}
    FILES.update({NATIVE_GROUP_URL + file: ((folder / file).relative_to(HERE).as_posix(), GLB_MIME) for file in assets})
NATIVE_GROUPS = {ident: entry for ident, entry in NATIVE_PREVIEWS.items() if not entry.get("previewOnly")}
FILES[NATIVE_GROUP_URL + "manifest.json"] = ("家具演出/原生多人04/manifest.json", "application/json")
SURFACE_ASSETS = HERE / "房间模块/表面换装/assets"
for surface_id in (17107, 17209, 17210):
    asset = SURFACE_ASSETS / f"{surface_id}.glb"
    FILES[f"/surfaces/{asset.name}"] = (asset.relative_to(HERE).as_posix(), GLB_MIME)


def validate_surfaces(value, room_spec):
    if not isinstance(value, dict) or value.get("schema") != "r12-surfaces-v1":
        raise ValueError("墙地和墙饰存档格式无效")
    permitted = {
        "floor": {"my_defaultroom_tile", "my_ariussummer_01_tile_2x2"},
        "wall": {"my_defaultroom_wall_right", "my_ariussummer_01_wall_right_1x2"},
    }
    for kind in ("floor", "wall", "background"):
        if kind != "background" or kind in value:
            permitted.setdefault(kind, set()).update(CONTENT_STYLES.get(kind, ()))
    def layout_transform(row):
        if not isinstance(row, dict):
            raise ValueError("表面摆位格式无效")
        defaults = {"x": 0, "y": 0, "z": 0, "yaw": 0, "scale": 1}
        result = {key: row.get(key, default) for key, default in defaults.items()}
        if (any(not finite(n) or abs(n) > 360 for n in result.values())
                or not .05 <= result["scale"] <= 5):
            raise ValueError("表面摆位超出范围")
        return result
    out = {"schema": value["schema"], "wallHangings": []}
    for kind, ids in permitted.items():
        row = value.get(kind)
        if not isinstance(row, dict) or not isinstance(row.get("id"), str) or row["id"] not in ids:
            raise ValueError("未登记的墙地样式")
        out[kind] = {"id": row["id"], "transform": layout_transform(row.get("transform", {}))}
    hangings = value.get("wallHangings", [])
    if not isinstance(hangings, list) or len(hangings) > 1:
        raise ValueError("墙饰数量无效")
    for row in hangings:
        anchor = row.get("anchor") if isinstance(row, dict) else None
        if (not isinstance(anchor, dict) or row.get("id") != "my_ariussummer_01_wallacc_01"
                or anchor.get("wall") != "right"):
            raise ValueError("墙饰或墙面未登记")
        point = layout_transform(anchor)
        config_path = FILES["/room20-config.json" if room_spec == "display-20x20" else "/room-config.json"][0]
        wall_config = BASE["read_json"](HERE / config_path)
        bounds = wall_config["floor"]
        if (abs(point["x"] - bounds["maxX"]) > .12 or not 0 < point["y"] < wall_config["height"]
                or not bounds["minZ"] < point["z"] < bounds["maxZ"]):
            raise ValueError("墙饰锚点超出右墙")
        out["wallHangings"].append({"id": row["id"],
            "anchor": {**point, "wall": anchor["wall"]},
            "transform": layout_transform(row.get("transform", {}))})
    revision = value.get("revision", 0)
    if type(revision) is not int or revision < 0:
        raise ValueError("墙地存档修订号无效")
    out["revision"] = revision
    return out

def room_config(route="/room-config.json"):
    layout = BASE["read_json"](HERE / FILES[route][0])
    layout["decor"] = [
        row for row in layout.get("decor", [])
        if (HERE / "房间模块" / Path(row["furniture"]).name).is_file()
    ]
    return layout


def add_content_to_inventory(rows, available):
    """Retain an original performance binding when a static fixture uses the same ID."""
    by_id = {row["id"]: row for row in rows}
    for row in CAFE_CONTENT.get("catalog", ()):
        if row["id"] not in by_id and row["type"] not in ("Floor", "Wallpaper", "Background"):
            entry = {key: row[key] for key in ("id", "name", "type", "prefab")}
            rows.append(entry)
            by_id[row["id"]] = entry
    for fixture in CAFE_CONTENT.get("decor", ()):
        entry = by_id[fixture["catalogId"]]
        if entry.get("ready") not in available:
            entry.update(name=fixture["name"], ready=fixture["id"])
            entry.update({key: fixture[key] for key in ("searchTerms", "placementNote") if key in fixture})


FILES.update({
    "/free-stage/": ("自由舞台/index.html", "text/html; charset=utf-8"),
    "/free-stage/stage.js": ("自由舞台/stage.js", "text/javascript; charset=utf-8"),
    "/free-stage/touch-stage.js": ("自由舞台/touch-stage.js", "text/javascript; charset=utf-8"),
    "/resources/": ("获取素材.html", "text/html; charset=utf-8"),
    "/demo/": ("演示预设.html", "text/html; charset=utf-8"),
    "/presets/cafe.json": ("演示预设/咖啡厅.json", "application/json"),
})


def preview_furniture():
    """Index locally supplied GLBs as decor, leaving event bindings to their own registry."""
    directory = HERE.parents[2] / "素材库" / "家具"
    if not directory.is_dir():
        return {}
    models = {}
    for entry in sorted(directory.iterdir()):
        if entry.suffix.lower() != ".glb" or entry.is_symlink() or not entry.is_file():
            continue
        path = entry.resolve(strict=True)
        if path.parent != directory.resolve():
            continue
        try:
            BASE["scan_model"](path, path.stat())
        except (OSError, ValueError, TypeError, KeyError, IndexError, struct.error):
            continue
        digest = sha256(entry.stem.casefold().encode("utf-8")).hexdigest()[:13]
        key = "preview-" + digest
        url = "/furnish/" + key + ".glb"
        models[url] = (path, {"id": key, "name": entry.stem, "furniture": url}, int(digest, 16))
    return models
for asset, filename in {
    "three.module.js": "three.module.js",
    "three.core.js": "three.core.js",
    "OrbitControls.js": "OrbitControls.js",
    "GLTFLoader.js": "GLTFLoader.js",
    "BufferGeometryUtils.js": "BufferGeometryUtils.js",
}.items():
    FILES["/vendor/" + asset] = ("家具演出/赛车机/" + filename, "text/javascript; charset=utf-8")
FILES["/utils/BufferGeometryUtils.js"] = FILES["/vendor/BufferGeometryUtils.js"]

FILES.update({
    "/interaction/victory/": ("组合演出/胜利/index.html", "text/html; charset=utf-8"),
    "/interaction/victory/player.js": ("组合演出/胜利/player.js", "text/javascript; charset=utf-8"),
    "/interaction/victory/groups.json": ("组合演出/胜利/groups.json", "application/json"),
})

def validate(data, kinds, seat_kinds=None):
    if not isinstance(data, dict) or data.get("version") != 12 or not isinstance(data.get("items"), list):
        raise ValueError("无法识别 R12 布局")
    room_spec = data.get("roomSpec", "local-12x10")
    if room_spec not in {"local-12x10", "display-20x20"}:
        raise ValueError("房间规格无效")
    if "scenePaused" in data and type(data["scenePaused"]) is not bool:
        raise ValueError("场景暂停状态无效")
    items = []
    seen = set()
    occupants = set()
    for row in data["items"]:
        if not isinstance(row, dict) or not isinstance(row.get("kind"),str) or row["kind"] not in kinds:
            raise ValueError("家具未登记")
        ident, actor = row.get("id"), row.get("actor")
        if not isinstance(ident, str) or not re.fullmatch(r"[\w-]{1,80}", ident) or ident in seen:
            raise ValueError("家具实例编号重复或无效")
        if actor is not None and (not isinstance(actor, str) or not re.fullmatch(r"r11:[\w~-]{1,100}", actor)):
            raise ValueError("演员编号无效")
        if any(not finite(row.get(k)) for k in ("x","z","yaw")):
            raise ValueError("家具坐标或朝向无效")
        seen.add(ident)
        items.append({k:row[k] for k in ("id","kind","actor","x","z","yaw")})
        items[-1].update(normalize_spatial(row, "家具"))
        if "hidden" in row:
            if type(row["hidden"]) is not bool:
                raise ValueError("家具隐藏状态无效")
            items[-1]["hidden"] = row["hidden"]
        if "seatPaused" in row:
            if type(row["seatPaused"]) is not bool:
                raise ValueError("家具暂停状态无效")
            items[-1]["seatPaused"] = row["seatPaused"]
        racing_seats = row.get("racingSeats")
        group_seats = row.get("groupSeats")
        seats = racing_seats if racing_seats is not None else group_seats
        if seats is not None:
            roles = NATIVE_GROUPS.get(row["kind"], {}).get("pairedRoles")
            if (actor is not None or row.get("occupant") is not None or not isinstance(seats, dict) or not seats
                    or (racing_seats is not None and (group_seats is not None or row["kind"] != RACING_KIND["id"]
                                                     or not seats.keys() <= RACING_ROLES.keys()))
                    or (racing_seats is None and (roles is None or seats.keys() != roles.keys()))):
                raise ValueError("多人互动席位无效")
            for ident in seats.values():
                if not isinstance(ident, str) or not re.fullmatch(r"[\w-]{1,80}", ident) or ident in occupants:
                    raise ValueError("演员不能重复占座")
                occupants.add(ident)
            elapsed = row.get("seatTime", 0)
            if not finite(elapsed) or elapsed < 0:
                raise ValueError("多人互动席位时间无效")
            items[-1]["racingSeats" if racing_seats is not None else "groupSeats"] = seats
            items[-1]["seatTime"] = elapsed
        if "seatTime" in row and row.get("actor") is None and row.get("occupant") is None and seats is None:
            raise ValueError("空家具不能保存席位时间")
        if row.get("actor") is not None and "seatTime" in row:
            if not finite(row["seatTime"]) or row["seatTime"] < 0:
                raise ValueError("席位时间无效")
            items[-1]["seatTime"] = row["seatTime"]
        occupant = row.get("occupant")
        if occupant is not None:
            if (actor is not None or not isinstance(occupant,str)
                    or not re.fullmatch(r"[\w-]{1,80}",occupant) or occupant in occupants
                    or (seat_kinds is not None and row["kind"] not in seat_kinds)):
                raise ValueError("该家具或演员不能重复占座")
            elapsed = row.get("seatTime",0)
            if not finite(elapsed) or elapsed < 0:
                raise ValueError("席位时间无效")
            items[-1].update(occupant=occupant,seatTime=elapsed)
            occupants.add(occupant)
    result = {"version":12, "roomSpec":room_spec, "items":items}
    if "surfaces" in data:
        result["surfaces"] = validate_surfaces(data["surfaces"], room_spec)
    if "scenePaused" in data:
        result["scenePaused"] = data["scenePaused"]
    if "actors" in data:
        if not isinstance(data["actors"], list):
            raise ValueError("自由演员列表无效")
        result["actors"] = []
        for row in data["actors"]:
            if not isinstance(row, dict):
                raise ValueError("自由演员无效")
            ident, model, clip = row.get("id"), row.get("model"), row.get("clipIndex")
            if not isinstance(ident,str) or not re.fullmatch(r"[\w-]{1,80}",ident) or ident in seen:
                raise ValueError("演员实例编号重复或无效")
            if not isinstance(model,str) or not re.fullmatch(r"(?:r11:[\w~-]{1,100}|local:[a-f0-9]{64})",model):
                raise ValueError("模型编号无效")
            source = row.get("motionSource", model)
            borrowed = source != model
            if borrowed and (not isinstance(source, str) or not re.fullmatch(r"(?:r11:[\w~-]{1,100}|local:[a-f0-9]{64})", source)):
                raise ValueError("借播动作来源编号无效")
            label = row.get("modelName", "")
            if not isinstance(label, str) or len(label) > 255:
                raise ValueError("模型显示名无效")
            if (borrowed or clip is not None) and (type(clip) is not int or clip < 0):
                raise ValueError("动作索引无效")
            if any(not finite(row.get(key)) for key in ("x","z","yaw","time")) or row["time"] < 0:
                raise ValueError("演员位置或时间无效")
            if type(row.get("playing")) is not bool:
                raise ValueError("演员朝向或播放状态无效")
            seen.add(ident)
            saved = {k:row.get(k) for k in ("id","model","clipIndex","time","playing","x","z","yaw")}
            saved.update(normalize_spatial(row, "演员"))
            saved["motionSource"] = source
            hidden_names = row.get("hiddenVehicleNames")
            if hidden_names is not None:
                if (not isinstance(hidden_names,list) or
                        any(not isinstance(name,str) or not 1 <= len(name) <= 255 for name in hidden_names) or
                        len(hidden_names) > 64):
                    raise ValueError("载具隐藏节点名无效")
                saved["hiddenVehicleNames"] = list(dict.fromkeys(hidden_names))
            if borrowed:
                own_clip, own_time = row.get("ownClipIndex"), row.get("ownTime", 0)
                if own_clip is not None and (type(own_clip) is not int or own_clip < 0):
                    raise ValueError("本人动作索引无效")
                if not finite(own_time) or own_time < 0:
                    raise ValueError("本人动作时间无效")
                saved.update(ownClipIndex=own_clip, ownTime=own_time)
            if label and model.startswith("local:"):
                saved["modelName"] = label
            result["actors"].append(saved)
    if not occupants.issubset({a["id"] for a in result.get("actors",[])}):
        raise ValueError("席位引用了布局中不存在的演员")
    models_by_actor = {a["id"]: a["model"] for a in result.get("actors", [])}
    if any(models_by_actor[ident] != "r11:" + RACING_ROLES[role]
           for item in items for role, ident in item.get("racingSeats", {}).items()):
        raise ValueError("赛车席位只接受对应赛车造型")
    for item in items:
        if not item.get("groupSeats"):
            continue
        group = NATIVE_GROUPS[item["kind"]]
        if not group.get("allowRetarget") and any(
                models_by_actor[ident] != group["pairedRoles"][role]["model"]
                for role, ident in item["groupSeats"].items()):
            raise ValueError("原班互动席位必须使用对应造型")
    if "camera" in data:
        cam = data["camera"]
        keys = ("x","y","z","theta","phi","radius")
        if not isinstance(cam,dict) or not all(finite(cam.get(k)) for k in keys) or cam["radius"] <= 0:
            raise ValueError("机位无效")
        result["camera"] = {k:cam[k] for k in keys}
    return result

def finite(value):
    return type(value) in (int, float) and -1e308 <= value <= 1e308


def normalize_spatial(row, label):
    """Validate and canonicalize one persisted furniture/actor transform."""
    values = {key: row.get(key, default) for key, default in (
        ("y",0), ("yaw",0), ("pitch",0), ("roll",0),
        ("scale",1), ("sx",1), ("sy",1), ("sz",1))}
    if not finite(values["y"]) or abs(values["y"]) > 30:
        raise ValueError(f"{label}高度无效")
    for key in ("yaw", "pitch", "roll"):
        if not finite(values[key]):
            raise ValueError(f"{label}旋转无效")
        values[key] %= 360
    if not finite(values["scale"]) or not 0.05 <= values["scale"] <= 5:
        raise ValueError(f"{label}整体缩放无效")
    for key in ("sx", "sy", "sz"):
        if not finite(values[key]) or not 0.01 <= values[key] <= 100:
            raise ValueError(f"{label}轴向缩放无效")
        if not 0.05 - 1e-9 <= values["scale"] * values[key] <= 5 + 1e-9:
            raise ValueError(f"{label}实际尺寸超出范围")
    return values


def file_stamp(stat):
    # On Windows Path.stat() and fstat() can report different st_ctime values.
    creation = getattr(stat, "st_birthtime_ns", stat.st_ctime_ns)
    return stat.st_mtime_ns, stat.st_size, creation, stat.st_dev, stat.st_ino


def asset_version(*state):
    return sha256(json.dumps((ASSET_CACHE_VERSION, state), separators=(",", ":")).encode()).hexdigest()[:24]


class CatalogLibrary(BASE["Library"]):
    # R12 only needs identities to render its picker. Validate a GLB on its first download.
    scan_errors = (ValueError, TypeError, KeyError, IndexError, AttributeError,
                   OverflowError, RecursionError, struct.error)

    def __init__(self, directories):
        super().__init__(directories)
        self.candidates = {}
        self.rejected = {}
        # Reuse the sidecar PNG/WebP already shipped beside each R11 GLB.
        # The cafe picker can show avatars without touching model bytes.
        self.icons = {}

    def discover_models(self):
        found = self.discover()
        self.candidates = {ident: paths[0] for ident, paths in found.items() if len(paths) == 1}
        current_paths = set(self.candidates.values())
        self.rejected = {path: stamp for path, stamp in self.rejected.items() if path in current_paths}

    def actor_choices(self):
        with self.lock:
            self.discover_models()
            rows = []
            self.icons = {}
            for ident, path in self.candidates.items():
                try:
                    stat = path.stat()
                    stamp = (stat.st_mtime_ns, stat.st_size)
                    if stat.st_size < 20 or self.rejected.get(path) == stamp:
                        continue
                    material = self.material_info(ident, stat)
                except (OSError, *self.scan_errors):
                    continue
                source = self.identity(ident, [path])
                name = source.get("sourceName", path.stem)
                version = material[0] if material else asset_version(file_stamp(stat))
                url = f"/models/{ident}?v={version}"
                row = {"id": "r11:" + ident, "name": source.get("label") or name,
                             "sourceName": name, "url": url, "library": True}
                motion_text = self.motion_text(path)
                if motion_text:
                    row["motionText"] = motion_text
                for ext in (".png", ".webp"):
                    icon = path.with_suffix(ext)
                    if icon.is_file() and icon.resolve().parent == path.resolve().parent:
                        self.icons["r11:" + ident] = icon
                        row["icon"] = f"/icons/r11:{ident}?v={icon.stat().st_mtime_ns:x}"
                        break
                rows.append(row)
            return sorted(rows, key=lambda row: row["sourceName"].casefold())

    def material_info(self, ident, stat):
        config = BASE["VEHICLE_TEXTURES"].get(self.archived.get(ident, {}).get("sourceName"))
        if not config:
            return None
        textures = []
        for spec in config["maps"].values():
            try:
                textures.append(file_stamp((R11 / spec["file"]).stat()))
            except FileNotFoundError:
                textures.append(None)
        return asset_version(file_stamp(stat), config, textures), config

    def material_variant(self, ident, path, material=None):
        with self.lock:
            if material is None:
                material = self.material_info(ident, path.stat())
                if material is None:
                    return None
            version, config = material
            key = path, version
            cached = self.material_cache.get(ident)
            if cached is None or cached[0] != key:
                cached = key, BASE["vehicle_material_variant"](path, config)
                self.material_cache[ident] = cached
            return cached[1]

    def prepare_model(self, ident):
        with self.lock:
            try:
                path = self.candidates.get(ident)
                if path is None or not path.is_file():
                    self.discover_models()
                    path = self.candidates.get(ident)
                if path is None:
                    return False
                # Check the target again in case the library changed after enumeration.
                if path.resolve().parent != path.parent:
                    return False
                stat = path.stat()
                stamp = (stat.st_mtime_ns, stat.st_size)
                if self.rejected.get(path) == stamp:
                    return False
                cached = self.cache.get(path)
                if cached is None or cached[0] != stamp:
                    try:
                        self.cache[path] = stamp, BASE["scan_model"](path, stat)
                    except self.scan_errors:
                        self.rejected[path] = stamp
                        return False
                self.rejected.pop(path, None)
                self.files[ident] = path
                return True
            except OSError:
                return False

    def motion_clips(self, ident):
        with self.lock:
            if not self.prepare_model(ident):
                return None
            path = self.files[ident]
            clips = self.cache[path][1]
            motion_text = self.motion_text(path)
            if motion_text:
                return [{**clip, **motion_text.get(clip["name"], {})} for clip in clips]
            return clips


LocalServer = _PORT_TOOLS["LocalServer"]

_r11_lock = threading.Lock()
def local_voice_signature():
    indexes = []
    for directory in LOCAL_VOICE_PACKS:
        path = directory / "index.json"
        try:
            stat = path.stat()
        except FileNotFoundError:
            continue
        indexes.append((path, stat.st_mtime_ns, stat.st_size))
    return tuple(indexes)


def load_local_voices(indexes):
    tables = []
    for name in ("角色语音触发规则05.json", "角色动作语音登记05.json"):
        path = PLAYER_TOOLS / name
        try:
            stat = path.stat()
        except FileNotFoundError:
            continue
        tables.append((path, stat.st_mtime_ns, stat.st_size))
    return merged_voice_index(indexes, tuple(tables))


@lru_cache(maxsize=1)
def merged_voice_index(indexes, tables):
    rules, exact = [], {}
    for path, _, _ in tables:
        table = BASE["read_json"](path)
        if table["schema"] != 1:
            raise ValueError("不支持的语音触发登记表版本")
        for rule in table.get("rules", []):
            rules.append((re.compile(rule["voicePattern"], re.I), rule["motions"]))
        for row in table.get("rows", []):
            exact.setdefault((row["model"], row["voiceId"]), set()).add(row["motion"])
    voices, files, hashes, seen, packs = [], {}, {}, set(), []
    fields = ("model", "file", "id", "name", "duration", "sourceLanguage", "characterID", "costumeID",
              "voiceGroup", "uniqueGroup", "voiceKind", "voiceEvent", "autoTrigger", "triggerEvents", "sourceIndex", "sha256", "contentId")
    for index, _, _ in indexes:
        pack = BASE["read_json"](index)
        if pack.get("schema") != "ba.r13.local-voice.v1":
            continue
        packs.append(index.parent.name)
        media = (index.parent / "media").resolve()
        for entry in pack["voices"]:
            name = entry["file"]
            if not re.fullmatch(r"[a-z0-9_-]+\.(?:ogg|opus|wav|mp3|m4a)", name):
                continue
            digest = entry["sha256"]
            if name in files:
                if hashes[name] != digest:
                    raise ValueError(f"语音文件名与内容指纹冲突 {name}")
            else:
                path = (media / name).resolve()
                if path.parent != media or not path.is_file():
                    continue
                files[name] = path
                hashes[name] = digest
            event = entry.get("sourceIndex") or entry["id"]
            key = (entry["model"], entry["sourceLanguage"], event.casefold(), digest)
            if key not in seen:
                seen.add(key)
                record = {field: entry[field] for field in fields if field in entry}
                if entry.get("sourceRelation") in ("CharacterVoice", "CharacterDialog"):
                    for pattern, motions in rules:
                        if pattern.search(event.rsplit("/", 1)[-1]):
                            aliases = entry.get("motionAliases", [])
                            if not isinstance(aliases, list) or not all(isinstance(name, str) and name for name in aliases):
                                raise ValueError(f"无效的语音原片异名 {entry['id']}")
                            record["motionCues"] = list(dict.fromkeys([*motions, *aliases]))
                            break
                authored = exact.get((entry["model"], entry["id"]))
                if authored:
                    record["exactMotions"] = sorted(authored)
                voices.append(record)
    data = {"schema":"ba.r13.local-voice.v1", "packs":packs, "voices":voices}
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), files


@lru_cache(maxsize=1)
def voice_index_tag(data):
    return '"' + sha256(data).hexdigest() + '"'


def ensure_r11_server(owner):
    with _r11_lock:
        if hasattr(owner, "studio_server"):
            return owner.studio_server.server_port
        server_type = BASE["ThreadingHTTPServer"]
        server = server_type((owner.server_address[0], 0), BASE["Handler"])
        server.serve_workbench_voice = Handler.serve_local_voice
        server.workbench_origin = owner.workbench_origin
        server.studio_group_furniture = studio_group_furniture
        server.library = BASE["Library"](BASE["default_library_roots"]())
        server.cafe_layout_file = R11 / "咖啡厅排演" / "我的组合.json"
        server.daemon_threads = True
        thread = threading.Thread(target=server.serve_forever,
                                  name="r11-studio", daemon=True)
        thread.start()
        owner.studio_server = server
        return server.server_port


def studio_group_furniture(installed, origin):
    scenes = []
    for entry in NATIVE_PREVIEWS.values():
        roles = list(entry["pairedRoles"].values())
        members = [role["model"].removeprefix("r11:") for role in roles]
        if not installed.issuperset(members):
            continue
        scenes.append({"id":entry["id"], "name":entry["name"], "furnitureId":entry["sourceId"],
                       "members":members, "owners":[role["label"] for role in roles],
                       "href":f'{origin}/interaction/furniture-group/?group={entry["id"]}'})
    if installed.issuperset(RACING_ROLES.values()) and all(
        (HERE / "家具演出/赛车机" / file).is_file() for file, _ in RACING_FILES.values()
    ):
        scenes.append({"id":RACING_KIND["id"], "name":RACING_KIND["name"], "furnitureId":211321,
                       "members":list(RACING_ROLES.values()), "owners":["日富美（赛车）","梓（赛车）"],
                       "href":origin + RACING_PREVIEW["href"]+"?scene=race"})
    return scenes

class Handler(BASE["Handler"]):
    def read_layout_bytes(self):
        for path in (self.server.layout, *self.server.legacy_layouts):
            try:
                return path.read_bytes()
            except FileNotFoundError:
                continue
        return None

    @staticmethod
    def layout_etag(data):
        return '"layout-empty"' if data is None else '"' + sha256(data).hexdigest() + '"'

    def do_POST(self):
        prefix = "/api/scene-control/"
        route = urlsplit(self.path).path
        if route == "/api/r12-layout/validate":
            if self.headers.get_content_type() != "application/json":
                return self.send_error(415)
            try:
                length = int(self.headers.get("Content-Length", 0))
                if not 0 < length <= 262144:
                    raise ValueError("布局大小无效")
                data = validate(json.loads(self.rfile.read(length)), self.server.kinds, self.server.seat_kinds)
            except (ValueError, TypeError, RecursionError):
                return self.cafe_json(400, {"error": "咖啡厅布局不完整，或所需家具未安装。"})
            return self.cafe_json(200, data)
        if route.startswith(prefix):
            return self.server.scene_broker.handle(self, route[len(prefix):])
        parent = getattr(super(), "do_POST", None)
        return parent() if parent else self.send_error(404)

    def do_GET(self):
        request = urlsplit(self.path)
        route = request.path
        if route == "/api/candidate-content":
            content = CAFE_CONTENT or BASE_ROOM_CONTENT
            return self.cafe_json(200, {key: content[key] for key in ("version","defaults","styles")})
        if route in CONTENT_MODULES:
            module = HERE / route[1:]
            if not module.is_file():
                module = CANDIDATE_CAFE / route[1:]
            if module.is_file():
                return self.reply(module.read_bytes(), "text/javascript; charset=utf-8")
            return self.send_error(404)
        if route.startswith("/candidate-assets/"):
            name = unquote(route.removeprefix("/candidate-assets/"))
            relative = Path(name)
            if name not in CONTENT_ASSETS or relative.is_absolute() or ".." in relative.parts:
                return self.send_error(404)
            path = (CANDIDATE_CAFE / "assets" / name).resolve()
            if CANDIDATE_CAFE not in path.parents or not path.is_file():
                return self.send_error(404)
            if path.suffix.lower() == ".glb":
                return self.serve_glb(path)
            if path.suffix.lower() == ".png":
                return self.reply(path.read_bytes(), "image/png")
            return self.send_error(404)
        if route.startswith(BASE["VICTORY_CLIP_PREFIX"]):
            return self.serve_glb(BASE["victory_clip_path"](route))
        if route == "/appearance-bridge":
            studio = getattr(self.server, "studio_server", None)
            if studio is None:
                return self.send_error(404)
            peer = f"http://{studio.server_address[0]}:{studio.server_port}"
            html = (f'<!doctype html><html><head><meta charset="utf-8"><meta name="ba-appearance-client" content="{peer}">'
                    '<script type="module" src="/appearance-bridge.js"></script></head><body></body></html>').encode()
            self.send_response(200)
            self.send_header("Content-Security-Policy", f"default-src 'none'; script-src 'self'; frame-ancestors {peer}")
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(html)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(html)
            return
        if route in ("/stage-export.js", "/stage-voice.js", "/voice-cues.js", "/stage-appearance.js", "/appearance-bridge.js", "/global-settings.js"):
            module = PLAYER_TOOLS / route[1:]
            if module.is_file():
                return self.reply(module.read_bytes(), "text/javascript; charset=utf-8")
            return self.send_error(404)
        if route.startswith("/voice-pack/"):
            return self.serve_local_voice(route.removeprefix("/voice-pack/"))
        if route.startswith("/studio/ex/"):
            return self.send_error(404)
        if route == "/stages":
            return self.stage_hub()
        if route == "/open-studio":
            port = ensure_r11_server(self.server)
            query = parse_qs(request.query)
            suffix = "?empty=1" if query.get("empty") == ["1"] else ""
            url = f"http://{self.server.server_address[0]}:{port}/{suffix}"
            if query.get("resolve") == ["1"]:
                return self.cafe_json(200, {"url": url})
            self.send_response(302)
            self.send_header("Location", url)
            self.end_headers()
            return
        if route in ("/interaction/tea", "/interaction/tea/"):
            # Resolve the live R11 server instead of guessing its random port.
            # The inventory link opens a new tab, so the R12 room/layout stays intact.
            port = ensure_r11_server(self.server)
            self.send_response(302)
            self.send_header("Location", f"http://{self.server.server_address[0]}:{port}/interaction/tea")
            self.end_headers()
            return
        if route == "/interaction/source-furniture/":
            scene = parse_qs(request.query).get("scene", [""])[0]
            entry = next((row for row in BASE["single_seats"]()["scenes"]
                          if row.get("previewOnly") and row["id"] == scene), None)
            if not entry:
                return self.send_error(404)
            port = ensure_r11_server(self.server)
            args = urlencode({"interaction":scene,"actor":entry["defaultActor"],"time":0})
            self.send_response(302)
            self.send_header("Location", f"http://{self.server.server_address[0]}:{port}/interaction/single?{args}")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if route in ("/interaction/racing", "/interaction/racing/"):
            if not self.racing_preview_available():
                return self.cafe_json(404, {"error": "赛车机预览需要已安装的赛车梓和赛车日富美造型。"})
            if route.endswith("/"):
                return self.reply((HERE / "家具演出/赛车机/index.html").read_bytes(), "text/html; charset=utf-8")
            self.send_response(302)
            self.send_header("Location", "/interaction/racing/" + ("?" + request.query if request.query else ""))
            self.end_headers()
            return
        if route in ("/interaction/furniture-group/", "/interaction/furniture-group/scene.json"):
            group = parse_qs(request.query).get("group", [""])[0]
            entry = next((entry for entry in self.available_native_groups(include_previews=True) if entry["id"] == group), None)
            if entry is None:
                return self.cafe_json(404, {"error": "原班家具场景或所需造型未安装。"})
            if route.endswith("scene.json"):
                return self.cafe_json(200, entry)
            return self.reply((HERE / "家具演出/赛车机/index.html").read_bytes(), "text/html; charset=utf-8")
        if route == "/api/r12":
            return self.cafe_json(200,{"app":"ANI-002/R12","version":12,"freeActors":1,"localModels":1,"localMotionSources":1,"seatLinks":1,"walkToSeat":1,"actorIndex":1,"objectPerformances":1,"roomTransport":1,"placementHandles":1,"instanceScale":1,"spatialHandles":1,"r11Lazy":1,"emptyStudio":1,"sceneControl":1,"assetCache":ASSET_CACHE_VERSION,"stagesPath":"/stages","workbench":self.server.workbench,"launcherIdentity":self.server.launcher_identity})
        if route == "/shared/device-input.js":
            return self.reply((HERE.parent / "R13_PC候选/global-settings.js").read_bytes(), "text/javascript; charset=utf-8")
        if route == "/api/stage-actors":
            return self.cafe_json(200, {"actors": [
                {"id": row["id"].removeprefix("r11:"), "label": row["name"], "sourceName": row["sourceName"]}
                for row in self.server.library.actor_choices()
            ]})
        if re.fullmatch(r"/stage-models/[\w~-]{1,100}", route):
            ident = route.rsplit("/", 1)[-1]
            library = self.server.library
            with library.lock:
                path = library.files[ident] if library.prepare_model(ident) else None
            return self.serve_glb(path, ident, request.query)
        if route == "/api/r12-actors":
            return self.cafe_json(200, {"actors": self.server.library.actor_choices()})
        if route in ("/room-config.json", "/room20-config.json"):
            layout = room_config(route)
            layout.setdefault("decor", []).extend(row for _, row, _ in self.server.preview_furniture.values())
            if self.racing_preview_available():
                layout.setdefault("decor", []).append(RACING_KIND)
            layout.setdefault("decor", []).extend(self.available_native_groups())
            if getattr(self.server, "expanded_catalog", False):
                layout["decor"].extend(CAFE_CONTENT.get("decor", ()))
            return self.cafe_json(200, layout)
        if route == "/furniture-index.json":
            catalog_file = HERE / "家具目录.json"
            localized_file = HERE / "家具中文名.json"
            rows = BASE["read_json"](catalog_file) if catalog_file.is_file() else []
            rows.extend({"id": catalog_id, "name": row["name"], "prefab": row["id"],
                         "type": "Decoration", "ready": row["id"]}
                        for _, row, catalog_id in self.server.preview_furniture.values())
            localized = BASE["read_json"](localized_file) if localized_file.is_file() else {}
            ids = {row["id"] for row in rows}
            prefabs = {row["prefab"].casefold() for row in rows}
            rows.extend(row for row in localized.get("supplementRows", [])
                        if row["id"] not in ids and row["prefab"].casefold() not in prefabs)
            names = localized.get("names", {})
            unavailable = localized.get("roomUnavailableNotes", {})
            racing_preview = self.racing_preview_available() if any(row["id"] == 211321 for row in rows) else False
            previews_by_furniture = {}
            for entry in self.available_native_groups(include_previews=True):
                previews_by_furniture.setdefault(entry["sourceId"], []).append(entry)
            for row in rows:
                translated = names.get(str(row["id"]))
                if translated:
                    row["originalName"], row["name"] = row["name"], translated
                if row["id"] == 211321 and racing_preview:
                    row.update(independentPreview=RACING_PREVIEW, ready=RACING_KIND["id"])
                for entry in previews_by_furniture.get(row["id"], []):
                    actors = [role["label"] for role in entry["pairedRoles"].values()]
                    if not entry.get("previewOnly"):
                        row.setdefault("roomGroups", []).append({"id":entry["id"], "name":entry["name"]})
                        if not row.get("ready"):
                            row.update(ready=entry["id"], roomGroupActors=actors)
                    row.setdefault("independentPreviews", []).append({
                        "href": f'/interaction/furniture-group/?group={entry["id"]}',
                        "label": ("预览 " + entry["name"]) if entry.get("previewOnly") else "预览原班互动",
                        "detail": "独立预览 · " + "、".join(actors),
                        "aliases": [entry["name"], *actors],
                    })
                if not row.get("ready") and str(row["id"]) in unavailable:
                    row["roomUnavailableNote"] = unavailable[str(row["id"])]
            if getattr(self.server, "expanded_catalog", False):
                add_content_to_inventory(rows, self.server.original_kinds)
            return self.cafe_json(200, rows)
        if re.fullmatch(r"/api/r12-motion/[\w~-]{1,100}", route):
            clips = self.server.library.motion_clips(route.rsplit("/", 1)[-1])
            if clips is None:
                return self.cafe_json(404, {"error": "动作来源无法读取"})
            return self.cafe_json(200, {"clips": [clip for clip in clips if clip["ready"]]})
        if route.startswith("/models/"):
            ident = route[len("/models/"):]
            library = self.server.library
            with library.lock:
                path = library.files[ident] if library.prepare_model(ident) else None
            return self.serve_glb(path, ident, request.query)
        if re.fullmatch(r"/furnish/[a-z0-9_-]+\.glb",route):
            supplied = self.server.preview_furniture.get(route)
            if supplied:
                path = supplied[0]
                return self.serve_glb(path if path.resolve() == path else None)
            name=route.rsplit("/",1)[1][:-4]
            path=HERE / "房间模块" / (name+'.glb') if route in self.server.decor else None
            return self.serve_glb(path)
        if route.startswith("/seat-assets/"):
            name = unquote(route[len("/seat-assets/"):])
            if name.endswith(".glb"):
                path = (SEAT_ASSETS / name).resolve()
                return self.serve_glb(path if path.is_relative_to(SEAT_ASSETS) else None)
        if re.fullmatch(r"/furniture-previews/[A-Za-z0-9_-]+\.webp", route):
            name = route.rsplit('/', 1)[1]
            path = (HERE / "家具预览" / name).resolve()
            if path.parent == (HERE / "家具预览").resolve() and path.is_file():
                return self.reply(path.read_bytes(), "image/webp")
            return self.send_error(404)
        single = SINGLE_FILES.get(route)
        if single and single[1] == GLB_MIME:
            return self.serve_glb(single[0])
        if route in FILES:
            name, mime = FILES[route]
            path = HERE / name
            if mime == GLB_MIME:
                return self.serve_glb(path)
            if path.is_file():
                self.reply(path.read_bytes(), mime)
            else:
                self.send_error(404)
        elif route == "/api/r12-layout":
            try:
                with self.server.layout_lock:
                    raw = self.read_layout_bytes()
                data = None if raw is None else validate(
                    json.loads(raw.decode("utf-8")), self.server.kinds, self.server.seat_kinds)
                self.cafe_json(200, data, etag=self.layout_etag(raw))
            except (ValueError, TypeError, OSError):
                self.cafe_json(422,{"error":"现有 R12 布局暂不可读取"})
        elif route == "/api/cafe-layout":
            self.send_error(404)
        else:
            super().do_GET()

    def serve_local_voice(self, name):
        try:
            index, files = load_local_voices(local_voice_signature())
            if name == "index.json":
                tag = voice_index_tag(index)
                matched = tag in self.headers.get("If-None-Match", "").split(", ")
                self.protocol_version = "HTTP/1.1"
                self.send_response(304 if matched else 200)
                self.send_header("Connection", "close")
                self.send_header("ETag", tag)
                self.send_header("Cache-Control", "no-cache")
                if not matched:
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Content-Length", str(len(index)))
                self.end_headers()
                if not matched:
                    self.wfile.write(index)
                return
            path = files.get(name)
            if path is not None:
                return self.serve_static_file(path, LOCAL_VOICE_TYPES[path.suffix])
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
            return
        except (OSError, KeyError, TypeError, ValueError):
            return self.send_error(503, "Local voice library unavailable")
        return self.send_error(404)

    def racing_preview_available(self):
        if not all((HERE / "家具演出/赛车机" / file).is_file() for file, _ in RACING_FILES.values()):
            return False
        library = self.server.library
        with library.lock:
            library.discover_models()
            return set(RACING_ROLES.values()) <= library.candidates.keys()

    def available_native_groups(self, include_previews=False):
        groups = NATIVE_PREVIEWS if include_previews else NATIVE_GROUPS
        if not groups:
            return []
        library = self.server.library
        with library.lock:
            library.discover_models()
            return [entry for entry in groups.values() if all(
                role["model"].removeprefix("r11:") in library.candidates for role in entry["pairedRoles"].values())]

    def serve_glb(self, path, ident=None, query=""):
        try:
            if path is None or not path.is_file():
                return self.send_error(404)
            with path.open("rb") as stream:
                stat = os.fstat(stream.fileno())
                material = self.server.library.material_info(ident, stat) if ident is not None else None
                version = material[0] if material else asset_version(file_stamp(stat))
                tag = f'"r12-glb-{version}"'
                cache = "private, no-cache"
                if ident is not None and query == f"v={version}":
                    cache = "private, max-age=3600, immutable"
                tags = {value.strip().removeprefix("W/")
                        for header in self.headers.get_all("If-None-Match", ()) for value in header.split(",")}
                if tag in tags or "*" in tags:
                    return self.glb_headers(304, tag, cache)
                variant = self.server.library.material_variant(ident, path, material) if material else None
                self.glb_headers(200, tag, cache, len(variant[1]) if variant else stat.st_size)
                if variant:
                    self.wfile.write(variant[1])
                else:
                    shutil.copyfileobj(stream, self.wfile)
        except (FileNotFoundError, IsADirectoryError):
            self.send_error(404)
        except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
            pass

    def glb_headers(self, status, tag, cache, size=None):
        # Chromium uses ETag-only validators on HTTP/1.1 responses.
        self.protocol_version = "HTTP/1.1"
        self.send_response(status)
        self.send_header("Connection", "close")
        self.send_header("ETag", "W/" + tag)
        self.send_header("Cache-Control", cache)
        if size is not None:
            self.send_header("Content-Type", GLB_MIME)
            self.send_header("Content-Length", str(size))
        self.end_headers()

    def stage_hub(self):
        return self.reply((HERE / "stages.html").read_bytes(), "text/html; charset=utf-8")

    def do_PUT(self):
        if urlsplit(self.path).path != "/api/r12-layout":
            return self.send_error(404)
        if self.headers.get_content_type() != "application/json":
            return self.send_error(415)
        try:
            length = int(self.headers.get("Content-Length",0))
            if not 0 < length <= 262144:
                raise ValueError("布局大小无效")
            data = validate(json.loads(self.rfile.read(length)), self.server.kinds,self.server.seat_kinds)
        except (ValueError,TypeError,RecursionError):
            return self.cafe_json(400,{"error":"家具、演员或摆位格式无效"})
        temp = None
        raw = json.dumps(data,ensure_ascii=False,indent=2).encode("utf-8")
        try:
            expected = self.headers.get("If-Match")
            with self.server.layout_lock:
                current = self.layout_etag(self.read_layout_bytes()) if expected is not None else None
                if expected is None or expected == current:
                    with NamedTemporaryFile(mode="wb",dir=self.server.layout.parent,delete=False) as file:
                        temp = Path(file.name)
                        file.write(raw)
                    os.replace(temp,self.server.layout)
        except OSError:
            return self.cafe_json(500,{"error":"布局写入失败"})
        finally:
            if temp is not None:
                temp.unlink(missing_ok=True)
        if expected is not None and expected != current:
            return self.cafe_json(412,{"error":"布局已经由另一个窗口更新"},etag=current)
        self.cafe_json(200,{"ok":True},etag=self.layout_etag(raw))

if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    # Keep a stable origin for the browser's private model store across restarts.
    parser.add_argument("--port",type=int,default=16874)
    parser.add_argument("--no-open",action="store_true")
    parser.add_argument("--layout-file",type=Path)
    parser.add_argument("--workbench",action="store_true")
    parser.add_argument("--lan-host", help=argparse.SUPPRESS)
    args=parser.parse_args()
    host=args.lan_host or "127.0.0.1"
    layout= args.layout_file.resolve() if args.layout_file else HERE/("我的排演工作台.json" if args.workbench else "我的咖啡厅_本机模型.json")
    dependencies = [R11_SERVICE, HERE / "scene_broker.py", HERE / "scene-contract.json"]
    if CAFE_CONTENT:
        dependencies.append(CANDIDATE_CONTENT)
    mode="workbench" if args.workbench else "cafe"
    if args.lan_host:
        mode=f"{mode}@{host}"
    identity=service_identity(Path(__file__),mode,layout,dependencies)
    httpd,port=_PORT_TOOLS["open_instance"](Handler,args.port,identity,host=host)
    if httpd is None:
        destination=f"http://{host}:{port}/"+("stages" if args.workbench else "")
        print(destination,flush=True)
        if not args.no_open:webbrowser.open(destination)
        raise SystemExit(0)
    with httpd as server:
        server.scene_broker=runpy.run_path(str(HERE/"scene_broker.py"))["SceneBroker"]()
        server.workbench=args.workbench
        server.workbench_origin=f"http://{host}:{server.server_port}"
        server.layout=layout
        server.layout_lock=threading.Lock()
        server.launcher_identity=identity
        server.legacy_layouts=[] if args.layout_file or args.workbench else [HERE/"我的咖啡厅_演员.json", HERE/"我的咖啡厅.json"]
        server.library=CatalogLibrary(BASE["default_library_roots"]())
        fixed_seats = {"desk", "bench"} if BASE["R09_PREVIEW"] else set()
        server.seat_kinds = fixed_seats | {
            row["id"] for row in BASE["single_seats"]()["scenes"] if not row.get("previewOnly")
        }
        server.kinds=set(server.seat_kinds)
        server.preview_furniture=preview_furniture()
        server.kinds.update(row["id"] for _, row, _ in server.preview_furniture.values())
        decor=room_config().get("decor",[])
        server.kinds.update(r["id"] for r in decor)
        if all((HERE / "家具演出/赛车机" / file).is_file() for file, _ in RACING_FILES.values()):
            server.kinds.add(RACING_KIND["id"])
        server.kinds.update(NATIVE_GROUPS)
        server.original_kinds = frozenset(server.kinds)
        server.expanded_catalog = bool(CAFE_CONTENT)
        extra_decor = CAFE_CONTENT.get("decor", ())
        server.kinds.update(r["id"] for r in extra_decor)
        server.decor={r["furniture"] for r in (*decor, *extra_decor)}
        url=f"{server.workbench_origin}/"
        if args.workbench:url+="stages"
        print(url,flush=True)
        if not args.no_open:
            webbrowser.open(url)
        server.serve_forever()
