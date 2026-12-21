from typing import Literal, TypedDict, get_args
import re
from langgraph.graph import StateGraph, START, END
from pydantic import Field, StrictBool
from sqlalchemy import JSON, ForeignKey, select
from sqlalchemy.orm import Mapped, mapped_column
from career.applications import Application, Input, Store, Title, require, now
from career.flow import application_jd
from career.records import InterviewRecord
from matching.store import MatchSession, MatchStore
from matching.composition import compose
from matching.workflow import generate_report
from resume.profile_store import Base, MasterResume, ResumeVersion
from resume.profile_store import ResumeStore
from resume.errors import ResumeError
from . import core, answers
from .core import Category, Kind, Level, Language, Id, Text, Output, Row, Done, router, transaction


class InterviewPreparation(Row, Base):
    __tablename__ = "interview_preparations"
    application_id: Mapped[str | None] = mapped_column(
        ForeignKey("applications.id", ondelete="SET NULL"), index=True
    )
    resume_version_id: Mapped[int | None] = mapped_column(ForeignKey("resume_versions.id"))
    match_id: Mapped[str | None] = mapped_column(ForeignKey("match_sessions.id", ondelete="SET NULL"))
    company: Mapped[str]
    job_title: Mapped[str]
    kind: Mapped[str]
    difficulty: Mapped[str]
    language: Mapped[str]
    tailored: Mapped[bool]
    jd: Mapped[str]
    analysis: Mapped[list] = mapped_column(JSON)
    facts: Mapped[dict] = mapped_column(JSON)
    history: Mapped[list] = mapped_column(JSON)
    total: Mapped[int]
    mastered: Mapped[int] = mapped_column(default=0)


class InterviewQuestionBank(Row, Base):
    __tablename__ = "interview_question_bank"
    prep_id: Mapped[str] = mapped_column(
        ForeignKey("interview_preparations.id", ondelete="CASCADE"), index=True
    )
    ordinal: Mapped[int]
    text: Mapped[str]
    category: Mapped[str]
    details: Mapped[dict] = mapped_column(JSON)
    mastered: Mapped[bool] = mapped_column(default=False)


class Selection(Input):
    record_id: Id
    source: Literal["亲历面试", "公开面经", "AI 生成"]


class History(Selection):
    title: str
    excerpts: list[str]


class Setup(Input):
    application_id: Id | None = None
    match_id: Id | None = None
    company: str = Field("", max_length=300)
    job_title: str = Field("", max_length=300)
    resume_version_id: int | None = Field(None, ge=1)
    tailored: StrictBool = True
    jd: str = Field("", max_length=30000)
    kind: Kind = "综合面试"
    difficulty: Level = "进阶"
    language: Language = "中文"
    count: int = Field(5, ge=1, le=10)
    history: list[Selection] = Field(default_factory=list, max_length=5)
    history_consent: StrictBool = False


class Brief(Output):
    id: Id
    application_id: Id | None
    match_id: Id | None
    company: str
    job_title: str
    resume_version_id: int | None
    tailored: bool
    kind: Kind
    difficulty: Level
    language: Language
    total: int
    mastered: int
    created_at: str
    updated_at: str


class Proposal(Input):
    text: Text
    category: Category
    ability: Title
    reason: Text
    requirement: str = Field("", max_length=500)
    paths: list[Title] = Field(default_factory=list, max_length=6)
    history_ids: list[str] = Field(default_factory=list, max_length=5)
    priority: Literal["高", "中", "低"]
    credibility: Literal["依据较强", "有一定依据", "探索性"]
    followups: list[Text] = Field(min_length=1, max_length=4)


class Question(Proposal):
    question_id: Id
    difficulty: Level
    mastered: bool
    evidence: dict[str, str]
    source: Literal["AI 预测"] = "AI 预测"


class Requirement(Input):
    requirement: str
    status: Literal["matched", "partial", "missing"]
    path: str
    quote: str
    suggestion: str


class Detail(Brief):
    jd: str
    analysis: list[Requirement]
    history: list[History]
    warnings: list[str]
    questions: list[Question]


def question(q, prep):
    return Question(
        question_id=q.id,
        text=q.text,
        category=q.category,
        difficulty=prep.difficulty,
        mastered=q.mastered,
        evidence={k: prep.facts[k] for k in q.details["paths"]},
        **q.details,
    )


