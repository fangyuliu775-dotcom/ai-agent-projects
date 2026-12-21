from datetime import datetime, UTC, timedelta
from test_matching import HEAD, AUTH, start, field, payload, profile
from resume.schemas import ResumeProfile
from matching.store import MatchJD
from test_career import JOB, wav

pytest_plugins = ("test_matching", "test_career")

ROOT = "/api/career/applications"


def test_identity_and_submit(local):
    c, store = local
    store.save(ResumeProfile.model_validate(profile()))
    page = payload([field(1, "姓名")])
    page["payload"]["page"]["job_title"] = None
    c.post("/api/integration/chrome/scan", json=page, headers=AUTH)
    assert c.post("/api/matching/sessions", headers=HEAD, json={}).status_code == 422
    report = start(c, [field(1, "姓名")])
    c.headers.update(HEAD)
    data = dict(
        company="青屿科技",
        job_title="软件工程师",
        match_id=report["session_id"],
        exported_at=datetime.now(UTC).isoformat(),
    )
    with store.open_session() as db, db.begin():
        db.add(MatchJD(session_id=report["session_id"], text="开发数据平台", items=[]))
    assert not c.get(ROOT).json()
    assert (
        c.post(ROOT + "/submit", json={**data, "company": "其余公司"}).status_code
        == 409
    )
    assert (
        c.post(ROOT + "/submit", json={**data, "job_title": "未识别"}).status_code
        == 422
    )
    prior = c.post(
        ROOT,
        json={"company": "青屿 科技", "job_title": "软件工程师", "location": "北京"},
    ).json()
    for _ in range(2):
        app = c.post(ROOT + "/submit", json=data).json()
        assert (
            app["status"] == "已投递"
            and app["id"] == prior["id"]
            and app["location"] == "北京"
        )
    assert len(c.get(ROOT).json()) == 1
    path = ROOT + "/" + app["id"]
    assert c.get(path + "/jd").json() == {"jd": "开发数据平台"}
    events = [r["name"] for r in c.get(path + "/events").json()]
    for name in ["发现岗位", "生成岗位专属简历", "完成网申", "分析 JD", "状态变更"]:
        assert events.count(name) == 1


def test_submit_distinguishes_duplicate_applications(local):
    c, store = local
    store.save(ResumeProfile.model_validate(profile()))
    report = start(c, [field(1, "姓名")])
    c.headers.update(HEAD)
    data = {"company": report["company"], "job_title": report["job_title"]}
    a, b = [c.post(ROOT, json=data).json() for _ in range(2)]
    body = {**data, "match_id": report["session_id"]}
    assert c.post(ROOT + "/submit", json=body).status_code == 409
    picked = c.post(ROOT + "/submit", json={**body, "application_id": a["id"]}).json()
    assert picked["id"] == a["id"] and picked["status"] == "已投递"
    assert (
        c.post(ROOT + "/submit", json={**body, "application_id": b["id"]}).status_code
        == 409
    )
    assert not any(
        t["name"] == "完成网申" for t in c.get(ROOT + "/" + b["id"] + "/events").json()
    )


def test_interview_record_link(client):
    a, b = [client.post("applications", json=JOB).json()["id"] for _ in range(2)]
    path = "applications/" + a
    data = dict(
        stage="参加",
        round_name="一面",
        method="视频面试",
        occurred_at=(datetime.now(UTC) + timedelta(days=1)).isoformat(),
    )
    assert client.post(path + "/rounds", json=data).status_code == 422
    assert (
        client.post(path + "/rounds", json={**data, "stage": "预约"}).json()["name"]
        == "预约一面"
    )
    data["occurred_at"] = datetime.now(UTC).isoformat()
    t = client.post(path + "/rounds", json=data).json()
    assert client.post(path + "/rounds", json=data).json()["id"] == t["id"]
    form = dict(title="一面", event_id=t["id"], application_id=a, original="测试复盘")
    assert client.post("records", data={**form, "application_id": b}).status_code == 409
    assert (
        client.post(
            "records", data=form, files={"file": ("bad.wav", b"abc")}
        ).status_code
        == 403
    )
    assert not client.get("records").json()
    record = client.post("records", data=form).json()
    assert client.post("records", data=form).status_code == 409
    assert record["application_id"] == a
    assert (
        client.put(
            "records/" + record["id"], json=dict(title="一面", application_id=b)
        ).status_code
        == 409
    )
    assert [
        x["record_id"]
        for x in client.get(path + "/events").json()
        if x["name"] == "参加一面"
    ] == [record["id"]]
    assert client.get("applications").json()[0]["status"] == "等待反馈"


def test_round_with_authorized_audio(client):
    job = client.post("applications", json=JOB).json()["id"]
    path = "applications/" + job
    t = client.post(
        path + "/rounds",
        json=dict(
            stage="参加", round_name="二面", occurred_at=datetime.now(UTC).isoformat()
        ),
    ).json()
    record = client.post(
        "records",
        data=dict(title="二面", event_id=t["id"], application_id=job, authorized=True),
        files={"file": ("interview.wav", wav())},
    ).json()
    timeline = client.get(path + "/events").json()
    item = next(row for row in timeline if row["id"] == t["id"])
    assert (
        item["record_id"] == record["id"]
        and item["file_id"] == record["files"][0]["id"]
    )
    assert client.get("files/" + item["file_id"]).content == wav()
