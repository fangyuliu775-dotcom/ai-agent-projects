from datetime import datetime

from pydantic import BaseModel

from resume.schemas import ResumeProfile


class VersionInfo(BaseModel):
    version_id: int
    created_at: datetime
    restored_from_version_id: int | None


class VersionDetail(VersionInfo):
    profile: ResumeProfile


class SavedResume(VersionDetail):
    updated_at: datetime
