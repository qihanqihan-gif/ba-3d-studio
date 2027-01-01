"""R12 local JP asset viewer. R11 supplies the actor library and furniture player."""
import argparse
from collections import defaultdict
from functools import lru_cache
import json
import math
from hashlib import file_digest, sha1, sha256
import os
import struct
from pathlib import Path, PurePosixPath
import re
import runpy
import shutil
import socket
import threading
import time
from http.server import ThreadingHTTPServer
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote, unquote, urlencode, urljoin, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
import webbrowser

HERE = Path(__file__).resolve().parent
APP = HERE.parent
PATHS = runpy.run_path(str(APP / "paths.py"))
LIBRARY = runpy.run_path(str(APP / "library_paths.py"))
R11 = APP / "studio"
R11_SERVICE = R11 / "studio_server.py"
BASE = runpy.run_path(str(R11_SERVICE))
ASSET_LIBRARY = BASE["ASSET_LIBRARY"]
ASSET_PREVIEWS = BASE["ASSET_PREVIEWS"]
USE_SHARED_ASSETS = True
_PORT_TOOLS = runpy.run_path(str(HERE / "ports.py"))
service_identity = _PORT_TOOLS["service_identity"]
ASSET_CACHE_VERSION = 2
GLB_MIME = "model/gltf-binary"
ASSET_ROOT = PATHS["asset_root"]()
# One GLB may reach 256 MiB: community packs already ship models well past the
# old 40 MiB guess, and the format's own length field allows far more.  Archives
# keep a separate, smaller ceiling so a single import cannot expand into a
# multi-hundred-MiB buffer on top of the compressed body.
ASSET_MAX_BYTES = 256 * 1024 * 1024
ASSET_ZIP_MAX_BYTES = 80 * 1024 * 1024
MANIFEST_MAX_BYTES = 2 * 1024 * 1024
ASSET_BATCH_LIMIT = 5
ASSET_LOCK = threading.Lock()
WINDOWS_RESERVED_NAMES = {"CON", "PRN", "AUX", "NUL",
                         *(f"COM{n}" for n in range(1, 10)),
                         *(f"LPT{n}" for n in range(1, 10))}
NAMED_SCENES = {
    "/api/r12-layouts": ("咖啡厅", "cafe"),
    "/api/free-stage-scenes": ("自由舞台", "free-stage"),
}
NAMED_LAYOUT_MAX_BYTES = 262144
SEAT_ASSETS = PATHS["asset_category"]("furniture").resolve()
SHARED = APP / "shared"
CANDIDATE_CAFE = HERE
CANDIDATE_CONTENT = CANDIDATE_CAFE / "room-content.json"
CAFE_CONTENT = BASE["read_json"](CANDIDATE_CONTENT) if CANDIDATE_CONTENT.is_file() else {}
BASE_ROOM_CONTENT = {
    "version": "R12 base room",
    "defaults": {"wall": "default", "floor": "default"},
    "styles": {
        "wall": [
            {"id": "my_defaultroom_wall_right", "catalogId": 1, "label": "灰白混凝土 · 蓝护墙板"},
            {"id": "original-wall-sage", "catalogId": "original-wall-sage", "label": "浅松绿墙面",
             "palette": {"wall_plaster": "#c0d2c2"}},
        ],
        "floor": [
            {"id": "my_defaultroom_tile", "catalogId": 2, "label": "暖砂地砖"},
            {"id": "original-floor-slate", "catalogId": "original-floor-slate", "label": "灰青地砖",
             "palette": {"floor_tile_0": "#a8bbbc", "floor_tile_grout": "#8ba2a3"}},
        ],
        "background": [],
    },
}
CONTENT_ASSETS = frozenset(CAFE_CONTENT.get("assets", ()))
CONTENT_STYLES = {kind: {row["id"] for row in rows} for kind, rows in (CAFE_CONTENT or BASE_ROOM_CONTENT)["styles"].items()}
CONTENT_MODULES = {"/candidate-placement.js", "/candidate-surfaces.js", "/candidate-wander.js"}
LOCAL_VOICE_PACK = PATHS["asset_category"]("voice")
LOCAL_VOICE_PACKS = (LOCAL_VOICE_PACK,)
LOCAL_VOICE_TYPES = {".ogg": "audio/ogg", ".opus": "audio/ogg", ".wav": "audio/wav",
                     ".mp3": "audio/mpeg", ".m4a": "audio/mp4"}
SINGLE_FILES = dict(BASE.get("R09_PREVIEW", {}).get("single", {}).get("FILES", {}))
RECORDING_SEATS = HERE / "performances" / "recording-seats"
RECORDING_SEAT_CATALOG = RECORDING_SEATS / "catalog.json"
if RECORDING_SEAT_CATALOG.is_file():
    for filename in ("desk.glb", "bench.glb", "shiroko.glb", "shiroko-halo.glb",
                     "CH0181.glb", "CH0181_halo.glb", "CH0193.glb", "CH0193_halo.glb",
                     "effects-sprites.glb", "effects-emitters.json", "desk-events.json",
                     "timeline.json", "bench-motion.json", "shiroko-halo-source.json", "effects.js"):
        path = RECORDING_SEATS / filename
        if path.is_file():
            mime = {".glb": GLB_MIME, ".json": "application/json", ".js": "text/javascript; charset=utf-8"}
            SINGLE_FILES.setdefault("/" + filename, (path, mime[path.suffix]))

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
    "/motion-effects.js": (str(SHARED / "motion-effects.js"), "text/javascript; charset=utf-8"),
    "/room-victory.js": ("room-victory.js", "text/javascript; charset=utf-8"),
    "/room-scene-control.js": ("room-scene-control.js", "text/javascript; charset=utf-8"),
    "/room-actor-state.js": ("room-actor-state.js", "text/javascript; charset=utf-8"),
    "/material-fixes.js": ("material-fixes.js", "text/javascript; charset=utf-8"),
    "/material-fixes.json": ("material-fixes.json", "application/json"),
    "/": ("index.html", "text/html; charset=utf-8"),
    "/room.js": ("room.js", "text/javascript; charset=utf-8"),
    "/room-wall-openings.js": ("room-wall-openings.js", "text/javascript; charset=utf-8"),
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
    "/room.glb": ("rooms/room.glb", GLB_MIME),
    "/room-config.json": ("rooms/room-config.json", "application/json"),
    "/room20.glb": ("rooms/display_20x20/room.glb", GLB_MIME),
    "/room20-config.json": ("rooms/display_20x20/room-config.json", "application/json"),
    "/room20-initial.json": ("rooms/display_20x20/room-initial.json", "application/json"),
    "/furniture-index.json": ("furniture-catalog.json", "application/json"),
    "/furniture-previews/desk.png": ("rooms/previews/desk.png", "image/png"),
    "/furniture-previews/workdesk.png": ("rooms/previews/workdesk.png", "image/png"),
    "/furniture-previews/beachswing.png": ("rooms/previews/beachswing.png", "image/png"),
    "/furniture-previews/bench.png": ("rooms/previews/bench.png", "image/png"),
    "/model-import-guide.md": ("model-import-guide.md", "text/markdown; charset=utf-8"),
}
RACING_FILES = {
    "": ("index.html", "text/html; charset=utf-8"),
    "manifest.json": ("manifest.json", "application/json"),
    "device.glb": ("my_event097_racinggame.glb", GLB_MIME),
    "vendor/LICENSE": ("vendor/LICENSE", "text/plain; charset=utf-8"),
}
RACING_FILES.update({url: (("vendor/" if url.startswith("vendor/") else "") + url.rsplit("/", 1)[-1], "text/javascript; charset=utf-8") for url in (
    "player.js", "vendor/three.module.js", "vendor/three.core.js", "vendor/OrbitControls.js",
    "vendor/loaders/GLTFLoader.js", "vendor/utils/BufferGeometryUtils.js",
)})
FILES.update({"/interaction/racing/" + url: ("performances/racing/" + file, mime)
              for url, (file, mime) in RACING_FILES.items()})
def racing_asset(name):
    bundled = HERE / "performances/racing" / name
    if bundled.is_file():
        return bundled
    if USE_SHARED_ASSETS and name in {"manifest.json", "my_event097_racinggame.glb"}:
        for root in PERFORMANCES.roots():
            if path := PERFORMANCES.file(root, LIBRARY["rel"](root, "performance", "赛车机", name)):
                return path
    return None


def racing_files_ready():
    required = ("index.html", "player.js", "manifest.json", "my_event097_racinggame.glb")
    return all(map(racing_asset, required))


NATIVE_GROUP_URL = "/interaction/native-group/"
NATIVE_PREVIEWS = {}
PERFORMANCES = BASE["PERFORMANCES"]


def native_preview_definitions():
    external, _ = PERFORMANCES.native_previews() if USE_SHARED_ASSETS else ({}, {})
    entries = {**external, **NATIVE_PREVIEWS}
    for ident in room_placeable:
        if ident in entries:
            entries[ident] = {**entries[ident], "previewOnly": False, "allowRetarget": ident in room_retarget}
            if mount := room_seat_plan.get("wallMounts", {}).get(ident):
                entries[ident].update(placementLayer="wall", wallMount=mount)
            if unnamed := room_seat_plan.get("unboundAccessoryNames", {}).get(ident):
                entries[ident]["pairedRoles"] = {role: {**value, "unboundAccessoryNames": unnamed[role]} if role in unnamed else value
                                                  for role,value in entries[ident]["pairedRoles"].items()}
    return entries

room_seat_file = APP / "studio" / "seat_rig" / "seat-contact.json"
room_seat_plan = BASE["read_json"](room_seat_file) if room_seat_file.is_file() else {}
room_placeable = set(room_seat_plan.get("placeable", []))
room_retarget = set(room_seat_plan.get("retarget", []))
for folder, entry, assets in BASE["native_furniture_groups"]():
    if entry["id"] in room_placeable:
        entry = {**entry, "previewOnly": False, "allowRetarget": entry["id"] in room_retarget}
        mount = room_seat_plan.get("wallMounts", {}).get(entry["id"])
        if mount:
            entry.update(placementLayer="wall",wallMount=mount)
        unnamed = room_seat_plan.get("unboundAccessoryNames", {}).get(entry["id"], {})
        if unnamed:
            entry["pairedRoles"] = {role: {**value, "unboundAccessoryNames": unnamed[role]} if role in unnamed else value
                                    for role, value in entry["pairedRoles"].items()}
    NATIVE_PREVIEWS[entry["id"]] = {**entry, "furniture": NATIVE_GROUP_URL + entry["device"]}
    FILES.update({NATIVE_GROUP_URL + file: ((folder / file).relative_to(HERE).as_posix(), GLB_MIME) for file in assets})
