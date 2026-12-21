"""One durable LangGraph transition per submitted text turn, with optimistic concurrency."""

from datetime import datetime, UTC, timedelta
from random import SystemRandom
from typing import Literal, Protocol, TypedDict
from langgraph.graph import StateGraph, START, END
from pydantic import Field
from sqlalchemy import JSON, ForeignKey, UniqueConstraint, select
from sqlalchemy.orm import Mapped, mapped_column
from career.applications import Input, Store, require, now
from resume.errors import ResumeError
from resume.profile_store import Base
from . import core
from .bank import InterviewPreparation, bank
from .chat import retrieve
from .core import Row, Id, Level, Language, Kind, Text, Output, Done, transaction, router


class MockInterviewSession(Row, Base):
    __tablename__ = "mock_interview_sessions"
    prep_id: Mapped[str] = mapped_column(
        ForeignKey("interview_preparations.id", ondelete="CASCADE"), index=True
    )
    mode: Mapped[str]
    round_name: Mapped[str]
    kind: Mapped[str]
    language: Mapped[str]
    difficulty: Mapped[str]
    deadline: Mapped[str | None]
    status: Mapped[str]
    queue: Mapped[list] = mapped_column(JSON)
    cursor: Mapped[int] = mapped_column(default=0)
    step: Mapped[int] = mapped_column(default=0)
    current: Mapped[str]
    followup: Mapped[bool] = mapped_column(default=False)


class MockInterviewTurn(Row, Base):
    __tablename__ = "mock_interview_turns"
    __table_args__ = (UniqueConstraint("session_id", "step"),)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("mock_interview_sessions.id", ondelete="CASCADE"), index=True
    )
    step: Mapped[int]
    question_id: Mapped[str]
    question: Mapped[str]
    text: Mapped[str]
    feedback: Mapped[str]
    followup: Mapped[bool]


class Start(Input):
    mode: Literal["完整模拟", "自由练习"] = "完整模拟"
    question_id: Id | None = None
    round_name: str = Field("初面", min_length=1, max_length=60)
    kind: Kind | None = None
    difficulty: Level | None = None
    language: Language | None = None
    minutes: int = Field(15, ge=1, le=120)
    count: int = Field(5, ge=1, le=10)


class Turn(Output):
    step: int
    question_id: Id
    question: str
    text: Text
    feedback: str
    followup: bool


class Session(Output):
    id: Id
    mode: Literal["完整模拟", "自由练习"]
    kind: Kind
    language: Language
    difficulty: Level
    round_name: str
    status: Literal["进行中", "待复盘", "已完成"]
    deadline: str | None
    step: int
    cursor: int
    total: int
    created_at: str
    current: str
    followup: bool


class Interview(Session):
    turns: list[Turn]


class Submit(Input):
    step: int = Field(ge=0, le=20)
    text: Text


class InputProvider(Protocol):
    def read(self, answer: Submit) -> str: ...


class TextProvider:
    def read(self, answer: Submit) -> str:
        return answer.text


provider: InputProvider = TextProvider()


def expired(m):
    return bool(m.deadline and now() >= m.deadline)


def summary(m):
    status = "待复盘" if m.status == "进行中" and expired(m) else m.status
    return Session(
        **{k: getattr(m, k) for k in Session.model_fields if k not in ("status", "current", "total")},
        status=status,
        current=m.current if status == "进行中" else "",
        total=len(m.queue),
    )


def turns(db, key):
    return [
        Turn.model_validate(t)
        for t in db.scalars(
            select(MockInterviewTurn).filter_by(session_id=key).order_by(MockInterviewTurn.step)
        )
    ]


def view(db, m):
    info = summary(m)
    items = turns(db, m.id)
    if info.status == "进行中" and m.mode == "完整模拟":
        for item in items:
            item.feedback = ""
    return Interview(**info.model_dump(), turns=items)


class Reword(Input):
    questions: list[Text] = Field(min_length=1, max_length=10)


@router.post("/plans/{key}/mocks", status_code=201)
def start(key: Id, body: Start, store: Store) -> Interview:
    with transaction(store) as db:
        p = require(db, InterviewPreparation, key)
        questions = bank(db, key)
        kind = body.kind or p.kind
        language = body.language or p.language
        difficulty = body.difficulty or p.difficulty
        if body.mode == "自由练习":
            questions = [q for q in questions if q.id == body.question_id]
            if not questions:
                raise ResumeError(422, "COACH_PICK", "请选择本题库中的题目。")
        else:
            SystemRandom().shuffle(questions)
            if kind != "综合面试":
                questions.sort(key=lambda q: q.category != kind)
        queue = [dict(id=q.id, text=q.text) for q in questions[: body.count]]
        adapt = body.mode == "完整模拟" and (
            language != p.language
            or difficulty != p.difficulty
            or kind != p.kind
            or body.round_name != "初面"
        )
        data = retrieve(p, questions, kind)
        data.update(
            kind=kind,
            language=language,
            difficulty=difficulty,
            round_name=body.round_name,
            original=[q["text"] for q in queue],
        )
    if adapt:
        try:
            raw = core.ask(
                "adapt",
                '将 original 中的问题按顺序改为指定面试轮次、类型、难度和语言的问法。只提问，不暗示答案，不编造经历。返回 {"questions":["问题"]}，数量不变。',
                data,
            )
            texts = Reword.model_validate(raw).questions
            if len(set(texts)) != len(queue) or len(texts) != len(queue):
                raise ValueError
            for q, text in zip(queue, texts):
                q["text"] = core.safe(text)
        except Exception:
            raise ResumeError(502, "COACH_ADAPT", "无法按本轮要求生成问题，请重试。") from None
    with transaction(store, True) as db:
        require(db, InterviewPreparation, key)
        m = MockInterviewSession(
            prep_id=key,
            mode=body.mode,
            round_name=body.round_name,
            kind=kind,
            language=language,
            difficulty=difficulty,
            deadline=(datetime.now(UTC) + timedelta(minutes=body.minutes)).isoformat()
            if body.mode == "完整模拟"
            else None,
            queue=queue,
            current=queue[0]["text"],
            status="进行中",
        )
        db.add(m)
        db.flush()
        return view(db, m)


