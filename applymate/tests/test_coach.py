import pytest
from fastapi.testclient import TestClient
from api import app
from coach import core
from resume.profile_store import ResumeStore, get_resume_store
from test_matching import profile

BASE = "/api/career/coach/"


def fake(task, prompt, data):
    draft = {
        "approach": "先说思路",
        "answer": "我会考虑 {{skills}}。",
        "advice": "补充边界。",
    }
    if task == "report":
        return dict(
            summary="判断准确",
            dimensions=[
                dict(
                    dimension=x,
                    evaluation="清楚",
                    strength="明确",
                    issue="略短",
                    suggestion="举例",
                    step=0,
                    quote="聚合",
                )
                for x in data["dimensions"]
            ],
            strong=[0],
            improve=[],
            retry=[0],
            knowledge=["日志"],
            next_time="补充案例",
        )
    if task == "turn":
        return {
            "feedback": "说明如何核对日志。",
            "quote": "按天聚合",
            "followup": "按天聚合的依据是什么？",
        }
    if task == "chat":
        return {"text": f"对话上下文{len(data['recent'])}条"}
    if task == "answer":
        return {"draft": draft}
    if task == "bank":
        skill = data["resume"].get("skills", "")
        return {
            "questions": [
                dict(
                    draft=draft,
                    text=f"{skill} 如何用于{data['jd'] or data['job_title']}场景 {i}？",
                    category="技术问题",
                    ability="实践",
                    reason="检验实践能力",
                    requirement=data["jd"],
                    paths=["skills"] if skill else [],
                    history_ids=[h["record_id"] for h in data["history"]],
                    priority="高",
                    credibility="依据较强",
                    followups=["为什么？"],
                )
                for i in range(data["count"])
            ]
        }
    raise AssertionError(task)


@pytest.fixture
def client(tmp_path, monkeypatch):
    store = ResumeStore(tmp_path / "coach.sqlite3")
    store.save(profile_model("Python"))
    app.dependency_overrides[get_resume_store] = lambda: store
    monkeypatch.setattr(core, "ask", fake)
    try:
        with TestClient(
            app,
            base_url="http://127.0.0.1" + BASE,
            client=("127.0.0.1", 1234),
            headers={"X-ApplyMate-Workspace": "1"},
        ) as c:
            c.db = store
            yield c
    finally:
        app.dependency_overrides.pop(get_resume_store)
        store.engine.dispose()


def profile_model(skill):
    from resume.schemas import ResumeProfile

    return ResumeProfile.model_validate({**profile(), "skills": [skill]})


def plan(c, **kw):
    r = c.post("plans", json={"count": 2, "jd": "处理日志", **kw})
    assert r.status_code == 201, r.text[:300]
    return r.json()


def test_bank_context(client):
    a = plan(client)
    client.db.save(profile_model("Java"))
    b = plan(client)
    c = plan(client, jd="编写测试")
    assert len({x["questions"][0]["text"] for x in [a, b, c]}) == 3
    assert client.get("plans/" + a["id"]).json() == a
    assert plan(client, jd="")["warnings"]
    q = a["questions"][0]
    assert q["evidence"] == {"skills": "Python"} and q["source"] == "AI 预测"
    assert (
        client.put(
            "questions/" + q["question_id"] + "/mastery", json={"mastered": True}
        ).json()["mastered"]
        == 1
    )
    assert (
        client.get("plans", headers={"X-ApplyMate-Workspace": "0"}).status_code == 403
    )


def test_history_and_link(client):
    from career.applications import Application, now
    from career.records import InterviewRecord

    with client.db.open_session() as db, db.begin():
        a = Application(
            company="海岛",
            job_title="开发",
            url="",
            channel="",
            location="",
            status="待准备",
            created_at=now(),
            updated_at=now(),
        )
        db.add(a)
        db.flush()
        aid = a.id
        r = InterviewRecord(
            application_id=aid,
            title="公开面经",
            status="已入库",
            original="原件不传",
            reviewed={"questions": [{"text": "如何优化？"}]},
            created_at=now(),
            updated_at=now(),
        )
        db.add(r)
        db.flush()
        rid = r.id
    opt = dict(application_id=aid, history=[dict(record_id=rid, source="公开面经")])
    assert client.post("plans", json=opt).status_code == 403
    p = plan(client, **opt, history_consent=True)
    assert p["company"] == "海岛" and p["application_id"] == aid
    assert p["questions"][0]["history_ids"] == [rid] and p["history"][0][
        "excerpts"
    ] == ["如何优化？"]
    assert plan(client, application_id=aid)["history"] == []