NATIVE_GROUPS = {ident: entry for ident, entry in NATIVE_PREVIEWS.items() if not entry.get("previewOnly")}
FILES[NATIVE_GROUP_URL + "manifest.json"] = ("performances/native/manifest.json", "application/json")
_APP_CAFE_CONTENT = CAFE_CONTENT
_APP_NATIVE_GROUPS = dict(NATIVE_GROUPS)

# Requests arrive on several threads. The rebuilt material state is shared, so the
# rebuild runs under one lock and only touches the shared containers when the
# underlying content really changed; otherwise concurrent readers would see it empty.
_MATERIAL_REFRESH_LOCK = threading.Lock()

def refresh_material_content(server=None):
    global CAFE_CONTENT, CONTENT_STYLES, CONTENT_ASSETS
    with _MATERIAL_REFRESH_LOCK:
        external, _ = PERFORMANCES.appearance() if USE_SHARED_ASSETS else ({}, {})
        base = _APP_CAFE_CONTENT or BASE_ROOM_CONTENT
        if external:
            styles = {}
            for kind in set(base.get("styles", {})) | set(external.get("styles", {})):
                current = list(base.get("styles", {}).get(kind, []))
                ids = {row["id"] for row in current}
                styles[kind] = current + [row for row in external.get("styles", {}).get(kind, []) if row["id"] not in ids]
            CAFE_CONTENT = {**base, **external, "styles": styles}
        else:
            CAFE_CONTENT = _APP_CAFE_CONTENT
        effective = CAFE_CONTENT or BASE_ROOM_CONTENT
        CONTENT_STYLES = {kind: {row["id"] for row in rows} for kind, rows in effective["styles"].items()}
        CONTENT_ASSETS = frozenset(CAFE_CONTENT.get("assets", ()))
        groups = {**_APP_NATIVE_GROUPS, **{key: row for key,row in native_preview_definitions().items() if not row.get("previewOnly")}}
        if NATIVE_GROUPS.keys() != groups.keys() or any(NATIVE_GROUPS[key] != row for key, row in groups.items()):
            NATIVE_GROUPS.clear()
            NATIVE_GROUPS.update(groups)
        if server is not None:
            previous = getattr(server, "material_kinds", set())
            extra = {row["id"] for row in CAFE_CONTENT.get("decor", ())}
            legacy_seats = {row["id"] for row in PERFORMANCES.legacy_catalog().get("scenes", [])}
            material = set(groups) | extra | legacy_seats
            # material_kinds keeps the external part only, so compare like with like.
            external_kinds = material - set(_APP_NATIVE_GROUPS)
            if previous != external_kinds:
                server.kinds.difference_update(previous)
                server.kinds.update(material)
                server.material_kinds = external_kinds
            previous_seats = getattr(server, "material_legacy_seats", set())
            if previous_seats != legacy_seats:
                server.seat_kinds.difference_update(previous_seats)
                server.seat_kinds.update(legacy_seats)
                server.material_legacy_seats = legacy_seats
            server.original_kinds = frozenset(server.kinds)
            server.expanded_catalog = bool(CAFE_CONTENT)


# Front-end files never read the rebuilt material state, so those requests skip the
# disk walk; only data routes and mounted material paths need it. Candidate assets
# stay in because /candidate-assets/ is filtered through CONTENT_ASSETS.
_MATERIAL_INDEPENDENT_SUFFIXES = (".js", ".css", ".html", ".png", ".webp", ".svg", ".ico", ".woff2", ".gif")

def _needs_material_refresh(route):
    if route.startswith("/candidate-assets/"):
        return True
    return not route.lower().endswith(_MATERIAL_INDEPENDENT_SUFFIXES)

_MATERIAL_ASSET_SCOPES = ("/material-assets/", "/material-previews/", "/interaction/")

def _is_material_asset_route(route):
    """Mirror PERFORMANCES.material_asset's own scopes so unrelated requests skip it.

    Its legacy single-seat samples are one-segment .glb/.json names, hence the coarse
    suffix test: it stays a superset of that allow-list, so no resolvable route is lost.
    """
    if route.startswith(_MATERIAL_ASSET_SCOPES):
        return True
    return route.count("/") == 1 and route.endswith((".glb", ".json"))


SURFACE_ASSETS = HERE / "surfaces" / "assets"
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
        if (HERE / "rooms" / Path(row["furniture"]).name).is_file()
    ]
    known = {row["id"] for row in layout["decor"]}
    layout["decor"].extend(row for row in PERFORMANCES.legacy_catalog().get("scenes", []) if row["id"] not in known)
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
    "/free-stage/": ("../free_stage/index.html", "text/html; charset=utf-8"),
    "/free-stage/stage.js": ("../free_stage/stage.js", "text/javascript; charset=utf-8"),
    "/free-stage/touch-stage.js": ("../free_stage/touch-stage.js", "text/javascript; charset=utf-8"),
    "/free-stage/stageprops91.js": ("../free_stage/stageprops91.js", "text/javascript; charset=utf-8"),
    "/carry104.js": ("../studio/carry104.js", "text/javascript; charset=utf-8"), "/studio/props.js": ("../studio/props.js", "text/javascript; charset=utf-8"),
    "/tone65.js": ("../studio/wardrobe/tone65.js", "text/javascript; charset=utf-8"), "/tone65_v2.js": ("../studio/wardrobe/tone65_v2.js", "text/javascript; charset=utf-8"), "/tone103.js": ("../studio/wardrobe/tone103.js", "text/javascript; charset=utf-8"), "/studio/wrist61.js": ("../studio/wrist61.js", "text/javascript; charset=utf-8"),
    "/studio/attachments.js": ("../studio/attachments.js", "text/javascript; charset=utf-8"),
    "/studio/actor-cues.js": ("../studio/actor-cues.js", "text/javascript; charset=utf-8"),
    "/resources/": ("assets.html", "text/html; charset=utf-8"),
    "/asset-thumbnail.js": ("asset-thumbnail.js", "text/javascript; charset=utf-8"),
    "/asset-launcher.js": ("asset-launcher.js", "text/javascript; charset=utf-8"),
    "/asset-launcher.css": ("asset-launcher.css", "text/css; charset=utf-8"),
    "/asset-hub.js": ("asset-hub.js", "text/javascript; charset=utf-8"),
    "/asset-hub.css": ("asset-hub.css", "text/css; charset=utf-8"),
    "/asset-hub-viewer.js": ("../vendor/model-viewer.min.js", "text/javascript; charset=utf-8"),
    "/demo/": ("presets.html", "text/html; charset=utf-8"),
    "/presets/cafe.json": ("presets/cafe.json", "application/json"),
})


# A remote file may hop through unrelated public hosts on the way out: Hub
# mirrors answer with a cache URL, Release pages point at object storage, and
# self-hosted CDNs do the same.  Redirects are therefore followed, but under
# our own control -- urllib is not allowed to chase them silently, because each
# hop has to pass the same scheme and public/private test as the first request.
_ASSET_MAX_REDIRECTS = 5


class _NoAssetRedirect(HTTPRedirectHandler):
    """Hand 3xx responses back to the caller instead of following them here."""

    def http_error_302(self, request, fp, code, msg, headers):
        return fp

    http_error_301 = http_error_303 = http_error_305 = http_error_307 = http_error_308 = http_error_302


_ASSET_OPENER = build_opener(_NoAssetRedirect)


def _asset_url(value):
    if not isinstance(value, str) or len(value) > 2048:
        raise ValueError("下载地址无效")
    parsed = urlsplit(value)
    if parsed.scheme not in {"http", "https"} or parsed.username or parsed.password or not parsed.hostname:
        raise ValueError("仅允许不含登录信息的 HTTP(S) 地址")
    return urlunsplit((parsed.scheme, parsed.netloc, quote(parsed.path, safe="/%:@!$&'()*+,;=-._~"), parsed.query, ""))


def _host_is_private(host):
    import ipaddress
    try:
        addresses = {socket.gethostbyname(host)}
    except (OSError, UnicodeError):
        return False
    return any(ipaddress.ip_address(address).is_private
               or ipaddress.ip_address(address).is_loopback
               or ipaddress.ip_address(address).is_link_local
               or ipaddress.ip_address(address).is_reserved for address in addresses)


def _asset_scope(url):
    parsed = urlsplit(_asset_url(url))
    return parsed.hostname.casefold(), parsed.port or (443 if parsed.scheme == "https" else 80)


def _check_asset_url(url, original=None):
    url = _asset_url(url)
    if _host_is_private(urlsplit(url).hostname.casefold()):
        if original is None or _asset_scope(url) != _asset_scope(original):
            raise ValueError("本机或内网源只能访问原清单主机")
    return url


def _read_asset_url(url, limit, *, original=None):
    url = _check_asset_url(url, original)
    seen = {url}
    for _ in range(_ASSET_MAX_REDIRECTS + 1):
        request = Request(url, headers={"User-Agent": "BA-3D-Studio/0.2", "Accept": "application/json"})
        try:
            # 45s per socket read: a 256 MiB model over a slow link, or a CDN that
            # answers after a redirect, must not trip on the first byte alone.
            with _ASSET_OPENER.open(request, timeout=45) as response:
                location = response.headers.get("Location")
                if 300 <= response.status < 400:
                    if not location:
                        raise ValueError("远程地址发生了未允许的跳转")
                    # Same gate as the first request: absolute or relative, the
                    # next hop must still be a plain public HTTP(S) address.
                    target = _check_asset_url(urljoin(url, location), original)
                    if target in seen:
                        raise ValueError("远程地址发生了循环跳转")
                    seen.add(target)
                    url = target
                    continue
                size = response.headers.get("Content-Length")
                if size and int(size) > limit:
                    raise ValueError("远程内容超过大小限制")
                chunks, total = [], 0
                while True:
                    block = response.read(min(1024 * 1024, limit - total + 1))
                    if not block:
                        break
                    total += len(block)
                    if total > limit:
                        raise ValueError("远程内容超过大小限制")
                    chunks.append(block)
                return b"".join(chunks)
        except (HTTPError, URLError, TimeoutError, OSError) as error:
            raise ValueError(f"远程地址读取失败：{error}") from error
    raise ValueError("远程地址跳转次数过多")


