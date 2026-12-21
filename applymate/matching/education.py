"""Local catalogue lookup. A subject category is a form answer, never a resume edit.

Sources: MOE undergraduate catalogue (2026), graduate catalogue (2022),
and PKU graduate admissions, Shenzhen (047), programme 070526.
See chrome-extension/README.md for the catalogue sources.
"""
import json
import re
from pathlib import Path

from matching.records import degree_level

CATALOG = json.loads(Path(__file__).with_name('discipline_catalog.json').read_text())
DERIVED = {'faculty', 'major_group', 'discipline'}
EDUCATION = DERIVED | {'major'}
# Institution-specific programmes are not national synonyms. Never choose on a substring.
PROGRAMS = {('北京大学', '国土空间规划'): '0705'}


def split_major(raw):
    match = re.fullmatch(r'(.{1,35}?(?:学院|学部|系))(?:\s+|[·/|：:，,、]\s*)(.+)', raw.strip())
    return (match[1], match[2].strip()) if match else (None, raw.strip())


def education_labels(row):
    faculty, major = split_major(row['major'] or '')
    level = degree_level(row['degree'])
    catalog = CATALOG['undergraduate' if level == 2 else 'graduate']
    code = None
    if level in (0, 1, 2):
        codes = [k for k, v in catalog.items() if v == major and len(k) >= (6 if level == 2 else 4)]
        if len(codes) == 1:
            code = codes[0]
        elif level in (0, 1):
            code = PROGRAMS.get(((row['school'] or '').strip(), major))
    return {'faculty': faculty, 'major': major, 'major_group': catalog.get(code[:4]) if code else None,
            'discipline': catalog.get(code[:2]) if code else None}


def option_name(text):
    # Some recruiters display the national code as a prefix, e.g. “0705 - 地理科学类”.
    return re.sub(r'^[（(【\[]?\d{2,7}[TK]*[）)】\]]?[.、:：\s-]*', '', text.strip())


def education_answer(row, key, field):
    labels = education_labels(row)
    name = labels[key]
    if not name:
        raise ValueError('没有唯一的专业分类依据')
    meaningful = [o.label for o in field.options if not re.match(r'^(请(?:选择|搜索)|--|select\b)', o.label, re.I)]
    if not meaningful:
        return name
    candidates = [name]
    if key == 'major' and field.label in {'专业', '所学专业'} and field.type != 'combobox':
        # Some sites label their flat *category* picker simply 专业. Check the complete menu first.
        names = {option_name(v) for v in meaningful if v not in {'其他', '其它'}}
        for size, level in [(4, 'major_group'), (2, 'discipline')]:
            known = {name for table in CATALOG.values() for code, name in table.items() if len(code) == size}
            if len(names) >= 2 and names <= known:
                candidates.append(labels[level])
    if key == 'major_group' and field.label in ('专业类别', '专业大类', '学科类别', '学科分类', '专业分类'):
        candidates.append(labels['discipline'])
    for value in candidates:
        matches = [o for o in meaningful if option_name(o) == value]
        if len(matches) == 1:
            return matches[0]
        if matches:
            raise ValueError('多个选项相同')
    # Cascading menus initially expose only their parent nodes. Resolve the leaf in Chrome.
    if field.type == 'combobox' and key in ('major', 'major_group'):
        return name
    raise ValueError('官网没有对应选项')


def parents(row, key):
    labels = education_labels(row)
    order = ['discipline', 'major_group', 'major']
    return [labels[k] for k in order[:order.index(key)] if labels[k] and labels[k] != labels[key]]
