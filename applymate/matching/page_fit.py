"""One-page PDF composition. Leave unaffected original vectors and images in place."""

from base64 import b64decode
from collections import Counter
from dataclasses import replace

import pymupdf as pdf

from matching.inline import plan, overflow
from matching.pdf_fonts import Fonts
from resume.errors import ResumeError
from resume.extract import extract_pdf_text


def visual_rows(page):
    lines = [
        line
        for block in page.get_text("dict", flags=pdf.TEXTFLAGS_TEXT)["blocks"]
        for line in block["lines"]
        if any(s["text"].strip() for s in line["spans"])
    ]
    rows = []
    for line in sorted(lines, key=lambda line: line["spans"][0]["origin"][1]):
        if line["dir"] != (1.0, 0.0):
            raise ResumeError(422, "LAYOUT_INVALID", "原件含旋转文字，无法安全合并。请使用横排文字的原件。")
        first = line["spans"][0]
        if not rows or abs(rows[-1][0]["origin"][1] - first["origin"][1]) > max(2, first["size"] * 0.24):
            rows.append([])
        rows[-1].extend(line["spans"])
    for row in rows:
        row.sort(key=lambda s: s["bbox"][0])
    return rows


def paint(page, fonts, x, baseline, runs, scale, ratio=1):
    for run in runs:
        fonts.register(page, run.face)
        origin = pdf.Point(x, baseline)
        page.insert_text(
            origin,
            run.text,
            fontname=run.face.resource,
            fontsize=run.size * scale,
            color=run.color,
            fill=run.color,
            morph=(origin, pdf.Matrix(ratio, 1)),
            render_mode=2 if run.stroke else 0,
            border_width=run.stroke,
        )
        x += run.width() * scale * ratio


def merged(row, adds, fonts):
    at = 0
    runs = []
    for index, span in enumerate(row):
        text = span["text"]
        if index and span["bbox"][0] - row[index - 1]["bbox"][2] > span["size"] * 0.3:
            runs.extend(fonts.runs(span, "  "))
        start = 0
        for item in sorted(adds, key=lambda a: a.offset):
            if at < item.offset <= at + len(text):
                end = item.offset - at
                runs.extend(fonts.runs(span, text[start:end]))
                runs.extend(fonts.runs(span, item.text))
                start = end
        runs.extend(fonts.runs(span, text[start:]))
        at += len(text)
    return runs


def free_space(row, item, right, fonts):
    total = 0
    for i, span in enumerate(row):
        total += len(span["text"])
        if total != item.offset:
            continue
        runs = list(fonts.runs(span, item.text))
        width = sum(run.width() for run in runs)
        edge = row[i + 1]["bbox"][0] if i + 1 < len(row) else right
        x = span["bbox"][2] + 2
        if x + width + 1 < edge:
            return x, span["origin"][1], runs, 1
        # For a multi-column award, use the gap between level and result.
        if item.date and i >= 2 and i == len(row) - 1:
            x = row[i]["bbox"][0] - width - 10
            if x > row[i - 1]["bbox"][2] + 4:
                return x, span["origin"][1], runs, 1
    return None


def flow_lines(runs, limit):
    line = []
    used = 0
    for run in runs:
        fragment = None
        for char in run.text:
            width = run.face.width(char) * run.size
            if line and used + width > limit:
                yield line
                line = []
                used = 0
                fragment = None
            if fragment is None:
                fragment = replace(run, text="")
                line.append(fragment)
            fragment.text += char
            used += width
    if line:
        yield line


