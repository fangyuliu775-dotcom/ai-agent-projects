from __future__ import annotations

from collections import Counter
from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import JSON, ForeignKey, String, select
from sqlalchemy.orm import Mapped, mapped_column

from matching.date_ranges import bound_date, validate_override
from matching.fields import OPTION_OTHER, acceptable, supplement_key
from matching.knowledge_sync import consolidate_to_library
from matching.schemas import (
    BatchSubmit, Evidence, FieldResult, JDReport, Progress, Report, RewriteDecision, SessionInfo, Submit, Supplement, SupplementUpsert,
)
from matching.screening import normalized
from resume.errors import ResumeError
from resume.profile_store import Base, ResumeStore


def now():
    return datetime.now(UTC).isoformat()


class MatchSession(Base):
    __tablename__ = 'match_sessions'
    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    company: Mapped[str | None] = mapped_column(String(300))
    job_title: Mapped[str | None] = mapped_column(String(300))
    page_url: Mapped[str] = mapped_column(String(2048))
    scan_at: Mapped[str] = mapped_column(String(40))
    created_at: Mapped[str] = mapped_column(String(40), index=True)
    updated_at: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(16), index=True)
    resume_version_id: Mapped[int] = mapped_column(ForeignKey('resume_versions.id'))
    engine: Mapped[str] = mapped_column(String(8))
    page: Mapped[dict | None] = mapped_column(JSON, nullable=False)
    screening: Mapped[dict] = mapped_column(JSON)
    coverage: Mapped[list] = mapped_column(JSON)


class MatchField(Base):
    __tablename__ = 'match_fields'
    session_id: Mapped[str] = mapped_column(ForeignKey('match_sessions.id', ondelete='CASCADE'), primary_key=True)
    field_key: Mapped[str] = mapped_column(String(12), primary_key=True)
    ordinal: Mapped[int]
    match_status: Mapped[str] = mapped_column(String(16))
    resolution: Mapped[str] = mapped_column(String(12))
    result: Mapped[dict] = mapped_column(JSON)
    answer: Mapped[dict | None] = mapped_column(JSON)
    answered_at: Mapped[str | None] = mapped_column(String(40))


class MatchJD(Base):
    __tablename__ = 'match_job_descriptions'
    session_id: Mapped[str] = mapped_column(ForeignKey('match_sessions.id', ondelete='CASCADE'), primary_key=True)
    text: Mapped[str]
    items: Mapped[list] = mapped_column(JSON)
    analysis: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class SupplementRow(Base):
    __tablename__ = 'application_supplements'
    key: Mapped[str] = mapped_column(String(70), primary_key=True)
    label: Mapped[str] = mapped_column(String(100))
    value: Mapped[dict] = mapped_column(JSON)
    source: Mapped[str] = mapped_column(String(24))
    created_at: Mapped[str] = mapped_column(String(40))
    updated_at: Mapped[str] = mapped_column(String(40))
    reusable: Mapped[bool]


QUESTION_STATUSES = {'missing', 'confirm', 'application'}
ALL = ('matched', 'confirm', 'missing', 'application', 'manual')


def session_info(row):
    return SessionInfo(session_id=row.id, company=row.company, job_title=row.job_title, page_url=row.page_url,
                       scan_at=row.scan_at, created_at=row.created_at, updated_at=row.updated_at,
                       status=row.status, resume_version_id=row.resume_version_id)


def supplement(row):
    return Supplement(key=row.key, label=row.label, source=row.source, reusable=row.reusable,
                      created_at=row.created_at, updated_at=row.updated_at, **row.value)


def result(row):
    return FieldResult.model_validate({**row.result, 'resolution': row.resolution, **(row.answer or {})})


def jd_questions(jd):
    if not jd:
        return []
    return [(index, item) for index, item in enumerate(jd.items) if item.status != 'matched']


def _jd_analysis_blob(jd: JDReport) -> dict:
    return {
        'score': jd.score,
        'dimensions': [d.model_dump() for d in jd.dimensions],
        'strengths': list(jd.strengths),
        'rewrites': [r.model_dump() for r in jd.rewrites],
    }


