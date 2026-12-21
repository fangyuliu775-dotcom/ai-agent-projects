"""Build a minimal, local-only set of suggestions from the same copy used for export."""
import re
from time import time

from fastapi import HTTPException
from pydantic import ValidationError

from bridge_protocol import MAX_MESSAGE, PRIVATE_FIELD, FillItem, FillPlan, Identifier, ScanPayload, StrictModel
from matching.composition import compose
from matching.education import DERIVED, EDUCATION, parents
from matching.fields import LEGAL, PRIVATE, PROTECTED, SENSITIVE, STANDARDS, contextual_keys
from matching.form_skill import CONTEST
from matching.records import TABLES, explicit_index
from matching.schemas import ObjectId
from matching.store import MatchStore
from matching.workflow import SECTIONS, categorize, load_inputs, lookup_record, match_data, verify


class PrepareFill(StrictModel):
    request_id: Identifier
    session_id: ObjectId


EXCLUDED = (PRIVATE_FIELD, PRIVATE, PROTECTED, LEGAL, *(rule for _, rule in SENSITIVE),
            re.compile(r'授权|证件|推荐人|亲属|家庭成员|联系人|紧急联系|监护人|担保人|联系人姓名|referee|emergency|referrer|guardian|signature|spouse|parent|reference contact', re.I))
CONTROL_KEYS = {'email': {'email'}, 'tel': {'phone'}, 'url': {'website', 'linkedin'},
                'number': {'gpa', 'graduation', 'education_start', 'award_date', 'contest_date'}}


def eligible(field, key):
    if field.type not in {'email', 'tel', 'url', 'text', 'number', 'textarea', 'date', 'month', 'select', 'radio', 'checkbox', 'combobox', 'listbox'}:
        return False
    if field.type in CONTROL_KEYS and key not in CONTROL_KEYS[field.type]:
        return False
    about = field.label_source == 'adjacent_text' and key == 'summary' and '自我评价' in (field.group or '')
    if not about and (field.confidence < .6 or field.label_source in {'unidentified', 'adjacent_text', 'control_text'}):
        return False
    if field.label_source == 'group' and field.type not in {'checkbox', 'radio'}:
        return False
    if len({option.label for option in field.options}) != len(field.options):
        return False
    context = ' '.join(v or '' for v in (field.label, field.id, field.name, field.group, field.placeholder,
                                        *(option.label for option in field.options)))
    context = re.sub(r'([a-z])([A-Z])', r'\1 \2', context).replace('_', ' ').casefold()
    return not any(pattern.search(context) for pattern in EXCLUDED)


def reviewed_keys(entry, report, fields, keys):
    """Reuse semantic labels only for verified rows of this exact scan, never model-supplied text."""
    if report.engine != 'ai' or report.scan_at != entry['received_at']:
        return {}
    previous = {f.field_key: f for f in report.fields}
    paths = {}
    for field in fields:
        fid = field.field_key
        old = previous.get(fid)
        if (fid in keys or not old or old.status != 'matched' or old.label != field.label or
                old.kind != field.type or field.confidence < .85 or not old.record or not old.evidence or
                old.evidence[0].source != 'resume' or old.evidence[0].path != old.target_path or
                old.standard_key not in STANDARDS or not eligible(field, old.standard_key)):
            continue
        path = STANDARDS[old.standard_key].resume_path or ''
        table = path.partition('[]')[0]
        if table not in TABLES or table == 'additional_sections' or '[]' not in path:
            continue
        if not re.fullmatch(r'(教育经历|工作经历|实习经历|项目经历|获奖经历|资格证书|语言能力) [1-9]\d?', field.group or ''):
            continue
        if explicit_index(field, table) is None or not re.search(TABLES[table][2], field.group):
            continue
        keys[fid] = old.standard_key
        paths[fid] = old.target_path
    return paths


def prepare_plan(entry, body, store):
    scan = ScanPayload.model_validate(entry['payload'])
    page = scan.page
    report = MatchStore(store).report(body.session_id)
    if (report.status == 'cancelled' or not page.company or not page.job_title or
            (page.url, page.company, page.job_title) != (report.page_url, report.company, report.job_title)):
        raise HTTPException(409, '岗位或网页不一致，请重新匹配。')
    version = store.get_version(report.resume_version_id)
    if not version:
        raise HTTPException(409, '找不到对应简历版本。')
    revised, _ = compose(report, version.profile)
    state = {'scan': scan, 'resume': version.model_copy(update={'profile': revised}), 'supplements': {}, 'model_keys': set()}
    state.update(load_inputs(state))
    keys = contextual_keys(state['fields'])
    paths = reviewed_keys(entry, report, state['fields'], keys)
    state['model_keys'] = set(paths)
    state['keys'] = {f.field_key: keys.get(f.field_key, 'unknown') for f in state['fields']}
    for step in (match_data, verify, categorize):
        state.update(step(state))
    items = []
    for field, result in zip(state['fields'], state['results'], strict=True):
        if (result.status != 'matched' or (not result.target_path and result.standard_key not in DERIVED and result.standard_key not in CONTEST) or not result.suggestion or not result.evidence
                or result.evidence[0].source != 'resume' or not eligible(field, result.standard_key)):
            continue
        if field.field_key in paths and paths[field.field_key] != result.target_path:
            continue
        value = result.suggestion
        lines = value if isinstance(value, list) else [line.strip() for line in value.splitlines() if line.strip()]
        dynamic = (result.standard_key in EDUCATION and field.type in {'combobox', 'select'} or
                   result.standard_key in CONTEST and field.type == 'combobox')
        if field.options and not dynamic and any(line not in result.options for line in lines):
            continue
        section = re.split(r'[.\[]', result.target_path or result.evidence[0].path)[0]
        record = result.record.title if result.record else None
        source = f'{record or SECTIONS[section]} · {result.standard_label}'
        try:
            path = []
            if dynamic and result.standard_key in {'major', 'major_group'}:
                path = parents(lookup_record(revised.model_dump(), result.record), result.standard_key)
            items.append(FillItem(field_key=field.field_key, lines=lines, source=source, choice_path=path))
        except ValidationError:
            continue  # Ineligible content (e.g. a local file path) must never reach the extension.
    if not items:
        raise HTTPException(422, '没有可靠且可填写的字段。')
    plan = FillPlan(request_id=body.request_id, items=items, expires_at=int(time()) + 300)
    if len(plan.model_dump_json().encode()) > MAX_MESSAGE:
        raise HTTPException(413, '填写内容超过限制。')
    return plan
