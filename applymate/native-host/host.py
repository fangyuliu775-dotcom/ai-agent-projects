"""Chrome stdio entry point. Never writes diagnostics to stdout."""

import hmac
import http.client
import json
import struct
import sys
from pathlib import Path
from uuid import uuid4

if not getattr(sys, "frozen", False):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pydantic import ValidationError

from bridge_protocol import SectionCounts, SectionRequest
from bridge_protocol import EXTENSION_ID, MAX_MESSAGE, TOKEN, FillRequest, FillPlan, Heartbeat, Hello, ScanMessage, decode_json

PREFIX = "/api/integration/chrome"
MESSAGES = {
    "FILL_EXPIRED": "没有可领取的建议。请在桌面端打开对应岗位的简历，点击「发送到插件填写」。",
    "BACKEND_UNAVAILABLE": "桌面服务未启动，请先启动本地 FastAPI。",
    "BRIDGE_AUTH_FAILED": "本地连接密钥不一致，请重新运行 Native Host 安装脚本。",
    "BRIDGE_CONFIG_INVALID": "Native Host 配置无效，请重新运行安装脚本。",
    "ORIGIN_NOT_ALLOWED": "此 Chrome 扩展未授权，请用实际扩展 ID 重新安装 Native Host。",
    "PROTOCOL_INVALID": "本地通信消息无效或协议版本不兼容。",
    "MESSAGE_TOO_LARGE": "识别结果超过本地通信的 512 KiB 限制。",
    "PAYLOAD_INVALID": "结果超出字段限制或包含不允许的表单数据。",
    "BRIDGE_HTTP_ERROR": "本地服务拒绝了通信，请确认 FastAPI 已更新。",
}


class BridgeError(Exception):
    def __init__(self, code):
        self.code = code


def read_exact(stream, size):
    data = bytearray()
    while len(data) < size:
        block = stream.read(size - len(data))
        if not block:
            if not data:
                return None
            raise EOFError
        data.extend(block)
    return bytes(data)


def read_packet(stream):
    header = read_exact(stream, 4)
    if header is None:
        raise EOFError
    size, = struct.unpack("=I", header)
    if size > MAX_MESSAGE:
        raise BridgeError("MESSAGE_TOO_LARGE")
    if not size:
        return b""
    data = read_exact(stream, size)
    if data is None:
        raise EOFError
    return data


def reply(payload):
    data = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("=I", len(data)) + data)
    sys.stdout.buffer.flush()


def error_reply(code, request_id=None):
    message = {"type": "error", "success": False, "code": code, "message": MESSAGES[code]}
    if request_id:
        message["request_id"] = request_id
    reply(message)


def config():
    directory = Path(sys.executable if getattr(sys, "frozen", False) else __file__).resolve().parent
    try:
        with (directory / "host_config.json").open("rb") as file:
            raw = file.read(4097)
        if len(raw) > 4096:
            raise ValueError
        data = decode_json(raw)
        extension_id = data["extension_id"]
        token = data["token"]
        port = data.get("backend_port", 8000)
        if not EXTENSION_ID.fullmatch(extension_id) or not TOKEN.fullmatch(token) or type(port) is not int or not 1024 <= port <= 65535:
            raise ValueError
    except (OSError, ValueError, TypeError, KeyError, RecursionError):
        raise BridgeError("BRIDGE_CONFIG_INVALID") from None
    caller = sys.argv[1] if len(sys.argv) >= 2 else ""
    if not caller.isascii() or not hmac.compare_digest(caller, f"chrome-extension://{extension_id}/"):
        raise BridgeError("ORIGIN_NOT_ALLOWED")
    return token, port


