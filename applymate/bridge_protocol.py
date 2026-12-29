"""Version 1 of the local Chrome bridge. Shared by FastAPI and the native executable."""

import json
import re
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

MAX_MESSAGE = 512 * 1024
MAX_FIELDS = 300
MAX_SCAN_BYTES = 8 * 1024 * 1024
MAX_OPTIONS = 20000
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
    options: Annotated[list[FieldOption], Field(max_length=MAX_OPTIONS)]
    multiple: bool = False
    collection_status: Literal["complete", "partial", "searchable", "target_found", "cascading", "blocked", "unknown"] = "unknown"
    entry_index: int = Field(default=1, ge=1, le=300)
    format_hint: Text | None = None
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


class ScanChunk(StrictModel):
    type: Literal["scan_chunk"]
    request_id: Identifier
    index: int = Field(ge=0, lt=32)
    count: int = Field(ge=2, le=32)
    data: str = Field(min_length=1, max_length=400000)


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
    confirmed: bool = False
    record_path: Text | None = None
    # Exact ancestor labels for owned cascading menus, never executable selectors.
    choice_path: Annotated[list[Text], Field(max_length=4)] = Field(default_factory=list)


class FillFileItem(StrictModel):
    field_key: str = Field(pattern=r'^field_[0-9]{3,6}$')
    label: Text
    accept: Annotated[list[Text], Field(max_length=50)] = Field(default_factory=list)
    attachment_id: Annotated[str, StringConstraints(pattern=r'^[a-f0-9]{32}$')] | None = None
    filename: Text | None = None
    mime_type: Text | None = None
    size: Annotated[int, Field(ge=0, le=20_000_000)] = 0


Section = Literal[
    'education', 'experience', 'internship', 'projects', 'competitions', 'awards',
    'certifications', 'skills', 'languages', 'additional_sections',
    'research', 'publication', 'campus', 'volunteer', 'patent', 'training',
    'portfolio', 'research_direction',
]


class FillPlan(StrictModel):
    type: Literal['fill_plan'] = 'fill_plan'
    request_id: Identifier
    items: Annotated[list[FillItem], Field(max_length=MAX_FIELDS)]
    expires_at: int
    overwrite: bool = True
    session_id: Annotated[str, StringConstraints(pattern=r'^[a-f0-9]{32}$')] | None = None
    section_targets: dict[Section, Annotated[int, Field(ge=0, le=50)]] = Field(default_factory=dict)
    file_items: Annotated[list[FillFileItem], Field(max_length=40)] = Field(default_factory=list)


class SectionRequest(StrictModel):
    type: Literal['section_request']
    request_id: Identifier
    sections: Annotated[list[Section], Field(min_length=1, max_length=30)]


class SectionCounts(StrictModel):
    type: Literal['section_counts'] = 'section_counts'
    request_id: Identifier
    counts: dict[Section, Annotated[int, Field(ge=0, le=10000)]]


# An independent observation protocol. No URLs, locators, fields, answers or execution plans.
NodeId = Annotated[str, StringConstraints(pattern=r"^n[0-9]{1,10}$")]
SectionId = Annotated[str, StringConstraints(pattern=r"^section_[0-9]{1,8}$")]
Caption = Annotated[str, StringConstraints(max_length=48, pattern=r"^[\p{L}\p{N} +＋()（）·&、_-]+$")]
Signal = Literal['popup', 'link', 'input', 'tab', 'submit', 'excluded_region']
Evidence = Literal['wording', 'plus', 'dom', 'target', 'row', 'inside', 'nearest', 'column', 'popup', 'link', 'submit', 'insufficient']


def reject_sensitive(value):
    if isinstance(value, str) and (PRIVATE_FIELD.search(value) or re.search(r'\d{4}|\d[\s-]*\d[\s-]*\d[\s-]*\d|身份证|手机号|邮箱|电话|住址|姓名|密钥|令牌|token|secret|cookie', value, re.I)):
        raise ValueError('sensitive label')
    return value


class PageSection(StrictModel):
    id: SectionId
    scope: NodeId
    title: Caption | None
    fields: int = Field(ge=0, le=100000)
    parent: SectionId | None

    _title_check = field_validator('title')(reject_sensitive)


class SpatialHint(StrictModel):
    section: SectionId
    dx: float = Field(allow_inf_nan=False)
    dy: float = Field(allow_inf_nan=False)
    gap: int = Field(ge=0)
    row: bool
    column: bool
    inside: bool


class PageButton(StrictModel):
    id: NodeId
    scope: NodeId
    text: Caption | None
    aria: Caption | None
    title: Caption | None
    plus: bool
    graphic: bool
    pointer: bool
    visible: bool
    disabled: bool
    signals: list[Signal] = Field(max_length=6)
    dom: SectionId | None
    target: SectionId | None
    nearest: SectionId | None
    nearby: list[SpatialHint] = Field(max_length=8)

    _button_check = field_validator('text', 'aria', 'title')(reject_sensitive)


