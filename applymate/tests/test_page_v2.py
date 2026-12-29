"""Unit tests for V2 AI-Native whole-page understanding agent and bridge route."""

import json
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from bridge_protocol import V2UnderstandRequest
from chrome_bridge import MemoryBridge, create_bridge_router
import page_v2


def _make_request():
    return V2UnderstandRequest(
        type="v2_understand_request",
        request_id="req_v2_001",
        pass_index=1,
        page_domain="example.com",
        page_title="职位：AI 产品经理 | 公司：星途科技",
        outline=[
            "## 基本信息",
            "  *姓名 [e1] input(text) placeholder=\"请输入姓名\"",
            "  *性别 [e2] radio \"男\" | [e3] radio \"女\"",
            "  最高学历 [e4] combobox placeholder=\"请选择\"",
            "  银行卡号 [e5] input(text)",
            "## 工作经历",
            "  [e6] btn [+图标] \"添加工作经历\"",
        ],
        node_ids=["e1", "e2", "e3", "e4", "e5", "e6"],
        raw_html_chars=48000,
    )


def _mock_client(payload: dict):
    class FakeCompletions:
        def create(self, **kwargs):
            return SimpleNamespace(
                choices=[SimpleNamespace(finish_reason="stop", message=SimpleNamespace(content=json.dumps(payload, ensure_ascii=False)))],
                usage=SimpleNamespace(prompt_tokens=320, completion_tokens=180, total_tokens=500),
            )

    class FakeClient:
        def __init__(self):
            self.chat = SimpleNamespace(completions=FakeCompletions())

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    return FakeClient()


def test_v2_understand_sanitizes_hallucinated_ids_and_private_fields(monkeypatch):
    monkeypatch.setattr(page_v2, "load_settings", lambda: {
        "DASHSCOPE_API_KEY": "k", "DASHSCOPE_BASE_URL": "http://127.0.0.1", "DASHSCOPE_MODEL": "mock-qwen"
    })
    raw_model_output = {
        "company": "星途科技",
        "job_title": "AI 产品经理",
        "page_summary": "本页包含基本信息和待展开的工作经历栏目，其中姓名和性别为必填项。",
        "sections": [
            {"title": "基本信息", "status": "has_fields", "expand_node_id": None, "expand_kind": None},
            {"title": "工作经历", "status": "empty", "expand_node_id": "e6", "expand_kind": "add"},
            {"title": "虚假栏目", "status": "empty", "expand_node_id": "e999", "expand_kind": "add"},
        ],
        "fields": [
            {
                "label": "姓名", "section_title": "基本信息", "entry_index": 1, "field_type": "text",
                "required": True, "semantic_key": "name", "control_node_ids": ["e1", "e999"],
                "options": [], "needs_option_probe": False, "format_hint": None,
            },
            {
                "label": "性别", "section_title": "基本信息", "entry_index": 1, "field_type": "radio",
                "required": True, "semantic_key": "manual", "control_node_ids": ["e2", "e3"],
                "options": ["男", "女"], "needs_option_probe": False, "format_hint": None,
            },
            {
                "label": "最高学历", "section_title": "基本信息", "entry_index": 1, "field_type": "combobox",
                "required": False, "semantic_key": "degree", "control_node_ids": ["e4"],
                "options": [], "needs_option_probe": True, "format_hint": None,
            },
            {
                "label": "银行卡号", "section_title": "基本信息", "entry_index": 1, "field_type": "text",
                "required": False, "semantic_key": "unknown", "control_node_ids": ["e5"],
                "options": [], "needs_option_probe": False, "format_hint": None,
            },
            {
                "label": "幻觉字段", "section_title": "基本信息", "entry_index": 1, "field_type": "text",
                "required": False, "semantic_key": "unknown", "control_node_ids": ["e888"],
                "options": [], "needs_option_probe": False, "format_hint": None,
            },
        ],
        "risk_areas": [{"label": "提交申请", "reason": "submit_or_nav"}],
    }
    monkeypatch.setattr(page_v2, "create_model_client", lambda *a, **k: _mock_client(raw_model_output))
    reply = page_v2.understand_page(_make_request())
    assert reply.status == "ok"
    assert reply.company == "星途科技"
    assert reply.job_title == "AI 产品经理"
    # Valid expand node kept, hallucinated e999 stripped
    assert reply.sections[1].expand_node_id == "e6"
    assert reply.sections[2].expand_node_id is None
    # Private field (银行卡号) and hallucinated-only field (幻觉字段) dropped; e999 stripped from 姓名
    assert [f.label for f in reply.fields] == ["姓名", "性别", "最高学历"]
    assert reply.fields[0].control_node_ids == ["e1"]
    assert reply.fields[1].options == ["男", "女"]
    assert reply.fields[2].needs_option_probe is True
    assert reply.fields[2].semantic_key == "degree"
    assert reply.fields[2].semantic_label == "学历或学位"
    assert any(r.label == "银行卡号" and r.reason == "sensitive" for r in reply.risk_areas)
    assert reply.metrics.total_tokens == 500