def bank(db, key):
    return list(
        db.scalars(
            select(InterviewQuestionBank).filter_by(prep_id=key).order_by(InterviewQuestionBank.ordinal)
        )
    )


def detail(db, prep):
    warnings = []
    if not prep.jd:
        warnings.append("未提供 JD，本次不分析具体岗位要求。")
    if not prep.facts:
        warnings.append("没有可用的简历经历，个人事实将标为待补充。")
    return Detail(
        **Brief.model_validate(prep).model_dump(),
        jd=prep.jd,
        analysis=prep.analysis,
        history=prep.history,
        warnings=warnings,
        questions=[question(q, prep) for q in bank(db, prep.id)],
    )


def snapshot(db, body):
    app = require(db, Application, body.application_id) if body.application_id else None
    mid = body.match_id or (app.match_id if app else None)
    match = require(db, MatchSession, mid) if mid else None
    if app and app.match_id and mid != app.match_id:
        raise ResumeError(409, "COACH_JOB", "匹配记录与投递不一致，请重新选择。")
    master = db.get(MasterResume, 1)
    version = (
        body.resume_version_id
        or (match and match.resume_version_id)
        or (app and app.resume_version_id)
        or (master and master.version_id)
    )
    tailored = bool(match and body.tailored and version == match.resume_version_id)
    jd = MatchStore._jd(db, mid) if mid else None
    text = body.jd or (jd.text if jd else "")
    if not text and app and mid == app.match_id:
        text = application_jd(db, app)
    analysis = []
    if jd and text == jd.text and version == match.resume_version_id:
        analysis = [
            i.model_dump(include={"requirement", "status", "path", "quote", "suggestion"}) for i in jd.items
        ]
    facts = {}
    if version:
        saved = require(db, ResumeVersion, version)
        resume = ResumeStore._saved(saved)
        if tailored:
            report = MatchStore._report(*MatchStore._get(db, mid), jd)
            resume = resume.model_copy(update={"profile": compose(report, resume.profile)[0]})
        for f in generate_report({"resume": resume, "results": []})["coverage"]:
            if not f.path.startswith("personal_info."):
                value = f.value if isinstance(f.value, str) else "\n".join(f.value)
                facts[f.path] = re.sub(r"\S+@\S+|(?<!\d)1[3-9]\d{9}(?!\d)", "（已隐藏）", value)
    if sum(map(len, facts.values())) > 60000:
        raise ResumeError(422, "COACH_LENGTH", "简历正文超过六万字，请选择精简版本。")
    if body.history and not body.history_consent:
        raise ResumeError(403, "COACH_HISTORY", "请明确授权使用选中的面试资料。")
    history = []
    for choice in body.history:
        row = require(db, InterviewRecord, choice.record_id)
        if not row.reviewed or row.status != "已入库":
            raise ResumeError(409, "COACH_HISTORY", "仅可选用已确认入库的资料。")
        review = row.reviewed
        excerpts = [q["text"][:300] for q in review.get("questions", [])[:8]]
        excerpts.extend(review[k][:500] for k in ("experience", "reflection") if review.get(k))
        history.append(History(**choice.model_dump(), title=row.title, excerpts=excerpts).model_dump())
    target = app or match
    return InterviewPreparation(
        application_id=body.application_id,
        match_id=mid,
        resume_version_id=version,
        company=(app.company if app else body.company or (target and target.company)) or "",
        job_title=(app.job_title if app else body.job_title or (target and target.job_title)) or "通用练习",
        tailored=tailored,
        kind=body.kind,
        difficulty=body.difficulty,
        language=body.language,
        jd=text,
        analysis=analysis,
        facts=facts,
        history=history,
        total=body.count,
    )


def context(p):
    return dict(
        company=p.company,
        job_title=p.job_title,
        kind=p.kind,
        difficulty=p.difficulty,
        language=p.language,
        jd=p.jd,
        analysis=p.analysis,
        resume=p.facts,
        history=p.history,
    )


