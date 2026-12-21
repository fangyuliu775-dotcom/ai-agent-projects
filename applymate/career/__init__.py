from fastapi import APIRouter
from career import applications, records, asr, analysis, library, flow

__all__ = ["router", "asr", "analysis", "library", "flow"]

router = APIRouter()
router.include_router(applications.router)
router.include_router(records.router)


class CareerUploadGuard:
    """Reject untrusted/oversized uploads before multipart parsing or temporary spooling."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        from starlette.datastructures import Headers
        from starlette.responses import JSONResponse

        if scope["type"] == "http" and scope["path"].startswith("/api/career/"):
            headers = Headers(scope=scope)
            code, message = None, ""
            if (
                not scope.get("client")
                or scope["client"][0] != "127.0.0.1"
                or headers.get("x-applymate-workspace") != "1"
            ):
                code, message = 403, "请从本机 ApplyMate 工作区访问。"
            elif headers.get("content-type", "").lower().startswith("multipart/"):
                length = headers.get("content-length", "")
                if not length:
                    # Electron may forward a chunked body with no Content-Length.
                    from starlette.formparsers import MultiPartException

                    size = 0

                    async def limited():
                        nonlocal size
                        message = await receive()
                        size += len(message.get("body", b""))
                        if size > 101 * 1024 * 1024:
                            raise MultiPartException("上传总大小超过限制。")
                        return message

                    return await self.app(scope, limited, send)
                if not length.isdecimal() or len(length) > 10:
                    code, message = 411, "请使用带有文件大小的上传请求。"
                elif int(length) > 101 * 1024 * 1024:
                    code, message = 413, "录音最大 100 MB，Word 最大 20 MB。"
            if code:
                response = JSONResponse(
                    {"error": {"code": "CAREER_UPLOAD", "message": message}}, status_code=code
                )
                return await response(scope, receive, send)
        return await self.app(scope, receive, send)
