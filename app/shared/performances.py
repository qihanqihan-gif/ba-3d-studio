"""Resolve mounted performance definitions. Paths stay on the local server."""
from functools import lru_cache
from pathlib import Path
import re
import runpy
from time import monotonic

MATERIALS = runpy.run_path(str(Path(__file__).with_name("material_registry.py")))
from urllib.parse import unquote

SEAT_MANIFESTS = ("目录.json", "社区互动01/目录.json", "日服互动01/目录.json",
                  "日服桥区04/目录.json", "日服桥区04/场景.json",
                  "日服桥区04/场景补组.json", "日服桥区04/共享布景.json")
PLAYER_SUFFIXES = {".glb", ".json", ".png", ".webp"}
VICTORY_PREFIX = "/interaction/victory/clips/"
NATIVE_PREFIX = "/interaction/native-group/"


class Performances:
    def __init__(self, assets, app):
        self.assets = assets
        self.app = app

    def roots(self):
        return self.assets["roots"]()

    def material_stamp(self, relatives):
        """A cheap change detector for material index files."""
        rows = []
        for root in self.roots():
            for relative in relatives:
                try:
                    stat = (root / relative).stat()
                    rows.append((str(root), relative, stat.st_mtime_ns, stat.st_size))
                except OSError:
                    rows.append((str(root), relative, 0, 0))
        return tuple(rows)

    def file(self, root, relative):
        suffix = Path(relative).suffix.lower()
        if suffix in PLAYER_SUFFIXES:
            return self.assets["safe_file"](root, relative, suffix)
        return None

    def definition(self, root, relative):
        path = self.file(root, relative)
        if not path or path.suffix != ".json":
            return {}
        try:
            stat = path.stat()
        except OSError:
            return {}
        data = self.read_definition(path, stat.st_mtime_ns, stat.st_size)
        return data if isinstance(data, dict) else {}

    @lru_cache(maxsize=64)
    def read_definition(self, path, mtime, size):
        return self.assets["read_json"](path, {})

    def seat_roots(self, bundled):
        roots = [bundled, *self.optional_seat_roots()]
        for root in self.roots():
            roots.append(root / "演出库" / "单席家具")
            info = self.definition(root, "演出库/索引/单席来源.json")
            for folder in info.get("roots", []):
                if isinstance(folder, str) and folder and not Path(folder).is_absolute() and ".." not in Path(folder).parts and ":" not in folder and "\\" not in folder:
                    roots.append(root / folder)
        return tuple(dict.fromkeys(folder.resolve() for folder in roots if self.assets["regular_directory"](folder)))

    def seats(self, bundled):
        result = {key: {} for key in ("scenes", "drivers", "seatActors")}
        corrections = {}
        for root in self.seat_roots(bundled):
            for name in SEAT_MANIFESTS:
                data = self.definition(root, name)
                for key, entries in result.items():
                    for row in data.get(key, []):
                        if isinstance(row, dict) and isinstance(row.get("id"), str):
                            entries[row["id"]] = row
                for ident, patch in data.get("sceneCorrections", {}).items():
                    corrections.setdefault(ident, {}).update(patch)
        rows = {key: list(items.values()) for key, items in result.items()}
        rows["scenes"] = [{**row, **corrections.get(row["id"], {})} for row in rows["scenes"]]
        return rows

    def _seat_file(self, roots, url):
        prefix = "/seat-assets/"
        if not isinstance(url, str) or not url.startswith(prefix):
            return None
        name = unquote(url[len(prefix):])
        return next((path for root in roots if (path := self.file(root, name))), None)

    def seat_file(self, bundled, url):
        return self._seat_file(self.seat_roots(bundled), url)

    def seat_resolver(self, bundled):
        """Resolve repeated player paths against one request's source snapshot."""
        roots = self.seat_roots(bundled)
        resolved = {}

        def resolve(url):
            if not isinstance(url, str):
                return None
            if url not in resolved:
                resolved[url] = self._seat_file(roots, url)
            return resolved[url]

        return resolve

    def victory(self):
        groups = {}
        bundled = self.app / "cafe" / "victory"
        for root in (bundled, *(root / "演出库/联合胜利" for root in self.roots())):
            for key, group in self.definition(root, "groups.json").get("groups", {}).items():
                if (re.fullmatch(r"[\w-]{1,96}", key) and isinstance(group, dict)
                        and isinstance(group.get("actors"), list)):
                    groups[key] = group
        return self.decorate_previews({"version": 1, "groups": groups})

    def victory_clip(self, route):
        if path := MATERIALS["victory_routes"](self).get(route):
            return path
        name = unquote(route.removeprefix(VICTORY_PREFIX))
        if re.fullmatch(r"[\w .()~-]+\.glb", name):
            for root in (*(root / "演出库/联合胜利" for root in reversed(self.roots())),
                         self.app / "cafe/victory"):
                if path := self.file(root, "clips/" + name):
                    return path
        return None

    def native_previews(self):
        """Rebuilt on every request by the room server, so reuse it briefly."""
        stamp = self.material_stamp(("演出库/索引/家具反查.json",))
        cached = getattr(self, "_native_previews_cache", None)
        if cached and cached[0] == stamp and monotonic() - cached[1] < MATERIALS["CACHE_TTL"]:
            return cached[2]
        value = self._native_previews()
        self._native_previews_cache = (stamp, monotonic(), value)
        return value

    def _native_previews(self):
        groups, files = {}, {}
        for root in self.roots():
            for group in self.definition(root, "演出库/索引/家具反查.json").get("links", []):
                if group.get("kind") != "nativeGroup" or not isinstance(group.get("plan"), str):
                    continue
                plan = "演出库/" + group["plan"]
                definition = self.definition(root, plan).get(str(group.get("sourceKey")))
                if not definition:
                    continue
                ident = definition["id"]
                if not re.fullmatch(r"[\w-]{1,96}", ident):
                    continue
                folder = plan.rsplit("/", 1)[0]
                roles = definition["pairedRoles"]
                names = [definition["device"], *(role["file"] for role in roles.values()),
                         *(prop["file"] for prop in definition.get("props", []))]
                names = {name: self.file(root, folder + "/" + name)
                         for name in names if re.fullmatch(r"[a-zA-Z0-9_-]+\.glb", name)}
                if definition["device"] not in names or not all(names.values()):
                    continue
                urls = {name: NATIVE_PREFIX + ident + "/" + name for name in names}
                files.update({urls[key]: path for key, path in names.items()})
                def source(spec):
                    return {**spec, "url": urls[spec["file"]]}
                if any(role["file"] not in names for role in roles.values()) or any(
                        prop["file"] not in names for prop in definition.get("props", [])):
                    continue
                source_id = str(group.get("furnitureId", "")).removeprefix("cafe-")
                if not source_id.isdecimal():
                    continue
                groups[ident] = {**definition, "sourceId": int(source_id), "previewOnly": True,
                                 "furniture": urls[definition["device"]],
                                 "pairedRoles": {key: source(role) for key, role in roles.items()},
                                 "props": [source(prop) for prop in definition.get("props", [])]}
        ready, mounted = self.native_room()
        groups.update(ready)
        files.update(mounted)
        return self.decorate_previews(groups), files

    def optional_seat_roots(self):
        config = self.assets["read_json"](self.app.parent / "user/performance-sources.json", {})
        if not isinstance(config, dict):
            return []
        entries = config.get("singleSeatRoots", [])
        if not isinstance(entries, list):
            return []
        paths = [Path(item) for item in entries if isinstance(item, str)]
        return [path for path in paths if path.is_absolute() and path.parent != path
                and self.assets["regular_directory"](path)
                and self.file(path.resolve(), "目录.json")]

    def furniture_labels(self):
        labels = {}
        for root in self.roots():
            for row in self.definition(root, "家具库/索引/家具目录.json").get("items", []):
                if not isinstance(row, dict) or not isinstance(row.get("label"), str):
                    continue
                for variant in row.get("placementModels", []):
                    if isinstance(variant, dict) and isinstance(variant.get("path"), str):
                        labels[Path(variant["path"]).stem.casefold()] = row["label"]
        return labels


    def tea_assets(self):
        config = self.assets["read_json"](self.app.parent / "user/performance-sources.json", {})
        root = config.get("teaRoot") if isinstance(config, dict) else None
        if not root:
            for material_root in reversed(self.roots()):
                if self.file(material_root, "演出库/茶会桌三席/三席演出.json"):
                    root = str(material_root / "演出库/茶会桌三席")
                    break
        tea = Path(root) if isinstance(root, str) and root else None
        if not tea or not tea.is_absolute() or tea.parent == tea or not self.assets["regular_directory"](tea):
            return {}
        tea = tea.resolve()
        filenames = {"/tea/cast.json": "三席演出.json", "/tea/scene.json": "furniture/teapartytable-timeline.json",
                     "/tea/table.glb": "furniture/teapartytable-native.glb", "/tea/steam-curves.json": "茶烟曲线.json",
                     "/tea/steam-tile.png": "茶烟图格.png", "/tea/props.glb": "actors/Nagisa-茶具.glb"}
        for actor in ("CH0069", "CH0070", "Nagisa"):
            filenames[f"/tea/body/{actor}.glb"] = f"{actor}-茶会身体.glb"
            filenames[f"/tea/halo/{actor}.glb"] = f"halos/{actor.upper()}.glb"
        files = {route: self.file(tea, relative) for route, relative in filenames.items()}
        return files if all(files.values()) else {}

    def furniture_override_root(self):
        config = self.assets["read_json"](self.app.parent / "user/performance-sources.json", {})
        raw = config.get("furniturePreviewOverrideRoot") if isinstance(config, dict) else None
        if isinstance(raw, str) and (path := Path(raw)).is_absolute() and path.parent != path:
            return self.assets["regular_directory"](path)
        return None

    def furniture_preview(self, prefab):
        if not isinstance(prefab, str) or not re.fullmatch(r"[a-z0-9_-]{1,150}", prefab.casefold()):
            return None
        for root in self.roots():
            for suffix in (".webp", ".png"):
                for folder in ("家具库/assets", "家具库/previews", "场景库/assets"):
                    if path := self.file(root, f"{folder}/{prefab}{suffix}"):
                        return path
        config = self.assets["read_json"](self.app.parent / "user/performance-sources.json", {})
        raw = config.get("furniturePreviewRoot") if isinstance(config, dict) else None
        folder = self.assets["regular_directory"](Path(raw)) if isinstance(raw, str) and Path(raw).is_absolute() else None
        if folder and folder.parent != folder:
            for suffix in (".webp", ".png"):
                if path := self.file(folder, prefab + suffix):
                    return path
        return None

    def native_room(self):
        return MATERIALS["native_room"](self)

    def preview_file(self, route):
        return MATERIALS["preview_file"](self, route)

    def material_asset(self, route):
        return MATERIALS["material_asset"](self, route)

    def decorate_previews(self, payload):
        return MATERIALS["decorate"](self, payload)

    def appearance(self):
        return MATERIALS["appearance"](self)

    def legacy_catalog(self):
        return MATERIALS["legacy_catalog"](self)
