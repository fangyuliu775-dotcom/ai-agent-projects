"""Local-only reusable file attachment library for ApplyMate (resume PDF, portfolio, photo, transcript)."""
from __future__ import annotations

import base64
from datetime import UTC, datetime
from hashlib import sha256
import math
from pathlib import Path
import re
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, Path as PathParam, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import Integer, String, select
from sqlalchemy.orm import Mapped, mapped_column

from resume.errors import ResumeError
from resume.profile_store import Base, ResumeStore, get_resume_store

MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024
CHUNK_RAW_BYTES = 256 * 1024
ALLOWED_EXTENSIONS = {
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ppt': 'application/vnd.ms-powerpoint',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.zip': 'application/zip',
}
AttachmentKind = Literal['resume', 'portfolio', 'photo', 'transcript', 'other']
AttachmentId = Annotated[str, StringConstraints(pattern=r'^[a-f0-9]{32}$')]


class ResumeAttachmentRow(Base):
    __tablename__ = 'resume_attachments'
    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    kind: Mapped[str] = mapped_column(String(24), index=True)
    label: Mapped[str] = mapped_column(String(120))
    filename: Mapped[str] = mapped_column(String(255))
    mime_type: Mapped[str] = mapped_column(String(120))
    size: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    storage_name: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[str] = mapped_column(String(40))
    updated_at: Mapped[str] = mapped_column(String(40))


class AttachmentInfo(BaseModel):
    id: AttachmentId
    kind: AttachmentKind
    label: str
    filename: str
    mime_type: str
    size: int
    created_at: str
    updated_at: str


class AttachmentUpload(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, hide_input_in_errors=True)
    kind: AttachmentKind = 'resume'
    label: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    filename: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    data_b64: Annotated[str, StringConstraints(min_length=4, max_length=22_000_000)]


def _sanitize_filename(name: str) -> tuple[str, str, str]:
    base = Path(name).name.strip()
    base = re.sub(r'[\x00-\x1f\x7f/\\:*?"<>|]+', '_', base)[:180]
    ext = Path(base).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise ResumeError(415, 'ATTACHMENT_TYPE_UNSUPPORTED', f'不支持的文件格式：{ext or "未知"}。')
    return base, ext, ALLOWED_EXTENSIONS[ext]


def _kind_for_field_label(label: str | None) -> AttachmentKind:
    t = (label or '').lower()
    if re.search(r'照片|头像|证件照|一寸|photo|avatar|portrait', t):
        return 'photo'
    if re.search(r'作品|portfolio|demo|设计稿|ppt', t):
        return 'portfolio'
    if re.search(r'成绩单|transcript|学籍|证明|证书', t):
        return 'transcript'
    if re.search(r'简历|resume|cv', t):
        return 'resume'
    return 'other'


def _accepts_file(accept: list[str] | None, filename: str, mime_type: str) -> bool:
    if not accept:
        return True
    ext = Path(filename).suffix.lower()
    for token in accept:
        tok = token.strip().lower()
        if not tok or tok in ('*/*', '*'):
            return True
        if tok.startswith('.') and tok == ext:
            return True
        if tok.endswith('/*') and mime_type.startswith(tok[:-1]):
            return True
        if tok == mime_type:
            return True
    return False


