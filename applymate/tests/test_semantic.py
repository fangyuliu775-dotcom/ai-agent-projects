from bridge_protocol import ScanPayload
from matching.semantic import canonical_key
from matching.semantic_agent import enrich_payload


def payload(label="成果标题"):
    return ScanPayload.model_validate({
        "page": {
            "url": "https://example.test/jobs/1",
            "domain": "example.test",
            "title": "招聘",
            "company": "示例公司",
            "job_title": "软件工程师",
        },
        "fields": [{
            "field_key": "field_001", "label": label, "type": "text", "required": False,
            "placeholder": None, "name": None, "id": None, "options": [],
            "group": "项目经历", "label_source": "label", "confidence": .9,
            "locator": {"steps": [{"kind": "element", "selector": "form:nth-of-type(1) > input:nth-of-type(1)"}]},
            "semantic_key": "unknown", "semantic_label": "待理解",
            "semantic_confidence": 0, "semantic_source": "unresolved",
        }],
        "summary": {"total": 1, "required": 0, "optional": 1, "unidentified": 0},
        "warnings": [],
    })


def test_wire_keys_normalize_to_resume_standards():
    assert canonical_key("project_name") == "project"
    assert canonical_key("company") == "employer"
    assert canonical_key("not-a-key") is None


def test_ai_fallback_only_adds_semantics_and_never_answers(monkeypatch):
    monkeypatch.setattr(
        "matching.workflow.call_qwen",
        lambda fields: {field.field_key: "project" for field in fields},
    )
    result = enrich_payload(payload())
    field = result.fields[0]
    assert field.semantic_key == "project"
    assert field.semantic_source == "ai"
    assert field.semantic_label == "项目名称"
    assert not hasattr(field, "value")
