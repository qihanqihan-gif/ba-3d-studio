"""Discover player assets while keeping settings and scan state beside the app."""
import hashlib
import json
import os
import struct
from pathlib import Path, PurePosixPath
import runpy
import tempfile
import stat
import threading
from time import monotonic
from urllib.parse import urlsplit

PACKAGE_ROOT = runpy.run_path(str(Path(__file__).with_name("paths.py")))["ROOT"]
USER_DIR = Path(os.environ["STUDIO_STATE"]) if "STUDIO_STATE" in os.environ else PACKAGE_ROOT / "user"
USER_IMPORT_ROOT = USER_DIR / "imports"
SOURCES_FILE = USER_DIR / "asset-sources.json"
INDEX_FILE = USER_DIR / "asset-index.json"

# 素材库模块目录名统一由 library_paths 决定：新名优先、旧名永久兼容。
# 这里不再各写一份中文名表 —— 以前三处各写一份，改名时必然漏掉一处。
LIBRARY = runpy.run_path(str(Path(__file__).resolve().parent / "library_paths.py"))
CATEGORY_NAMES = {kind: LIBRARY["module_names"](kind) for kind in ("role", "furniture", "scene")}
VOICE_NAMES = LIBRARY["module_names"]("voice")
AUDIO_EXTENSIONS = {".ogg", ".wav", ".mp3", ".m4a", ".opus", ".aac", ".flac"}
LOCK = threading.RLock()
_snapshot = None
_unregistered_snapshot = None
FINGERPRINT_LIMIT = 512 * 1024 * 1024
DROP_MODEL_LIMIT = 256 * 1024 * 1024
DROP_JSON_LIMIT = 64 * 1024 * 1024
_drop_validation_cache = {}


def read_json(path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return default


def save_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        mode="w", dir=path.parent, prefix=path.name + ".", suffix=".tmp", encoding="utf-8", delete=False
    ) as stream:
        temporary = Path(stream.name)
        json.dump(value, stream, ensure_ascii=False, separators=(",", ":"))
        stream.write("\n")
    try:
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def linked(path):
    info = path.lstat()
    return stat.S_ISLNK(info.st_mode) or bool(getattr(info, "st_file_attributes", 0) & 0x400)


def regular_directory(path):
    try:
        if path.is_dir() and not linked(path):
            return path.resolve(strict=True)
    except OSError:
        pass
    return None


def env_assets():
    """BA_ASSET_ROOT：素材包解压在任意位置时用它指定，和 app/paths.py 是同一个变量。

    素材库约 4.6 GB，不随仓库分发。设了这个变量就以它为准、**不再叠加其它根**——
    否则"指到空目录"的裸启动测试会悄悄回落到旧库，测了等于没测。
    """
    value = os.environ.get("BA_ASSET_ROOT")
    if not value:
        return None
    path = Path(value).expanduser()
    try:
        return path.resolve(strict=True) if path.is_dir() else None
    except OSError:
        return None


def package_assets():
    override = env_assets()
    if override is not None:
        return override
    local, english = PACKAGE_ROOT / "素材库", PACKAGE_ROOT / "assets"
    return english if not local.is_dir() and english.is_dir() else local


def configured():
    stored = read_json(SOURCES_FILE, {})
    return stored if isinstance(stored, dict) else {}


def settings():
    stored = configured()
    root, source = stored.get("root", ""), stored.get("source", "")
    root = root if isinstance(root, str) else ""
    source = source if isinstance(source, str) else ""
    result = {"root": root, "source": source, "defaultRoot": str(package_assets())}
    if root and not regular_directory(Path(root)):
        result["warning"] = "附加素材库暂不可用，仍可使用包内素材。"
    return result


