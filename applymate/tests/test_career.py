from io import BytesIO
import wave
import pytest
from fastapi.testclient import TestClient
from api import app
from resume.profile_store import ResumeStore, get_resume_store


@pytest.fixture
def client(tmp_path):
    store = ResumeStore(tmp_path / "applymate.sqlite3")
    app.dependency_overrides[get_resume_store] = lambda: store
    try:
        with TestClient(
            app,
            base_url="http://127.0.0.1:8000/api/career/",
            client=("127.0.0.1", 1200),
            headers={"X-ApplyMate-Workspace": "1"},
        ) as c:
            yield c
    finally:
        app.dependency_overrides.pop(get_resume_store)
        store.engine.dispose()


JOB = {"company": "山海科技", "job_title": "产品经理"}


def test_timeline(client):
    job = client.post("applications", json=JOB).json()
    path = "applications/" + job["id"]
    assert job["status"] == "待准备"
    assert client.put(path, json={**JOB, "status": "面试中"}).status_code == 200
    assert client.put(path, json={**JOB, "status": "面试中", "location": "浙江"}).status_code == 200
    client.post(path + "/events", json={"name": "个人笔记", "description": "复习第一章"})
    item = client.post(path + "/events", json={"name": "完成面试", "source": "suggestion"}).json()
    assert not item["confirmed"]
    assert client.post("events/" + item["id"] + "/confirm").json()["confirmed"]
    assert [e["name"] for e in client.get(path + "/events").json()] == [
        "完成面试",
        "个人笔记",
        "状态变更",
        "发现岗位",
    ]
    assert client.get("applications").json()[0]["status"] == "面试中"
    assert client.delete(path).is_success and client.get(path + "/events").status_code == 404
    assert client.post("events/" + item["id"] + "/confirm").status_code == 404


def wav():
    f = BytesIO()
    with wave.open(f, "wb") as out:
        out.setparams((1, 2, 16000, 0, "NONE", "NONE"))
        out.writeframes(b"\0\0" * 16000)
    return f.getvalue()


def test_files(client, tmp_path):
    job = client.post("applications", json=JOB).json()["id"]
    data = {"title": "初试", "application_id": job}
    files = {"file": ("voice.wav", wav())}
    assert client.post("records", data=data, files=files).status_code == 403
    data["authorized"] = "true"
    for name, code in [("a.wav", 422), ("a.doc", 415), ("a.txt", 415)]:
        assert client.post("records", data=data, files={"file": (name, b"bad")}).status_code == code
    r = client.post("records", data=data, files=files).json()
    path = "records/" + r["id"]
    assert r["status"] == "待转写"
    assert client.post(path + "/files", files=files, data=data).status_code == 409
    attachment = r["files"][0]["id"]
    assert client.get("files/" + attachment).content == wav()
    assert client.post(
        "applications/" + job + "/events",
        json={"name": "面试记录", "file_id": attachment, "record_id": r["id"]},
    ).is_success
    assert client.delete("applications/" + job).is_success
    assert client.get(path).json()["application_id"] is None
    assert client.delete(path).is_success and client.get("retained").json()[0]["id"] == attachment
    assert client.delete("files/" + attachment).is_success
    data.pop("application_id")
    r = client.post("records", data=data, files=files).json()
    assert client.delete("records/" + r["id"] + "/all").is_success
    assert not list((tmp_path / "interview-files").iterdir())


def test_text_word(client):
    from docx import Document

    doc = Document()
    doc.add_heading("第一轮", 1)
    doc.add_paragraph("请介绍自己。", style="List Bullet")
    doc.add_table(rows=1, cols=1).cell(0, 0).text = "技术问题"
    f = BytesIO()
    doc.save(f)
    r = client.post("records", data={"title": "笔记", "original": "个人复盘"}).json()
    path = "records/" + r["id"]
    assert client.post(path + "/files", files={"file": ("bad.docx", b"bad")}).status_code == 422
    updated = client.post(path + "/files", files={"file": ("面试.docx", f.getvalue())}).json()
    assert updated["files"][0]["extracted"] == "# 第一轮\n• 请介绍自己。\n技术问题"
    assert client.get(path).json()["original"] == "个人复盘"


def test_asr(client, monkeypatch):
    from career import asr

    class Failed:
        def transcribe(self, path):
            assert list(asr.chunks(path))
            raise ValueError

    monkeypatch.setattr(asr, "providers", lambda: {})
    data = client.post(
        "records", data={"title": "录音", "authorized": True}, files={"file": ("sample.wav", wav())}
    ).json()
    path = "files/" + data["files"][0]["id"]
    assert not client.get("providers").json() and data["status"] == "待转写"
    assert client.post(path + "/transcribe", json={"provider": "local"}).status_code == 503
    monkeypatch.setattr(asr, "providers", lambda: {"dashscope": Failed()})
    assert client.post(path + "/transcribe", json={"provider": "dashscope"}).status_code == 403
    assert (
        client.post(path + "/transcribe", json={"provider": "dashscope", "cloud_consent": True}).status_code
        == 502
    )
    assert client.get(path).content == wav()
    assert (
        client.put(path + "/transcript", json={"text": "实际回答"}).json()["files"][0]["transcript"]
        == "实际回答"
    )
    assert client.put(path + "/transcript", json={"text": ""}).json()["files"][0]["status"] == "待转写"


