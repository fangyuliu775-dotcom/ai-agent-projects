import asyncio
import json
import subprocess
import tempfile
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock
from zipfile import ZIP_STORED, ZipFile

import httpx
import pymupdf
import pytest
import starlette.formparsers
from docx import Document
from fastapi.testclient import TestClient
from openai import OpenAIError
from pydantic import ValidationError

from api import app
from resume import extract, workflow
from resume.extract import extract_docx_text, extract_pdf_text
from resume.schemas import ResumeProfile
from resume.upload import MAX_FILE_BYTES


@pytest.fixture(autouse=True)
def mock_completion(monkeypatch):
    client = MagicMock()
    client.__enter__.return_value = client
    monkeypatch.setattr(workflow, "load_settings", lambda: {"DASHSCOPE_MODEL": "mock-qwen"})
    monkeypatch.setattr(workflow, "create_model_client", MagicMock(return_value=client))
    return client.chat.completions.create


@pytest.fixture
def http_client():
    with TestClient(app) as client:
        yield client


@pytest.fixture
def pdf_bytes():
    with pymupdf.open() as pdf:
        page = pdf.new_page()
        page.insert_text((60, 60), "Lin Chen\nPython Engineer")
        page.insert_text((60, 120), "中文简历", fontname="china-s")
        return pdf.tobytes()


@pytest.fixture
def docx_bytes():
    doc = Document()
    doc.add_paragraph("陈林 / Lin Chen")
    table = doc.add_table(rows=1, cols=2)
    table.cell(0, 0).text = "工作经历"
    table.cell(0, 1).text = "Example Studio"
    doc.add_paragraph("Skills: Python")
    buffer = BytesIO()
    doc.save(buffer)
    return buffer.getvalue()


@pytest.fixture
def doc_bytes():
    if not Path(extract.TEXTUTIL_PATH).is_file():
        pytest.skip("The macOS textutil converter is unavailable.")
    result = subprocess.run(
        [extract.TEXTUTIL_PATH, "-convert", "doc", "-stdin", "-stdout", "-format", "txt",
         "-inputencoding", "UTF-8"],
        input="陈林 / Lin Chen\nSkills: Python\n".encode("utf-8"),
        capture_output=True,
        check=True,
        timeout=10,
    )
    assert result.stdout.startswith(extract.DOC_CFB_SIGNATURE)
    return result.stdout


@pytest.fixture
def example_profile():
    return {
        "personal_info": {
            "name": "陈林", "email": None, "phone": None,
            "location": None, "linkedin": None, "website": None,
        },
        "summary": None,
        "education": [],
        "experience": [{
            "company": "Example Studio", "position": None,
            "start_date": None, "end_date": None, "description": [],
        }],
        "projects": [],
        "skills": ["Python"],
        "certifications": [],
        "awards": [],
        "languages": [],
        "additional_sections": [],
    }


def completion_response(content: str) -> SimpleNamespace:
    return SimpleNamespace(
        choices=[SimpleNamespace(finish_reason="stop", message=SimpleNamespace(content=content))]
    )


def complete_with(mock_completion, content: str) -> None:
    mock_completion.return_value = completion_response(content)


def test_extract_pdf_text(pdf_bytes):
    lines = [line.strip() for line in extract_pdf_text(pdf_bytes).splitlines() if line.strip()]
    assert lines == ["Lin Chen", "Python Engineer", "中文简历"]


def test_extract_docx_text_in_document_order(docx_bytes):
    assert extract_docx_text(docx_bytes).splitlines() == [
        "陈林 / Lin Chen", "工作经历", "Example Studio", "Skills: Python",
    ]


def test_resume_schema_accepts_nulls_and_empty_lists(example_profile):
    profile = ResumeProfile.model_validate(example_profile)
    assert profile.personal_info.email is None
    assert profile.model_dump() == example_profile


@pytest.mark.parametrize(
    ("field", "value", "reason"),
    [("unexpected", "kept as an error", "extra_forbidden"), ("skills", "Python", "list_type")],
)
def test_resume_schema_rejects_invalid_fields(example_profile, field, value, reason):
    example_profile[field] = value
    with pytest.raises(ValidationError) as caught:
        ResumeProfile.model_validate(example_profile)
    assert (caught.value.errors()[0]["loc"], caught.value.errors()[0]["type"]) == ((field,), reason)


