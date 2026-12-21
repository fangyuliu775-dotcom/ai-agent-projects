import os
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from threading import Lock

from sqlalchemy import JSON, CheckConstraint, ForeignKey, String, URL, create_engine, event, select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

from resume.profile_models import SavedResume, VersionDetail, VersionInfo
from resume.schemas import ResumeProfile


DEFAULT_DB_PATH = Path(__file__).resolve().parents[1] / "data" / "applymate.sqlite3"
MASTER_ID = 1


class Base(DeclarativeBase):
    pass


class ResumeVersion(Base):
    __tablename__ = "resume_versions"

    id: Mapped[int] = mapped_column(primary_key=True)
    created_at: Mapped[str] = mapped_column(String(32))
    profile: Mapped[dict] = mapped_column(JSON)
    restored_from_version_id: Mapped[int | None] = mapped_column(ForeignKey("resume_versions.id"))


class MasterResume(Base):
    __tablename__ = "master_resume"
    __table_args__ = (CheckConstraint("id = 1"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    version_id: Mapped[int] = mapped_column(ForeignKey("resume_versions.id"))


class ResumeStore:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.engine = create_engine(URL.create("sqlite", database=str(path)), connect_args={"timeout": 10})
        event.listen(self.engine, "connect", self._enable_foreign_keys)
        self._schema_lock = Lock()
        self._schema_ready = False

    @staticmethod
    def _enable_foreign_keys(connection, _record) -> None:
        cursor = connection.cursor()
        try:
            cursor.execute("PRAGMA foreign_keys = ON")
        finally:
            cursor.close()

    def _session(self) -> Session:
        if not self._schema_ready:
            with self._schema_lock:
                if not self._schema_ready:
                    self.path.parent.mkdir(parents=True, exist_ok=True)
                    # Serialize the schema check and creation across concurrent cold starts.
                    with self.engine.begin() as connection:
                        connection.exec_driver_sql("BEGIN IMMEDIATE")
                        Base.metadata.create_all(connection)
                    self._schema_ready = True
        return Session(self.engine)

    def open_session(self) -> Session:
        """Share the existing database and schema initialization with local workspaces."""
        return self._session()

    @staticmethod
    def _info(version: ResumeVersion) -> dict:
        return {
            "version_id": version.id,
            "created_at": datetime.fromisoformat(version.created_at),
            "restored_from_version_id": version.restored_from_version_id,
        }

    @classmethod
    def _saved(cls, version: ResumeVersion) -> SavedResume:
        return SavedResume(
            **cls._info(version),
            updated_at=datetime.fromisoformat(version.created_at),
            profile=ResumeProfile.model_validate(version.profile),
        )

    def get_master(self) -> SavedResume | None:
        with self._session() as session:
            version = session.scalar(
                select(ResumeVersion).join(MasterResume, MasterResume.version_id == ResumeVersion.id)
                .where(MasterResume.id == MASTER_ID)
            )
            return self._saved(version) if version is not None else None

    def list_versions(self) -> list[VersionInfo]:
        with self._session() as session:
            rows = session.execute(
                select(ResumeVersion.id, ResumeVersion.created_at, ResumeVersion.restored_from_version_id)
                .order_by(ResumeVersion.id.desc())
            )
            return [
                VersionInfo(
                    version_id=version_id,
                    created_at=datetime.fromisoformat(created_at),
                    restored_from_version_id=restored_from_version_id,
                )
                for version_id, created_at, restored_from_version_id in rows
            ]

    def get_version(self, version_id: int) -> VersionDetail | None:
        with self._session() as session:
            version = session.get(ResumeVersion, version_id)
            if version is None:
                return None
            return VersionDetail(**self._info(version), profile=ResumeProfile.model_validate(version.profile))

    def save(self, profile: ResumeProfile) -> SavedResume:
        with self._session() as session, session.begin():
            return self._write_version(session, profile)

    def restore(self, version_id: int) -> SavedResume | None:
        with self._session() as session, session.begin():
            version = session.get(ResumeVersion, version_id)
            if version is None:
                return None
            return self._write_version(session, ResumeProfile.model_validate(version.profile), version.id)

    @classmethod
    def _write_version(
        cls, session: Session, profile: ResumeProfile, restored_from: int | None = None
    ) -> SavedResume:
        version = ResumeVersion(
            created_at=datetime.now(UTC).isoformat(),
            profile=profile.model_dump(mode="json"),
            restored_from_version_id=restored_from,
        )
        session.add(version)
        session.flush()
        session.execute(
            insert(MasterResume)
            .values(id=MASTER_ID, version_id=version.id)
            .on_conflict_do_update(index_elements=[MasterResume.id], set_={"version_id": version.id})
        )
        return cls._saved(version)


@lru_cache
def _store_for_path(path: Path) -> ResumeStore:
    return ResumeStore(path)


def get_resume_store() -> ResumeStore:
    path = os.environ.get("RESUME_DB_PATH")
    return _store_for_path(Path(path).expanduser().absolute() if path else DEFAULT_DB_PATH)
