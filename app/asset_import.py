"""Safe local GLB/ZIP importer used by the asset-library endpoint.

The service owns the HTTP validation and category selection.  This module is
deliberately independent of the service so the same import policy can be
used by a future desktop shell.  ZIP members are flattened into the caller's
category directory; archive paths are never reproduced on disk.
"""

from __future__ import annotations

import hashlib
import io
import os
import stat
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from typing import Callable, Dict, List, Tuple


MAX_ZIP_MEMBERS = 256
MAX_ZIP_TOTAL_BYTES = 256 * 1024 * 1024


def _filename(value: str, *, archive: bool = False) -> str:
    """Return a safe GLB basename, rejecting traversal rather than guessing."""
    if not isinstance(value, str) or not value or "\x00" in value:
        raise ValueError("文件名无效")
    if "\\" in value or ":" in value or value.startswith(("/", "\\")):
        raise ValueError("文件名不能包含路径")
    path = PurePosixPath(value)
    if any(part in {"", ".", ".."} for part in path.parts):
        raise ValueError("文件路径无效")
    # Direct uploads must be a single basename.  Archive members may have
    # ordinary subdirectories, but are flattened below.
    base = path.name if archive else (value if len(path.parts) == 1 else "")
    if not base or base in {".", ".."} or not base.casefold().endswith(".glb"):
        raise ValueError("只支持 GLB 文件")
    if len(base) > 180 or any(ord(char)<32 or char in '<>:"/\\|?*' for char in base):
        raise ValueError("GLB 文件名过长或含有无效字符")
    stem=base.split(".",1)[0].rstrip(" .").upper()
    if stem in {"CON","PRN","AUX","NUL",*(f"COM{i}" for i in range(1,10)),*(f"LPT{i}" for i in range(1,10))}:
        raise ValueError("文件名是 Windows 保留名称")
    return base


def _validate(data: bytes, validate_glb: Callable[[bytes], object], limit: int) -> None:
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise ValueError("GLB 数据无效")
    raw = bytes(data)
    if not raw or len(raw) > limit:
        raise ValueError("GLB 超过大小限制")
    try:
        result = validate_glb(raw)
    except Exception as exc:
        raise ValueError(str(exc) or "GLB 校验失败") from exc
    if result is False:
        raise ValueError("GLB 校验失败")


def _zip_entries(data: bytes, validate_glb: Callable[[bytes], object], limit: int) -> List[Tuple[str, bytes]]:
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except (zipfile.BadZipFile, OSError) as exc:
        raise ValueError("ZIP 文件无效") from exc
    selected: List[Tuple[str, bytes]] = []
    seen = set()
    total = 0
    with archive:
        infos = [info for info in archive.infolist() if not info.is_dir()]
        if len(infos) > MAX_ZIP_MEMBERS:
            raise ValueError("ZIP 内文件数量超过限制")
        for info in infos:
            # Reject Unix symlink entries.  They must never influence the
            # destination path, even though we flatten names.
            mode = (info.external_attr >> 16) & 0xFFFF
            if stat.S_ISLNK(mode):
                raise ValueError("ZIP 包含不安全的链接条目")
            raw_name = info.filename
            try:
                name = _filename(raw_name, archive=True)
            except ValueError:
                # Non-GLB documentation and folders are harmless; malformed
                # path-like GLB entries are rejected explicitly.
                if raw_name.casefold().endswith(".glb"):
                    raise
                continue
            key = name.casefold()
            if key in seen:
                raise ValueError("ZIP 内存在同名 GLB")
            if info.file_size < 1 or info.file_size > limit:
                raise ValueError("ZIP 内 GLB 超过大小限制")
            total += info.file_size
            if total > min(MAX_ZIP_TOTAL_BYTES, limit * MAX_ZIP_MEMBERS):
                raise ValueError("ZIP 解压总量超过限制")
            try:
                payload = archive.read(info)
            except (OSError, RuntimeError, NotImplementedError, zipfile.BadZipFile) as exc:
                raise ValueError("读取 ZIP 内 GLB 失败") from exc
            if len(payload) != info.file_size:
                raise ValueError("ZIP 内 GLB 长度异常")
            _validate(payload, validate_glb, limit)
            seen.add(key)
            selected.append((name, payload))
    if not selected:
        raise ValueError("ZIP 内没有 GLB 文件")
    return selected


def import_models(
    data: bytes,
    name: str,
    folder: Path,
    validate_glb: Callable[[bytes], object],
    *,
    max_model_bytes: int,
) -> Dict[str, object]:
    """Validate and atomically import one GLB or a flattened GLB ZIP.

    ``folder`` is selected by the caller (role/furniture/scene).  Existing
    identical files are reported as ``existing``; a same-name different
    payload is a hard conflict.  All payloads are validated before any target
    is replaced, and newly-created targets are rolled back on commit failure.
    """
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise ValueError("上传数据无效")
    if not isinstance(max_model_bytes, int) or max_model_bytes <= 0:
        raise ValueError("模型大小限制无效")
    raw = bytes(data)
    if not raw:
        raise ValueError("上传内容为空")
    if not isinstance(folder, Path):
        folder = Path(folder)
    if not folder.is_absolute():
        raise ValueError("素材目标必须是绝对路径")
    folder = folder.resolve()
    folder.mkdir(parents=True, exist_ok=True)
    if not folder.is_dir():
        raise ValueError("素材目标不是文件夹")

    if str(name).casefold().endswith(".zip"):
        entries = _zip_entries(raw, validate_glb, max_model_bytes)
    else:
        target_name = _filename(name)
        _validate(raw, validate_glb, max_model_bytes)
        entries = [(target_name, raw)]

    # Detect duplicate names before touching disk (also catches case-only
    # collisions on case-insensitive Windows filesystems).
    seen = set()
    for target_name, _ in entries:
        key = target_name.casefold()
        if key in seen:
            raise ValueError("本批存在同名 GLB")
        seen.add(key)

    existing = 0
    staged: List[Tuple[Path, Path]] = []
    accepted: List[str] = []
    try:
        for target_name, payload in entries:
            target = folder / target_name
            if target.is_symlink() or target.resolve().parent != folder or target.suffix.casefold() != ".glb":
                raise ValueError("素材目标文件名无效")
            if target.exists():
                if not target.is_file():
                    raise ValueError("素材目标已被非文件占用")
                if target.stat().st_size == len(payload) and hashlib.sha256(target.read_bytes()).digest() == hashlib.sha256(payload).digest():
                    existing += 1
                    accepted.append(target_name)
                    continue
                raise ValueError(f"同名文件内容不同，拒绝覆盖：{target_name}")
            handle = tempfile.NamedTemporaryFile(
                mode="wb", prefix=".asset-import-", suffix=".tmp", dir=str(folder), delete=False
            )
            temp = Path(handle.name)
            staged.append((temp, target))
            try:
                handle.write(payload)
                handle.flush()
                os.fsync(handle.fileno())
            finally:
                handle.close()
            accepted.append(target_name)

        # Commit is deliberately last: all archive members and existing-file
        # conflicts have already been checked.
        committed: List[Path] = []
        try:
            for temp, target in staged:
                if os.name == "nt":
                    temp.rename(target)
                else:
                    os.link(temp, target)
                committed.append(target)
        except Exception:
            for target in committed:
                try:
                    target.unlink()
                except OSError:
                    pass
            raise
    finally:
        for temp, _ in staged:
            try:
                temp.unlink()
            except OSError:
                pass

    accepted.sort(key=str.casefold)
    return {"imported": len(staged), "existing": existing, "files": accepted}


__all__ = ["import_models"]
