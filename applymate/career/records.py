from hashlib import sha256
from pathlib import Path
from typing import Annotated

import av
from fastapi import APIRouter, Depends, Form, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict
from sqlalchemy import JSON, ForeignKey, UniqueConstraint, select
from sqlalchemy.orm import Mapped, mapped_column

from career.applications import (
    Application,
    ApplicationEvent,
    Input,
    Store,
    Title,
    database_operation,
    local_workspace,
    now,
    require,
    uid,
)
from resume.errors import ResumeError
from resume.profile_store import Base

router = APIRouter(
    prefix="/api/career", tags=["面试资料库"], dependencies=[Depends(local_workspace)]
)


class InterviewRecord(Base):
    __tablename__ = "interview_records"
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    application_id: Mapped[str | None] = mapped_column(
        ForeignKey("applications.id", ondelete="SET NULL"), index=True
    )
    title: Mapped[str]
    original: Mapped[str]
    status: Mapped[str] = mapped_column(index=True)
    draft: Mapped[dict | None] = mapped_column(JSON)
    reviewed: Mapped[dict | None] = mapped_column(JSON)
    created_at: Mapped[str]
    updated_at: Mapped[str] = mapped_column(index=True)


class InterviewAttachment(Base):
    __tablename__ = "interview_attachments"
    __table_args__ = (UniqueConstraint("record_id", "digest"),)
    id: Mapped[str] = mapped_column(primary_key=True)
    record_id: Mapped[str | None] = mapped_column(
        ForeignKey("interview_records.id", ondelete="SET NULL"), index=True
    )
    filename: Mapped[str]
    kind: Mapped[str]
    size: Mapped[int]
    digest: Mapped[str] = mapped_column(index=True)
    storage: Mapped[str] = mapped_column(unique=True)
    uploaded_at: Mapped[str]
    status: Mapped[str]
    extracted: Mapped[str] = mapped_column(default="")
    transcript: Mapped[str] = mapped_column(default="")
    provider: Mapped[str] = mapped_column(default="")
    segments: Mapped[list] = mapped_column(JSON, default=list)


class FileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    record_id: str | None
    filename: str
    kind: str
    size: int
    uploaded_at: str
    status: str
    extracted: str
    transcript: str
    provider: str
    segments: list[dict]


class RecordSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    title: str
    status: str
    application_id: str | None
    created_at: str
    updated_at: str


class RecordOut(RecordSummary):
    original: str
    draft: dict | None
    reviewed: dict | None
    files: list[FileOut]


class Metadata(Input):
    title: Title
    application_id: str | None = None


def attachments(db, key):
    return list(
        db.scalars(
            select(InterviewAttachment)
            .where(InterviewAttachment.record_id == key)
            .order_by(InterviewAttachment.uploaded_at)
        )
    )


def detail(db, row):
    db.flush()
    return RecordOut(
        **RecordSummary.model_validate(row).model_dump(),
        original=row.original,
        draft=row.draft,
        reviewed=row.reviewed,
        files=attachments(db, row.id),
    )


def directory(store):
    folder = store.path.parent / "interview-files"
    if folder.is_symlink():
        raise ResumeError(422, "UNSAFE_DIRECTORY", "数据目录不能是符号链接。")
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    return folder


def location(store, file):
    folder = directory(store)
    path = folder / file.storage
    if path.parent != folder or path.is_symlink() or not path.is_file():
        raise ResumeError(404, "ATTACHMENT_MISSING", "附件已移动或不存在。")
    return path


def validate_audio(path, kind):
    try:
        fmt = {"wav": "wav", "mp3": "mp3", "m4a": "mov"}[kind]
        with av.open(
            str(path), format=fmt, options={"protocol_whitelist": "file"}
        ) as audio:
            if not audio.streams.audio:
                raise ValueError
            if not any(frame.samples > 0 for frame in audio.decode(audio=0)):
                raise ValueError
    except (av.error.FFmpegError, ValueError, EOFError, OSError):
        raise ResumeError(
            422, "BAD_AUDIO", "无法解码录音，请检查文件是否损坏或扩展名不正确。"
        ) from None