def test_coach_model_failure(client, monkeypatch):
    def bad(*args):
        raise TimeoutError("private")

    monkeypatch.setattr(core, "ask", bad)
    r = client.post("plans", json={})
    assert r.status_code == 502 and "private" not in r.text
    assert client.get("plans").json() == []


def test_grounded_versions(client):
    q = plan(client)["questions"][0]
    path = "questions/" + q["question_id"]
    a = client.get(path + "/answers").json()[0]
    assert a["evidence"] == {"skills": "Python"} and "Python" in a["answer"]
    body = dict(answer="用户修改", approach="思路", advice="改进", version=1)
    assert client.put(path + "/answers", json=body).json()["version"] == 2
    assert client.put(path + "/answers", json=body).status_code == 409
    assert client.post(path + "/regenerate").json()["version"] == 3
    assert [a["version"] for a in client.get(path + "/answers").json()] == [3, 2, 1]
    assert client.db.get_master().version_id == 1


def test_invented_answer(client, monkeypatch):
    def madeup(*args):
        result = fake(*args)
        result["questions"][0]["draft"]["answer"] = "我主导了芯片研发，增长80%"
        return result

    monkeypatch.setattr(core, "ask", madeup)
    q = plan(client, count=1)["questions"][0]
    a = client.get("questions/" + q["question_id"] + "/answers").json()[0]
    assert "待补充" in a["answer"] and "芯片" not in a["answer"]


def test_chat(client):
    p = plan(client)
    base = "plans/" + p["id"]
    chat = client.post(base + "/chats").json()
    url = "chats/" + chat["id"]
    for i in range(5):
        chat = client.post(
            url + "/messages",
            json={"text": "准备项目", "updated_at": chat["updated_at"]},
        ).json()
        assert chat["messages"][-1]["text"] == f"对话上下文{min(6, i * 2)}条"
    msg = chat["messages"][-1]
    r = client.put(
        "messages/" + msg["id"], json={"text": "编辑后的笔记", "saved": True}
    )
    assert r.json()["edited"]
    assert (
        client.post(
            url + "/regenerate", json={"updated_at": chat["updated_at"]}
        ).status_code
        == 409
    )
    retry = client.post(
        url + "/regenerate", json={"updated_at": client.get(url).json()["updated_at"]}
    ).json()
    assert (
        len(retry["messages"]) == 10
        and client.get(base + "/notes").json()[0]["text"] == "编辑后的笔记"
    )
    assert client.delete(url).is_success and not client.get(base + "/notes").json()


def interview(c):
    p = plan(c)
    m = c.post("plans/" + p["id"] + "/mocks", json={"count": 2}).json()
    return "mocks/" + m["id"]


def test_interview_resume(client):
    url = interview(client)
    body = dict(step=0, text="按天聚合数据")
    m = client.post(url + "/turns", json=body).json()
    assert (
        m["followup"] and "按天聚合" in m["current"] and not m["turns"][0]["feedback"]
    )
    client.db.engine.dispose()
    assert client.get(url).json() == m
    assert client.post(url + "/turns", json=body).status_code == 409
    m = client.post(url + "/turns", json=dict(step=1, text="方便比较")).json()
    assert not m["followup"] and m["cursor"] == 1
    assert (
        client.post(url + "/turns", json=dict(step=2, text="排查重复")).json()["status"]
        == "待复盘"
    )
    assert client.delete(url).is_success and client.get(url).status_code == 404


