"""Version 1 of the local Chrome bridge. Shared by FastAPI and the native executable."""

import json
import re
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

MAX_MESSAGE = 512 * 1024
MAX_FIELDS = 300
HOST_NAME = "com.applymate.bridge"
EXTENSION_ID = re.compile(r"[a-p]{32}\Z")
TOKEN = re.compile(r"[A-Za-z0-9_-]{32,128}\Z")
PUBLIC_HASH = re.compile(r"/official/[a-z-]+/job-apply/\d+\Z", re.I | re.ASCII)
LOCAL_PATH = re.compile(r"(?:\bfile:/{1,3}|\b[A-Z]:[\\/]|\\\\[\w.-]+\\|(?:^|[\s(])/(?:Users|home|private|tmp|var|Volumes|mnt|media|root|Documents|Desktop)/)", re.I)
PRIVATE_FIELD = re.compile(r"password|passwd|passcode|\b(?:otp|totp|hotp|captcha|cvv|cvc|iban)\b|one\s*time\s*code|(?:sms|verification|security|auth|mfa|2fa)\s*code|\bcc\s*(?:number|num|exp|csc|name|type)|\b(?:credit|debit|bank)\s*(?:card|account)|\b(?:payment|billing)\b|验证码|驗證碼|动态码|校验码|密[码碼]|银行卡|銀行卡|信用卡|借记卡|银行账户|银行账号|卡[号號]|付款|支付|安全码", re.I)
# Scanner locators are structural CSS paths, never arbitrary selectors or executable code.
SELECTOR = re.compile(r"(?:[A-Za-z_][\w-]*:nth-of-type\([1-9]\d{0,6}\))(?: > [A-Za-z_][\w-]*:nth-of-type\([1-9]\d{0,6}\))*\Z", re.ASCII)

Text = Annotated[str, StringConstraints(min_length=1, max_length=300)]
Identifier = Annotated[str, StringConstraints(min_length=1, max_length=100, pattern=r"^[A-Za-z0-9_-]+$")]
FieldType = Literal["text", "email", "tel", "url", "number", "date", "datetime-local", "month", "week", "time", "search", "textarea", "select", "radio", "checkbox", "file", "combobox", "listbox", "range", "color"]
LabelSource = Literal["label", "parent_label", "aria_label", "aria_labelledby", "visual_label", "form_item_name", "upload_label", "control_text", "placeholder", "group", "adjacent_text", "unidentified"]
Count = Annotated[int, Field(ge=0, le=MAX_FIELDS)]


def decode_json(raw: bytes):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("duplicate key")
            result[key] = value
        return result

    def bad_constant(_):
        raise ValueError("invalid number")

    return json.loads(raw.decode("utf-8"), object_pairs_hook=unique, parse_constant=bad_constant)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)

    @field_validator("*", mode="before")
    @classmethod
    def safe_text(cls, value):
        values = [value] if isinstance(value, str) else value if isinstance(value, list) else ()
        for part in values:
            if isinstance(part, str) and (LOCAL_PATH.search(part) or any(ord(char) < 32 or 127 <= ord(char) < 160 or 0xD800 <= ord(char) <= 0xDFFF for char in part)):
                raise ValueError("invalid metadata text")
        return value


class LocatorStep(StrictModel):
    kind: Literal["frame", "shadow", "element"]
    selector: Annotated[str, StringConstraints(max_length=2048)]

    @field_validator("selector")
    @classmethod
    def structural_selector(cls, value):
        if not SELECTOR.fullmatch(value):
            raise ValueError("invalid selector")
        return value


class Locator(StrictModel):
    steps: Annotated[list[LocatorStep], Field(min_length=1, max_length=12)]

    @model_validator(mode="after")
    def final_element(self):
        if self.steps[-1].kind != "element" or any(step.kind == "element" for step in self.steps[:-1]):
            raise ValueError("invalid locator")
        return self


class FieldOption(StrictModel):
    label: Text
    locator: Locator | None = None


