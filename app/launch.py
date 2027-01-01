"""Start the selected local service with this copy's model and save directories."""
import argparse
import os, hashlib, json
from ipaddress import IPv4Address, IPv4Network
from pathlib import Path
import runpy
import sys


APP = Path(__file__).resolve().parent
sys.path.insert(0, str(APP))
PATHS = runpy.run_path(str(APP / "paths.py"))
parser = argparse.ArgumentParser()
parser.add_argument("stage", choices=("studio", "cafe"))
parser.add_argument("--port", type=int)
parser.add_argument("--no-open", action="store_true")
parser.add_argument("--auto-connect", action="store_true",
                    help="咖啡厅窗口打开时自动允许本机 AI 连接，不必再点一次按钮")
parser.add_argument("--lan-host", type=IPv4Address, help="在指定的同 Wi-Fi 私有 IPv4 地址上启动")
parser.add_argument("--library", type=Path, help="只读挂载主素材库的完整路径，导入仍写入本机素材目录")
args = parser.parse_args()
if args.library and (not args.library.is_absolute() or not args.library.is_dir() or args.library.resolve()!=args.library):
    parser.error("--library 需要现有素材库的绝对目录")
for key in ("ANI002_GACHA83","ANI002_STANDALONE","ANI002_TEST_GROUPS","ANI002_SKIP66","ANI002_LIBRARY66","ANI002_READ44"):
    os.environ.pop(key,None)
local=PATHS["asset_root"]()
library=args.library or local
os.environ["ANI002_LIBRARY66"]=str(library)
packs=runpy.run_path(str(APP/"shared/pack_registry.py"))
def verified(path, digest, maximum):
    try:
        return (path.resolve()==path and path.is_file() and path.stat().st_size<=maximum
                and hashlib.sha256(path.read_bytes()).hexdigest()==digest)
    except (OSError,RuntimeError):
        return False

base=verified(packs["base_index"](library),packs["by_id"]["base_roles"]["catalogSha256"],8*1024**2)
# v0.3.5 saved a user-chosen secondary library. Only promote a real,
# verified catalog, never an arbitrary directory of loose player imports.
if not base and not args.library and not os.environ.get("BA_ASSET_ROOT"):
    try:
        source = PATHS["user_root"]() / "asset-sources.json"
        if source.is_file() and source.resolve()==source and source.stat().st_size<=65536:
            setting=json.loads(source.read_bytes())
            path=Path(setting.get("root","")) if isinstance(setting,dict) else None
            if (path and path.is_absolute() and path.parent!=path and path.resolve()==path and
                    verified(packs["base_index"](path),packs["by_id"]["base_roles"]["catalogSha256"],8*1024**2)):
                os.environ["ANI002_LIBRARY66"]=str(path)
                base=True
    except (OSError,RuntimeError,ValueError,TypeError):
        pass
os.environ["ANI002_READ44"]="1" if base else "0"
print("BA 3D Studio 0.4.2  |  正在核对素材和动作…",flush=True)
if args.lan_host and (args.stage != "cafe" or not any(
        args.lan_host in IPv4Network(network) for network in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))):
    parser.error("--lan-host 仅适用于工作台入口，需填写这台电脑的私有 Wi-Fi IPv4 地址")
settings = {
    "studio": ("studio/studio_server.py", 18731, "--cafe-layout-file"),
    "cafe": ("cafe/cafe_server.py", 18732, "--layout-file"),
}
file, default_port, switch = settings[args.stage]
service = APP / file
output = PATHS["save_file"](args.stage)
output.parent.mkdir(exist_ok=True)
PATHS["prepare_asset_folders"]()
sys.argv = [str(service), "--port", str(default_port if args.port is None else args.port), switch, str(output)]
if args.stage == "cafe":
    sys.argv.append("--workbench")
if args.no_open:
    sys.argv.append("--no-open")
if args.auto_connect:
    if args.stage != "cafe":
        parser.error("--auto-connect 仅适用于咖啡厅舞台")
    sys.argv.append("--auto-connect")
if args.lan_host:
    sys.argv.extend(("--lan-host", str(args.lan_host)))
runpy.run_path(str(service), run_name="__main__")