def test_ai_review_required(client, monkeypatch):
    from career import analysis

    original = "问题：如何设计索引？回答：根据查询条件。"
    record = client.post("records", data={"title": "二面", "original": original}).json()
    url = "records/" + record["id"] + "/analyze"
    body = {"consent": True, "updated_at": record["updated_at"]}
    monkeypatch.setattr(analysis, "ask_model", lambda _: {"questions": [{"text": "凭空生成"}]})
    assert client.post(url, json=body).status_code == 502
    monkeypatch.setattr(
        analysis,
        "ask_model",
        lambda _: [
            {
                "company": "编造公司",
                "questions": [{"text": "如何设计索引？", "answer": "根据查询条件。", "followup": "不存在"}],
            }
        ],
    )
    assert client.post(url, json={**body, "consent": False}).status_code == 403
    result = client.post(url, json=body).json()
    assert result["status"] == "待审核" and not result["reviewed"] and result["original"] == original
    assert result["draft"]["company"] == result["draft"]["questions"][0]["followup"] == ""
    assert client.post(url, json=body).status_code == 409


def test_search_multiple_sources_and_approval(client, monkeypatch):
    from career import analysis

    text = "你如何处理分歧？"
    monkeypatch.setattr(analysis, "ask_model", lambda _: {"questions": [{"text": text}]})
    for i in range(2):
        r = client.post("records", data={"title": str(i), "original": text}).json()
        path = "records/" + r["id"]
        d = client.post(path + "/analyze", json={"consent": True, "updated_at": r["updated_at"]}).json()
        assert len(client.get("questions").json()) == i
        content = d["draft"]
        content["company"] = "公司" + str(i)
        content["tags"] = ["沟通"]
        content["questions"][0].update(category="行为面试", answer="先确认目标" + str(i), tags=["协作"])
        result = client.put(path + "/review", json={"updated_at": d["updated_at"], "content": content}).json()
        assert result["status"] == "已入库" and result["draft"] is None
    store = app.dependency_overrides[get_resume_store]()
    store.engine.dispose()
    q = client.get("questions").json()
    assert q[0]["question_id"] == q[1]["question_id"] and q[0]["record_id"] != q[1]["record_id"]
    assert q[0]["answer"] != q[1]["answer"] and set(q[0]["tags"]) == {"沟通", "协作"}
    assert len(client.get("export").json()["records"]) == 2
    assert client.delete(path).is_success and len(client.get("questions").json()) == 1


def test_dated_suggestion_and_atomic_import(client, monkeypatch):
    from career import analysis

    assert client.post("applications", json={**JOB, "actions": ["完成表单匹配"]}).status_code == 422
    assert not client.get("applications").json()
    job = client.post("applications", json={**JOB, "actions": ["从浏览器获取岗位"]}).json()
    record = client.post(
        "records",
        data={"title": "一面", "application_id": job["id"], "original": "2026-01-05 如何验证需求？"},
    ).json()
    monkeypatch.setattr(
        analysis,
        "ask_model",
        lambda _: {"questions": [{"text": "如何验证需求？"}], "interview_date": "2026-01-05"},
    )
    assert client.post(
        "records/" + record["id"] + "/analyze", json={"updated_at": record["updated_at"], "consent": True}
    ).is_success
    item = client.get("applications/" + job["id"] + "/events").json()[0]
    assert not item["confirmed"] and item["source"] == "suggestion"
    url = "events/" + item["id"] + "/confirm"
    assert client.post(url).status_code == 422
    assert client.post(url, json={"occurred_at": "2026-01-05T02:00:00Z"}).json()["confirmed"]
    assert client.get("applications").json()[0]["status"] == "待准备"


def test_limit_and_local_only(client):
    assert (
        client.post(
            "records",
            headers={
                "content-type": "multipart/form-data; boundary=x",
                "content-length": str(103 * 1024 * 1024),
            },
            content=b"",
        ).status_code
        == 413
    )
    assert (
        client.post(
            "records",
            data={"title": "too large"},
            files={"file": ("example.docx", b"0" * (20 * 1024 * 1024 + 1))},
        ).status_code
        == 413
    )
    assert client.get("records").json() == []
    assert client.get("export", headers={"X-ApplyMate-Workspace": "0"}).status_code == 403


def test_upgrade_old_database(tmp_path):
    from sqlalchemy import inspect
    from resume.profile_store import Base, MasterResume, ResumeVersion

    path = tmp_path / "legacy.sqlite3"
    store = ResumeStore(path)
    with store.engine.begin() as connection:
        Base.metadata.create_all(connection, tables=[MasterResume.__table__, ResumeVersion.__table__])
        connection.execute(
            ResumeVersion.__table__.insert().values(id=18, created_at="2026-01-01T00:00:00+00:00", profile={})
        )
    store.engine.dispose()
    for _ in range(2):
        db = ResumeStore(path)
        with db.open_session() as session:
            assert session.get(ResumeVersion, 18).profile == {}
            assert {
                "applications",
                "application_events",
                "interview_records",
                "interview_attachments",
                "interview_questions",
                "interview_question_sources",
                "interview_tags",
            } <= set(inspect(db.engine).get_table_names())
        db.engine.dispose()
