"""Resolve player-owned folders without tying services to the working directory."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
USER_ROOT = ROOT / "user"
ASSET_FOLDERS = {
    "role": ("角色", "characters"),
    "furniture": ("家具", "furniture"),
    "scene": ("场景", "scenes"),
    "voice": ("语音", "audio"),
}
SAVE_FILES = {
    "studio": ("动作室组合.json", "studio-layout.json"),
    "cafe": ("咖啡厅布局.json", "cafe-layout.json"),
}


def existing_or_default(parent, preferred, fallback, exists):
    first, second = parent / preferred, parent / fallback
    return second if not exists(first) and exists(second) else first


def asset_root():
    """资产根：默认贴着代码放；BA_ASSET_ROOT 可指向外部解压目录（素材包与框架分开分发）。

    素材库体量约 4.6 GB，不随仓库走。用户把素材包解压到任意位置后设这个环境变量即可，
    不需要改代码、也不需要把资产拖进仓库目录。
    """
    override = os.environ.get("BA_ASSET_ROOT")
    if override:
        path = Path(override).expanduser()
        if path.is_dir():
            return path.resolve()
    return existing_or_default(ROOT, "素材库", "assets", Path.is_dir)


def user_root():
    """Player-owned metadata/thumbnails location; downloads stay in asset_root()."""
    return USER_ROOT


def save_root():
    return existing_or_default(ROOT, "存档", "saves", Path.is_dir)


def asset_category(kind):
    root = asset_root()
    local, english = ASSET_FOLDERS[kind]
    if root.name == "assets":
        local, english = english, local
    return existing_or_default(root, local, english, Path.is_dir)


def save_file(stage):
    root = save_root()
    local, english = SAVE_FILES[stage]
    if root.name == "saves":
        local, english = english, local
    return existing_or_default(root, local, english, Path.is_file)


def prepare_asset_folders():
    for kind in ASSET_FOLDERS:
        asset_category(kind).mkdir(parents=True, exist_ok=True)
    return asset_root()


if __name__ == "__main__":
    path = prepare_asset_folders()
    if os.name == "nt":
        os.startfile(path)
    else:
        print(path)
