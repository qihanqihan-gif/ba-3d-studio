"""Dependency-free stdio MCP bridge for the BA 3D Studio cafe.

The browser/backend remains the owner of scene state.  This process only
translates JSONL JSON-RPC messages to the broker's authenticated HTTP call.
It deliberately writes protocol traffic to stdout only; diagnostics go to
stderr so an MCP client can safely consume stdout.
"""

from __future__ import annotations

import argparse
import base64
import http.client
import ipaddress
import json
import math
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit


SERVER_NAME = "BA 3D Studio cafe"
PROTOCOL_VERSION = "2025-11-25"
MAX_WAIT_SECONDS = 65.0

CONTRACT = json.loads(Path(__file__).with_name("scene-contract.json").read_text(encoding="utf-8"))
TOOLS = CONTRACT["tools"]
TOOL_SCHEMAS = {tool["name"]: tool["inputSchema"] for tool in TOOLS}


class BridgeError(Exception):
    pass


def _error(message: str) -> dict[str, Any]:
    return {"content": [{"type": "text", "text": message}], "isError": True}


def parse_connect(value: str) -> tuple[str, int, str, str]:
    """Return (host, port, session, token), rejecting non-loopback URLs."""
    parsed = urlsplit(value)
    if parsed.scheme.lower() != "http" or parsed.username or parsed.password:
        raise BridgeError("--connect must be an unauthenticated http URL")
    if parsed.query or parsed.path not in ("", "/"):
        raise BridgeError("--connect URL contains an unknown workspace")
    if not parsed.hostname or parsed.port is None:
        raise BridgeError("--connect URL must include an IPv4 loopback host and port")
    try:
        address = ipaddress.ip_address(parsed.hostname)
    except ValueError as exc:
        raise BridgeError("--connect host must be an IPv4 loopback address") from exc
    if not isinstance(address, ipaddress.IPv4Address) or not address.is_loopback:
        raise BridgeError("--connect host must be an IPv4 loopback address")
    fragment = parsed.fragment
    if fragment.count(".") != 1:
        raise BridgeError("--connect fragment must be session.token")
    session, token = fragment.split(".", 1)
    if not session or not token:
        raise BridgeError("--connect fragment must be session.token")
    return str(address), parsed.port, session, token


class Broker:
    def __init__(self, host: str, port: int, session: str, token: str):
        self.host, self.port, self.session, self.token = host, port, session, token
        self.route = "/api/scene-control/call"
        self.name = SERVER_NAME
        self.tools = TOOLS
        self.schemas = TOOL_SCHEMAS

    def call(self, tool: str, arguments: dict[str, Any]) -> dict[str, Any]:
        payload = json.dumps({"session": self.session, "tool": tool, "arguments": arguments}, separators=(",", ":")).encode("utf-8")
        connection = http.client.HTTPConnection(self.host, self.port, timeout=MAX_WAIT_SECONDS)
        try:
            connection.request("POST", self.route, body=payload, headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "Authorization": "Bearer " + self.token,
            })
            response = connection.getresponse()
            raw = response.read()
        except (OSError, TimeoutError) as exc:
            raise BridgeError("scene broker connection failed: " + str(exc)) from exc
        finally:
            connection.close()
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise BridgeError("scene broker returned invalid JSON") from exc
        if not isinstance(data, dict):
            raise BridgeError("scene broker returned a non-object response")
        if isinstance(data.get("error"), str):
            raise BridgeError(f"HTTP {response.status}: {data['error']}" if response.status >= 400 else data["error"])
        if not 200 <= response.status < 300:
            raise BridgeError(f"scene broker HTTP {response.status}")
        result = data.get("result")
        if not isinstance(result, dict):
            raise BridgeError("scene broker response has no object result")
        return result


def validate_value(key, value, schema):
    kind = schema["type"]
    if kind == "object":
        if not isinstance(value, dict):
            raise BridgeError(f"{key} must be a JSON object")
        if len(value) < schema.get("minProperties", 0):
            raise BridgeError(f"{key} cannot be empty")
        props = schema.get("properties")
        if props is None:
            # A free-form map, e.g. role name -> actor id. The schema names the
            # value shape in additionalProperties instead of listing each key.
            values = schema.get("additionalProperties")
            if not isinstance(values, dict):
                raise BridgeError("unknown argument: " + key)
            for field, item in value.items():
                if not isinstance(field, str) or len(field.strip()) < 1:
                    raise BridgeError(f"{key} keys must be non-empty names")
                validate_value(field, item, values)
            return
        for field in schema.get("required", []):
            if field not in value:
                raise BridgeError(f"{field} is required")
        for field, item in value.items():
            if field not in props:
                raise BridgeError("unknown argument: " + field)
            validate_value(field, item, props[field])
    elif kind == "string":
        if not isinstance(value, str) or len(value.strip()) < schema.get("minLength", 0):
            raise BridgeError(f"{key} must be a valid string")
        if "enum" in schema and value not in schema["enum"]:
            raise BridgeError(f"{key} must be one of " + ", ".join(schema["enum"]))
    elif kind == "boolean":
        if not isinstance(value, bool):
            raise BridgeError(f"{key} must be a boolean")
    elif kind in ("integer", "number"):
        numeric = type(value) is int or (kind == "number" and type(value) is float and math.isfinite(value))
        if not numeric or value < schema.get("minimum", -math.inf) or value > schema.get("maximum", math.inf):
            raise BridgeError(f"{key} must be a valid {kind} within the allowed range")