def configure(root=None, source=None):
    global _snapshot
    with LOCK:
        state = configured()
        if root is not None:
            path = Path(root).expanduser()
            if root and (not path.is_absolute() or path.parent == path or not regular_directory(path)):
                raise ValueError("请选择一个存在的素材文件夹，请勿使用盘符根目录。")
            state["root"] = str(path.resolve()) if root else ""
        if source is not None:
            parsed = urlsplit(source)
            if source and (parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username is not None):
                raise ValueError("请输入有效的 HTTP 或 HTTPS 素材地址。")
            state["source"] = source
        save_json(SOURCES_FILE, state)
        if root is not None:
            _snapshot = None
        return settings()


def roots(*, include_imports=False):
    # Only discovery expands to the pinned, read-only library. Player imports,
    # previews and downloads continue using paths.py in the private workspace.
    choices = [package_assets()]
    mount = readonly_library66()
    if mount is not None:
        choices.append(mount)
    # The whole user directory must never be treated as a library. Direct
    # files are handled by scan() without following any subdirectories.
    if include_imports and regular_directory(USER_IMPORT_ROOT)==USER_IMPORT_ROOT:
        choices.append(USER_IMPORT_ROOT)
    root = settings()["root"]
    if root:
        choices.append(Path(root))
    return tuple(dict.fromkeys(path for item in choices if (path := regular_directory(item)) is not None
                               and ((include_imports and path==USER_IMPORT_ROOT) or not path.is_relative_to(USER_DIR))))


def role_index_path(root):
    current=root / "索引" / "角色目录.json"
    return current if current.exists() else root / "角色目录.json"


def readonly_library66():
    raw = os.environ.get("ANI002_LIBRARY66")
    if os.environ.get("ANI002_READ44") != "1" or not raw:
        return None
    root = Path(raw)
    file = role_index_path(root)
    try:
        if (root.is_absolute() and file.resolve() == file and file.stat().st_size < 8*1024**2
                and hashlib.sha256(file.read_bytes()).hexdigest() == "d9ca264d351a87da125ad740e81f58618b17fb2971d7bc570d08fa02fa3b7ce2"):
            return root
    except (OSError, RuntimeError):
        pass
    return None


def safe_file(root, relative, suffix):
    if not isinstance(relative, str) or "\\" in relative or ":" in relative:
        return None
    path = PurePosixPath(relative)
    if path.is_absolute() or ".." in path.parts:
        return None
    source = root.joinpath(*path.parts)
    try:
        if source.suffix.casefold() != suffix or not source.is_file():
            return None
        # Check all relative components once. Keep strict resolution and
        # root containment below. No link verdict survives a scan.
        item = source
        for _ in path.parts:
            if linked(item):
                return None
            item = item.parent
        resolved = source.resolve(strict=True)
        return resolved if resolved.is_relative_to(root) else None
    except OSError:
        return None


def portable_rows(root):
    rows = []
    role_index = read_json(role_index_path(root), {})
    entries = role_index.get("entries", []) if isinstance(role_index, dict) else []
    for row in entries:
        if not isinstance(row, dict):
            continue
        meta = dict(row.get("sourceIndexEntry") or {})
        meta.update({key: row[key] for key in ("id", "label", "aliases", "kind") if key in row})
        meta["indexSha256"] = row.get("sha256")
        rows.append((row.get("relativePath"), "role", meta))
    furniture = read_json(LIBRARY["module_path"](root, "furniture", "索引", "家具目录.json"), {})
    for row in furniture.get("items", []) if isinstance(furniture, dict) else []:
        if not isinstance(row, dict):
            continue
        for variant in row.get("placementModels", []):
            relative = variant.get("path") if isinstance(variant, dict) else None
            if isinstance(relative, str):
                rows.append((LIBRARY["rel"](root, "furniture", relative), "furniture", row))
    for name in ("room.glb", "room-20x20.glb"):
        path = LIBRARY["rel"](root, "scene", "房间模块", name)
        if (root / path).is_file():
            rows.append((path, "scene", {}))
    return rows


