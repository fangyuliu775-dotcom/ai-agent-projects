import subprocess
from collections.abc import Iterable, Iterator
from io import BytesIO
from zipfile import BadZipFile, ZipFile

import pymupdf
from docx import Document
from docx.opc.exceptions import PackageNotFoundError
from docx.table import Table
from docx.text.paragraph import Paragraph
from lxml.etree import XMLSyntaxError

from resume.errors import ResumeError


MAX_DOCX_UNCOMPRESSED_MB = 150
MAX_DOCX_UNCOMPRESSED_BYTES = MAX_DOCX_UNCOMPRESSED_MB * 1024 * 1024
MAX_TEXT_CHARS = 100_000
TEXTUTIL_PATH = "/usr/bin/textutil"
DOC_CFB_SIGNATURE = bytes.fromhex("D0 CF 11 E0 A1 B1 1A E1")


def _join_text(parts: Iterable[str]) -> str:
    paragraphs = []
    size = 0
    for part in parts:
        part = part.strip()
        if part:
            size += len(part) + bool(paragraphs)
            if size > MAX_TEXT_CHARS:
                raise ResumeError(422, "RESUME_TEXT_TOO_LONG", "提取的简历文字过长，无法完整解析。")
            paragraphs.append(part)
    return "\n".join(paragraphs)


def extract_pdf_text(data: bytes) -> str:
    try:
        with pymupdf.open(stream=data, filetype="pdf") as document:
            if not document.is_pdf:
                raise ResumeError(422, "PDF_READ_ERROR", "无法读取 PDF，请确认上传的是有效的 PDF。")
            if document.needs_pass:
                raise ResumeError(422, "PDF_READ_ERROR", "PDF 已加密，请上传解除密码保护的版本。")
            text = _join_text(page.get_text(sort=True) for page in document)
    except (RuntimeError, ValueError) as exc:
        raise ResumeError(422, "PDF_READ_ERROR", "无法读取 PDF，请确认文件未损坏。") from exc
    if not any(char.isalnum() for char in text):
        raise ResumeError(422, "PDF_NO_TEXT", "PDF 无法提取文字，请上传文字可复制的 PDF，或改用 DOCX。")
    return text


def _docx_blocks(blocks: Iterable[Paragraph | Table], seen_cells: set[object]) -> Iterator[str]:
    for block in blocks:
        if isinstance(block, Paragraph):
            yield block.text
        elif isinstance(block, Table):
            for row in block.rows:
                for cell in row.cells:
                    # Merged cells can appear in multiple positions in python-docx.
                    if cell._tc not in seen_cells:
                        seen_cells.add(cell._tc)
                        yield from _docx_blocks(cell.iter_inner_content(), seen_cells)


def extract_docx_text(data: bytes) -> str:
    try:
        with ZipFile(BytesIO(data)) as archive:
            if sum(entry.file_size for entry in archive.infolist()) > MAX_DOCX_UNCOMPRESSED_BYTES:
                raise ResumeError(
                    422, "DOCX_READ_ERROR", f"DOCX 解压后超过 {MAX_DOCX_UNCOMPRESSED_MB} MB，无法读取。"
                )
        document = Document(BytesIO(data))
        text = _join_text(_docx_blocks(document.iter_inner_content(), set()))
    except (BadZipFile, PackageNotFoundError, XMLSyntaxError, KeyError, RuntimeError, ValueError) as exc:
        raise ResumeError(422, "DOCX_READ_ERROR", "无法读取 DOCX，请确认文件格式正确且未损坏。") from exc
    if not any(char.isalnum() for char in text):
        raise ResumeError(422, "DOCX_NO_TEXT", "DOCX 中没有可提取的文字。")
    return text


def extract_doc_text(data: bytes) -> str:
    read_error = "无法读取 DOC，请确认是有效且未加密的 Word 97–2003 文档，或另存为 DOCX 后上传。"
    if not data.startswith(DOC_CFB_SIGNATURE):
        raise ResumeError(422, "DOC_READ_ERROR", read_error)

    # Use the macOS converter's standard streams so no original document needs a path.
    try:
        result = subprocess.run(
            [TEXTUTIL_PATH, "-convert", "txt", "-stdin", "-stdout", "-format", "doc",
             "-encoding", "UTF-8", "-noload", "-nostore"],
            input=data,
            capture_output=True,
            timeout=30,
        )
    except subprocess.TimeoutExpired as exc:
        raise ResumeError(422, "DOC_CONVERSION_TIMEOUT", "DOC 提取文字超时，请另存为 DOCX 后上传。") from exc
    except OSError as exc:
        raise ResumeError(
            503, "DOC_CONVERTER_UNAVAILABLE", "当前服务没有可用的 DOC 转换工具，请另存为 DOCX 后上传。"
        ) from exc

    # textutil can report invalid input on stderr while returning exit code zero.
    if result.returncode != 0 or (not result.stdout and result.stderr):
        raise ResumeError(422, "DOC_READ_ERROR", read_error)

    try:
        text = _join_text((result.stdout.decode("utf-8-sig"),))
    except UnicodeDecodeError as exc:
        raise ResumeError(422, "DOC_READ_ERROR", read_error) from exc
    if not any(char.isalnum() for char in text):
        raise ResumeError(422, "DOC_NO_TEXT", "DOC 中没有可提取的文字。")
    return text