@lru_cache(maxsize=32)
def _github_assets(owner, repo, ttl_bucket):
    root = f"https://api.github.com/repos/{owner}/{repo}"
    repository = json.loads(_read_asset_url(root, MANIFEST_MAX_BYTES))
    branch = quote(repository["default_branch"], safe="")
    ref = json.loads(_read_asset_url(f"{root}/commits/{branch}", MANIFEST_MAX_BYTES))["sha"]
    if not re.fullmatch(r"[a-f0-9]{40}", ref):
        raise ValueError("GitHub 仓库版本无效")
    payload = json.loads(_read_asset_url(f"{root}/git/trees/{ref}?recursive=1", MANIFEST_MAX_BYTES))
    if payload.get("truncated"):
        raise ValueError("此仓库规模过大，请提供只包含所需资产的 JSON 清单")
    rows = []
    for entry in payload.get("tree", []):
        name = entry.get("path", "")
        if entry.get("type") != "blob" or not name.casefold().endswith(".glb"):
            continue
        kind = "furniture" if name.casefold().startswith("furniture/") else "role"
        size = entry.get("size")
        if type(size) is not int or not 20 <= size <= ASSET_MAX_BYTES:
            continue
        try:
            filename = _asset_name(PurePosixPath(name).name)
        except ValueError:
            continue
        rows.append({"name": filename, "path": name, "kind": kind, "size": size,
                     "gitSha": entry["sha"],
                     "url": f"https://raw.githubusercontent.com/{owner}/{repo}/{ref}/{quote(name, safe='/')}"})
    return rows


