import logging
from contextlib import contextmanager
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Response
from sqlalchemy.exc import SQLAlchemyError

from resume.errors import ResumeError
from resume.profile_models import SavedResume, VersionDetail, VersionInfo
from resume.profile_store import ResumeStore, get_resume_store
from resume.schemas import ResumeProfile


def prevent_caching(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(
    prefix="/api/resume/profile", tags=["Master Resume"], dependencies=[Depends(prevent_caching)]
)
Store = Annotated[ResumeStore, Depends(get_resume_store)]
VersionId = Annotated[int, Path(gt=0)]
logger = logging.getLogger(__name__)


@contextmanager
def database_operation(*, write: bool = False):
    try:
        yield
    except (SQLAlchemyError, OSError, ValueError) as exc:
        reason = getattr(getattr(exc, "orig", None), "sqlite_errorname", type(exc).__name__)
        logger.warning("Resume database %s failed (%s)", "write" if write else "read", reason)
        if write:
            raise ResumeError(503, "RESUME_DB_WRITE_FAILED", "无法保存主简历，请稍后重试。") from exc
        raise ResumeError(503, "RESUME_DB_READ_FAILED", "无法读取简历档案，请稍后重试。") from exc


def version_not_found() -> ResumeError:
    return ResumeError(404, "RESUME_VERSION_NOT_FOUND", "找不到该简历版本。")


@router.get("")
def get_profile(store: Store) -> SavedResume | None:
    with database_operation():
        return store.get_master()


@router.put("")
def save_profile(profile: ResumeProfile, store: Store) -> SavedResume:
    with database_operation(write=True):
        return store.save(profile)


@router.get("/versions")
def list_versions(store: Store) -> list[VersionInfo]:
    with database_operation():
        return store.list_versions()


@router.get("/versions/{version_id}")
def get_version(version_id: VersionId, store: Store) -> VersionDetail:
    with database_operation():
        result = store.get_version(version_id)
    if result is None:
        raise version_not_found()
    return result


@router.post("/versions/{version_id}/restore")
def restore_version(version_id: VersionId, store: Store) -> SavedResume:
    with database_operation(write=True):
        result = store.restore(version_id)
    if result is None:
        raise version_not_found()
    return result
