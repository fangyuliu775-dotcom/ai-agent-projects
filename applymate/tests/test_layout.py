from base64 import b64decode
from io import BytesIO

from docx import Document
import pymupdf

from matching.layout import Edit, docx_output, pdf_output, reflow


def test_template_preserves_styles_and_neighboring_lines():
    doc = Document()
    doc.add_heading('项目经历', 1)
    doc.add_paragraph().add_run('课堂助手').bold = True
    doc.add_paragraph('保留内容')
    content = BytesIO()
    doc.save(content)
    changes = {1: [Edit(source='jd_0', index=1, action='replace', text='校园项目'),
                   Edit(source='jd_1', index=1, action='append', text='收集反馈')]}
    out = docx_output(content.getvalue(), changes)
    revised = Document(BytesIO(b64decode(out.file)))
    assert [p.text for p in revised.paragraphs] == ['项目经历', '校园项目', '收集反馈', '保留内容']
    assert revised.paragraphs[1].runs[0].bold
    with pymupdf.open() as original:
        p = original.new_page()
        for i, text in enumerate(['项目经历', '课堂助手', '保留内容']):
            p.insert_text((30, 50 + i * 24), text, fontname='china-s')
        data = original.tobytes()
    result = pdf_output(data, changes)
    with pymupdf.open(stream=b64decode(result.file), filetype='pdf') as edited:
        assert len(edited) == 1
        assert ''.join(edited[0].get_text().split()) == '项目经历校园项目收集反馈保留内容'


def test_long_resume_paginated_without_cutting_content():
    result = reflow([('body', '保留所有内容' * 15)] * 65 + [('body', '末尾信息')])
    assert result.pages > 1
    with pymupdf.open(stream=b64decode(result.file), filetype='pdf') as edited:
        assert '末尾信息' in edited[-1].get_text()
