from contextlib import contextmanager
from datetime import UTC, datetime
import logging
import re
from threading import BoundedSemaphore
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, Request, Response
from starlette.concurrency import run_in_threadpool
from sqlalchemy.exc import SQLAlchemyError

from bridge_protocol import ScanPayload
from chrome_bridge import MemoryBridge
from matching.jd_image import extract_image
from matching.layout import LayoutRequest, LayoutResult, layout
from matching.schemas import (
    AttachJD, BatchSubmit, FieldKey, JDReply, ObjectId, Progress, Report, Reuse, RewriteDecision, RewriteId,
    SessionInfo, Start, Submit, Supplement, SupplementUpsert,
)
from matching.jd import compare_jd, phrase_answer
from matching.store import MatchStore
from matching.workflow import run_match
from resume.errors import ResumeError
from resume.profile_store import ResumeStore, get_resume_store

logger = logging.getLogger(__name__)
Store = Annotated[ResumeStore, Depends(get_resume_store)]


def local_workspace(request: Request, response: Response):
    response.headers['Cache-Control'] = 'no-store'
    if (not request.client or request.client.host != '127.0.0.1'
            or not re.fullmatch(r'127\.0\.0\.1(?::\d{1,5})?', request.headers.get('host', ''))
            or request.headers.get('x-applymate-workspace') != '1'):
        raise ResumeError(403, 'MATCH_LOCAL_ONLY', '简历匹配只能从本地 ApplyMate 工作区访问。')


@contextmanager
def database_operation():
    try:
        yield
    except (SQLAlchemyError, OSError, ValueError) as exc:
        reason = getattr(getattr(exc, 'orig', None), 'sqlite_errorname', type(exc).__name__)
        logger.warning('Matching database operation failed (%s)', reason)
        raise ResumeError(503, 'MATCH_DB_ERROR', '无法读取或保存匹配资料，请稍后重试。') from None


