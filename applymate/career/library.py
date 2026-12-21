"""Only confirmed sources enter the searchable question index."""

from datetime import date
import re
import unicodedata

from sqlalchemy import ForeignKey, delete, select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Mapped, mapped_column

from career.analysis import Review, check_version
from career.applications import (
    Application,
    ApplicationEvent,
    ApplicationOut,
    EventOut,
    Input,
    Store,
    database_operation,
    now,
    require,
    uid,
)
from career.records import FileOut, InterviewAttachment, InterviewRecord, RecordOut, detail, router
from resume.profile_store import Base


class InterviewQuestion(Base):
    __tablename__ = "interview_questions"
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    canonical: Mapped[str] = mapped_column(unique=True)
    created_at: Mapped[str] = mapped_column(default=now)


class QuestionSource(Base):
    __tablename__ = "interview_question_sources"
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    question_id: Mapped[str] = mapped_column(ForeignKey("interview_questions.id"), index=True)
    record_id: Mapped[str] = mapped_column(ForeignKey("interview_records.id", ondelete="CASCADE"), index=True)
    text: Mapped[str]
    category: Mapped[str] = mapped_column(index=True)
    answer: Mapped[str]
    followup: Mapped[str]
    company: Mapped[str] = mapped_column(index=True)
    job_title: Mapped[str] = mapped_column(index=True)
    interview_date: Mapped[date | None] = mapped_column(index=True)
    created_at: Mapped[str] = mapped_column(default=now)


class InterviewTag(Base):
    __tablename__ = "interview_tags"
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    name: Mapped[str] = mapped_column(index=True)
    record_id: Mapped[str] = mapped_column(ForeignKey("interview_records.id", ondelete="CASCADE"), index=True)
    source_id: Mapped[str | None] = mapped_column(
        ForeignKey("interview_question_sources.id", ondelete="CASCADE"), index=True
    )


class SaveReview(Input):
    updated_at: str
    content: Review


def cleanup_questions(db):
    db.execute(delete(InterviewQuestion).where(~InterviewQuestion.id.in_(select(QuestionSource.question_id))))


@router.put("/records/{key}/review")
def review(key: str, body: SaveReview, store: Store) -> RecordOut:
    with database_operation(), store.open_session() as db, db.begin():
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        row = require(db, InterviewRecord, key)
        check_version(row, body.updated_at)
        data = body.content
        row.reviewed, row.draft, row.status, row.updated_at = (
            data.model_dump(mode="json"),
            None,
            "已入库",
            now(),
        )
        db.execute(delete(InterviewTag).where(InterviewTag.record_id == key))
        db.execute(delete(QuestionSource).where(QuestionSource.record_id == key))
        for tag in set(data.tags):
            db.add(InterviewTag(name=tag, record_id=key))
        for question in data.questions:
            canonical = (
                re.sub(r"\s+", " ", unicodedata.normalize("NFKC", question.text).casefold()).rstrip("?")
                or question.text
            )
            db.execute(insert(InterviewQuestion).values(canonical=canonical).on_conflict_do_nothing())
            qid = db.scalar(select(InterviewQuestion.id).where(InterviewQuestion.canonical == canonical))
            source = QuestionSource(
                question_id=qid,
                record_id=key,
                company=data.company,
                job_title=data.job_title,
                interview_date=data.interview_date,
                **question.model_dump(exclude={"tags"}),
            )
            db.add(source)
            db.flush()
            for tag in set(question.tags):
                db.add(InterviewTag(name=tag, record_id=key, source_id=source.id))
        cleanup_questions(db)
        return detail(db, row)


@router.get("/questions")
def questions(store: Store):
    with database_operation(), store.open_session() as db:
        tags = {}
        for item in db.scalars(select(InterviewTag)):
            tags.setdefault(item.source_id or item.record_id, []).append(item.name)
        results = []
        query = (
            select(QuestionSource, InterviewRecord, Application)
            .join(InterviewRecord, InterviewRecord.id == QuestionSource.record_id)
            .outerjoin(Application, Application.id == InterviewRecord.application_id)
            .order_by(QuestionSource.interview_date.desc(), QuestionSource.created_at.desc())
        )
        for q, record, app in db.execute(query):
            results.append(
                dict(
                    id=q.id,
                    question_id=q.question_id,
                    record_id=q.record_id,
                    title=record.title,
                    text=q.text,
                    category=q.category,
                    answer=q.answer,
                    followup=q.followup,
                    company=q.company or (app.company if app else ""),
                    job_title=q.job_title or (app.job_title if app else ""),
                    interview_date=q.interview_date,
                    round=record.reviewed["round"],
                    reflection=record.reviewed["reflection"],
                    tags=sorted(set(tags.get(q.id, []) + tags.get(record.id, []))),
                )
            )
        return results


@router.get("/export")
def export(store: Store):
    with database_operation(), store.open_session() as db:
        return dict(
            exported_at=now(),
            applications=[ApplicationOut.model_validate(a) for a in db.scalars(select(Application))],
            events=[EventOut.model_validate(e) for e in db.scalars(select(ApplicationEvent))],
            records=[detail(db, row) for row in db.scalars(select(InterviewRecord))],
            retained=[
                FileOut.model_validate(f)
                for f in db.scalars(
                    select(InterviewAttachment).where(InterviewAttachment.record_id.is_(None))
                )
            ],
        )
