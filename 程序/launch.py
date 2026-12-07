"""Start the selected loopback service using this copy's assets and save directory."""
import argparse
from ipaddress import IPv4Address, IPv4Network
from pathlib import Path
import runpy
import sys

ROOT = Path(__file__).resolve().parents[1]
RESULTS = ROOT / "程序/研究成果"
parser = argparse.ArgumentParser()
parser.add_argument("stage", choices=("studio", "cafe"))
parser.add_argument("--port", type=int)
parser.add_argument("--no-open", action="store_true")
parser.add_argument("--lan-host", type=IPv4Address, help="在指定的同 Wi-Fi 私有 IPv4 地址上启动")
args = parser.parse_args()
if args.lan_host and (args.stage != "cafe" or not any(
        args.lan_host in IPv4Network(network) for network in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))):
    parser.error("--lan-host 仅适用于工作台入口，需填写这台电脑的私有 Wi-Fi IPv4 地址")
settings = {
    "studio": ("R11_角色动作通用预览/角色服务.py", 18731, "--cafe-layout-file", "动作室组合.json"),
    "cafe": ("R12_原版咖啡厅/咖啡厅服务.py", 18732, "--layout-file", "咖啡厅布局.json"),
}
file, default_port, switch, save = settings[args.stage]
service = RESULTS / file
save_dir = ROOT / "存档"
save_dir.mkdir(exist_ok=True)
sys.argv = [str(service), "--port", str(default_port if args.port is None else args.port),
            switch, str(save_dir / save)]
if args.stage == "cafe":
    sys.argv.append("--workbench")
if args.no_open:
    sys.argv.append("--no-open")
if args.lan_host:
    sys.argv.extend(("--lan-host", str(args.lan_host)))
runpy.run_path(str(service), run_name="__main__")

