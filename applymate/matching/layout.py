"""Build a local, reversible application copy. Originals and previews live only in memory."""
import base64
from collections import Counter, defaultdict
from copy import deepcopy
from io import BytesIO
import re
from typing import Annotated, Literal

from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.text.paragraph import Paragraph
from pydantic import Field, StringConstraints
import pymupdf as pdf

from matching.composition import Placement, compose
from matching.inline import overflow
from matching.page_fit import place_pdf
from matching.word_fit import place_word
from matching.schemas import Input, Report
from resume.errors import ResumeError
from resume.extract import extract_docx_text, extract_pdf_text


class Edit(Input):
    source: Annotated[str, StringConstraints(pattern=r'^(jd_\d{1,2}|field_\d{3,6})$')]
    index: int = Field(ge=0)
    action: Literal['append', 'replace', 'merge']
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1200)]


class LayoutRequest(Input):
    format: Literal['auto', 'pdf', 'docx']
    original: str | None = None
    automatic: bool = False
    edits: list[Edit] | None = Field(default=None, max_length=80)


class LayoutResult(Input):
    lines: list[str]
    anchors: dict[str, int] = Field(default_factory=dict)
    mergeable: list[str] = Field(default_factory=list)
    file: str | None = None
    previews: list[str] = Field(default_factory=list)
    pages: int | None = None
    placements: list[Placement] = Field(default_factory=list)
    notice: str = ''
    pdf_file: str | None = None


def fail(message):
    raise ResumeError(422, 'LAYOUT_INVALID', message)


def encoded(data):
    return base64.b64encode(data).decode('ascii')


def join(*values):
    return '　'.join(str(v) for v in values if v)


def profile_rows(profile, anchors=None):
    rows = []
    def add(text, kind='body', path=None):
        if text and text.strip():
            if anchors is not None and path:
                anchors[path] = len(rows)
            rows.append((kind, text.strip()))
    def dates(row):
        return ' – '.join(filter(None, [row.start_date, row.end_date]))
    person = profile.personal_info
    add(person.name, 'name', 'personal_info.name')
    add(join(person.phone, person.email, person.location, person.linkedin, person.website), 'contact', 'personal_info')
    if profile.summary:
        add('个人简介', 'heading')
        add(profile.summary)
    if profile.education:
        add('教育经历', 'heading')
        for i, row in enumerate(profile.education):
            add(join(row.school, row.major, row.degree, dates(row), 'GPA ' + row.gpa if row.gpa else ''), 'lead', f'education[{i}]')
            add('、'.join(row.relevant_coursework))
    for title, entries in [('工作经历', profile.experience), ('项目经历', profile.projects)]:
        if entries:
            add(title, 'heading')
        for i, row in enumerate(entries):
            if hasattr(row, 'company'):
                add(join(row.company, row.position, dates(row)), 'lead', f'experience[{i}]')
            else:
                add(join(row.name, row.role, dates(row)), 'lead', f'projects[{i}]')
                add('、'.join(row.technologies))
            for item in row.description:
                add(item)
    for title, table in [('专业技能', 'skills'), ('证书', 'certifications'), ('获奖经历', 'awards'), ('语言', 'languages')]:
        entries = getattr(profile, table)
        if entries:
            add(title, 'heading')
            if entries is profile.skills:
                add('、'.join(entries))
            else:
                for i, row in enumerate(entries):
                    add(join(*row.model_dump().values()), path=f'{table}[{i}]')
    for row in profile.additional_sections:
        add(row.title, 'heading')
        for item in row.content:
            add(item)
    return rows


# Keep ASCII proportional; the built-in CJK PDF font uses full-width Latin glyphs.
def wrap(text, size, width):
    lines = []
    for part in text.splitlines():
        current, used = '', 0
        for char in part.expandtabs(2):
            length = pdf.get_text_length(char, fontsize=size) if char.isascii() else size
            if current and used + length > width:
                lines.append(current)
                current, used = '', 0
            current += char
            used += length
        if current:
            lines.append(current)
    return lines