HOUSEKEEPING = {"试穿补件", "抽卡演出", "关卡扩展", "活动与敌人", "索引", "previews", "素材打包暂存文件夹", "存档", "saves", "user", "cache", "缓存"}
# 演出与语音两个模块不是"玩家自建目录"，扫它们会把上千个演出/音频文件当模型塞进目录。
NOT_A_DROP_ZONE = {name.casefold() for name in (
    *LIBRARY["module_names"]("performance"), *LIBRARY["module_names"]("voice"))}
TYPED_DIR_NAMES = {name.casefold() for names in CATEGORY_NAMES.values() for name in names}


def folder_models(root, *, skip_indexed_assets=False):
    """根目录平铺 GLB + 受支持的类型目录 + 玩家自建的一层子目录。

    以前有正式索引时只扫根目录平铺文件（`loose_only`），类型目录整个跳过——于是玩家把
    新家具扔进 `普通家具库/` 反而看不见，而那里恰恰是最直觉的放法。现在三种位置都扫：

    - `素材库/*.glb` 平铺
    - `素材库/普通家具库|角色库|咖啡厅场景库/**`（旧名 `家具库`/`场景库` 同样认），深度 3 层以内
    - `素材库/玩家自建目录/` 及其下一层，跳过程序自己的目录和 `互动演出库`/`语音库`

    `skip_indexed_assets`：正式索引认领的是 `<类型目录>/assets/` 这一层（家具目录 667 条
    placementModels、场景 776 个分件都在里面）。索引存在时跳过它，否则会把 776 个场景
    分件和 110 个墙地板分件塞进目录，冷扫还会从 0.9 秒涨到 2.8 秒。玩家自建目录和
    类型目录根部仍然照扫，所以"扔进 普通家具库/"照样能认。
    """
    for path in sorted(root.iterdir()):
        if path.suffix.casefold() == ".glb":
            yield path.name, None
    for kind, names in CATEGORY_NAMES.items():
        for name in names:
            subtree = regular_directory(root / name)
            if subtree is None or not subtree.is_relative_to(root):
                continue
            for base, dirs, files in os.walk(subtree, topdown=True, followlinks=False):
                folder = Path(base)
                depth = len(folder.relative_to(subtree).parts)
                dirs[:] = [name for name in sorted(dirs)
                           if depth < 3 and not name.startswith(".")
                           and not (skip_indexed_assets and depth == 0 and name.casefold() == "assets")
                           and regular_directory(folder / name) is not None]
                for filename in sorted(files):
                    if Path(filename).suffix.casefold() == ".glb":
                        yield (folder / filename).relative_to(root).as_posix(), kind
    for entry in sorted(root.iterdir()):
        if not entry.is_dir() or entry.name.startswith("."):
            continue
        key = entry.name.casefold()
        if key in TYPED_DIR_NAMES or key in HOUSEKEEPING or key in NOT_A_DROP_ZONE:
            continue
        subtree = regular_directory(entry)
        if subtree is None or not subtree.is_relative_to(root):
            continue
        for base, dirs, files in os.walk(subtree, topdown=True, followlinks=False):
            folder = Path(base)
            depth = len(folder.relative_to(subtree).parts)
            dirs[:] = [name for name in sorted(dirs) if depth < 1 and not name.startswith(".")
                       and regular_directory(folder / name) is not None]
            for filename in sorted(files):
                if Path(filename).suffix.casefold() == ".glb":
                    yield (folder / filename).relative_to(root).as_posix(), None