def ingest(store, db, record, file, authorized):
    name = Path((file.filename or "").replace("\\", "/")).name[:250]
    kind = Path(name).suffix[1:].lower()
    if kind == "doc":
        raise ResumeError(415, "LEGACY_WORD", "请将旧版 Word 文件另存为 .docx 后上传。")
    if kind not in ("mp3", "wav", "m4a", "docx"):
        raise ResumeError(415, "BAD_ATTACHMENT", "只支持 MP3、M4A、WAV 和 DOCX。")
    if kind != "docx" and not authorized:
        raise ResumeError(403, "AUDIO_CONSENT", "请先确认你有权保存和处理该录音。")
    limit = 20 if kind == "docx" else 100
    if file.size and file.size > limit * 1024 * 1024:
        raise ResumeError(413, "ATTACHMENT_LIMIT", f"此文件不能超过 {limit} MB。")
    ident = uid()
    path = directory(store) / f"{ident}.{kind}"
    digest = sha256()
    size = 0
    try:
        with path.open("xb") as out:
            path.chmod(0o600)
            while chunk := file.file.read(1024 * 1024):
                size += len(chunk)
                if size > limit * 1024 * 1024:
                    raise ResumeError(
                        413, "ATTACHMENT_LIMIT", f"此文件不能超过 {limit} MB。"
                    )
                digest.update(chunk)
                out.write(chunk)
        if not size:
            raise ResumeError(422, "EMPTY_ATTACHMENT", "附件为空。")
        if db.scalar(
            select(InterviewAttachment.id).where(
                InterviewAttachment.digest == digest.hexdigest(),
                InterviewAttachment.record_id == record.id,
            )
        ):
            raise ResumeError(409, "DUPLICATE_ATTACHMENT", "该记录已经包含这份文件。")
        extracted = ""
        if kind == "docx":
            from career.word import read_word

            extracted = read_word(path)
        else:
            validate_audio(path, kind)
        status = "已提取" if extracted else "待转写"
        db.add(
            InterviewAttachment(
                id=ident,
                record_id=record.id,
                filename=name,
                kind=kind,
                size=size,
                digest=digest.hexdigest(),
                storage=path.name,
                uploaded_at=now(),
                status=status,
                extracted=extracted,
            )
        )
        record.updated_at = now()
        if not record.reviewed and not record.draft:
            record.status = "待整理" if extracted else "待转写"
        db.flush()
        return path
    except Exception:
        path.unlink(missing_ok=True)
        raise


@router.get("/records")
def records(store: Store) -> list[RecordSummary]:
    with database_operation(), store.open_session() as db:
        return list(
            db.scalars(
                select(InterviewRecord).order_by(InterviewRecord.updated_at.desc())
            )
        )


@router.get("/records/{key}")
def read_record(key: str, store: Store) -> RecordOut:
    with database_operation(), store.open_session() as db:
        return detail(db, require(db, InterviewRecord, key))