def test_v2_bridge_endpoint(monkeypatch):
    token = "a" * 40
    monkeypatch.setenv("APPLYMATE_BRIDGE_TOKEN", token)
    monkeypatch.setattr(page_v2, "load_settings", lambda: {
        "DASHSCOPE_API_KEY": "k", "DASHSCOPE_BASE_URL": "http://127.0.0.1", "DASHSCOPE_MODEL": "mock-qwen"
    })
    monkeypatch.setattr(page_v2, "create_model_client", lambda *a, **k: _mock_client({
        "company": "星途科技", "job_title": "AI 产品经理", "page_summary": "测试总结",
        "sections": [], "fields": [], "risk_areas": [],
    }))
    app = FastAPI()
    state = MemoryBridge()
    app.include_router(create_bridge_router(state))
    client = TestClient(app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000))
    headers = {"Authorization": f"Bearer {token}", "X-ApplyMate-Session": "b" * 32}
    res_p = client.post("/api/integration/chrome/presence", json={"session_id": "b" * 32, "connected": True}, headers=headers)
    assert res_p.status_code == 204
    res = client.post("/api/integration/chrome/v2/understand", json=_make_request().model_dump(), headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["company"] == "星途科技"
    assert body["page_summary"] == "测试总结"


def test_v2_compact_wire_keys(monkeypatch):
    monkeypatch.setattr(page_v2, "load_settings", lambda: {
        "DASHSCOPE_API_KEY": "k", "DASHSCOPE_BASE_URL": "http://127.0.0.1", "DASHSCOPE_MODEL": "mock-qwen"
    })
    compact_payload = {
        "c": "星途科技",
        "j": "AI 产品经理",
        "sum": "包含基本信息与待展开的工作经历。",
        "sec": [{"t": "工作经历", "st": "empty", "ex": "e6", "ek": "add"}],
        "fld": [{"l": "姓名", "g": "基本信息", "i": 1, "t": "text", "r": True, "k": "name", "n": ["e1"], "o": [], "p": False, "h": None}],
        "rsk": [{"l": "提交", "r": "submit_or_nav"}],
    }
    monkeypatch.setattr(page_v2, "create_model_client", lambda *a, **k: _mock_client(compact_payload))
    reply = page_v2.understand_page(_make_request())
    assert reply.status == "ok"
    assert reply.sections[0].expand_node_id == "e6"
    assert reply.fields[0].label == "姓名"
    assert reply.fields[0].semantic_key == "name"
    assert reply.fields[0].required is True


def test_install_host_replaces_symlinked_internal_dir(tmp_path):
    import importlib.util
    from pathlib import Path

    spec = importlib.util.spec_from_file_location(
        "install_host_mod",
        Path(__file__).resolve().parents[1] / "native-host" / "scripts" / "install_host.py",
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    src = tmp_path / "src_internal"
    dst = tmp_path / "dst_internal"
    (src / "framework").mkdir(parents=True)
    (src / "framework" / "Python").write_text("v2", encoding="utf-8")
    (src / "Python").symlink_to("framework/Python")
    # Simulate an existing previous installation containing the same symlink
    mod.replace_directory(src, dst)
    assert (dst / "Python").is_symlink()
    # Second upgrade install must NOT fail with FileExistsError
    (src / "framework" / "Python").write_text("v3", encoding="utf-8")
    mod.replace_directory(src, dst)
    assert (dst / "Python").is_symlink()
    assert (dst / "Python").read_text(encoding="utf-8") == "v3"


def test_attachment_store_crud_chunking_and_matching(tmp_path):
    import base64
    from resume.attachments import AttachmentStore, AttachmentUpload, CHUNK_RAW_BYTES, router as att_router
    from resume.profile_store import ResumeStore, get_resume_store

    store = ResumeStore(tmp_path / "att.sqlite3")
    att = AttachmentStore(store)
    raw_pdf = b"%PDF-1.4\n" + (b"ApplyMateResumeChunkData" * 14000)  # > 330 KiB -> 2 chunks
    assert len(raw_pdf) > CHUNK_RAW_BYTES

    saved_pdf = att.save(AttachmentUpload(
        kind="resume",
        label="附件简历",
        filename="林星河_简历.pdf",
        data_b64=base64.b64encode(raw_pdf).decode("ascii"),
    ))
    saved_photo = att.save(AttachmentUpload(
        kind="photo",
        label="一寸证件照",
        filename="photo.png",
        data_b64=base64.b64encode(b"\x89PNG\r\n\x1a\nFAKEPNG").decode("ascii"),
    ))
    assert len(att.list()) == 2
    assert att.match_for_field("请上传个人简历", [".pdf", ".docx"]).id == saved_pdf.id
    assert att.match_for_field("上传一寸照片", [".png", ".jpg"]).id == saved_photo.id
    # Incompatible accept filter must not falsely match PDF to an image-only input
    assert att.match_for_field("作品集", [".png", ".jpg"]) is None

    # Verify chunked reading reconstructs exact original bytes
    c0 = att.read_chunk(saved_pdf.id, 0)
    assert c0 and c0["total_chunks"] == 2
    c1 = att.read_chunk(saved_pdf.id, 1)
    assert c1
    rebuilt = base64.b64decode(c0["data_b64"]) + base64.b64decode(c1["data_b64"])
    assert rebuilt == raw_pdf

    # Verify HTTP API routes
    app = FastAPI()
    app.dependency_overrides[get_resume_store] = lambda: store
    app.include_router(att_router)
    client = TestClient(app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000))
    res = client.get("/api/resume/attachments")
    assert res.status_code == 200
    assert len(res.json()) == 2
    del_res = client.delete(f"/api/resume/attachments/{saved_photo.id}")
    assert del_res.status_code == 204
    assert len(att.list()) == 1


def test_v2_fill_planner_expand_fill_and_file_matching(tmp_path, monkeypatch):
    import base64
    from bridge_protocol import ScanPayload, V2FillPlanRequest
    from matching.store import MatchStore
    from matching.workflow import run_match
    import page_fill_v2
    from resume.attachments import AttachmentStore, AttachmentUpload
    from resume.profile_store import ResumeStore
    from resume.schemas import Education, PersonalInfo, Project, ResumeProfile

    store = ResumeStore(tmp_path / "fillv2.sqlite3")
    profile = ResumeProfile(
        personal_info=PersonalInfo(name="林星河", email="lin@example.com", phone="13800138000", location="上海", linkedin=None, website=None),
        summary="专注 AI 产品落地",
        education=[
            Education(school="示例大学", degree="硕士", major="计算机科学", start_date="2023-09", end_date="2026-06", gpa=None, relevant_coursework=[]),
            Education(school="本科大学", degree="本科", major="软件工程", start_date="2019-09", end_date="2023-06", gpa=None, relevant_coursework=[]),
        ],
        experience=[],
        projects=[
            Project(name="项目A", role="负责人", start_date="2025-01", end_date="至今", description=["A描述"], technologies=[]),
            Project(name="项目B", role="核心成员", start_date="2024-05", end_date="2024-12", description=["B描述"], technologies=[]),
            Project(name="项目C", role="成员", start_date="2023-10", end_date="2024-04", description=["C描述"], technologies=[]),
        ],
        skills=[],
        certifications=[],
        awards=[],
        languages=[],
        additional_sections=[],
    )
    ver = store.save(profile)
    att = AttachmentStore(store)
    saved_pdf = att.save(AttachmentUpload(
        kind="resume", label="附件简历", filename="林星河.pdf",
        data_b64=base64.b64encode(b"%PDF-1.4 sample").decode("ascii"),
    ))
    scan = ScanPayload.model_validate({
        "page": {"url": "http://127.0.0.1/job", "domain": "127.0.0.1", "title": "投递", "company": "测试公司", "job_title": "AI PM"},
        "fields": [{
            "field_key": "field_001", "label": "姓名", "type": "text", "required": True,
            "placeholder": None, "name": None, "id": None, "options": [], "group": None,
            "label_source": "visual_label", "confidence": 0.9,
            "locator": {"steps": [{"kind": "element", "selector": "html:nth-of-type(1) > body:nth-of-type(1) > input:nth-of-type(1)"}]},
        }],
        "summary": {"total": 1, "required": 1, "optional": 0, "unidentified": 0},
        "warnings": [],
    })
    from datetime import UTC, datetime
    import matching.agent as matching_agent
    from config import ModelConfigurationError
    monkeypatch.setattr(matching_agent, "call_matching_agent_model", lambda p: (_ for _ in ()).throw(ModelConfigurationError("offline")))
    ms = MatchStore(store)
    out = run_match(scan, ver, {})
    report = ms.create(out, datetime.now(UTC))

    monkeypatch.setattr(page_fill_v2, "load_settings", lambda: {
        "DASHSCOPE_API_KEY": "k", "DASHSCOPE_BASE_URL": "http://127.0.0.1", "DASHSCOPE_MODEL": "mock-qwen"
    })
    # Phase 1: expand (also tests string clicks "2", bracketed "[e10]", and kind normalization!)
    monkeypatch.setattr(page_fill_v2, "create_model_client", lambda *a, **k: _mock_client({
        "expand": [
            {"node_id": "[e10]", "section": "项目经历", "clicks": "2", "kind": "click"},
            {"node_id": "e999", "section": "幻觉", "clicks": 1, "kind": "add"},
            {"node_id": "e11", "section": "提交申请", "clicks": 1, "kind": "add"},
        ]
    }))
    req_exp = V2FillPlanRequest(
        type="v2_fill_plan_request", request_id="r_exp", session_id=report.session_id,
        phase="expand", page_domain="127.0.0.1", page_title="投递",
        outline=["## 项目经历", "  [e10] btn \"添加项目\"", "  [e11] btn \"提交\""],
        node_ids=["e10", "e11"],
    )
    rep_exp = page_fill_v2.plan_fill_v2(req_exp, store)
    assert rep_exp.status == "ok"
    assert len(rep_exp.expand_actions) == 1
    assert rep_exp.expand_actions[0].node_id == "e10"
    assert rep_exp.expand_actions[0].clicks == 2

    # Phase 2: fill + type aliases (date-input -> text, switch -> checkbox) + file reminders
    monkeypatch.setattr(page_fill_v2, "create_model_client", lambda *a, **k: _mock_client({
        "fill": [
            {"n": ["[e1]"], "l": "姓名", "t": "text", "v": ["林星河"], "p": []},
            {"n": ["e5"], "l": "开始时间", "t": "date-input", "v": ["2023-09"], "p": []},
            {"n": ["e2"], "l": "银行卡号", "t": "text", "v": ["62220000"], "p": []},
        ],
        "files": [
            {"n": "e3", "l": "附件简历", "a": [".pdf", ".docx"]},
            {"n": "e4", "l": "作品集", "a": [".pdf", ".pptx"]},
        ],
    }))
    req_fill = V2FillPlanRequest(
        type="v2_fill_plan_request", request_id="r_fill", session_id=report.session_id,
        phase="fill", page_domain="127.0.0.1", page_title="投递",
        outline=["[e1] input(text)", "[e2] input(text)", "[e3] file", "[e4] file", "[e5] date-input"],
        node_ids=["e1", "e2", "e3", "e4", "e5"],
    )
    rep_fill = page_fill_v2.plan_fill_v2(req_fill, store)
    assert rep_fill.status == "ok"
    assert [a.label for a in rep_fill.fill_actions] == ["姓名", "开始时间"]
    assert rep_fill.fill_actions[1].kind == "text"
    assert len(rep_fill.file_reminders) == 2
    assert rep_fill.file_reminders[0].attachment_id == saved_pdf.id
    assert rep_fill.file_reminders[1].attachment_id is None

    # Phase 3: AI post-fill verify catches missed [空] field and returns verify_summary
    monkeypatch.setattr(page_fill_v2, "create_model_client", lambda *a, **k: _mock_client({
        "summary": "AI 巡检发现 1 处空项已自动补填",
        "expand": [],
        "fill": [{"n": ["e5"], "l": "开始时间", "t": "date-input", "v": ["2023-09"], "p": []}],
        "files": [],
    }))
    req_ver = V2FillPlanRequest(
        type="v2_fill_plan_request", request_id="r_ver", session_id=report.session_id,
        phase="verify", page_domain="127.0.0.1", page_title="投递",
        outline=["[e1] input(text) [已填]", "[e5] date-input [空]"],
        node_ids=["e1", "e5"],
    )
    rep_ver = page_fill_v2.plan_fill_v2(req_ver, store)
    assert rep_ver.status == "ok"
    assert rep_ver.verify_summary == "AI 巡检发现 1 处空项已自动补填"
    assert [a.label for a in rep_ver.fill_actions] == ["开始时间"]


def test_rag_taxonomy_and_live_option_resolver_for_gis_major(tmp_path, monkeypatch):
    from bridge_protocol import V2OptionQuery, V2ResolveOptionsRequest
    from matching.education import education_answer
    from matching.form_skill import retrieve, retrieve_taxonomy
    import page_fill_v2
    from resume.profile_store import ResumeStore
    from resume.schemas import Education, PersonalInfo, ResumeProfile

    # 1. Expanded RAG fields.json distinguishes 项目描述 vs 项目职责 vs 项目成果
    assert retrieve("项目经历", "项目描述")[0][1] == "project_details"
    assert retrieve("项目经历", "项目职责")[0][1] == "project_duties"
    assert retrieve("项目经历", "项目成果")[0][1] == "project_results"
    assert retrieve("工作经历", "工作职责")[0][1] == "work_duties"
    assert retrieve("教育经历", "所学专业")[0][1] == "major"

    # 2. RAG taxonomy hints map 地理信息科学 -> 地理学 / 地理科学类 / 理学
    hints = retrieve_taxonomy("专业", "地理信息科学", ["哲学", "经济学", "地理学", "计算机科学与技术"])
    assert any("地理学" in h for h in hints)

    # 3. Deterministic education_answer maps 地理信息科学 -> 地理学 even on combobox!
    from bridge_protocol import ScanField
    field = ScanField.model_validate({
        "field_key": "field_001", "label": "专业", "type": "combobox", "required": True,
        "placeholder": None, "name": None, "id": None,
        "options": [{"label": o} for o in ["哲学", "经济学", "地理学", "计算机科学与技术"]],
        "group": "教育经历", "label_source": "visual_label", "confidence": 0.9,
        "locator": {"steps": [{"kind": "element", "selector": "html:nth-of-type(1) > body:nth-of-type(1) > div:nth-of-type(1)"}]},
    })
    ans = education_answer({"school": "示例大学", "degree": "本科", "major": "地理信息科学"}, "major", field)
    assert ans == "地理学"

    # 4. Live AI Option Resolver resolves 地理信息科学 -> 地理学 (both AI path and offline RAG fallback!)
    store = ResumeStore(tmp_path / "opt.sqlite3")
    store.save(ResumeProfile(
        personal_info=PersonalInfo(name="林星河", email="lin@example.com", phone="13800138000", location="上海", linkedin=None, website=None),
        summary=None,
        education=[Education(school="示例大学", degree="本科", major="地理信息科学", start_date="2020-09", end_date="2024-06", gpa=None, relevant_coursework=[])],
        experience=[], projects=[], skills=[], certifications=[], awards=[], languages=[], additional_sections=[],
    ))
    req = V2ResolveOptionsRequest(
        type="v2_resolve_options_request", request_id="r_opt_1", session_id=None,
        queries=[V2OptionQuery(
            field_key="ai_005", label="所学专业", desired=["地理信息科学"],
            options=["哲学", "经济学", "地理学", "物理学"], is_multi=False, has_branches=False,
        )],
    )
    monkeypatch.setattr(page_fill_v2, "load_settings", lambda: {
        "DASHSCOPE_API_KEY": "k", "DASHSCOPE_BASE_URL": "http://127.0.0.1", "DASHSCOPE_MODEL": "mock-qwen"
    })
    monkeypatch.setattr(page_fill_v2, "create_model_client", lambda *a, **k: _mock_client({
        "choices": [{"field_key": "ai_005", "selected": ["地理学"], "is_branch": False}]
    }))
    rep = page_fill_v2.resolve_options_v2(req, store)
    assert rep.status == "ok"
    assert rep.choices[0].selected == ["地理学"]

    # Offline fallback must STILL resolve 地理信息科学 -> 地理学 via local RAG taxonomy!
    monkeypatch.setattr(page_fill_v2, "create_model_client", lambda *a, **k: (_ for _ in ()).throw(ValueError("offline")))
    rep_fb = page_fill_v2.resolve_options_v2(req, store)
    assert rep_fb.status == "ok"
    assert rep_fb.choices[0].selected == ["地理学"]


def test_split_record_details_separates_project_desc_and_duties_without_hallucination(monkeypatch):
    from bridge_protocol import ScanField
    import matching.knowledge_sync as ks
    from matching.schemas import Evidence, FieldResult, RecordContext
    from resume.schemas import PersonalInfo, Project, ResumeProfile

    profile = ResumeProfile(
        personal_info=PersonalInfo(name="林星河", email=None, phone=None, location=None, linkedin=None, website=None),
        summary=None, education=[], experience=[],
        projects=[Project(
            name="智能网申助手", role="产品负责人", start_date="2025-01", end_date="至今",
            description=[
                "面向应届生的一站式求职网申 Agent，打通浏览器插件与桌面端。",
                "搭建 V2 整页理解架构并优化匹配策略，字段命中率提升至 94%。",
            ],
            technologies=["Python", "React"],
        )],
        skills=[], certifications=[], awards=[], languages=[], additional_sections=[],
    )
    f_desc = ScanField.model_validate({
        "field_key": "field_001", "label": "项目描述", "type": "textarea", "required": True,
        "placeholder": None, "name": None, "id": None, "options": [], "group": "项目经历 1",
        "label_source": "visual_label", "confidence": 0.9,
        "locator": {"steps": [{"kind": "element", "selector": "html:nth-of-type(1) > body:nth-of-type(1) > textarea:nth-of-type(1)"}]},
    })
    f_duty = ScanField.model_validate({
        "field_key": "field_002", "label": "项目职责", "type": "textarea", "required": True,
        "placeholder": None, "name": None, "id": None, "options": [], "group": "项目经历 1",
        "label_source": "visual_label", "confidence": 0.9,
        "locator": {"steps": [{"kind": "element", "selector": "html:nth-of-type(1) > body:nth-of-type(1) > textarea:nth-of-type(2)"}]},
    })
    rec = RecordContext(path="projects[0]", title="智能网申助手", section="项目经历", detail="", basis="顺序")
    r_desc = FieldResult(
        field_key="field_001", label="项目描述", standard_label="项目经历描述", standard_key="project_details",
        kind="textarea", required=True, options=[], status="matched", confidence=0.9, reason="",
        suggestion="面向应届生的一站式求职网申 Agent，打通浏览器插件与桌面端。\n搭建 V2 整页理解架构并优化匹配策略，字段命中率提升至 94%。",
        evidence=[Evidence(source="resume", path="projects[0].description", value=profile.projects[0].description, resume_version_id=1)],
        target_path="projects[0].description", record=rec, resume_field=True,
    )
    r_duty = FieldResult(
        field_key="field_002", label="项目职责", standard_label="项目职责", standard_key="project_duties",
        kind="textarea", required=True, options=[], status="missing", confidence=0.9, reason="",
        suggestion=None, evidence=[], target_path="projects[0].description", record=rec, resume_field=True,
    )

    # Benign list ordinals ("1. ", "2. ") must NOT be rejected by the numeric hallucination guard!
    monkeypatch.setattr(ks, "call_split_details_model", lambda payload: ks.SplitDetailResponse(splits=[
        ks.SplitDetailItem(field_key="field_001", text="面向应届生的一站式求职网申 Agent，打通浏览器插件与桌面端。"),
        ks.SplitDetailItem(field_key="field_002", text="1. 担任产品负责人，搭建 V2 整页理解架构。\n2. 优化匹配策略，字段命中率提升至 94%。"),
    ]))
    out = ks.split_record_details([f_desc, f_duty], [r_desc, r_duty], profile, 1)
    assert out[0].status == "matched"
    assert out[1].status == "matched"
    assert out[0].suggestion != out[1].suggestion
    assert "94%" in out[1].suggestion
    assert "一站式求职网申 Agent" in out[0].suggestion

    # Hard numeric guard must reject fabricated numbers (e.g. invented "300%")!
    monkeypatch.setattr(ks, "call_split_details_model", lambda payload: ks.SplitDetailResponse(splits=[
        ks.SplitDetailItem(field_key="field_002", text="主导核心架构，效率提升 300%。"),
    ]))
    out_guard = ks.split_record_details([f_desc, f_duty], [r_desc, r_duty], profile, 1)
    assert out_guard[1].status == "missing"


def test_probe_hints_and_bridge_route(tmp_path, monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    import page_fill_v2
    from resume.profile_store import ResumeStore
    from resume.schemas import Education, Language, PersonalInfo, ResumeProfile

    store = ResumeStore(tmp_path / "hints.sqlite3")
    store.save(ResumeProfile(
        personal_info=PersonalInfo(
            name="林星河", email="secret@example.com", phone="13800138000",
            location="上海市", linkedin=None, website=None,
        ),
        summary=None,
        education=[Education(
            school="示例大学", degree="硕士", major="地理信息科学",
            start_date="2023-09", end_date="2026-06", gpa=None, relevant_coursework=[],
        )],
        experience=[], projects=[], skills=[], certifications=[], awards=[],
        languages=[Language(name="英语", proficiency="流利")],
        additional_sections=[],
    ))
    rep = page_fill_v2.build_probe_hints("req_hints_1", store)
    assert rep.request_id == "req_hints_1"
    assert "示例大学" in rep.hints["school"]
    assert "地理信息科学" in rep.hints["major"]
    assert "地理" in rep.hints["major"]  # 2-char remote-search stem
    assert "地理学" in rep.hints["major"]  # MOE / RAG roll-up
    assert "硕士" in rep.hints["degree"]
    assert "上海" in rep.hints["location"]
    assert "英语" in rep.hints["language"]
    # Zero PII leakage (no name, phone, email!)
    flat = json.dumps(rep.hints, ensure_ascii=False)
    assert "林星河" not in flat and "13800138000" not in flat and "secret@example.com" not in flat

    # Verify HTTP route /api/integration/chrome/probe-hints
    from resume.profile_store import get_resume_store
    token = "c" * 40
    monkeypatch.setenv("APPLYMATE_BRIDGE_TOKEN", token)
    app = FastAPI()
    app.dependency_overrides[get_resume_store] = lambda: store
    app.include_router(create_bridge_router(MemoryBridge()))
    client = TestClient(app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000))
    headers = {"Authorization": f"Bearer {token}", "X-ApplyMate-Session": "d" * 32}
    assert client.post("/api/integration/chrome/presence", json={"session_id": "d" * 32, "connected": True}, headers=headers).status_code == 204
    res = client.post("/api/integration/chrome/probe-hints", json={"type": "probe_hints_request", "request_id": "req_h2"}, headers=headers)
    assert res.status_code == 200
    assert "地理学" in res.json()["hints"]["major"]


def test_calendar_plan_v2_and_bridge_route(monkeypatch):
    from bridge_protocol import V2CalendarPlanRequest, V2CalendarQuery
    import page_fill_v2

    monkeypatch.setattr(page_fill_v2, "load_settings", lambda: {
        "DASHSCOPE_API_KEY": "k", "DASHSCOPE_BASE_URL": "http://127.0.0.1", "DASHSCOPE_MODEL": "mock-qwen"
    })
    monkeypatch.setattr(page_fill_v2, "create_model_client", lambda *a, **k: _mock_client({
        "plans": [{
            "field_key": "ai_010",
            "steps": [
                {"node_id": "[p1]", "clicks": 3},
                {"node_id": "p999", "clicks": 1},
                {"node_id": "p10", "clicks": "1"},
            ],
            "done_after": True,
        }]
    }))
    req = V2CalendarPlanRequest(
        type="v2_calendar_plan_request",
        request_id="req_cal_1",
        queries=[V2CalendarQuery(
            field_key="ai_010",
            label="自定义日期",
            target_date="2023-08",
            outline=['  [p1] btn(left) "往前"', '  header: 2026年', '  [p10] month "8月"'],
            node_ids=["p1", "p10"],
        )],
    )
    rep = page_fill_v2.plan_calendar_steps_v2(req)
    assert rep.status == "ok"
    assert len(rep.plans) == 1
    assert [(s.node_id, s.clicks) for s in rep.plans[0].steps] == [("p1", 3), ("p10", 1)]
    assert rep.plans[0].done_after is True

    # Verify HTTP route /api/integration/chrome/v2/calendar-plan
    token = "e" * 40
    monkeypatch.setenv("APPLYMATE_BRIDGE_TOKEN", token)
    app = FastAPI()
    app.include_router(create_bridge_router(MemoryBridge()))
    client = TestClient(app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000))
    headers = {"Authorization": f"Bearer {token}", "X-ApplyMate-Session": "f" * 32}
    assert client.post("/api/integration/chrome/presence", json={"session_id": "f" * 32, "connected": True}, headers=headers).status_code == 204
    res = client.post("/api/integration/chrome/v2/calendar-plan", json=req.model_dump(), headers=headers)
    assert res.status_code == 200
    assert res.json()["plans"][0]["steps"][0]["node_id"] == "p1"


