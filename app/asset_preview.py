"""Small, dependency-free preview/cache service for the local asset gallery.

The source repository is read-only.  The only persistent state owned by this
module is a WebP image in ``cache_root``; its name contains the source digest,
cache version, asset kind and image digest, so no sidecar/index is required.
"""
from __future__ import annotations

import hashlib
import os
import re
import threading
from pathlib import Path
from typing import Any, Iterable


VERSION = "asset-preview-v2"
STATIC_VERSION = "asset-preview-v1"
MAX_IMAGE_BYTES = 512 * 1024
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

    def __init__(self, repository: dict[str, Any], cache_root: Path):
        self.repository = repository
        self.cache_root = Path(cache_root).expanduser().resolve()
        self.cache_root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._records: dict[str, dict[str, Any]] = {}
        self._stamps: dict[str, tuple[int, int] | None] = {}
        self._hashes: dict[str, tuple[tuple[int, int], str]] = {}
        self._cache_hits: dict[str, Path] = {}
        self._directory_stamp: tuple[int, int] | None = None
        self._previews_by_prefix: dict[str, list[Path]] = {}
        self._generation = 0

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
        version = VERSION if kind == "role" else STATIC_VERSION
        return f"{source_hash}-{version}-{_safe_component(kind)}-"

    def _cache_name(self, source_hash: str, kind: str, body_hash: str) -> str:
        return f"{self._cache_prefix(source_hash, kind)}{body_hash}.webp"

    @staticmethod
    def _version_token(record: dict[str, Any]) -> str:
        size, mtime_ns = record["stamp"]
        return f"{size:x}-{mtime_ns:x}"

    def _cached_for_hash(self, source_hash: str, kind: str) -> Path | None:
        prefix = self._cache_prefix(source_hash, kind)
        with self._lock:
            try:
                stat = self.cache_root.stat()
                stamp = (stat.st_mtime_ns, stat.st_ino)
                if stamp != self._directory_stamp:
                    index: dict[str, list[Path]] = {}
                    for path in sorted(self.cache_root.iterdir()):
                        if _SAFE_TOKEN.fullmatch(path.name):
                            key = path.name.rsplit("-", 1)[0].casefold() + "-"
                            index.setdefault(key, []).append(path)
                    self._previews_by_prefix = index
                    self._directory_stamp = stamp
                candidates = self._previews_by_prefix.get(prefix.casefold(), ())
            except OSError:
                return None
        for path in candidates:
            try:
                if path.is_file() and path.resolve().parent == self.cache_root and path.stat().st_size <= MAX_IMAGE_BYTES:
                    return path
            except OSError:
                continue
        return None

    def catalog(self, force: bool = False) -> list[dict[str, Any]]:
        """Return URL-safe projections without hashing every source file."""
        records: dict[str, dict[str, Any]] = {}
        for item in self._source_items(force=force):
            record = self._record(item)
            if record is None:
                continue
            records[record["id"]] = record
        with self._lock:
            self._records = records
            generation = self._generation
        output = []
        for record in records.values():
            preview = self.cached(record["path"], record["kind"])
            token = preview.name if preview else None
            version = self._version_token(record)
            output.append({"id": record["id"], "kind": record["kind"], "label": record["label"],
                           "bytes": record["bytes"],
                           "previewUrl": f"/api/local-assets/thumbnail/{token}" if token else None,
                           "modelUrl": f"/api/local-assets/model/{record['id']}?v={version}",
                           "previewGeneration": generation,
                           **({"unregistered": True} if record.get("unregistered") else {})})
        return output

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
        body_hash = hashlib.sha256(bytes(data)).hexdigest()
        destination = self.cache_root / self._cache_name(source_hash, record["kind"], body_hash)
        with self._lock:
            if generation is not None and generation != self._generation:
                return None
            if not destination.exists():
                temporary = destination.with_suffix(".tmp")
                temporary.write_bytes(bytes(data))
                os.replace(temporary, destination)
                self._directory_stamp = None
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
            for path in self.cache_root.glob("*.webp"):
                if _SAFE_TOKEN.fullmatch(path.name) and not path.is_symlink() and path.is_file():
                    path.unlink(missing_ok=True)
                    removed += 1
            return removed

    def image(self, token: str) -> Path | None:
        name = Path(str(token)).name
        if name != str(token) or not _SAFE_TOKEN.fullmatch(name):
            return None
        path = self.cache_root / name
        try:
            return path if path.is_file() and path.resolve().parent == self.cache_root and path.stat().st_size <= MAX_IMAGE_BYTES else None
        except OSError:
            return None

    def cached(self, path: Path, kind: str) -> Path | None:
        """Find a current preview, hashing only when the source stamp changed."""
        source = Path(path).expanduser()
        current = _stamp(source)
        if current is None:
            return None
        key = _key(source)
        hit = self._cache_hits.get(key)
        if hit and hit.is_file() and self._stamps.get(key) == current:
            return hit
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
