"""Validate structural hints before lookup. Never mutate a saved Chrome payload."""
import re
from collections import Counter

from bridge_protocol import ScanField
from matching.screening import normalized


MODULES = {
    '教育经历': 'education', '教育背景': 'education', '项目经历': 'projects', '项目经验': 'projects',
    '实习经历': 'experience', '工作经历': 'experience', '获奖经历': 'awards', '荣誉奖项': 'awards',
    '资格证书': 'certifications', '证书': 'certifications', '语言能力': 'languages',
    '竞赛': 'competitions', '竞赛经历': 'competitions', '比赛经历': 'competitions', '赛事经历': 'competitions',
    '学科竞赛': 'competitions', 'competitions': 'competitions', '竞赛项目': 'competitions',
    '其他信息': 'additional_sections', '补充信息': 'additional_sections', '作品': 'portfolio', '校园经历': 'campus', '社交账号': 'social',
}


def module(group):
    return MODULES.get(re.sub(r' \d+$', '', normalized(group)))


def compatible(field, path):
    if field.group == '分组冲突':
        return False
    table = module(field.group)
    if path and path.startswith('competitions[].'):
        return table == 'competitions'
    return not table or not path or path.startswith(table + '[].')


def contextual_fields(raw: list[ScanField]):
    """Recover tightly bounded project blocks from older scans with stale sibling headings."""
    fields = list(raw)
    project_labels = {'项目名称', '项目名', '项目标题', 'project name'}
    body = {'项目角色', '项目链接', '项目职责', '项目时间', '技术栈', '角色', '开始时间', '结束时间',
            '项目描述', '描述', '项目介绍', 'project role', 'description', 'start date', 'end date', ''}
    for i, f in enumerate(raw):
        group = normalized(f.group)
        if normalized(f.label) not in project_labels or group not in {'工作经历', '实习经历', ''}:
            continue
        end = i + 1
        while end < min(i + 12, len(raw)):
            other = raw[end]
            if other.group != f.group or normalized(other.label) not in body:
                break
            end += 1
            if normalized(other.label) in {'描述', 'description'}:
                break
        labels = {normalized(item.label) for item in raw[i:end]}
        if labels & {'项目角色', '项目链接', '项目职责', 'project role'}:
            for j in range(i, end):
                fields[j] = raw[j].model_copy(update={'group': '项目经历'})
        elif group:
            for j in range(i, end):
                fields[j] = raw[j].model_copy(update={'group': '分组冲突'})
    # Never infer an answer from a null label. Supply anonymous controls with a bounded
    # context to classification for review only, without changing the wire representation.
    counts = Counter(f.group for f in fields if f.label)
    for i, f in enumerate(fields):
        if not f.label and module(f.group) and counts[f.group] and f.type in {'text','textarea','month','date'}:
            fields[i] = f.model_copy(update={'label': '待核对的控件', 'confidence': 0.0})
    return fields


def model_context(fields, unresolved):
    """Only adjacent labels in the same row; no input values, DOM, id/name or resume."""
    positions = {f.field_key: i for i, f in enumerate(fields)}
    result = []
    for f in unresolved:
        i = positions[f.field_key]
        peers = [s.label[:18] for s in fields[max(i-3, 0):i+4]
                 if f.group and f.group == s.group and s.field_key != f.field_key and s.label
                 and s.label_source != 'unidentified']
        group = f.group
        if peers:
            group = f'{group}（同段字段：{"、".join(peers)}）'[:100]
        result.append(f.model_copy(update={'group': group}))
    return result
