"""Authenticated, loopback-only endpoints with process-local state."""

import hmac
import os
import re
from datetime import UTC, datetime
from threading import BoundedSemaphore, Lock
from time import monotonic, time
from typing import Annotated
from unicodedata import normalize
from uuid import uuid4

from dotenv import dotenv_values
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Path, Request, Response
from pydantic import BaseModel, StringConstraints, ValidationError
from starlette.requests import ClientDisconnect
from starlette.concurrency import run_in_threadpool

from bridge_protocol import FillPlan, FillRequest, SectionCounts, SectionRequest
from matching.records import section_counts
from matching.autofill import PrepareFill, prepare_plan
from resume.profile_store import get_resume_store

from bridge_protocol import MAX_MESSAGE, TOKEN, Presence, ScanMessage, ScanPage, StrictModel, decode_json
from chrome_arrangement import classify_fields, local_categories
from config import ENV_FILE
from matching.screening import screen

TTL_SECONDS = 10
MAX_JOBS = 12
PREFIX = "/api/integration/chrome"
JobId = Annotated[str, Path(min_length=32, max_length=32, pattern=r"^[a-f0-9]+$")]
DisplayName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]


class JobNames(StrictModel):
    company: DisplayName | None
    job_title: DisplayName | None


def get_token() -> str:
    return os.environ.get("APPLYMATE_BRIDGE_TOKEN") or dotenv_values(ENV_FILE, interpolate=False).get("APPLYMATE_BRIDGE_TOKEN") or ""


def authenticate(request: Request):
    if not request.client or request.client.host != "127.0.0.1" or not re.fullmatch(r"127\.0\.0\.1(?::[0-9]{1,5})?", request.headers.get("host", "")):
        raise HTTPException(403, "浏览器连接接口仅允许本机回环访问。")
    token = get_token()
    if not TOKEN.fullmatch(token):
        raise HTTPException(503, "尚未配置浏览器连接密钥。")
    supplied = request.headers.get("authorization", "")
    if not supplied.isascii() or not hmac.compare_digest(supplied, f"Bearer {token}"):
        raise HTTPException(401, "浏览器连接鉴权失败。", headers={"WWW-Authenticate": "Bearer"})


async def validated(request: Request, model: type[BaseModel]):
    if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
        raise HTTPException(415, "请发送 JSON 消息。")
    length = request.headers.get("content-length")
    if length is not None:
        try:
            if int(length) > MAX_MESSAGE:
                raise HTTPException(413, "浏览器连接消息过大。")
        except ValueError:
            raise HTTPException(400, "无效的消息长度。") from None
    body = bytearray()
    try:
        async for chunk in request.stream():
            if len(body) + len(chunk) > MAX_MESSAGE:
                raise HTTPException(413, "浏览器连接消息过大。")
            body.extend(chunk)
        return model.model_validate(decode_json(body))
    except (ValidationError, ValueError, RecursionError, ClientDisconnect):
        raise HTTPException(422, "消息格式不正确，或包含不允许的表单数据。") from None


def job_key(page: ScanPage) -> tuple[str, ...]:
    if page.company and page.job_title:
        return ("job", page.domain, *(" ".join(normalize("NFKC", value).casefold().split()) for value in (page.company, page.job_title)))
    # Incomplete identities are grouped only by the same page, never by a guessed company.
    return ("page", page.url)