def test_upstream_dropdown_resolution_and_matched_choices_passed_to_fill(tmp_path, monkeypatch):
    from datetime import UTC, datetime
    from bridge_protocol import ScanField, ScanPayload, V2FillPlanRequest
    import matching.knowledge_sync as ks
    from matching.schemas import Evidence, FieldResult, RecordContext
    from matching.store import MatchStore
    from matching.workflow import run_match
    import page_fill_v2
    from resume.profile_store import ResumeStore
    from resume.schemas import Education, PersonalInfo, ResumeProfile

    profile = ResumeProfile(
        personal_info=PersonalInfo(name="林星河", email="lin@example.com", phone="13800138000", location="上海", linkedin=None, website=None),
        summary=None,
        education=[Education(school="示例大学", degree="本科", major="遥感科学与技术", start_date="2020-09", end_date="2024-06", gpa=None, relevant_coursework=[])],
        experience=[], projects=[], skills=[], certifications=[], awards=[], languages=[], additional_sections=[],
    )
    field = ScanField.model_validate({
        "field_key": "field_001", "label": "所属一级学科", "type": "combobox", "required": True,
        "placeholder": None, "name": None, "id": None,
        "options": [{"label": o} for o in ["哲学", "测绘科学与技术", "物理学"]],
        "group": "教育经历", "label_source": "visual_label", "confidence": 0.9,
        "locator": {"steps": [{"kind": "element", "selector": "html:nth-of-type(1) > body:nth-of-type(1) > div:nth-of-type(1)"}]},
    })
    res_in = FieldResult(
        field_key="field_001", label="所属一级学科", standard_label="专业", standard_key="major",
        kind="combobox", required=True, options=["哲学", "测绘科学与技术", "物理学"], status="matched",
        confidence=0.9, reason="", suggestion="遥感科学与技术",
        evidence=[Evidence(source="resume", path="education[0].major", value="遥感科学与技术", resume_version_id=1)],
        target_path="education[0].major",
        record=RecordContext(path="education[0]", title="示例大学", section="教育经历", detail="", basis="顺序"),
        resume_field=True,
    )
    # 1. recall_from_library() must catch matched dropdown whose suggestion isn't verbatim in portal options!
    monkeypatch.setattr(ks, "call_recall_model", lambda payload: ks.RecallResponse(matches=[
        ks.RecallMatch(field_key="field_001", source_id="resume:education[0].major", matched_value="测绘科学与技术", confidence=0.95, reason="遥感属于测绘一级学科")
    ]))
    out = ks.recall_from_library([field], [res_in], profile, 1, {})
    assert out[0].status == "matched"
    assert out[0].suggestion == "测绘科学与技术"

    # 2. plan_fill_v2() must forward Desktop-confirmed matched_choices to the fill LLM!
    store = ResumeStore(tmp_path / "mc.sqlite3")
    ver = store.save(profile)
    scan = ScanPayload.model_validate({
        "page": {"url": "http://127.0.0.1/job", "domain": "127.0.0.1", "title": "投递", "company": "测试公司", "job_title": "AI PM"},
        "fields": [field.model_dump()],
        "summary": {"total": 1, "required": 1, "optional": 0, "unidentified": 0},
        "warnings": [],
    })
    import matching.agent as matching_agent
    from config import ModelConfigurationError
    monkeypatch.setattr(matching_agent, "call_matching_agent_model", lambda p: (_ for _ in ()).throw(ModelConfigurationError("offline")))
    ms = MatchStore(store)
    report = ms.create(run_match(scan, ver, {}), datetime.now(UTC))
    # Simulate user confirming/adjusting the exact website option in Desktop 「官网下拉选项」 card
    from matching.schemas import Submit
    ms.change(report.session_id, "field_001", Submit(value="测绘科学与技术", save_for_future=False, sync_to_master=False))

    captured = {}
    def fake_call(sys_prompt, user_payload):
        captured["payload"] = user_payload
        return {"fill": [], "files": []}

    monkeypatch.setattr(page_fill_v2, "_call_fill_llm", fake_call)
    req = V2FillPlanRequest(
        type="v2_fill_plan_request", request_id="r_mc", session_id=report.session_id,
        phase="fill", page_domain="127.0.0.1", page_title="投递",
        outline=["[e1] combobox"], node_ids=["e1"],
    )
    rep = page_fill_v2.plan_fill_v2(req, store)
    assert rep.status == "ok"
    assert any(
        c["website_option"] == "测绘科学与技术" and c.get("record") == "示例大学"
        for c in captured["payload"]["matched_choices"]
    )

    # 3. Single-option remote-search major result ("地理学") must still resolve from "地理信息科学"!
    from matching.education import education_answer
    single_opt_field = ScanField.model_validate({
        "field_key": "field_002", "label": "专业", "type": "combobox", "required": True,
        "placeholder": None, "name": None, "id": None,
        "options": [{"label": "地理学"}],
        "group": "教育经历", "label_source": "visual_label", "confidence": 0.9,
        "locator": {"steps": [{"kind": "element", "selector": "html:nth-of-type(1) > body:nth-of-type(1) > div:nth-of-type(2)"}]},
    })
    assert education_answer({"school": "示例大学", "degree": "本科", "major": "地理信息科学"}, "major", single_opt_field) == "地理学"

    # 4. plan_fill_v2 must auto-enrich major comboboxes with MOE/RAG choice_path ancestors!
    monkeypatch.setattr(page_fill_v2, "_call_fill_llm", lambda sys_p, up: {
        "fill": [{"n": ["e1"], "l": "专业", "t": "combobox", "v": ["地理信息科学"], "p": []}],
        "files": [],
    })
    rep_path = page_fill_v2.plan_fill_v2(req, store)
    assert rep_path.status == "ok"
    assert any(p in rep_path.fill_actions[0].choice_path for p in ("地理学", "地理科学类"))