def test_parse_docx_with_mock_qwen(http_client, docx_bytes, example_profile, mock_completion):
    complete_with(mock_completion, json.dumps(example_profile, ensure_ascii=False))
    response = http_client.post("/api/resume/parse", files={"file": ("resume.DOCX", docx_bytes)})

    assert response.status_code == 200
    assert response.json() == {"success": True, "data": example_profile, "warnings": []}
    mock_completion.assert_called_once()
    request = mock_completion.call_args.kwargs
    assert request["model"] == "mock-qwen"
    assert request["response_format"] == {"type": "json_object"}
    assert "工作经历" in json.loads(request["messages"][1]["content"])["resume_text"]


def test_parse_legacy_doc_with_mock_qwen(http_client, doc_bytes, example_profile, mock_completion):
    complete_with(mock_completion, json.dumps(example_profile, ensure_ascii=False))
    response = http_client.post("/api/resume/parse", files={"file": ("resume.DOC", doc_bytes)})

    assert response.status_code == 200
    assert response.json() == {"success": True, "data": example_profile, "warnings": []}
    mock_completion.assert_called_once()
    prompt = mock_completion.call_args.kwargs["messages"][1]["content"]
    assert json.loads(prompt)["resume_text"].splitlines() == ["陈林 / Lin Chen", "Skills: Python"]


def test_rejects_damaged_doc(http_client, doc_bytes, mock_completion):
    response = http_client.post("/api/resume/parse", files={"file": ("broken.doc", doc_bytes[:128])})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "DOC_READ_ERROR"
    mock_completion.assert_not_called()


def test_doc_converter_unavailable_has_clear_error(http_client, mock_completion, monkeypatch):
    monkeypatch.setattr(extract, "TEXTUTIL_PATH", "/nonexistent/applymate-textutil")
    response = http_client.post(
        "/api/resume/parse", files={"file": ("resume.doc", extract.DOC_CFB_SIGNATURE)}
    )
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "DOC_CONVERTER_UNAVAILABLE"
    mock_completion.assert_not_called()


def test_large_valid_upload_does_not_create_tempfile(
    http_client, docx_bytes, example_profile, mock_completion, monkeypatch
):
    def padded_docx(size):
        buffer = BytesIO(docx_bytes)
        with ZipFile(buffer, "a", compression=ZIP_STORED) as archive:
            archive.writestr("padding.bin", b"x" * size)
        return buffer.getvalue()

    file_at_limit = padded_docx(50 * 1024 * 1024 - len(padded_docx(0)))
    assert len(file_at_limit) == MAX_FILE_BYTES == 50 * 1024 * 1024

    def reject_tempfile(*args, **kwargs):
        pytest.fail("Upload tried to use a temporary file.")

    monkeypatch.setattr(starlette.formparsers, "SpooledTemporaryFile", reject_tempfile, raising=False)
    monkeypatch.setattr(tempfile, "TemporaryFile", reject_tempfile)
    complete_with(mock_completion, json.dumps(example_profile))
    response = http_client.post("/api/resume/parse", files={"file": ("large.docx", file_at_limit)})
    assert response.status_code == 200
    mock_completion.assert_called_once()


def test_model_call_failure_returns_clear_error(http_client, pdf_bytes, mock_completion):
    mock_completion.side_effect = OpenAIError("private upstream details")
    response = http_client.post("/api/resume/parse", files={"file": ("resume.pdf", pdf_bytes)})

    assert response.status_code == 502
    assert response.json()["success"] is False
    assert response.json()["error"]["code"] == "MODEL_PARSE_FAILED"
    assert "private upstream details" not in response.text
    mock_completion.assert_called_once()


@pytest.mark.parametrize("content", ["```json\n{}\n```", '{"skills": [], "skills": []}'])
def test_invalid_model_json_returns_error(http_client, pdf_bytes, mock_completion, content):
    complete_with(mock_completion, content)
    response = http_client.post("/api/resume/parse", files={"file": ("resume.pdf", pdf_bytes)})
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "MODEL_INVALID_JSON"
    mock_completion.assert_called_once()