class MemoryBridge:
    def __init__(self):
        self.lock = Lock()
        self.sessions: dict[str, float] = {}
        self.last_communication_at: datetime | None = None
        self.jobs: dict[str, dict] = {}
        self.job_ids: dict[tuple[str, ...], str] = {}
        self.job_keys: dict[str, tuple[str, ...]] = {}
        self.job_names: dict[str, JobNames] = {}
        self.owners: dict[str, str] = {}
        self.plans: dict[str, FillPlan] = {}
        self.model_slots = BoundedSemaphore(2)

    def purge(self, now):
        for key, deadline in list(self.sessions.items()):
            if deadline <= now:
                self.sessions.pop(key)

        for job, owner in list(self.owners.items()):
            if owner not in self.sessions:
                self.owners.pop(job)
                self.plans.pop(job, None)
        for job, plan in list(self.plans.items()):
            if plan.expires_at <= time():
                self.plans.pop(job)

    def prepare(self, job_id, body, store):
        entry = self.get_job(job_id)
        if not entry or entry['request_id'] != body.request_id:
            raise HTTPException(409, '请重新发送当前网页。')
        plan = prepare_plan(entry, body, store)
        with self.lock:
            self.purge(monotonic())
            job = self.jobs.get(job_id)
            if (not job or job_id not in self.owners or job['received_at'] != entry['received_at'] or
                    self._display_entry(job)['payload'] != entry['payload']):
                raise HTTPException(409, '本次浏览器连接已失效。')
            self.plans[job_id] = plan
            return {'count': len(plan.items), 'expires_at': plan.expires_at}

    def pull(self, owner, request_id):
        with self.lock:
            self.purge(monotonic())
            for job, plan in self.plans.items():
                if plan.request_id == request_id and owner and self.owners.get(job) == owner:
                    return self.plans.pop(job)
            raise HTTPException(409, '没有有效的填写建议。')

    def presence(self, data: Presence):
        with self.lock:
            now = monotonic()
            self.purge(now)
            if data.connected:
                if data.session_id not in self.sessions and len(self.sessions) >= 32:
                    self.sessions.pop(min(self.sessions, key=self.sessions.__getitem__))
                self.sessions[data.session_id] = now + TTL_SECONDS
            else:
                self.sessions.pop(data.session_id, None)
            self.purge(now)
            self.last_communication_at = datetime.now(UTC)

    def status(self):
        with self.lock:
            self.purge(monotonic())
            return {"connected": bool(self.sessions), "last_communication_at": self.last_communication_at}

    def store(self, data: ScanMessage, owner=None):
        key = job_key(data.payload.page)
        payload = data.payload.model_dump(exclude_unset=True)
        fields, screening = screen(data.payload.fields)
        categories = local_categories(fields)
        pending = bool(fields)
        entry = {
            "request_id": data.request_id,
            "received_at": datetime.now(UTC),
            "payload": payload,
            "screening": screening.model_dump(),
            "arrangement": {"status": "pending" if pending else "local", "categories": categories},
        }
        with self.lock:
            self.last_communication_at = entry["received_at"]
            job_id = self.job_ids.get(key)
            if job_id:
                previous = self.jobs.pop(job_id)
                if previous["payload"] == payload and previous["arrangement"]["status"] == "ai":
                    entry["arrangement"] = previous["arrangement"]
                    pending = False
            else:
                job_id = uuid4().hex
                self.job_ids[key] = job_id
                self.job_keys[job_id] = key
            self.purge(monotonic())
            for old, session in list(self.owners.items()):
                if session == owner or old == job_id:
                    self.owners.pop(old)
                    self.plans.pop(old, None)
            if owner in self.sessions:
                self.owners[job_id] = owner
            self.jobs[job_id] = {**entry, "job_id": job_id}
            if len(self.jobs) > MAX_JOBS:
                self._remove_job(next(iter(self.jobs)))
            return self.jobs[job_id], pending

    def arrange(self, entry: dict, scan: ScanMessage):
        job_id = entry["job_id"]
        with self.lock:
            if self.jobs.get(job_id) is not entry:
                return
        categories = None
        if self.model_slots.acquire(blocking=False):
            try:
                fields, _ = screen(scan.payload.fields)
                categories = classify_fields(fields)
            finally:
                self.model_slots.release()
        with self.lock:
            if self.jobs.get(job_id) is entry:
                self.jobs[job_id] = {
                    **entry,
                    "arrangement": {
                        "status": "ai" if categories is not None else "local",
                        "categories": categories if categories is not None else entry["arrangement"]["categories"],
                    },
                }

    def _display_entry(self, job: dict) -> dict:
        # Keep the original scan for grouping and comparison, and overlay only local names.
        names = self.job_names.get(job["job_id"])
        if names is None:
            return job
        payload = job["payload"]
        return {**job, "payload": {**payload, "page": {**payload["page"], **names.model_dump()}}}

    def get_latest(self):
        with self.lock:
            return self._display_entry(self.jobs[next(reversed(self.jobs))]) if self.jobs else None

    def list_jobs(self):
        with self.lock:
            return [{
                "job_id": job["job_id"],
                "received_at": job["received_at"],
                "page": {field: job["payload"]["page"][field] for field in ("domain", "title", "company", "job_title")},
                "summary": job["payload"]["summary"],
                "screening": job["screening"],
                "arrangement_status": job["arrangement"]["status"],
            } for job in map(self._display_entry, reversed(self.jobs.values()))]

    def get_job(self, job_id: str):
        with self.lock:
            job = self.jobs.get(job_id)
            return self._display_entry(job) if job is not None else None

    def rename_job(self, job_id: str, names: JobNames) -> bool:
        with self.lock:
            if job_id not in self.jobs:
                return False
            self.plans.pop(job_id, None)
            self.job_names[job_id] = names
            return True

    def _remove_job(self, job_id: str):
        self.jobs.pop(job_id)
        self.job_ids.pop(self.job_keys.pop(job_id))
        self.job_names.pop(job_id, None)
        self.owners.pop(job_id, None)
        self.plans.pop(job_id, None)

    def delete_job(self, job_id: str) -> bool:
        with self.lock:
            if job_id not in self.jobs:
                return False
            self._remove_job(job_id)
            return True

    def clear(self):
        with self.lock:
            self.jobs.clear()
            self.job_ids.clear()
            self.job_keys.clear()
            self.job_names.clear()
            self.plans.clear()
            self.owners.clear()


