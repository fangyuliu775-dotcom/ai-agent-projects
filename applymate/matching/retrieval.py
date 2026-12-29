"""Field-scoped retrieval over the frozen profile, confirmed facts and live portal options."""
from __future__ import annotations

from collections import Counter
from math import log
import json
import re
import unicodedata

from matching.education import education_labels
from matching.fields import STANDARDS, contextual_keys
from matching.form_skill import retrieve_taxonomy
from matching.records import TABLES, bind_records
from matching.semantic import canonical_key


def normalize(value):
    return ' '.join(unicodedata.normalize('NFKC', str(value)).casefold().split())


def terms(value):
    text = normalize(value)
    return set(re.findall(r'[a-z0-9]+', text)) | {text[i:i + 2] for i in range(len(text) - 1)}


def rank_options(options, facts, limit=96):
    """Exact > normalized > sparse character-bigram TF-IDF. Only rank, never authorize a click."""
    if len(options) <= limit:
        return options
    values = {normalize(v) for v in facts if v}
    if not values:
        return options[:limit]
    query = set().union(*(terms(v) for v in values))
    tokens = [terms(o) for o in options]
    counts = Counter(t for row in tokens for t in row & query)
    weights = {t: 1 + log((1 + len(options)) / (1 + n)) for t, n in counts.items()}

    def score(index):
        row = tokens[index]
        text = normalize(options[index])
        return (text in values, sum(weights[t] for t in sorted(row & query)) / max(1, len(row)) ** .5)

    return [options[i] for i in sorted(range(len(options)), key=score, reverse=True)[:limit]]


def bound_context(fields, profile):
    keys = contextual_keys(fields)
    raw = profile.model_dump()
    for f in fields:
        key = keys.get(f.field_key) or canonical_key(f.semantic_key) or 'unknown'
        path = STANDARDS[key].resume_path or ''
        if '[]' in path and path.split('[')[0] not in TABLES:
            key = 'unknown'
        keys[f.field_key] = key
    records = bind_records(fields, keys, raw, {})
    return keys, records


def field_facts(field, key, record, profile, supplements):
    facts = []
    def add(value):
        for v in value if isinstance(value, list) else [value]:
            if isinstance(v, str) and v.strip() and len(v) <= 200 and v not in facts:
                facts.append(v)

    path = STANDARDS[key].resume_path or ''
    binding = re.fullmatch(r'([a-z_]+)\[(\d+)\]', record.path) if record else None
    if binding and binding[1] in TABLES:
        table, index = binding.groups()
        rows = getattr(profile, table)
        if int(index) >= len(rows):
            return []
        row = rows[int(index)].model_dump()
        add(row.get(path.split('.')[-1]))
        if table == 'education' and key in {'major', 'major_group', 'discipline', 'faculty'}:
            labels = education_labels(row)
            add(labels.get(key))
            if key in {'major', 'major_group'}:
                add(labels.get('major_group'))
                add(labels.get('alt_major_group'))
    elif path.startswith('personal_info.'):
        add(getattr(profile.personal_info, path.split('.')[-1], None))
    elif key == 'skills':
        add(profile.skills)
    elif key == 'languages' or re.search(r'语言|语种|languages?', field.label or '', re.I):
        for language in profile.languages:
            add(language.name)
    for item in supplements.values():
        if item.reusable and normalize(item.label) == normalize(field.label) and not record:
            add(item.value)
    return facts


def enrich(field, key, record, profile, supplements, options):
    facts = field_facts(field, key, record, profile, supplements)
    hints = retrieve_taxonomy(field.label, facts, options)
    ranked = rank_options(options, facts + hints, 300 if len(options) <= 300 else 96)
    return {
        'multiple': field.multiple or field.type == 'checkbox',
        'collection_status': field.collection_status,
        'entry_index': field.entry_index,
        'bound_record': record.path if record else None,
        'target_facts': facts, 'option_count': len(options),
        'shortlist': len(ranked) < len(options),
        'options': ranked, 'rag_hints': hints,
    }


def batches(items, *, size=60, chars=24000):
    group, length = [], 0
    for item in items:
        n = len(json.dumps(item, ensure_ascii=False))
        if group and (len(group) >= size or n + length > chars):
            yield group
            group, length = [], 0
        group.append(item)
        length += n
    if group:
        yield group
