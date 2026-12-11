"""Start the selected local service with this copy's model and save directories."""
import argparse
from ipaddress import IPv4Address, IPv4Network
from pathlib import Path
import runpy
import sys


APP = Path(__file__).resolve().parent
PATHS = runpy.run_path(str(APP / "paths.py"))
parser = argparse.ArgumentParser()
parser.add_argument("stage", choices=("studio", "cafe"))
parser.add_argument("--port", type=int)
parser.add_argument("--no-open", action="store_true")
parser.add_argument("--auto-connect", action="store_true",
                    help="咖啡厅窗口打开时自动允许本机 AI 连接，不必再点一次按钮")
parser.add_argument("--lan-host", type=IPv4Address, help="在指定的同 Wi-Fi 私有 IPv4 地址上启动")
args = parser.parse_args()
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
