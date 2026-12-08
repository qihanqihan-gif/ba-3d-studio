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