def known_names(root=None):
    """名字表：包内自带的两份小表，再加素材根里正式索引登记过的条目。

    包内的 `cafe/furniture-catalog.json` 只有 2 条（chair_01、sidetable），拿它认家具
    等于没有；真正的 667 条名字在 `普通家具库/索引/家具目录.json` 的 placementModels 里。
    不读它的话，玩家平铺进来的互动家具会被一律判成角色，进不了家具列表。
    """
    role_names = {}
    data = read_json(Path(__file__).parent / "studio" / "catalog" / "ba-role-names.json", {})
    for name, record in data.items() if isinstance(data, dict) else ():
        if isinstance(record, dict):
            role_names[name.casefold()] = record
    furniture_names = {}
    data = read_json(Path(__file__).parent / "cafe" / "furniture-catalog.json", [])
    for row in data if isinstance(data, list) else []:
        if isinstance(row, dict) and row.get("prefab"):
            key = Path(row["prefab"]).name.casefold()
            furniture_names[key] = {"label": row.get("name") or key}
    if root is None:
        return role_names, furniture_names
    furniture = read_json(LIBRARY["module_path"](root, "furniture", "索引", "家具目录.json"), {})
    for row in (furniture.get("items", []) if isinstance(furniture, dict) else ()):
        if not isinstance(row, dict) or not isinstance(row.get("label"), str):
            continue
        for variant in row.get("placementModels") or ():
            if isinstance(variant, dict) and isinstance(variant.get("path"), str):
                furniture_names[Path(variant["path"]).stem.casefold()] = {"label": row["label"]}
    roles = read_json(role_index_path(root), {})
    for row in (roles.get("entries", []) if isinstance(roles, dict) else ()):
        if not isinstance(row, dict) or not isinstance(row.get("label"), str):
            continue
        relative = row.get("relativePath")
        if isinstance(relative, str):
            role_names.setdefault(Path(relative).stem.casefold(), {"label": row["label"]})
    return role_names, furniture_names


def make_entry(path, kind, meta):
    try:
        stat = path.stat()
    except OSError:
        return None
    metadata = dict(meta or {})
    metadata.pop("userOwned", None)  # only a verified private path can set this flag
    # This candidate has two materially different kinds of GLB: files shipped
    # with the library and files imported into the player-owned drop zone.  Do
    # not derive this from the generated local-* identity: an existing library
    # character can legitimately receive that identity too.
    player_assets = package_assets()
    try:
        if path.is_relative_to(USER_IMPORT_ROOT) or path.parent == USER_DIR:
            metadata["sourceKind"] = "persistent"
            metadata["userOwned"] = True
            metadata["sourceLabel"] = "个人文件 · user" if path.parent == USER_DIR else "本地导入 · 用户库"
        else:
            metadata["sourceKind"] = "persistent" if path.is_relative_to(player_assets) and not metadata.get("indexSha256") else "library"
            if metadata["sourceKind"] == "persistent":
                metadata["sourceLabel"] = "本地导入 · 素材库"
    except (OSError, RuntimeError, ValueError):
        metadata["sourceKind"] = "unknown"
    return {
        "path": path, "kind": kind, "label": meta.get("label") or path.stem,
        "assetId": meta.get("id"), "metadata": metadata,
        "stamp": (stat.st_size, stat.st_mtime_ns),
    }


def direct_files():
    """Only regular, first-level character files. Never recurse through player data."""
    if regular_directory(USER_DIR) != USER_DIR:
        return ()
    try:
        return tuple(path for f in sorted(USER_DIR.iterdir())
                     if not f.name.startswith(".") and f.suffix.casefold() == ".glb"
                     and (path := safe_file(USER_DIR, f.name, ".glb")) is not None)
    except OSError:
        return ()


def validate_glb_json(chunk):
    try:
        document = json.loads(chunk.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError) as error:
        raise ValueError("GLB JSON 无效") from error
    if not isinstance(document, dict) or not isinstance(document.get("asset"), dict) or document["asset"].get("version") != "2.0":
        raise ValueError("GLB 版本无效")
    pending = [document]
    while pending:
        value = pending.pop()
        if isinstance(value, dict):
            if "uri" in value:
                raise ValueError("GLB 含外部资源 URI")
            pending.extend(value.values())
        elif isinstance(value, list):
            pending.extend(value)
    return document


