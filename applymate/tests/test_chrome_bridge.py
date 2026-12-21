import json

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import chrome_bridge
from bridge_protocol import MAX_MESSAGE

TOKEN = "test-token-" + "A" * 40
AUTH = {"Authorization": f"Bearer {TOKEN}"}
BASE = "/api/integration/chrome"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("APPLYMATE_BRIDGE_TOKEN", TOKEN)
    monkeypatch.setattr(chrome_bridge, "classify_fields", lambda _: None)
    app = FastAPI()
    app.include_router(chrome_bridge.create_bridge_router())
    with TestClient(app, base_url="http://127.0.0.1:8000", client=("127.0.0.1", 54321)) as local:
        yield local


def message():
    return {
        "type": "scan_result", "request_id": "scan-1", "payload": {
            "page": {"url": "https://example.test/jobs/1", "domain": "example.test", "title": "招聘", "company": None, "job_title": None},
            "fields": [{"field_key": "field_001", "label": "姓名", "type": "text", "required": True, "placeholder": None,
                        "name": "name", "id": None, "options": [], "group": None, "label_source": "label", "confidence": 0.98,
                        "locator": {"steps": [{"kind": "element", "selector": "html:nth-of-type(1) > input:nth-of-type(1)"}]}}],
            "summary": {"total": 1, "required": 1, "optional": 0, "unidentified": 0}, "warnings": [],
        },
    }


def test_resending_same_page_replaces_latest_and_can_be_cleared(client):
    assert client.get(f"{BASE}/latest", headers=AUTH).json() is None
    first = message()
    assert client.post(f"{BASE}/scan", headers=AUTH, json=first).json()["request_id"] == "scan-1"
    second = {**first, "request_id": "scan-2"}
    assert client.post(f"{BASE}/scan", headers=AUTH, json=second).status_code == 200
    latest = client.get(f"{BASE}/latest", headers=AUTH).json()
    assert latest["request_id"] == "scan-2" and latest["payload"] == first["payload"] and latest["received_at"]
    assert client.delete(f"{BASE}/latest", headers=AUTH).status_code == 204
    assert client.get(f"{BASE}/latest", headers=AUTH).json() is None


def test_jobs_are_grouped_and_a_rescan_updates_the_same_card(client, monkeypatch):
    monkeypatch.setattr(chrome_bridge, "classify_fields", lambda _: {"field_001": "skills"})
    first = message()
    first["payload"]["page"].update(company="青屿科技", job_title="后端工程师")
    assert client.post(f"{BASE}/scan", headers=AUTH, json=first).status_code == 200
    job = client.get(f"{BASE}/jobs", headers=AUTH).json()[0]
    assert job["arrangement_status"] == "ai" and "fields" not in job
    job_id = job["job_id"]

    second = message()
    second["request_id"] = "scan-2"
    second["payload"]["page"].update(company="青屿科技", job_title="前端工程师", url="https://example.test/jobs/2")
    assert client.post(f"{BASE}/scan", headers=AUTH, json=second).status_code == 200

    first["request_id"] = "scan-3"
    first["payload"]["fields"][0]["label"] = "原姓名"
    assert client.post(f"{BASE}/scan", headers=AUTH, json=first).status_code == 200
    jobs = client.get(f"{BASE}/jobs", headers=AUTH).json()
    assert len(jobs) == 2 and jobs[0]["job_id"] == job_id and jobs[1]["page"]["job_title"] == "前端工程师"
    saved = client.get(f"{BASE}/jobs/{job_id}", headers=AUTH).json()
    assert saved["request_id"] == "scan-3"
    assert saved["arrangement"] == {"status": "ai", "categories": {"field_001": "skills"}}
    assert saved["payload"] == first["payload"]
    assert client.get(f"{BASE}/jobs/{job_id}").status_code == 401

    assert client.delete(f"{BASE}/latest", headers=AUTH).status_code == 204
    assert client.get(f"{BASE}/jobs", headers=AUTH).json() == []
    assert client.get(f"{BASE}/jobs/{job_id}", headers=AUTH).json() is None