def test_ai_native_matching_agent_replaces_v1_rules_on_moka_form(tmp_path, monkeypatch):
    from bridge_protocol import ScanPayload
    import matching.agent as ma
    from matching.workflow import run_match
    from resume.profile_store import ResumeStore
    from resume.schemas import Education, Experience, PersonalInfo, ResumeProfile

    store = ResumeStore(tmp_path / "agent_match.sqlite3")
    ver = store.save(ResumeProfile(
        personal_info=PersonalInfo(name="林星河", email="lin@example.com", phone="13800138000", location="上海", linkedin=None, website=None),
        summary="AI 产品经理",
        education=[Education(school="示例大学", degree="硕士", major="地理信息科学", start_date="2023-09", end_date="2026-06", gpa=None, relevant_coursework=[])],
        experience=[Experience(company="示例科技", position="产品实习生", start_date="2025-01", end_date="至今", description=["负责核心 AI 功能设计，转化提升 20%"])],
        projects=[], skills=[], certifications=[], awards=[], languages=[], additional_sections=[],
    ))
    loc = {"steps": [{"kind": "element", "selector": "html:nth-of-type(1) > body:nth-of-type(1) > div:nth-of-type(1)"}]}
    scan = ScanPayload.model_validate({
        "page": {"url": "https://app.mokahr.com/apply/test", "domain": "app.mokahr.com", "title": "产品经理", "company": "货拉拉", "job_title": "产品经理"},
        "fields": [
            {"field_key": "field_001", "label": "上传简历", "type": "file", "required": False, "placeholder": None, "name": None, "id": None, "options": [], "group": "附件", "label_source": "visual_label", "confidence": 0.9, "locator": loc},
            {"field_key": "field_002", "label": "手机号码", "type": "combobox", "required": True, "placeholder": None, "name": None, "id": None, "options": [], "group": "基本信息", "label_source": "visual_label", "confidence": 0.9, "locator": loc},
            {"field_key": "field_003", "label": "最近公司", "type": "text", "required": False, "placeholder": None, "name": None, "id": None, "options": [], "group": "基本信息", "label_source": "visual_label", "confidence": 0.9, "locator": loc},
            {"field_key": "field_004", "label": "至今", "type": "checkbox", "required": False, "placeholder": None, "name": None, "id": None, "options": [{"label": "是"}], "group": "工作经历", "label_source": "visual_label", "confidence": 0.9, "locator": loc},
            {"field_key": "field_005", "label": "专业名称", "type": "combobox", "required": True, "placeholder": None, "name": None, "id": None, "options": [{"label": "经济学"}, {"label": "地理学"}], "group": "教育经历", "label_source": "visual_label", "confidence": 0.9, "locator": loc},
            {"field_key": "field_006", "label": "汇报对象姓名", "type": "text", "required": False, "placeholder": None, "name": None, "id": None, "options": [], "group": "工作经历", "label_source": "visual_label", "confidence": 0.9, "locator": loc},
            {"field_key": "field_007", "label": "工作业绩", "type": "textarea", "required": False, "placeholder": None, "name": None, "id": None, "options": [], "group": "工作经历", "label_source": "visual_label", "confidence": 0.9, "locator": loc},
        ],
        "summary": {"total": 7, "required": 2, "optional": 5, "unidentified": 0},
        "warnings": [],
    })

    seen_ids = []
    def fake_agent(payload):
        seen_ids.extend(f["id"] for f in payload["fields"])
        return ma.AgentMatchResponse(matches=[
            ma.AgentMatchItem(id="field_002", st="matched", k="phone", kl="手机号码", v="13800138000", src="resume:personal_info.phone", rec_sec="基本信息"),
            ma.AgentMatchItem(id="field_003", st="matched", k="employer", kl="最近公司", v="示例科技", src="resume:experience[0].company", rec_sec="工作经历", rec_title="示例科技"),
            ma.AgentMatchItem(id="field_005", st="matched", k="major", kl="专业名称", v="地理学", src="resume:education[0].major", rec_sec="教育经历", rec_title="示例大学"),
            # Fabricated 500% must be blocked by zero-hallucination numeric guard!
            ma.AgentMatchItem(id="field_007", st="matched", k="work_results", kl="工作业绩", v="转化提升 500%", src="resume:experience[0].description"),
        ])

    monkeypatch.setattr(ma, "call_matching_agent_model", fake_agent)
    state = run_match(scan, ver, {})
    assert state["engine"] == "ai"
    # Privacy field (汇报对象姓名), file upload, and standalone 至今 checkbox must NEVER be sent to LLM!
    assert "field_001" not in seen_ids and "field_004" not in seen_ids and "field_006" not in seen_ids
    by_key = {r.field_key: r for r in state["results"]}
    # Standalone 至今 checkbox cleanly omitted (not dumped into manual!)
    assert "field_004" not in by_key
    # Phone combobox & 最近公司 matched cleanly (no V1 rule rejection!)
    assert by_key["field_002"].status == "matched" and by_key["field_002"].suggestion == "13800138000"
    assert by_key["field_003"].status == "matched" and by_key["field_003"].suggestion == "示例科技"
    assert by_key["field_005"].status == "matched" and by_key["field_005"].suggestion == "地理学"
    # Hard privacy field locked to manual
    assert by_key["field_006"].status == "manual" and by_key["field_006"].suggestion is None
    # Fabricated 500% rejected by anti-hallucination guard
    assert by_key["field_007"].status == "missing" and by_key["field_007"].suggestion is None


