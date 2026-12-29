"""Place confirmed tailored changes in a private copy of the matching session's resume.

Dual-track separation:
- Track A (web-only form answers with `include_in_copy=False`) are NEVER written into the resume copy.
- Track B (accepted JD phrasing rewrites) replace the matched sentence IN-PLACE inside the copy.
- Track B (JD factual gap replies) merge into the matching experience or supplementary section.
- Master resume is never mutated here; explicit sync to master happens only when requested by the user.
"""
import re

from matching.fields import OPTION_OTHER, PRIVATE, SENSITIVE, STANDARDS
from matching.records import TABLES
from matching.schemas import FieldResult, Input, JDRewrite, Report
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


def apply_field(profile, field, placement, *, overwrite: bool = False):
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
        elif overwrite and field.standard_key == 'project_duties':
            values = [v if re.match(r'^(?:项目职责|个人职责|本人职责|核心任务|负责|主导)', v) else f'项目职责：{v}' for v in values]
        elif overwrite and field.standard_key == 'work_results':
            values = [v if re.match(r'^(?:工作业绩|实习成果|工作成果|核心成果|成果|业绩)', v) else f'工作业绩：{v}' for v in values]
        additions = distinct(values, current)
        if additions:
            current.extend(additions)
            placement.text = ('\n' if leaf == 'description' else '、').join(additions)
        else:
            placement.skipped = '已有相同内容'
    elif current and current.strip():
        new_text = '、'.join(values)
        if current.strip() == new_text:
            placement.skipped = '已有相同内容'
        elif overwrite:
            placement.text = new_text
            setattr(obj, leaf, new_text)
        else:
            placement.skipped = '保留简历已有信息'
    else:
        placement.text = '、'.join(values)
        setattr(obj, leaf, placement.text)


def apply_rewrite(profile: ResumeProfile, rw: JDRewrite, placement: Placement):
    final = clean(rw.edited_text or rw.suggested)
    if not final or PRIVATE.search(final) or any(rule.search(final.casefold()) for _, rule in SENSITIVE):
        placement.skipped = '内容不适用'
        return
    placement.section = rw.section_label
    placement.title = rw.entry_title
    if rw.target_path == 'summary':
        if profile.summary and rw.original in profile.summary:
            profile.summary = profile.summary.replace(rw.original, final, 1)
            placement.section = placement.section or '个人简介'
            placement.text = final
        else:
            placement.skipped = '原简介已变化'
        return
    m = re.fullmatch(r'(projects|experience)\[(\d+)\]\.description', rw.target_path)
    if not m:
        placement.skipped = '目标路径不支持'
        return
    table, idx = m[1], int(m[2])
    rows = getattr(profile, table)
    if not (0 <= idx < len(rows)):
        placement.skipped = '对应经历不存在'
        return
    row = rows[idx]
    identity, section_name, _ = TABLES[table]
    placement.section = placement.section or section_name
    placement.title = placement.title or (getattr(row, identity) or '')
    # Exact bullet match first, then substring replacement within a bullet.
    for i, bullet in enumerate(row.description):
        if bullet.strip() == rw.original.strip():
            row.description[i] = final
            placement.text = final
            return
    for i, bullet in enumerate(row.description):
        if rw.original in bullet:
            row.description[i] = bullet.replace(rw.original, final, 1)
            placement.text = final
            return
    placement.skipped = '原表述已变化'


def apply_jd(profile, item, placement, extras):
    text = clean(item.answer)
    if PRIVATE.search(text) or any(rule.search(text.casefold()) for _, rule in SENSITIVE):
        placement.skipped = '涉及个人申请信息'
        return
    if not text:
        placement.skipped = '没有可补充的内容'
        return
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
        if field.resolution != 'answered' or not field.answer or not field.include_in_copy:
            continue
        entry = Placement(source=field.field_key, label=field.standard_label)
        apply_field(revised, field, entry)
        placements.append(entry)
    for rw in (report.jd.rewrites if report.jd else []):
        if rw.status != 'accepted':
            continue
        entry = Placement(source=rw.id, label='话术精修')
        apply_rewrite(revised, rw, entry)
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
