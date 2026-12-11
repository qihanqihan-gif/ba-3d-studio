"""Discover player assets while keeping settings and scan state beside the app."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import tempfile
import threading
from time import monotonic
from urllib.parse import urlsplit

PACKAGE_ROOT = Path(__file__).resolve().parent.parent
USER_DIR = PACKAGE_ROOT / "user"
SOURCES_FILE = USER_DIR / "asset-sources.json"
INDEX_FILE = USER_DIR / "asset-index.json"
CATEGORY_NAMES = {
    "role": ("角色", "角色库", "characters", "roles"),
    "furniture": ("家具", "家具库", "furniture"),
    "scene": ("场景", "场景库", "scenes"),
}
VOICE_NAMES = ("语音", "语音库", "audio", "voices")
AUDIO_EXTENSIONS = {".ogg", ".wav", ".mp3", ".m4a", ".opus", ".aac", ".flac"}
LOCK = threading.RLock()
_snapshot = None
FINGERPRINT_LIMIT = 512 * 1024 * 1024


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
    return path.is_symlink() or bool(getattr(info, "st_file_attributes", 0) & 0x400)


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


def roots():
    override = env_assets()
    if override is not None:
        # 显式指定就独占：素材包只解压了一份，没必要再去翻别处的旧库。
        return (override,)
    choices = [package_assets()]
    root = settings()["root"]
    if root:
        choices.append(Path(root))
    return tuple(dict.fromkeys(path for item in choices if (path := regular_directory(item)) is not None))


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
        if any(linked(item) for item in (source, *source.parents) if item != root and item.is_relative_to(root)):
            return None
        resolved = source.resolve(strict=True)
        return resolved if resolved.is_relative_to(root) else None
    except OSError:
        return None


def portable_rows(root):
    rows = []
    role_index = read_json(root / "索引" / "角色目录.json", {})
    entries = role_index.get("entries", []) if isinstance(role_index, dict) else []
    for row in entries:
        if not isinstance(row, dict):
            continue
        meta = dict(row.get("sourceIndexEntry") or {})
        meta.update({key: row[key] for key in ("id", "label", "aliases", "kind") if key in row})
        rows.append((row.get("relativePath"), "role", meta))
    furniture = read_json(root / "家具库" / "索引" / "家具目录.json", {})
    for row in furniture.get("items", []) if isinstance(furniture, dict) else []:
        if not isinstance(row, dict):
            continue
        for variant in row.get("placementModels", []):
            relative = variant.get("path") if isinstance(variant, dict) else None
            if isinstance(relative, str):
                rows.append(("家具库/" + relative, "furniture", row))
    for name in ("room.glb", "room-20x20.glb"):
        path = "场景库/房间模块/" + name
        if (root / path).is_file():
            rows.append((path, "scene", {}))
    return rows


def folder_models(root, *, loose_only=False):
    """Scan just loose root GLBs and named type directories, with bounded nesting."""
    for path in sorted(root.iterdir()):
        if path.suffix.casefold() == ".glb":
            yield path.name, None
    if loose_only:
        return
    for kind, names in CATEGORY_NAMES.items():
        for name in names:
            subtree = regular_directory(root / name)
            if subtree is None or not subtree.is_relative_to(root):
                continue
            for base, dirs, files in os.walk(subtree, topdown=True, followlinks=False):
                folder = Path(base)
                depth = len(folder.relative_to(subtree).parts)
                dirs[:] = [name for name in sorted(dirs) if depth < 3 and not name.startswith(".")
                           and regular_directory(folder / name) is not None]
                for filename in sorted(files):
                    if Path(filename).suffix.casefold() == ".glb":
                        yield (folder / filename).relative_to(root).as_posix(), kind


def known_names():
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
    return role_names, furniture_names


def make_entry(path, kind, meta):
    try:
        stat = path.stat()
    except OSError:
        return None
    return {
        "path": path, "kind": kind, "label": meta.get("label") or path.stem,
        "assetId": meta.get("id"), "metadata": meta,
        "stamp": (stat.st_size, stat.st_mtime_ns),
    }


def scan(force=False):
    """Reuse a short-lived snapshot and persist an inexpensive file inventory."""
    global _snapshot
    with LOCK:
        active_roots = roots()
        if not force and _snapshot and _snapshot[0] == active_roots and monotonic() - _snapshot[1] < 3:
            return _snapshot[2]
        roles, furniture = known_names()
        found = {}
        for root in active_roots:
            formal = portable_rows(root)
            items = list(formal)
            for relative, category in folder_models(root, loose_only=bool(formal)):
                stem = Path(relative).stem.casefold()
                kind = category or ("furniture" if stem in furniture else "role")
                meta = (roles.get(stem) if kind == "role" else furniture.get(stem) if kind == "furniture" else {}) or {}
                items.append((relative, kind, meta))
            for relative, kind, meta in items:
                path = safe_file(root, relative, ".glb")
                if path and path not in found and (record := make_entry(path, kind, meta)) is not None:
                    found[path] = record
        output = sorted(found.values(), key=lambda row: (row["kind"], row["label"].casefold(), str(row["path"])))
        _snapshot = (active_roots, monotonic(), output)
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
    return [path for root in roots() for name in VOICE_NAMES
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
