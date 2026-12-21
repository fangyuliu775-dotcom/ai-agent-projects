"""Resolve confirmed facts against visible rows, not the order of the form controls."""

from collections import defaultdict
from dataclasses import dataclass
import re
import unicodedata

from matching.records import TABLES
from resume.errors import ResumeError


def overflow():
    raise ResumeError(
        422,
        "LAYOUT_OVERFLOW",
        "在保留原文和清晰字号的前提下无法排成一页。请精简较长的回答或使用更紧凑的原件。",
    )


def key(text):
    return "".join(unicodedata.normalize("NFKC", text).casefold().split())


@dataclass
class Addition:
    offset: int
    text: str
    date: bool = False


def locate(rows, title, section):
    # A DOCX table row or aligned PDF columns may contain name, level and prize.
    # Prefer a whole title over a passing mention in a description.
    target = key(title)
    matches = []
    for i, row in enumerate(rows):
        raw = "".join(row)
        folded = key(raw)
        pos = folded.find(target)
        if pos < 0 or folded.count(target) != 1:
            continue
        prefix = folded[:pos].strip("•·➢-— ")
        rank = 1
        if not prefix:
            rank = 4 if folded.endswith(target) else 3
        if section == "获奖经历" and re.match(r"^(?:荣誉奖项|获奖情况|奖项|所获荣誉|荣誉|awards?)", prefix):
            rank = 5
        if any(key(cell) == target for cell in row):
            rank = max(rank, 4)
        # Recover the original character offset (including whitespace and punctuation).
        length = 0
        for offset, ch in enumerate(raw, 1):
            length += len(key(ch))
            if length >= pos + len(target):
                matches.append((rank, i, offset))
                break
    matches.sort(reverse=True)
    if matches and (len(matches) == 1 or matches[0][0] > matches[1][0]):
        return matches[0][1:]
    return None


HEADINGS = {
    "专业技能": r"专业技能|技能|技术栈|(?:technical )?skills",
    "个人简介": r"自我评价|个人简介|个人介绍|(?:professional )?summary",
    "补充信息": r"补充信息|其他信息|其他经历|additional information",
}


def plan(rows, profile, placements, report):
    fields = {f.field_key: f for f in report.fields}
    groups = defaultdict(list)
    names = [
        key(getattr(row, attr) or "")
        for table, (attr, _, _) in TABLES.items()
        for row in getattr(profile, table)
    ]
    for entry in placements:
        if entry.skipped:
            continue
        field = fields.get(entry.source)
        kind = field.standard_key if field else "jd"
        hit = None
        if entry.title:
            if names.count(key(entry.title)) <= 1:
                hit = locate(rows, entry.title, entry.section)
        elif entry.section == "基本信息":
            person = profile.personal_info
            for token in (person.email, person.phone, person.name):
                if token and (hit := locate(rows, token, entry.section)):
                    break
        elif pattern := HEADINGS.get(entry.section):
            for i, row in enumerate(rows):
                if re.fullmatch(pattern, "".join(row).strip(" ：:"), re.I):
                    hit = (i, len("".join(row)))
                    break
        if hit is None:
            # Never silently put an orphan date under another project. Use a labelled
            # line inside the existing page, after its last real paragraph.
            entry.section = "补充信息"
            groups[(len(rows) - 1, -1, entry.title)].append((kind, entry))
            continue
        i, end = hit
        line = "".join(rows[i])
        value = key(entry.text)
        existing = value in key(line)
        if kind in {"award_date", "certificate_date"}:
            # Separate awards on one line may legitimately share a date.
            existing = key(line[end:]).lstrip("(:：").startswith(value)
        if existing:
            entry.skipped = "原件已有相同内容"
            continue
        groups[(i, end, entry.title)].append((kind, entry))
    result = defaultdict(list)
    for (i, end, title), values in groups.items():
        if end == -1:
            text = "；".join(e.text if k == "jd" else f"{e.label}：{e.text}" for k, e in values)
            result[i].append(Addition(-1, f"{title}　{text}" if title else text))
            continue
        parts, start, stop = [], "", ""
        for kind, e in values:
            field = fields.get(e.source)
            if (
                field
                and field.record
                and field.target_path
                and kind
                in {"project_start", "work_start", "education_start", "project_end", "work_end", "graduation"}
            ):
                table = field.record.path.split("[")[0]
                row = getattr(profile, table)[int(field.record.path.split("[")[1][:-1])]
                is_start = field.target_path.endswith(".start_date")
                other = row.end_date if is_start else row.start_date
                line = "".join(rows[i])
                if other and line.count(other) == 1:
                    pos = line.index(other)
                    if is_start and pos > 0:
                        result[i].append(Addition(pos, e.text + " – "))
                        continue
                    if not is_start:
                        result[i].append(Addition(pos + len(other), " – " + e.text))
                        continue
            if kind in {"project_start", "work_start", "education_start"}:
                start = e.text
            elif kind in {"project_end", "work_end", "graduation"}:
                stop = e.text
            elif kind in {"award_date", "certificate_date"}:
                result[i].append(Addition(end, "（" + e.text + "）", True))
            else:
                parts.append(("GPA " if kind == "gpa" else "") + e.text)
        if start or stop:
            parts.append(
                f"{start} – {stop}" if start and stop else f"开始：{start}" if start else f"结束：{stop}"
            )
        if parts:
            result[i].append(Addition(end, "　" + "　".join(parts)))
    return result
