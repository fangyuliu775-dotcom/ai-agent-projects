from typing import Annotated, Literal
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from bridge_protocol import ScanPage

MatchStatus = Literal['matched', 'confirm', 'missing', 'application', 'manual']
SessionStatus = Literal['in_progress', 'completed', 'cancelled']
AnswerText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
Value = str | list[str]
ObjectId = Annotated[str, StringConstraints(pattern=r'^[a-f0-9]{32}$')]
FieldKey = Annotated[str, StringConstraints(pattern=r'^field_[0-9]{3,6}$')]
RewriteId = Annotated[str, StringConstraints(pattern=r'^rw_[0-9]{1,4}$')]


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, hide_input_in_errors=True)


class Start(Input):
    job_id: ObjectId | None = None
    jd_text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=12000)] | None = None
    jd_only: bool = False


class AttachJD(Input):
    jd_text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=12000)]


class JDItem(Input):
    requirement: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    status: Literal['matched', 'partial', 'missing']
    path: Annotated[str, StringConstraints(max_length=120)]
    quote: Annotated[str, StringConstraints(strip_whitespace=True, max_length=400)]
    suggestion: Annotated[str, StringConstraints(strip_whitespace=True, max_length=400)]
    question: Annotated[str, StringConstraints(strip_whitespace=True, max_length=350)] = ''


class JDDimension(Input):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
    score: int = Field(ge=0, le=100)
    summary: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ''


class JDRewrite(Input):
    id: RewriteId = 'rw_1'
    target_path: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    section_label: Annotated[str, StringConstraints(strip_whitespace=True, max_length=60)] = ''
    entry_title: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] = ''
    original: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1200)]
    suggested: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1200)]
    keywords: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]] = Field(default_factory=list, max_length=8)
    rationale: Annotated[str, StringConstraints(strip_whitespace=True, max_length=240)] = ''
    missing_data_hint: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ''
    status: Literal['pending', 'accepted', 'ignored'] = 'pending'
    edited_text: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1200)] | None = None


class RewriteDecision(Input):
    status: Literal['pending', 'accepted', 'ignored']
    edited_text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1200)] | None = None


class JDAnalysis(Input):
    items: list[JDItem] = Field(min_length=1, max_length=40)
    score: int | None = Field(default=None, ge=0, le=100)
    dimensions: list[JDDimension] = Field(default_factory=list, max_length=6)
    strengths: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]] = Field(default_factory=list, max_length=8)
    rewrites: list[JDRewrite] = Field(default_factory=list, max_length=15)


class JDConversation(JDItem):
    answer: AnswerText | None = None
    resolution: Literal['pending', 'answered', 'skipped'] = 'pending'


class JDReply(Input):
    value: AnswerText | None


class JDReport(Input):
    items: list[JDConversation] = Field(min_length=1, max_length=40)
    text: str
    score: int | None = Field(default=None, ge=0, le=100)
    dimensions: list[JDDimension] = Field(default_factory=list, max_length=6)
    strengths: list[str] = Field(default_factory=list, max_length=8)
    rewrites: list[JDRewrite] = Field(default_factory=list, max_length=15)


class ImageText(Input):
    text: str


class Submit(Input):
    value: AnswerText | Annotated[list[AnswerText], Field(min_length=1, max_length=250)]
    other: AnswerText | None = None
    save_for_future: bool = False
    sync_to_master: bool = False
    include_in_copy: bool = True


class BatchAnswerItem(Submit):
    field_key: FieldKey


class BatchSubmit(Input):
    items: list[BatchAnswerItem] = Field(min_length=1, max_length=100)


class SupplementUpsert(Input):
    label: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    value: AnswerText | Annotated[list[AnswerText], Field(min_length=1, max_length=250)]
    other: AnswerText | None = None
    reusable: bool = True


class Evidence(BaseModel):
    source: Literal['resume', 'supplement', 'answer']
    path: str
    value: Value
    resume_version_id: int | None = None
    other: str | None = None


class RecordContext(BaseModel):
    path: str
    title: str
    detail: str
    section: str
    basis: str


class FieldResult(BaseModel):
    field_key: FieldKey
    label: str
    standard_key: str
    standard_label: str
    kind: str
    required: bool
    options: list[str]
    multiple: bool = False
    collection_status: str = "unknown"
    status: MatchStatus
    confidence: float = Field(ge=0, le=1)
    reason: str
    evidence: list[Evidence] = Field(default_factory=list)
    suggestion: Value | None = None
    reusable: bool = False
    resume_field: bool = False
    target_path: str | None = None
    record: RecordContext | None = None
    supplement_scope: str = ''
    ask: bool = False
    title_field: str | None = None
    answer: Value | None = None
    other: str | None = None
    resolution: Literal['pending', 'answered', 'skipped'] = 'pending'
    saved_for_future: bool = False
    include_in_copy: bool = True
    synced_to_master: bool = False


class ResumeCoverage(BaseModel):
    section: str
    label: str
    path: str
    value: Value
    covered_by: list[FieldKey] = Field(default_factory=list)
    keep_in_attachment: bool = True
    related_section_on_form: bool = False


class Screening(BaseModel):
    retained_keys: list[FieldKey]
    duplicates: int = 0
    unknown: int = 0


class SessionInfo(BaseModel):
    session_id: ObjectId
    company: str | None
    job_title: str | None
    page_url: str
    scan_at: datetime
    created_at: datetime
    updated_at: datetime
    status: SessionStatus
    resume_version_id: int


class Progress(BaseModel):
    total: int
    answered: int
    skipped: int
    pending: int
    current: FieldResult | None
    current_jd: int | None = None


class Report(SessionInfo):
    page: ScanPage | None
    counts: dict[MatchStatus, int]
    fields: list[FieldResult]
    coverage: list[ResumeCoverage]
    screening: Screening
    legacy: bool = False
    engine: Literal['ai', 'local']
    progress: Progress
    jd: JDReport | None = None
    synced_master_version: int | None = None
    sync_summary: str | None = None


class Supplement(BaseModel):
    key: str
    label: str
    value: Value
    other: str | None
    source: Literal['user_confirmed'] = 'user_confirmed'
    created_at: datetime
    updated_at: datetime
    reusable: bool


class Reuse(Input):
    reusable: bool
