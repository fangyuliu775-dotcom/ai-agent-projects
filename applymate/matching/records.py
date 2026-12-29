"""Bind related form controls to one row of the frozen resume before looking up facts."""
from collections import defaultdict
import re

from bridge_protocol import ScanField
from matching.fields import STANDARDS
from matching.form_skill import competition_view
from matching.schemas import RecordContext
from matching.screening import normalized


# Identity, section, identifiers used by repeating website controls.
TABLES = {
    'education': ('school', '教育经历', r'教育|学校|学历|educations?|schools?'),
    'projects': ('name', '项目经历', r'项目|projects?'),
    'experience': ('company', '工作经历', r'工作|实习|experiences?|employment|internships?'),
    'awards': ('name', '获奖经历', r'获奖|奖项|荣誉|awards?|honors?'),
    'certifications': ('name', '证书', r'证书|certificates?|certifications?'),
    'additional_sections': ('title', '其他信息', r'其他信息|补充信息|additional information'),
    'languages': ('name', '语言能力', r'语言(?:能力)?|languages?'),
}
FORM_TABLES = {**TABLES,
    'competitions': ('name', '竞赛', r'竞赛|比赛|赛事|competitions?'),
}
DEGREES = [r'博士|ph\.?\s?d|doctorate', r'硕士|master|m\.?\s?(?:sc|eng)\b|mba\b',
           r'本科|学士|bachelor|b\.?\s?(?:sc|eng)\b', r'专科|大专|associate']


def internship(position):
    return bool(re.search(r'实习|\bintern(?:ship)?\b', position or '', re.I))


def section_counts(profile, sections):
    """Only disclose counts for supported sections present in the current form."""
    result = {}
    contests, used = competition_view(profile.model_dump()) if profile and 'competitions' in sections else ([], {})
    for section in sections:
        if section == 'competitions':
            result[section] = min(10000, len(contests))
            continue
        table = 'experience' if section == 'internship' else section
        # New structural section types are valid bridge categories even when
        # ResumeProfile has no corresponding confirmed data yet. Treat them as
        # zero rather than raising AttributeError or inventing experiences.
        rows = getattr(profile, table, []) if profile else []
        if not isinstance(rows, list):
            rows = []
        if table == 'experience' and 'internship' in sections:
            rows = [r for r in rows if internship(r.position) == (section == 'internship')]
        # Preserve source indices, including a partially completed row before another record.
        result[section] = min(10000, len(rows) - len(used.get(table, ())))
    return result


def degree_level(text):
    return next((i for i, pattern in enumerate(DEGREES) if re.search(pattern, text or '', re.I)), None)


def education_order(row):
    level = degree_level(row['degree'])
    end = row['end_date'] or ''
    year = re.search(r'\d{4}', end)
    return (level if level is not None else len(DEGREES),
            -9999 if re.search(r'至今|在读|present', end, re.I) else -int(year[0]) if year else 0)


def explicit_index(field, table):
    pattern = FORM_TABLES[table][2]
    group = normalized(field.group)
    number = r'([1-9]\d?|[一二三四五六七八九十])(?!\d)'
    m = (re.search(rf'(?:{pattern})(?:经历|经验|背景|情况|信息|记录| experience)?\s*(?:第\s*)?{number}', group)
         or re.search(rf'第\s*{number}\s*[段个项条份]?\s*(?:{pattern})', group))
    if m:
        return int(m[1]) - 1 if m[1].isdigit() else '一二三四五六七八九十'.index(m[1])
    for attribute in (field.name, field.id):
        m = re.search(rf'(?:{pattern})(?:list|s|experiences?)?(?:\[(\d+)\]|\.(\d+)\.)', attribute or '', re.I)
        if m:
            return int(m[1] or m[2])
    return None


def hint(field, table, rows):
    identity = FORM_TABLES[table][0]
    text = normalized(f'{field.group or ""} {field.label}')
    named = [i for i, row in enumerate(rows) if len(name := normalized(row[identity])) >= 2 and name in text]
    if len(named) == 1:
        return named[0], '按经历名称关联'
    if table == 'education':
        level = degree_level(text)
        if level is not None or '研究生' in text:
            choices = [i for i, row in enumerate(rows) if degree_level(row['degree']) in ({level} if level is not None else {0, 1})]
            return (choices[0] if len(choices) == 1 else -1), '按学历层次关联'
        if '最高' in text or 'highest' in text:
            return min(range(len(rows)), key=lambda i: education_order(rows[i]), default=-1), '按最高学历关联'
    index = explicit_index(field, table)
    return (index, '按官网分组编号关联') if index is not None else None


def context(table, row, index, basis):
    identity, section, _ = FORM_TABLES[table]
    start, end = row.get('start_date'), row.get('end_date')
    dates = f'{start} – {end}' if start and end else f'开始：{start}' if start else f'结束：{end}' if end else ''
    detail = [row.get(k) for k in ('degree', 'major', 'position', 'role', 'issuer', 'date')]
    if dates:
        detail.append(dates)
    desc = row.get('description')
    if desc:
        text = desc[0] if isinstance(desc, list) else desc
        detail.append(text[:72] + ('…' if len(text) > 72 else ''))
    return RecordContext(path=f'{table}[{index}]', title=row[identity] or '', section=section,
                         detail=' · '.join(filter(None, detail)), basis=basis)