def place_pdf(data, profile, placements, report, finish):
    original = extract_pdf_text(data)
    with pdf.open(stream=data, filetype="pdf") as doc:
        if len(doc) != 1:
            raise ResumeError(422, "LAYOUT_INVALID", "套用原版需要单页 PDF。多页原件请使用自动排版 A4。")
        page = doc[0]
        if page.rotation or not (200 <= page.rect.width <= 1800 and 200 <= page.rect.height <= 2200):
            raise ResumeError(
                422, "LAYOUT_INVALID", "该 PDF 的页面方向或尺寸不适合原版编辑，请使用自动排版。"
            )
        rows = visual_rows(page)
        if not rows:
            raise ResumeError(422, "PDF_NO_TEXT", "PDF 无法提取文字。")
        columns = [[s["text"] for s in row] for row in rows]
        changes = plan(columns, profile, placements, report)
        fonts = Fonts(page, rows)
        images = [pdf.Rect(a["bbox"]) for a in page.get_image_info()]
        bounds = page.rect
        left = min(s["bbox"][0] for row in rows for s in row)
        right = bounds.width - max(12, min(left, 30))
        expected = Counter("".join(original.split()))
        pending = []
        redactions = []
        extra = []
        bottom = 0
        rules = [d["rect"] for d in page.get_drawings() if d["rect"].height < 2]
        for i, items in changes.items():
            row = rows[i]
            for item in items:
                expected.update("".join(item.text.split()))
                if item.offset < 0:
                    extra.append(item.text)
            items = [item for item in items if item.offset >= 0]
            if not items:
                continue
            y = row[0]["origin"][1]
            edge = min(
                [right] + [r.x0 - 4 for r in images if r.y0 <= y <= r.y1 and r.x0 > row[-1]["bbox"][2]]
            )
            if len(items) == 1:
                gap = free_space(row, items[0], edge, fonts)
                if gap is not None:
                    pending.append(gap)
                    continue
            # Only replace a crowded line, retaining its text, emphasis colours and baseline.
            # Leave decorative bullets (often private-use Wingdings) untouched.
            if len(row) > 1 and not any(c.isalnum() for c in row[0]["text"]):
                for item in items:
                    item.offset -= len(row[0]["text"])
                row = row[1:]
            runs = merged(row, items, fonts)
            x = row[0]["bbox"][0]
            width = sum(run.width() for run in runs)
            available = edge - x
            smallest = min(run.size for run in runs)
            largest = max(run.size for run in runs)
            scale = min(1, max(8.5 / smallest, available / width))
            ratio = min(1, available / (scale * width))
            if ratio < 0.83:
                # A short title may receive a longer description. Wrap inside the
                # available band, keeping the next row, rules and photographs clear.
                floor = min(
                    [bounds.height - 12]
                    + [s["bbox"][1] for r in rows[i + 1 : i + 2] for s in r]
                    + [r.y0 for r in images + rules if r.y0 > y and r.x1 > x and r.x0 < edge]
                )
                for target in (largest, 10, 9, 8.5):
                    scale = min(1, max(8.5 / smallest, target / largest))
                    fit_size = largest * scale
                    lines = list(flow_lines(runs, available / scale))
                    bottom = y + (len(lines) - 1) * fit_size * 1.25 + fit_size * 0.28
                    if bottom <= floor:
                        break
                else:
                    overflow()
                for n, line in enumerate(lines):
                    pending.append((x, y + n * fit_size * 1.25, line, scale, 1))
            else:
                pending.append((x, y, runs, scale, ratio))
            for span in row:
                bx = pdf.Rect(span["bbox"])
                mid = (bx.y0 + bx.y1) / 2
                redactions.append(pdf.Rect(bx.x0, mid - 0.5, bx.x1, mid + 0.5))
        if extra:
            y = (
                max(
                    [bottom]
                    + [s["bbox"][3] for s in rows[-1]]
                    + [r.y1 for r in images if r.width < bounds.width * 0.8]
                )
                + 3
            )
            body = max((s for row in rows for s in row), key=lambda s: len(s["text"]))
            step = body["size"] * 1.25
            for text in extra:
                for part in text.splitlines():
                    for line in flow_lines(fonts.runs(body, part), right - left):
                        if y + step > bounds.height - 10:
                            overflow()
                        pending.append((left, y + body["size"], line, 1))
                        y += step
        if redactions:
            strokes = Counter(
                round(t["linewidth"], 4) for t in page.get_texttrace() if t["type"] == 1 and t["linewidth"]
            )
            for box in redactions:
                page.add_redact_annot(box, fill=False, cross_out=False)
            page.apply_redactions(images=pdf.PDF_REDACT_IMAGE_NONE, graphics=pdf.PDF_REDACT_LINE_ART_NONE)
            # MuPDF may discard the thin stroke width of faux-bold CJK text while
            # rewriting the stream. Restore it when every surviving stroke reset to 1pt.
            if (
                strokes
                and max(strokes) < 0.6
                and all(t["linewidth"] == 1 for t in page.get_texttrace() if t["type"] == 1)
            ):
                streams = page.get_contents()
                if len(streams) == 1:
                    xref = streams[0]
                    width = strokes.most_common(1)[0][0]
                    doc.update_stream(xref, f"q {width} w\n".encode() + doc.xref_stream(xref) + b"\nQ")
        for args in pending:
            paint(page, fonts, *args)
        if fonts.registered:
            doc.subset_fonts()
        result = finish(doc)
        if fonts.substituted:
            result.notice = "原字体缺少部分字形，已使用替代字体，请核对预览。"
        actual = Counter("".join(extract_pdf_text(b64decode(result.file)).split()))
        if actual != expected:
            raise ResumeError(422, "LAYOUT_INVALID", "原版合并后文字核对未通过，请改用自动排版 A4。")
        return result