PROMPT = (
    """按 count 生成恰好相应数量的不重复预测题，结合具体岗位职责和简历项目提出切实可练的问题，每题含答案不超过450字，题干只问一件事，不预设不存在的经验。综合面试时多样化，指定类型时每题必须同类。分类只能是："""
    + "、".join(get_args(Category))
    + """。
输出 {"questions":[{"text":"题干","category":"简历深挖","ability":"考察能力","reason":"为何针对该岗位提问","requirement":"JD中一段连续原文，缺失用空串","paths":["简历中相关的真实键名"],"history_ids":[],"priority":"高","credibility":"依据较强","followups":["一个具体追问"]}]}。有JD时每题引用原文。若有简历，题库必须引用相关简历键，不相关的题用空数组。history_ids 仅填实际参考的 record_id。priority 只能高、中、低；credibility 只能依据较强、有一定依据、探索性，不用百分比。"""
)


class State(TypedDict, total=False):
    prep: InterviewPreparation
    raw: dict
    questions: list[Proposal]
    drafts: list[answers.Answer]


def predict(state):
    p = state["prep"]
    return {"raw": core.ask("bank", PROMPT + answers.ANSWER_RULE, dict(**context(p), count=p.total))}


def verify(state):
    p = state["prep"]
    items = [
        Proposal.model_validate({k: x for k, x in v.items() if k != "draft"})
        for v in state["raw"]["questions"]
    ]
    if len(items) != p.total or len({q.text.casefold() for q in items}) != p.total:
        raise ValueError
    if p.facts and not any(q.paths for q in items):
        raise ValueError
    for q in items:
        core.safe(" ".join([q.text, q.reason, q.ability, *q.followups]))
        if re.search(r"(?:概率|可能性|可信度|命中率|预测)[^。]{0,10}\d+[%％]", q.reason):
            raise ValueError
        if p.kind != "综合面试" and q.category != p.kind:
            raise ValueError
        if q.requirement not in p.jd or (p.jd and not q.requirement):
            raise ValueError
        if not set(q.paths) <= p.facts.keys() or not set(q.history_ids) <= {
            h["record_id"] for h in p.history
        }:
            raise ValueError
        if not (q.paths or q.requirement or q.history_ids):
            q.credibility = "探索性"
    drafts = [
        answers.grounded(
            answers.Answer.model_validate(v["draft"]), {path: p.facts[path] for path in q.paths}, p.language
        )
        for q, v in zip(items, state["raw"]["questions"])
    ]
    return {"questions": items, "drafts": drafts}


builder = StateGraph(State)
builder.add_node("predict", predict)
builder.add_node("verify", verify)
builder.add_edge(START, "predict")
builder.add_edge("predict", "verify")
builder.add_edge("verify", END)
graph = builder.compile()


@router.post("/plans", status_code=201)
def create(body: Setup, store: Store) -> Detail:
    with transaction(store) as db:
        prep = snapshot(db, body)
    state = core.invoke(graph, {"prep": prep})
    with transaction(store, True) as db:
        db.add(prep)
        db.flush()
        for i, q in enumerate(state["questions"]):
            item = InterviewQuestionBank(
                prep_id=prep.id,
                ordinal=i,
                text=q.text,
                category=q.category,
                details=q.model_dump(exclude={"text", "category"}),
            )
            db.add(item)
            db.flush()
            answers.append(db, item, prep, state["drafts"][i], 1, "AI 生成")
        db.flush()
        return detail(db, prep)


@router.get("/plans")
def plans(store: Store) -> list[Brief]:
    with transaction(store) as db:
        return [
            Brief.model_validate(p)
            for p in db.scalars(
                select(InterviewPreparation).order_by(InterviewPreparation.updated_at.desc())
            )
        ]


@router.get("/plans/{key}")
def view(key: Id, store: Store) -> Detail:
    with transaction(store) as db:
        return detail(db, require(db, InterviewPreparation, key))


@router.delete("/plans/{key}")
def delete(key: Id, store: Store) -> Done:
    with transaction(store, True) as db:
        db.delete(require(db, InterviewPreparation, key))
    return Done()


class Mastery(Input):
    mastered: StrictBool


@router.put("/questions/{key}/mastery")
def mastery(key: Id, body: Mastery, store: Store) -> Detail:
    with transaction(store, True) as db:
        q = require(db, InterviewQuestionBank, key)
        p = require(db, InterviewPreparation, q.prep_id)
        p.mastered += int(body.mastered) - int(q.mastered)
        q.mastered = body.mastered
        p.updated_at = now()
        return detail(db, p)
