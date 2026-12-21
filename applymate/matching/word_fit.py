"""Insert facts into existing Word runs and check the rendered copy locally."""

from base64 import b64encode
from collections import Counter
from copy import deepcopy
from io import BytesIO
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from docx import Document
from docx.oxml.ns import qn
from docx.shared import Pt
from docx.text.paragraph import Paragraph
from dotenv import dotenv_values
import pymupdf as pdf

from config import ENV_FILE
from matching.inline import key, overflow, plan
from matching.local_fonts import local_font_path
from resume.errors import ResumeError
from resume.extract import extract_docx_text


def _engine():
    configured = os.getenv("APPLYMATE_SOFFICE") or dotenv_values(ENV_FILE, interpolate=False).get(
        "APPLYMATE_SOFFICE"
    )
    for path in (configured, shutil.which("soffice"), "/Applications/LibreOffice.app/Contents/MacOS/soffice"):
        if path and Path(path).is_absolute() and os.access(path, os.X_OK):
            return path
    raise ResumeError(
        503,
        "WORD_ENGINE_MISSING",
        "本机未找到 LibreOffice，无法核对 Word 分页。请安装后重试，或将原件另存为 PDF 后套用。",
    )


def _render(data, engine):
    # Isolate each conversion. The uploaded original stays in memory; only the
    # revised copy and its rendering exist temporarily in a private directory.
    with TemporaryDirectory(prefix="applymate-layout-") as path:
        folder = Path(path)
        profile = folder / "profile"
        fonts = profile / "user/fonts"
        fonts.mkdir(parents=True)
        # The isolated LibreOffice profile cannot see the Mac's supplemental
        # fonts or the Microsoft Word font directory by default.
        if os.name == "posix":
            faces = (
                "stkaiti",
                "kaiti",
                "simsun",
                "simhei",
                "fangsong",
                "timesnewromanpsmt",
                "timesnewromanpsboldmt",
                "arialmt",
                "arialboldmt",
                "calibri",
                "calibribold",
            )
            paths = [Path("/System/Library/Fonts/STHeiti Light.ttc"), *map(local_font_path, faces)]
            for face_path in paths:
                if face_path and face_path.is_file():
                    (fonts / face_path.name).symlink_to(face_path)
        prefs = profile / "user/registrymodifications.xcu"
        prefs.write_text(
            '<oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item></oor:items>'
        )
        file = folder / "copy.docx"
        file.write_bytes(data)
        env = {
            k: os.environ[k]
            for k in ("PATH", "SYSTEMROOT", "LANG", "LC_ALL", "WINDIR", "TMP", "TEMP")
            if k in os.environ
        }
        env.update(HOME=path, TMPDIR=path)
        try:
            subprocess.run(
                [
                    engine,
                    "-env:UserInstallation=" + profile.as_uri(),
                    "--headless",
                    "--norestore",
                    "--convert-to",
                    "pdf",
                    "--outdir",
                    path,
                    str(file),
                ],
                cwd=path,
                env=env,
                timeout=14,
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            return (folder / "copy.pdf").read_bytes()
        except (OSError, subprocess.SubprocessError):
            raise ResumeError(
                422, "WORD_RENDER_FAILED", "本地 Word 排版失败，请将原件另存为 PDF 后重试。"
            ) from None


def _paragraph_rows(doc):
    # Adjacent table cells belong to one visual row, not separate records.
    rows = []
    prev = None
    for p in doc.element.body.xpath(".//w:p"):
        nodes = p.xpath("./w:r/w:t")
        if not any(n.text and n.text.strip() for n in nodes):
            continue
        tables = p.xpath("ancestor::w:tr")
        group = tables[-1] if tables else None
        if group is None or group is not prev:
            rows.append([])
        rows[-1].extend(nodes)
        prev = group
    return rows


def _tighten(doc, factor):
    for section in doc.sections:
        for side in ("top_margin", "bottom_margin"):
            current = getattr(section, side)
            if current and current.pt > 26:
                setattr(section, side, Pt(26))
    for node in doc.element.body.xpath(".//w:p"):
        p = Paragraph(node, doc)
        fmt = p.paragraph_format
        fmt.space_before = fmt.space_after = Pt(0)
        fmt.line_spacing = 1.0
        if factor < 1:
            for run in p.runs:
                size = run.font.size or run.style.font.size or p.style.font.size or Pt(11)
                if size.pt > 9:
                    run.font.size = Pt(max(9, round(size.pt * factor * 2) / 2))


def place_word(data, profile, placements, report, finish):
    extract_docx_text(data)
    doc = Document(BytesIO(data))
    for part in doc.part.package.parts:
        if (
            "macroEnabled" in part.content_type
            or "vbaProject" in part.content_type
            or any(r.is_external and not r.reltype.endswith("/hyperlink") for r in part.rels.values())
        ):
            raise ResumeError(
                422, "WORD_EXTERNAL", "原件包含宏或外部资源，请使用不含外部资源的 DOCX 或 PDF。"
            )
    if doc.element.body.xpath(
        './/w:instrText[contains(.,"INCLUDE") or contains(.,"DDE")] | .//w:object | .//w:altChunk'
    ):
        raise ResumeError(422, "WORD_EXTERNAL", "原件包含特殊嵌入对象，请另存为 PDF 后套用。")
    rows = _paragraph_rows(doc)
    if not rows:
        raise ResumeError(422, "WORD_NO_BODY", "未找到可合并的 Word 正文。")
    changes = plan([[n.text or "" for n in row] for row in rows], profile, placements, report)
    for i, items in changes.items():
        for entry in sorted(items, key=lambda e: e.offset, reverse=True):
            if entry.offset < 0:
                doc.add_paragraph(entry.text)
                continue
            offset = entry.offset
            for node in rows[i]:
                value = node.text or ""
                if offset <= len(value):
                    node.text = value[:offset] + entry.text + value[offset:]
                    node.set(qn("xml:space"), "preserve")
                    break
                offset -= len(value)
    engine = _engine()
    for factor in (None, 1, 0.9, 0.8):
        candidate = deepcopy(doc) if factor else doc
        if factor:
            _tighten(candidate, factor)
        stream = BytesIO()
        candidate.save(stream)
        output = stream.getvalue()
        rendered = _render(output, engine)
        with pdf.open(stream=rendered, filetype="pdf") as proof:
            if len(proof) != 1:
                continue
            text = key(proof[0].get_text())
            expected = key(extract_docx_text(output))
            if Counter(expected) - Counter(text):
                raise ResumeError(
                    422, "WORD_TEXT_MISSING", "Word 预览中有文字未能完整显示，请检查原件字体或改用 PDF。"
                )
            result = finish(proof)
            result.pdf_file = result.file
            result.file = b64encode(output).decode("ascii")
            result.notice = "已在本机核对为一页。不同 Word 字体可能影响分页，导出 PDF 可固定当前版式。"
            return result
    overflow()
