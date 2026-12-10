"""Ephemeral handoff between an opted-in scene tab and its stdio client."""
import json
import secrets
import sys
import threading
import time
from pathlib import Path

CONTRACT = json.loads(Path(__file__).with_name("scene-contract.json").read_text(encoding="utf-8"))
WORKSPACE = {"kind": CONTRACT["kind"], "contractVersion": CONTRACT["contractVersion"],
             "tools": [tool["name"] for tool in CONTRACT["tools"]]}

class SceneBroker:
    def __init__(self, contract=None):
        self.changed = threading.Condition()
        self.rooms = {}
        self.workspace = WORKSPACE if contract is None else {
            "kind": contract["kind"], "contractVersion": contract["contractVersion"],
            "tools": [tool["name"] for tool in contract["tools"]]}
        self.is_ex = self.workspace["kind"] == "ex"

    def handle(self, handler, route):
        port = handler.server.server_port
        origin = handler.headers.get("Origin")
        host = handler.headers.get("Host")
        if (host not in (f"127.0.0.1:{port}", f"localhost:{port}") or
                (origin != f"http://{host}" and not (route == "call" and origin is None))):
            label = "EX 动作室" if self.is_ex else "咖啡厅"
            return handler.cafe_json(403, {"error": f"请从当前本机{label}开启连接"})
        limit = 16 * 1024 * 1024 if route == "reply" else 8192
        try:
            size = int(handler.headers.get("Content-Length", "0"))
            if handler.headers.get_content_type() != "application/json" or not 0 < size <= limit:
                raise ValueError
            body = json.loads(handler.rfile.read(size))
            if not isinstance(body, dict):
                raise ValueError
        except (ValueError, RecursionError):
            return handler.cafe_json(400, {"error": "场景请求的大小或内容无效"})
        auth = handler.headers.get("Authorization", "")
        with self.changed:
            now = time.monotonic()
            for key in list(self.rooms):
                if self.rooms[key]["pending"] is None and now - self.rooms[key]["seen"] > 45:
                    del self.rooms[key]
            status, result = self.exchange(route, body, auth, port)
        try:
            return handler.cafe_json(status, result)
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
            # Closing the authorized tab can cancel its outstanding poll.
            return

    def exchange(self, route, body, auth, port):
        if route == "open":
            bridge = Path(__file__).with_name("scene_mcp.py").resolve()
            if not bridge.is_file():
                return 503, {"error": "当前安装缺少 scene_mcp.py，请重新解压完整的工作台。"}
            if len(self.rooms) >= 32:
                return 429, {"error": "已连接的窗口过多"}
            key, page, token = (secrets.token_urlsafe(n) for n in (16, 32, 32))
            self.rooms[key] = dict(page=page, token=token, seen=time.monotonic(), pending=None)
            path = "/studio/ex/" if self.is_ex else "/"
            link = f"http://127.0.0.1:{port}{path}#{key}.{token}"
            config = {"command": sys.executable, "args": [
                "-B", "-X", "utf8", str(bridge), "--connect", link]}
            return 200, dict(session=key, page=page, link=link, config=config, workspace=self.workspace)

        key = body.get("session")
        room = self.rooms.get(key) if isinstance(key, str) else None
        secret = room and room["token" if route == "call" else "page"]
        if not secret or not secrets.compare_digest(auth.encode(), ("Bearer " + secret).encode()):
            return 403, {"error": "这个窗口的连接已关闭或连接信息无效"}
        if route == "close":
            del self.rooms[key]
            self.changed.notify_all()
            return 200, {}
        if route == "poll":
            room["seen"] = time.monotonic()
            self.changed.wait_for(lambda: key not in self.rooms or
                                  (room["pending"] is not None and not room["pending"]["sent"]), timeout=7)
            if key not in self.rooms:
                return 410, {"error": "窗口已断开"}
            job = room["pending"]
            if job is None or job["sent"]:
                return 200, {"command": None}
            job["sent"] = True
            return 200, {"command": job["command"]}
        if route == "reply":
            job = room["pending"]
            if not job or body.get("id") != job["command"]["id"] or job["answer"] is not None:
                return 409, {"error": "请求已结束"}
            if isinstance(body.get("error"), str):
                job["answer"] = {"error": body["error"][:500]}
            elif isinstance(body.get("result"), dict):
                job["answer"] = {"result": body["result"]}
            else:
                return 400, {"error": "场景返回值无效"}
            self.changed.notify_all()
            return 200, {}
        if route != "call":
            return 404, {"error": "未知场景接口"}
        tool, arguments = body.get("tool"), body.get("arguments")
        if tool not in self.workspace["tools"] or not isinstance(arguments, dict):
            return 400, {"error": "未知场景命令或参数无效"}
        if room["pending"] is not None:
            return 409, {"error": "这个房间正在执行另一条命令"}
        # The first rehearsal can decode an actor, furniture and a donor clip.
        timeout = 60 if tool in ("add_instance", "play_performance", "search_library") else 12
        job = dict(command=dict(id=secrets.token_hex(8), tool=tool, arguments=arguments,
                                expiresAt=(time.time() + timeout) * 1000), sent=False, answer=None)
        room["pending"] = job
        self.changed.notify_all()
        try:
            self.changed.wait_for(lambda: key not in self.rooms or job["answer"] is not None, timeout=timeout)
            if key not in self.rooms:
                return 410, {"error": "窗口已断开"}
            label = "EX 动作室" if self.is_ex else "咖啡厅"
            return 200, job["answer"] or {"error": f"页面未在 {timeout} 秒内应答，请切回{label}并读取当前场景"}
        finally:
            room["pending"] = None
            self.changed.notify_all()