def test_unified_widget_agent_react_and_bridge_route(tmp_path, monkeypatch):
    from bridge_protocol import V2WidgetAgentRequest, V2WidgetTask
    import page_agent_v2
    from resume.profile_store import ResumeStore, get_resume_store

    store = ResumeStore(tmp_path / "wa.sqlite3")
    monkeypatch.setattr(page_agent_v2, "load_settings", lambda: {
        "DASHSCOPE_API_KEY": "k", "DASHSCOPE_BASE_URL": "http://127.0.0.1", "DASHSCOPE_MODEL": "mock-qwen"
    })
    monkeypatch.setattr(page_agent_v2, "create_model_client", lambda *a, **k: _mock_client({
        "plans": [{
            "field_key": "ai_020",
            "actions": [
                {"tool": "click", "node_id": "[c2]", "times": 1},
                {"tool": "click", "node_id": "p999", "times": 1},
                {"tool": "type", "node_id": "p1", "text": "地理"},
            ],
            "chosen_value": None,
            "discovered_options": ["地理学", "地理科学"],
        }]
    }))
    req = V2WidgetAgentRequest(
        type="v2_widget_agent_request",
        request_id="req_wa_1",
        mode="probe",
        today="2026-12-28",
        tasks=[V2WidgetTask(
            field_key="ai_020",
            label="专业名称",
            goal=["地理信息科学", "地理", "地理学"],
            current_value="",
            control_outline=['[c1] div(control) ""', '[c2] trigger "箭头"'],
            overlay_outline=['  [p1] input(search) val="" placeholder="搜索"'],
            node_ids=["c1", "c2", "p1"],
            history=[],
        )],
    )
    rep = page_agent_v2.run_widget_agent(req, store)
    assert rep.status == "ok"
    assert len(rep.plans) == 1
    assert [(a.tool, a.node_id, a.text) for a in rep.plans[0].actions] == [
        ("click", "c2", None),
        ("type", "p1", "地理"),
    ]
    assert rep.plans[0].discovered_options == ["地理学", "地理科学"]

    # Verify HTTP route /api/integration/chrome/v2/widget-agent
    token = "a" * 40
    monkeypatch.setenv("APPLYMATE_BRIDGE_TOKEN", token)
    app = FastAPI()
    app.dependency_overrides[get_resume_store] = lambda: store
    app.include_router(create_bridge_router(MemoryBridge()))
    client = TestClient(app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000))
    headers = {"Authorization": f"Bearer {token}", "X-ApplyMate-Session": "b" * 32}
    assert client.post("/api/integration/chrome/presence", json={"session_id": "b" * 32, "connected": True}, headers=headers).status_code == 204
    res = client.post("/api/integration/chrome/v2/widget-agent", json=req.model_dump(), headers=headers)
    assert res.status_code == 200
    assert res.json()["plans"][0]["actions"][0]["node_id"] == "c2"




