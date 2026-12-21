from zipfile import ZipFile

from docx import Document
from docx.table import Table
from resume.errors import ResumeError
from resume.extract import MAX_DOCX_UNCOMPRESSED_BYTES, MAX_TEXT_CHARS


def read_word(path):
    lines = []
    seen = set()

    def visit(container):
        for part in container.iter_inner_content():
            if isinstance(part, Table):
                for row in part.rows:
                    for cell in row.cells:
                        if cell._tc not in seen:
                            seen.add(cell._tc)
                            visit(cell)
            elif part.text.strip():
                style = part.style.name.lower() if part.style else ""
                heading = style.startswith(("heading", "title", "标题"))
                bullet = style.startswith(("list", "列表")) or part._p.xpath("./w:pPr/w:numPr")
                lines.append(("# " if heading else "• " if bullet else "") + part.text)

    try:
        with ZipFile(path) as archive:
            if sum(info.file_size for info in archive.infolist()) > MAX_DOCX_UNCOMPRESSED_BYTES:
                raise ValueError
        visit(Document(path))
    except Exception:
        raise ResumeError(
            422, "INTERVIEW_DOCX", "无法读取 Word，请检查文件是否损坏、加密或解压后超过 150 MB。"
        ) from None
    text = "\n".join(lines)
    if not text or len(text) > MAX_TEXT_CHARS:
        raise ResumeError(422, "INTERVIEW_TEXT", "文档没有可用文字或超过 10 万字。")
    return text
