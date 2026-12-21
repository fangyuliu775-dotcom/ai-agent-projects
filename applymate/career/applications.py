"""Local applications and explicit timeline entries, on the existing resume engine."""

from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, HttpUrl, StringConstraints
from sqlalchemy import ForeignKey, select
from sqlalchemy.orm import Mapped, mapped_column

from matching.routes import Store, database_operation, local_workspace
from matching.store import MatchSession, now
from resume.errors import ResumeError
from resume.profile_store import Base, ResumeVersion

router = APIRouter(prefix="/api/career", tags=["投递和面试"], dependencies=[Depends(local_workspace)])


def uid():
    return uuid4().hex


class Application(Base):
    __tablename__ = "applications"
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    company: Mapped[str] = mapped_column(index=True)
    job_title: Mapped[str] = mapped_column(index=True)
    url: Mapped[str]
    location: Mapped[str]
    channel: Mapped[str]
    status: Mapped[str] = mapped_column(index=True)
    resume_version_id: Mapped[int | None] = mapped_column(ForeignKey("resume_versions.id"))
    match_id: Mapped[str | None] = mapped_column(ForeignKey("match_sessions.id", ondelete="SET NULL"))
    created_at: Mapped[str]
    updated_at: Mapped[str] = mapped_column(index=True)


class ApplicationEvent(Base):
    __tablename__ = "application_events"
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    application_id: Mapped[str] = mapped_column(ForeignKey("applications.id", ondelete="CASCADE"), index=True)
    record_id: Mapped[str | None] = mapped_column(
        ForeignKey("interview_records.id", ondelete="SET NULL"), index=True
    )
    file_id: Mapped[str | None] = mapped_column(ForeignKey("interview_attachments.id", ondelete="SET NULL"))
    name: Mapped[str]
    occurred_at: Mapped[str] = mapped_column(index=True)
    description: Mapped[str]
    source: Mapped[str]
    confirmed: Mapped[bool]
    created_at: Mapped[str]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, hide_input_in_errors=True)


Title = Annotated[str, StringConstraints(min_length=1, max_length=300)]
Status = Literal[
    "待准备", "准备中", "已投递", "笔试中", "面试中", "等待反馈", "已获得 Offer", "未通过", "已撤回"
]


class ApplicationInput(Input):
    company: Title
    job_title: Title
    url: HttpUrl | Literal[""] = ""
    location: str = Field(default="", max_length=300)
    channel: str = Field(default="", max_length=300)
    status: Status = "待准备"
    resume_version_id: int | None = None
    match_id: str | None = None


class SaveApplication(ApplicationInput):
    actions: list[Literal["从浏览器获取岗位", "完成表单匹配", "分析 JD", "生成岗位专属简历"]] = Field(
        default_factory=list, max_length=4
    )
    action_time: AwareDatetime | None = None


class ApplicationOut(ApplicationInput):
    model_config = ConfigDict(from_attributes=True)
    id: str
    created_at: str
    updated_at: str


class EventInput(Input):
    record_id: str | None = None
    file_id: str | None = None
    name: Title
    occurred_at: AwareDatetime | None = None
    description: str = Field(default="", max_length=20000)
    source: Literal["manual", "suggestion"] = "manual"


class EventOut(BaseModel):
    record_id: str | None
    file_id: str | None
    model_config = ConfigDict(from_attributes=True)
    id: str
    application_id: str
    name: str
    occurred_at: str
    description: str
    source: str
    confirmed: bool
    created_at: str


def require(db, model, key):
    obj = db.get(model, key)
    if obj is None:
        raise ResumeError(404, "CAREER_NOT_FOUND", "找不到对应记录，请刷新后重试。")
    return obj


def event(db, app, name, description="", source="system", occurred_at=None):
    stamp = now()
    app.updated_at = stamp
    row = ApplicationEvent(
        application_id=app.id,
        name=name,
        description=description,
        source=source,
        confirmed=source != "suggestion",
        created_at=stamp,
        occurred_at=occurred_at.astimezone(UTC).isoformat() if occurred_at else stamp,
    )
    db.add(row)
    db.flush()
    return row


@router.get("/applications")
def applications(store: Store) -> list[ApplicationOut]:
    with database_operation(), store.open_session() as db:
        return list(db.scalars(select(Application).order_by(Application.updated_at.desc())))