class EntranceRequest(StrictModel):
    type: Literal['entrance_request']
    request_id: Identifier
    snapshot_id: Identifier
    sections: list[PageSection] = Field(max_length=96)
    buttons: list[PageButton] = Field(min_length=1, max_length=16)

    @model_validator(mode='after')
    def check_references(self):
        scopes = {s.id: s.scope for s in self.sections}
        if len(scopes) != len(self.sections) or len({b.id for b in self.buttons}) != len(self.buttons):
            raise ValueError('duplicate ID')
        for s in self.sections:
            if s.parent and scopes.get(s.parent) != s.scope:
                raise ValueError('invalid parent')
        for b in self.buttons:
            for ref in (b.dom, b.target, b.nearest, *(r.section for r in b.nearby)):
                if ref and scopes.get(ref) != b.scope:
                    raise ValueError('invalid relation')
        return self


class EntranceDecision(StrictModel):
    id: NodeId
    kind: Literal['add', 'other', 'unknown']
    section: SectionId | None
    evidence: list[Evidence] = Field(min_length=1, max_length=6)


class EntranceReply(StrictModel):
    type: Literal['entrance_reply'] = 'entrance_reply'
    request_id: Identifier
    snapshot_id: Identifier
    status: Literal['ok', 'busy', 'unconfigured', 'unavailable', 'invalid', 'timeout']
    decisions: list[EntranceDecision] = Field(max_length=16)


# V2 AI-Native Whole-Page Understanding protocol (decoupled from V1 rule engine).
DistillNodeId = Annotated[str, StringConstraints(pattern=r"^e[0-9]{1,6}$")]
V2FieldId = Annotated[str, StringConstraints(pattern=r"^f[0-9]{1,5}$")]
V2SectionId = Annotated[str, StringConstraints(pattern=r"^s[0-9]{1,5}$")]
V2FieldType = Literal[
    'text', 'email', 'tel', 'url', 'number', 'date', 'month',
    'textarea', 'select', 'combobox', 'listbox', 'radio', 'checkbox', 'file',
]


class V2UnderstandRequest(StrictModel):
    type: Literal['v2_understand_request']
    request_id: Identifier
    pass_index: Annotated[int, Field(ge=1, le=4)] = 1
    page_domain: Text
    page_title: Annotated[str, StringConstraints(max_length=300)]
    outline: Annotated[list[Annotated[str, StringConstraints(min_length=1, max_length=600)]], Field(min_length=1, max_length=1800)]
    node_ids: Annotated[list[DistillNodeId], Field(max_length=1200)]
    raw_html_chars: Annotated[int, Field(ge=0, le=50_000_000)] = 0

    @model_validator(mode='after')
    def unique_node_ids(self):
        if len(set(self.node_ids)) != len(self.node_ids):
            raise ValueError('duplicate node id')
        return self


class V2Section(StrictModel):
    id: V2SectionId
    title: Text
    status: Literal['has_fields', 'empty', 'collapsed']
    expand_node_id: DistillNodeId | None = None
    expand_kind: Literal['add', 'expand', 'uncheck_none'] | None = None


class V2Field(StrictModel):
    field_id: V2FieldId
    label: Text
    section_title: Text | None = None
    entry_index: Annotated[int, Field(ge=1, le=50)] = 1
    field_type: V2FieldType
    required: bool = False
    semantic_key: Annotated[str, StringConstraints(min_length=1, max_length=80)] = 'unknown'
    semantic_label: Text = '待补充资料'
    control_node_ids: Annotated[list[DistillNodeId], Field(min_length=1, max_length=60)]
    options: Annotated[list[Text], Field(max_length=250)] = Field(default_factory=list)
    needs_option_probe: bool = False
    format_hint: Text | None = None


class V2RiskItem(StrictModel):
    label: Text
    reason: Literal['sensitive', 'legal_consent', 'submit_or_nav', 'login_modal', 'other']


class V2Metrics(StrictModel):
    model: Text
    raw_html_chars: Annotated[int, Field(ge=0)]
    distilled_chars: Annotated[int, Field(ge=0)]
    prompt_tokens: Annotated[int, Field(ge=0)] = 0
    completion_tokens: Annotated[int, Field(ge=0)] = 0
    total_tokens: Annotated[int, Field(ge=0)] = 0
    elapsed_ms: Annotated[int, Field(ge=0)] = 0