def validate_arguments(tool: str, arguments: Any, schemas=TOOL_SCHEMAS) -> dict[str, Any]:
    if arguments is None:
        arguments = {}
    validate_value(tool, arguments, schemas[tool])
    if tool == "frame_subject" and arguments["kind"] != "room" and not arguments.get("id", "").strip():
        raise BridgeError("id is required for actor and item")
    if tool == "play_performance":
        if "itemId" in arguments:
            if "sourceId" in arguments or "clipIndex" in arguments:
                raise BridgeError("choose itemId or a free clip, not both")
        elif "clipIndex" not in arguments:
            raise BridgeError("clipIndex is required for a free clip")
    return arguments


def result_content(tool: str, result: dict[str, Any]) -> list[dict[str, Any]]:
    if tool != "capture_frame":
        return [{"type": "text", "text": json.dumps(result, ensure_ascii=False, separators=(",", ":"))}]
    png = result.get("png")
    if not isinstance(png, str):
        raise BridgeError("capture_frame result has no base64 png")
    try:
        base64.b64decode(png, validate=True)
    except (ValueError, TypeError):
        raise BridgeError("capture_frame result contains invalid base64 png")
    rest = {key: value for key, value in result.items() if key != "png"}
    content: list[dict[str, Any]] = [{"type": "image", "data": png, "mimeType": "image/png"}]
    if rest:
        content.append({"type": "text", "text": json.dumps(rest, ensure_ascii=False, separators=(",", ":"))})
    return content


def dispatch(message: Any, broker: Broker) -> dict[str, Any] | None:
    if not isinstance(message, dict):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}}
    request_id = message.get("id")
    method = message.get("method")
    if not isinstance(method, str):
        return {"jsonrpc": "2.0", "id": request_id, "error": {"code": -32600, "message": "Invalid Request"}}
    # Notifications intentionally receive no response, including notification methods.
    is_notification = "id" not in message
    if method == "notifications/initialized" or method.startswith("notifications/"):
        return None
    if method == "initialize":
        params = message.get("params")
        requested = params.get("protocolVersion") if isinstance(params, dict) else None
        version = requested if requested in ("2024-11-05", "2025-03-26", "2025-06-18", PROTOCOL_VERSION) else PROTOCOL_VERSION
        result = {"protocolVersion": version, "capabilities": {"tools": {"listChanged": False}}, "serverInfo": {"name": broker.name, "version": "1.0"}}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": broker.tools}
    elif method == "tools/call":
        params = message.get("params")
        if not isinstance(params, dict) or not isinstance(params.get("name"), str):
            return {"jsonrpc": "2.0", "id": request_id, "error": {"code": -32602, "message": "tools/call requires name"}}
        tool = params["name"]
        if tool not in broker.schemas:
            result = _error("unknown tool: " + tool)
        else:
            try:
                args = validate_arguments(tool, params.get("arguments"), broker.schemas)
                result = {"content": result_content(tool, broker.call(tool, args))}
            except BridgeError as exc:
                result = _error(str(exc))
    else:
        return None if is_notification else {"jsonrpc": "2.0", "id": request_id, "error": {"code": -32601, "message": "Method not found"}}
    return None if is_notification else {"jsonrpc": "2.0", "id": request_id, "result": result}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="BA 3D Studio cafe MCP stdio bridge")
    parser.add_argument("--connect", required=True, help="http://127.0.0.1:PORT/#SESSION.TOKEN")
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        link = parser.parse_args(argv).connect
        host, port, session, token = parse_connect(link)
    except (BridgeError, ValueError):
        parser.error("Expected a local scene connection copied from the authorized window")
    broker = Broker(host, port, session, token)
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            message = json.loads(line)
            response = dispatch(message, broker)
        except json.JSONDecodeError:
            response = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
        except Exception as exc:  # keep protocol alive for malformed client input
            response = {"jsonrpc": "2.0", "id": None, "error": {"code": -32603, "message": "Internal error: " + str(exc)}}
        if response is not None:
            sys.stdout.write(json.dumps(response, ensure_ascii=False, separators=(",", ":")) + "\n")
            sys.stdout.flush()
    return 0


if __name__ == "__main__":
    main()
