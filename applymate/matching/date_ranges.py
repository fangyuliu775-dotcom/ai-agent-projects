"""Bind expanded form rows to real resume periods. No date inference or site rules."""
import re
from datetime import date

SECTIONS = {'projects': 'name', 'education': 'school', 'experience': 'company'}
INTERVAL = re.compile(r'(?:projects|education|experience)\[\d+\]\.(?:start|end)_date')
ONGOING = re.compile(r'至今|目前|现在|在职|在读|present|now|current', re.I)


def bound_date(field):
    path = field.get('target_path') or ''
    return bool(field.get('kind') in {'text', 'date', 'combobox'} and not field.get('options')
            and field.get('standard_key') in {'work_start','work_end','project_start','project_end',
                                              'education_start','graduation'}
            and INTERVAL.fullmatch(path) and (field.get('record') or {}).get('path') == path.split('.')[0])


def normalized(value):
    if not isinstance(value, str):
        return None
    if ONGOING.fullmatch(value.strip()):
        return '至今'
    parts = re.fullmatch(r'(\d{4})[-./年](\d{1,2})(?:[-./月](\d{1,2})[日号]?)?月?', re.sub(r'\s+', '', value))
    if not parts:
        return None
    try:
        parsed = date(int(parts[1]), int(parts[2]), int(parts[3] or 1))
    except ValueError:
        return None
    return parsed.isoformat() if parts[3] else parsed.isoformat()[:7]


def validate_override(field, answer, rows):
    if (answer.sync_to_master or answer.save_for_future or answer.include_in_copy or answer.other):
        raise ValueError('调整后的日期仅用于本次网页填写。')
    value = normalized(answer.value)
    if not value or len(value) != 10 or value != answer.value:
        raise ValueError('请确认有效的完整年月日。')
    path, side = field.target_path.split('.')
    peer = 'end_date' if side == 'start_date' else 'start_date'
    for row in rows:
        if row.result.get('target_path') != path + '.' + peer or row.resolution == 'skipped':
            continue
        other = normalized((row.answer or {}).get('answer') or row.result.get('suggestion'))
        if other and other != '至今':
            start, end = (value, other) if side == 'start_date' else (other, value)
            width = min(len(start),len(end))
            if start[:width] > end[:width]:
                raise ValueError('开始日期不能晚于结束日期。')


def align_ranges(raw, outline, profile, fields=()):
    """Use the two markers emitted from one live picker. Only a unique record
    anchor or a corroborated pair may supply values for dynamically added rows.
    """
    marks = []
    for line in outline:
        hit = re.search(r'\[(e\d+)\] date-input(?: readonly)? range=(start|end)\b', line)
        if hit:
            marks.append((*hit.groups(), '[已填]' in line))
    if not marks:
        return raw
    periods = {}
    anchors = {}
    for section, name in SECTIONS.items():
        for index, entry in enumerate(getattr(profile,section)):
            path = f'{section}[{index}]'
            periods[path] = [normalized(entry.start_date),normalized(entry.end_date)]
            title = getattr(entry,name)
            if title:
                anchors.setdefault(title.strip(),set()).add(path)
    for field in fields:
        if field.resolution=='answered' and INTERVAL.fullmatch(field.target_path or ''):
            path, side = field.target_path.split('.')
            if path in periods:
                periods[path][int(side=='end_date')] = normalized(field.answer)

    marked = {m[0] for m in marks}
    original, indexed = [], {}
    for act in raw.get('fill') or []:
        if not isinstance(act,dict):
            continue
        ids = act.get('n')
        ids = ids if isinstance(ids,list) else [ids]
        ids = [n.strip('[] ') for n in ids if isinstance(n,str)]
        if not marked.intersection(ids):
            original.append(act)
        vals = act.get('v')
        vals = vals if isinstance(vals,list) else [vals]
        for i,n in enumerate(ids):
            if re.fullmatch('e[0-9]+', n):
                indexed[n] = (vals[i] if i<len(vals) else None, act.get('r'), str(act.get('l') or ''))
    previous = 0
    additions = []
    used = set()
    for first,second in zip(marks,marks[1:]):
        if first[1]!='start' or second[1]!='end':
            continue
        a,b = first[0],second[0]
        low, previous = previous,int(b[1:])
        if first[2] or second[2] or int(b[1:]) != int(a[1:])+1:
            continue
        candidates = []
        for n,(val,_,label) in indexed.items():
            if low < int(n[1:]) < int(a[1:]) and isinstance(val,str) and re.search(
                    '学校|院校|公司|单位|雇主|项目名|项目标题|school|institution|company|employer|project',label,re.I):
                candidates.append(anchors.get(val.strip(),set()))
        pair = [indexed.get(n,(None,None,'')) for n in (a,b)]
        refs = {r for _,r,_ in pair if isinstance(r,str) and r}
        proposed = [normalized(v) for v,_,_ in pair]
        if len(refs)>1 or not refs.issubset(periods):
            continue
        if candidates:
            # Use the last nearby title, never a previous row's dates.
            choices = candidates[-1]
            if refs:
                choices = choices.intersection(refs)
        else:
            # A pair shortened to months is only usable when it uniquely identifies a
            # record; retain the days from that record. Never copy from a lone endpoint.
            choices = {p for p,values in periods.items() if all(proposed) and all(values)
                       and (not refs or p in refs)
                       and all(v == x or len(x)==7 and v[:7]==x for v,x in zip(values,proposed))}
        if len(choices)!=1:
            continue
        path = next(iter(choices))
        start,end = periods[path]
        if not start or not end or start=='至今' or path in used:
            continue
        width = min(len(start),len(end))
        if end!='至今' and start[:width]>end[:width]:
            continue
        used.add(path)
        for n,label,value in [(a,'开始日期',start),(b,'结束日期',end)]:
            additions.append(dict(n=[n],l=label,t='text',v=[value],p=[]))
    return dict(raw,fill=original+additions)