def draw(page, x, y, line, size, emphasis=False, color=(.12, .15, .19)):
    for portion in re.findall(r'[\x20-\x7e]+|[^\x20-\x7e]+', line):
        font = 'helv' if portion.isascii() else 'china-s'
        page.insert_text((x, y), portion, fontname=font, fontsize=size, color=color,
                         render_mode=2 if emphasis else 0, border_width=.025)
        x += pdf.get_text_length(portion, fontname=font, fontsize=size)


def reflow(rows):
    # Measure before drawing; prefer smaller gaps over smaller type. Never truncate.
    for size, margin, spacing in [(11, 40, 1.42), (11, 32, 1.28), (10, 30, 1.25), (9.5, 26, 1.22)]:
        blocks = []
        for kind, text in rows:
            font = {'name': 19, 'heading': size + 2, 'lead': size + .5}.get(kind, size)
            gap = {'name': 0, 'heading': 8, 'lead': 4}.get(kind, 1.5)
            lines = wrap(text, font, 595 - 2 * margin)
            blocks.append((kind, lines, font, gap))
        if sum(g + len(lines) * f * spacing for _, lines, f, g in blocks) <= 842 - 2 * margin:
            break
    with pdf.open() as doc:
        page = doc.new_page(width=595, height=842)
        y = margin
        for kind, lines, font, gap in blocks:
            y += gap
            for line in lines:
                if y + font * spacing + (size * spacing if kind == 'heading' else 0) > 842 - margin:
                    page = doc.new_page(width=595, height=842)
                    y = margin
                heading = kind == 'heading'
                color = (.16, .24, .39) if heading or kind == 'name' else (.12, .15, .19)
                draw(page, margin, y + font, line, font, kind in ('name', 'heading', 'lead'), color)
                if heading:
                    page.draw_line((margin, y + font + 3), (595 - margin, y + font + 3), color=(.65, .7, .78), width=.5)
                y += font * spacing
        return finish_pdf(doc)


def finish_pdf(doc):
    if len(doc) > 12:
        fail('排版超过 12 页，请精简简历内容。')
    data = doc.tobytes(garbage=4, deflate=True)
    with pdf.open(stream=data, filetype='pdf') as saved:
        previews = [encoded(p.get_pixmap(matrix=pdf.Matrix(950 / p.rect.width, 950 / p.rect.width)).tobytes('png')) for p in saved]
    return LayoutResult(lines=[], file=encoded(data), previews=previews, pages=len(previews))


def check_indices(changes, count):
    if any(index >= count for index in changes):
        fail('请选择有效的简历段落。')


def docx_output(data, changes):
    extract_docx_text(data)
    doc = Document(BytesIO(data))
    paragraphs = [Paragraph(p, doc) for p in doc.element.body.xpath('.//w:p') if p.xpath('./w:r/w:t')]
    paragraphs = [p for p in paragraphs if p.text.strip()]
    if changes is None:
        return LayoutResult(lines=[p.text for p in paragraphs])
    check_indices(changes, len(paragraphs))
    for index, edits in changes.items():
        p = paragraphs[index]
        runs = [r for r in p.runs if r.text.strip()]
        if not runs:
            fail('该段落包含特殊格式，请换一个普通正文段落。')
        anchor = p._p
        for edit in edits:
            if edit.action == 'replace':
                if p._p.xpath('.//w:hyperlink|.//w:drawing|.//w:fldChar|.//w:object|.//w:br'):
                    fail('该段包含链接、图片或特殊对象，请改用下方新增。')
                nodes = p._p.xpath('./w:r/w:t')
                if len(p._p.xpath('./w:r/w:tab')) or not nodes:
                    fail('该段含分栏或制表符，请用下方新增以保留对齐方式。')
                for i, node in enumerate(nodes):
                    node.text = edit.text if not i else ''
            else:
                node = OxmlElement('w:p')
                if p._p.pPr is not None:
                    node.append(deepcopy(p._p.pPr))
                anchor.addnext(node)
                anchor = node
                run = Paragraph(node, doc).add_run(edit.text)
                if runs[-1]._r.rPr is not None:
                    run._r.insert(0, deepcopy(runs[-1]._r.rPr))
    out = BytesIO()
    doc.save(out)
    return LayoutResult(lines=[], file=encoded(out.getvalue()))