def test_edit_and_delete_individual_jobs_without_changing_the_scan_group(client):
    first = message()
    first["payload"]["page"].update(company="网页原公司", job_title="网页原岗位")
    second = message()
    second["request_id"] = "scan-2"
    second["payload"]["page"]["url"] = "https://example.test/jobs/2"
    assert client.post(f"{BASE}/scan", headers=AUTH, json=first).status_code == 200
    first_id = client.get(f"{BASE}/latest", headers=AUTH).json()["job_id"]
    assert client.post(f"{BASE}/scan", headers=AUTH, json=second).status_code == 200
    second_id = client.get(f"{BASE}/latest", headers=AUTH).json()["job_id"]
    target = f"{BASE}/jobs/{first_id}"
    names = {"company": " 修改后的公司 ", "job_title": "修改后的岗位"}
    assert client.patch(target, json=names).status_code == 401
    assert client.delete(target).status_code == 401
    assert client.patch(target, headers=AUTH, json={**names, "value": "extra"}).status_code == 422
    assert client.patch(target, headers=AUTH, json={**names, "company": "x" * 301}).status_code == 422
    assert client.patch(target, headers=AUTH, json=names).status_code == 204

    first["request_id"] = "scan-3"
    first["payload"]["fields"][0]["label"] = "申请人姓名"
    assert client.post(f"{BASE}/scan", headers=AUTH, json=first).status_code == 200
    listed = client.get(f"{BASE}/jobs", headers=AUTH).json()
    assert [item["job_id"] for item in listed] == [first_id, second_id]
    assert listed[0]["page"]["company"] == "修改后的公司"
    latest = client.get(f"{BASE}/latest", headers=AUTH).json()
    assert client.get(target, headers=AUTH).json() == latest
    assert latest["payload"]["page"]["job_title"] == "修改后的岗位"
    assert latest["payload"]["page"]["url"] == first["payload"]["page"]["url"]
    assert latest["payload"]["fields"] == first["payload"]["fields"]

    assert client.delete(target, headers=AUTH).status_code == 204
    assert client.patch(target, headers=AUTH, json=names).status_code == 404
    assert client.get(f"{BASE}/latest", headers=AUTH).json()["job_id"] == second_id
    assert client.post(f"{BASE}/scan", headers=AUTH, json=first).status_code == 200
    latest = client.get(f"{BASE}/latest", headers=AUTH).json()
    assert latest["job_id"] != first_id
    assert latest["payload"]["page"]["company"] == "网页原公司"


@pytest.mark.parametrize("replacement", [False, True])
def test_analysis_cannot_restore_cleared_or_overwritten_scan(monkeypatch, replacement):
    bridge = chrome_bridge.MemoryBridge()
    scan = chrome_bridge.ScanMessage.model_validate(message())
    entry, pending = bridge.store(scan)
    assert pending

    def during_model_call(_):
        if replacement:
            bridge.store(scan.model_copy(update={"request_id": "new-scan"}))
        else:
            bridge.clear()
        return {"field_001": "skills"}

    monkeypatch.setattr(chrome_bridge, "classify_fields", during_model_call)
    bridge.arrange(entry, scan)
    if replacement:
        assert bridge.get_latest()["request_id"] == "new-scan"
        assert bridge.get_latest()["arrangement"]["categories"] == {"field_001": "personal"}
    else:
        assert bridge.get_latest() is None


def test_local_grouping_keeps_options_when_model_unavailable(client):
    scan = message()
    scan["payload"]["fields"][0].update(label="毕业院校", type="select", options=[{"label": "其他院校"}])
    assert client.post(f"{BASE}/scan", headers=AUTH, json=scan).status_code == 200
    latest = client.get(f"{BASE}/latest", headers=AUTH).json()
    assert latest["arrangement"] == {"status": "local", "categories": {"field_001": "education"}}
    assert latest["payload"] == scan["payload"]


