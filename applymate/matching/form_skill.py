"""Retrieve module-local field meanings. Only local, confirmed resume text can supply facts."""
import json
import re
from pathlib import Path
from unicodedata import normalize

from matching.screening import normalized
from matching.structure import module


CATALOG = json.loads((Path(__file__).parent / 'skills/applymate-form/fields.json').read_text(encoding='utf-8'))
OPTION_TAXONOMY = json.loads((Path(__file__).parent / 'skills/applymate-form/option_taxonomy.json').read_text(encoding='utf-8'))
CONTEST = {
    'contest_name': ('竞赛名称', 'name'), 'contest_prize': ('所获奖项', 'prize'),
    'contest_level': ('赛事级别', 'level'), 'contest_date': ('获奖时间', 'date'),
    'contest_issuer': ('颁奖单位', 'issuer'), 'contest_details': ('竞赛描述', 'description'),
    'contest_role': ('参赛角色', 'role'), 'contest_start': ('参赛开始时间', 'start_date'),
    'contest_end': ('参赛结束时间', 'end_date'),
}


def credentials_supported(proposed, source):
    # A broad proficiency level is never evidence of a certificate or exam result.
    def credentials(value):
        value = ' '.join(value) if isinstance(value, list) else str(value or '')
        value = normalize('NFKC', value).casefold()
        value = re.sub(r'(?:大学)?英语(?:四级|4级)|四级|cet[\s-]*4', 'cet4', value)
        value = re.sub(r'(?:大学)?英语(?:六级|6级)|六级|cet[\s-]*6', 'cet6', value)
        value = value.replace('雅思','ielts').replace('托福','toefl')
        return {re.sub(r'\s+', '', x) for x in re.findall(
            r'cet[46]|(?:ielts|toefl|toeic|gre\b|gmat)(?:\s*\d+(?:\.\d+)?)?|全日制本科|非全日制本科', value)}
    return credentials(proposed) <= credentials(source)


def retrieve_taxonomy(label: str | None, desired: str | list[str] | None, options: list[str] | None = None) -> list[str]:
    """Retrieve relevant RAG taxonomy hints (e.g. MOE major roll-ups, degree/city/language mappings)."""
    vals = desired if isinstance(desired, list) else ([desired] if isinstance(desired, str) and desired.strip() else [])
    context = (label or '').casefold()
    joined = ' '.join(vals).casefold()
    category_labels = {
        'degree': r'学历|学位|degree|qualification|education level',
        'education_type': r'学习形式|培养|教育类型|学习方式|教育方式|全日制|study mode',
        'language_level': r'语言等级|熟练|水平|proficiency|language level',
        'job_type': r'工作类型|职位类别|雇佣|岗位类型|employment|job type',
    }
    hints: list[str] = []
    opts = options or []

    # 1. Major / Discipline roll-up hints (e.g. 地理信息科学 -> 地理学 / 地理科学类 / 理学)
    academic = re.search(r'专业|学科|门类|major|discipline|field of study', context)
    for group in OPTION_TAXONOMY.get('major_rollups', []) if academic else ():
        members = group.get('members', [])
        parents = group.get('parents', [])
        if any(m.casefold() == v.casefold() for v in vals for m in members):
            matched_opts = [o for o in opts if any(p in o or o in p for p in parents + members)]
            hint = f"相关学科候选（非等价，按字段层级核对） {' / '.join(parents)}" 
            if matched_opts:
                hint += f"（候选匹配选项：{', '.join(matched_opts[:6])}）"
            hints.append(hint)

    # 2. Synonym group hints
    for cat, groups in OPTION_TAXONOMY.get('synonyms', {}).items():
        if cat not in category_labels or not re.search(category_labels[cat], context):
            continue
        for syn in groups:
            if any(s.casefold() == v.casefold() for v in vals for s in syn):
                hints.append(f"相关词({cat})，不可据此推断未提供的资质或分数 {' / '.join(syn)}")
                break

    # 3. City / Province hints
    for city, prov in OPTION_TAXONOMY.get('city_province', {}).items():
        if city in joined and re.search(r'地点|省|城市|地区|居住|所在地|location|city|province', context):
            hints.append(f"省市归属：{city} -> {prov}")

    return hints[:6]


def retrieve(group, label):
    """Rank by character bigram Dice overlap; ties are context for classification, never facts."""
    entries = CATALOG.get(module((group or '').split('（同段字段：')[0]), {})
    query = normalized(label)
    if not query or not entries:
        return []

    def grams(s):
        return {s[i:i+2] for i in range(len(s)-1)}

    tokens = grams(query)
    def score(alias):
        if alias == query:
            return 1.0
        other = grams(alias)
        return 2 * len(tokens & other) / max(1, len(tokens) + len(other))

    ranked = []
    for key, aliases in entries.items():
        best, alias = max((score(normalized(a)), a) for a in aliases)
        if best >= .35:
            ranked.append((best, key, alias))
    return sorted(ranked, reverse=True)[:3]


def local_key(group, text):
    hits = [key for _, key, alias in retrieve(group, text) if normalized(alias) == text]
    return hits[0] if len(hits) == 1 else None


def allowed_suggestion(field, key):
    if key not in CONTEST:
        return True
    return (module(field.group) == 'competitions' and field.label_source != 'unidentified'
            and any(k == key and score >= .55 for score, k, _ in retrieve(field.group, field.label)))


