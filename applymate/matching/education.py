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
    other_catalog = CATALOG['graduate' if level == 2 else 'undergraduate']
    code = None
    alt_group = None
    if level in (0, 1, 2):
        codes = [k for k, v in catalog.items() if v == major and len(k) >= (6 if level == 2 else 4)]
        if len(codes) == 1:
            code = codes[0]
        else:
            # Cross-lookup in the other MOE catalogue (e.g. undergrad major 地理信息科学 -> 070504 -> grad 0705 地理学!)
            other_codes = [k for k, v in other_catalog.items() if v == major and len(k) >= 4]
            if len(other_codes) == 1:
                code = other_codes[0]
                alt_group = catalog.get(code[:4]) or other_catalog.get(code[:4])
            elif level in (0, 1):
                code = PROGRAMS.get(((row['school'] or '').strip(), major))
        if code and not alt_group:
            alt_group = other_catalog.get(code[:4])
    major_group = catalog.get(code[:4]) if code else None
    if not major_group and alt_group:
        major_group = alt_group
    discipline = (catalog.get(code[:2]) or other_catalog.get(code[:2])) if code else None
    return {
        'faculty': faculty,
        'major': major,
        'major_group': major_group,
        'alt_major_group': alt_group if alt_group and alt_group != major_group else None,
        'discipline': discipline,
    }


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
    if key == 'major':
        # Always consider MOE first-level discipline / major_group, RAG major_rollups, and discipline category
        # in priority order (exact major first!), even when remote-search returned only 1-2 portal options!
        for lk in ('major_group', 'alt_major_group'):
            if labels.get(lk) and labels[lk] not in candidates:
                candidates.append(labels[lk])
        from matching.form_skill import OPTION_TAXONOMY
        for grp in OPTION_TAXONOMY.get('major_rollups', []):
            if any(m.casefold() == name.casefold() for m in grp.get('members', [])):
                for p in grp.get('parents', []):
                    if p not in candidates:
                        candidates.append(p)
        if labels.get('discipline') and labels['discipline'] not in candidates:
            candidates.append(labels['discipline'])
    if key == 'major_group':
        for extra in (labels.get('alt_major_group'), labels.get('discipline')):
            if extra and extra not in candidates:
                candidates.append(extra)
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
