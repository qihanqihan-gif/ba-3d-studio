from pathlib import Path
import os
import stat
from threading import RLock


def watched_paths(files, trees):
    paths = dict.fromkeys(files)
    for root in dict.fromkeys(trees):
        paths[root] = None
        try:
            info = root.lstat()
            if not stat.S_ISDIR(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400:
                continue
        except OSError:
            continue
        for base, dirs, names in os.walk(root, topdown=True, followlinks=False):
            directory = Path(base)
            dirs[:] = [name for name in dirs if not (directory / name).is_junction()]
            paths[directory] = None
            for name in names:
                if name.casefold().endswith((".json", ".glb", ".webp", ".png")):
                    paths[directory / name] = None
    return tuple(paths)


def stamps(paths):
    result = []
    for path in paths:
        try:
            info = path.stat()
            result.append((info.st_mtime_ns, info.st_size, info.st_ino))
        except OSError:
            result.append(None)
    return tuple(result)


class CatalogCache:
    """Publish one complete catalog only while its input directories are current."""
    def __init__(self):
        self.lock = RLock()
        self.entry = None

    def clear(self):
        with self.lock:
            self.entry = None

    def get(self, dependencies, build, *, force=False):
        with self.lock:
            if not force and self.entry is not None:
                paths, stamp, catalog = self.entry
                if stamps(paths) == stamp:
                    return catalog
            self.entry = None
            paths = watched_paths(*dependencies())
            before = stamps(paths)
            catalog = build()
            if before == stamps(paths):
                self.entry = paths, before, catalog
            return catalog
