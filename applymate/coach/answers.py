"""Versioned practice drafts. Evidence points to the frozen preparation, never the live master."""

import re
from typing import Literal
from pydantic import Field
from sqlalchemy import ForeignKey, JSON, UniqueConstraint, select
from sqlalchemy.orm import Mapped, mapped_column
from career.applications import Store, Input, require, now
from resume.profile_store import Base
from .core import Id, Text, Output, Row, router, transaction
from . import core


class InterviewAnswerDraft(Row, Base):
    __tablename__ = "interview_answer_drafts"
    __table_args__ = (UniqueConstraint("question_id", "version"),)
    question_id: Mapped[str] = mapped_column(
        ForeignKey("interview_question_bank.id", ondelete="CASCADE"), index=True
    )
    version: Mapped[int]
    origin: Mapped[str]
    approach: Mapped[str]
    answer: Mapped[str]
    advice: Mapped[str]
    evidence: Mapped[dict] = mapped_column(JSON)


class Answer(Input):
    approach: Text
    answer: Text
    advice: Text


class SavedAnswer(Answer, Output):
    version: int
    question_id: Id
    origin: Literal["AI 生成", "用户编辑"]
    evidence: dict[str, str]
    created_at: str


class Edit(Answer):
    version: int = Field(ge=1)


ANSWER_RULE = """每道题还要写一份 draft 对象：{"approach":"回答思路","answer":"可以直接练习的第一人称回答","advice":"具体优化建议"}。行为题优先用背景、任务、行动、结果；技术题讲概念、思路、实践、结果；案例讲拆解、框架、假设、方案与指标。
严格分开真实经历和假设。answer 中提及做过的事实只能以 {{字段路径}} 占位引用 paths 中的值，例如“我想用 {{projects[0].name}} 举例。{{projects[0].description}}”。不要把字段路径改成实际值。其它内容仅写原理、反思或未来做法，不写过去经历。无法证实的行动、结果或指标写【待补充：具体细节】，绝不可代填。英文时用英文讲解练习内容，原始引用不翻译。"""


def grounded(draft, evidence, language):
    # Only expand local values, never a proposed quote. Discard unsupported retrospective assertions.
    base = draft.answer
    refs = re.findall(r"\{\{([^{}]+)\}\}", base)
    remaining = re.sub(r"\{\{[^{}]+\}\}", "", base)
    unsupported = re.search(
        r"\d+(?:\.\d+)?\s*[%％万亿倍]|(?:提升|降低|增长|节约|节省|达到|减少|提高|下降)了?\s*\d+"
        r"|(?:我|本人)(?:们)?(?:曾|在[^。\n]{0,50}(?:担任|实习|工作|任职|就职|做过)|参与|主导|负责|完成|带领|开发|实现|掌握|熟练|精通|拥有|获得|通过了|擅长|使用了|运用了)"
        r"|(?:主导|参与|带领|负责|实现|取得|获得|完成|开发|搭建|上线)了|(?:曾在|曾任|曾经|熟练掌握|我的做法是)"
        r"|\b(?:i|we) (?:built|led|managed|worked|developed|achieved|implemented|have|was|were|used|delivered|increased|improved|reduced|created|interned)\b",
        remaining,
        re.I,
    )
    if not set(refs) <= evidence.keys() or unsupported or (evidence and not refs):
        base = (
            "【待补充：请核实个人行动与结果后作答】" if language == "中文" else "【待补充：个人行动与结果】"
        )
        if evidence:
            base = (
                ("My example: " if language == "英文" else "我想用这段经历来说明：")
                + "；".join(evidence.values())[:2200]
                + "。\n"
                + base
            )
    else:
        base = re.sub(r"\{\{([^{}]+)\}\}", lambda m: evidence[m[1]], base)
    if not evidence and "待补充" not in base:
        base += "\n【待补充：个人案例与实际结果】"
    return Answer(
        approach=core.safe(draft.approach), answer=core.safe(base), advice=core.safe(draft.advice)
    )


def append(db, q, p, draft, version, origin):
    row = InterviewAnswerDraft(
        question_id=q.id,
        version=version,
        origin=origin,
        evidence={k: p.facts[k] for k in q.details["paths"]},
        **draft.model_dump(),
    )
    p.updated_at = now()
    db.add(row)
    db.flush()
    return SavedAnswer.model_validate(row)


def versions(db, key):
    return list(
        db.scalars(
            select(InterviewAnswerDraft)
            .filter_by(question_id=key)
            .order_by(InterviewAnswerDraft.version.desc())
        )
    )


@router.get("/questions/{key}/answers")
def history(key: Id, store: Store) -> list[SavedAnswer]:
    from .bank import InterviewQuestionBank

    with transaction(store) as db:
        require(db, InterviewQuestionBank, key)
        return [SavedAnswer.model_validate(r) for r in versions(db, key)]


def save(store, key, draft, version, origin):
    from .bank import InterviewPreparation, InterviewQuestionBank

    with transaction(store, True) as db:
        q = require(db, InterviewQuestionBank, key)
        p = require(db, InterviewPreparation, q.prep_id)
        if versions(db, key)[0].version != version:
            core.stale()
        return append(db, q, p, draft, version + 1, origin)


@router.put("/questions/{key}/answers")
def update(key: Id, body: Edit, store: Store) -> SavedAnswer:
    return save(store, key, Answer(**body.model_dump(exclude={"version"})), body.version, "用户编辑")


@router.post("/questions/{key}/regenerate")
def regenerate(key: Id, store: Store) -> SavedAnswer:
    from .bank import InterviewPreparation, InterviewQuestionBank, question

    with transaction(store) as db:
        q = require(db, InterviewQuestionBank, key)
        p = require(db, InterviewPreparation, q.prep_id)
        item = question(q, p)
        version = versions(db, key)[0].version
        data = dict(
            company=p.company,
            job_title=p.job_title,
            language=p.language,
            question=item.text,
            category=q.category,
            jd=item.requirement,
            resume=item.evidence,
            paths=item.paths,
        )
    try:
        raw = core.ask(
            "answer", ANSWER_RULE + '\n仅返回一个 JSON 对象 {"draft":{...}}，换一种切入角度。', data
        )
        draft = grounded(Answer.model_validate(raw["draft"]), item.evidence, data["language"])
    except Exception:
        from resume.errors import ResumeError

        raise ResumeError(502, "COACH_ANSWER", "无法生成可靠的答案，请重试。") from None
    return save(store, key, draft, version, "AI 生成")