def drop_reason(path, stamp):
    """The picker and diagnostic panel share one verdict per file revision."""
    cached = _drop_validation_cache.get(path)
    if cached and cached[0] == stamp:
        return cached[1]
    def inspect():
        if stamp[0] > DROP_MODEL_LIMIT:
            return "文件超过 256 MiB"
        if stamp[0] < 20:
            return "文件头不完整"
        with path.open("rb") as stream:
            sig, version, size, length, kind = struct.unpack("<4sIII4s", stream.read(20))
            if sig != b"glTF" or version != 2:
                return "需要 GLB 2.0 文件"
            if size != stamp[0]:
                return "文件长度不符，请确认已复制完成"
            if kind != b"JSON" or length % 4 or length > min(size-20, DROP_JSON_LIMIT):
                return "模型描述块无效或超过 64 MiB"
            chunk = stream.read(length)
            if len(chunk) != length:
                return "模型描述不完整"
            try:
                doc = validate_glb_json(chunk)
            except ValueError as error:
                return "请将贴图和缓冲区内嵌到 GLB" if "URI" in str(error) else "模型描述无效"
            if not isinstance(doc.get("meshes"), list) or not doc["meshes"]:
                return "不含可用网格"
            if stream.tell() < size:
                size_bin, kind_bin = struct.unpack("<I4s", stream.read(8))
                if kind_bin != b"BIN\0" or size_bin % 4 or stream.tell()+size_bin != size:
                    return "内嵌数据块无效"
            elif doc.get("buffers"):
                return "缺少内嵌数据块"
        return ""
    try:
        reason = inspect()
        if stamp != direct_stamp(path):
            return "文件正在变化，请稍后刷新"
    except (OSError, ValueError, struct.error):
        return "文件不完整或暂时无法读取"
    _drop_validation_cache[path] = (stamp, reason)
    return reason


def valid_user_drop(path, stamp):
    return not drop_reason(path, stamp)


def user_drop_diagnostics():
    groups = {}
    with LOCK:
        for path in direct_files():
            try:
                reason = drop_reason(path, direct_stamp(path))
            except OSError:
                continue
            if reason:
                groups.setdefault(reason, []).append(path.name)
    return {"total": sum(map(len, groups.values())),
            "groups": [{"reason": reason, "files": files} for reason, files in sorted(groups.items())]}


def direct_stamp(path):
    info = path.stat()
    return (info.st_size, info.st_mtime_ns, info.st_ino)