def bind_records(fields: list[ScanField], keys: dict[str, str], profile: dict, used: dict) -> dict[str, RecordContext]:
    tables = defaultdict(list)
    for f in fields:
        path = STANDARDS[keys[f.field_key]].resume_path or ''
        if '[].' in path:
            tables[path.split('[')[0]].append(f)
    result = {}
    for table, controls in tables.items():
        original = profile[table]
        indices = [i for i in range(len(original)) if i not in used.get(table, ())]
        rows = [original[i] for i in indices]
        identity = FORM_TABLES[table][0]
        # A repeated control starts a new block even when Chrome missed the next title.
        blocks = []
        # A degree sometimes precedes the school; a title can also be missing from
        # an intermediate award block. Respect the observed order of this form.
        title_first = STANDARDS[keys[controls[0].field_key]].resume_path.endswith('.' + identity)
        seen = {}
        current = None
        for f in controls:
            specific = hint(f, table, rows)
            key = keys[f.field_key]
            leaf = STANDARDS[key].resume_path.split('.')[-1]
            same_group = bool(
                blocks and f.group and blocks[-1][-1][0].group
                and normalized(f.group) == normalized(blocks[-1][-1][0].group)
            )
            duplicate = (leaf == identity and (key in seen or (title_first and not same_group)) and bool(seen)) or (
                key in seen and normalized(f.label) == seen[key])
            switched = (table == 'experience' and blocks and f.group and blocks[-1][-1][0].group and
                        bool(re.search(r'实习|internship', normalized(f.group))) !=
                        bool(re.search(r'实习|internship', normalized(blocks[-1][-1][0].group))))
            # An observed row is stronger evidence than duplicate labels within that row.
            if specific and current and specific[0] == current[0]:
                duplicate = False
            if not blocks or switched or (specific and current and specific[0] != current[0]) or duplicate:
                blocks.append([])
                seen = {}
                current = None
            current = specific or current
            seen[key] = normalized(f.label)
            blocks[-1].append((f, specific))
        if table == 'experience' and any(re.search(r'实习|internship', normalized(f.group)) for f in controls):
            # Websites often place internships before work even if the resume is in reverse order.
            positions = {kind: [i for i, row in enumerate(rows) if internship(row['position']) == kind]
                         for kind in (True, False)}
            counters = defaultdict(int)
            for block in blocks:
                kinds = {bool(re.search(r'实习|internship', normalized(f.group))) for f, _ in block if f.group}
                if len(kinds) != 1:
                    continue
                kind = kinds.pop()
                ordinal = next((v for f, _ in block if (v := explicit_index(f, table)) is not None), counters[kind])
                counters[kind] = ordinal + 1
                if ordinal >= len(positions[kind]):
                    continue
                index = positions[kind][ordinal]
                record = context(table, rows[index], index, '按实习与工作分组关联')
                for f, _ in block:
                    result[f.field_key] = record
            continue
        order = list(range(len(rows)))
        if table == 'education' and len(blocks) == 1:
            order.sort(key=lambda i: education_order(rows[i]))
        reserved = {h[0] for block in blocks for _, h in block if h}
        available = iter(i for i in order if i not in reserved)
        for block in blocks:
            selected = next((h for _, h in block if h), None)
            if selected:
                index, basis = selected
            else:
                index = next(available, -1)
                basis = '按简历顺序关联' if len(blocks) > 1 or table != 'education' else '按学历层次和毕业时间关联'
                # Alternate field labels on a single-row form can refer to the same fact.
                if index == -1 and len(rows) == 1 and len(block) == 1 and explicit_index(block[0][0], table) is None:
                    f = block[0][0]
                    if any(keys[f.field_key] == keys[other.field_key] and normalized(f.label) != normalized(other.label) for other in controls):
                        index = 0
            if 0 <= index < len(rows):
                record = context(table, rows[index], indices[index], basis)
                for field, _ in block:
                    result[field.field_key] = record
    return result


_DATE = r'(?:19|20)\d{2}(?:[./年-](?:1[0-2]|0?[1-9])月?)?(?!\d)'
_PERIOD = rf'(?:项目时间|项目周期|项目起止时间)[:：]\s*({_DATE})\s*(?:至|到|~|—|–|-)\s*({_DATE}|至今)'


def stated_fact(table, row, leaf):
    """Extract only explicitly labelled facts from this record's description."""
    patterns = {
        ('projects', 'role'): r'(?:^|[，,。;；\n])\s*(?:项目角色|担任角色|角色|project role)[:：]\s*([^，,。;；\n]{1,40})(?=[，,。;；\n]|$)',
        ('awards', 'date'): rf'(?:获奖时间|获奖日期|award date)[:：]\s*({_DATE})',
        ('projects', 'start_date'): _PERIOD,
        ('projects', 'end_date'): _PERIOD,
    }
    pattern = patterns.get((table, leaf))
    if not pattern:
        return None
    description = row.get('description') or []
    text = description if isinstance(description, str) else '\n'.join(description)
    values = {m[2 if leaf == 'end_date' else 1].strip() for m in re.finditer(pattern, text, re.I)}
    return values.pop() if len(values) == 1 else None