class LocalBackend:
    def __init__(self, token, port):
        self.token = token
        self.port = port
        self.session_id = uuid4().hex

    def post(self, path, data, expected):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=2)
        try:
            try:
                connection.request("POST", PREFIX + path, data, {"Content-Type": "application/json", "Authorization": f"Bearer {self.token}", "X-ApplyMate-Session": self.session_id})
                response = connection.getresponse()
                status = response.status
                if path in ('/fill/pull', '/sections') and status == expected:
                    body = response.read(MAX_MESSAGE + 1)
                    if len(body) > MAX_MESSAGE:
                        raise BridgeError('MESSAGE_TOO_LARGE')
                    return (FillPlan if path == '/fill/pull' else SectionCounts).model_validate(decode_json(body))
            except (http.client.HTTPException, OSError):
                raise BridgeError("BACKEND_UNAVAILABLE") from None
        finally:
            connection.close()
        if status == expected:
            return
        if status == 409 and path == '/fill/pull':
            raise BridgeError('FILL_EXPIRED')
        if status in {401, 403, 503}:
            raise BridgeError("BRIDGE_AUTH_FAILED")
        if status == 413:
            raise BridgeError("MESSAGE_TOO_LARGE")
        if status in {400, 415, 422}:
            raise BridgeError("PAYLOAD_INVALID")
        raise BridgeError("BRIDGE_HTTP_ERROR")

    def presence(self, connected):
        raw = json.dumps({"session_id": self.session_id, "connected": connected}).encode("utf-8")
        self.post("/presence", raw, 204)


def status(backend, kind):
    message = {"type": "bridge_status", "connected": True, "backend_available": True, "message": "桌面应用已连接"}
    try:
        backend.presence(True)
    except BridgeError as error:
        message.update(backend_available=False, code=error.code, message=MESSAGES[error.code])
    reply(message)
    return message["backend_available"]


def handle():
    try:
        backend = LocalBackend(*config())
    except BridgeError as error:
        error_reply(error.code)
        return
    stream = sys.stdin.buffer
    hello = online = False
    try:
        while True:
            try:
                raw = read_packet(stream)
            except EOFError:
                break
            except BridgeError as error:
                error_reply(error.code)
                break  # A rejected length cannot be safely skipped or re-framed.
            try:
                data = decode_json(raw)
                kind = data.get("type") if isinstance(data, dict) else None
                if kind == "hello":
                    Hello.model_validate(data)
                    hello = True
                    online = status(backend, kind) or online
                elif kind == "heartbeat" and hello:
                    Heartbeat.model_validate(data)
                    online = status(backend, kind) or online
                elif kind == 'section_request' and hello:
                    request = SectionRequest.model_validate(data)
                    try:
                        counts = backend.post('/sections', raw, 200)
                        if counts.request_id != request.request_id or set(counts.counts) != set(request.sections):
                            raise BridgeError('PROTOCOL_INVALID')
                        reply(counts.model_dump())
                    except BridgeError as error:
                        error_reply(error.code, request.request_id)
                elif kind == 'fill_request' and hello:
                    request = FillRequest.model_validate(data)
                    try:
                        plan = backend.post('/fill/pull', raw, 200)
                        if plan.request_id != request.request_id:
                            raise BridgeError('PROTOCOL_INVALID')
                        reply(plan.model_dump())
                    except BridgeError as error:
                        error_reply(error.code, request.request_id)
                elif kind == "scan_result" and hello:
                    try:
                        scan = ScanMessage.model_validate(data)
                    except ValidationError:
                        error_reply("PAYLOAD_INVALID")
                        continue
                    try:
                        backend.post("/scan", raw, 200)
                    except BridgeError as error:
                        error_reply(error.code, scan.request_id)
                        continue
                    reply({"type": "scan_ack", "request_id": scan.request_id, "success": True, "message": "识别结果已发送到桌面应用"})
                else:
                    error_reply("PROTOCOL_INVALID")
            except (ValueError, RecursionError):
                error_reply("PROTOCOL_INVALID")
    except BrokenPipeError:
        pass
    finally:
        if online:
            try:
                backend.presence(False)
            except BridgeError:
                pass  # The backend will expire any abandoned session without a disconnect packet.


if __name__ == "__main__":
    try:
        handle()
    except (OSError, BrokenPipeError):
        sys.stderr.write("ApplyMate Native Host: connection closed.\n")