def test_non_object_model_json_retries_with_corrective_prompt(
    http_client, pdf_bytes, example_profile, mock_completion
):
    mock_completion.side_effect = [
        completion_response(json.dumps([example_profile])),
        completion_response(json.dumps(example_profile)),
    ]
    response = http_client.post("/api/resume/parse", files={"file": ("resume.pdf", pdf_bytes)})

    assert response.status_code == 200
    assert response.json() == {"success": True, "data": example_profile, "warnings": []}
    first, retry = [call.kwargs for call in mock_completion.call_args_list]
    assert first["messages"][0]["content"] == workflow.SYSTEM_PROMPT
    assert retry["messages"][0]["content"].endswith(workflow.ROOT_OBJECT_RETRY_PROMPT)
    assert retry["messages"][1] == first["messages"][1]
    assert retry["model"] == first["model"]
    assert first["response_format"] == {"type": "json_object"}
    assert retry["response_format"] == {
        "type": "json_schema",
        "json_schema": {"name": "resume_profile", "strict": True, "schema": ResumeProfile.model_json_schema()},
    }


@pytest.mark.parametrize(
    ("content", "actual"),
    [("[]", "array"), ('"{}"', "string"), ("null", "null"), ("true", "boolean"),
     ("42", "number"), ("1.5", "number")],
)
def test_non_object_model_json_reports_type_after_one_retry(
    http_client, pdf_bytes, mock_completion, content, actual
):
    mock_completion.side_effect = [completion_response("[]"), completion_response(content)]
    response = http_client.post("/api/resume/parse", files={"file": ("resume.pdf", pdf_bytes)})

    assert response.status_code == 502
    body = response.json()
    assert body["success"] is False
    assert body["error"]["code"] == "RESUME_VALIDATION_FAILED"
    assert body["error"]["details"] == [
        {"field": "$", "reason": "model_type", "expected": "object", "actual": actual}
    ]
    assert mock_completion.call_count == 2


def test_schema_failure_reports_unknown_and_missing_fields(http_client, pdf_bytes, example_profile, mock_completion):
    del example_profile["personal_info"]["email"]
    example_profile["personal_info"]["extra_name"] = "unknown"
    complete_with(mock_completion, json.dumps(example_profile))
    response = http_client.post("/api/resume/parse", files={"file": ("resume.pdf", pdf_bytes)})

    assert response.status_code == 502
    error = response.json()["error"]
    assert error["code"] == "RESUME_VALIDATION_FAILED"
    assert {"field": "personal_info.email", "reason": "missing"} in error["details"]
    assert {"field": "personal_info.extra_name", "reason": "extra_forbidden"} in error["details"]
    mock_completion.assert_called_once()


def test_rejects_unsupported_file(http_client, mock_completion):
    response = http_client.post("/api/resume/parse", files={"file": ("resume.txt", b"text")})
    assert response.status_code == 415
    assert response.json()["error"]["code"] == "UNSUPPORTED_FILE_TYPE"
    mock_completion.assert_not_called()


def test_rejects_pdf_without_text(http_client, mock_completion):
    with pymupdf.open() as pdf:
        pdf.new_page()
        data = pdf.tobytes()
    response = http_client.post("/api/resume/parse", files={"file": ("scan.pdf", data)})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "PDF_NO_TEXT"
    mock_completion.assert_not_called()


def test_rejects_invalid_pdf(http_client, mock_completion):
    response = http_client.post("/api/resume/parse", files={"file": ("broken.pdf", b"not a pdf")})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "PDF_READ_ERROR"
    mock_completion.assert_not_called()


def test_rejects_truncated_multipart(http_client, mock_completion):
    response = http_client.post(
        "/api/resume/parse",
        content=b'--sample\r\nContent-Disposition: form-data; name="file"; filename="r.pdf"\r\n\r\npartial',
        headers={"Content-Type": "multipart/form-data; boundary=sample"},
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "INVALID_UPLOAD"
    mock_completion.assert_not_called()


def test_rejects_upload_over_50mb_without_content_length(mock_completion):
    async def body():
        yield b'--sample\r\nContent-Disposition: form-data; name="file"; filename="resume.pdf"\r\n\r\n'
        block = b"x" * (512 * 1024)
        for _ in range(MAX_FILE_BYTES // len(block)):
            yield block
        yield b"x\r\n--sample--\r\n"

    async def request():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.post(
                "/api/resume/parse",
                content=body(),
                headers={"Content-Type": "multipart/form-data; boundary=sample"},
            )

    response = asyncio.run(request())
    assert response.status_code == 413
    assert response.json()["error"] == {
        "code": "FILE_TOO_LARGE",
        "message": "上传文件超过 50 MB 大小限制。",
    }
    mock_completion.assert_not_called()