class V2UnderstandReply(StrictModel):
    type: Literal['v2_understand_reply'] = 'v2_understand_reply'
    request_id: Identifier
    status: Literal['ok', 'busy', 'unconfigured', 'unavailable', 'invalid', 'timeout']
    company: Text | None = None
    job_title: Text | None = None
    page_summary: Annotated[str, StringConstraints(max_length=2000)] = ''
    sections: Annotated[list[V2Section], Field(max_length=100)] = Field(default_factory=list)
    fields: Annotated[list[V2Field], Field(max_length=MAX_FIELDS)] = Field(default_factory=list)
    risk_areas: Annotated[list[V2RiskItem], Field(max_length=60)] = Field(default_factory=list)
    metrics: V2Metrics | None = None


# V2 AI-Native Smart Fill protocol (dynamic multi-row expansion + holistic node-to-value mapping).
class V2FillPlanRequest(StrictModel):
    type: Literal['v2_fill_plan_request']
    request_id: Identifier
    session_id: Annotated[str, StringConstraints(pattern=r'^[a-f0-9]{32}$')]
    phase: Literal['expand', 'fill', 'verify']
    page_domain: Text
    page_title: Annotated[str, StringConstraints(max_length=300)]
    outline: Annotated[list[Annotated[str, StringConstraints(min_length=1, max_length=600)]], Field(min_length=1, max_length=2400)]
    node_ids: Annotated[list[DistillNodeId], Field(max_length=1600)]

    @model_validator(mode='after')
    def unique_node_ids(self):
        if len(set(self.node_ids)) != len(self.node_ids):
            raise ValueError('duplicate node id')
        return self


class V2ExpandAction(StrictModel):
    node_id: DistillNodeId
    section: Text
    clicks: Annotated[int, Field(ge=1, le=10)] = 1
    kind: Literal['add', 'expand', 'uncheck_none'] = 'add'


class V2FillAction(StrictModel):
    node_ids: Annotated[list[DistillNodeId], Field(min_length=1, max_length=60)]
    label: Text
    kind: V2FieldType
    lines: Annotated[list[Annotated[str, StringConstraints(min_length=1, max_length=8000)]], Field(min_length=1, max_length=250)]
    choice_path: Annotated[list[Text], Field(max_length=4)] = Field(default_factory=list)


class V2FileReminder(StrictModel):
    node_id: DistillNodeId
    label: Text
    accept: Annotated[list[Text], Field(max_length=50)] = Field(default_factory=list)
    attachment_id: Annotated[str, StringConstraints(pattern=r'^[a-f0-9]{32}$')] | None = None
    filename: Text | None = None
    mime_type: Text | None = None
    size: Annotated[int, Field(ge=0, le=20_000_000)] = 0


class V2FillPlanReply(StrictModel):
    type: Literal['v2_fill_plan_reply'] = 'v2_fill_plan_reply'
    request_id: Identifier
    status: Literal['ok', 'busy', 'unconfigured', 'unavailable', 'invalid', 'timeout']
    expand_actions: Annotated[list[V2ExpandAction], Field(max_length=24)] = Field(default_factory=list)
    fill_actions: Annotated[list[V2FillAction], Field(max_length=MAX_FIELDS)] = Field(default_factory=list)
    file_reminders: Annotated[list[V2FileReminder], Field(max_length=40)] = Field(default_factory=list)
    verify_summary: Text | None = None


class AttachmentChunkRequest(StrictModel):
    type: Literal['attachment_chunk_request']
    request_id: Identifier
    attachment_id: Annotated[str, StringConstraints(pattern=r'^[a-f0-9]{32}$')]
    chunk_index: Annotated[int, Field(ge=0, le=200)] = 0


class AttachmentChunkReply(StrictModel):
    type: Literal['attachment_chunk_reply'] = 'attachment_chunk_reply'
    request_id: Identifier
    status: Literal['ok', 'missing']
    attachment_id: Annotated[str, StringConstraints(pattern=r'^[a-f0-9]{32}$')]
    filename: Text = 'file'
    mime_type: Text = 'application/octet-stream'
    total_chunks: Annotated[int, Field(ge=0, le=200)] = 0
    chunk_index: Annotated[int, Field(ge=0, le=200)] = 0
    data_b64: Annotated[str, StringConstraints(max_length=420_000)] = ''


class V2OptionQuery(StrictModel):
    field_key: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    label: Text
    desired: Annotated[list[Text], Field(min_length=1, max_length=20)]
    options: Annotated[list[Text], Field(min_length=1, max_length=250)]
    is_multi: bool = False
    has_branches: bool = False
    path_so_far: Annotated[list[Text], Field(max_length=4)] = Field(default_factory=list)


class V2ResolveOptionsRequest(StrictModel):
    type: Literal['v2_resolve_options_request']
    request_id: Identifier
    session_id: Annotated[str, StringConstraints(pattern=r'^[a-f0-9]{32}$')] | None = None
    queries: Annotated[list[V2OptionQuery], Field(min_length=1, max_length=30)]


