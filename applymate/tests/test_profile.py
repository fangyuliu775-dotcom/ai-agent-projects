from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import datetime
from threading import Barrier

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from api import app
from resume.profile_store import ResumeStore, ResumeVersion, get_resume_store


@pytest.fixture
def profile():
    return {
        "personal_info": {
            "name": "Lin Example", "email": None, "phone": None,
            "location": None, "linkedin": None, "website": None,
        },
        "summary": "示例简介",
        "education": [],
        "experience": [],
        "projects": [],
        "skills": ["Python"],
        "certifications": [],
        "awards": [],
        "languages": [],
        "additional_sections": [{"title": "Other", "content": ["Keep this text"]}],
    }


@pytest.fixture
def archive(tmp_path):
    store = ResumeStore(tmp_path / "isolated.sqlite3")
    app.dependency_overrides[get_resume_store] = lambda: store
    try:
        with TestClient(app) as client:
            yield client, store
    finally:
        app.dependency_overrides.pop(get_resume_store)
        store.engine.dispose()


URL = "/api/resume/profile"


def save(client, profile):
    response = client.put(URL, json=profile)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    return response.json()


def test_empty_then_save_and_read_after_reopening_database(archive, profile):
    client, store = archive
    response = client.get(URL)
    assert response.status_code == 200
    assert response.json() is None
    assert client.get(f"{URL}/versions").json() == []

    saved = save(client, profile)
    assert saved["profile"] == profile
    assert datetime.fromisoformat(saved["updated_at"]).utcoffset().total_seconds() == 0
    assert saved["updated_at"] == saved["created_at"]
    store.engine.dispose()
    reopened = ResumeStore(store.path)
    try:
        assert reopened.get_master().model_dump(mode="json") == saved
        assert client.get(URL).json() == saved
    finally:
        reopened.engine.dispose()


def test_edit_list_detail_and_restore_create_immutable_history(archive, profile):
    client, _ = archive
    first = save(client, profile)
    edited = deepcopy(profile)
    edited["personal_info"]["name"] = "Edited Name"
    edited["skills"].append("SQL")
    second = save(client, edited)
    assert client.get(URL).json() == second

    first_id, second_id = first["version_id"], second["version_id"]
    assert second_id > first_id
    entries = client.get(f"{URL}/versions").json()
    assert [v["version_id"] for v in entries] == [second_id, first_id]
    assert entries[0]["created_at"] == second["updated_at"]
    assert "profile" not in entries[0]
    found = client.get(f"{URL}/versions/{first_id}").json()
    assert found["profile"] == profile

    result = client.post(f"{URL}/versions/{first_id}/restore")
    assert result.status_code == 200
    restored = result.json()
    assert restored["version_id"] > second_id
    assert restored["restored_from_version_id"] == first_id
    assert restored["profile"] == profile
    assert client.get(URL).json() == restored
    assert client.get(f"{URL}/versions/{second_id}").json()["profile"] == edited
    assert len(client.get(f"{URL}/versions").json()) == 3


@pytest.mark.parametrize("edit", ["missing", "wrong_type", "extra"])
def test_invalid_profile_cannot_change_master_or_history(archive, profile, edit):
    client, _ = archive
    first = save(client, profile)
    invalid = deepcopy(profile)
    if edit == "missing":
        del invalid["additional_sections"]
    elif edit == "wrong_type":
        invalid["skills"] = "Python"
    else:
        invalid["unexpected"] = "test"
    assert client.put(URL, json=invalid).status_code == 422
    assert client.get(URL).json() == first
    assert len(client.get(f"{URL}/versions").json()) == 1


@pytest.mark.parametrize("action", ["save", "restore"])
def test_failed_transaction_rolls_back_history_and_master(archive, profile, action):
    client, store = archive
    first = save(client, profile)

    def break_pointer_write(_conn, _cursor, statement, *_args):
        if statement.startswith("INSERT INTO master_resume"):
            raise OperationalError(statement, (), Exception("simulated pointer write failure"))

    event.listen(store.engine, "before_cursor_execute", break_pointer_write)
    try:
        if action == "save":
            failed = client.put(URL, json={**profile, "summary": "Should not persist"})
        else:
            failed = client.post(f"{URL}/versions/{first['version_id']}/restore")
    finally:
        event.remove(store.engine, "before_cursor_execute", break_pointer_write)

    assert failed.status_code == 503
    assert failed.json()["error"]["code"] == "RESUME_DB_WRITE_FAILED"
    assert "simulated" not in failed.text
    assert client.get(URL).json() == first
    with Session(store.engine) as session:
        assert session.scalar(select(func.count()).select_from(ResumeVersion)) == 1


def test_missing_version_does_not_create_master(archive):
    client, _ = archive
    for method, path in [("GET", "99"), ("POST", "99/restore")]:
        response = client.request(method, f"{URL}/versions/{path}")
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "RESUME_VERSION_NOT_FOUND"
    assert client.get(URL).json() is None


def test_database_read_error_is_reported(archive):
    client, store = archive
    store.path.mkdir()
    response = client.get(URL)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "RESUME_DB_READ_FAILED"


def test_independent_connections_can_open_fresh_archive_concurrently(tmp_path):
    path = tmp_path / "cold.sqlite3"
    gate = Barrier(4, timeout=5)

    def load(_index):
        store = ResumeStore(path)
        try:
            gate.wait()
            return store.get_master()
        finally:
            store.engine.dispose()

    with ThreadPoolExecutor(max_workers=4) as executor:
        assert list(executor.map(load, range(4))) == [None] * 4