def pdf_lines(doc):
    lines = []
    for page in doc:
        if page.rotation or not (200 <= page.rect.width <= 1800 and 200 <= page.rect.height <= 2200):
            fail('该 PDF 的页面方向或尺寸不适合原版编辑，请使用自动排版。')
        for block in page.get_text('dict', flags=pdf.TEXTFLAGS_TEXT, sort=True)['blocks']:
            for line in block['lines']:
                text = ''.join(s['text'] for s in line['spans']).strip()
                if text:
                    lines.append((page.number, pdf.Rect(line['bbox']), line['spans'][0]['size'], text))
    return lines


def pdf_output(data, changes):
    original = extract_pdf_text(data)
    with pdf.open(stream=data, filetype='pdf') as source, pdf.open() as out:
        if len(source) > 12:
            fail('原版编辑仅支持 12 页以内的简历。')
        lines = pdf_lines(source)
        if changes is None:
            return LayoutResult(lines=[item[3] for item in lines])
        check_indices(changes, len(lines))
        expected = Counter(''.join(original.split()))
        for page in source:
            width, height = page.rect.width, page.rect.height
            inserts = defaultdict(list)
            remove = []
            for index, edits in changes.items():
                n, box, original_size, _ = lines[index]
                if n != page.number:
                    continue
                peers = [b for j, (pn, b, _, _) in enumerate(lines) if j != index and pn == n]
                cut = box.y1
                # Never cut through a neighboring column or another line of text.
                if any(b.y0 + 1 < cut < b.y1 - 1 and abs(b.y1 - cut) > 2 for b in peers):
                    fail('该行与其他栏重叠，请选择同一段落的末行或改用自动排版。')
                for edit in edits:
                    cut = box.y1
                    expected.update(''.join(edit.text.split()))
                    size = min(12, max(9.5, original_size))
                    x = max(18, min(box.x0, width * .22))
                    if edit.action == 'replace':
                        if any(b.y0 < box.y1 - 2 and b.y1 > box.y0 + 2 for b in peers):
                            fail('这一行分为多栏，不能安全替换。请选择下方新增。')
                        remove.append(box)
                        expected.subtract(''.join(lines[index][3].split()))
                        cut = box.y0
                    inserts[cut].extend((x, size, line) for line in wrap(edit.text, size, width - x - 24))
            if not inserts:
                out.insert_pdf(source, from_page=page.number, to_page=page.number)
                continue
            # Recompose vector slices. Removing replaced bands also removes their searchable text.
            delta = sum(size * 1.36 for group in inserts.values() for _, size, _ in group) - sum(b.height for b in remove)
            scale = min(1, height / (height + delta))
            if scale < .86:
                fail('新增文字过多，原版缩放后会难以阅读。请精简回答或改用自动排版。')
            target = out.new_page(width=width, height=height)
            # Register fonts on the page before importing any nested PDF resources
            # with the same names; otherwise new text can inherit an invalid encoding.
            target.insert_font(fontname='china-s')
            target.insert_font(fontname='helv')
            offset = (1 - scale) * width / 2
            cursor = 0
            boundaries = sorted({0, height, *inserts, *(b.y1 for b in remove)})
            for start, end in zip(boundaries, boundaries[1:]):
                for x, size, line in inserts.get(start, []):
                    draw(target, offset + x * scale, (cursor + size) * scale, line, size * scale)
                    cursor += size * 1.36
                if any(b.y0 <= start and end <= b.y1 for b in remove) or end - start < .01:
                    continue
                clip = pdf.Rect(0, start, width, end)
                with pdf.open() as piece:
                    piece.insert_pdf(source, from_page=page.number, to_page=page.number, links=False, annots=False)
                    piece[0].clip_to_rect(clip)
                    target.show_pdf_page(pdf.Rect(offset, cursor * scale, width - offset, (cursor + end - start) * scale), piece, 0, clip=clip)
                cursor += end - start
        result = finish_pdf(out)
        actual = Counter(''.join(extract_pdf_text(base64.b64decode(result.file)).split()))
        if expected != actual:
            fail('原版排版后检测到文字缺失或重复，请换一个插入位置或使用自动排版。')
        return result