def test_unrelated_and_practice(client):
    url = interview(client)
    m = client.post(url + "/turns", json=dict(step=0, text="直接访问数据库")).json()
    assert not m["followup"]
    p = plan(client)
    m = client.post(
        "plans/" + p["id"] + "/mocks",
        json={"mode": "自由练习", "question_id": p["questions"][0]["question_id"]},
    ).json()
    m = client.post(
        "mocks/" + m["id"] + "/turns", json=dict(step=0, text="按天聚合")
    ).json()
    assert m["status"] == "已完成" and m["turns"][0]["feedback"]


def test_feedback(client, monkeypatch):
    url = interview(client)
    assert client.post(url + "/report").status_code == 409
    client.post(url + "/turns", json={"step": 0, "text": "先聚合数据"})
    client.post(url + "/finish")
    with monkeypatch.context() as patch:

        def bad(*args):
            a = fake(*args)
            a["dimensions"][0]["quote"] = "不存在"
            return a

        patch.setattr(core, "ask", bad)
        assert client.post(url + "/report").status_code == 502
    result = client.post(url + "/report").json()
    assert (
        len(result["dimensions"]) == 6
        and result["dimensions"][-1]["evaluation"] == "未观察到"
    )
    assert client.get(url).json()["status"] == "已完成"
    monkeypatch.setattr(core, "ask", None)
    assert client.post(url + "/report").json() == result


@pytest.mark.parametrize("field", ["rationale", "feedback", "comment"])
def test_replay_compact_qwen_report(client, monkeypatch, field):
    url = interview(client)
    client.post(
        url + "/turns",
        json={
            "step": 0,
            "text": "我先去除重复预约，再按小时聚合预约记录，比较不同时段。",
        },
    )
    client.post(url + "/finish")
    data = [
        {
            "step": 0,
            "dimension": "回答完整度",
            "score": 45,
            "rationale": "仅提及去重和按小时聚合，缺失数据加载、异常值处理及优化建议环节。",
        },
        {
            "step": 0,
            "dimension": "逻辑结构",
            "score": 60,
            "rationale": "具备先清洗后分析的基本顺序，但缺乏明确的分步阐述框架。",
        },
        {
            "step": 0,
            "dimension": "岗位相关性",
            "score": 70,
            "rationale": "紧扣日志清洗与高峰分析场景，但未体现 Python 具体库或工具的使用。",
        },
        {
            "step": 0,
            "dimension": "事实和案例支撑",
            "score": 30,
            "rationale": "纯理论描述，未结合简历中的实际项目经验或具体数据指标佐证。",
        },
        {
            "step": 0,
            "dimension": "表达清晰度",
            "score": 75,
            "rationale": "语言简练易懂，无歧义，但过于简短导致信息密度不足。",
        },
    ]
    if field != "rationale":
        for row, score in zip(data, [3, 4, 4, 2, 4], strict=True):
            row[field] = row.pop("rationale")
            row["score"] = score if field == "feedback" else score * 2
        data[0][field] = (
            "覆盖了去重和按小时聚合两个步骤，但缺少数据加载、字段校验、缺失值处理等清洗前置环节。"
        )
    monkeypatch.setattr(core, "ask", lambda *args: data)
    d = client.post(url + "/report").json()
    assert d["compact"] and len(d["dimensions"]) == 6 and d["retry"] == [0]
    assert "事实和案例支撑" in d["knowledge"] and "表达清晰度" not in d["knowledge"]
    if field == "feedback":
        assert d["dimensions"][0]["strength"] == "覆盖了去重和按小时聚合两个步骤"
        assert "缺少数据加载" in d["dimensions"][0]["issue"]