class AttachmentStore:
    def __init__(self, resume_store: ResumeStore):
        self.resume_store = resume_store
        self.files_dir = resume_store.path.parent / 'attachments'
        self._ensure_table()

    def _ensure_table(self):
        ResumeAttachmentRow.__table__.create(bind=self.resume_store.engine, checkfirst=True)

    @staticmethod
    def _to_info(row: ResumeAttachmentRow) -> AttachmentInfo:
        return AttachmentInfo(
            id=row.id, kind=row.kind, label=row.label, filename=row.filename,
            mime_type=row.mime_type, size=row.size, created_at=row.created_at, updated_at=row.updated_at,
        )

    def list(self) -> list[AttachmentInfo]:
        with self.resume_store.open_session() as db:
            rows = db.scalars(select(ResumeAttachmentRow).order_by(ResumeAttachmentRow.updated_at.desc())).all()
            return [self._to_info(r) for r in rows]

    def get(self, attachment_id: str) -> AttachmentInfo | None:
        with self.resume_store.open_session() as db:
            row = db.get(ResumeAttachmentRow, attachment_id)
            return self._to_info(row) if row else None

    def read_chunk(self, attachment_id: str, chunk_index: int) -> dict | None:
        with self.resume_store.open_session() as db:
            row = db.get(ResumeAttachmentRow, attachment_id)
            if not row:
                return None
            file_path = self.files_dir / row.storage_name
            if not file_path.is_file():
                return None
            data = file_path.read_bytes()
            total_chunks = max(1, math.ceil(len(data) / CHUNK_RAW_BYTES))
            if not (0 <= chunk_index < total_chunks):
                return None
            start = chunk_index * CHUNK_RAW_BYTES
            part = data[start:start + CHUNK_RAW_BYTES]
            return {
                'attachment_id': row.id,
                'filename': row.filename,
                'mime_type': row.mime_type,
                'total_chunks': total_chunks,
                'chunk_index': chunk_index,
                'data_b64': base64.b64encode(part).decode('ascii'),
            }

    def save(self, upload: AttachmentUpload) -> AttachmentInfo:
        filename, ext, mime_type = _sanitize_filename(upload.filename)
        try:
            raw = base64.b64decode(upload.data_b64, validate=True)
        except ValueError:
            raise ResumeError(422, 'ATTACHMENT_INVALID', '文件内容解码失败。') from None
        if not raw:
            raise ResumeError(422, 'ATTACHMENT_EMPTY', '文件为空。')
        if len(raw) > MAX_ATTACHMENT_BYTES:
            raise ResumeError(413, 'ATTACHMENT_TOO_BIG', '单个附件不能超过 15 MB。')
        att_id = uuid4().hex
        storage_name = f'{att_id}{ext}'
        self.files_dir.mkdir(parents=True, exist_ok=True)
        target = self.files_dir / storage_name
        target.write_bytes(raw)
        try:
            target.chmod(0o600)
        except OSError:
            pass
        stamp = datetime.now(UTC).isoformat()
        digest = sha256(raw).hexdigest()
        with self.resume_store.open_session() as db, db.begin():
            row = ResumeAttachmentRow(
                id=att_id, kind=upload.kind, label=upload.label, filename=filename,
                mime_type=mime_type, size=len(raw), sha256=digest, storage_name=storage_name,
                created_at=stamp, updated_at=stamp,
            )
            db.add(row)
            return self._to_info(row)

    def delete(self, attachment_id: str) -> None:
        storage_name = None
        with self.resume_store.open_session() as db, db.begin():
            row = db.get(ResumeAttachmentRow, attachment_id)
            if row is None:
                raise ResumeError(404, 'ATTACHMENT_NOT_FOUND', '找不到该附件。')
            storage_name = row.storage_name
            db.delete(row)
        if storage_name:
            try:
                (self.files_dir / storage_name).unlink(missing_ok=True)
            except OSError:
                pass

    def match_for_field(self, label: str | None, accept: list[str] | None) -> AttachmentInfo | None:
        all_items = self.list()
        if not all_items:
            return None
        want_kind = _kind_for_field_label(label)
        # 1. Exact kind + compatible accept
        for item in all_items:
            if item.kind == want_kind and _accepts_file(accept, item.filename, item.mime_type):
                return item
        # 2. Label substring match + compatible accept
        norm_lbl = (label or '').strip().lower()
        if norm_lbl:
            for item in all_items:
                if (item.label.lower() in norm_lbl or norm_lbl in item.label.lower()) and _accepts_file(accept, item.filename, item.mime_type):
                    return item
        # 3. Default resume PDF for generic upload fields if compatible
        if want_kind == 'other':
            for item in all_items:
                if item.kind == 'resume' and _accepts_file(accept, item.filename, item.mime_type):
                    return item
        return None


def _local_only(request: Request, response: Response):
    response.headers['Cache-Control'] = 'no-store'
    if (not request.client or request.client.host not in ('127.0.0.1', '::1')
            or not re.fullmatch(r'(?:127\.0\.0\.1|localhost)(?::\d{1,5})?', request.headers.get('host', ''))):
        raise ResumeError(403, 'ATTACHMENT_LOCAL_ONLY', '附件库仅允许本机访问。')


router = APIRouter(prefix='/api/resume/attachments', tags=['简历附件库'], dependencies=[Depends(_local_only)])
Store = Annotated[ResumeStore, Depends(get_resume_store)]


@router.get('')
def list_attachments(store: Store) -> list[AttachmentInfo]:
    return AttachmentStore(store).list()


@router.post('', status_code=201)
def upload_attachment(body: AttachmentUpload, store: Store) -> AttachmentInfo:
    return AttachmentStore(store).save(body)


@router.delete('/{attachment_id}', status_code=204)
def delete_attachment(attachment_id: Annotated[str, PathParam(pattern=r'^[a-f0-9]{32}$')], store: Store):
    AttachmentStore(store).delete(attachment_id)
