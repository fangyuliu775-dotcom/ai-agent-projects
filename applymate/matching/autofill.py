"""Build a local-only Chrome autofill plan merging tailored resume content + Track A web-only answers."""
import re
from time import time

from fastapi import HTTPException
from pydantic import ValidationError

from bridge_protocol import MAX_MESSAGE, PRIVATE_FIELD, FillFileItem, FillItem, FillPlan, Identifier, ScanPayload, StrictModel
from matching.composition import compose
from matching.date_ranges import INTERVAL
from matching.form_privacy import manual
from matching.education import DERIVED, EDUCATION, parents
from matching.fields import LEGAL, PRIVATE, PROTECTED, SENSITIVE, STANDARDS, contextual_keys
from matching.form_skill import CONTEST
from matching.records import TABLES, explicit_index, section_counts
from matching.schemas import ObjectId
from matching.semantic import canonical_key
from matching.store import MatchStore
from matching.structure import compatible
from matching.workflow import SECTIONS, categorize, load_inputs, lookup_record, match_data, verify
from resume.attachments import AttachmentStore


class PrepareFill(StrictModel):
    request_id: Identifier
    session_id: ObjectId


EXCLUDED = (PRIVATE_FIELD, PRIVATE, PROTECTED, LEGAL, *(rule for _, rule in SENSITIVE),
            re.compile(r'授权|证件|推荐人|亲属|家庭成员|联系人|紧急联系|监护人|担保人|联系人姓名|referee|emergency|referrer|guardian|signature|spouse|parent|reference contact', re.I))
USER_ANSWER_BLOCKED = (PRIVATE_FIELD, PRIVATE, LEGAL,
                       re.compile(r'授权|证件|推荐人|亲属|家庭成员|紧急联系|监护人|担保人|referee|emergency|referrer|guardian|signature|spouse|parent', re.I))
CONTROL_KEYS = {'email': {'email'}, 'tel': {'phone'}, 'url': {'website', 'linkedin'},
                'number': {'gpa', 'graduation', 'education_start', 'award_date', 'contest_date'}}
SAFE_REUSABLE_KEYS = {'location_preference', 'availability', 'work_mode', 'job_type', 'preferred_role', 'transfer_acceptance', 'relocation', 'experience_length', 'wechat', 'unknown'}


def _field_context(field):
    context = ' '.join(v or '' for v in (field.label, field.id, field.name, field.group, field.placeholder,
                                        *(option.label for option in field.options)))
    return re.sub(r'([a-z])([A-Z])', r'\1 \2', context).replace('_', ' ').casefold()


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
    return not any(pattern.search(_field_context(field)) for pattern in EXCLUDED)


def eligible_user_answer(field, key):
    """Safety gate for answers explicitly entered by the user in Track A for this exact form."""
    if field.type not in {'email', 'tel', 'url', 'text', 'number', 'textarea', 'date', 'month', 'select', 'radio', 'checkbox', 'combobox', 'listbox'}:
        return False
    if len({option.label for option in field.options}) != len(field.options):
        return False
    if key in {'manual'}:
        return False
    return not any(pattern.search(_field_context(field)) for pattern in USER_ANSWER_BLOCKED)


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


def _check_date_ranges(items, keys):
    # Compare at the precision shared by both endpoints of the same record.
    ranges = {}
    for item in items:
        key = keys.get(item.field_key)
        path = (STANDARDS[key].resume_path or '') if key in STANDARDS else ''
        unit = path.rsplit('.', 1)[-1]
        if unit not in {'start_date', 'end_date'} or len(item.lines) != 1 or not item.record_path:
            continue
        match = re.fullmatch(r'(\d{4})(?:[-./年](\d{1,2})(?:[-./月](\d{1,2})日?)?月?)?年?', item.lines[0].strip())
        if match:
            ranges.setdefault(item.record_path, {})[unit] = tuple(int(x) for x in match.groups() if x)
    for bounds in ranges.values():
        if len(bounds) == 2:
            start, end = bounds['start_date'], bounds['end_date']
            length = min(len(start), len(end))
            if start[:length] > end[:length]:
                raise HTTPException(422, '同一段经历的开始日期晚于结束日期，请先核对这两个日期。')


