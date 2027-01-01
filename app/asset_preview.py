"""Small, dependency-free preview/cache service for the local asset gallery.

The source repository is read-only.  The only persistent state owned by this
module is a WebP image in ``cache_root``; its name contains the source digest,
cache version, asset kind and image digest, so no sidecar/index is required.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import struct
import threading
from collections import Counter
from functools import lru_cache
from pathlib import Path
from typing import Any, Iterable


VERSION = "asset-preview-v2"
STATIC_VERSION = "asset-preview-v1"
MAX_IMAGE_BYTES = 512 * 1024
FOLDERS = {"role": "角色", "furniture": "家具", "scene": "场景"}
# A shared atlas on this export contains cutout alpha only for the foliage mesh.
# Never override a custom model merely because it has the same name.
SOFA_BODY = "bc475d19115f39563314769a63696d49eb0d501156c2b15b97a76c9cca14e86d"
_SAFE_TOKEN = re.compile(r"^[0-9a-f]{64}-asset-preview-v[12]-[a-z0-9_-]+-[0-9a-f]{64}\.webp$", re.I)


def _key(path: Path) -> str:
    return os.path.normcase(os.path.abspath(os.fspath(path)))


def _stamp(path: Path) -> tuple[int, int] | None:
    try:
        stat = path.stat()
        return stat.st_size, stat.st_mtime_ns
    except OSError:
        return None


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _webp(data: bytes) -> bool:
    # RIFF/WebP is sufficient here and deliberately avoids a PIL dependency.
    return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"


@lru_cache(maxsize=4096)
def _intact_cache(path: Path, stamp: tuple[int, int]) -> bool:
    # The filename includes the digest of the encoded image. Validate once
    # per file revision so a truncated cache never masks a missing preview.
    if not 12 <= stamp[0] <= MAX_IMAGE_BYTES:
        return False
    with path.open("rb") as f:
        data = f.read(MAX_IMAGE_BYTES + 1)
    return _webp(data) and hashlib.sha256(data).hexdigest() == path.stem[-64:].lower()


def _cache_file(path: Path) -> bool:
    try:
        stamp = _stamp(path)
        return bool(stamp and path.is_file() and not path.is_symlink()
                    and path.resolve().parent == path.parent and _intact_cache(path, stamp))
    except OSError:
        return False


def _safe_component(value: Any) -> str:
    text = str(value or "asset").strip().lower()
    text = re.sub(r"[^a-z0-9_-]+", "-", text).strip("-")
    return text[:80] or "asset"


class AssetPreview:
    """Project library records into gallery records and manage local previews.

    ``repository`` may be the result of ``asset_library.scan`` (a mapping with
    an ``assets``/``items`` list) or the list itself.  Records retain their
    source ``Path`` internally but never expose it in URLs.
    """

    def __init__(self, repository: dict[str, Any], cache_root: Path, *, bundled=None):
        self.repository = repository
        self.cache_root = Path(cache_root).expanduser().resolve()
        self.cache_root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._records: dict[str, dict[str, Any]] = {}
        self._stamps: dict[str, tuple[int, int] | None] = {}
        self._hashes: dict[str, tuple[tuple[int, int], str]] = {}
        self._cache_hits: dict[str, Path] = {}
        self._directory_stamp = None
        self._previews_by_prefix: dict[str, list[Path]] = {}
        self._generation = 0
        self.bundled = bundled
        self._packed = {}
        self._overlaid = set()

    def register_role(self, ident, label, model_url, digest, size, icon, base, pack_id):
        # Only called at startup, from trusted pack readers. Never accept
        # paths, hashes, model URLs or actor registrations from the browser.
        if not re.fullmatch(r"[0-9a-f]{64}", digest):
            raise ValueError("invalid model digest")
        if base:
            self._overlaid.add((ident, base))
        self._packed[ident] = dict(label=label, bytes=size, modelUrl=model_url,
                                   digest=digest, icon=icon, pack_id=pack_id)

    def pack_icon(self, ident):
        row = self._packed.get(ident)
        return self._cached_for_hash(row["digest"], "role") if row else None

    def pack_catalog(self, generation):
        for ident, row in self._packed.items():
            url = row["icon"]
            preview = None if url else self.pack_icon(ident)
            yield dict(id="pack-" + ident, kind="role", origin="pack", label=row["label"], packId=row["pack_id"],
                       bytes=row["bytes"], modelUrl=row["modelUrl"], previewGeneration=generation,
                       previewUrl=url or (f"/pack-preview/{ident}" if preview else None),
                       previewSource="sidecar" if url else "cache" if preview else None)


    def _source_items(self, force: bool = False) -> Iterable[dict[str, Any]]:
        value: Any = self.repository
        if isinstance(value, dict):
            scanner = value.get("scan")
            if callable(scanner):
                value = scanner(force=force)
                # 未登记桶：类型目录 assets/ 下没被索引登记的 GLB，只在素材页出现。
                # preview_furniture() 走的是 scan() 本体，所以家具面板不受影响。
                hook = self.repository.get("unregistered")
                if callable(hook):
                    try:
                        extra = hook(force=force)
                    except Exception:
                        extra = ()
                    if extra:
                        value = [*value, *extra]
            elif callable(value.get("assets")):
                value = value["assets"](force=force)
            else:
                value = value.get("assets", value.get("items", value.get("entries", [])))
        if isinstance(value, dict):
            value = value.get("assets", value.get("items", value.get("entries", [])))
        if not isinstance(value, (list, tuple)):
            return ()
        return (item for item in value if isinstance(item, dict))

    def _record(self, item: dict[str, Any]) -> dict[str, Any] | None:
        raw = item.get("path")
        if raw is None:
            return None
        path = Path(raw).expanduser()
        if not path.is_absolute():
            path = path.resolve()
        stamp = item.get("stamp") or _stamp(path)
        if not stamp or not path.is_file():
            return None
        kind = _safe_component(item.get("kind", "other"))
        label = str(item.get("label") or path.stem)
        # Prefer the upstream stable ID, otherwise derive one from path.  The
        # ID is not a filesystem path and is stable across repeated catalog().
        identity = f"{kind}\0{_key(path)}".encode("utf-8")
        asset_id = "asset-" + hashlib.sha256(identity).hexdigest()[:24]
        record = {"id": asset_id, "kind": kind, "label": label, "bytes": int(stamp[0]),
                  "path": path, "stamp": (int(stamp[0]), int(stamp[1]))}
        if item.get("unregistered"):
            record["unregistered"] = True
        return record

    def _current_hash(self, record: dict[str, Any]) -> str:
        path = record["path"]
        key = _key(path)
        current = _stamp(path)
        if current is None:
            raise OSError("asset is no longer readable")
        with self._lock:
            known = self._hashes.get(key)
            if known and known[0] == current:
                return known[1]
        fingerprint = self.repository.get("fingerprint") if isinstance(self.repository, dict) else None
        value = fingerprint(path) if callable(fingerprint) else _sha256(path)
        if not isinstance(value, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", value):
            raise OSError("asset fingerprint unavailable")
        with self._lock:
            self._hashes[key] = (current, value)
            self._stamps[key] = current
        return value

    @staticmethod
    def _cache_prefix(source_hash: str, kind: str) -> str:
        version = VERSION if kind == "role" or (kind == "furniture" and source_hash == SOFA_BODY) else STATIC_VERSION
        return f"{source_hash}-{version}-{_safe_component(kind)}-"

    @staticmethod
    def decor_variant(stream, size: int) -> bytes | None:
        """Preview only. The source GLB, shared image, and leaf cutout stay intact."""
        if size != 574992:
            return None
        data = stream.read()
        stream.seek(0)
        if hashlib.sha256(data).hexdigest() != SOFA_BODY:
            return None
        end = 20 + struct.unpack_from("<I", data, 12)[0]
        model = json.loads(data[20:end])
        body = model["materials"][0]
        body["alphaMode"] = "OPAQUE"
        body.pop("alphaCutoff", None)
        chunk = json.dumps(model, ensure_ascii=False, separators=(",", ":")).encode("utf8")
        chunk += b" " * (-len(chunk) % 4)
        length = 20 + len(chunk) + len(data) - end
        return data[:8] + struct.pack("<II", length, len(chunk)) + b"JSON" + chunk + data[end:]

    def _cache_name(self, source_hash: str, kind: str, body_hash: str) -> str:
        return f"{self._cache_prefix(source_hash, kind)}{body_hash}.webp"

    @staticmethod
    def _version_token(record: dict[str, Any]) -> str:
        size, mtime_ns = record["stamp"]
        return f"{size:x}-{mtime_ns:x}"

    @staticmethod
    def sidecar(path: Path) -> Path | None:
        for ext in (".png", ".webp"):
            candidate = path.with_suffix(ext)
            try:
                if candidate.is_file() and not candidate.is_symlink() and candidate.resolve().parent == path.parent:
                    with candidate.open("rb") as stream:
                        head = stream.read(24)
                    if len(head) == 24 and (head.startswith(b"\x89PNG\r\n\x1a\n") if ext == ".png" else _webp(head)):
                        return candidate
            except OSError:
                continue
        return None

    def sidecar_for_id(self, asset_id: str) -> Path | None:
        with self._lock:
            record = self._records.get(asset_id)
        if record and record["kind"] == "role" and _stamp(record["path"]) == record["stamp"]:
            return self.sidecar(record["path"])
        return None

    def _folder(self, kind: str) -> Path:
        folder = self.cache_root / FOLDERS.get(kind, "其他")
        if folder.is_symlink() or folder.is_junction() or folder.resolve().parent != self.cache_root:
            raise OSError("缩略图分类目录指向外部位置")
        return folder

    def _folders(self):
        # Retain read support for v0.3.4 flat caches. Never follow a redirected category.
        for kind in (*FOLDERS, "other"):
            try:
                folder = self._folder(kind)
                if folder.is_dir():
                    yield folder
            except OSError:
                continue
        yield self.cache_root

    def _index(self):
        with self._lock:
            if self._directory_stamp is None:
                index: dict[str, list[Path]] = {}
                for directory in self._folders():
                    for path in sorted(directory.iterdir()):
                        if _SAFE_TOKEN.fullmatch(path.name) and not path.is_symlink():
                            key = path.name.rsplit("-", 1)[0].casefold() + "-"
                            index.setdefault(key, []).append(path)
                self._previews_by_prefix = index
                self._directory_stamp = True
            return self._previews_by_prefix

    def _cached_for_hash(self, source_hash: str, kind: str) -> Path | None:
        prefix = self._cache_prefix(source_hash, kind)
        try:
            candidates = self._index().get(prefix.casefold(), ())
        except OSError:
            return None
        for path in candidates:
            if _cache_file(path):
                return path
        return None

    def catalog(self, force: bool = False) -> list[dict[str, Any]]:
        """Return URL-safe projections without hashing every source file."""
        records: dict[str, dict[str, Any]] = {}
        items = list(self._source_items(force=force))
        if self.bundled and self.bundled.resolve() == self.bundled:
            items.extend(dict(kind="role", path=f, bundled=True) for f in self.bundled.glob("*.glb")
                         if f.is_file() and f.resolve() == f)
        for item in items:
            meta = item.get("metadata") or {}
            # A verified overlay replaces a base entry in each actor picker.
            # Do not count or render that same actor twice, or mask loose imports.
            if (item.get("assetId"), meta.get("indexSha256")) in self._overlaid:
                continue
            record = self._record(item)
            if record is None:
                continue
            record["origin"] = "sample" if item.get("bundled") else meta.get("sourceKind", "library")
            if meta.get('userOwned'): record['userOwned']=True
            if meta.get('sourceLabel'): record['sourceLabel']=meta['sourceLabel']
            records[record["id"]] = record
        with self._lock:
            self._records = records
            generation = self._generation
            self._directory_stamp = None
            if force:
                self._cache_hits.clear()
        matcher = self.repository.get("match_preview_files") if isinstance(self.repository, dict) else None
        if force and callable(matcher) and self._index():
            matcher(record["path"] for record in records.values())
        output = []
        for record in records.values():
            sidecar = self.sidecar(record["path"]) if record["kind"] == "role" else None
            preview = None if sidecar else self.cached(record["path"], record["kind"])
            url = f"/api/local-assets/thumbnail/{preview.name}" if preview else None
            if sidecar:
                url = f"/api/local-assets/sidecar/{record['id']}?v={sidecar.stat().st_mtime_ns:x}"
            version = self._version_token(record)
            output.append({"id": record["id"], "kind": record["kind"], "label": record["label"],
                           "bytes": record["bytes"], "origin": record["origin"],
                           **{k:record[k] for k in ('userOwned','sourceLabel') if k in record},
                           "previewUrl": url, "previewSource": "sidecar" if sidecar else "cache" if preview else None,
                           "modelUrl": f"/api/local-assets/model/{record['id']}?v={version}",
                           "previewGeneration": generation,
                           **({"unregistered": True} if record.get("unregistered") else {})})
        output.extend(self.pack_catalog(generation))
        # A new import or small optional pack should appear before hundreds
        # of other uncached models, including when the player only tries 20.
        pack_sizes = Counter(r.get("packId") for r in output)
        return sorted(output, key=lambda r: (r["kind"] != "role",
                      {"persistent": 0, "sample": 1, "pack": 2}.get(r["origin"], 3),
                      pack_sizes[r.get("packId")]))

    def needs_match(self) -> bool:
        known = self.repository.get("known_fingerprint") if isinstance(self.repository, dict) else None
        if not callable(known):
            return False
        try:
            return bool(self._index()) and any(not known(r["path"]) for r in self._records.values())
        except OSError:
            return False

    def model(self, asset_id: str, token: str | None = None) -> Path | None:
        with self._lock:
            record = self._records.get(str(asset_id))
        if not record:
            # A caller may ask before its first catalog call.
            self.catalog()
            with self._lock:
                record = self._records.get(str(asset_id))
        if not record:
            return None
        current = _stamp(record["path"])
        if current != record["stamp"] or not record["path"].is_file():
            return None
        if token:
            try:
                # The public URL token is cheap (size + mtime), so ordinary
                # model requests never force a full source hash.
                if token != self._version_token(record):
                    return None
            except (OSError, ValueError):
                return None
        return record["path"]

    def save(self, asset_id: str, token: str, data: bytes, generation: int | None = None) -> str | None:
        if not isinstance(data, (bytes, bytearray)) or len(data) > MAX_IMAGE_BYTES:
            raise ValueError("thumbnail must be WebP and at most 512 KiB")
        if not _webp(bytes(data)):
            raise ValueError("thumbnail must be WebP")
        if asset_id.startswith("pack-"):
            pack = self._packed.get(asset_id[5:])
            if not pack or pack["icon"] or not token or pack["modelUrl"].partition("?v=")[2] != token:
                raise ValueError("unknown or outdated pack preview")
            return self._store({"kind": "role"}, pack["digest"], data, generation)
        with self._lock:
            record = self._records.get(str(asset_id))
        if not record:
            self.catalog()
            with self._lock:
                record = self._records.get(str(asset_id))
        if not record:
            raise ValueError("unknown asset")
        if not token or token != self._version_token(record):
            raise ValueError("stale asset token")
        before = _stamp(record["path"])
        if before != record["stamp"]:
            raise ValueError("asset changed after catalog")
        source_hash = self._current_hash(record)
        if _stamp(record["path"]) != before:
            raise ValueError("asset changed while fingerprinting")
        return self._store(record, source_hash, data, generation)

    def _store(self, record, source_hash, data, generation):
        body_hash = hashlib.sha256(bytes(data)).hexdigest()
        directory = self._folder(record["kind"])
        destination = directory / self._cache_name(source_hash, record["kind"], body_hash)
        with self._lock:
            if generation is not None and generation != self._generation:
                return None
            directory.mkdir(exist_ok=True)
            if destination.is_symlink():
                raise OSError("缩略图路径不可用")
            if not _cache_file(destination):
                from tempfile import NamedTemporaryFile
                with NamedTemporaryFile(dir=directory, delete=False) as temporary:
                    temporary.write(bytes(data))
                os.replace(temporary.name, destination)
                self._directory_stamp = None
            if "path" in record:
                self._cache_hits[_key(record["path"])] = destination
        return f"/api/local-assets/thumbnail/{destination.name}"

    def clear(self) -> int:
        """Delete only previews created by this cache, including old preview versions."""
        with self._lock:
            self._generation += 1
            self._cache_hits.clear()
            self._directory_stamp = None
            self._previews_by_prefix.clear()
            removed = 0
            for directory in self._folders():
                for path in directory.glob("*.webp"):
                    if _SAFE_TOKEN.fullmatch(path.name) and not path.is_symlink() and path.is_file():
                        path.unlink(missing_ok=True)
                        removed += 1
            return removed

    def image(self, token: str) -> Path | None:
        name = Path(str(token)).name
        if name != str(token) or not _SAFE_TOKEN.fullmatch(name):
            return None
        kind = name[65:].split("-", 3)[3].rsplit("-", 1)[0]
        try:
            folders = (self._folder(kind), self.cache_root)
        except OSError:
            folders = (self.cache_root,)
        for folder in folders:
            path = folder / name
            if _cache_file(path):
                return path
        return None

    def cached(self, path: Path, kind: str) -> Path | None:
        """Find a current preview, hashing only when the source stamp changed."""
        source = Path(path).expanduser()
        current = _stamp(source)
        if current is None:
            return None
        key = _key(source)
        hit = self._cache_hits.get(key)
        if hit and self._stamps.get(key) == current and _cache_file(hit):
            return hit
        self._cache_hits.pop(key, None)
        # A cold restart must not hash every large source merely to draw the
        # gallery.  asset_library may expose a persistent known_fingerprint;
        # without it, only a warm in-process digest can identify a cache hit.
        digest: str | None = None
        known = self.repository.get("known_fingerprint") if isinstance(self.repository, dict) else None
        if callable(known):
            try:
                value = known(source)
                if isinstance(value, str) and re.fullmatch(r"[0-9a-fA-F]{64}", value):
                    digest = value
            except OSError:
                digest = None
        if digest is None:
            cached_hash = self._hashes.get(key)
            if cached_hash and cached_hash[0] == current:
                digest = cached_hash[1]
        if digest is None:
            return None
        hit = self._cached_for_hash(digest, kind)
        self._stamps[key] = current
        if hit:
            self._cache_hits[key] = hit
        return hit


__all__ = ["AssetPreview", "MAX_IMAGE_BYTES", "VERSION"]
