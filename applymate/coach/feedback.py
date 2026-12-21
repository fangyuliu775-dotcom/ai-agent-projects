from typing import Literal, get_args
import re
from pydantic import Field
from sqlalchemy import ForeignKey, JSON
from sqlalchemy.orm import Mapped, mapped_column
from career.applications import Input, Store, require, now
from resume.errors import ResumeError
from resume.profile_store import Base
from . import core
from .core import Id, Text, transaction, router
from .bank import InterviewPreparation
from .mock import MockInterviewSession, summary, turns


class InterviewFeedback(Base):
    __tablename__ = "interview_feedback"
    session_id: Mapped[str] = mapped_column(
        ForeignKey("mock_interview_sessions.id", ondelete="CASCADE"), primary_key=True
    )
    report: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[str] = mapped_column(default=now)


Dimension = Literal[
    "回答完整度",
    "逻辑结构",
    "岗位相关性",
    "事实和案例支撑",
    "表达清晰度",
    "对追问的应对能力",
]


class Assessment(Input):
    dimension: Dimension
    evaluation: Text
    strength: Text
    issue: Text
    suggestion: Text
    step: int = Field(ge=0)
    quote: str = Field(max_length=500)


class Report(Input):
    summary: Text
    dimensions: list[Assessment] = Field(min_length=5, max_length=6)
    strong: list[int]
    improve: list[int]
    retry: list[int]
    knowledge: list[Text]
    next_time: Text
    compact: bool = False


PROMPT = """对本次模拟面试生成简短练习评价。不要预测招聘结果。只返回一个紧凑的 JSON 对象。summary 为总结，strong、improve、retry 分别列出较好、薄弱、重练的回答编号 step 数组（可空，从0开始）。knowledge 是需补充的知识点数组，next_time 是下次建议。scores 必须与 dimensions 按顺序一一对应，每个元素为 [评价,优点,问题,建议,回答编号]，前四项各不超过12字，最后一项为整数。最后的追问维度必须引用 followup 为真的回答。例：{"summary":"概述","strong":[],"improve":[0],"retry":[0],"knowledge":["知识点"],"next_time":"建议","scores":[["评价","优点","不足","建议",0]]}。务必写完所有维度。"""

GUIDE = [
    "说明背景、行动和最终结果。",
    "用结论、理由和例子组织回答。",
    "把做法对应到具体岗位职责。",
    "补充可核实的例子和指标口径。",
    "先用一句话归纳核心观点。",
    "直接回应追问，再解释决策依据。",
]


def expand(raw, data, items):
    # Some compatible endpoints return an array of scored comments instead
    # of the requested object. Preserve their comments and cite locally.
    if isinstance(raw, list) and raw:
        # Qwen varies its scoring scale. Only compare results within this response.
        ratings = {}
        sections = []
        for r in raw:
            name, index, score = r["dimension"], r["step"], r["score"]
            if (
                type(index) is not int
                or index < 0
                or type(score) not in (float, int)
                or not 0 <= score <= 100
            ):
                raise ValueError
            text = items[index].text
            ratings.setdefault(index, []).append(score)
            comment = core.safe(r.get("comment") or r.get("rationale") or r["feedback"])
            # Preserve the original commentary; extract only explicit clauses.
            clauses = re.split(
                r"[。；]|[，,](?=但|却|仍|缺|未|需|若|可进一步|建议)", comment
            )

            def find(pattern):
                return next((c.strip() for c in clauses if re.search(pattern, c)), "")

            sections.append(
                dict(
                    dimension=name,
                    evaluation=comment,
                    strength=next(
                        (
                            c.strip()
                            for c in clauses
                            if re.search(
                                r"清晰|简练|明确|有条理|简洁|紧扣|正确|覆盖了|具备|完整",
                                c,
                            )
                            and not re.search(r"不|未|欠|缺|无|需|若|但|过于", c)
                        ),
                        "未单独指出优点",
                    ),
                    issue=find(r"缺|不足|未|不够|停留在|过于|不完整|略短|没有|欠缺")
                    or "未单独指出问题",
                    suggestion=find(r"建议你|可进一步|若能|可以|应当|建议补充")
                    or GUIDE[list(get_args(Dimension)).index(name)],
                    step=index,
                    quote=text[:400],
                )
            )
        low = min(raw, key=lambda r: r["score"])
        high = max(raw, key=lambda r: r["score"])
        mean = sum(r["score"] for r in raw) / len(raw)
        weak = list(dict.fromkeys(r["step"] for r in raw if r["score"] < mean))
        raw = dict(
            compact=True,
            dimensions=sections,
            summary=(
                f"相对优势：{high['dimension']}。优先练习：{low['dimension']}。"
                if high["score"] > low["score"]
                else "各项评价相近，建议结合下方点评逐项复盘。"
            ),
            strong=[
                i
                for i, values in ratings.items()
                if min(values) >= mean and max(values) > mean
            ],
            improve=weak,
            retry=weak or [low["step"]],
            knowledge=[r["dimension"] for r in raw if r["score"] < mean],
            next_time=GUIDE[list(get_args(Dimension)).index(low["dimension"])],
        )
    if not isinstance(raw, dict):
        raise ValueError
    if "scores" in raw:
        scores = raw.pop("scores")
        raw["dimensions"] = []
        for name, (evaluation, strength, issue, suggestion, index) in zip(
            data["dimensions"], scores, strict=True
        ):
            if not isinstance(index, int) or index < 0:
                raise ValueError
            raw["dimensions"].append(
                dict(
                    dimension=name,
                    evaluation=evaluation,
                    strength=strength,
                    issue=issue,
                    suggestion=suggestion,
                    step=index,
                    quote=items[index].text[:400],
                )
            )
    return Report.model_validate(raw)