@router.get("/plans/{key}/mocks")
def sessions(key: Id, store: Store) -> list[Session]:
    with transaction(store) as db:
        return [
            summary(m)
            for m in db.scalars(
                select(MockInterviewSession)
                .filter_by(prep_id=key)
                .order_by(MockInterviewSession.updated_at.desc())
            )
        ]


@router.get("/mocks/{key}")
def resume(key: Id, store: Store) -> Interview:
    with transaction(store) as db:
        return view(db, require(db, MockInterviewSession, key))


@router.delete("/mocks/{key}")
def remove(key: Id, store: Store) -> Done:
    with transaction(store, True) as db:
        db.delete(require(db, MockInterviewSession, key))
    return Done()


class Evaluation(Input):
    feedback: Text
    quote: str = ""
    followup: str = Field("", max_length=800)


class State(TypedDict, total=False):
    context: dict
    more: bool
    evaluation: Evaluation
    next_question: str


def analyze(state):
    raw = core.ask(
        "turn",
        """围绕用户刚回答的内容给出具体简短练习建议，不提供参考答案。若可追问且有值得深挖的细节，quote 逐字摘录本轮回答中的短语，followup 必须包含该短语并追问具体行动或依据；否则都为空串。只返回 {"feedback":"反馈","quote":"原话","followup":"追问"}。""",
        dict(**state["context"], allow_followup=state["more"]),
    )
    evaluation = Evaluation.model_validate(raw)
    core.safe(evaluation.feedback)
    return {"evaluation": evaluation}


def advance(state):
    e = state["evaluation"]
    quote = e.quote.strip()
    if state["more"] and len(quote) >= 2 and quote in state["context"]["answer"] and quote in e.followup:
        return {"next_question": core.safe(e.followup)}
    return {"next_question": ""}


builder = StateGraph(State)
builder.add_node("evaluate", analyze)
builder.add_node("advance", advance)
builder.add_edge(START, "evaluate")
builder.add_edge("evaluate", "advance")
builder.add_edge("advance", END)
graph = builder.compile()


@router.post("/mocks/{key}/turns")
def submit(key: Id, body: Submit, store: Store) -> Interview:
    text = provider.read(body)
    with transaction(store) as db:
        m = require(db, MockInterviewSession, key)
        if m.step != body.step or m.status != "进行中":
            core.stale()
        if expired(m):
            raise ResumeError(409, "COACH_TIMEOUT", "本轮时间已到，未提交本次回答。请查看已保存的记录。")
        p = require(db, InterviewPreparation, m.prep_id)
        data = retrieve(p, bank(db, p.id), m.current + " " + text)
        data.update(
            kind=m.kind,
            language=m.language,
            difficulty=m.difficulty,
            round_name=m.round_name,
            question=m.current,
            answer=text,
        )
        more = m.mode == "完整模拟" and not m.followup and m.cursor + 1 < len(m.queue)
    result = core.invoke(graph, {"context": data, "more": more})
    with transaction(store, True) as db:
        m = require(db, MockInterviewSession, key)
        if m.step != body.step or m.status != "进行中":
            core.stale()
        db.add(
            MockInterviewTurn(
                session_id=m.id,
                question_id=m.queue[m.cursor]["id"],
                question=m.current,
                followup=m.followup,
                step=m.step,
                text=text,
                feedback=result["evaluation"].feedback,
            )
        )
        m.step += 1
        m.followup = bool(result["next_question"])
        if not m.followup:
            m.cursor += 1
        if m.cursor >= len(m.queue) or expired(m):
            m.status = "已完成" if m.mode == "自由练习" else "待复盘"
            m.current = ""
        else:
            m.current = result["next_question"] or m.queue[m.cursor]["text"]
        m.updated_at = now()
        db.flush()
        return view(db, m)


@router.post("/mocks/{key}/finish")
def finish(key: Id, store: Store) -> Interview:
    with transaction(store, True) as db:
        m = require(db, MockInterviewSession, key)
        if m.status == "进行中":
            m.status = "待复盘"
            m.current = ""
            db.flush()
        return view(db, m)