def save_application(store, data, key=None):
    with database_operation(), store.open_session() as db, db.begin():
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        if data.resume_version_id is not None:
            require(db, ResumeVersion, data.resume_version_id)
        if data.match_id:
            match = require(db, MatchSession, data.match_id)
            data.resume_version_id = match.resume_version_id
        app = require(db, Application, key) if key else Application(created_at=now())
        previous = app.status
        for attr, value in data.model_dump(mode="json", exclude={"actions", "action_time"}).items():
            setattr(app, attr, value)
        app.updated_at = now()
        db.add(app)
        db.flush()
        if not key:
            event(db, app, "发现岗位", app.url)
        for action in dict.fromkeys(data.actions):
            if action == "从浏览器获取岗位":
                event(db, app, action, app.url, occurred_at=data.action_time)
            elif app.match_id:
                when = None if action == "生成岗位专属简历" else datetime.fromisoformat(match.created_at)
                event(
                    db,
                    app,
                    action,
                    f"主简历 v{match.resume_version_id} · {match.company or ''} {match.job_title or ''}",
                    occurred_at=when,
                )
            else:
                raise ResumeError(422, "MATCH_LINK", "请保留关联的匹配记录。")
        if previous != app.status and (key or app.status != "待准备"):
            event(db, app, "状态变更", f"{previous or '待准备'} → {app.status}")
        return ApplicationOut.model_validate(app)


@router.post("/applications", status_code=201)
def create_application(body: SaveApplication, store: Store) -> ApplicationOut:
    return save_application(store, body)


@router.put("/applications/{key}")
def update_application(key: str, body: SaveApplication, store: Store) -> ApplicationOut:
    return save_application(store, body, key)


@router.delete("/applications/{key}")
def delete_application(key: str, store: Store):
    with database_operation(), store.open_session() as db, db.begin():
        db.delete(require(db, Application, key))
    return {"ok": True}


@router.get("/applications/{key}/events")
def timeline(key: str, store: Store) -> list[EventOut]:
    with database_operation(), store.open_session() as db:
        require(db, Application, key)
        return list(
            db.scalars(
                select(ApplicationEvent)
                .where(ApplicationEvent.application_id == key)
                .order_by(ApplicationEvent.occurred_at.desc(), ApplicationEvent.created_at.desc())
            )
        )


@router.post("/applications/{key}/events")
def add_event(key: str, body: EventInput, store: Store) -> EventOut:
    with database_operation(), store.open_session() as db, db.begin():
        app = require(db, Application, key)
        from career.records import InterviewRecord, InterviewAttachment

        if body.record_id:
            record = require(db, InterviewRecord, body.record_id)
            if record.application_id not in (None, key):
                raise ResumeError(409, "EVENT_RECORD", "这份资料已关联其他投递。")
        if body.file_id and (
            not body.record_id or require(db, InterviewAttachment, body.file_id).record_id != body.record_id
        ):
            raise ResumeError(422, "EVENT_FILE", "附件不属于该面试记录。")
        row = event(db, app, body.name, body.description, body.source, body.occurred_at)
        row.record_id, row.file_id = body.record_id, body.file_id
        return EventOut.model_validate(row)


class EventConfirmation(Input):
    occurred_at: AwareDatetime


@router.post("/events/{key}/confirm")
def confirm_event(key: str, store: Store, body: EventConfirmation | None = None) -> EventOut:
    with database_operation(), store.open_session() as db, db.begin():
        row = require(db, ApplicationEvent, key)
        if body:
            row.occurred_at = body.occurred_at.astimezone(UTC).isoformat()
        elif not row.confirmed and row.record_id:
            raise ResumeError(422, "EVENT_DATE_REQUIRED", "请确认实际面试时间。")
        row.confirmed = True
        require(db, Application, row.application_id).updated_at = now()
        return EventOut.model_validate(row)


@router.delete("/events/{key}")
def delete_event(key: str, store: Store):
    with database_operation(), store.open_session() as db, db.begin():
        row = require(db, ApplicationEvent, key)
        require(db, Application, row.application_id).updated_at = now()
        db.delete(row)
    return {"ok": True}