def test_only_recent_jobs_are_kept_and_unknown_jobs_use_distinct_pages(client, monkeypatch):
    monkeypatch.setattr(chrome_bridge, "MAX_JOBS", 2)
    for number in range(1, 4):
        scan = message()
        scan["payload"]["page"]["url"] = f"https://example.test/jobs/{number}"
        assert client.post(f"{BASE}/scan", headers=AUTH, json=scan).status_code == 200
        if number == 1:
            oldest = client.get(f"{BASE}/jobs", headers=AUTH).json()[0]["job_id"]
    jobs = client.get(f"{BASE}/jobs", headers=AUTH).json()
    assert len(jobs) == 2 and oldest not in [job["job_id"] for job in jobs]
    assert client.get(f"{BASE}/jobs/{oldest}", headers=AUTH).json() is None


def test_authentication_protects_writes_reads_and_delete(client):
    assert client.post(f"{BASE}/scan", headers={"Authorization": "Bearer wrong"}, json=message()).status_code == 401
    assert client.get(f"{BASE}/latest", headers=AUTH).json() is None
    assert client.get(f"{BASE}/status").status_code == 401
    assert client.get(f"{BASE}/latest").status_code == 401
    assert client.delete(f"{BASE}/latest").status_code == 401
    assert client.get(f"{BASE}/status", headers={**AUTH, "Host": "example.test"}).status_code == 403


def test_presence_tracks_disconnect_and_expiration(client, monkeypatch):
    now = 10
    monkeypatch.setattr(chrome_bridge, "monotonic", lambda: now)
    def pulse(session, connected):
        assert client.post(f"{BASE}/presence", headers=AUTH, json={"session_id": session * 32, "connected": connected}).status_code == 204
    pulse("a", True)
    pulse("b", True)
    pulse("a", False)
    assert client.get(f"{BASE}/status", headers=AUTH).json()["connected"]
    now += chrome_bridge.TTL_SECONDS + 1
    status = client.get(f"{BASE}/status", headers=AUTH).json()
    assert status["connected"] is False and status["last_communication_at"]


@pytest.mark.parametrize("name,value", [("value", "synthetic_answer"), ("files", ["sensitive.pdf"]), ("label", "验证码"), ("name", "cvv"), ("placeholder", "/Users/alice/Documents/resume.pdf"), ("label", "file:///home/alice/cv.pdf")])
def test_answer_file_and_sensitive_metadata_never_stored(client, name, value):
    data = message()
    data["payload"]["fields"][0][name] = value
    response = client.post(f"{BASE}/scan", headers=AUTH, json=data)
    assert response.status_code == 422
    assert str(value) not in response.text
    assert client.get(f"{BASE}/latest", headers=AUTH).json() is None


@pytest.mark.parametrize("url", ["file:///example.test/cv.pdf", "javascript:alert(0)", "https://example.test/?answer=private", "https://admin:code@example.test/", "https://example.test/#private"])
def test_restricts_url_to_public_http_location(client, url):
    data = message()
    data["payload"]["page"]["url"] = url
    assert client.post(f"{BASE}/scan", headers=AUTH, json=data).status_code == 422


def test_rejects_inconsistent_summary_excess_fields_and_arbitrary_locator(client):
    for mutate in (
        lambda p: p["summary"].update(total=3),
        lambda p: p["fields"].extend(p["fields"] * 301),
        lambda p: p["fields"][0]["locator"]["steps"][0].update(selector="input[value=private]"),
        lambda p: p["fields"][0].update(label="a" * 301),
    ):
        data = message()
        mutate(data["payload"])
        assert client.post(f"{BASE}/scan", headers=AUTH, json=data).status_code == 422


def test_rejects_invalid_json_and_oversized_stream(client):
    headers = {**AUTH, "Content-Type": "application/json"}
    for body in (b"{", b"\xff", b'{"type":"scan_result","type":"heartbeat"}', b'{"a":NaN}'):
        assert client.post(f"{BASE}/scan", headers=headers, content=body).status_code == 422
    assert client.post(f"{BASE}/scan", headers=headers, content=b" " * (MAX_MESSAGE + 1)).status_code == 413
    def chunks():
        yield b" " * MAX_MESSAGE
        yield b"x"
    assert client.post(f"{BASE}/scan", headers=headers, content=chunks()).status_code == 413
    assert json.loads(client.get(f"{BASE}/latest", headers=AUTH).content) is None