def _asset_manifest(source, direct_kind="role"):
    source = _asset_url(source)
    parsed = urlsplit(source)
    match = re.fullmatch(r"/([a-zA-Z0-9_.-]+)/([a-zA-Z0-9_.-]+)/?", parsed.path)
    github = parsed.hostname.casefold() == "github.com"
    if github and match:
        owner, repo = match.groups()
        return {"source": source, "assets": _github_assets(owner, repo, int(time.monotonic() // 300))}
    if parsed.path.casefold().endswith(".glb"):
        if direct_kind not in {"role", "furniture", "scene"}:
            raise ValueError("请选择 GLB 的素材类别")
        url = source
        if github:
            blob = re.fullmatch(r"/([a-zA-Z0-9_.-]+)/([a-zA-Z0-9_.-]+)/blob/([^/]+)/(.+)", parsed.path)
            if not blob:
                raise ValueError("请输入可直接下载的 GLB 地址")
            url = "https://raw.githubusercontent.com/" + "/".join(blob.groups())
        name = _asset_name(unquote(PurePosixPath(parsed.path).name))
        return {"source": source, "assets": [{"name": name, "kind": direct_kind, "url": url}]}
    payload = json.loads(_read_asset_url(source, MANIFEST_MAX_BYTES, original=source))
    rows = payload.get("assets") if isinstance(payload, dict) else payload
    if not isinstance(rows, list) or len(rows) > 5000:
        raise ValueError("清单格式无效")
    checked = []
    for row in rows:
        if not isinstance(row, dict) or row.get("kind") not in {"role", "furniture", "scene"}:
            raise ValueError("清单缺少有效类别")
        # Any public host is fine here: the Hub, a mirror, a Release page or
        # the user's own CDN.  Each URL still passes the private-host gate in
        # _check_asset_url, so a public manifest cannot be turned into a
        # probe of this machine.  Only the scheme is pinned: an HTTPS
        # manifest must not hand out models a network attacker could swap.
        url = _check_asset_url(row.get("url"), source)
        if parsed.scheme == "https" and urlsplit(url).scheme != "https":
            raise ValueError("HTTPS 清单不能引用 HTTP 素材")
        name = _asset_name(row.get("name") or Path(urlsplit(url).path).name)
        item = {"name": name, "kind": row["kind"], "url": url}
        for key in ("size", "sha256"):
            if key in row:
                item[key] = row[key]
        checked.append(item)
    return {"source": source, "assets": checked}


def _validate_asset_glb(data):
    if len(data) < 20 or data[:4] != b"glTF" or struct.unpack_from("<I", data, 4)[0] != 2:
        raise ValueError("下载内容不是 GLB")
    declared = struct.unpack_from("<I", data, 8)[0]
    if declared != len(data) or declared > ASSET_MAX_BYTES:
        raise ValueError("GLB 长度无效")
    json_length = struct.unpack_from("<I", data, 12)[0]
    if data[16:20] != b"JSON" or 20 + json_length > len(data):
        raise ValueError("GLB JSON 块无效")
    ASSET_LIBRARY["validate_glb_json"](data[20:20 + json_length])


def _asset_origin_ok(handler):
    origin = handler.headers.get("Origin")
    return bool(origin) and origin == getattr(handler.server, "workbench_origin", "")


def _asset_name(value):
    if not isinstance(value, str) or not value or len(value) > 180:
        raise ValueError("文件名无效")
    if Path(value).name != value or value.endswith((" ", ".")) or any(
            ord(char) < 32 or char in '<>:"/\\|?*' for char in value):
        raise ValueError("文件名含 Windows 不允许的字符")
    stem = value.rsplit(".", 1)[0].rstrip(" .").upper()
    if stem in WINDOWS_RESERVED_NAMES:
        raise ValueError("文件名是 Windows 保留名称")
    if Path(value).suffix.casefold() != ".glb":
        raise ValueError("只允许 GLB 文件")
    return value


def preview_furniture():
    """Index locally supplied GLBs as decor, leaving event bindings to their own registry."""
    directory = PATHS["asset_category"]("furniture")
    candidates = []
    if USE_SHARED_ASSETS:
        candidates = [row for row in ASSET_LIBRARY["scan"]() if row["kind"] == "furniture"]
    elif directory.is_dir():
        candidates = [
            {"path": entry.resolve(), "label": entry.stem}
            for entry in directory.iterdir()
            if entry.suffix.lower() == ".glb" and not entry.is_symlink() and entry.is_file()
            and entry.resolve().parent == directory.resolve()
        ]
    groups = defaultdict(list)
    for row in candidates:
        prefix = "user:furniture\0" if row.get("metadata", {}).get("userOwned") else ""
        groups[prefix + row["path"].stem.casefold()].append(row)
    models = {}
    for stem, rows in groups.items():
        if len(rows) > 1:
            try:
                digests = {ASSET_LIBRARY["fingerprint"](row["path"]) for row in rows}
                if None in digests or len(digests) != 1:
                    continue
            except (OSError, ValueError):
                continue
        item = rows[0]
        path = item["path"]
        try:
            with path.open("rb") as stream:
                magic, version, size = struct.unpack("<4sII", stream.read(12))
                if magic != b"glTF" or version != 2 or size != os.fstat(stream.fileno()).st_size:
                    continue
        except (OSError, struct.error):
            continue
        digest = sha256(stem.encode("utf-8")).hexdigest()[:13]
        key = "preview-" + digest
        url = "/furnish/" + key + ".glb"
        personal = bool(item.get("metadata", {}).get("userOwned"))
        name = ("个人 · " if personal else "") + item["label"]
        models[url] = (path, {"id": key, "name": name, "furniture": url}, int(digest, 16))
    return models
for asset, filename in {
    "three.module.js": "three.module.js",
    "three.core.js": "three.core.js",
    "OrbitControls.js": "OrbitControls.js",
    "GLTFLoader.js": "GLTFLoader.js",
    "BufferGeometryUtils.js": "BufferGeometryUtils.js",
}.items():
    FILES["/vendor/" + asset] = ("performances/racing/vendor/" + filename, "text/javascript; charset=utf-8")
FILES["/utils/BufferGeometryUtils.js"] = FILES["/vendor/BufferGeometryUtils.js"]

FILES.update({
    "/interaction/victory/": ("victory/index.html", "text/html; charset=utf-8"),
    "/interaction/victory/player.js": ("victory/player.js", "text/javascript; charset=utf-8"),
    "/interaction/victory/groups.json": ("victory/groups.json", "application/json"),
})

class MissingLayoutFurniture(ValueError):
    def __init__(self, kinds):
        self.kinds = sorted(kinds)
        super().__init__("当前工作台缺少存档所需家具：" + "、".join(self.kinds))


def _validate_layout(data, kinds, seat_kinds=None):
    if not isinstance(data, dict) or data.get("version") != 12 or not isinstance(data.get("items"), list):
        raise ValueError("无法识别 R12 布局")
    room_spec = data.get("roomSpec", "local-12x10")
    if room_spec not in {"local-12x10", "display-20x20"}:
        raise ValueError("房间规格无效")
    if "scenePaused" in data and type(data["scenePaused"]) is not bool:
        raise ValueError("场景暂停状态无效")
    missing = {row["kind"] for row in data["items"] if isinstance(row, dict)
               and isinstance(row.get("kind"), str) and re.fullmatch(r"[\w~-]{1,100}", row["kind"])
               and row["kind"] not in kinds}
    if missing:
        raise MissingLayoutFurniture(missing)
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
    models_by_actor = {a["id"]: a["model"] for a in result.get("actors", [])}
    if not occupants.issubset(models_by_actor):
        raise ValueError("席位引用了布局中不存在的演员")
    if "wanderOverrides" in data:
        overrides = data["wanderOverrides"]
        if not isinstance(overrides, dict) or any(
                not isinstance(ident, str) or ident not in models_by_actor
                or type(mode) is not str or mode not in {"idle", "wander"}
                for ident, mode in overrides.items()):
            raise ValueError("逐人走动设置引用了布局中不存在的演员或使用了无效值")
        result["wanderOverrides"] = dict(overrides)
    if "wanderActors" in data:
        walkers = data["wanderActors"]
        if not isinstance(walkers,list) or any(
                not isinstance(ident,str) or ident not in models_by_actor for ident in walkers):
            raise ValueError("自动寻路引用了布局中不存在的演员")
        result["wanderActors"] = list(dict.fromkeys(walkers))
        if "wanderOnOpen" in data:
            if type(data["wanderOnOpen"]) is not bool:
                raise ValueError("自动寻路开关无效")
            result["wanderOnOpen"] = data["wanderOnOpen"]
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
        # Legacy layouts contain only the orbit and the target.
        if "fov" in cam:
            if not finite(cam["fov"]) or not 18 <= cam["fov"] <= 55:
                raise ValueError("咖啡厅视角需在 18° 到 55° 之间")
            result["camera"]["fov"] = cam["fov"]
    return result

def validate(data, kinds, seat_kinds=None):
    refresh_material_content()
    definitions = {"victory--" + key: group for key, group in PERFORMANCES.victory()["groups"].items()
                   if re.fullmatch(r"[\w~-]{1,90}", key)}
    allowed = set(definitions)
    rows = data.get("items") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        return _validate_layout(data, set(kinds) | set(NATIVE_GROUPS) | allowed, seat_kinds)
    state = {}
    prepared = []
    for row in rows:
        if not isinstance(row, dict) or row.get("kind") not in allowed:
            prepared.append(row)
            continue
        if any(row.get(field) is not None for field in ("actor", "occupant", "groupSeats", "racingSeats")):
            raise ValueError("联合胜利实例使用节目原班。")
        elapsed = row.get("seatTime", 0)
        if not finite(elapsed) or not 0 <= elapsed <= 1e30:
            raise ValueError("联合胜利节目时间无效。")
        group = definitions[row["kind"]]
        options = row.get("victoryCast", {})
        seats = {str(index) for index, _ in enumerate(group["actors"], 1)}
        if (not isinstance(options, dict) or not options.keys() <= seats or
                any(not isinstance(model, str) or not re.fullmatch(r"r11:[\w~-]{1,100}", model) for model in options.values())):
            raise ValueError("联合胜利席位的造型编号无效。")
        stopped = row.get("victoryStopped", False)
        if type(stopped) is not bool or stopped and (elapsed != 0 or row.get("seatPaused") is not True):
            raise ValueError("联合胜利停止状态无效。")
        if isinstance(row.get("id"), str):
            state[row["id"]] = {"seatTime": elapsed, **({"victoryCast": options} if options else {}),
                                **({"victoryStopped": True} if stopped else {})}
        prepared.append({key: value for key,value in row.items() if key != "seatTime"})
    result = _validate_layout({**data, "items": prepared}, set(kinds) | set(NATIVE_GROUPS) | allowed, seat_kinds)
    for row in result["items"]:
        if row["kind"] in allowed:
            row.update(state[row["id"]])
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

    def __init__(self, directories, *, use_asset_library=False):
        super().__init__(directories, use_asset_library=use_asset_library)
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
                             "sourceName": name, "url": url, "library": True,
                             "aliases": source.get("aliases", [])}
                for key in ("sourceKind", "sourceLabel", "userOwned"):
                    if source.get(key):
                        row[key] = source[key]
                if source.get("primaryClass"):
                    row["primaryClass"] = source["primaryClass"]
                if source.get("motionPolicy") == "native-only":
                    row["motionPolicy"] = "native-only"
                meta = self.model_labels.get((path.parent, path.stem.casefold()), {})
                idle_clip = meta.get("wanderIdleClip")
                if row.get("motionPolicy") == "native-only" and isinstance(idle_clip, str) and idle_clip:
                    row["wanderIdleClip"] = idle_clip
                motion_text = self.motion_text(path)
                if motion_text:
                    row["motionText"] = motion_text
                self.add_sidecar_icon(row, path, self.icons)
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
def _voice_indexes():
    indexes = []
    directories = ASSET_LIBRARY["voice_roots"]() if USE_SHARED_ASSETS else LOCAL_VOICE_PACKS
    for directory in directories:
        candidates = [directory / "index.json"]
        if directory.is_dir():
            candidates.extend(sorted(path / "index.json" for path in directory.iterdir()
                                     if path.is_dir() and path.name != "media"))
        indexes.extend(path for path in candidates if path.is_file())
    return tuple(indexes)

def local_voice_signature():
    indexes = []
    for path in _voice_indexes():
        try:
            stat = path.stat()
        except FileNotFoundError:
            continue
        indexes.append((path, stat.st_mtime_ns, stat.st_size))
    return tuple(indexes)


def load_local_voices(indexes):
    tables = []
    for name in ("voice-event-rules.json", "voice-motion-map.json"):
        path = APP / "shared" / name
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
        server.library = BASE["Library"](BASE["default_library_roots"](), use_asset_library=USE_SHARED_ASSETS)
        server.cafe_layout_file = PATHS["save_file"]("studio")
        server.daemon_threads = True
        thread = threading.Thread(target=server.serve_forever,
                                  name="r11-studio", daemon=True)
        thread.start()
        owner.studio_server = server
        return server.server_port


def studio_group_furniture(installed, origin):
    scenes = []
    for entry in native_preview_definitions().values():
        roles = list(entry["pairedRoles"].values())
        members = [role["model"].removeprefix("r11:") for role in roles]
        if not installed.issuperset(members):
            continue
        scenes.append({"id":entry["id"], "name":entry["name"], "furnitureId":entry["sourceId"],
                       "members":members, "owners":[role["label"] for role in roles],
                       "groupCategory":len(roles) > 1, "previewUrl":entry.get("previewUrl"), "sourceKey":entry.get("scene"),
                       "prefab":str(entry.get("scene", "")).split("__", 1)[0],
                       "href":f'{origin}/interaction/furniture-group/?group={entry["id"]}'})
    if installed.issuperset(RACING_ROLES.values()) and racing_files_ready():
        scenes.append({"id":RACING_KIND["id"], "name":RACING_KIND["name"], "furnitureId":211321,
                       "members":list(RACING_ROLES.values()), "owners":["日富美（赛车）","梓（赛车）"],
                       "prefab":"my_event097_racinggame",
                       "href":origin + RACING_PREVIEW["href"]+"?scene=race"})
    return scenes

import gateway95 as gateway91
ASSEMBLY60 = vars(gateway91)
SHELF63 = BASE["SAVED65"]

class Handler(BASE["Handler"]):
    def cafe_json(self, status, obj, *, etag=None):
        # The UI cancels the previous motion lookup when the query changes.
        try:
            return super().cafe_json(status, obj, etag=etag)
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            self.close_connection = True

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

    @staticmethod
    def named_scene_filename(name):
        if not isinstance(name, str):
            raise ValueError("请输入存档名称。")
        name = name.strip()
        if not name or len(name) > 60 or name.startswith(".") or name.endswith(".") or name.casefold().endswith(".json"):
            raise ValueError("请输入 1–60 个字符的存档名称，省略 .json。")
        if any(ch in '/\\\\:*?"<>|' or ord(ch) < 32 for ch in name):
            raise ValueError("存档名称含有文件名不支持的字符。")
        if name.split(".",1)[0].rstrip().upper() in WINDOWS_RESERVED_NAMES:
            raise ValueError("这个名称是系统保留名。")
        return name + ".json"

    @staticmethod
    def named_scene_link(path):
        try:
            stat = path.lstat()
        except FileNotFoundError:
            return False
        return path.is_symlink() or bool(getattr(stat, "st_file_attributes", 0) & 0x400)

    def named_scene_root(self, route, *, create=False):
        local, english = NAMED_SCENES[route]
        base = self.server.save_root
        folder = base / (english if base.name == "saves" else local)
        if self.named_scene_link(folder) or (folder.exists() and not folder.is_dir()):
            raise ValueError("存档目录无效。")
        if create:
            folder.mkdir(parents=True, exist_ok=True)
        return folder

    def named_scene_validate(self, route, data):
        if route == "/api/r12-layouts":
            return validate(data, self.server.kinds, self.server.seat_kinds)
        if not isinstance(data, dict) or data.get("schema") != "ani002-free-stage" or data.get("version") != 1:
            raise ValueError("请选择自由舞台的场景 JSON。")

        def finite(number):
            return type(number) in (int, float) and abs(number) <= 1e30 and math.isfinite(number)

        def vector(value):
            return isinstance(value,list) and len(value) == 3 and all(finite(x) for x in value)

        timeline = data.get("timeline")
        if timeline is not None and (not isinstance(timeline,dict) or not finite(timeline.get("time")) or timeline["time"] < 0):
            raise ValueError("排演时间无效")
        camera, objects = data.get("camera"), data.get("objects")
        if (not isinstance(camera,dict) or not vector(camera.get("position")) or not vector(camera.get("target"))
                or not finite(camera.get("fov")) or not 10 <= camera["fov"] <= 120
                or not isinstance(objects,list) or len(objects)>100):
            raise ValueError("自由舞台的镜头或对象数量无效。")
        ids = set()
        for item in objects:
            if not isinstance(item,dict) or not isinstance(item.get("name"),str):
                raise ValueError("自由舞台的对象名称无效。")
            if "startDelay" in item and (not finite(item["startDelay"]) or not 0 <= item["startDelay"] <= 3600):
                raise ValueError("对象动作延迟需为 0 到 3600 秒。")
            ident, asset, pose = item.get("id"), item.get("asset"), item.get("pose")
            if not isinstance(ident,str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}",ident) or ident in ids:
                raise ValueError("自由舞台的对象编号无效。")
            ids.add(ident)
            if (not isinstance(pose,dict) or not all(finite(pose.get(k)) for k in
                    ("tx","ty","tz","pitch","yaw","roll","scale")) or pose["scale"] <= 0
                    or (any(k in pose for k in ("scaleX","scaleY","scaleZ"))
                        and not all(finite(pose.get(k)) and pose[k] > 0
                                    for k in ("scaleX","scaleY","scaleZ")))
                    or type(item.get("clip")) is not int or item["clip"] < -1
                    or not finite(item.get("time")) or item["time"] < 0):
                raise ValueError("自由舞台的对象摆位或动作无效。")
            if isinstance(asset,dict):
                if asset.get("kind") == "catalog" and isinstance(asset.get("id"),str) and asset["id"]:
                    continue
                if (asset.get("kind") == "furniture" and isinstance(asset.get("id"), str)
                        and re.fullmatch(r"preview-[0-9a-f]{13}", asset["id"])):
                    continue
                if (asset.get("kind") == "local" and isinstance(asset.get("sha256"),str)
                        and re.fullmatch(r"[a-fA-F0-9]{64}",asset["sha256"])
                        and finite(asset.get("size")) and asset["size"] > 0):
                    continue
            raise ValueError("自由舞台的对象缺少素材引用。")
        return data

    def named_scene_raw(self, path):
        if self.named_scene_link(path) or (path.exists() and not path.is_file()):
            raise ValueError("存档文件无效。")
        try:
            with path.open("rb") as file:
                raw = file.read(NAMED_LAYOUT_MAX_BYTES + 1)
        except FileNotFoundError:
            return None
        if len(raw)>NAMED_LAYOUT_MAX_BYTES:
            raise ValueError("存档超过 256 KB。")
        return raw

    def serve_named_scenes(self, route, name, method):
        host=self.headers.get("Host","")
        origin="http://"+host
        if origin!=self.server.workbench_origin and not self.local_asset_access():
            return self.cafe_json(403,{"error":"请从工作台打开存档。"})
        if method!="GET" and self.headers.get("Origin")!=origin:
            return self.cafe_json(403,{"error":"请从工作台保存存档。"})
        if method=="GET" and name is None:
            try:
                folder=self.named_scene_root(route)
                paths=sorted(folder.iterdir(),key=lambda p:p.name.casefold()) if folder.is_dir() else ()
                rows=[]
                for path in paths:
                    if path.suffix!=".json" or self.named_scene_link(path) or not path.is_file():
                        continue
                    try:
                        if self.named_scene_filename(path.stem)==path.name:
                            rows.append({"name":path.stem,"mtime":path.stat().st_mtime_ns})
                    except (ValueError,OSError):
                        continue
                return self.cafe_json(200,{"layouts":rows})
            except (ValueError,OSError) as error:
                return self.cafe_json(422,{"error":str(error)})
        if method!="GET" and self.headers.get_content_type()!="application/json":
            return self.cafe_json(415,{"error":"请使用 JSON 保存存档。"})
        try:
            if method=="GET":
                path=self.named_scene_root(route)/self.named_scene_filename(name)
                raw=self.named_scene_raw(path)
                if raw is None:
                    return self.cafe_json(404,{"error":"存档不存在。"})
                layout=self.named_scene_validate(route,json.loads(raw.decode("utf-8-sig")))
                return self.cafe_json(200,layout,etag=self.layout_etag(raw))

            length=int(self.headers.get("Content-Length",0))
            if not 0<length<=NAMED_LAYOUT_MAX_BYTES:
                raise ValueError("存档超过 256 KB 或内容为空。")
            value=json.loads(self.rfile.read(length))
            create=method=="POST"
            if create and not isinstance(value,dict):
                raise ValueError("存档格式无效。")
            filename=self.named_scene_filename(value.get("name") if create else name)
            layout=self.named_scene_validate(route,value.get("layout") if create else value)
            raw=(json.dumps(layout,ensure_ascii=False,separators=(",",":"),allow_nan=False)+"\n").encode("utf-8")
            with self.server.layout_lock:
                path=self.named_scene_root(route,create=create)/filename
                current=self.named_scene_raw(path)
                if create and current is not None:
                    return self.cafe_json(409,{"error":"已有同名存档，请换一个名称。"})
                if not create and current is None:
                    return self.cafe_json(404,{"error":"存档不存在。"})
                if not create and self.layout_etag(current)!=self.headers.get("If-Match"):
                    return self.cafe_json(412,{"error":"另一窗口已更新这份存档，请重新打开。"})
                with NamedTemporaryFile(mode="wb",dir=path.parent,delete=False) as file:
                    pending=Path(file.name)
                    file.write(raw)
                try:
                    if not create:
                        os.replace(pending,path)
                    elif os.name=="nt":
                        pending.rename(path)
                    else:
                        os.link(pending,path)
                except FileExistsError:
                    return self.cafe_json(409,{"error":"已有同名存档，请换一个名称。"})
                finally:
                    pending.unlink(missing_ok=True)
            return self.cafe_json(201 if create else 200,{"ok":True,"name":path.stem},etag=self.layout_etag(raw))
        except (ValueError,TypeError,KeyError,RecursionError,OSError) as error:
            return self.cafe_json(422 if method=="GET" else 400,{"error":str(error)})

    @staticmethod
    def named_scene_route(path):
        route, separator, escaped = path.partition("/api/")[2].partition("/")
        endpoint="/api/"+route
        return (endpoint,unquote(escaped) if separator else None) if endpoint in NAMED_SCENES else None

    def local_asset_access(self):
        host = self.headers.get("Host", "")
        allowed = {f"{name}:{self.server.server_port}" for name in ("127.0.0.1", "localhost")}
        return self.server.server_address[0] == "127.0.0.1" and self.client_address[0] == "127.0.0.1" and host in allowed

    def local_asset_payload(self, *, force=False):
        if not self.local_asset_access():
            return {"settings": {}, "writable": False, "assets": [], "voicePacks": 0}
        assets = ASSET_PREVIEWS.catalog(force=force)
        counts = {"role": 0, "furniture": 0, "scene": 0, "unregistered": 0}
        for row in assets:
            if row.get("kind") in counts:
                counts[row["kind"]] += 1
            if row.get("unregistered"):
                counts["unregistered"] += 1
        voice_packs = len(_voice_indexes())
        return {
            "settings": ASSET_LIBRARY["settings"](), "writable": True,
            "assets": assets, "voicePacks": voice_packs,
            "previewMatchPending": ASSET_PREVIEWS.needs_match(),
            "performancePreviews": PERFORMANCES.preview_counts(),
            "userDropDiagnostics": ASSET_LIBRARY["user_drop_diagnostics"](),
            "audioFiles": ASSET_LIBRARY.get("raw_audio_count", lambda: 0)() if force else None,
            "selfcheck": self.asset_selfcheck(counts, voice_packs),
        }

    def asset_selfcheck(self, counts, voice_packs):
        """素材页顶部四盏灯的原料。只查文件是否存在，缺件就列出来，不加载模型。"""
        try:
            shows = PERFORMANCES.selfcheck()
        except Exception:
            shows = {}
        return {
            "roles": {"ready": counts["role"], "missingCount": shows.get("roles", 0),
                      "missing": shows.get("rolesMissing", [])},
            "performances": {
                "groups": shows.get("groups", 0), "groupsReady": shows.get("groupsReady", 0),
                "groupsMissing": shows.get("groupsMissing", []),
                "singleSeat": shows.get("singleSeat", 0), "singleSeatReady": shows.get("singleSeatReady", 0),
                "singleSeatMissing": shows.get("singleSeatMissing", []),
                "victory": shows.get("victory", 0),
            },
            "voice": {"packs": voice_packs},
            "unregistered": {"count": counts["unregistered"]},
        }

    def refresh_asset_consumers(self):
        self.server.furniture_index_cache.clear()
        self.server.preview_furniture = preview_furniture()
        # Preserve previously known furniture IDs for layout validation during source changes.
        self.server.kinds.update(row["id"] for _, row, _ in self.server.preview_furniture.values())
        studio = getattr(self.server, "studio_server", None)
        if studio:
            studio.library.studio_catalog.clear()
            with studio.library.lock:
                studio.library.studio_paths = None

    def handle_local_asset_post(self, route):
        if not self.local_asset_access() or self.headers.get("X-Asset-Request") != "1" or not _asset_origin_ok(self):
            return self.cafe_json(403, {"error": "请在本机工作台管理素材来源"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if route == "/api/local-assets/import":
                kind, name = (parse_qs(urlsplit(self.path).query).get(key, [""])[0] for key in ("kind", "name"))
                if kind not in {"role", "furniture", "scene"}:
                    raise ValueError("请选择角色、家具或场景")
                limit = ASSET_ZIP_MAX_BYTES if name.casefold().endswith(".zip") else ASSET_MAX_BYTES
                if not 0 < size <= limit:
                    return self.cafe_json(413, {"error": f"单个 GLB 上限 {ASSET_MAX_BYTES // 1048576} MiB，ZIP 上限 {ASSET_ZIP_MAX_BYTES // 1048576} MiB"})
                if self.headers.get_content_type() != "application/octet-stream":
                    return self.cafe_json(415, {"error": "请选择本机 GLB 或 ZIP 文件"})
                import_models = runpy.run_path(str(APP / "asset_import.py"))["import_models"]
                # Imports are player-owned and must not modify the official
                # asset root. Existing manually placed files remain readable
                # through the normal scanner for backward compatibility.
                folder = PATHS["user_asset_category"](kind)
                with ASSET_LOCK:
                    # Buffer inside the lock: a second tab importing at the same
                    # moment must not add a second full-size body to memory.
                    data = self.rfile.read(size)
                    if len(data) != size:
                        raise ValueError("上传未读完，请重试")
                    if not folder.is_absolute() or folder.resolve()!=folder or folder.parent!=PATHS["user_import_root"]():
                        raise ValueError("素材目标位置无效")
                    folder.mkdir(parents=True, exist_ok=True)
                    if folder.resolve(strict=True)!=folder:
                        raise ValueError("素材目标位置无效")
                    result = import_models(data, name, folder, _validate_asset_glb, max_model_bytes=ASSET_MAX_BYTES)
                    ASSET_LIBRARY["scan"](force=True)
                    self.refresh_asset_consumers()
                return self.cafe_json(200, result)
            if not 0 <= size <= 512 * 1024:
                return self.cafe_json(413, {"error": "请求内容过大"})
            if route.startswith("/api/local-assets/thumbnail/"):
                if self.headers.get_content_type() != "image/webp" or not size:
                    return self.cafe_json(415, {"error": "请提供 WebP 预览图"})
                ident = route.rsplit("/", 1)[-1]
                token = parse_qs(urlsplit(self.path).query).get("v", [""])[0]
                generation = self.headers.get("X-Preview-Generation")
                preview_url = ASSET_PREVIEWS.save(ident, token, self.rfile.read(size),
                    int(generation) if generation is not None else None)
                return self.cafe_json(200, {"previewUrl": preview_url, "skipped": preview_url is None})
            if route not in {"/api/local-assets/settings", "/api/local-assets/refresh", "/api/asset-previews/clear"}:
                return self.cafe_json(404, {"error": "未知的素材管理操作"})
            if self.headers.get_content_type() != "application/json":
                return self.cafe_json(415, {"error": "请使用 JSON 请求"})
            payload = json.loads(self.rfile.read(size) or b"{}")
            if not isinstance(payload, dict) or any(
                key in payload and not isinstance(payload[key], str) for key in ("root", "source")
            ):
                raise ValueError("素材目录或来源格式无效")
            if route == "/api/asset-previews/clear":
                removed = ASSET_PREVIEWS.clear()
                self.server.furniture_index_cache.clear()
                studio = getattr(self.server, "studio_server", None)
                if studio:
                    studio.library.studio_catalog.clear()
                return self.cafe_json(200, {"ok": True, "removed": removed})
            if route.endswith("/settings"):
                ASSET_LIBRARY["configure"](payload.get("root"), payload.get("source"))
            refresh = route.endswith("/refresh") or "root" in payload
            result = self.local_asset_payload(force=refresh)
            if refresh:
                self.refresh_asset_consumers()
            return self.cafe_json(200, result)
        except (OSError, ValueError, TypeError, KeyError) as error:
            return self.cafe_json(400, {"error": str(error)})

    def do_POST(self):
        if self.path == "/api/my-actors":
            return SHELF63.request(self, ASSEMBLY60, True)
        if self.path == "/api/assembly60":
            return ASSEMBLY60["post"](self)
        refresh_material_content(self.server)
        prefix = "/api/scene-control/"
        route = urlsplit(self.path).path
        if route.startswith("/api/local-assets/") or route == "/api/asset-previews/clear":
            return self.handle_local_asset_post(route)
        if route in {"/api/assets/manifest", "/api/assets/download"}:
            if not _asset_origin_ok(self):
                return self.cafe_json(403, {"error": "来源页面未获允许"})
            if self.headers.get_content_type() != "application/json":
                return self.cafe_json(415, {"error": "请使用 JSON 请求"})
            try:
                length = int(self.headers.get("Content-Length", 0))
                if not 0 < length <= 262144:
                    raise ValueError("请求大小无效")
                body = json.loads(self.rfile.read(length))
                if route.endswith("manifest"):
                    source = body.get("source") if isinstance(body, dict) else None
                    return self.cafe_json(200, _asset_manifest(source, body.get("kind", "role") if isinstance(body, dict) else "role"))
                source = body.get("source") if isinstance(body, dict) else None
                chosen = body.get("assets") if isinstance(body, dict) else None
                manifest = _asset_manifest(source, body.get("kind", "role") if isinstance(body, dict) else "role")
                by_url = {row["url"]: row for row in manifest["assets"]}
                if not isinstance(chosen, list) or not chosen or len(chosen) > ASSET_BATCH_LIMIT:
                    raise ValueError("请选择有限数量的模型")
                selected = []
                seen_targets = set()
                for row in chosen:
                    if not isinstance(row, dict) or row.get("url") not in by_url:
                        raise ValueError("下载项不在已加载清单中")
                    item = by_url[row["url"]]
                    target_key = (item["kind"], item["name"].casefold())
                    if target_key in seen_targets:
                        raise ValueError("本批存在同类别同名文件")
                    seen_targets.add(target_key)
                    selected.append(item)
                # Serialize the commit phase so two tabs cannot race into the same target.
                with ASSET_LOCK:
                    ASSET_ROOT.mkdir(parents=True, exist_ok=True)

                    targets = []
                    for row in selected:
                        folder = PATHS["asset_category"](row["kind"])
                        folder.mkdir(parents=True, exist_ok=True)
                        target = (folder / row["name"]).resolve()
                        if target.parent != folder.resolve() or target.suffix.casefold() != ".glb":
                            raise ValueError("下载文件名无效")
                        existing_digest = None
                        if target.exists():
                            with target.open("rb") as file:
                                existing_digest = file_digest(file, "sha256").hexdigest()
                            if row.get("sha256") and existing_digest == row["sha256"].casefold():
                                targets.append({"name": row["name"], "kind": row["kind"], "status": "existing"})
                                continue
                        targets.append({"name": row["name"], "kind": row["kind"], "status": "pending",
                                        "target": target, "expected": row, "existing_digest": existing_digest})
                    temp_dir = Path(__import__("tempfile").mkdtemp(prefix=".asset-download-", dir=ASSET_ROOT))
                    try:
                        for index, item in enumerate(targets):
                            if item["status"] != "pending":
                                continue
                            data = _read_asset_url(item["expected"]["url"], ASSET_MAX_BYTES, original=manifest["source"])
                            _validate_asset_glb(data)
                            digest = sha256(data).hexdigest()
                            expected = item["expected"]
                            if expected.get("sha256") and expected["sha256"].casefold() != digest:
                                raise ValueError("GLB SHA-256 校验失败")
                            git_hash = expected.get("gitSha")
                            if git_hash and sha1(f"blob {len(data)}\0".encode() + data, usedforsecurity=False).hexdigest() != git_hash:
                                raise ValueError("GLB 与已选 GitHub 版本不一致")
                            if isinstance(expected.get("size"), int) and expected["size"] != len(data):
                                raise ValueError("GLB 大小校验失败")
                            if item["existing_digest"]:
                                if item["existing_digest"] == digest:
                                    item["status"] = "existing"
                                    continue
                                raise ValueError("同名文件已有不同内容，已停止本批下载")
                            # Include kind and URL digest: role/furniture names may legitimately match.
                            suffix = sha256(expected["url"].encode("utf-8")).hexdigest()[:16]
                            temp = temp_dir / f"{index:03d}-{expected['kind']}-{suffix}.glb"
                            temp.write_bytes(data)
                            item["temp"] = temp
                            item["digest"] = digest
                        for item in targets:
                            if item["status"] == "pending":
                                if os.name == "nt":
                                    item["temp"].rename(item["target"])
                                else:
                                    os.link(item["temp"], item["target"])
                                item["status"] = "downloaded"
                        if any(item["status"] == "downloaded" for item in targets):
                            ASSET_LIBRARY["scan"](force=True)
                            self.refresh_asset_consumers()
                        return self.cafe_json(200, {"ok": True, "assets": [
                            {key: item[key] for key in ("name", "kind", "status", "digest") if key in item}
                            for item in targets]})
                    finally:
                        shutil.rmtree(temp_dir, ignore_errors=True)
            except (OSError, ValueError, TypeError, KeyError, RecursionError, json.JSONDecodeError) as error:
                return self.cafe_json(400, {"error": str(error)})
        if route in NAMED_SCENES:
            return self.serve_named_scenes(route,None,"POST")
        if route == "/api/r12-layout/validate":
            if self.headers.get_content_type() != "application/json":
                return self.send_error(415)
            try:
                length = int(self.headers.get("Content-Length", 0))
                if not 0 < length <= 262144:
                    raise ValueError("布局大小无效")
                data = validate(json.loads(self.rfile.read(length)), self.server.kinds, self.server.seat_kinds)
            except MissingLayoutFurniture as error:
                return self.cafe_json(400, {"error": str(error), "missingFurniture": error.kinds})
            except (ValueError, TypeError, RecursionError):
                return self.cafe_json(400, {"error": "咖啡厅布局格式或席位数据无效。"})
            return self.cafe_json(200, data)
        if route.startswith(prefix):
            return self.server.scene_broker.handle(self, route[len(prefix):])
        parent = getattr(super(), "do_POST", None)
        return parent() if parent else self.send_error(404)

    def furniture_index_payload(self):
        if USE_SHARED_ASSETS:
            ASSET_LIBRARY["scan"](force=True)
        self.server.preview_furniture = preview_furniture()
        self.server.kinds.update(row["id"] for _, row, _ in self.server.preview_furniture.values())
        catalog_file = HERE / "furniture-catalog.json"
        localized_file = HERE / "furniture-labels.json"
        rows = BASE["read_json"](catalog_file) if catalog_file.is_file() else []
        local_rows = {}
        preview_by_path = {}
        for path, row, catalog_id in self.server.preview_furniture.values():
            exported = {"id": catalog_id, "name": row["name"], "prefab": row["id"],
                        "type": "Decoration", "ready": row["id"]}
            if USE_SHARED_ASSETS and ASSET_PREVIEWS.cached(path, "furniture"):
                exported["previewImage"] = "/generated-furniture-preview/" + row["id"] + ".webp"
                preview_by_path[path] = exported["previewImage"]
            rows.append(exported)
            if not path.is_relative_to(PATHS["user_import_root"]()):
                local_rows[path.stem.casefold()] = exported
        localized = BASE["read_json"](localized_file) if localized_file.is_file() else {}
        ids = {row["id"] for row in rows}
        prefabs = {row["prefab"].casefold() for row in rows}
        rows.extend(row for row in localized.get("supplementRows", [])
                    if row["id"] not in ids and row["prefab"].casefold() not in prefabs)
        names = localized.get("names", {})
        unavailable = localized.get("roomUnavailableNotes", {})
        previews_by_furniture = {}
        rows_by_id = {row["id"]: row for row in rows}

        def register_program_furniture(source_id, prefab, name):
            if source_id in rows_by_id:
                return
            row = local_rows.get(prefab.casefold())
            if row is None:
                row = {"ready": None}
                rows.append(row)
            row.update(id=source_id, name=name, prefab=prefab, type="Furniture")
            if not row.get("previewImage") and USE_SHARED_ASSETS and PERFORMANCES.furniture_preview(prefab):
                row["previewImage"] = f"/furniture-previews/{prefab}.webp"
            rows_by_id[source_id] = row

        for entry in self.available_native_groups(include_previews=True):
            source_id = entry["sourceId"]
            previews_by_furniture.setdefault(source_id, []).append(entry)
            prefab = str(entry.get("scene") or entry["id"]).rsplit("/", 1)[-1].split("__", 1)[0]
            register_program_furniture(source_id, prefab, entry["name"])
        if USE_SHARED_ASSETS and (BASE["R09_PREVIEW"] or PERFORMANCES.tea_assets()):
            register_program_furniture(207312, "my_event15_teapartytable", "茶会桌")
            rows_by_id[207312]["independentPreview"] = {
                "href": "/interaction/tea", "label": "三人茶会",
                "detail": "原班预览 · 未花、圣娅、渚", "aliases": ["未花", "圣娅", "渚"],
            }
        racing_preview = self.racing_preview_available()
        if racing_preview:
            register_program_furniture(211321, "my_event097_racinggame", RACING_KIND["name"])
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
                    if not row.get("ready") or row["ready"].startswith("preview-"):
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
        if USE_SHARED_ASSETS:
            # Match by the registered catalog ID, never by translated label.
            model_previews = {}
            for record in ASSET_LIBRARY["scan"]():
                if record["kind"] == "furniture" and record["path"] in preview_by_path:
                    source_id = record["metadata"].get("catalogId")
                    if isinstance(source_id, int):
                        model_previews.setdefault(source_id, preview_by_path[record["path"]])
            covers = PERFORMANCES.furniture_preview_names()
            covers.update(p.stem.casefold() for p in (HERE / "rooms" / "previews").glob("*.webp"))
            for row in rows:
                prefab = row["prefab"].rsplit("/", 1)[-1].casefold()
                if prefab in covers and re.fullmatch(r"[a-z0-9_-]+", prefab):
                    row.setdefault("previewImage", f"/furniture-previews/{prefab}.webp")
                elif row["id"] in model_previews:
                    row.setdefault("previewImage", model_previews[row["id"]])
        if USE_SHARED_ASSETS and (root := PERFORMANCES.furniture_override_root()):
            refreshed = {path.stem for path in root.glob("*.webp") if path.is_file()}
            for row in rows:
                prefab = row["prefab"].rsplit("/", 1)[-1].casefold()
                if prefab in refreshed:
                    row["previewImage"] = f"/furniture-previews/{prefab}.webp"
        return rows

    def do_GET(self):
        request = urlsplit(self.path)
        route = request.path
        if route == '/api/my-actors':
            return SHELF63.request(self, ASSEMBLY60)
        if route == '/api/assembly60':
            return self.cafe_json(200,gateway91.live())
        if route == '/shared/pair91.js':
            return self.serve_static_file(APP / route[1:], "text/javascript; charset=utf-8")
        if route == '/shared/join60.js':
            return self.serve_static_file(APP / route[1:], "text/javascript; charset=utf-8")
        if route == '/shared/save65.js':
            return self.serve_static_file(APP / route[1:], "text/javascript; charset=utf-8")
        if m := re.fullmatch(r'/api/assembly60/([a-f0-9]{64})',route):
            if not self.local_asset_access(): return self.send_error(403)
            return self.cafe_json(200,{'item':SHELF63.retrieve(m.group(1))[0] or ASSEMBLY60['recover'](m.group(1))})
        if m := re.fullmatch(r'/assemblies60/([a-f0-9]{64})\.glb',route):
            if not self.local_asset_access(): return self.send_error(403)
            path = SHELF63.retrieve(m.group(1))[1] or ASSEMBLY60['asset'](m.group(1))
            return self.serve_glb(path) if path else self.send_error(404)
        if BASE["JP42"]["handle"](self,route):
            return
        if _needs_material_refresh(route):
            refresh_material_content(self.server)
        if route == "/catalog.json" and (catalog := PERFORMANCES.legacy_catalog()).get("scenes"):
            extension = BASE["single_seats"]()
            catalog["scenes"].extend(extension["scenes"])
            catalog["actors"].extend(extension.get("seatActors", []))
            catalog["drivers"] = extension["drivers"]
            catalog["seatHandSupportVersion"] = 1
            catalog["roomSeats"] = list(self.server.seat_kinds)
            return self.cafe_json(200, PERFORMANCES.decorate_previews(catalog))
        if _is_material_asset_route(route):
            if path := PERFORMANCES.material_asset(route):
                mime = {".glb": GLB_MIME, ".png": "image/png", ".webp": "image/webp", ".json": "application/json"}.get(path.suffix.lower())
                if mime:
                    return self.serve_static_file(path, mime)
        if route.startswith(("/material-assets/", "/material-previews/")):
            return self.send_error(404)
        if route == "/api/scene-control/auto":
            # Loopback-only probe used by room.js when the operator launched with
            # --auto-connect. The consent gate stays the default; this only tells an
            # already-opened page whether the launch already granted it.
            expected = (f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}")
            if self.headers.get("Host") not in expected:
                return self.send_error(403)
            return self.cafe_json(200, {"auto": bool(getattr(self.server, "scene_auto_connect", False))})
        if route == "/api/local-assets":
            return self.cafe_json(200, self.local_asset_payload())
        if route.startswith("/api/local-assets/"):
            if not self.local_asset_access():
                return self.send_error(403)
            ident = route.rsplit("/", 1)[-1]
            if route.startswith("/api/local-assets/model/"):
                token = parse_qs(request.query).get("v", [""])[0]
                return self.serve_glb(ASSET_PREVIEWS.model(ident, token))
            if route.startswith("/api/local-assets/sidecar/"):
                image = ASSET_PREVIEWS.sidecar_for_id(ident)
                if image is None:
                    return self.send_error(404)
                return self.serve_static_file(image, "image/png" if image.suffix.lower() == ".png" else "image/webp")
            if route.startswith("/api/local-assets/thumbnail/"):
                image = ASSET_PREVIEWS.image(ident)
                return self.serve_static_file(image, "image/webp") if image else self.send_error(404)
            return self.send_error(404)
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
        if route == "/interaction/victory/groups.json" and USE_SHARED_ASSETS:
            return self.cafe_json(200, PERFORMANCES.victory())
        if route.startswith(BASE["VICTORY_CLIP_PREFIX"]):
            return self.serve_glb(BASE["victory_clip_path"](route) if USE_SHARED_ASSETS else None)
        if route.startswith(NATIVE_GROUP_URL) and route.endswith(".glb") and USE_SHARED_ASSETS:
            _, assets = PERFORMANCES.native_previews()
            if path := assets.get(route):
                return self.serve_glb(path)
        if route in ("/shared/actors58.js", "/shared/borrow58.js", "/shared/append58.js", "/shared/desk58.js", "/shared/donor100.js", "/shared/object100.js"):
            return self.serve_static_file(APP / route[1:], "text/javascript; charset=utf-8")
        if route in ("/shared/combo48.js", "/shared/parts47.js"):
            return self.serve_static_file(APP / route[1:], "text/javascript; charset=utf-8")
        if route.startswith("/shared/") and route.removeprefix("/shared/") in BASE["SHARED_UI"]:
            path = BASE["STATIC"][route]
            return self.serve_static_file(path, "text/javascript; charset=utf-8") if path.is_file() else self.send_error(404)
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
        if route in ("/viewport-resize.js", "/stage-export.js", "/stage-voice.js", "/voice-cues.js", "/stage-appearance.js", "/appearance-bridge.js", "/global-settings.js", "/special-rig.js", "/bone-borrow.js", "/stage-lighting.js"):
            module = SHARED / route[1:]
            if module.is_file():
                return self.reply(module.read_bytes(), "text/javascript; charset=utf-8")
            return self.send_error(404)
        if route.startswith("/voice-pack/"):
            return self.serve_local_voice(route.removeprefix("/voice-pack/"))
        if route.startswith("/studio/ex/"):
            # Only the local fitting iframe's public vendor modules.
            if route.startswith("/studio/ex/vendor/") and route in BASE["STATIC"]:
                return self.serve_static_file(BASE["STATIC"][route], "text/javascript; charset=utf-8")
            return self.send_error(404)
        if route == "/stages":
            return self.stage_hub()
        if route in ("/studio", "/studio/"):
            self.send_response(302)
            self.send_header("Location", "/stages#studio")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if route == "/trial-fitting":
            port = ensure_r11_server(self.server)
            self.send_response(302)
            self.send_header("Location", f"http://{self.server.server_address[0]}:{port}/expanded/fitting.html?head=o0AsvYBowqxND1DX&body=XNj7MCkXQiYDqN1q")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if route == "/open-studio":
            port = ensure_r11_server(self.server)
            query = parse_qs(request.query)
            suffix = "?empty=1" if query.get("empty") == ["1"] else ""
            url = f"http://{self.server.server_address[0]}:{port}/{suffix}"
            if query.get("resolve") == ["1"]:
                return self.cafe_json(200, {"url": url})
            self.send_response(302)
            self.send_header("Location", url)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if route in ("/interaction/tea", "/interaction/tea/"):
            # Resolve the live R11 server instead of guessing its random port.
            # The inventory link opens a new tab, so the R12 room/layout stays intact.
            port = ensure_r11_server(self.server)
            self.send_response(302)
            self.send_header("Location", f"http://{self.server.server_address[0]}:{port}/interaction/tea")
            self.send_header("Content-Length", "0")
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
        if route == "/interaction/racing/device.glb":
            return self.serve_glb(racing_asset("my_event097_racinggame.glb"))
        if route == "/interaction/racing/manifest.json":
            path = racing_asset("manifest.json")
            return self.serve_static_file(path, "application/json") if path else self.send_error(404)
        if route == "/interaction/racing/vendor/LICENSE":
            return self.serve_static_file(APP / "vendor" / "THREE-LICENSE.txt", "text/plain; charset=utf-8")
        if route in ("/interaction/racing", "/interaction/racing/"):
            if not self.racing_preview_available():
                return self.cafe_json(404, {"error": "赛车机预览需要已安装的赛车梓和赛车日富美造型。"})
            if route.endswith("/"):
                return self.reply((HERE / "performances/racing/index.html").read_bytes(), "text/html; charset=utf-8")
            self.send_response(302)
            self.send_header("Location", "/interaction/racing/" + ("?" + request.query if request.query else ""))
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if route in ("/interaction/furniture-group/", "/interaction/furniture-group/scene.json"):
            group = parse_qs(request.query).get("group", [""])[0]
            entry = next((entry for entry in self.available_native_groups(include_previews=True) if entry["id"] == group), None)
            if entry is None:
                return self.cafe_json(404, {"error": "原班家具场景或所需造型未安装。"})
            if route.endswith("scene.json"):
                return self.cafe_json(200, entry)
            return self.reply((HERE / "performances/racing/index.html").read_bytes(), "text/html; charset=utf-8")
        if route == "/api/r12":
            return self.cafe_json(200,{"app":"ANI-002/R12","version":12,"freeActors":1,"localModels":1,"localMotionSources":1,"seatLinks":1,"walkToSeat":1,"actorIndex":1,"objectPerformances":1,"roomTransport":1,"placementHandles":1,"instanceScale":1,"spatialHandles":1,"r11Lazy":1,"emptyStudio":1,"sceneControl":1,"assetCache":ASSET_CACHE_VERSION,"stagesPath":"/stages","workbench":self.server.workbench,"launcherIdentity":self.server.launcher_identity})
        if route == "/shared/device-input.js":
            return self.reply((SHARED / "global-settings.js").read_bytes(), "text/javascript; charset=utf-8")
        if route == "/api/stage-furniture":
            # Only loadable decor. Never expose source paths or bind cafe performances here.
            furniture = []
            for path, row, _ in self.server.preview_furniture.values():
                entry = {"id": row["id"], "label": row["name"], "sourceName": path.stem}
                if USE_SHARED_ASSETS and ASSET_PREVIEWS.cached(path, "furniture"):
                    entry["icon"] = "/generated-furniture-preview/" + row["id"] + ".webp"
                furniture.append(entry)
            return self.cafe_json(200, {"furniture": furniture})
        if route == "/api/stage-actors":
            return self.cafe_json(200, {"actors": [
                {"id": row["id"].removeprefix("r11:"), "label": row["name"], "sourceName": row["sourceName"],
                 **{key: row[key] for key in ("primaryClass", "aliases", "icon","jp42","userOwned","sourceKind","sourceLabel","packId") if key in row}}
                for row in BASE["JP42"]["gallery"]()+BASE["JP42"]["keep_base"](self.server.library.actor_choices())
            ]})
        if re.fullmatch(r"/stage-models/[\w~-]{1,100}", route):
            ident = route.rsplit("/", 1)[-1]
            library = self.server.library
            with library.lock:
                path = library.files[ident] if library.prepare_model(ident) else None
            return self.serve_glb(path, ident, request.query)
        if route == "/api/r12-actors":
            return self.cafe_json(200, {"actors": BASE["JP42"]["gallery"]()+BASE["JP42"]["keep_base"](self.server.library.actor_choices())})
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
            return self.cafe_json(200, PERFORMANCES.decorate_previews(self.server.furniture_index_cache.get(
                lambda: BASE["catalog_dependencies"](use_assets=USE_SHARED_ASSETS),
                self.furniture_index_payload)))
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
            path=HERE / "rooms" / (name+'.glb') if route in self.server.decor else None
            return self.serve_glb(path)
        if route.startswith("/seat-assets/"):
            if USE_SHARED_ASSETS and (mounted := BASE["studio_seat_file"](route)):
                if mounted.suffix.lower() == ".glb":
                    return self.serve_glb(mounted)
                return self.serve_static_file(mounted, BASE["MIME"][mounted.suffix.lower()])
            name = unquote(route[len("/seat-assets/"):])
            if name.endswith(".glb"):
                path = (SEAT_ASSETS / name).resolve()
                return self.serve_glb(path if path.is_relative_to(SEAT_ASSETS) else None)
        if route.startswith("/generated-furniture-preview/") and route.endswith(".webp") and USE_SHARED_ASSETS:
            token = route.rsplit("/", 1)[-1].removesuffix(".webp")
            model = self.server.preview_furniture.get(f"/furnish/{token}.glb")
            image = ASSET_PREVIEWS.cached(model[0], "furniture") if model else None
            return self.serve_static_file(image, "image/webp") if image else self.send_error(404)
        if re.fullmatch(r"/furniture-previews/[A-Za-z0-9_-]+\.webp", route):
            name = route.rsplit('/', 1)[1]
            if USE_SHARED_ASSETS and (root := PERFORMANCES.furniture_override_root()):
                if image := PERFORMANCES.file(root, name):
                    return self.serve_static_file(image, "image/webp")
            path = (HERE / "rooms" / "previews" / name).resolve()
            if path.parent == (HERE / "rooms" / "previews").resolve() and path.is_file():
                return self.reply(path.read_bytes(), "image/webp")
            if USE_SHARED_ASSETS and (mounted := PERFORMANCES.furniture_preview(Path(name).stem)):
                return self.serve_static_file(mounted, BASE["MIME"][mounted.suffix.lower()])
            return self.send_error(404)
        single = SINGLE_FILES.get(route)
        if single:
            if single[1] == GLB_MIME:
                return self.serve_glb(single[0])
            if route != "/":
                return self.serve_static_file(single[0], single[1])
        if route == "/catalog.json" and RECORDING_SEAT_CATALOG.is_file() and not BASE["R09_PREVIEW"]:
            catalog = BASE["read_json"](RECORDING_SEAT_CATALOG)
            extension = BASE["single_seats"]()
            local_scenes = [item for item in catalog["scenes"] if item["id"] in self.server.seat_kinds]
            catalog["scenes"] = local_scenes + extension["scenes"]
            catalog["actors"].extend(extension.get("seatActors", []))
            catalog["drivers"] = extension["drivers"]
            catalog["seatHandSupportVersion"] = 1
            catalog["roomSeats"] = [scene["id"] for scene in extension["scenes"] if not scene.get("previewOnly")]
            return self.cafe_json(200, catalog)
        if route in FILES:
            name, mime = FILES[route]
            path = HERE / name
            if mime == GLB_MIME:
                return self.serve_glb(path)
            if path.is_file():
                self.reply(path.read_bytes(), mime)
            else:
                self.send_error(404)
        elif (named_scene:=self.named_scene_route(route)) is not None:
            return self.serve_named_scenes(*named_scene,"GET")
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
                self.send_response(304 if matched else 200)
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
        if not racing_files_ready():
            return False
        library = self.server.library
        with library.lock:
            library.discover_models()
            return set(RACING_ROLES.values()) <= library.candidates.keys()

    def available_native_groups(self, include_previews=False):
        refresh_material_content(self.server)
        groups = native_preview_definitions() if include_previews else NATIVE_GROUPS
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
                decor = ASSET_PREVIEWS.decor_variant(stream, stat.st_size) if ident is None else None
                tag = f'"r12-glb-{version}-decor2"' if decor else f'"r12-glb-{version}"'
                cache = "private, no-cache"
                if ident is not None and query == f"v={version}":
                    cache = "private, max-age=3600, immutable"
                tags = {value.strip().removeprefix("W/")
                        for header in self.headers.get_all("If-None-Match", ()) for value in header.split(",")}
                if tag in tags or "*" in tags:
                    return self.glb_headers(304, tag, cache)
                variant = self.server.library.material_variant(ident, path, material) if material else None
                payload = decor or (variant[1] if variant else None)
                self.glb_headers(200, tag, cache, len(payload) if payload else stat.st_size)
                if payload:
                    self.wfile.write(payload)
                else:
                    shutil.copyfileobj(stream, self.wfile)
        except (FileNotFoundError, IsADirectoryError):
            self.send_error(404)
        except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
            pass

    def glb_headers(self, status, tag, cache, size=None):
        # Chromium uses ETag-only validators on HTTP/1.1 responses.
        self.send_response(status)
        self.send_header("ETag", "W/" + tag)
        self.send_header("Cache-Control", cache)
        if size is not None:
            self.send_header("Content-Type", GLB_MIME)
            self.send_header("Content-Length", str(size))
        self.end_headers()

    def stage_hub(self):
        return self.reply((HERE / "stages.html").read_bytes(), "text/html; charset=utf-8")

    def do_PUT(self):
        route = urlsplit(self.path).path
        if (named_scene:=self.named_scene_route(route)) is not None and named_scene[1] is not None:
            return self.serve_named_scenes(*named_scene,"PUT")
        if route != "/api/r12-layout":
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
    parser.add_argument("--auto-connect",action="store_true",dest="auto_connect",
                        help="允许本机咖啡厅窗口在打开时自动接上场景控制，不必再点一次按钮")
    parser.add_argument("--lan-host", help=argparse.SUPPRESS)
    args=parser.parse_args()
    host=args.lan_host or "127.0.0.1"
    USE_SHARED_ASSETS = not args.lan_host
    layout = args.layout_file.resolve() if args.layout_file else PATHS["save_file"]("cafe")
    dependencies = [R11_SERVICE, HERE / "scene_broker.py", HERE / "scene-contract.json",
                    BASE["ASSET_LIBRARY_PATH"], BASE["ASSET_PREVIEW_PATH"]]
    if CANDIDATE_CONTENT.is_file():
        dependencies.append(CANDIDATE_CONTENT)
    mode="workbench" if args.workbench else "cafe"
    dependencies.append(APP / "shared/increment42.py")
    dependencies.append(APP / "shared/module66.py")

    mode+="-0.4.2-"+asset_version(BASE["JP42"]["actors"](),os.environ.get("ANI002_READ44"),
                                    os.environ.get("ANI002_LIBRARY66",""),BASE["JP42"]["status66"]())
    start="stages#studio"
    if args.lan_host:
        mode=f"{mode}@{host}"
    identity=service_identity(Path(__file__),mode,layout,dependencies)
    httpd,port=_PORT_TOOLS["open_instance"](Handler,args.port,identity,host=host)
    if httpd is None:
        destination=f"http://{host}:{port}/"+(start if args.workbench else "")
        print(destination,flush=True)
        if not args.no_open:webbrowser.open(destination)
        raise SystemExit(0)
    with httpd as server:
        server.scene_broker=runpy.run_path(str(HERE/"scene_broker.py"))["SceneBroker"]()
        server.workbench=args.workbench
        server.scene_auto_connect=bool(args.auto_connect and not args.lan_host)
        server.workbench_origin=f"http://{host}:{server.server_port}"
        server.layout=layout
        server.layout_lock=threading.Lock()
        server.save_root=PATHS["save_root"]().resolve()
        server.launcher_identity=identity
        server.legacy_layouts=[]
        server.library=CatalogLibrary(BASE["default_library_roots"](), use_asset_library=USE_SHARED_ASSETS)
        fixed_seats = {"desk", "bench"} if BASE["R09_PREVIEW"] else {
            kind for kind in ("desk", "bench")
            if RECORDING_SEAT_CATALOG.is_file() and "/" + kind + ".glb" in SINGLE_FILES
        }
        server.seat_kinds = fixed_seats | {
            row["id"] for row in BASE["single_seats"]()["scenes"] if not row.get("previewOnly")
        }
        server.kinds=set(server.seat_kinds)
        # Only publish the server once both independent checks have finished.
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=1) as pool:
            furniture_index = pool.submit(preview_furniture)
            refresh_material_content()
            server.preview_furniture = furniture_index.result()
        server.kinds.update(row["id"] for _, row, _ in server.preview_furniture.values())
        decor=room_config().get("decor",[])
        server.kinds.update(r["id"] for r in decor)
        if racing_files_ready():
            server.kinds.add(RACING_KIND["id"])
        server.kinds.update(NATIVE_GROUPS)
        server.original_kinds = frozenset(server.kinds)
        server.furniture_index_cache = BASE["CatalogCache"]()
        server.expanded_catalog = bool(CAFE_CONTENT)
        extra_decor = CAFE_CONTENT.get("decor", ())
        server.kinds.update(r["id"] for r in extra_decor)
        server.decor={r["furniture"] for r in (*decor, *extra_decor)}
        url=f"{server.workbench_origin}/"
        if args.workbench:url+=start
        print(url,flush=True)
        if not args.no_open:
            webbrowser.open(url)
        server.serve_forever()