def test_tailored_jd_snapshot(client, monkeypatch):
    from matching import jd

    monkeypatch.setattr(
        jd,
        "call_jd_model",
        lambda *_: jd.JDAnalysis(
            items=[
                dict(
                    requirement="数据清洗",
                    status="missing",
                    path="",
                    quote="",
                    suggestion="补充案例",
                )
            ]
        ),
    )

    def request(path, method="POST", **data):
        r = client.request(method, "http://127.0.0.1/api/" + path, json=data)
        assert r.is_success, r.text[:200]
        return r.json()

    key = request("matching/sessions", jd_only=True, jd_text="数据清洗")["session_id"]
    request("matching/sessions/" + key + "/jd/0", "PUT", value="虚构工具支持清洗")
    app = request(
        "career/applications", match_id=key, company="校招演示", job_title="测试"
    )

    def predict(task, prompt, data):
        assert (
            data["analysis"][0]["status"] == "missing"
            and "虚构工具支持清洗" in data["resume"]["projects[0].description"]
        )
        assert not any(k.startswith("personal_info") for k in data["resume"])
        return fake(task, prompt, data)

    monkeypatch.setattr(core, "ask", predict)
    p = plan(client, application_id=app["id"], jd="")
    assert p["tailored"] and p["jd"] == "数据清洗"
    request("matching/sessions/" + key + "/jd/0", "PUT", value="修改数据")
    assert client.get("plans/" + p["id"]).json() == p
    request("career/applications/" + app["id"], "DELETE")
    assert client.get("plans/" + p["id"]).json()["application_id"] is None


def test_expired_and_delete(client):
    from coach.mock import MockInterviewSession

    url = interview(client)
    with client.db.open_session() as db, db.begin():
        m = db.get(MockInterviewSession, url.split("/")[1])
        m.deadline = "2020-02-20T00:00:00+00:00"
        key = m.prep_id
    assert not client.get(url).json()["current"]
    assert (
        client.post(url + "/turns", json={"step": 0, "text": "超时回答"}).status_code
        == 409
    )
    assert not client.get(url).json()["turns"]
    assert (
        client.delete("plans/" + key).is_success and client.get(url).status_code == 404
    )


def test_stream_conversation_commits_only_complete_answers(client, monkeypatch):
    import json
    from coach import chat
    prep = plan(client)
    c = client.post('plans/' + prep['id'] + '/chats').json()
    url = 'chats/' + c['id']

    def post(payload, action='messages'):
        response = client.post(url + '/' + action, json=payload, headers={'Accept': 'application/x-ndjson'})
        assert response.headers['content-type'].startswith('application/x-ndjson')
        return [json.loads(line) for line in response.text.splitlines()]

    monkeypatch.setattr(chat, 'stream_reply', lambda data: iter(['先说明', '项目背景。']))
    events = post({'text': '怎么讲项目？', 'updated_at': c['updated_at']})
    assert [e['type'] for e in events] == ['ready', 'delta', 'delta', 'done']
    saved = client.get(url).json()
    assert events[-1]['conversation'] == saved
    assert saved['messages'][-1]['text'] == '先说明项目背景。'

    def interrupted(data):
        yield '部分文字'
        raise TimeoutError

    monkeypatch.setattr(chat, 'stream_reply', interrupted)
    assert post({'updated_at': saved['updated_at']}, 'regenerate')[-1]['type'] == 'error'
    monkeypatch.setattr(chat, 'stream_reply', lambda data: iter(['保证', '录用']))
    assert post({'text': '继续', 'updated_at': saved['updated_at']})[-1]['type'] == 'error'
    assert client.get(url).json() == saved
    monkeypatch.setattr(chat, 'stream_reply', lambda data: iter(['重新组织。']))
    revised = post({'updated_at': saved['updated_at']}, 'regenerate')[-1]['conversation']
    assert [m['text'] for m in revised['messages']] == ['怎么讲项目？', '重新组织。']


def test_chat_prefers_named_project_over_unrelated_facts():
    from types import SimpleNamespace
    from coach.chat import retrieve
    facts = {f'education[{i}].school': '模拟学校' for i in range(9)}
    facts.update({'projects[2].name': '星云平台', 'projects[2].role': '研发', 'projects[2].description': '负责数据核对'})
    prep = SimpleNamespace(facts=facts, company='', job_title='研发', language='中文', jd='', analysis=[], history=[])
    bank = [SimpleNamespace(text=label, details={'paths': []}) for label in ['甲', '乙', '丙', '星云平台遇到的难题']]
    result = retrieve(prep, bank, '如何介绍星云平台？', '模拟学校')
    assert result['questions'][0] == bank[-1].text
    assert result['resume']['projects[2].description'] == '负责数据核对'
