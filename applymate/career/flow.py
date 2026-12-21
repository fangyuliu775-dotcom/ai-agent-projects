"""Explicit user actions connecting saved matches, applications and interview records."""

from datetime import UTC, datetime
from typing import Literal
from unicodedata import normalize

from pydantic import AwareDatetime, Field
from sqlalchemy import select

from career.applications import (
    Application,
    ApplicationEvent,
    ApplicationOut,
    EventOut,
    Input,
    Store,
    Title,
    database_operation,
    event,
    now,
    require,
    router,
)
from matching.store import MatchJD, MatchSession
from resume.errors import ResumeError


def identity(company, title):
    return tuple(
        "".join(normalize("NFKC", s or "").casefold().split()) for s in (company, title)
    )


class Submission(Input):
    match_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    company: Title
    job_title: Title
    application_id: str | None = None
    new_application: bool = False
    exported_at: AwareDatetime | None = None


def update_status(db, app, status):
    if app.status != status:
        previous, app.status = app.status, status
        event(db, app, "状态变更", f"{previous} → {status}")


@router.post("/applications/submit")
def submit(body: Submission, store: Store) -> ApplicationOut:
    pair = identity(body.company, body.job_title)
    if any(
        x
        in (
            "",
            "无法识别",
            "未识别",
            "公司未识别",
            "岗位未识别",
            "未知",
            "未知公司",
            "未知岗位",
        )
        for x in pair
    ):
        raise ResumeError(422, "JOB_REQUIRED", "请补全公司和岗位名称。")
    with database_operation(), store.open_session() as db, db.begin():
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        match = require(db, MatchSession, body.match_id)
        if match.status == "cancelled":
            raise ResumeError(
                409, "MATCH_CANCELLED", "这次匹配已取消，请选择有效的简历。"
            )
        if any(
            a and a != b for a, b in zip(identity(match.company, match.job_title), pair)
        ):
            raise ResumeError(
                409, "JOB_CHANGED", "岗位名称与匹配记录不一致，请重新打开。"
            )
        linked = list(db.scalars(select(Application).filter_by(match_id=match.id)))
        same = [
            j
            for j in db.scalars(select(Application))
            if identity(j.company, j.job_title) == pair
        ]
        candidates = linked or same
        if body.application_id:
            app = require(db, Application, body.application_id)
            if app not in candidates or body.new_application:
                raise ResumeError(
                    409, "JOB_CONFLICT", "不能关联其他公司的投递或不同的岗位。"
                )
        elif len(linked) == 1:
            app = linked[0]
        elif body.new_application and not linked:
            app = None
        elif len(candidates) > 1 or (
            same and (same[0].match_id or same[0].status not in ("待准备", "准备中"))
        ):
            raise ResumeError(
                409, "JOB_CONFLICT", "存在同名投递，请选择对应记录或新建一条。"
            )
        else:
            app = next(iter(same), None)
        match.company, match.job_title = body.company, body.job_title
        if app is None:
            app = Application(
                company=body.company,
                job_title=body.job_title,
                url=match.page_url,
                location="",
                channel="招聘官网",
                status="待准备",
                created_at=now(),
                updated_at=now(),
            )
            db.add(app)
            db.flush()
            event(
                db,
                app,
                "发现岗位",
                app.url,
                occurred_at=datetime.fromisoformat(match.scan_at),
            )
        events = set(
            db.scalars(
                select(ApplicationEvent.name).filter_by(
                    application_id=app.id, confirmed=True
                )
            )
        )
        if app.match_id == match.id and "完成网申" in events:
            return ApplicationOut.model_validate(app)
        if app.status in ("已撤回", "未通过", "已获得 Offer"):
            raise ResumeError(409, "JOB_CLOSED", "该投递已结束，请单独新建投递。")
        if match.page_url:
            app.url = match.page_url
        app.channel = app.channel or "招聘官网"
        app.match_id, app.resume_version_id = match.id, match.resume_version_id
        when = datetime.fromisoformat(match.created_at)
        if match.page_url and "完成表单匹配" not in events:
            event(db, app, "完成表单匹配", occurred_at=when)
        if db.get(MatchJD, match.id) and "分析 JD" not in events:
            event(db, app, "分析 JD", "已关联面试教练", occurred_at=when)
        if body.exported_at and "生成岗位专属简历" not in events:
            event(
                db,
                app,
                "生成岗位专属简历",
                f"主简历 v{match.resume_version_id}",
                occurred_at=body.exported_at,
            )
        if app.status in ("待准备", "准备中"):
            update_status(db, app, "已投递")
        if "完成网申" not in events:
            event(
                db, app, "完成网申", f"{app.company} · {app.job_title}", source="manual"
            )
        return ApplicationOut.model_validate(app)


class JobDescription(Input):
    jd: str


def application_jd(db, app):
    match = db.get(MatchJD, app.match_id) if app.match_id else None
    if match:
        return match.text
    return (
        db.scalar(
            select(ApplicationEvent.description)
            .filter_by(application_id=app.id, name="保存岗位 JD", confirmed=True)
            .order_by(ApplicationEvent.occurred_at.desc())
        )
        or ""
    )


@router.get("/applications/{key}/jd")
def description(key: str, store: Store) -> JobDescription:
    with database_operation(), store.open_session() as db:
        return JobDescription(jd=application_jd(db, require(db, Application, key)))


class Round(Input):
    round_name: str = Field(min_length=1, max_length=50)
    stage: Literal["预约", "参加"]
    occurred_at: AwareDatetime
    method: str = Field(default="", max_length=100)
    note: str = Field(default="", max_length=1000)


@router.post("/applications/{key}/rounds")
def record_round(key: str, body: Round, store: Store) -> EventOut:
    when = body.occurred_at.astimezone(UTC)
    if body.stage == "参加" and when > datetime.now(UTC):
        raise ResumeError(422, "FUTURE_INTERVIEW", "尚未参加的面试请先选择预约。")
    with database_operation(), store.open_session() as db, db.begin():
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        app = require(db, Application, key)
        name = body.stage + body.round_name
        prior = db.scalar(
            select(ApplicationEvent).filter_by(
                application_id=key,
                name=name,
                occurred_at=when.isoformat(),
                confirmed=True,
            )
        )
        if prior:
            return EventOut.model_validate(prior)
        if app.status in ("已撤回", "未通过", "已获得 Offer"):
            raise ResumeError(409, "JOB_CLOSED", "该投递已结束，请先确认当前投递状态。")
        update_status(db, app, "面试中" if body.stage == "预约" else "等待反馈")
        description = "\n".join(
            filter(None, [f"面试方式：{body.method}" if body.method else "", body.note])
        )
        row = event(db, app, name, description, "manual", when)
        return EventOut.model_validate(row)
