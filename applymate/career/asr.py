"""Audio is processed only on an explicit request. No model downloads or cloud fallback."""

import base64
from importlib.util import find_spec
from io import BytesIO
import os
from pathlib import Path
import re
from typing import Literal, Protocol
from urllib.parse import urlsplit
import wave

import av
import httpx
from pydantic import Field, StrictBool

from career.applications import Input, Store, database_operation, now, require
from career.records import InterviewAttachment, InterviewRecord, RecordOut, detail, location, router
from config import load_settings
from resume.errors import ResumeError


class Provider(Protocol):
    def transcribe(self, path: Path) -> tuple[str, list[dict]]: ...


def chunks(path):
    # 180s of mono PCM at 16 kHz remains below the encoded payload limit.
    limit = 180 * 16000 * 2
    buf = bytearray()
    resample = av.AudioResampler(format="s16", layout="mono", rate=16000)
    with av.open(str(path), options={"protocol_whitelist": "file"}) as source:
        for frame in source.decode(audio=0):
            for part in resample.resample(frame):
                buf.extend(bytes(part.planes[0])[: part.samples * 2])
            if len(buf) >= limit:
                yield bytes(buf[:limit])
                del buf[:limit]
        for part in resample.resample(None):
            buf.extend(bytes(part.planes[0])[: part.samples * 2])
        if buf:
            yield bytes(buf)


class DashScopeASR:
    def __init__(self, host, token):
        self.url = f"https://{host}/api/v1/services/aigc/multimodal-generation/generation"
        self.token = token

    def transcribe(self, path):
        texts = []
        with httpx.Client(timeout=110, follow_redirects=False) as client:
            for pcm in chunks(path):
                stream = BytesIO()
                with wave.open(stream, "wb") as wav:
                    wav.setparams((1, 2, 16000, 0, "NONE", "NONE"))
                    wav.writeframes(pcm)
                uri = "data:audio/wav;base64," + base64.b64encode(stream.getvalue()).decode("ascii")
                response = client.post(
                    self.url,
                    headers={"Authorization": "Bearer " + self.token},
                    json={
                        "model": "qwen3-asr-flash",
                        "input": {"messages": [{"role": "user", "content": [{"audio": uri}]}]},
                        "parameters": {"asr_options": {"enable_itn": False}},
                    },
                )
                response.raise_for_status()
                choice = response.json()["output"]["choices"][0]
                if choice.get("finish_reason") != "stop":
                    raise ValueError
                texts.append("".join(item["text"] for item in choice["message"]["content"]))
        return "\n".join(texts).strip(), []


class FasterWhisper:
    def __init__(self, model):
        self.model = model

    def transcribe(self, path):
        from faster_whisper import WhisperModel

        engine = WhisperModel(self.model, device="cpu", compute_type="int8", local_files_only=True)
        output, _ = engine.transcribe(str(path))
        segments = [dict(start=s.start, end=s.end, text=s.text) for s in output]
        return "\n".join(s["text"] for s in segments), segments


def providers() -> dict[str, Provider]:
    active = {}
    try:
        settings = load_settings()
        url = urlsplit(settings["DASHSCOPE_BASE_URL"])
        if url.scheme == "https" and re.fullmatch(
            r"(?:[a-z0-9-]+\.[a-z0-9-]+\.maas\.aliyuncs\.com|dashscope(?:-intl)?\.aliyuncs\.com)",
            url.hostname or "",
        ):
            active["dashscope"] = DashScopeASR(url.hostname, settings["DASHSCOPE_API_KEY"])
    except ValueError:
        pass
    folder = os.getenv("APPLYMATE_WHISPER_PATH", "")
    if (
        folder
        and (Path(folder) / "model.bin").is_file()
        and (Path(folder) / "tokenizer.json").is_file()
        and find_spec("faster_whisper")
    ):
        active["local"] = FasterWhisper(folder)
    return active


class Transcribe(Input):
    provider: Literal["dashscope", "local"]
    cloud_consent: StrictBool = False


class Transcript(Input):
    text: str = Field(max_length=100000)


@router.get("/providers")
def available() -> list[str]:
    return list(providers())


def audio(db, key):
    file = require(db, InterviewAttachment, key)
    if not file.record_id or file.kind == "docx":
        raise ResumeError(422, "NON_AUDIO", "请选择面试记录中的录音。")
    return file


def save_text(store, key, text, provider, segments, previous=None):
    with database_operation(), store.open_session() as db, db.begin():
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        file = audio(db, key)
        if previous is not None and file.transcript != previous:
            raise ResumeError(409, "TRANSCRIPT_CHANGED", "转写文本已更新，请刷新。")
        row = require(db, InterviewRecord, file.record_id)
        file.transcript, file.provider, file.segments = text, provider, segments
        file.status = "已转写" if text else "待转写"
        row.updated_at = now()
        if not row.reviewed and not row.draft:
            row.status = "待整理" if text else "待转写"
        return detail(db, row)


@router.put("/files/{key}/transcript")
def manual(key: str, body: Transcript, store: Store) -> RecordOut:
    return save_text(store, key, body.text, "manual" if body.text else "", [])


@router.post("/files/{key}/transcribe")
def transcribe(key: str, body: Transcribe, store: Store) -> RecordOut:
    if body.provider == "dashscope" and not body.cloud_consent:
        raise ResumeError(403, "CLOUD_CONFIRM", "请明确同意将这份录音发送至阿里云转写。")
    provider = providers().get(body.provider)
    if not provider:
        raise ResumeError(503, "NO_ASR", "未配置所选语音服务，请粘贴转写文本。")
    with database_operation(), store.open_session() as db:
        file = audio(db, key)
        path, previous = location(store, file), file.transcript
    try:
        text, segments = provider.transcribe(path)
        if not text.strip() or len(text) > 100000:
            raise ValueError
    except Exception:
        with database_operation(), store.open_session() as db, db.begin():
            file = audio(db, key)
            if not file.transcript:
                file.status = "转写失败"
        raise ResumeError(
            502, "ASR_FAILURE", "转写失败，原始录音已保留。请检查服务或手动粘贴转写文本。"
        ) from None
    return save_text(store, key, text, body.provider, segments, previous)
