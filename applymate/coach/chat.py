"""Short conversational window with lexical retrieval over a preparation snapshot."""

import json
import re
from time import monotonic
from fastapi import Request
from fastapi.responses import StreamingResponse
from openai import APITimeoutError
from config import create_model_client, load_settings
from typing import Literal
from sqlalchemy import ForeignKey, select
from sqlalchemy.orm import Mapped, mapped_column
from career.applications import Input, Store, require, now
from resume.errors import ResumeError
from resume.profile_store import Base
from . import core
from .bank import InterviewPreparation, bank
from .core import Id, Text, Output, Row, Done, router, transaction


class InterviewChatSession(Row, Base):
    __tablename__ = "interview_chat_sessions"
    prep_id: Mapped[str] = mapped_column(
        ForeignKey("interview_preparations.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(default="新对话")


class InterviewChatMessage(Row, Base):
    __tablename__ = "interview_chat_messages"
    chat_id: Mapped[str] = mapped_column(
        ForeignKey("interview_chat_sessions.id", ondelete="CASCADE"), index=True
    )
    role: Mapped[str]
    text: Mapped[str]
    saved: Mapped[bool] = mapped_column(default=False)
    edited: Mapped[bool] = mapped_column(default=False)
    current: Mapped[bool] = mapped_column(default=True)


class Chat(Output):
    id: Id
    title: str
    updated_at: str


class Message(Output):
    id: Id
    chat_id: Id
    role: Literal["user", "assistant"]
    text: Text
    saved: bool
    edited: bool
    created_at: str


class Conversation(Chat):
    messages: list[Message]


class Send(Input):
    text: Text
    updated_at: str


class Mark(Input):
    text: Text
    saved: bool


def read(db, chat):
    rows = db.scalars(
        select(InterviewChatMessage)
        .filter_by(chat_id=chat.id, current=True)
        .order_by(InterviewChatMessage.created_at)
    )
    return Conversation(**Chat.model_validate(chat).model_dump(), messages=list(rows))


@router.get("/plans/{key}/chats")
def chats(key: Id, store: Store) -> list[Chat]:
    with transaction(store) as db:
        return [
            Chat.model_validate(c)
            for c in db.scalars(
                select(InterviewChatSession)
                .filter_by(prep_id=key)
                .order_by(InterviewChatSession.updated_at.desc())
            )
        ]


@router.get("/plans/{key}/notes")
def notes(key: Id, store: Store) -> list[Message]:
    with transaction(store) as db:
        rows = db.scalars(
            select(InterviewChatMessage)
            .join(InterviewChatSession)
            .where(InterviewChatSession.prep_id == key, InterviewChatMessage.saved)
            .order_by(InterviewChatMessage.updated_at.desc())
        )
        return [Message.model_validate(r) for r in rows]


@router.post("/plans/{key}/chats", status_code=201)
def create(key: Id, store: Store) -> Conversation:
    with transaction(store, True) as db:
        require(db, InterviewPreparation, key)
        chat = InterviewChatSession(prep_id=key)
        db.add(chat)
        db.flush()
        return read(db, chat)


@router.get("/chats/{key}")
def view(key: Id, store: Store) -> Conversation:
    with transaction(store) as db:
        return read(db, require(db, InterviewChatSession, key))


@router.delete("/chats/{key}")
def remove(key: Id, store: Store) -> Done:
    with transaction(store, True) as db:
        db.delete(require(db, InterviewChatSession, key))
    return Done()


@router.put("/messages/{key}")
def mark(key: Id, body: Mark, store: Store) -> Message:
    with transaction(store, True) as db:
        message = require(db, InterviewChatMessage, key)
        if message.role != "assistant":
            raise ResumeError(422, "COACH_EDIT", "只能修改助手的回答。")
        message.edited = message.edited or message.text != body.text
        message.saved = body.saved
        message.text = body.text
        require(db, InterviewChatSession, message.chat_id).updated_at = now()
        return Message.model_validate(message)


def tokens(value):
    text = value.lower()
    return set(re.findall(r"(?=([\u4e00-\u9fff]{2}))", text)) | set(re.findall("[a-z0-9+#]+", text))


def retrieve(p, questions, query, previous=""):
    words = tokens(query)
    prior = tokens(previous)

    def score(text):
        terms = tokens(text)
        return 4 * len(words & terms) + len(prior & terms)

    def top(values, n, *, relevant=False):
        ranked = [(score(str(x)), x) for x in values]
        ranked.sort(key=lambda item: item[0], reverse=True)
        return [x for weight, x in ranked[:n] if weight or not relevant]

    # ORM __repr__ contains no question text. Rank on the question, not its memory address.
    ranked = sorted(questions, key=lambda q: score(q.text), reverse=True)
    selected = [q for q in ranked[:3] if score(q.text)] or ranked[:1]
    focus = []
    for section, term in [('projects', '项目'), ('experience', '工作|实习'), ('education', '学校|专业|学历')]:
        if re.search(term, query):
            focus.append(section + '[')
    facts = sorted(p.facts, key=lambda k: (score(p.facts[k]), k.startswith(tuple(focus))), reverse=True)
    # When a project name matches, include its own responsibilities and results before unrelated facts.
    related = []
    for k in facts[:2]:
        if '[' in k and (score(p.facts[k]) or k.startswith(tuple(focus))):
            prefix = k.split(']')[0] + '].'
            related.extend(prefix + leaf for leaf in ('name', 'company', 'position', 'role', 'description')
                           if prefix + leaf in p.facts)
    paths = list(dict.fromkeys(facts[:2] + related + [k for q in selected for k in q.details['paths']] + facts[:8]))
    return dict(
        company=p.company,
        job_title=p.job_title,
        language=p.language,
        jd=top([p.jd[i : i + 600] for i in range(0, len(p.jd), 600)], 3),
        analysis=top(p.analysis, 4),
        resume={k: p.facts[k][:650] for k in paths[:8]},
        questions=[q.text[:450] for q in selected],
        history=top([{"source": h["source"], "excerpt": e[:400]} for h in p.history for e in h["excerpts"]], 3, relevant=not re.search("面经|复盘|历史", query)),
    )


class Reply(Input):
    text: Text


def context(store, key, stamp, text=None):
    with transaction(store) as db:
        chat = require(db, InterviewChatSession, key)
        p = require(db, InterviewPreparation, chat.prep_id)
        if chat.updated_at != stamp:
            core.stale()
        rows = db.scalars(select(InterviewChatMessage).filter_by(chat_id=key, current=True)
                          .order_by(InterviewChatMessage.created_at.desc()).limit(8))
        messages = list(reversed(list(rows)))
        if text is None:
            if len(messages) < 2 or messages[-1].role != "assistant":
                core.stale()
            query = messages[-2].text
            messages = messages[:-2]
        else:
            query = text
        data = retrieve(p, bank(db, p.id), query, " ".join(m.text[:300] for m in messages[-2:]))
        data.update(
            recent=[{"role": m.role, "text": m.text[:1000]} for m in messages[-6:]],
            query=query,
            regenerate=text is None,
        )
    return data


def respond(store, key, stamp, text=None, *, stream=False):
    data = context(store, key, stamp, text)
    if stream:
        return StreamingResponse(events(store, key, stamp, data), media_type="application/x-ndjson",
                                 headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})
    try:
        obj = core.ask(
            "chat",
            """回答 query，结合目标岗位、真实资料和 recent 上下文。引用具体经历，区分已知和建议，允许用户要求翻译。若 regenerate 为真换一种角度。不要假装看过未提供的资料。返回 {"text":"回答正文"}。""",
            data,
        )
        reply = core.safe(Reply.model_validate(obj).text)
    except Exception:
        raise ResumeError(502, "COACH_CHAT", "问答暂时不可用，请重试。") from None
    return commit_reply(store, key, stamp, data, reply)


def commit_reply(store, key, stamp, data, reply):
    with transaction(store, True) as db:
        chat = require(db, InterviewChatSession, key)
        if chat.updated_at != stamp:
            core.stale()
        query = data["query"]
        if data["regenerate"]:
            last = db.scalar(select(InterviewChatMessage).filter_by(chat_id=key, current=True)
                             .order_by(InterviewChatMessage.created_at.desc()).limit(1))
            last.current = False
        else:
            if not data["recent"]:
                chat.title = query[:32]
            db.add(InterviewChatMessage(chat_id=key, role="user", text=query))
            db.flush()
        db.add(InterviewChatMessage(chat_id=key, role="assistant", text=reply))
        chat.updated_at = now()
        db.flush()
        return read(db, chat)


def stream_reply(data):
    settings = load_settings()
    prompt = core.RULES.replace("只输出合法 JSON 对象。", "只输出纯文本回答，不输出 JSON。") + (
        "\n直接回应 query，先给结论，结合岗位和最相关的经历给出可直接练习的具体表述。"
        "区分事实与建议，参考 recent 理解追问；若 regenerate 为真换个角度。允许翻译。"
        "简单问题简短回答，除非用户要求详细展开，通常不超过三段。不要复述问题或逐项罗列所有资料。"
    )
    started = monotonic()
    with create_model_client(settings, timeout=25, max_retries=0) as client:
        with client.chat.completions.create(
            model=settings["DASHSCOPE_MODEL"], stream=True, max_tokens=2200,
            extra_body={"enable_thinking": False},
            messages=[{"role": "system", "content": prompt},
                      {"role": "user", "content": json.dumps({"coach": "chat", **data}, ensure_ascii=False)}],
        ) as response:
            for chunk in response:
                if monotonic() - started > 75:
                    raise TimeoutError
                if not chunk.choices:
                    continue
                choice = chunk.choices[0]
                if choice.delta.content:
                    yield choice.delta.content
                if choice.finish_reason == "stop":
                    return
                if choice.finish_reason:
                    break
    raise ValueError("incomplete response")


def events(store, key, stamp, data):
    def line(**packet):
        return json.dumps(packet, ensure_ascii=False) + "\n"

    yield line(type="ready")
    try:
        answer = ""
        for part in stream_reply(data):
            answer = core.safe(answer + part)
            if len(answer) > 6000:
                raise ValueError
            yield line(type="delta", text=part)
        reply = Reply(text=answer.strip()).text
        conversation = commit_reply(store, key, stamp, data, reply)
        yield line(type="done", conversation=conversation.model_dump())
    except ResumeError as exc:
        yield line(type="error", message=exc.message)
    except (APITimeoutError, TimeoutError):
        yield line(type="error", message="模型响应超时，原对话已保留，请重试。")
    except Exception:
        yield line(type="error", message="回答中断或未通过核对，未保存本次回复，请重试。")


class Stamp(Input):
    updated_at: str


@router.post("/chats/{key}/messages", response_model=Conversation)
def send(key: Id, body: Send, store: Store, request: Request):
    return respond(store, key, body.updated_at, body.text, stream=request.headers.get("accept") == "application/x-ndjson")


@router.post("/chats/{key}/regenerate", response_model=Conversation)
def retry(key: Id, body: Stamp, store: Store, request: Request):
    return respond(store, key, body.updated_at, stream=request.headers.get("accept") == "application/x-ndjson")