class ScanField(StrictModel):
    field_key: Annotated[str, StringConstraints(pattern=r"^field_[0-9]{3,6}$")]
    label: Text | None
    type: FieldType
    required: bool
    placeholder: Text | None
    name: Text | None
    id: Text | None
    options: Annotated[list[FieldOption], Field(max_length=250)]
    group: Text | None
    label_source: LabelSource
    confidence: Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]
    locator: Locator
    accept: Annotated[list[Text], Field(max_length=50)] | None = None
    native_type: Literal["text"] | None = None
    trigger_locator: Locator | None = None
    # Read-only page-understanding metadata. These values describe the field
    # meaning and never contain the field's answer or selected option.
    semantic_key: Annotated[str, StringConstraints(min_length=1, max_length=80)] | None = None
    semantic_label: Text | None = None
    semantic_confidence: Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)] | None = None
    semantic_source: Literal["component", "knowledge_base", "context", "ai", "unresolved"] | None = None

    @field_validator("accept")
    @classmethod
    def file_types(cls, value):
        for item in value or []:
            if not re.fullmatch(r"(?:\.[\w+-]+|[\w.+-]+/[\w.+*-]+)", item, re.ASCII):
                raise ValueError("invalid file type")
        return value

    @model_validator(mode="after")
    def safe_metadata(self):
        for value in (self.label, self.name, self.id, self.placeholder, self.group):
            if value:
                normalized = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", value)
                if PRIVATE_FIELD.search(re.sub(r"[\W_]+", " ", normalized)):
                    raise ValueError("sensitive field")
        if self.type != "file" and (self.accept is not None or self.trigger_locator is not None):
            raise ValueError("unexpected upload metadata")
        if self.native_type is not None and self.type not in {"tel", "email"}:
            raise ValueError("unexpected native type")
        if (self.label is None) != (self.label_source == "unidentified"):
            raise ValueError("inconsistent label")
        if self.semantic_key is None and any(value is not None for value in
                                             (self.semantic_label, self.semantic_confidence, self.semantic_source)):
            raise ValueError("inconsistent semantic metadata")
        if self.semantic_key is not None and (self.semantic_label is None or
                                              self.semantic_confidence is None or self.semantic_source is None):
            raise ValueError("incomplete semantic metadata")
        return self


class ScanPage(StrictModel):
    url: Annotated[str, StringConstraints(min_length=1, max_length=2048)]
    domain: Text
    title: Annotated[str, StringConstraints(max_length=300)]
    company: Text | None
    job_title: Text | None

    @model_validator(mode="after")
    def public_page(self):
        if re.search(r"\s|\\", self.url) or "?" in self.url:
            raise ValueError("invalid page URL")
        url = urlsplit(self.url)
        if (url.scheme not in {"http", "https"} or not url.hostname or not url.netloc or url.username is not None or url.password is not None
                or self.domain != (f"[{url.hostname}]" if ":" in url.hostname else url.hostname) or url.port == 0
                or ("#" in self.url and (url.hostname != "zhaopin.kuaishou.cn" or not PUBLIC_HASH.fullmatch(url.fragment)))):
            raise ValueError("invalid page URL")
        return self


class Summary(StrictModel):
    total: Count
    required: Count
    optional: Count
    unidentified: Count


class ScanPayload(StrictModel):
    page: ScanPage
    fields: Annotated[list[ScanField], Field(max_length=MAX_FIELDS)]
    summary: Summary
    warnings: Annotated[list[Annotated[str, StringConstraints(min_length=1, max_length=500)]], Field(max_length=40)]

    @model_validator(mode="after")
    def counts_agree(self):
        required = sum(field.required for field in self.fields)
        expected = (len(self.fields), required, len(self.fields) - required, sum(field.label is None for field in self.fields))
        if (self.summary.total, self.summary.required, self.summary.optional, self.summary.unidentified) != expected:
            raise ValueError("inconsistent field counts")
        if len({field.field_key for field in self.fields}) != len(self.fields):
            raise ValueError("duplicate field identifier")
        return self


class Hello(StrictModel):
    type: Literal["hello"]
    protocol_version: Literal[1]

    @field_validator("protocol_version", mode="before")
    @classmethod
    def integer_version(cls, value):
        if type(value) is not int:
            raise ValueError("invalid protocol version")
        return value


class Heartbeat(StrictModel):
    type: Literal["heartbeat"]


class ScanMessage(StrictModel):
    type: Literal["scan_result"]
    request_id: Identifier
    payload: ScanPayload


class Presence(StrictModel):
    session_id: Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]
    connected: bool


class FillRequest(StrictModel):
    type: Literal['fill_request']
    request_id: Identifier


class FillItem(StrictModel):
    field_key: str = Field(pattern=r'^field_[0-9]{3,6}$')
    # Separate lines keep the bridge's control-character restrictions intact.
    lines: Annotated[list[Annotated[str, StringConstraints(min_length=1, max_length=8000)]], Field(min_length=1, max_length=250)]
    source: Text
    # Exact ancestor labels for owned cascading menus, never executable selectors.
    choice_path: Annotated[list[Text], Field(max_length=2)] = Field(default_factory=list)


class FillPlan(StrictModel):
    type: Literal['fill_plan'] = 'fill_plan'
    request_id: Identifier
    items: Annotated[list[FillItem], Field(min_length=1, max_length=MAX_FIELDS)]
    expires_at: int


Section = Literal[
    'education', 'experience', 'internship', 'projects', 'competitions', 'awards',
    'certifications', 'skills', 'languages', 'additional_sections',
    'research', 'publication', 'campus', 'volunteer', 'patent', 'training',
    'portfolio', 'research_direction',
]


class SectionRequest(StrictModel):
    type: Literal['section_request']
    request_id: Identifier
    sections: Annotated[list[Section], Field(min_length=1, max_length=30)]


class SectionCounts(StrictModel):
    type: Literal['section_counts'] = 'section_counts'
    request_id: Identifier
    counts: dict[Section, Annotated[int, Field(ge=0, le=10000)]]