def scan(force=False):
    """Reuse a short-lived snapshot and persist an inexpensive file inventory."""
    global _snapshot
    with LOCK:
        active_roots = roots(include_imports=True)
        drops = {}
        for path in direct_files():
            try:
                drops[path] = direct_stamp(path)
            except OSError:
                continue
        signature = (active_roots, drops)
        if not force and _snapshot and _snapshot[0] == signature and monotonic() - _snapshot[1] < 3:
            return _snapshot[2]
        for path in _drop_validation_cache.keys() - drops.keys():
            del _drop_validation_cache[path]
        found = {}
        for path, stamp in drops.items():
            if valid_user_drop(path, stamp) and (row := make_entry(path, "role", {})) is not None:
                found[path] = row
        for root in active_roots:
            # Personal models never contribute pack manifests, source IDs or overrides.
            if root==USER_IMPORT_ROOT:
                for kind, folder in (('role','角色'),('furniture','家具'),('scene','场景')):
                    directory=regular_directory(root/folder)
                    if directory is None or directory!=root/folder: continue
                    for f in sorted(directory.iterdir()):
                        if f.suffix.lower()!='.glb' or f.name.startswith('.'):continue
                        path=safe_file(root,folder+'/'+f.name,'.glb')
                        if path and (row:=make_entry(path,kind,{})): found[path]=row
                continue
            formal = portable_rows(root)
            items = list(formal)
            roles, furniture = known_names(root)
            # Do not reinterpret the four GLBs in the mini-game supplement as extra actors.
            loose = folder_models(root, skip_indexed_assets=bool(formal))
            if root == readonly_library66():
                # Only accept player drop zones here. Do not expand embedded
                # stage models or second copies of indexed library files.
                loose = (row for row in loose if len(Path(row[0]).parts)==1 or
                         Path(row[0]).parts[0].lower() in {"角色","characters","家具","furniture","场景","scenes"})
            for relative, category in loose:
                stem = Path(relative).stem.casefold()
                kind = category or ("furniture" if stem in furniture else "role")
                meta = (roles.get(stem) if kind == "role" else furniture.get(stem) if kind == "furniture" else {}) or {}
                items.append((relative, kind, meta))
            # 索引里的相对路径和扫描输出是同一个字符串，先去重再 resolve：
            # 角色库 384 条已在索引里，不去重就白做 384 次 resolve(strict=True)。
            seen = set()
            for relative, kind, meta in items:
                if relative in seen:
                    continue
                seen.add(relative)
                path = safe_file(root, relative, ".glb")
                if path and path not in found and (record := make_entry(path, kind, meta)) is not None:
                    found[path] = record
        for path in drops:
            if path in found and USER_IMPORT_ROOT / "角色" / path.name in found:
                found[path]["label"] += " · 直放"
        output = sorted(found.values(), key=lambda row: (row["kind"], row["label"].casefold(), str(row["path"])))
        _snapshot = (signature, monotonic(), output)
        saved = read_json(INDEX_FILE, {})
        saved = saved if isinstance(saved, dict) else {}
        entries = [
            {"path": str(row["path"]), "kind": row["kind"], "label": row["label"],
             "assetId": row["assetId"], "stamp": list(row["stamp"])}
            for row in output
        ]
        if saved.get("entries") != entries or not INDEX_FILE.is_file():
            saved.update(schema="ba.asset-index.v1", entries=entries)
            save_json(INDEX_FILE, saved)
        if not SOURCES_FILE.exists():
            save_json(SOURCES_FILE, {})
        return output


def cheap_file(root, relative, suffix):
    """比 safe_file 便宜的文件校验：不 resolve，只挡符号链接与越界。

    未登记桶可能有近千个文件。实测 resolve(strict=True) 约 0.14 ms/个，
    加上逐级 lstat，886 个文件要 0.44-0.54 秒。这里改成 os.walk(followlinks=False)
    枚举 + 文件本身 is_symlink 判断，同样挡得住链接逃逸，快一个数量级。
    """
    if not isinstance(relative, str) or "\\" in relative or ":" in relative:
        return None
    path = PurePosixPath(relative)
    if path.is_absolute() or ".." in path.parts:
        return None
    source = root.joinpath(*path.parts)
    try:
        if source.suffix.casefold() != suffix or source.is_symlink() or not source.is_file():
            return None
        return source
    except OSError:
        return None


def unregistered(force=False):
    """类型目录 `assets/` 里没被索引登记过的 GLB —— 玩家自己塞进去的那些。

    只给素材页看：`preview_furniture()` 走的是 `scan()` 本体，不含这些行，
    所以家具面板不会被 110 个 jp175 墙地板分件污染。单独一个 3 秒快照，
    不参与 `/furniture-index.json` 的强制重扫。
    """
    global _unregistered_snapshot
    with LOCK:
        active_roots = roots()
        if (not force and _unregistered_snapshot
                and _unregistered_snapshot[0] == active_roots
                and monotonic() - _unregistered_snapshot[1] < 3):
            return _unregistered_snapshot[2]
        output = []
        for root in active_roots:
            if root==USER_IMPORT_ROOT: continue
            known = {relative for relative, _kind, _meta in portable_rows(root)}
            roles, furniture = known_names(root)
            # 咖啡厅场景库/assets 里有一批和普通家具库同名的预制件副本（776 个里 666 个重名）。
            # 只在"索引没登记过、且文件名也没出现过"时才收，避免同一件模型列两遍。
            registered = set(furniture) | set(roles)
            for kind, names in CATEGORY_NAMES.items():
                for name in names:
                    base = regular_directory(root / name / "assets")
                    if base is None or not base.is_relative_to(root):
                        continue
                    for path in sorted(base.rglob("*.glb")):
                        relative = path.relative_to(root).as_posix()
                        if relative in known or path.stem.casefold() in registered:
                            continue
                        source = cheap_file(root, relative, ".glb")
                        if source is None:
                            continue
                        entry = make_entry(source, kind, {})
                        if entry is None:
                            continue
                        entry["unregistered"] = True
                        output.append(entry)
        output.sort(key=lambda row: (row["kind"], row["label"].casefold(), str(row["path"])))
        _unregistered_snapshot = (active_roots, monotonic(), output)
        return output


