"""素材库模块目录解析：新名优先，旧名兜底。

素材库五个模块的目录名历史上是中文直写的，代码里到处 `root / "演出库"`。
v0.3.3 起统一走这里解析：

    新名（standard）  →  旧名/别名（legacy）  →  都没有就按新名拼

这样做的目的不是"好看"，是让玩家给目录改成任何名字、或者继续用旧包解出来的
旧目录，都能被认出来。**任何模块都不要在别处再写死中文目录名。**

用法：
    from library_paths import module_path, module_rel, rel, map_relative, resolve_relative
    rel(root, "performance", "索引", "家具反查.json")   # 拼相对路径，目录名按磁盘实际
    module_path(root, "performance", "索引", "家具反查.json")
    module_rel(root, "furniture")                 # "普通家具库" 或 "家具库"
    map_relative(root, "演出库/多人家具/x.glb")   # 映射到实际存在的那个名字
"""
from pathlib import Path

# (模块键, 标准新名, 旧名与其他别名)
# 顺序即优先级：先按标准名找，再按别名找。
MODULES = (
    ("role", "角色库", ("角色", "characters", "roles")),
    ("furniture", "普通家具库", ("家具库", "家具", "furniture")),
    ("scene", "咖啡厅场景库", ("场景库", "场景", "scenes")),
    ("performance", "互动演出库", ("演出库", "演出", "performance", "performances")),
    ("voice", "语音库", ("语音", "audio", "voices")),
)

_BY_KEY = {key: (standard, legacy) for key, standard, legacy in MODULES}

# 小写目录名 → 模块键。map_relative 走热路径，先做一次 O(1) 驳回最划算：
# 绝大多数相对路径（"目录.json"、"clips/x.glb"）首段根本不是模块名。
_KEY_BY_NAME = {}
for _key, _standard, _legacy in MODULES:
    for _name in (_standard, *_legacy):
        _KEY_BY_NAME[_name.casefold()] = _key

# 根目录列目录结果缓存：键为根路径，值为 (根目录 mtime_ns, {小写名: Path})
_LISTING = {}


def module_names(key):
    """返回该模块可接受的全部目录名（标准名在前）。"""
    standard, legacy = _BY_KEY[key]
    return (standard, *legacy)


def standard_name(key):
    return _BY_KEY[key][0]


def all_directory_names():
    """全部模块的全部可接受目录名，供扫描判定"这是不是类型目录"。"""
    names = []
    for _key, standard, legacy in MODULES:
        names.append(standard)
        names.extend(legacy)
    return tuple(names)


def _listing(root):
    """根目录下的子目录表 {小写名: Path}，按根目录 mtime 失效。"""
    root = Path(root)
    key = str(root)
    try:
        stamp = root.stat().st_mtime_ns
    except OSError:
        return {}
    cached = _LISTING.get(key)
    if cached is not None and cached[0] == stamp:
        return cached[1]
    table = {}
    try:
        for child in root.iterdir():
            try:
                if child.is_dir() and not child.is_symlink():
                    table.setdefault(child.name.casefold(), child)
            except OSError:
                continue
    except OSError:
        pass
    _LISTING[key] = (stamp, table)
    return table


def find_module(root, key):
    """返回该模块实际存在的目录 Path；不存在返回 None。"""
    table = _listing(root)
    for name in module_names(key):
        hit = table.get(name.casefold())
        if hit is not None:
            return hit
    return None


def module_rel(root, key):
    """该模块在素材库根下的实际相对名；都不存在时返回标准名（便于建目录/报错）。"""
    hit = find_module(root, key)
    return hit.name if hit is not None else standard_name(key)


def module_path(root, key, *parts):
    """拼出模块下的路径。模块目录不存在时仍按标准名拼（调用方自行判断存在性）。"""
    hit = find_module(root, key)
    base = hit if hit is not None else Path(root) / standard_name(key)
    return base.joinpath(*parts) if parts else base


def rel(root, key, *parts):
    """该模块下的相对路径字符串（正斜杠），模块目录名取磁盘实际名。

    代码里凡是原来写 `"演出库/索引/家具反查.json"` 的地方都改成
    `rel(root, "performance", "索引", "家具反查.json")`，这样旧名不在调用点出现，
    磁盘上是新名还是旧名都不影响。
    """
    return "/".join((module_rel(root, key), *parts))


def map_relative(root, relative):
    """把数据里写死的模块目录名，映射成磁盘上实际存在的那个。

    例：数据里是 `演出库/多人家具/原生多人04/x.glb`，磁盘上已改名 `互动演出库/…`
        → 返回 `互动演出库/多人家具/原生多人04/x.glb`
    首段不是模块目录名、或磁盘上找不到对应模块时原样返回。
    """
    if not isinstance(relative, str) or not relative:
        return relative
    normalized = relative.replace("\\", "/")
    head, _, tail = normalized.partition("/")
    key = _KEY_BY_NAME.get(head.casefold())
    if key is None:
        return normalized
    hit = find_module(root, key)
    if hit is None:
        return normalized
    return hit.name + ("/" + tail if tail else "")


def resolve_relative(root, relative):
    """在根下解析一个可能带旧模块名的相对路径，返回存在的 Path 或 None。

    先试映射后的名字，再退回字面路径：新旧目录同时存在时，必须让新名赢，
    否则玩家把新版素材包和旧版解压到一起时，读到的是旧那份。
    字面路径作为兜底，保住"文件确实只在旧目录里"这种情况。
    """
    if not isinstance(relative, str) or not relative:
        return None
    root = Path(root)
    for candidate in (map_relative(root, relative), relative):
        try:
            path = root.joinpath(*candidate.replace("\\", "/").split("/"))
        except (ValueError, OSError):
            continue
        try:
            if path.is_file():
                return path
        except OSError:
            continue
    return None


def invalidate(root=None):
    """目录改名后清缓存；不传则全清。"""
    if root is None:
        _LISTING.clear()
    else:
        _LISTING.pop(str(Path(root)), None)