@router.post("/records", status_code=201)
def create_record(
    store: Store,
    title: Annotated[Title, Form()],
    original: Annotated[str, Form(max_length=100000)] = "",
    application_id: Annotated[str | None, Form()] = None,
    event_id: Annotated[str | None, Form()] = None,
    authorized: Annotated[bool, Form()] = False,
    file: UploadFile | None = None,
) -> RecordOut:
    if not original.strip() and not file:
        raise ResumeError(422, "EMPTY_INTERVIEW", "请填写原文或添加附件。")
    path = None
    try:
        with database_operation(), store.open_session() as db, db.begin():
            db.connection().exec_driver_sql("BEGIN IMMEDIATE")
            app = require(db, Application, application_id) if application_id else None
            occurrence = require(db, ApplicationEvent, event_id) if event_id else None
            if occurrence and (
                not app
                or occurrence.application_id != app.id
                or not occurrence.confirmed
                or not occurrence.name.startswith("参加")
                or occurrence.record_id
            ):
                raise ResumeError(
                    409,
                    "EVENT_LINK",
                    "该面试已关联资料或不属于当前投递，请从时间线重新进入。",
                )
            row = InterviewRecord(
                title=title,
                original=original,
                application_id=application_id or None,
                status="待整理",
                created_at=now(),
                updated_at=now(),
            )
            db.add(row)
            db.flush()
            if file:
                path = ingest(store, db, row, file, authorized)
            if occurrence:
                occurrence.record_id = row.id
                if file:
                    occurrence.file_id = attachments(db, row.id)[0].id
                app.updated_at = now()
            return detail(db, row)
    except Exception:
        if path:
            path.unlink(missing_ok=True)
        raise


@router.put("/records/{key}")
def edit_metadata(key: str, body: Metadata, store: Store) -> RecordOut:
    with database_operation(), store.open_session() as db, db.begin():
        row = require(db, InterviewRecord, key)
        if body.application_id:
            require(db, Application, body.application_id)
        if body.application_id != row.application_id and db.scalar(
            select(ApplicationEvent.id).filter_by(record_id=key)
        ):
            raise ResumeError(
                409, "EVENT_LINK", "请先在原投递时间线移除关联事件，再更换投递。"
            )
        row.title, row.application_id, row.updated_at = (
            body.title,
            body.application_id,
            now(),
        )
        return detail(db, row)


@router.post("/records/{key}/files")
def add_file(
    key: str,
    store: Store,
    file: UploadFile,
    authorized: Annotated[bool, Form()] = False,
) -> RecordOut:
    path = None
    try:
        with database_operation(), store.open_session() as db, db.begin():
            db.connection().exec_driver_sql("BEGIN IMMEDIATE")
            row = require(db, InterviewRecord, key)
            path = ingest(store, db, row, file, authorized)
            return detail(db, row)
    except Exception:
        if path:
            path.unlink(missing_ok=True)
        raise


@router.get("/files/{key}")
def read_file(key: str, store: Store):
    with database_operation(), store.open_session() as db:
        file = require(db, InterviewAttachment, key)
        return FileResponse(
            location(store, file),
            filename=file.filename,
            media_type="application/octet-stream",
            headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
        )


@router.get("/retained")
def retained_files(store: Store) -> list[FileOut]:
    with database_operation(), store.open_session() as db:
        return attachments(db, None)


@router.delete("/records/{key}")
@router.delete("/records/{key}/all")
def remove_record(key: str, store: Store, request: Request):
    paths = []
    with database_operation(), store.open_session() as db, db.begin():
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        row = require(db, InterviewRecord, key)
        for file in attachments(db, key):
            if request.url.path.endswith("/all"):
                paths.append(location(store, file))
                db.delete(file)
            else:
                file.extracted = file.transcript = file.provider = ""
                file.segments, file.status = [], "仅保留原件"
        from career.applications import ApplicationEvent
        from sqlalchemy import delete

        db.execute(
            delete(ApplicationEvent).where(
                ApplicationEvent.record_id == key, ApplicationEvent.confirmed.is_(False)
            )
        )
        db.delete(row)
        db.flush()
        from career.library import cleanup_questions

        cleanup_questions(db)
    for path in paths:
        path.unlink(missing_ok=True)
    return {"ok": True}


@router.delete("/files/{key}")
def remove_file(key: str, store: Store):
    with database_operation(), store.open_session() as db, db.begin():
        file = require(db, InterviewAttachment, key)
        path = location(store, file)
        if file.record_id:
            require(db, InterviewRecord, file.record_id).updated_at = now()
        db.delete(file)
    path.unlink(missing_ok=True)
    return {"ok": True}
