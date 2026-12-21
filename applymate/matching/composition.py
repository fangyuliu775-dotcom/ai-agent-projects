"""Place confirmed answers in a private copy of the matching session's resume."""
import re

from matching.fields import OPTION_OTHER, PRIVATE, SENSITIVE, STANDARDS
from matching.records import TABLES
from matching.schemas import FieldResult, Input, Report
from matching.screening import normalized
from resume.schemas import AdditionalSection, ResumeProfile


class Placement(Input):
    source: str
    label: str
    section: str = ''
    title: str = ''
    text: str = ''
    skipped: str = ''


EMPTY = re.compile(
    r'(?:暂时?|目前)?(?:(?:无|没有)(?:相关)?(?:经验|经历|内容|补充)?|不适用|不清楚|不知道|不填写|跳过|'
    r'不写入简历|无需补充|不涉及|否|n a|na|none|no|no (?:relevant )?experience|not applicable)'
)


def clean(value):
    text = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', value).strip()
    return '' if not text or EMPTY.fullmatch(normalized(text)) else text


def distinct(values, existing):
    # Keep meaningful punctuation (C, C++ and C# are different skills).
    seen = {' '.join(s.split()).casefold() for s in existing}
    result = []
    for value in values:
        key = ' '.join(value.split()).casefold()
        if key and key not in seen:
            seen.add(key)
            result.append(value)
    return result


def resolve_row(profile, field: FieldResult, template: str):
    table, leaf = template.split('[].')
    rows = getattr(profile, table)
    identity, section, _ = TABLES[table]
    # Only walk known schema members. Never evaluate a stored path or guess a row by order.
    if field.target_path or field.record:
        path = field.target_path or f'{field.record.path}.{leaf}'
        candidates = [i for i in range(len(rows)) if path == f'{table}[{i}].{leaf}'
                      and (not field.record or field.record.path == f'{table}[{i}]')]
    else:
        paths = {e.path for e in field.evidence if e.source == 'resume'}
        candidates = [i for i in range(len(rows)) if f'{table}[{i}].{leaf}' in paths or (not paths and len(rows) == 1)]
    if len(candidates) != 1:
        return None
    row = rows[candidates[0]]
    return row, leaf, section, getattr(row, identity) or ''


def apply_field(profile, field, placement):
    standard = STANDARDS.get(field.standard_key)
    template = standard.resume_path if standard and field.resume_field else None
    if not template:
        placement.skipped = '仅用于申请'
        return
    values = field.answer if isinstance(field.answer, list) else [field.answer]
    values = [clean(field.other or '') if field.options and OPTION_OTHER.fullmatch(normalized(v)) else clean(v)
              for v in values]
    values = distinct(values, [])
    if not values:
        placement.skipped = '没有可补充的内容'
        return
    if '[].' in template:
        target = resolve_row(profile, field, template)
        if not target:
            placement.skipped = '无法唯一确定对应经历'
            return
        obj, leaf, placement.section, placement.title = target
    elif field.target_path and field.target_path != template:
        placement.skipped = '与原简历位置不一致'
        return
    elif template.startswith('personal_info.'):
        obj, leaf, placement.section = profile.personal_info, template.split('.')[1], '基本信息'
    else:
        obj, leaf = profile, template
        placement.section = '专业技能' if leaf == 'skills' else '个人简介'
    current = getattr(obj, leaf)
    if isinstance(current, list):
        if leaf != 'description':
            values = [s.strip() for v in values for s in re.split('[、，,；;\n]', v)]
        additions = distinct(values, current)
        if additions:
            current.extend(additions)
            placement.text = ('\n' if leaf == 'description' else '、').join(additions)
        else:
            placement.skipped = '已有相同内容'
    elif current and current.strip():
        placement.skipped = '已有相同内容' if current.strip() == '、'.join(values) else '保留简历已有信息'
    else:
        placement.text = '、'.join(values)
        setattr(obj, leaf, placement.text)


def apply_jd(profile, item, placement, extras):
    text = clean(item.answer)
    if PRIVATE.search(text) or any(rule.search(text.casefold()) for _, rule in SENSITIVE):
        placement.skipped = '涉及个人申请信息'
        return
    if not text:
        placement.skipped = '没有可补充的内容'
        return
    # A JD citation alone is not proof that a new achievement belongs to that project.
    # Require a unique name in the answer, or a quote repeated in the answer itself.
    matches = []
    for table in ('projects', 'experience'):
        identity, section, _ = TABLES[table]
        for i, row in enumerate(getattr(profile, table)):
            name = getattr(row, identity)
            if not name:
                continue
            named = len(name) >= 2 and name.casefold() in text.casefold()
            cited = (item.path == f'{table}[{i}].description' and len(item.quote) >= 6
                     and item.quote in text and any(item.quote in s for s in row.description))
            if named or cited:
                matches.append((row, name, section))
    if len(matches) == 1:
        row, placement.title, placement.section = matches[0]
        destination = row.description
    else:
        placement.section = '补充信息'
        destination = extras
    original = [s for row in [*profile.projects, *profile.experience] for s in row.description]
    original.extend(s for row in profile.additional_sections for s in row.content)
    if not distinct([text], [*original, *extras, profile.summary or '', *profile.skills]):
        placement.skipped = '已有相同内容'
        return
    destination.append(text)
    placement.text = text


def compose(report: Report, profile: ResumeProfile):
    revised = profile.model_copy(deep=True)
    placements = []
    for field in report.fields:
        if field.resolution != 'answered' or not field.answer:
            continue
        entry = Placement(source=field.field_key, label=field.standard_label)
        apply_field(revised, field, entry)
        placements.append(entry)
    extras = []
    for index, item in enumerate(report.jd.items if report.jd else []):
        if item.resolution != 'answered' or not item.answer:
            continue
        entry = Placement(source=f'jd_{index}', label='岗位相关经历')
        apply_jd(revised, item, entry, extras)
        placements.append(entry)
    if extras:
        revised.additional_sections.append(AdditionalSection(title='补充信息', content=extras))
    return revised, placements