# Only parse an award suffix at the end of an explicit event title. Never convert an
# award date to a participation period or infer a level from words like “全国”.
EVENT = re.compile(r'(?:大赛|挑战赛|竞赛|比赛|联赛|锦标赛|争霸赛|邀请赛|创意赛|设计赛|选拔赛|技能赛|挑战杯|蓝桥杯|数学建模美赛|黑客松|\b(?:competition|contest|hackathon|icpc|kaggle)\b)', re.I)
LEVEL = r'(?:国家级|国际级|全国级|省部级|省级|市级|校级|院级|国赛|省赛|校赛|全国总决赛)'
PRIZE = r'(?:特等奖|[一二三四五]等奖|[金银铜]奖|优胜奖|优秀奖|[冠亚季]军|第[一二三四五六七八九十\d]+名)'
SUFFIX = re.compile(rf'(?P<level>{LEVEL})?[\s·/|:：-]*(?P<prize>{PRIZE})$')
EXTRA = re.compile(r'^(?:竞赛|比赛|赛事|学科竞赛|参赛|竞赛获奖|竞赛项目|赛事获奖)(?:经历|记录|情况|信息)?$|^competitions?$', re.I)


def parse_event(text, explicit=False):
    raw = (text or '').strip()
    if not raw or len(raw) > 160 or re.search(r'奖学金|助学金|三好学生|优秀学生干部|优秀毕业生', raw):
        return None
    name = re.sub(r'^(?:竞赛名称|赛事名称|比赛名称)[:：]\s*', '', raw)
    suffix = SUFFIX.search(name)
    if suffix:
        name = name[:suffix.start()].rstrip(' ·/|:：-')
    if not name or (not explicit and not EVENT.search(name)) or re.match(r'^(?:观看|喜欢|协助举办|组织举办|承办|负责举办|参与组织|策划|筹备)', name):
        return None
    if re.search(r'管理系统|管理平台|报名系统|赛事平台|数据分析系统|小程序|官网开发|运营工具|[。；;\n]', name):
        return None
    return name, suffix['prize'] if suffix else '', (suffix['level'] or '') if suffix else ''


def competition_view(profile):
    """Read-only virtual rows. Keep original evidence paths even after filtering or deduplication."""
    entries = []
    consumed = {'awards': set(), 'projects': set(), 'additional_sections': set()}

    def add(table, index, row, title, explicit=False):
        parsed = parse_event(title, explicit)
        if not parsed:
            return False
        name, prize, level = parsed
        base = f'{table}[{index}]'
        origin = base + ('.content' if table == 'additional_sections' else '.name')
        facts = {'name': name, 'prize': prize, 'level': level}
        paths = {k: origin for k in facts}
        for key in ('date', 'issuer', 'role', 'start_date', 'end_date', 'description'):
            value = row.get(key)
            if value:
                facts[key] = '\n'.join(value) if isinstance(value, list) else value.strip()
                paths[key] = base + '.' + key
        detail = facts.get('description', '')
        if re.fullmatch(LEVEL, detail) and not level:
            facts['level'] = detail
            paths['level'] = paths['description']
        identity = re.sub(r'\s+', '', normalize('NFKC', name)).casefold()
        # Collapse only compatible duplicates; keep different editions, years and prizes distinct.
        same = [e for e in entries if e['identity'] == identity and all(
            not e.get(k) or not facts.get(k) or normalized(e[k]) == normalized(facts[k])
            for k in facts if k != 'name')]
        if len(same) == 1:
            existing = same[0]
            for key, value in facts.items():
                if value and not existing.get(key):
                    existing[key] = value
                    existing['paths'][key] = paths[key]
        else:
            entries.append({**facts, 'identity': identity, 'paths': paths})
        return True

    for table in ('awards', 'projects'):
        for i, row in enumerate(profile[table]):
            if add(table, i, row, row['name']):
                consumed[table].add(i)
    for i, row in enumerate(profile['additional_sections']):
        if not EXTRA.fullmatch((row['title'] or '').strip()):
            continue
        lines = [v.strip() for v in row['content'] if v.strip()]
        parsed = [add('additional_sections', i, {}, v, bool(re.match(r'^(?:竞赛|赛事|比赛)名称[:：]', v))) for v in lines]
        if parsed and all(parsed):
            consumed['additional_sections'].add(i)
    return entries, consumed


def contest_fact(row, key, siblings):
    """Return a display value and the real leaves supporting it, never a synthetic resume path."""
    leaf = CONTEST[key][1]
    if leaf != 'description':
        return (row[leaf], [row['paths'][leaf]]) if row.get(leaf) else (None, [])
    parts, paths = [], []
    for k, label in [('level', ''), ('prize', ''), ('date', '获奖时间：'), ('issuer', '颁奖单位：'),
                     ('role', '角色：'), ('description', '')]:
        value = row.get(k)
        if not value or (k != 'description' and 'contest_' + k in siblings):
            continue
        if k == 'description' and value == row.get('level'):
            continue
        if k != 'description' and value in row.get('description', '') and value != row['description']:
            continue
        parts.append(label + value)
        paths.append(row['paths'][k])
    return '；'.join(parts) or None, list(dict.fromkeys(paths))
