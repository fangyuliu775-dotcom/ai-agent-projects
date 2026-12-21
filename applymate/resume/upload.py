from python_multipart import MultipartParser
from python_multipart.exceptions import MultipartParseError
from python_multipart.multipart import parse_options_header
from starlette.requests import ClientDisconnect, Request

from resume.errors import ResumeError


MAX_FILE_MB = 50
MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024
MAX_REQUEST_BYTES = MAX_FILE_BYTES + 64 * 1024
MAX_PART_HEADER_BYTES = 8 * 1024


def _bad_upload() -> ResumeError:
    return ResumeError(400, "INVALID_UPLOAD", "请使用 multipart/form-data 上传一个名为 file 的文件。")


def _too_large() -> ResumeError:
    return ResumeError(413, "FILE_TOO_LARGE", f"上传文件超过 {MAX_FILE_MB} MB 大小限制。")


async def read_resume_upload(request: Request) -> tuple[str, bytes]:
    media_type, options = parse_options_header(request.headers.get("content-type"))
    boundary = options.get(b"boundary", b"")
    if media_type != b"multipart/form-data" or not (0 < len(boundary) <= 70):
        raise _bad_upload()
    if any(byte < 32 or byte > 126 for byte in boundary):
        raise _bad_upload()

    content_length = request.headers.get("content-length")
    if content_length is not None:
        try:
            size = int(content_length)
        except ValueError as exc:
            raise _bad_upload() from exc
        if size < 0:
            raise _bad_upload()
        if size > MAX_REQUEST_BYTES:
            raise _too_large()

    content = bytearray()
    field = bytearray()
    value = bytearray()
    part_headers: dict[bytes, bytes] = {}
    header_size = 0
    part_seen = False
    ended = False
    extension = ""

    def on_part_begin() -> None:
        nonlocal part_seen
        if part_seen:
            raise _bad_upload()
        part_seen = True

    def add_header(target: bytearray, data: bytes, start: int, end: int) -> None:
        nonlocal header_size
        header_size += end - start
        if header_size > MAX_PART_HEADER_BYTES:
            raise _bad_upload()
        target.extend(memoryview(data)[start:end])

    def on_header_end() -> None:
        name = bytes(field).lower()
        if name in part_headers:
            raise _bad_upload()
        part_headers[name] = bytes(value)
        field.clear()
        value.clear()

    def on_headers_finished() -> None:
        nonlocal extension
        disposition, attrs = parse_options_header(part_headers.get(b"content-disposition"))
        filename = attrs.get(b"filename", b"").lower()
        if disposition != b"form-data" or attrs.get(b"name") != b"file" or not filename:
            raise _bad_upload()
        if filename.endswith(b".pdf"):
            extension = "pdf"
        elif filename.endswith(b".docx"):
            extension = "docx"
        elif filename.endswith(b".doc"):
            extension = "doc"
        else:
            raise ResumeError(415, "UNSUPPORTED_FILE_TYPE", "不支持的文件格式，请上传 PDF、DOCX 或 DOC。")

    def on_part_data(data: bytes, start: int, end: int) -> None:
        if len(content) + end - start > MAX_FILE_BYTES:
            raise _too_large()
        content.extend(memoryview(data)[start:end])

    def on_end() -> None:
        nonlocal ended
        ended = True

    try:
        parser = MultipartParser(
            boundary,
            {
                "on_part_begin": on_part_begin,
                "on_header_field": lambda data, start, end: add_header(field, data, start, end),
                "on_header_value": lambda data, start, end: add_header(value, data, start, end),
                "on_header_end": on_header_end,
                "on_headers_finished": on_headers_finished,
                "on_part_data": on_part_data,
                "on_end": on_end,
            },
        )
        received = 0
        async for chunk in request.stream():
            received += len(chunk)
            if received > MAX_REQUEST_BYTES:
                raise _too_large()
            if chunk:
                parser.write(chunk)
        parser.finalize()
    except (MultipartParseError, ClientDisconnect, ValueError) as exc:
        raise _bad_upload() from exc

    if not ended or not extension:
        raise _bad_upload()
    if not content:
        raise ResumeError(422, "EMPTY_FILE", "上传的文件为空。")
    return extension, bytes(content)
