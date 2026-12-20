"""Resolve mounted performance definitions. Paths stay on the local server."""
from functools import lru_cache
from pathlib import Path
import re
import runpy
from time import monotonic

MATERIALS = runpy.run_path(str(Path(__file__).with_name("material_registry.py")))
LIBRARY = runpy.run_path(str(Path(__file__).resolve().parent.parent / "library_paths.py"))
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
        """A cheap change detector for material index files.

        `relatives` 是可以带旧模块名的说明性路径（如 "演出库/索引/家具反查.json"），
        这里逐根归一成磁盘实际名后再 stat —— 否则目录一改名，stat 全部失败、
        时间戳恒为 (0,0)，下面的缓存就再也不会失效。
        """
        rows = []
        for root in self.roots():
            for relative in relatives:
                relative = LIBRARY["map_relative"](root, relative)
                try:
                    stat = (root / relative).stat()
                    rows.append((str(root), relative, stat.st_mtime_ns, stat.st_size))
                except OSError:
                    rows.append((str(root), relative, 0, 0))
        return tuple(rows)

    def file(self, root, relative):
        """素材读取的唯一出口：先归一模块目录名，再交给 safe_file 做越界/链接校验。

        definition() 也走这里，所以旧名、新名、玩家自定义的目录名都在这一个地方被消化，
        下游不需要知道磁盘上到底叫 `演出库` 还是 `互动演出库`。
        """
        relative = LIBRARY["map_relative"](root, relative)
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
            roots.append(LIBRARY["module_path"](root, "performance", "单席家具"))
            info = self.definition(root, LIBRARY["rel"](root, "performance", "索引", "单席来源.json"))
            for folder in info.get("roots", []):
                if isinstance(folder, str) and folder and not Path(folder).is_absolute() and ".." not in Path(folder).parts and ":" not in folder and "\\" not in folder:
                    roots.append(root / LIBRARY["map_relative"](root, folder))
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
        for root in (bundled, *(LIBRARY["module_path"](root, "performance", "联合胜利") for root in self.roots())):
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
            for root in (*(LIBRARY["module_path"](root, "performance", "联合胜利")
                           for root in reversed(self.roots())),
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
            for group in self.definition(root, LIBRARY["rel"](root, "performance", "索引", "家具反查.json")).get("links", []):
                if group.get("kind") != "nativeGroup" or not isinstance(group.get("plan"), str):
                    continue
                plan = LIBRARY["rel"](root, "performance", group["plan"])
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
            for row in self.definition(root, LIBRARY["rel"](root, "furniture", "索引", "家具目录.json")).get("items", []):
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
                if self.file(material_root, LIBRARY["rel"](material_root, "performance", "茶会桌三席", "三席演出.json")):
                    root = str(LIBRARY["module_path"](material_root, "performance", "茶会桌三席"))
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

    def furniture_preview_names(self):
        """Discover actual cover files once per inventory, without probing every single seat."""
        folders = []
        for root in self.roots():
            for kind, name in (("furniture", "assets"), ("furniture", "previews"), ("scene", "assets")):
                folders.append(root / LIBRARY["rel"](root, kind, name))
        config = self.assets["read_json"](self.app.parent / "user/performance-sources.json", {})
        extra = config.get("furniturePreviewRoot") if isinstance(config, dict) else None
        if isinstance(extra, str) and Path(extra).is_absolute() and Path(extra).parent != Path(extra):
            folders.append(Path(extra))
        names = set()
        for folder in folders:
            if directory := self.assets["regular_directory"](folder):
                try:
                    names.update(p.stem.casefold() for p in directory.iterdir()
                                 if p.suffix.lower() in (".png", ".webp") and p.is_file() and not p.is_symlink())
                except OSError:
                    continue
        return names

    def furniture_preview(self, prefab):
        if not isinstance(prefab, str) or not re.fullmatch(r"[a-z0-9_-]{1,150}", prefab.casefold()):
            return None
        for root in self.roots():
            folders = (LIBRARY["rel"](root, "furniture", "assets"),
                       LIBRARY["rel"](root, "furniture", "previews"),
                       LIBRARY["rel"](root, "scene", "assets"))
            for suffix in (".webp", ".png"):
                for folder in folders:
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

    def selfcheck(self):
        """素材自检：把 native_previews 里那些静默 continue 的缺件收集成可读结果。

        只查索引与文件是否存在，不加载任何 GLB；按索引时间戳缓存，素材页反复刷新
        只算一次，不会拖慢首屏。
        """
        stamp = self.material_stamp(("演出库/索引/家具反查.json", "演出库/联合胜利/groups.json"))
        cached = getattr(self, "_selfcheck_cache", None)
        if cached and cached[0] == stamp and monotonic() - cached[1] < MATERIALS["CACHE_TTL"]:
            return cached[2]
        value = self._selfcheck()
        self._selfcheck_cache = (stamp, monotonic(), value)
        return value

    def _missing_for(self, link):
        """一条互动链接缺了什么。三种形态各有各的解析口，不能混着猜。"""
        for root in self.roots():
            ident = link.get("roomDefinitionKey")
            if ident:
                # 形态一：原生入房互动.json 里的 definitions + routeAssets
                data = self.definition(root, LIBRARY["rel"](root, "performance", "索引", "原生入房互动.json"))
                spec = (data.get("definitions") or {}).get(str(ident))
                if not isinstance(spec, dict):
                    return ["原生入房互动.json 里没有 " + str(ident)]
                if not spec.get("pairedRoles"):
                    return ["未配置 pairedRoles"]
                routes = data.get("routeAssets") or {}
                wanted = []
                for key, value in (spec.get("pairedRoles") or {}).items():
                    url = value.get("url") if isinstance(value, dict) else None
                    if not url or not self.file(root, str(routes.get(url) or "")):
                        wanted.append(str(url or key))
                if wanted:
                    return sorted(set(wanted))
                return ["配对资产校验未通过（文件在但校验和或结构不符）"]
            plan = LIBRARY["rel"](root, "performance", str(link.get("plan") or ""))
            folder = plan.rsplit("/", 1)[0]
            key = link.get("sourceKey")
            # 形态二：plan 是 manifest，sourceKey 取其中一条定义；
            # 形态三：plan 本身就是定义（如 211325 的原时间轴），没有 sourceKey。
            definition = self.definition(root, plan).get(str(key)) if key else self.definition(root, plan)
            if not isinstance(definition, dict):
                return [plan.rsplit("/", 1)[-1]]
            names = [definition.get("device")]
            paired = definition.get("pairedRoles")
            if isinstance(paired, dict):
                names.extend(role.get("file") for role in paired.values() if isinstance(role, dict))
            for prop in definition.get("props") or ():
                if isinstance(prop, dict):
                    names.append(prop.get("file"))
            wanted = []
            for name in names:
                if name and not self.file(root, folder + "/" + str(name)):
                    wanted.append(str(name))
            return sorted(set(wanted)) or ["资产齐全但未进入可用列表"]
        return ["素材库不可读"]

    def _selfcheck(self):
        links, singles, roles = [], [], []
        for root in self.roots():
            for link in self.definition(root, LIBRARY["rel"](root, "performance", "索引", "家具反查.json")).get("links", []):
                if not isinstance(link, dict):
                    continue
                if link.get("kind") == "nativeGroup":
                    links.append(link)
                else:
                    device = link.get("deviceModel")
                    missing = [] if device and self.file(root, LIBRARY["rel"](root, "performance", str(device))) else [str(device or "deviceModel")]
                    singles.append({"label": link.get("label") or link.get("id"), "kind": link.get("kind"),
                                    "missing": missing})
            for row in self.definition(root, "索引/角色目录.json" if (root/"索引/角色目录.json").exists() else "角色目录.json").get("entries", []):
                if not isinstance(row, dict):
                    continue
                relative = row.get("relativePath")
                if isinstance(relative, str) and not self.file(root, relative):
                    roles.append({"label": row.get("label") or relative, "missing": [relative]})
        # 两种可用性判定都在下游：preview 走 manifest，room 走原生入房定义。
        # 自检不另起一套判定，直接对齐这两个函数的产物，避免误报。
        ready = set()
        try:
            ready.update(self.native_previews()[0])
            ready.update(self.native_room()[0])
        except Exception:
            pass
        missing_groups = [{"label": link.get("label") or link.get("id"), "missing": self._missing_for(link)}
                          for link in links if str(link.get("id") or "") not in ready]
        victory = self.victory().get("groups", {})
        return {
            "groups": len(links),
            "groupsReady": len(links) - len(missing_groups),
            "groupsMissing": missing_groups[:20],
            "singleSeat": len(singles),
            "singleSeatReady": sum(1 for row in singles if not row["missing"]),
            "singleSeatMissing": [row for row in singles if row["missing"]][:20],
            "victory": len(victory) if isinstance(victory, dict) else 0,
            "roles": len(roles),
            "rolesMissing": roles[:20],
        }

    def native_room(self):
        return MATERIALS["native_room"](self)

    def preview_file(self, route):
        return MATERIALS["preview_file"](self, route)

    def preview_counts(self):
        records = MATERIALS["preview_records"](self)
        return {kind: sum(key[0] == kind for key in records) for kind in ("victory", "furniture")}

    def material_asset(self, route):
        return MATERIALS["material_asset"](self, route)

    def decorate_previews(self, payload):
        return MATERIALS["decorate"](self, payload)

    def appearance(self):
        return MATERIALS["appearance"](self)

    def legacy_catalog(self):
        return MATERIALS["legacy_catalog"](self)