def prepare_plan(entry, body, store):
    scan = ScanPayload.model_validate(entry['payload'])
    page = scan.page
    match_store = MatchStore(store)
    report = match_store.report(body.session_id)
    if (report.status == 'cancelled' or not page.company or not page.job_title or
            (page.url, page.company, page.job_title) != (report.page_url, report.company, report.job_title)):
        raise HTTPException(409, '岗位或网页不一致，请重新匹配。')
    version = store.get_version(report.resume_version_id)
    if not version:
        raise HTTPException(409, '找不到对应简历版本。')
    revised, _ = compose(report, version.profile)
    supplements = {item.key: item for item in match_store.supplements() if item.reusable}
    state = {'scan': scan, 'resume': version.model_copy(update={'profile': revised}), 'supplements': supplements, 'model_keys': set()}
    state.update(load_inputs(state))
    keys = contextual_keys(state['fields'])
    # Reuse V2 AI whole-page semantic keys when compatible, before falling back to unknown.
    for f in state['fields']:
        semantic = canonical_key(getattr(f, 'semantic_key', None))
        if f.field_key not in keys and semantic is not None and compatible(f, STANDARDS[semantic].resume_path):
            keys[f.field_key] = semantic
    paths = reviewed_keys(entry, report, state['fields'], keys)
    state['model_keys'] = set(paths)
    state['keys'] = {f.field_key: keys.get(f.field_key, 'unknown') for f in state['fields']}
    for step in (match_data, verify, categorize):
        state.update(step(state))

    report_by_key = {f.field_key: f for f in report.fields}
    items = []
    for field, result in zip(state['fields'], state['results'], strict=True):
        if manual(field):
            continue
        # Priority 1: Explicit user answer entered in Track A for this exact form & field.
        confirmed = report_by_key.get(field.field_key)
        if confirmed and confirmed.resolution == 'skipped':
            continue
        if (confirmed and confirmed.resolution == 'answered'
                and INTERVAL.fullmatch(confirmed.target_path or '')
                and report.scan_at != entry['received_at']):
            # Identical field keys and labels after a re-scan can refer to a different row.
            continue
        if (confirmed and confirmed.resolution == 'answered' and confirmed.answer
                and confirmed.label == field.label and confirmed.kind == field.type
                and eligible_user_answer(field, confirmed.standard_key)):
            val = confirmed.answer
            lines = val if isinstance(val, list) else [line.strip() for line in val.splitlines() if line.strip()]
            choices = [o.label for o in field.options]
            live_target = field.type in {'combobox','listbox'} and field.collection_status in {'partial','searchable','target_found'}
            if lines and (live_target or not choices or all(line in choices for line in lines)):
                try:
                    items.append(FillItem(field_key=field.field_key, lines=lines, source=f'本次补填 · {confirmed.standard_label}', confirmed=True, record_path=confirmed.record.path if confirmed.record else None, choice_path=[]))
                    continue
                except ValidationError:
                    pass

        # A rejected or unrepresentable confirmation must never fall through to a different answer.
        if confirmed and confirmed.resolution == 'answered':
            continue
        # Priority 1.5: AI-Native Matching Agent result scoped to this exact scan
        # (no V1 rule-type rejections like blocking Moka combobox dates/phone or recent company!)
        if (report.scan_at == entry['received_at'] and confirmed and confirmed.status == 'matched'
                and confirmed.suggestion and confirmed.evidence
                and confirmed.evidence[0].source in {'resume', 'supplement'}
                and confirmed.label == field.label and confirmed.kind == field.type
                and (report.engine == 'ai' or result.status != 'matched' or (bool(field.options) and confirmed.suggestion != result.suggestion))
                and eligible_user_answer(field, confirmed.standard_key)):
            val = confirmed.suggestion
            lines = val if isinstance(val, list) else [line.strip() for line in val.splitlines() if line.strip()]
            choices = [o.label for o in field.options]
            live_search = (field.type in {'combobox', 'listbox'} and
                           field.collection_status in {'partial', 'searchable', 'target_found', 'cascading'} and
                           val == confirmed.evidence[0].value)
            if lines and (live_search or not choices or all(line in choices for line in lines)):
                try:
                    src = 'AI 匹配简历' if confirmed.evidence[0].source == 'resume' else '网申资料库'
                    items.append(FillItem(field_key=field.field_key, lines=lines, source=f'{src} · {confirmed.standard_label}', record_path=confirmed.record.path if confirmed.record else None, choice_path=[]))
                    continue
                except ValidationError:
                    pass

        if confirmed and (confirmed.resolution == 'answered' or confirmed.status in {'confirm', 'manual'}):
            continue
        # Priority 2: Verified tailored resume match (includes Track B rewritten descriptions!) or safe reusable supplement.
        from_resume = bool(result.evidence and result.evidence[0].source == 'resume')
        from_safe_supplement = bool(result.evidence and result.evidence[0].source == 'supplement' and result.standard_key in SAFE_REUSABLE_KEYS)
        if (result.status != 'matched'
                or (not result.target_path and result.standard_key not in DERIVED and result.standard_key not in CONTEST and not from_safe_supplement)
                or not result.suggestion or not (from_resume or from_safe_supplement)
                or not eligible(field, result.standard_key)):
            continue
        if field.field_key in paths and paths[field.field_key] != result.target_path:
            continue
        value = result.suggestion
        lines = value if isinstance(value, list) else [line.strip() for line in value.splitlines() if line.strip()]
        dynamic = (result.standard_key in EDUCATION and field.type in {'combobox', 'select'} or
                   result.standard_key in CONTEST and field.type == 'combobox')
        if field.options and not dynamic and any(line not in result.options for line in lines):
            continue
        if from_safe_supplement:
            source = f'常用资料 · {result.standard_label}'
        else:
            section = re.split(r'[.\[]', result.target_path or result.evidence[0].path)[0]
            record = result.record.title if result.record else None
            source = f'{record or SECTIONS[section]} · {result.standard_label}'
        try:
            path = []
            if dynamic and result.standard_key in {'major', 'major_group'}:
                path = parents(lookup_record(revised.model_dump(), result.record), result.standard_key)
            items.append(FillItem(field_key=field.field_key, lines=lines, source=source, record_path=result.record.path if result.record else None, choice_path=path))
        except ValidationError:
            continue  # Ineligible content (e.g. a local file path) must never reach the extension.
    att_store = AttachmentStore(store)
    file_items: list[FillFileItem] = []
    for raw_f in scan.fields:
        if raw_f.type != 'file':
            continue
        lbl = raw_f.label or '上传文件'
        acc = list(raw_f.accept or [])
        matched = att_store.match_for_field(lbl, acc)
        try:
            file_items.append(FillFileItem(
                field_key=raw_f.field_key,
                label=lbl,
                accept=acc,
                attachment_id=matched.id if matched else None,
                filename=matched.filename if matched else None,
                mime_type=matched.mime_type if matched else None,
                size=matched.size if matched else 0,
            ))
        except ValidationError:
            continue

    sec_targets = section_counts(revised, ['education', 'experience', 'internship', 'projects', 'awards', 'certifications', 'languages'])
    sec_targets = {k: v for k, v in sec_targets.items() if v > 0}

    if not items and not file_items:
        raise HTTPException(422, '没有可靠且可填写的字段。')
    date_keys = {f.field_key: f.standard_key for f in report.fields}
    date_keys.update({k:v for k,v in state['keys'].items() if v != 'unknown'})
    _check_date_ranges(items, date_keys)
    plan = FillPlan(
        request_id=body.request_id,
        items=items,
        expires_at=int(time()) + 300,
        overwrite=True,
        session_id=report.session_id,
        section_targets=sec_targets,
        file_items=file_items,
    )
    if len(plan.model_dump_json().encode()) > MAX_MESSAGE:
        raise HTTPException(413, '填写内容超过限制。')
    return plan