class MatchStore:
    def __init__(self, resume_store: ResumeStore):
        self.resume_store = resume_store
        self._ensure_columns()

    def _ensure_columns(self):
        with self.resume_store.engine.begin() as conn:
            cols = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(match_job_descriptions)").fetchall()}
            if cols and 'analysis' not in cols:
                conn.exec_driver_sql('ALTER TABLE match_job_descriptions ADD COLUMN analysis JSON')

    def supplements(self):
        with self.resume_store.open_session() as db:
            return [supplement(row) for row in db.scalars(select(SupplementRow).order_by(SupplementRow.updated_at.desc()))]

    def set_reuse(self, key, reusable):
        with self.resume_store.open_session() as db, db.begin():
            db.connection().exec_driver_sql('BEGIN IMMEDIATE')
            row = db.get(SupplementRow, key)
            if not row:
                raise ResumeError(404, 'SUPPLEMENT_NOT_FOUND', '找不到这条求职补充资料。')
            row.reusable, row.updated_at = reusable, now()
            return supplement(row)

    def create_supplement(self, body: SupplementUpsert):
        key = supplement_key('unknown', body.label, [], '')
        return self.upsert_supplement(key, body)

    def upsert_supplement(self, key: str, body: SupplementUpsert):
        stamp = now()
        with self.resume_store.open_session() as db, db.begin():
            db.connection().exec_driver_sql('BEGIN IMMEDIATE')
            row = db.get(SupplementRow, key)
            if row is None:
                row = SupplementRow(key=key, label=body.label, created_at=stamp, source='user_confirmed',
                                    value={'value': body.value, 'other': body.other}, updated_at=stamp, reusable=body.reusable)
                db.add(row)
            else:
                row.label = body.label
                row.value = {'value': body.value, 'other': body.other}
                row.reusable = body.reusable
                row.updated_at = stamp
            return supplement(row)

    def delete_supplement(self, key: str):
        with self.resume_store.open_session() as db, db.begin():
            db.connection().exec_driver_sql('BEGIN IMMEDIATE')
            row = db.get(SupplementRow, key)
            if not row:
                raise ResumeError(404, 'SUPPLEMENT_NOT_FOUND', '找不到这条求职补充资料。')
            db.delete(row)

    def create(self, state, scan_at):
        stamp = now()
        page = state['scan'].page if state['scan'] else None
        results = state['results']
        jd = state.get('jd')
        pending = any(f.ask for f in results) or (not page and bool(jd_questions(jd)))
        with self.resume_store.open_session() as db, db.begin():
            row = MatchSession(id=uuid4().hex, company=page.company if page else None,
                               job_title=page.job_title if page else None, page_url=page.url if page else '',
                               page=page.model_dump(mode='json') if page else None, scan_at=scan_at.isoformat(), created_at=stamp, updated_at=stamp,
                               status='in_progress' if pending else 'completed',
                               resume_version_id=state['resume'].version_id, engine=state['engine'],
                               screening=state['screening'].model_dump(mode='json'),
                               coverage=[item.model_dump(mode='json') for item in state['coverage']])
            db.add(row)
            db.flush()
            if jd:
                db.add(MatchJD(session_id=row.id, text=jd.text,
                               items=[item.model_dump() for item in jd.items],
                               analysis=_jd_analysis_blob(jd)))
            fields = [MatchField(session_id=row.id, field_key=field.field_key, ordinal=index, match_status=field.status,
                                 resolution='pending', result=field.model_dump(mode='json'), answer=None, answered_at=None)
                      for index, field in enumerate(results)]
            db.add_all(fields)
            return self._report(row, fields, jd)

    def list(self, limit, offset):
        with self.resume_store.open_session() as db:
            return [session_info(row) for row in db.scalars(select(MatchSession).order_by(MatchSession.created_at.desc(), MatchSession.id.desc()).limit(limit).offset(offset))]

    @staticmethod
    def _get(db, session_id):
        row = db.get(MatchSession, session_id)
        if row is None:
            raise ResumeError(404, 'MATCH_NOT_FOUND', '找不到这次匹配会话。')
        fields = list(db.scalars(select(MatchField).where(MatchField.session_id == session_id).order_by(MatchField.ordinal)))
        return row, fields

    @staticmethod
    def _progress(session, fields, jd):
        prompts = [f for f in fields if f.result.get('ask')]
        decisions = Counter(f.resolution for f in prompts)
        questions = [] if session.page else jd_questions(jd)
        decisions.update(item.resolution for _, item in questions)
        current_jd = next((i for i, item in questions if item.resolution == 'pending'), None)
        pending = sorted((f for f in prompts if f.resolution == 'pending'),
                         key=lambda f: f.ordinal)
        current = result(pending[0]) if pending and session.status != 'cancelled' and current_jd is None else None
        return Progress(total=sum(decisions.values()), answered=decisions['answered'], skipped=decisions['skipped'],
                        pending=decisions['pending'], current=current, current_jd=current_jd if session.status != 'cancelled' else None)

    @classmethod
    def _report(cls, session, rows, jd, *, synced_master_version: int | None = None, sync_summary: str | None = None):
        fields = [result(row) for row in rows]
        coverage = [{**item, 'covered_by': list(item['covered_by'])} for item in session.coverage]
        by_path = {item['path']: item for item in coverage}
        for field in fields:
            if field.resolution == 'answered' and not field.other:
                matching_paths = {source.path for source in field.evidence if source.source == 'resume' and (
                    field.answer == source.value or (isinstance(source.value, list) and field.answer == '\n'.join(source.value))
                )}
                if len(matching_paths) == 1:
                    by_path[next(iter(matching_paths))]['covered_by'].append(field.field_key)
        counts = Counter('matched' if item.resolution == 'answered' and item.status in {'missing', 'confirm'} else item.status for item in fields)
        return Report(**session_info(session).model_dump(), page=session.page,
                      legacy=any('ask' not in row.result for row in rows), counts={key: counts[key] for key in ALL},
                      fields=fields, coverage=coverage, screening=session.screening, engine=session.engine,
                      progress=cls._progress(session, rows, jd), jd=jd,
                      synced_master_version=synced_master_version, sync_summary=sync_summary)

    @staticmethod
    def _jd(db, session_id):
        row = db.get(MatchJD, session_id)
        if not row:
            return None
        extra = row.analysis if isinstance(row.analysis, dict) else {}
        return JDReport(
            text=row.text,
            items=row.items,
            score=extra.get('score'),
            dimensions=extra.get('dimensions') or [],
            strengths=extra.get('strengths') or [],
            rewrites=extra.get('rewrites') or [],
        )

    def report(self, session_id):
        with self.resume_store.open_session() as db:
            return self._report(*self._get(db, session_id), self._jd(db, session_id))

    def progress(self, session_id):
        with self.resume_store.open_session() as db:
            return self._progress(*self._get(db, session_id), self._jd(db, session_id))

    def attach_jd(self, session_id: str, jd: JDReport):
        with self.resume_store.open_session() as db, db.begin():
            db.connection().exec_driver_sql('BEGIN IMMEDIATE')
            session, rows = self._get(db, session_id)
            if session.status == 'cancelled':
                raise ResumeError(409, 'MATCH_CANCELLED', '这次匹配已取消。')
            existing = db.get(MatchJD, session_id)
            if existing is None:
                db.add(MatchJD(session_id=session_id, text=jd.text,
                               items=[item.model_dump() for item in jd.items],
                               analysis=_jd_analysis_blob(jd)))
            else:
                existing.text = jd.text
                existing.items = [item.model_dump() for item in jd.items]
                existing.analysis = _jd_analysis_blob(jd)
            session.updated_at = now()
            return self._report(session, rows, jd)

    def update_rewrite(self, session_id: str, rewrite_id: str, decision: RewriteDecision):
        with self.resume_store.open_session() as db, db.begin():
            db.connection().exec_driver_sql('BEGIN IMMEDIATE')
            session, rows = self._get(db, session_id)
            if session.status == 'cancelled':
                raise ResumeError(409, 'MATCH_CANCELLED', '这次匹配已取消。')
            jd = self._jd(db, session_id)
            if not jd:
                raise ResumeError(404, 'MATCH_JD_NOT_FOUND', '本次匹配尚未分析岗位 JD。')
            target = next((rw for rw in jd.rewrites if rw.id == rewrite_id), None)
            if target is None:
                raise ResumeError(404, 'MATCH_REWRITE_NOT_FOUND', '找不到对应的精修建议。')
            target.status = decision.status
            target.edited_text = decision.edited_text if decision.status == 'accepted' else None
            db.get(MatchJD, session_id).analysis = _jd_analysis_blob(jd)
            session.updated_at = now()
            return self._report(session, rows, jd)

    def reply_jd(self, session_id, index, value):
        with self.resume_store.open_session() as db, db.begin():
            db.connection().exec_driver_sql('BEGIN IMMEDIATE')
            session, rows = self._get(db, session_id)
            if session.status == 'cancelled':
                raise ResumeError(409, 'MATCH_CANCELLED', '这次匹配已取消。')
            jd = self._jd(db, session_id)
            if not jd or not 0 <= index < len(jd.items) or jd.items[index].status == 'matched':
                raise ResumeError(404, 'MATCH_QUESTION_NOT_FOUND', '没有对应的岗位问题。')
            item = jd.items[index]
            item.answer = value
            item.resolution = 'answered' if value else 'skipped'
            db.get(MatchJD, session_id).items = [i.model_dump() for i in jd.items]
            session.updated_at = now()
            session.status = 'in_progress' if self._progress(session, rows, jd).pending else 'completed'
            return self._report(session, rows, jd)

    @staticmethod
    def _save_supplement(db, field, value, other, stamp):
        key = supplement_key(field.standard_key, field.label, field.options, field.supplement_scope)
        row = db.get(SupplementRow, key)
        if row is None:
            label = f'{field.record.title} · {field.standard_label}' if field.record else field.standard_label
            row = SupplementRow(key=key, label=label[:100], created_at=stamp, source='user_confirmed')
            db.add(row)
        row.value = {'value': value, 'other': other}
        row.updated_at, row.reusable = stamp, True

    def _consolidate_and_persist(self, entries: list[tuple[FieldResult, object, str | None]]) -> tuple[int | None, str | None]:
        """Use AI + deterministic rules to merge answered entries into Master Resume and/or Application Knowledge Base."""
        if not entries:
            return None, None
        master = self.resume_store.get_master()
        if master is None:
            return None, None
        existing_supps = self.supplements()
        updated_profile, profile_changed, supp_upserts, notes = consolidate_to_library(entries, master.profile, existing_supps)
        synced_version: int | None = None
        if profile_changed:
            saved = self.resume_store.save(updated_profile)
            synced_version = saved.version_id
        if supp_upserts:
            stamp = now()
            with self.resume_store.open_session() as db, db.begin():
                db.connection().exec_driver_sql('BEGIN IMMEDIATE')
                for key, label, val, oth in supp_upserts:
                    row = db.get(SupplementRow, key)
                    if row is None:
                        row = SupplementRow(key=key, label=label[:100], created_at=stamp, source='user_confirmed',
                                            value={'value': val, 'other': oth}, updated_at=stamp, reusable=True)
                        db.add(row)
                    else:
                        row.label = label[:100]
                        row.value = {'value': val, 'other': oth}
                        row.updated_at, row.reusable = stamp, True
        summary_parts = []
        if synced_version is not None:
            summary_parts.append(f'已同步主简历 v{synced_version}')
        if supp_upserts:
            summary_parts.append(f'已更新 {len(supp_upserts)} 项网申资料库')
        if notes and not summary_parts:
            summary_parts.append('资料库中已有相同记录，未重复写入')
        return synced_version, ' · '.join(summary_parts) if summary_parts else None

    def _apply_answer_row(self, db, rows, row, answer: Submit, stamp: str) -> FieldResult:
        field = result(row)
        try:
            if row.match_status == 'matched' and bound_date(row.result):
                validate_override(field, answer, rows)
            targets = answer.value if isinstance(answer.value, list) else [answer.value]
            choices = field.options
            # These are user-specified search targets, never add them to the observed catalogue.
            if (field.kind in {'combobox','listbox'} and
                    (not field.options or field.collection_status in {'partial','searchable','target_found'})):
                if any(not v.strip() or '\n' in v or '\r' in v or len(v) > 160 for v in targets):
                    raise ValueError('请输入完整的选项名称，不能使用换行。')
                choices = list(dict.fromkeys([*choices, *targets]))
            value = acceptable(answer.value, field.kind, choices, multiple=field.multiple)
            values = value if isinstance(value, list) else [value]
            if answer.other and (not field.options or not any(OPTION_OTHER.fullmatch(normalized(item)) for item in values)):
                raise ValueError('选择「其他」后才能填写补充说明。')
            if answer.save_for_future and not field.reusable and not answer.sync_to_master:
                raise ValueError('这个答案只用于当前岗位。')
            if sum(len(item) for item in values) > 10_000:
                raise ValueError('答案内容过长。')
        except ValueError as exc:
            raise ResumeError(422, 'MATCH_ANSWER_INVALID', str(exc)) from None
        evidence = [Evidence(source='answer', path=f'匹配会话 · {field.field_key}', value=value, other=answer.other).model_dump(mode='json'),
                    *row.result['evidence']]
        row.answer = {
            'answer': value,
            'other': answer.other,
            'evidence': evidence,
            'saved_for_future': answer.save_for_future,
            'include_in_copy': answer.include_in_copy,
            'synced_to_master': bool(answer.sync_to_master),
        }
        row.resolution, row.answered_at = 'answered', stamp
        if answer.save_for_future and field.reusable and not answer.sync_to_master:
            self._save_supplement(db, field, value, answer.other, stamp)
        for child in rows:
            if child.result.get('title_field') != row.field_key:
                continue
            title = row.answer['answer'] if row.answer else None
            if isinstance(title, list):
                title = '、'.join(title)
            if not title and child.resolution == 'answered':
                raise ResumeError(409, 'MATCH_TITLE_REQUIRED', '这条经历已有回答，请直接修改名称。')
            child.match_status = 'missing' if title else 'manual'
            child.result = {**child.result, 'ask': bool(title), 'status': child.match_status,
                            'record': {**child.result['record'], 'title': title or ''},
                            'reason': '名称来自本次回答，简历缺少这项信息。' if title else '先补充这条经历的名称。'}
        return result(row)

    def change(self, session_id, field_key=None, answer: Submit | None = None, *, cancel=False):
        to_consolidate: list[tuple[FieldResult, object, str | None]] = []
        with self.resume_store.open_session() as db, db.begin():
            db.connection().exec_driver_sql('BEGIN IMMEDIATE')
            session, rows = self._get(db, session_id)
            if session.status == 'cancelled':
                raise ResumeError(409, 'MATCH_CANCELLED', '这次匹配已取消，无法继续编辑。')
            stamp = now()
            if cancel:
                if session.status != 'in_progress':
                    raise ResumeError(409, 'MATCH_NOT_ACTIVE', '这次匹配已完成。')
                session.status, session.updated_at = 'cancelled', stamp
                return self._report(session, rows, self._jd(db, session_id))
            row = next(
                (
                    field for field in rows
                    if field.field_key == field_key and (
                        field.match_status in QUESTION_STATUSES
                        or (answer is not None and field.match_status == 'matched' and (
                            bound_date(field.result) or bool(field.result.get('options'))
                            or field.result.get('kind') in {'combobox','listbox'}))
                    )
                ),
                None,
            )
            if row is None:
                raise ResumeError(404, 'MATCH_QUESTION_NOT_FOUND', '这个字段不属于可回答的问题。')
            if answer is None:
                row.resolution, row.answer, row.answered_at = 'skipped', None, None
                for child in rows:
                    if child.result.get('title_field') == field_key and child.resolution == 'answered':
                        raise ResumeError(409, 'MATCH_TITLE_REQUIRED', '这条经历已有回答，请直接修改名称。')
            else:
                snap = self._apply_answer_row(db, rows, row, answer, stamp)
                if answer.sync_to_master:
                    to_consolidate.append((snap, snap.answer, snap.other))
            session.updated_at = stamp
            jd = self._jd(db, session_id)
            session.status = 'in_progress' if self._progress(session, rows, jd).pending else 'completed'
            report = self._report(session, rows, jd)

        if to_consolidate:
            synced_version, summary = self._consolidate_and_persist(to_consolidate)
            if synced_version is not None:
                with self.resume_store.open_session() as db, db.begin():
                    sess_row = db.get(MatchSession, session_id)
                    if sess_row is not None:
                        sess_row.resume_version_id = synced_version
                report = report.model_copy(update={'resume_version_id': synced_version})
            report = report.model_copy(update={'synced_master_version': synced_version, 'sync_summary': summary})
        return report

    def change_batch(self, session_id: str, batch: BatchSubmit):
        to_consolidate: list[tuple[FieldResult, object, str | None]] = []
        with self.resume_store.open_session() as db, db.begin():
            db.connection().exec_driver_sql('BEGIN IMMEDIATE')
            session, rows = self._get(db, session_id)
            if session.status == 'cancelled':
                raise ResumeError(409, 'MATCH_CANCELLED', '这次匹配已取消，无法继续编辑。')
            stamp = now()
            by_key = {r.field_key: r for r in rows}
            for item in batch.items:
                row = by_key.get(item.field_key)
                if row is None or row.match_status not in QUESTION_STATUSES:
                    raise ResumeError(404, 'MATCH_QUESTION_NOT_FOUND', f'字段 {item.field_key} 不属于可回答的问题。')
                snap = self._apply_answer_row(db, rows, row, item, stamp)
                if item.sync_to_master:
                    to_consolidate.append((snap, snap.answer, snap.other))
            session.updated_at = stamp
            jd = self._jd(db, session_id)
            session.status = 'in_progress' if self._progress(session, rows, jd).pending else 'completed'
            report = self._report(session, rows, jd)

        if to_consolidate:
            synced_version, summary = self._consolidate_and_persist(to_consolidate)
            if synced_version is not None:
                with self.resume_store.open_session() as db, db.begin():
                    sess_row = db.get(MatchSession, session_id)
                    if sess_row is not None:
                        sess_row.resume_version_id = synced_version
                report = report.model_copy(update={'resume_version_id': synced_version})
            report = report.model_copy(update={'synced_master_version': synced_version, 'sync_summary': summary})
        return report