def make_router(bridge: MemoryBridge):
    router = APIRouter(prefix='/api/matching', tags=['简历匹配'], dependencies=[Depends(local_workspace)])
    slots = BoundedSemaphore(2)
    router.add_api_route('/jd/image', extract_image, methods=['POST'])

    @router.post('/sessions', status_code=201)
    def start(body: Start, resume_store: Store) -> Report:
        if body.jd_only:
            if body.job_id or not body.jd_text:
                raise ResumeError(422, 'MATCH_JD_REQUIRED', '仅匹配 JD 时，请提供岗位描述并取消表单选择。')
            scan, scan_at = None, datetime.now(UTC)
        else:
            entry = bridge.get_job(body.job_id) if body.job_id else bridge.get_latest()
            if entry is None:
                raise ResumeError(409, 'MATCH_SCAN_REQUIRED', '请从 Chrome 发送招聘表单后再开始匹配。')
            scan, scan_at = ScanPayload.model_validate(entry['payload']), entry['received_at']
            if any((value or '').strip() in ('', '无法识别', '未识别', '岗位未识别', '公司未识别', '未知', '未知岗位', '未知公司') for value in (scan.page.company, scan.page.job_title)):
                raise ResumeError(422, 'JOB_REQUIRED', '请先在工作台补全公司和岗位名称，再开始匹配。')
        store = MatchStore(resume_store)
        with database_operation():
            master = resume_store.get_master()
            if master is None:
                raise ResumeError(409, 'MATCH_RESUME_REQUIRED', '请先在「我的简历」保存主简历。')
            supplements = {item.key: item for item in store.supplements() if item.reusable}
        if not slots.acquire(blocking=False):
            raise ResumeError(429, 'MATCH_BUSY', '已有匹配正在处理，请稍后再试。')
        try:
            state = run_match(scan, master, supplements, body.jd_text)
        finally:
            slots.release()
        if not state['results'] and not body.jd_text:
            raise ResumeError(422, 'MATCH_NO_FIELDS', '页面没有可用于匹配的字段，请展开招聘表单后重新识别。')
        with database_operation():
            return store.create(state, scan_at)

    @router.get('/sessions')
    def history(resume_store: Store, limit: Annotated[int, Query(ge=1, le=100)] = 30, offset: Annotated[int, Query(ge=0)] = 0) -> list[SessionInfo]:
        with database_operation():
            return MatchStore(resume_store).list(limit, offset)

    @router.get('/sessions/{session_id}')
    def report(session_id: ObjectId, resume_store: Store) -> Report:
        with database_operation():
            return MatchStore(resume_store).report(session_id)

    @router.get('/sessions/{session_id}/question')
    def question(session_id: ObjectId, resume_store: Store) -> Progress:
        with database_operation():
            return MatchStore(resume_store).progress(session_id)

    @router.post('/sessions/{session_id}/jd')
    def attach_jd(session_id: ObjectId, body: AttachJD, resume_store: Store) -> Report:
        store = MatchStore(resume_store)
        with database_operation():
            current = store.report(session_id)
        if not slots.acquire(blocking=False):
            raise ResumeError(429, 'MATCH_BUSY', '已有匹配正在处理，请稍后再试。')
        try:
            jd_report = compare_jd(body.jd_text, current.coverage)
        finally:
            slots.release()
        with database_operation():
            return store.attach_jd(session_id, jd_report)

    @router.put('/sessions/{session_id}/rewrites/{rewrite_id}')
    def decide_rewrite(session_id: ObjectId, rewrite_id: RewriteId, body: RewriteDecision, resume_store: Store) -> Report:
        with database_operation():
            return MatchStore(resume_store).update_rewrite(session_id, rewrite_id, body)

    @router.put('/sessions/{session_id}/jd/{index}')
    def answer_jd(session_id: ObjectId, index: int, body: JDReply, resume_store: Store) -> Report:
        with database_operation():
            return MatchStore(resume_store).reply_jd(session_id, index, body.value)

    @router.post('/sessions/{session_id}/phrase/{index}')
    def phrase(session_id: ObjectId, index: int, resume_store: Store) -> dict[str, str]:
        with database_operation():
            report = MatchStore(resume_store).report(session_id)
        if not report.jd or not 0 <= index < len(report.jd.items) or not report.jd.items[index].answer:
            raise ResumeError(404, 'MATCH_QUESTION_NOT_FOUND', '请先保存回答。')
        return {'text': phrase_answer(report.jd.items[index].answer)}

    @router.post('/sessions/{session_id}/layout')
    async def preview(session_id: ObjectId, request: Request, resume_store: Store) -> LayoutResult:
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > 23 * 1024 * 1024:
                raise ResumeError(413, 'LAYOUT_TOO_BIG', '请提供不超过 16 MB 的简历原件。')
            data.extend(chunk)
        try:
            body = LayoutRequest.model_validate_json(data)
        except ValueError:
            raise ResumeError(422, 'LAYOUT_INVALID', '请检查修改内容，每条最多 1200 字。') from None
        with database_operation():
            report = await run_in_threadpool(MatchStore(resume_store).report, session_id)
            version = await run_in_threadpool(resume_store.get_version, report.resume_version_id)
        if version is None:
            raise ResumeError(404, 'RESUME_VERSION_NOT_FOUND', '原简历版本不存在。')
        return await run_in_threadpool(layout, body, report, version.profile)

    @router.put('/sessions/{session_id}/answers/batch')
    def answer_batch(session_id: ObjectId, body: BatchSubmit, resume_store: Store) -> Report:
        with database_operation():
            return MatchStore(resume_store).change_batch(session_id, body)

    @router.put('/sessions/{session_id}/answers/{field_key}')
    def answer(session_id: ObjectId, field_key: FieldKey, body: Submit, resume_store: Store) -> Report:
        with database_operation():
            return MatchStore(resume_store).change(session_id, field_key, body)

    @router.post('/sessions/{session_id}/skip/{field_key}')
    def skip(session_id: ObjectId, field_key: FieldKey, resume_store: Store) -> Report:
        with database_operation():
            return MatchStore(resume_store).change(session_id, field_key)

    @router.post('/sessions/{session_id}/cancel')
    def cancel(session_id: ObjectId, resume_store: Store) -> Report:
        with database_operation():
            return MatchStore(resume_store).change(session_id, cancel=True)

    @router.get('/supplements')
    def supplements(resume_store: Store) -> list[Supplement]:
        with database_operation():
            return MatchStore(resume_store).supplements()

    @router.post('/supplements', status_code=201)
    def create_supplement(body: SupplementUpsert, resume_store: Store) -> Supplement:
        with database_operation():
            return MatchStore(resume_store).create_supplement(body)

    @router.put('/supplements/{key}')
    def update_supplement(key: Annotated[str, Path(pattern=r'^[a-z_]+(?::[0-9a-f]{24})?$', max_length=70)], body: SupplementUpsert, resume_store: Store) -> Supplement:
        with database_operation():
            return MatchStore(resume_store).upsert_supplement(key, body)

    @router.delete('/supplements/{key}', status_code=204)
    def delete_supplement(key: Annotated[str, Path(pattern=r'^[a-z_]+(?::[0-9a-f]{24})?$', max_length=70)], resume_store: Store):
        with database_operation():
            MatchStore(resume_store).delete_supplement(key)

    @router.patch('/supplements/{key}')
    def set_reuse(key: Annotated[str, Path(pattern=r'^[a-z_]+(?::[0-9a-f]{24})?$', max_length=70)], body: Reuse, resume_store: Store) -> Supplement:
        with database_operation():
            return MatchStore(resume_store).set_reuse(key, body.reusable)

    return router