@router.post("/mocks/{key}/report")
def report(key: Id, store: Store) -> Report:
    with transaction(store) as db:
        m = require(db, MockInterviewSession, key)
        if prior := db.get(InterviewFeedback, key):
            return Report.model_validate(prior.report)
        items = turns(db, key)
        if summary(m).status == "进行中" or not items or m.mode != "完整模拟":
            raise ResumeError(409, "COACH_REPORT", "请至少回答一题并结束完整模拟。")
        p = require(db, InterviewPreparation, m.prep_id)
        dims = list(get_args(Dimension))
        has_followup = any(t.followup for t in items)
        data = dict(
            job_title=p.job_title,
            company=p.company,
            jd=p.jd[:3000],
            round_name=m.round_name,
            dimensions=dims if has_followup else dims[:-1],
            output_schema={
                "summary": "总结",
                "strong": [],
                "improve": [],
                "retry": [],
                "knowledge": [],
                "next_time": "下次建议",
                "scores": [
                    ["评价", "优点", "问题", "改进建议", 0]
                    for _ in (dims if has_followup else dims[:-1])
                ],
            },
            turns=[
                dict(
                    step=t.step, question=t.question, answer=t.text, followup=t.followup
                )
                for t in items
            ],
        )
    try:
        result = expand(core.ask("report", PROMPT, data), data, items)
        core.safe(result.summary)
        core.safe(result.next_time)
        if not has_followup:
            result.dimensions = [
                e for e in result.dimensions if e.dimension != dims[-1]
            ]
        if sorted(e.dimension for e in result.dimensions) != sorted(data["dimensions"]):
            raise ValueError
        for e in result.dimensions:
            if (
                not e.quote
                or e.quote not in items[e.step].text
                or (e.dimension == dims[-1] and not items[e.step].followup)
            ):
                raise ValueError
        if any(
            i < 0 or i >= len(items)
            for i in [*result.strong, *result.improve, *result.retry]
        ):
            raise ValueError
        if not has_followup:
            result.dimensions.append(
                Assessment(
                    dimension=dims[-1],
                    evaluation="未观察到",
                    strength="暂无依据",
                    issue="本次没有回答追问。",
                    suggestion="下次练习时说明决策依据。",
                    step=0,
                    quote="",
                )
            )
    except Exception:
        raise ResumeError(
            502,
            "COACH_REPORT_FAILED",
            "暂时无法核对报告原文。回答已保存，可重新生成报告。",
        ) from None
    with transaction(store, True) as db:
        m = require(db, MockInterviewSession, key)
        if prior := db.get(InterviewFeedback, key):
            return Report.model_validate(prior.report)
        if m.step != len(items):
            core.stale()
        db.add(InterviewFeedback(session_id=key, report=result.model_dump()))
        m.status = "已完成"
        m.current = ""
    return result
