"""Loopback launch identity and deterministic port selection for local viewers.

This module is deliberately independent of the browser UI. R11 and R13 can
reuse the two public functions while choosing their own service identity.
"""
from __future__ import annotations

import hashlib
import http.client
import json
import errno
import os
import socket
import time
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import NamedTemporaryFile

class LocalServer(ThreadingHTTPServer):
    allow_reuse_address = False
    allow_reuse_port = False
    # 素材页一次要拉上千张缩略图，socketserver 默认 backlog 只有 5。
    # 待处理连接超过 backlog 时系统会丢 SYN，页面表现为零星
    # ERR_CONNECTION_TIMED_OUT（不是 404，也不是模型解析失败）。
    request_queue_size = 128

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def service_identity(source, mode, layout, dependencies=(), libraries=()):
    paths = [source, layout, *libraries]
    origin = [mode, *(os.path.normcase(str(path.resolve())) for path in paths)]
    root_key = hashlib.sha256(json.dumps(origin).encode()).hexdigest()
    code = hashlib.sha256()
    for path in (source, Path(__file__), *dependencies):
        code.update(path.read_bytes())
    return {"instance": root_key, "revision": code.hexdigest()}


def same_service(port, identity, host="127.0.0.1"):
    connection = http.client.HTTPConnection(host, port, timeout=0.7)
    try:
        connection.request("GET", "/api/launcher")
        response = connection.getresponse()
        return response.status == 200 and json.loads(response.read(1024)) == identity
    except (OSError, ValueError, http.client.HTTPException):
        return False
    finally:
        connection.close()


def remember_port(file, port):
    try:
        file.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=file.parent, mode="w", delete=False, encoding="ascii") as tmp:
            tmp.write(str(port))
        os.replace(tmp.name, file)
    except OSError:
        pass  # Read-only profiles still get deterministic alternate addresses.


def open_instance(handler, preferred, identity, host="127.0.0.1"):
    """Return an already bound server or the port of a matching running copy."""
    if not 0 <= preferred <= 65535:
        raise ValueError("端口必须在 0 到 65535 之间")
    if preferred == 0:
        server = LocalServer((host, 0), handler)
        return server, server.server_port
    settings = Path(os.environ.get("STUDIO_STATE") or Path(__file__).resolve().parents[2]/"本地数据")/"端口"
    memo = settings / f"{identity['instance'][:32]}-{preferred}.txt"
    try:
        last = int(memo.read_text(encoding="ascii"))
    except (OSError, ValueError):
        last = 0
    first = 20000 + int(identity["instance"][:8], 16) % 26000
    candidates = [last, preferred, *range(first, first + 32)]
    for port in dict.fromkeys(candidates):
        if not 1 <= port <= 65535:
            continue
        try:
            # Hold the actual listening socket through service initialization.
            server = LocalServer((host, port), handler)
        except OSError as error:
            if error.errno not in (errno.EADDRINUSE, errno.EACCES, 10048, 10013):
                raise
            if same_service(port, identity, host):
                return None, port
            # A double-click can race the owning listener's first HTTP response.
            time.sleep(0.08)
            if same_service(port, identity, host):
                return None, port
            continue
        if port != last:
            remember_port(memo, port)
        return server, port
    raise OSError("当前实例可选的本机端口都在使用中，请稍后再试。")