def create_bridge_router(state: MemoryBridge | None = None):
    router = APIRouter(prefix=PREFIX, dependencies=[Depends(authenticate)], tags=["浏览器连接"])
    state = state if state is not None else MemoryBridge()

    @router.post("/scan")
    async def receive(request: Request, response: Response, background: BackgroundTasks):
        scan = await validated(request, ScanMessage)
        entry, pending = state.store(scan, request.headers.get("x-applymate-session"))
        if pending:
            background.add_task(state.arrange, entry, scan)
        response.headers["Cache-Control"] = "no-store"
        return {"success": True, "request_id": scan.request_id}

    @router.post('/sections', response_model=SectionCounts)
    async def sections(request: Request, response: Response, store=Depends(get_resume_store)):
        response.headers['Cache-Control'] = 'no-store'
        body = await validated(request, SectionRequest)
        owner = request.headers.get('x-applymate-session')
        with state.lock:
            state.purge(monotonic())
            if not owner or owner not in state.sessions:
                raise HTTPException(409, '请重新连接插件。')
        master = await run_in_threadpool(store.get_master)
        counts = section_counts(master.profile if master else None, body.sections)
        return SectionCounts(request_id=body.request_id, counts=counts)

    @router.post('/jobs/{job_id}/fill')
    async def prepare(job_id: JobId, request: Request, response: Response, store=Depends(get_resume_store)):
        response.headers['Cache-Control'] = 'no-store'
        body = await validated(request, PrepareFill)
        return await run_in_threadpool(state.prepare, job_id, body, store)

    @router.post('/fill/pull', response_model=FillPlan)
    async def pull(request: Request, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        body = await validated(request, FillRequest)
        return state.pull(request.headers.get('x-applymate-session'), body.request_id)

    @router.post("/presence", status_code=204, include_in_schema=False)
    async def presence(request: Request):
        state.presence(await validated(request, Presence))
        return Response(status_code=204, headers={"Cache-Control": "no-store"})

    @router.get("/status")
    def status(response: Response):
        response.headers["Cache-Control"] = "no-store"
        return state.status()

    @router.get("/latest")
    def latest(response: Response):
        response.headers["Cache-Control"] = "no-store"
        return state.get_latest()

    @router.get("/jobs")
    def jobs(response: Response):
        response.headers["Cache-Control"] = "no-store"
        return state.list_jobs()

    @router.get("/jobs/{job_id}")
    def job(job_id: str, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return state.get_job(job_id)

    @router.patch("/jobs/{job_id}", status_code=204)
    async def rename_job(job_id: JobId, request: Request):
        names = await validated(request, JobNames)
        if not state.rename_job(job_id, names):
            raise HTTPException(404, {"code": "CHROME_JOB_NOT_FOUND"})
        return Response(status_code=204, headers={"Cache-Control": "no-store"})

    @router.delete("/jobs/{job_id}", status_code=204)
    def delete_job(job_id: JobId):
        if not state.delete_job(job_id):
            raise HTTPException(404, {"code": "CHROME_JOB_NOT_FOUND"})
        return Response(status_code=204, headers={"Cache-Control": "no-store"})

    @router.delete("/latest", status_code=204)
    def clear():
        state.clear()
        return Response(status_code=204, headers={"Cache-Control": "no-store"})

    return router
