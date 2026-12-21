"""On-device screenshot extraction. Send only bytes, never file names or paths."""
from pathlib import Path
import subprocess
import sys
from threading import BoundedSemaphore

from fastapi import Request
from starlette.concurrency import run_in_threadpool

from matching.schemas import ImageText
from resume.errors import ResumeError

MAX_BYTES = 8 * 1024 * 1024
SIGNATURES = {'image/png': b'\x89PNG\r\n\x1a\n', 'image/jpeg': b'\xff\xd8\xff'}
slot = BoundedSemaphore(1)


def recognize(data: bytes) -> str:
    if sys.platform != 'darwin':
        raise ResumeError(503, 'JD_OCR_UNAVAILABLE', '截图识别目前需要 macOS，请直接粘贴 JD 文字。')
    if not slot.acquire(blocking=False):
        raise ResumeError(429, 'JD_OCR_BUSY', '正在识别另一张截图，请稍后重试。')
    try:
        result = subprocess.run(
            ['/usr/bin/swift', str(Path(__file__).with_name('recognize_jd.swift'))],
            input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=55,
        )
    except (OSError, subprocess.TimeoutExpired):
        raise ResumeError(503, 'JD_OCR_UNAVAILABLE', '本机截图识别不可用，请检查 Swift 工具或直接粘贴文字。') from None
    finally:
        slot.release()
    if result.returncode == 2:
        raise ResumeError(422, 'JD_BAD_IMAGE', '图片损坏或分辨率过大，请裁剪后重新上传。')
    if result.returncode:
        raise ResumeError(503, 'JD_OCR_UNAVAILABLE', '本机截图识别失败，请检查 Swift 工具或直接粘贴文字。')
    text = result.stdout.decode('utf-8').strip()
    if not text:
        raise ResumeError(422, 'JD_NO_TEXT', '截图中未识别出文字，请换一张清晰截图。')
    if len(text) > 12000:
        raise ResumeError(422, 'JD_TOO_LONG', '截图文字超过 12000 字，请裁剪后重试。')
    return text


async def extract_image(request: Request) -> ImageText:
    signature = SIGNATURES.get(request.headers.get('content-type', '').split(';')[0])
    if not signature:
        raise ResumeError(415, 'JD_IMAGE_FORMAT', '请选择 PNG 或 JPEG 格式的截图。')
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_BYTES:
            raise ResumeError(413, 'JD_IMAGE_SIZE', '每张 JD 截图不能超过 8 MB。')
        data.extend(chunk)
    if not data.startswith(signature):
        raise ResumeError(422, 'JD_BAD_IMAGE', '图片格式与内容不符，请重新选择截图。')
    return ImageText(text=await run_in_threadpool(recognize, bytes(data)))