class V2OptionChoice(StrictModel):
    field_key: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    selected: Annotated[list[Text], Field(min_length=1, max_length=20)]
    is_branch: bool = False


class V2ResolveOptionsReply(StrictModel):
    type: Literal['v2_resolve_options_reply'] = 'v2_resolve_options_reply'
    request_id: Identifier
    status: Literal['ok', 'busy', 'unconfigured', 'unavailable', 'invalid', 'timeout']
    choices: Annotated[list[V2OptionChoice], Field(max_length=30)] = Field(default_factory=list)


class ProbeHintsRequest(StrictModel):
    type: Literal['probe_hints_request']
    request_id: Identifier


class ProbeHintsReply(StrictModel):
    type: Literal['probe_hints_reply'] = 'probe_hints_reply'
    request_id: Identifier
    hints: dict[Annotated[str, StringConstraints(min_length=1, max_length=40)], Annotated[list[Text], Field(max_length=16)]] = Field(default_factory=dict)


CalendarNodeId = Annotated[str, StringConstraints(pattern=r'^p[0-9]{1,4}$')]


class V2CalendarQuery(StrictModel):
    field_key: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    label: Text
    target_date: Text
    outline: Annotated[list[Annotated[str, StringConstraints(min_length=1, max_length=300)]], Field(min_length=1, max_length=160)]
    node_ids: Annotated[list[CalendarNodeId], Field(min_length=1, max_length=160)]


class V2CalendarPlanRequest(StrictModel):
    type: Literal['v2_calendar_plan_request']
    request_id: Identifier
    queries: Annotated[list[V2CalendarQuery], Field(min_length=1, max_length=12)]


class V2CalendarClick(StrictModel):
    node_id: CalendarNodeId
    clicks: Annotated[int, Field(ge=1, le=20)] = 1


class V2CalendarPlanItem(StrictModel):
    field_key: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    steps: Annotated[list[V2CalendarClick], Field(min_length=1, max_length=10)]
    done_after: bool = False


class V2CalendarPlanReply(StrictModel):
    type: Literal['v2_calendar_plan_reply'] = 'v2_calendar_plan_reply'
    request_id: Identifier
    status: Literal['ok', 'busy', 'unconfigured', 'unavailable', 'invalid', 'timeout']
    plans: Annotated[list[V2CalendarPlanItem], Field(max_length=12)] = Field(default_factory=list)


# Unified ReAct Browser Widget Agent protocol (handles ANY unknown dropdown, cascader, virtual list, or calendar!)
WidgetNodeId = Annotated[str, StringConstraints(pattern=r'^[cp][0-9]{1,4}$')]


class V2WidgetTask(StrictModel):
    field_key: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    label: Text
    goal: Annotated[list[Text], Field(min_length=1, max_length=20)]
    current_value: Annotated[str, StringConstraints(max_length=300)] = ''
    control_outline: Annotated[list[Annotated[str, StringConstraints(min_length=1, max_length=300)]], Field(max_length=40)] = Field(default_factory=list)
    overlay_outline: Annotated[list[Annotated[str, StringConstraints(min_length=1, max_length=300)]], Field(max_length=180)] = Field(default_factory=list)
    node_ids: Annotated[list[WidgetNodeId], Field(max_length=220)] = Field(default_factory=list)
    history: Annotated[list[Annotated[str, StringConstraints(min_length=1, max_length=200)]], Field(max_length=12)] = Field(default_factory=list)


class V2WidgetAgentRequest(StrictModel):
    type: Literal['v2_widget_agent_request']
    request_id: Identifier
    mode: Literal['probe', 'fill']
    today: Annotated[str, StringConstraints(pattern=r'^\d{4}-\d{2}-\d{2}$')]
    tasks: Annotated[list[V2WidgetTask], Field(min_length=1, max_length=12)]


class V2WidgetAction(StrictModel):
    tool: Literal['click', 'type', 'scroll', 'press_key', 'done', 'give_up']
    node_id: WidgetNodeId | None = None
    text: Annotated[str, StringConstraints(max_length=200)] | None = None
    times: Annotated[int, Field(ge=1, le=20)] = 1
    direction: Literal['down', 'up'] | None = None


class V2WidgetPlan(StrictModel):
    field_key: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    actions: Annotated[list[V2WidgetAction], Field(min_length=1, max_length=8)]
    chosen_value: Text | None = None
    discovered_options: Annotated[list[Text], Field(max_length=120)] = Field(default_factory=list)


class V2WidgetAgentReply(StrictModel):
    type: Literal['v2_widget_agent_reply'] = 'v2_widget_agent_reply'
    request_id: Identifier
    status: Literal['ok', 'busy', 'unconfigured', 'unavailable', 'invalid', 'timeout']
    plans: Annotated[list[V2WidgetPlan], Field(max_length=12)] = Field(default_factory=list)
