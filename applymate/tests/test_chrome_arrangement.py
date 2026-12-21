import json
from contextlib import nullcontext
from types import SimpleNamespace

import pytest

import chrome_arrangement
from bridge_protocol import ScanField


def field(label="院校", key="field_001", **changes):
    return ScanField.model_validate({
        "field_key": key, "label": label, "type": "select", "required": True, "placeholder": "填写学校",
        "name": "school", "id": "private-id", "options": [{"label": "示例院校"}], "group": "教育背景",
        "label_source": "label" if label else "unidentified", "confidence": 0.98,
        "locator": {"steps": [{"kind": "element", "selector": "select:nth-of-type(1)"}]}, **changes,
    })


def setup_model(monkeypatch, text, finish_reason="stop"):
    inputs = []

    def complete(**kwargs):
        inputs.append(json.loads(kwargs["messages"][1]["content"]))
        return SimpleNamespace(choices=[SimpleNamespace(finish_reason=finish_reason, message=SimpleNamespace(content=text))])

    monkeypatch.setattr(chrome_arrangement, "load_settings", lambda: {"DASHSCOPE_MODEL": "stub"})
    mock = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=complete)))
    monkeypatch.setattr(chrome_arrangement, "create_model_client", lambda *args, **kwargs: nullcontext(mock))
    return inputs


def test_only_needed_field_metadata_is_sent_and_unlabelled_fields_are_retained(monkeypatch):
    inputs = setup_model(monkeypatch, '{"categories":{"field_001":"education"}}')
    assert chrome_arrangement.classify_fields([field(), field(None, "field_002")]) == {
        "field_001": "education", "field_002": "other",
    }
    assert inputs == [{"fields": [{"field_key": "field_001", "label": "院校", "type": "select", "group": "教育背景"}]}]


@pytest.mark.parametrize("invalid", [
    '[]',
    '{"categories":{"field_001":"extra"}}',
    '{"categories":{"field_009":"education"}}',
    '{"categories":{}}',
    '{"categories":{"field_001":"education","field_001":"personal"}}',
    '{"categories":{"field_001":"education"},"new_label":"编造字段"}',
])
def test_rejects_invalid_or_invented_model_output(monkeypatch, invalid):
    setup_model(monkeypatch, invalid)
    assert chrome_arrangement.classify_fields([field()]) is None