def fingerprint_stamp(path):
    stat = path.stat()
    return [stat.st_size, stat.st_mtime_ns]


_seen_fingerprints = None


def fingerprints():
    global _seen_fingerprints
    if _seen_fingerprints is None:
        data = read_json(INDEX_FILE, {})
        rows = data.get("fingerprints") if isinstance(data, dict) else None
        _seen_fingerprints = rows if isinstance(rows, dict) else {}
    return _seen_fingerprints


def known_fingerprint(path):
    with LOCK:
        try:
            row = fingerprints().get(str(path))
            if isinstance(row, dict) and row.get("stamp") == fingerprint_stamp(path):
                return row.get("sha256")
        except OSError:
            pass
    return None


def match_preview_files(paths):
    """Rebuild missing file identities in one write, only on explicit library refresh."""
    updates = {}
    for path in paths:
        try:
            if known_fingerprint(path):
                continue
            before = fingerprint_stamp(path)
            if before[0] > FINGERPRINT_LIMIT or linked(path):
                continue
            with path.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            if before == fingerprint_stamp(path):
                updates[str(path)] = {"stamp": before, "sha256": digest}
        except OSError:
            continue
    if updates:
        with LOCK:
            stored = read_json(INDEX_FILE, {})
            stored = stored if isinstance(stored, dict) else {}
            current = stored.get("fingerprints")
            current = current if isinstance(current, dict) else {}
            current.update(updates)
            stored["fingerprints"] = current
            save_json(INDEX_FILE, stored)
            fingerprints().update(updates)


def fingerprint(path):
    with LOCK:
        cached = known_fingerprint(path)
        if cached:
            return cached
        before = fingerprint_stamp(path)
        if before[0] > FINGERPRINT_LIMIT:
            raise ValueError("该 GLB 超过预览生成大小限制。")
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        if before != fingerprint_stamp(path):
            raise ValueError("模型在读取期间发生了变化，请刷新清单。")
        row = {"stamp": before, "sha256": digest}
        fingerprints()[str(path)] = row
        stored = read_json(INDEX_FILE, {})
        stored = stored if isinstance(stored, dict) else {}
        current = stored.get("fingerprints")
        current = current if isinstance(current, dict) else {}
        current[str(path)] = row
        stored["fingerprints"] = current
        save_json(INDEX_FILE, stored)
        return digest


def voice_roots():
    return [path for root in roots() if root!=USER_IMPORT_ROOT for name in VOICE_NAMES
            if (path := regular_directory(root / name)) is not None and path.is_relative_to(root)]


def raw_audio_count():
    bases = list(roots())
    count = sum(p.is_file() and p.suffix.casefold() in AUDIO_EXTENSIONS for root in bases for p in root.iterdir())
    for folder in voice_roots():
        for base, dirs, files in os.walk(folder, followlinks=False):
            depth = len(Path(base).relative_to(folder).parts)
            dirs[:] = [d for d in dirs if depth < 2 and regular_directory(Path(base) / d) is not None]
            count += sum(Path(name).suffix.casefold() in AUDIO_EXTENSIONS for name in files)
    return count