def auto_layout(profile, report, changes):
    anchors = {}
    rows = profile_rows(profile, anchors) or [('heading', '个人简介')]
    targets = {}
    for field in report.fields:
        if not field.target_path or field.resolution != 'answered':
            continue
        parent, _, leaf = field.target_path.rpartition('.')
        if field.record and parent in anchors:
            table, n = parent[:-1].split('[')
            row = getattr(profile, table)[int(n)]
        elif parent == 'personal_info' and leaf != 'name':
            row = profile.personal_info
            anchors.setdefault(parent, 0)
        else:
            continue
        if leaf in type(row).model_fields and getattr(row, leaf) is None and leaf != 'description':
            targets[field.field_key] = (parent, leaf, row)
    if changes is None:
        return LayoutResult(lines=[text for _, text in rows], anchors=anchors, mergeable=list(targets))
    check_indices(changes, len(rows))
    revised = []
    for index, (kind, text) in enumerate(rows):
        edits = changes.get(index, [])
        merged = [e for e in edits if e.action == 'merge']
        if merged:
            if any(e.action == 'replace' for e in edits):
                fail('不能在合并信息时同时替换整段。')
            updates = {}
            for edit in merged:
                if edit.source not in targets:
                    fail('只有缺失的简历信息可以合并。')
                parent, leaf, row = targets[edit.source]
                if index != anchors[parent] or leaf in updates:
                    fail('请选择对应经历，每个位置只能补充一次。')
                updates[leaf] = edit.text
            if parent == 'personal_info' and kind != 'contact':
                revised.append((kind, text))
                kind, text = 'contact', join(*updates.values())
            else:
                # Rebuild the original row from the frozen version, never mutate the master.
                if parent == 'personal_info':
                    copy = profile.model_copy(update={parent: row.model_copy(update=updates)})
                else:
                    table, n = parent[:-1].split('[')
                    entries = list(getattr(profile, table))
                    entries[int(n)] = row.model_copy(update=updates)
                    copy = profile.model_copy(update={table: entries})
                kind, text = profile_rows(copy)[index]
        revised.append((kind, next((e.text for e in edits if e.action == 'replace'), text)))
        revised.extend(('body', e.text) for e in edits if e.action == 'append')
    return reflow(revised)


def layout(body: LayoutRequest, report: Report, profile):
    changes = None
    if body.automatic:
        if body.edits is not None:
            fail('自动排版不能同时指定手动修改内容。')
        revised, placements = compose(report, profile)
        if body.format == 'auto':
            result = reflow(profile_rows(revised))
            if result.pages != 1:
                overflow()
            result.placements = placements
            return result
    if body.edits is not None:
        eligible = {f.field_key for f in report.fields if f.resume_field and f.resolution == 'answered'}
        if report.jd:
            eligible.update(f'jd_{n}' for n, item in enumerate(report.jd.items) if item.answer)
        changes = defaultdict(list)
        for edit in body.edits:
            if edit.action == 'merge' and body.format != 'auto':
                fail('原版简历请使用新增或替换。')
            if edit.source not in eligible:
                fail('请先确认对应问题的回答。')
            eligible.remove(edit.source)
            if edit.action == 'replace' and any(e.action == 'replace' for e in changes[edit.index]):
                fail('同一行只能替换一次，请合并修改内容。')
            changes[edit.index].append(edit)
    if body.format == 'auto':
        return auto_layout(profile, report, changes)
    try:
        data = base64.b64decode(body.original or '', validate=True)
        if not data or len(data) > 16 * 1024 * 1024:
            fail('请提供不超过 16 MB 的 PDF 或 DOCX 原简历。')
        if body.automatic:
            build = place_word if body.format == 'docx' else place_pdf
            result = build(data, profile, placements, report, finish_pdf)
            result.placements = placements
            return result
        return (docx_output if body.format == 'docx' else pdf_output)(data, changes)
    except (ValueError, RuntimeError, IndexError, KeyError, TypeError, OverflowError):
        fail('无法安全定位原文件的段落，请重新选择原件或使用自动排版。')
