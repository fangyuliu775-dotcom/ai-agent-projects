from copy import deepcopy

import pytest
from fastapi.testclient import TestClient

import chrome_bridge
import matching.jd as jd
import matching.knowledge_sync as knowledge_sync
import matching.workflow as workflow
from api import app, bridge_state
from bridge_protocol import ScanMessage
from resume.profile_store import ResumeStore, get_resume_store

ROOT = '/api/matching'
HEAD = {'X-ApplyMate-Workspace': '1'}
TOKEN = 'isolated-bridge-' + 'm' * 40
AUTH = {'Authorization': f'Bearer {TOKEN}'}


def field(n, label, kind='text', *, group=None, options=(), name=None, id=None, required=True):
    return {'field_key': f'field_{n:03}', 'label': label, 'type': kind, 'required': required, 'placeholder': None,
            'name': name, 'id': id, 'group': group, 'options': [{'label': item} for item in options],
            'label_source': 'label' if label is not None else 'unidentified', 'confidence': .98 if label else 0,
            'locator': {'steps': [{'kind': 'element', 'selector': f'form:nth-of-type(1) > input:nth-of-type({n})'}]}}


def payload(fields):
    required = sum(f['required'] for f in fields)
    return {'type': 'scan_result', 'request_id': 'fake-scan', 'payload': {
        'page': {'url': 'http://127.0.0.1:3333/form.html', 'title': '模拟招聘表单', 'domain': '127.0.0.1',
                 'company': '青屿科技', 'job_title': '软件工程师'},
        'fields': fields, 'warnings': [], 'summary': {'total': len(fields), 'required': required,
        'optional': len(fields) - required, 'unidentified': sum(f['label'] is None for f in fields)},
    }}


def profile():
    return {'personal_info': {'name': '测试候选人', 'email': 'applicant@example.test', 'phone': None,
            'location': None, 'linkedin': None, 'website': None}, 'summary': None,
            'education': [{'school': 'University A', 'major': '计算机科学', 'degree': 'B.Sc.', 'start_date': None,
                           'end_date': '2027-06', 'gpa': None, 'relevant_coursework': []}],
            'experience': [], 'projects': [{'name': '虚构工具', 'role': None, 'start_date': None, 'end_date': None,
                         'description': ['完成样例'], 'technologies': ['Python']}], 'skills': ['Python', 'SQL'],
            'certifications': [], 'awards': [{'name': '虚构奖项', 'issuer': None, 'date': None, 'description': None}],
            'languages': [], 'additional_sections': []}


@pytest.fixture
def local(tmp_path, monkeypatch):
    import matching.agent as matching_agent
    from config import ModelConfigurationError
    monkeypatch.setenv('APPLYMATE_BRIDGE_TOKEN', TOKEN)
    monkeypatch.setattr(chrome_bridge, 'classify_fields', lambda fields: None)
    monkeypatch.setattr(matching_agent, 'call_matching_agent_model', lambda payload: (_ for _ in ()).throw(ModelConfigurationError('offline test')))
    monkeypatch.setattr(workflow, 'call_qwen', lambda fields: {f.field_key: 'unknown' for f in fields})
    monkeypatch.setattr(knowledge_sync, 'call_recall_model', lambda payload: knowledge_sync.RecallResponse())
    monkeypatch.setattr(knowledge_sync, 'call_consolidate_model', lambda payload: knowledge_sync.ConsolidateResponse())
    path = tmp_path / 'test.sqlite3'
    store = ResumeStore(path)
    bridge_state.clear()
    app.dependency_overrides[get_resume_store] = lambda: store
    try:
        with TestClient(app, base_url='http://127.0.0.1:8000', client=('127.0.0.1', 12345)) as client:
            yield client, store
    finally:
        app.dependency_overrides.pop(get_resume_store)
        bridge_state.clear()
        store.engine.dispose()


def start(client, fields):
    assert client.post('/api/integration/chrome/scan', json=payload(fields), headers=AUTH).status_code == 200
    response = client.post(ROOT + '/sessions', headers=HEAD, json={})
    assert response.status_code == 201, response.text
    return response.json()


def question_flow():
    return [field(1, '预计毕业日期', 'date'), field(2, '工作城市', 'select', options=['北京', '上海', '其他']),
            field(3, 'Why do you want to work for us?', 'textarea'), field(4, '同意隐私条款', 'checkbox', options=['同意']),
            field(5, '工作授权', 'radio', options=['是', '否'], required=False)]


def test_matching_classifies_with_evidence_and_reverse_coverage(local, monkeypatch):
    client, _ = local
    resume = profile()
    assert client.put('/api/resume/profile', json=resume).status_code == 200
    monkeypatch.setattr(workflow, 'call_qwen', lambda fields: {f.field_key: 'school' if 'campus' in f.label else 'unknown' for f in fields})
    report = start(client, [field(1, 'University', name='school'), field(2, 'University', name='school', required=False),
                            field(3, 'Institution', group='教育经历 1'), field(4, None), field(5, 'Email', 'email'),
                            field(6, 'Graduation Date', 'date'), field(7, '工作城市', 'select', options=['北京', '其他']),
                            field(8, 'Why are you interested in this position?', 'textarea'),
                            field(9, '签署法律声明'), field(10, '是否有残障'), field(11, 'Visa sponsorship', 'radio', options=['Yes', 'No']),
                            field(12, 'Tertiary campus of attendance'), field(13, 'X85'), field(14, 'Resume file', 'file')])
    assert report['screening']['unknown'] == report['screening']['duplicates'] == 1
    assert report['counts'] == {'matched': 4, 'confirm': 1, 'missing': 2, 'application': 1, 'manual': 2}
    by_key = {f['field_key']: f for f in report['fields']}
    assert by_key['field_001']['evidence'][0] == {'value': 'University A', 'path': 'education[0].school', 'source': 'resume', 'resume_version_id': 1, 'other': None}
    assert by_key['field_006']['suggestion'] is None
    assert by_key['field_006']['resume_field'] and not by_key['field_007']['resume_field']
    assert by_key['field_012']['status'] == 'matched' and report['engine'] == 'ai'
    assert by_key['field_012']['suggestion'] == 'University A'
    assert by_key['field_007']['options'] == ['北京', '其他']
    assert not {'field_009','field_010'} & by_key.keys()
    assert by_key['field_011']['evidence'] == []
    coverage = {item['path']: item for item in report['coverage']}
    assert set(coverage['education[0].school']['covered_by']) == {'field_001', 'field_003', 'field_012'}
    assert not coverage['projects[0].name']['covered_by'] and coverage['awards[0].name']['keep_in_attachment']


def test_question_edit_skip_restore_reuse_validate_and_cancel(local):
    client, store = local
    saved = client.put('/api/resume/profile', json=profile()).json()
    report = start(client, [*question_flow(), field(6, '电话'), field(7, '个人简介')])
    link = ROOT + '/sessions/' + report['session_id']
    assert report['progress']['total'] == 2
    assert report['progress']['current']['field_key'] == 'field_006'
    assert client.put(link + '/answers/field_001', headers=HEAD, json={'value': '2027-06-31'}).status_code == 422
    assert client.post(link + '/skip/field_006', headers=HEAD).json()['progress']['skipped'] == 1
    assert client.put(link + '/answers/field_002', headers=HEAD, json={'value': '东京'}).status_code == 422
    assert client.put(link + '/answers/field_002', headers=HEAD, json={'value': '北京', 'other': '无效说明'}).status_code == 422
    accepted = client.put(link + '/answers/field_002', headers=HEAD, json={'value': '其他', 'other': '南京', 'save_for_future': True}).json()
    assert accepted['progress']['current']['field_key'] == 'field_007'
    assert client.get(ROOT + '/supplements', headers=HEAD).json()[0]['other'] == '南京'
    store.engine.dispose()
    reopened = ResumeStore(store.path)
    app.dependency_overrides[get_resume_store] = lambda: reopened
    try:
        assert client.get(link + '/question', headers=HEAD).json()['current']['field_key'] == 'field_007'
        assert client.get(link, headers=HEAD).json()['fields'][1]['answer'] == '其他'
        changed = client.put(link + '/answers/field_002', headers=HEAD, json={'value': '上海'}).json()['fields'][1]
        assert changed['answer'] == '上海' and len(changed['evidence']) == 1
        assert client.get('/api/resume/profile').json() == saved
        assert client.get(ROOT + '/sessions', headers=HEAD).json()[0]['session_id'] == report['session_id']
        assert client.put(link + '/answers/field_004', headers=HEAD, json={'value': '同意'}).status_code == 404
        assert client.post(link + '/cancel', headers=HEAD).json()['status'] == 'cancelled'
        assert client.put(link + '/answers/field_003', headers=HEAD, json={'value': '不要保存'}).status_code == 409
        supplement = client.get(ROOT + '/supplements', headers=HEAD).json()[0]
        assert supplement['reusable'] is True and supplement['source'] == 'user_confirmed'
        reused = start(client, [field(1, '意向城市', 'select', options=['北京', '上海', '其他'])])['fields'][0]
        assert reused['status'] == 'confirm' and reused['suggestion'] == '其他' and reused['evidence'][0]['source'] == 'supplement'
        assert reused['evidence'][0]['other'] == '南京'
        assert client.patch(ROOT + '/supplements/' + supplement['key'], headers=HEAD, json={'reusable': False}).json()['reusable'] is False
        assert start(client, [field(1, '意向城市', 'select', options=['其他'])])['fields'][0]['status'] == 'missing'
    finally:
        reopened.engine.dispose()


def test_invalid_model_result_falls_back_without_guessing(local, monkeypatch):
    client, _ = local
    client.put('/api/resume/profile', json=profile())
    monkeypatch.setattr(workflow, 'call_qwen', lambda fields: {'field_900': 'name'})
    report = start(client, [field(1, 'Unclear label'), field(2, 'School Name')])
    assert report['engine'] == 'local'
    assert report['fields'][0]['status'] == 'manual' and report['fields'][0]['suggestion'] is None
    assert report['fields'][1]['status'] == 'matched'


def test_separate_repeat_rows_and_local_access(local):
    client, _ = local
    assert client.get(ROOT + '/sessions').status_code == 403
    assert client.get(ROOT + '/sessions', headers={**HEAD, 'Host': 'example.test'}).status_code == 403
    assert client.post(ROOT + '/sessions', headers=HEAD, json={}).json()['error']['code'] == 'MATCH_SCAN_REQUIRED'
    data = payload([field(1, '学校')])
    bridge_state.store(ScanMessage.model_validate(data))
    assert client.post(ROOT + '/sessions', headers=HEAD, json={}).json()['error']['code'] == 'MATCH_RESUME_REQUIRED'
    resume = profile()
    resume['education'].append({**deepcopy(resume['education'][0]), 'school': 'University B'})
    client.put('/api/resume/profile', json=resume)
    report = start(client, [field(1, '学校', name='school', id='school-1', group='教育经历 1'),
                            field(2, '学校', name='school', id='school-2', group='教育经历 2'), field(3, 'University')])
    assert [f['suggestion'] for f in report['fields']] == ['University A', 'University B', None]
    assert report['fields'][2]['status'] == 'manual'
    assert report['progress']['total'] == 0


def test_simple_dates_and_same_evidence_match_without_inventing_a_day(local):
    client, _ = local
    resume = profile()
    resume['education'].append(deepcopy(resume['education'][0]))
    client.put('/api/resume/profile', json=resume)
    report = start(client, [field(1, '毕业时间', 'month'), field(2, '毕业年份', 'number'),
                            field(3, '预计毕业日期', 'date'), field(4, '姓名', group='紧急联系人'),
                            field(5, '学校'), field(6, '为什么申请这个岗位？')])
    assert [f['suggestion'] for f in report['fields']] == ['2027-06', '2027', None, 'University A', None]
    assert report['progress']['total'] == 0
    assert report['fields'][2]['status'] == 'confirm'  # website needs a day, resume already has the month
    assert 'field_004' not in {f['field_key'] for f in report['fields']}


def test_jd_evidence_history_and_invalid_output(local, monkeypatch):
    client, store = local
    saved = client.put('/api/resume/profile', json=profile()).json()
    bridge_state.store(ScanMessage.model_validate(payload([field(1, '电话'), field(2, '姓名')])))
    text = '熟悉 Python，具备容器部署经验。'
    def mock_model(description, facts):
        assert description == text
        assert all(not key.startswith('personal_info.') for key in facts)
        return jd.JDAnalysis(items=[
            dict(requirement='熟悉 Python', status='matched', path='skills', quote='Python', suggestion=''),
            dict(requirement='具备容器部署经验', status='missing', path='', quote='', suggestion='如有，请补充部署实践。'),
        ])
    monkeypatch.setattr(jd, 'call_jd_model', mock_model)
    started = client.post(ROOT + '/sessions', headers=HEAD, json={'jd_text': text})
    assert started.status_code == 201, started.text
    report = started.json()
    assert report['progress']['current_jd'] is None and report['progress']['current']['standard_key'] == 'phone'
    assert report['progress']['total'] == 1
    assert report['jd']['text'] == text and report['jd']['items'][1]['status'] == 'missing'
    url = ROOT + '/sessions/' + report['session_id']
    assert client.post(url + '/skip/field_001', headers=HEAD).json()['jd'] == report['jd']
    store.engine.dispose()
    assert client.get(url, headers=HEAD).json()['jd'] == report['jd']
    assert client.get('/api/resume/profile').json() == saved
    for invalid in ({'quote': 'invented'}, {'path': 'projects[99].name'}, {'requirement': 'invented'}):
        def unsupported(description, facts):
            output = mock_model(description, facts)
            output.items[0] = output.items[0].model_copy(update=invalid)
            return output
        monkeypatch.setattr(jd, 'call_jd_model', unsupported)
        response = client.post(ROOT + '/sessions', headers=HEAD, json={'jd_text': text})
        assert response.status_code == 502 and response.json()['error']['code'] == 'JD_INVALID_RESULT'
    assert len(client.get(ROOT + '/sessions', headers=HEAD).json()) == 1
    assert client.post(ROOT + '/sessions', headers=HEAD, json={'jd_text': 'x' * 12001}).status_code == 422


def test_jd_image_checks_and_access(local, monkeypatch):
    client, _ = local
    url = ROOT + '/jd/image'
    headers = {**HEAD, 'Content-Type': 'image/png'}
    monkeypatch.setattr('matching.jd_image.recognize', lambda data: '测试岗位要求')
    assert client.post(url, content=b'not an image').status_code == 403
    assert client.post(url, headers=HEAD, content=b'not an image').status_code == 415
    assert client.post(url, headers=headers, content=b'not an image').status_code == 422
    assert client.post(url, headers=headers, content=b'x' * (8 * 1024 * 1024 + 1)).status_code == 413
    assert client.post(url, headers=headers, content=b'\x89PNG\r\n\x1a\n').json()['text'] == '测试岗位要求'


def test_questions_followup_export_snapshot_and_skip(local, monkeypatch):
    import base64
    import pymupdf
    client, store = local
    client.put('/api/resume/profile', json=profile())
    monkeypatch.setattr(jd, 'call_jd_model', lambda *_: jd.JDAnalysis(items=[
        dict(requirement='数据清洗', status='missing', path='', quote='', suggestion='补充案例', question='你如何处理重复记录？'),
        dict(requirement='Python', status='matched', path='skills', quote='Python', suggestion=''),
    ]))
    initial = client.post(ROOT + '/sessions', headers=HEAD, json={'jd_only': True, 'jd_text': 'Python 数据清洗'}).json()
    assert initial['status'] == 'in_progress' and initial['progress']['current_jd'] == 0
    url = ROOT + '/sessions/' + initial['session_id']
    assert client.put(url + '/jd/1', headers=HEAD, json={'value': '非法'}).status_code == 404
    assert client.put(url + '/jd/0', headers=HEAD, json={'value': ' '}).status_code == 422
    skipped = client.put(url + '/jd/0', headers=HEAD, json={'value': None}).json()
    assert skipped['status'] == 'completed' and skipped['progress']['skipped'] == 1
    for answer in ['初次回答', '按订单编号去重']:
        changed = client.put(url + '/jd/0', headers=HEAD, json={'value': answer}).json()
        assert changed['progress']['answered'] == 1
    store.engine.dispose()
    assert client.get(url, headers=HEAD).json()['jd']['items'][0]['answer'] == '按订单编号去重'
    client.put('/api/resume/profile', json={**profile(), 'skills': ['NewMaster']})
    lines = client.post(url + '/layout', headers=HEAD, json={'format': 'auto'}).json()['lines']
    edit = {'source': 'jd_0', 'action': 'replace', 'text': answer, 'index': lines.index('完成样例')}
    assert client.post(url + '/layout', json={'format': 'auto'}).status_code == 403
    data = client.post(url + '/layout', headers=HEAD, json={'format': 'auto', 'edits': [edit]}).json()
    assert len(data['previews']) == data['pages'] == 1
    with pymupdf.open(stream=base64.b64decode(data['file']), filetype='pdf') as pdf:
        text = pdf[0].get_text()
        assert '按订单编号去重' in text and '完成样例' not in text and 'Python' in text and 'NewMaster' not in text
    assert store.get_master().profile.skills == ['NewMaster']
    assert client.post(url + '/layout', headers=HEAD, json={'format': 'auto', 'edits': [{**edit, 'source': 'jd_1'}]}).status_code == 422


def test_repeated_records_prompt_only_real_gaps_and_merge_into_copy(local):
    import base64
    import pymupdf
    client, store = local
    resume = profile()
    resume['projects'][0].update(role='测试员', start_date='2024-08', end_date='2024-12')
    resume['projects'].append({**resume['projects'][0], 'name': '校园助手', 'role': None, 'start_date': None, 'end_date': None})
    resume['awards'][0]['date'] = '2023-09'
    resume['awards'].append({**resume['awards'][0], 'name': '优秀作品奖', 'date': None})
    saved = client.put('/api/resume/profile', json=resume).json()
    block = ['请输入项目名称（校园实践）', '请输入在项目中担任的角色', '选择日期', '选择日期', '请输入描述内容']
    labels = block * 3 + ['请输入奖项名称', '请选择获奖时间', '请选择获奖时间', '请选择获奖时间']
    report = start(client, [field(i, t) for i, t in enumerate(labels, 1)])
    assert [f['suggestion'] for f in report['fields'][:5]] == ['虚构工具', '测试员', '2024-08', '2024-12', '完成样例']
    assert all(f['status'] == 'manual' for f in report['fields'][10:15])
    assert report['progress']['total'] == 4
    url = ROOT + '/sessions/' + report['session_id']
    answers = [('校园助手', 'role', '开发者'), ('校园助手', 'start_date', '2025-03'), ('校园助手', 'end_date', '2025-08'), ('优秀作品奖', 'date', '2025-09')]
    for title, key, answer in answers:
        store.engine.dispose()
        current = client.get(url + '/question', headers=HEAD).json()['current']
        assert current['record']['title'] == title
        assert current['target_path'] == ('awards[1].' if key == 'date' else 'projects[1].') + key
        assert not current['evidence']
        report = client.put(url + '/answers/' + current['field_key'], headers=HEAD, json={'value': answer}).json()
    assert report['status'] == 'completed'
    layout = client.post(url + '/layout', headers=HEAD, json={'format': 'auto'}).json()
    edits = [{'source': f['field_key'], 'index': layout['anchors'][f['record']['path']], 'action': 'merge', 'text': f['answer']}
             for f in report['fields'] if f['answer']]
    assert len(edits) == len(layout['mergeable']) == 4
    invalid = [{**edits[0], 'index': layout['anchors']['projects[0]']}]
    assert client.post(url + '/layout', headers=HEAD, json={'format': 'auto', 'edits': invalid}).status_code == 422
    data = client.post(url + '/layout', headers=HEAD, json={'format': 'auto', 'edits': edits}).json()
    with pymupdf.open(stream=base64.b64decode(data['file']), filetype='pdf') as doc:
        text = ''.join(doc[0].get_text().split())
        assert '虚构工具测试员2024-08' in text and '校园助手开发者2025-03' in text and '优秀作品奖2025-09' in text
    automatic = client.post(url + '/layout', headers=HEAD, json={'format': 'auto', 'automatic': True}).json()
    assert pdf_copy(automatic) == text
    assert len(automatic['placements']) == 4
    assert client.get('/api/resume/profile').json() == saved


def test_school_and_major_follow_same_row_and_degree_hint(local):
    client, _ = local
    resume = profile()
    resume['education'].append({**resume['education'][0], 'school': '青屿大学', 'major': '统计学', 'degree': '理学硕士', 'end_date': '2029-06'})
    client.put('/api/resume/profile', json=resume)
    block = ['请输入学校名称', '选择日期', '选择日期', '请输入专业']
    report = start(client, [{**field(i, label), 'confidence': .56} for i, label in enumerate(block * 2, 1)])
    assert [f['suggestion'] for f in report['fields']] == ['University A', None, '2027-06', '计算机科学', '青屿大学', None, '2029-06', '统计学']
    assert [f['record']['title'] for f in report['fields'] if f['ask']] == ['University A', '青屿大学']
    report = start(client, [field(1, '请选择本科院校'), field(2, '请输入专业全称'), field(3, '最高学历', 'select', options=['本科', '硕士']), field(4, '所学专业')])
    assert [f['suggestion'] for f in report['fields']] == ['University A', '计算机科学', '硕士', '统计学']
    assert report['progress']['total'] == 0
    report = start(client, [field(1, '学校'), field(2, '专业')])
    assert [f['suggestion'] for f in report['fields']] == ['青屿大学', '统计学']


def test_numbered_named_and_orphan_controls(local):
    client, _ = local
    resume = profile()
    resume['projects'].append({**resume['projects'][0], 'name': '星图', 'description': ['项目角色：设计师', '项目时间：2023-04 至 2024-01']})
    resume['awards'][0]['name'] = None
    client.put('/api/resume/profile', json=resume)
    report = start(client, [field(1, '角色', group='第2个项目'), field(2, '开始时间', group='项目经历 二'),
                            field(3, '结束日期', group='项目经历 星图'), field(4, '项目角色', name='projects[0].role'),
                            field(5, '获奖日期'), field(6, '选择日期'), field(7, '工作授权'), field(8, '项目角色', group='项目经历 3')])
    assert [f['suggestion'] for f in report['fields'][:3]] == ['设计师', '2023-04', '2024-01']
    assert report['fields'][0]['evidence'][0]['path'] == 'projects[1].description'
    assert report['progress']['total'] == 1
    assert report['progress']['current']['record']['title'] == '虚构工具'
    assert report['fields'][4]['status'] == report['fields'][5]['status'] == 'manual'


def test_title_first_then_prompt_and_edit(local):
    client, _ = local
    resume = profile()
    resume['projects'][0].update(name=None, start_date='2024-01')
    client.put('/api/resume/profile', json=resume)
    report = start(client, [field(1, '项目名称'), field(2, '项目角色'), field(3, '项目结束时间')])
    url = ROOT + '/sessions/' + report['session_id']
    assert report['progress']['current']['standard_key'] == 'project'
    assert report['progress']['total'] == 1
    assert client.post(url + '/skip/field_001', headers=HEAD).json()['progress']['current'] is None
    for title in ['测试', '星河课堂']:
        changed = client.put(url + '/answers/field_001', headers=HEAD, json={'value': title}).json()
        assert changed['progress']['current']['record']['title'] == title
        assert changed['progress']['pending'] == 2
    assert client.get(url, headers=HEAD).json()['fields'][2]['record']['title'] == '星河课堂'
    client.put(url + '/answers/field_002', headers=HEAD, json={'value': '助教'})
    data = client.post(url + '/layout', headers=HEAD, json={'format': 'auto', 'automatic': True}).json()
    assert '星河课堂助教2024-01' in pdf_copy(data)


def test_degree_before_school_and_scoped_graduation(local):
    client, _ = local
    resume = profile()
    resume['education'][0]['end_date'] = None
    resume['education'].append({**resume['education'][0], 'school': '青屿大学', 'major': '统计学', 'degree': '硕士'})
    client.put('/api/resume/profile', json=resume)
    fields = [field(i, text) for i, text in enumerate(['最高学历', '学校名称', '专业名称', '毕业时间', '本科院校', '毕业时间'], 1)]
    report = start(client, fields)
    assert [f['suggestion'] for f in report['fields']] == ['硕士', '青屿大学', '统计学', None, 'University A', None]
    url = ROOT + '/sessions/' + report['session_id']
    assert client.put(url + '/answers/field_004', headers=HEAD, json={'value': '2028-06', 'save_for_future': True}).status_code == 200
    report = start(client, fields)
    assert report['fields'][3]['suggestion'] == '2028-06'
    assert report['fields'][5]['suggestion'] is None
    assert report['progress']['current']['record']['title'] == 'University A'


def pdf_copy(data):
    import base64
    import pymupdf
    with pymupdf.open(stream=base64.b64decode(data['file']), filetype='pdf') as doc:
        assert len(doc) == data['pages'] == len(data['previews'])
        return ''.join(''.join(page.get_text() for page in doc).split())


def test_automatic_copy_missing_sections_long_answer_and_privacy(local):
    client, store = local
    saved = client.put('/api/resume/profile', json={**profile(), 'skills': []}).json()
    report = start(client, [field(1, '个人简介', 'textarea'), field(2, '技能', 'checkbox', options=['SQL', '其他']),
                            field(3, '期望薪资'), field(4, '项目角色'), field(5, '现居地')])
    url = ROOT + '/sessions/' + report['session_id']
    for i, body in enumerate([{'value': '负责分析。' * 250 + '负责复核'}, {'value': ['SQL', '其他'], 'other': 'C++、SQL'},
                              {'value': 'ConfidentialSalary'}, {'value': '暂无'}], 1):
        response = client.put(url + f'/answers/field_{i:03}', headers=HEAD, json=body)
        assert response.status_code == (404 if i == 3 else 200)
    assert '期望薪资' not in str(report)
    client.post(url + '/skip/field_005', headers=HEAD)
    result = client.post(url + '/layout', headers=HEAD, json={'format': 'auto', 'automatic': True}).json()
    text = pdf_copy(result)
    assert '个人简介负责分析' in text and '负责复核教育经历' in text
    assert text.count('SQL') == 1 and '专业技能SQL、C++' in text
    assert 'ConfidentialSalary' not in str(result) and '暂无' not in text
    assert len([p for p in result['placements'] if not p['skipped']]) == 2
    assert client.get('/api/resume/profile').json() == saved
    assert client.post(url + '/layout', headers=HEAD, json={'format': 'auto', 'automatic': True, 'edits': []}).status_code == 422


def test_automatic_jd_no_anchor_and_originals(local, monkeypatch):
    from base64 import b64encode, b64decode
    from io import BytesIO
    from docx import Document
    import pymupdf
    client, store = local
    client.put('/api/resume/profile', json=profile())
    monkeypatch.setattr(jd, 'call_jd_model', lambda *_: jd.JDAnalysis(items=[
        dict(requirement=r, status='missing', path='', quote='', suggestion='补充案例') for r in ['分析', '培训', '运营']]))
    session = client.post(ROOT + '/sessions', headers=HEAD, json={'jd_only': True, 'jd_text': '分析 培训 运营'}).json()
    url = ROOT + '/sessions/' + session['session_id']
    for i, answer in enumerate(['在虚构工具中负责分析', '培训新成员', '没有相关经验']):
        assert client.put(url + f'/jd/{i}', headers=HEAD, json={'value': answer}).status_code == 200
    client.put('/api/resume/profile', json={**profile(), 'projects': []})

    def generate(fmt, data=None):
        body = {'format': fmt, 'automatic': True, 'original': b64encode(data).decode() if data else None}
        return client.post(url + '/layout', headers=HEAD, json=body).json()

    text = pdf_copy(generate('auto'))
    assert '完成样例在虚构工具中负责分析专业技能' in text and text.endswith('补充信息培训新成员')
    original = Document()
    original.add_paragraph('虚构工具')
    original.add_paragraph('原件独有文字')
    stream = BytesIO()
    original.save(stream)
    word = generate('docx', stream.getvalue())
    assert word['pages'] == 1 and word['pdf_file']
    output = Document(BytesIO(b64decode(word['file'])))
    assert [p.text for p in output.paragraphs] == ['虚构工具　在虚构工具中负责分析', '原件独有文字', '培训新成员']
    with pymupdf.open() as source:
        page = source.new_page()
        page.insert_text((40, 40), '虚构工具', fontname='china-s')
        page.insert_text((40, 75), '原件独有文字', fontname='china-s')
        data = source.tobytes()
    copy = generate('pdf', data)
    text = pdf_copy(copy)
    assert copy['pages'] == 1 and all(t in text for t in ['在虚构工具中负责分析','原件独有文字','培训新成员'])
    client.put(url + '/jd/1', headers=HEAD, json={'value': '培训新人' * 400 + '培训结束'})
    result = generate('pdf', data)
    assert result['pages'] == 1 and '培训结束' in pdf_copy(result) and '原件独有文字' in pdf_copy(result)
    client.put(url + '/jd/1', headers=HEAD, json={'value': '培训新人' * 1000})
    rejected = generate('pdf', data)
    assert rejected['error']['code'] == 'LAYOUT_OVERFLOW' and 'file' not in rejected


def test_one_page_original_inline_awards_and_project_dates(local):
    from base64 import b64decode, b64encode
    from io import BytesIO
    from docx import Document
    from docx.shared import Pt
    import pymupdf

    client, store = local
    resume = profile()
    resume['projects'][0]['start_date'] = '2024-01'
    resume['awards'].extend([{**resume['awards'][0], 'name': title} for title in ('校级奖学金', '案例挑战赛 金奖 全国')])
    client.put('/api/resume/profile', json=resume)
    labels = ['项目角色', '项目结束时间', '获奖时间', '获奖时间', '获奖时间']
    session = start(client, [field(i, label) for i, label in enumerate(labels, 1)])
    url = ROOT + '/sessions/' + session['session_id']
    for i, value in enumerate(['开发者', '2025-01', '2024年6月', '2024年6月', '2025年9月'], 1):
        assert client.put(url + f'/answers/field_{i:03}', headers=HEAD, json={'value': value}).status_code == 200

    def generate(fmt, original):
        body = {'format': fmt, 'automatic': True, 'original': b64encode(original).decode()}
        response = client.post(url + '/layout', headers=HEAD, json=body)
        assert response.status_code == 200, response.text[:200]
        result = response.json()
        assert result['pages'] == len(result['previews']) == 1
        assert all(not p['skipped'] and p['section'] != '补充信息' for p in result['placements'])
        return result

    with pymupdf.open() as doc:
        page = doc.new_page()
        page.draw_line((35, 35), (555, 35))
        for x, y, text in [(35, 60, '荣誉奖项 虚构奖项、校级奖学金'), (35, 90, '虚构工具'), (365, 90, '2024-01'),
                           (35, 110, '参与虚构工具，获得虚构奖项'), (35, 200, '案例挑战赛'), (280, 200, '金奖'), (500, 200, '全国')]:
            page.insert_text((x, y), text, fontname='china-s')
        result = generate('pdf', doc.tobytes())
    with pymupdf.open(stream=b64decode(result['file']), filetype='pdf') as doc:
        p = doc[0]
        assert len(p.get_drawings()) == 1
        assert p.get_text().count('2024年6月') == 2
        assert '开发者' in p.get_text(clip=(0, 75, 550, 98))
        assert '2025年9月' in p.get_text(clip=(0, 180, 550, 215))
        assert '2025-01' in p.get_text(clip=(0, 75, 550, 98))
    doc = Document()
    doc.add_paragraph('荣誉奖项 虚构奖项、校级奖学金')
    title = doc.add_paragraph()
    title.add_run('虚构').bold = True
    title.add_run('工具').bold = True
    title.add_run('　2024-01')
    doc.add_paragraph('参与虚构工具，获得虚构奖项')
    table = doc.add_table(rows=1, cols=3)
    for cell, text in zip(table.rows[0].cells, ['案例挑战赛', '金奖', '全国']):
        cell.text = text
    for i in range(25):
        doc.add_paragraph(f'经历内容 {i}').paragraph_format.space_after = Pt(24)
    stream = BytesIO()
    doc.save(stream)
    word = generate('docx', stream.getvalue())
    updated = Document(BytesIO(b64decode(word['file'])))
    assert updated.paragraphs[1].runs[0].bold and '开发者' in updated.paragraphs[1].text
    assert '2024-01 – 2025-01' in updated.paragraphs[1].text
    assert '2025年9月' in updated.tables[0].cell(0, 2).text
    assert updated.paragraphs[-1].paragraph_format.space_after == Pt(0)
    with pymupdf.open(stream=b64decode(word['pdf_file']), filetype='pdf') as doc:
        assert len(doc) == 1 and '开发者' in doc[0].get_text()
    assert store.get_master().profile.projects[0].role is None


@pytest.mark.parametrize('font,title,answer', [('cobi', 'Sample App', 'Lead'), ('china-s', '模拟系统', '研发工程师'),
                                                ('SimSun', '模拟系统', '研发工程师')])
def test_original_pdf_inherits_heading_typography(local, font, title, answer):
    from base64 import b64decode, b64encode
    import pymupdf as pdf
    from matching.local_fonts import local_font_path

    if font == 'SimSun' and not local_font_path('simsun'):
        pytest.skip('本机未安装宋体')
    client, _ = local
    resume = profile()
    resume['projects'][0]['name'] = title
    client.put('/api/resume/profile', json=resume)
    session = start(client, [field(1, '项目角色')])
    url = ROOT + '/sessions/' + session['session_id']
    assert client.put(url + '/answers/field_001', headers=HEAD, json={'value': answer}).status_code == 200
    with pdf.open() as doc:
        page = doc.new_page()
        ink = (0.64, 0.07, 0.12)
        if font == 'SimSun':
            page.insert_font(fontname=font, fontfile=str(local_font_path('simsun')))
        page.insert_text((34, 44), title, fontname=font, fontsize=13, color=ink, fill=ink,
                         render_mode=2, border_width=0.028)
        page.insert_text((34, 93), 'Secondary text', fontname='helv', fontsize=9)
        if font == 'SimSun':
            doc.subset_fonts()
        body = {'format': 'pdf', 'automatic': True, 'original': b64encode(doc.tobytes()).decode()}
    result = client.post(url + '/layout', headers=HEAD, json=body).json()
    with pdf.open(stream=b64decode(result['file']), filetype='pdf') as doc:
        page = doc[0]
        assert len(doc) == 1 and answer in page.get_text() and not result['notice']
        assert min(page.get_pixmap(clip=page.search_for(answer)[0], colorspace=pdf.csGRAY).samples) < 200
        traces = page.get_texttrace()
        for mode in (0, 1):
            def style(token):
                trace = next(t for t in traces if t['type'] == mode and token in ''.join(chr(c[0]) for c in t['chars']))
                return trace['font'], trace['color'], trace['size'], trace['linewidth'], trace['chars'][0][2][1]
            assert style(title) == style(answer)


def test_word_preview_uses_installed_kaiti_for_insertions(local):
    from base64 import b64decode, b64encode
    from io import BytesIO
    from docx import Document
    from docx.oxml.ns import qn
    from matching.local_fonts import local_font_path
    import pymupdf as pdf

    if not local_font_path('stkaiti'):
        pytest.skip('本机未安装华文楷体')
    client, _ = local
    client.put('/api/resume/profile', json=profile())
    session = start(client, [field(1, '项目角色')])
    url = ROOT + '/sessions/' + session['session_id']
    assert client.put(url + '/answers/field_001', headers=HEAD, json={'value': '软件工程师'}).status_code == 200
    word = Document()
    run = word.add_paragraph().add_run('虚构工具')
    run.font.name = 'Kaiti SC'
    run._element.rPr.rFonts.set(qn('w:eastAsia'), 'Kaiti SC')
    stream = BytesIO()
    word.save(stream)
    body = {'format': 'docx', 'automatic': True, 'original': b64encode(stream.getvalue()).decode()}
    result = client.post(url + '/layout', headers=HEAD, json=body).json()
    with pdf.open(stream=b64decode(result['pdf_file']), filetype='pdf') as doc:
        assert len(doc) == 1 and '软件工程师' in doc[0].get_text()
        assert all('kaiti' in t['font'].lower() for t in doc[0].get_texttrace())


@pytest.mark.parametrize('invalidate', ['pull', 'clear', 'rename', 'rescan', 'expire', 'disconnect'])
def test_scoped_resume_fill_plan(local, invalidate, monkeypatch):
    client, _ = local
    prefix = '/api/integration/chrome'
    owner = 'a' * 32
    headers = {**AUTH, 'X-ApplyMate-Session': owner}
    def post(endpoint, body, auth=headers):
        return client.post(prefix + endpoint, headers=auth, json=body)
    assert post('/presence', {'session_id': owner, 'connected': True}).status_code == 204
    assert client.put('/api/resume/profile', json=profile()).status_code == 200
    msg = payload([field(1, '姓名'), field(2, '电话'), field(3, '隐私授权'), field(4, '邮箱', id='guardianEmail'),
                   field(5, '学历', 'select', options=['博士']), field(6, '性别'), field(7, '薪资'), field(8, '毕业时间', 'date'),
                   field(9, '姓名', 'file'), field(10, '学校', 'select', options=['University A', 'University B']),
                   field(11, '专业', 'radio', options=['计算机科学', '会计']), field(12, '技能', 'checkbox', options=['Python', 'SQL', 'Go'])])
    assert post('/scan', msg).status_code == 200
    saved = client.get(prefix+'/latest', headers=AUTH).json()
    assert owner not in str(saved)
    session = client.post(ROOT+'/sessions', headers=HEAD, json={}).json()['session_id']
    assert client.put(f'{ROOT}/sessions/{session}/answers/field_002',headers=HEAD,json={'value':'13900000001'}).status_code == 200
    job = '/jobs/' + saved['job_id']
    body = {'session_id': session, 'request_id': msg['request_id']}
    assert post(job+'/fill',body,{}).status_code == 401
    assert post(job+'/fill',{**body,'request_id':'stale'}).status_code == 409
    assert post(job+'/fill',body).status_code == 200
    pull = {'type':'fill_request','request_id':msg['request_id']}
    assert post('/fill/pull',pull,AUTH).status_code == 409
    assert post('/fill/pull',pull,{**AUTH,'X-ApplyMate-Session':'b'*32}).status_code == 409
    if invalidate == 'clear':
        client.delete(prefix+'/latest', headers=AUTH)
    elif invalidate == 'rename':
        client.patch(prefix+job, headers=AUTH,json={'company':'另一家公司','job_title':'测试岗位'})
        assert post(job+'/fill',body).status_code == 409
    elif invalidate == 'rescan':
        post('/scan',{**msg,'request_id':'second'})
    elif invalidate == 'expire':
        monkeypatch.setattr(chrome_bridge, 'time', lambda: 10**11)
    elif invalidate == 'disconnect':
        post('/presence', {'session_id': owner,'connected':False})
    else:
        response = post('/fill/pull',pull)
        assert response.headers['cache-control'] == 'no-store'
        assert {i['field_key']:i['lines'] for i in response.json()['items']} == {
            'field_001':['测试候选人'], 'field_002':['13900000001'], 'field_010':['University A'],
            'field_011':['计算机科学'], 'field_012':['Python','SQL']}
        assert client.get('/api/resume/profile').json()['profile'] == profile()
    assert post('/fill/pull',pull).status_code == 409


def test_fill_repeated_sections_and_separate_duties(local):
    client, store = local
    from matching.autofill import PrepareFill, prepare_plan
    resume = profile()
    resume['projects'] = [dict(resume['projects'][0], name=f'项目{i}', role=f'角色{i}',
                               description=[f'介绍{i}', f'负责模块{i}']) for i in range(1,4)]
    resume['summary'] = '个人总结'
    resume['experience'] = [{'company':'示范单位','position':'实习生','start_date':None,'end_date':None,
                             'description':['维护工具','成果：节省两小时']}]
    assert client.put('/api/resume/profile',json=resume).status_code == 200
    fields=[]
    for _ in range(3):
        for label, name, kind in [('项目名称','projectName','text'),('项目角色','projectDuty','text'),
                                   ('描述','projectDescription','textarea'),('项目职责','projectResponsibility','textarea')]:
            fields.append(field(len(fields)+1,label,kind,group='项目经历',name=name))
    fields.extend([field(13,'职责描述','textarea',group='工作经历'),field(14,'工作业绩','textarea',group='工作经历'),
                   field(15,'描述','textarea',group='自我评价'),field(16,'学校','combobox',group='教育背景'),
                   field(17,'姓名',group='家庭成员'),field(18,'请输入11位手机号')])
    report=start(client,fields)
    assert report['screening']['duplicates']==0
    plan=prepare_plan(bridge_state.get_latest(),PrepareFill(request_id='fake-scan',session_id=report['session_id']),store)
    assert [item.lines for item in plan.items]==[[v] for i in range(1,4) for v in (f'项目{i}',f'角色{i}',f'介绍{i}',f'负责模块{i}')]+[
        ['维护工具'],['成果：节省两小时'],['个人总结'],['University A']]


def test_fill_education_catalog_and_detached_dates(local):
    from matching.autofill import PrepareFill, prepare_plan
    from matching.schemas import JDItem
    client, store = local
    resume = profile()
    resume['education'] = [dict(resume['education'][0], major='示范学院 地理信息科学', degree='本科', start_date='2020.9'),
                           dict(resume['education'][0], school='北京大学', major='国土空间规划', degree='硕士')]
    assert client.put('/api/resume/profile', json=resume).status_code == 200
    fields = [field(1, '学校名称'), field(2, '学院'), field(3, '专业名称', 'combobox'),
              field(4, '专业类别', 'select', options=['0705 - 地理科学类', '测绘类']),
              field(5, '学科门类', 'select', options=['理学', '工学']), field(6, '开始时间'), field(7, '结束时间'),
              field(8, '学校名称'), field(9, '专业名称', 'combobox'), field(10, '一级学科', 'select', options=['请选择']),
              field(11, '学科门类', 'combobox'), field(12, '隐私声明', 'combobox')]
    report = start(client, fields)
    plan = prepare_plan(bridge_state.get_latest(), PrepareFill(request_id='fake-scan', session_id=report['session_id']), store)
    assert [i.lines[0] for i in plan.items] == ['University A', '示范学院', '地理信息科学', '0705 - 地理科学类', '理学',
                                               '2020-09', '2027-06', '北京大学', '国土空间规划', '地理学', '理学']
    assert plan.items[2].choice_path == ['理学', '地理科学类']
    assert plan.items[8].choice_path == ['理学', '地理学']
    assert client.get('/api/resume/profile').json()['profile'] == resume


def test_ambiguous_catalog_never_guesses(local):
    from matching.autofill import PrepareFill, prepare_plan
    from matching.schemas import JDItem
    client, store = local
    resume = profile()
    resume['education'][0].update(major='国土空间规划', degree='硕士')
    client.put('/api/resume/profile', json=resume)
    fields = [field(1, '专业'), field(2, '一级学科'), field(3, '学科门类'), field(4, '学科类别', 'select', options=['地理学', '城市规划'])]
    report = start(client, fields)
    plan = prepare_plan(bridge_state.get_latest(), PrepareFill(request_id='fake-scan', session_id=report['session_id']), store)
    assert [(item.field_key, item.lines) for item in plan.items] == [('field_001', ['国土空间规划'])]


def test_flat_major_menu_and_ambiguous_options(local):
    from matching.autofill import PrepareFill, prepare_plan
    from matching.schemas import JDItem
    client, store = local
    resume = profile()
    resume['education'][0].update(major='软件工程', degree='本科')
    client.put('/api/resume/profile', json=resume)
    fields = [field(1, '专业', 'select', options=['计算机类', '地理科学类', '其他']),
              field(2, '学科门类', 'select', options=['工学', '08 工学']), field(3, '姓名')]
    report = start(client, fields)
    plan = prepare_plan(bridge_state.get_latest(), PrepareFill(request_id='fake-scan', session_id=report['session_id']), store)
    assert [(item.field_key, item.lines) for item in plan.items] == [('field_001', ['计算机类']), ('field_003', ['测试候选人'])]


def test_dynamic_row_classification_is_scoped_to_exact_scan(local, monkeypatch):
    from matching.autofill import PrepareFill, prepare_plan
    from matching.schemas import JDItem
    client, store = local
    resume = profile()
    resume['projects'] = [dict(resume['projects'][0], name=f'测试项目{i}', role=f'角色{i}') for i in (1, 2)]
    assert client.put('/api/resume/profile', json=resume).status_code == 200
    fields = [field(1, '项目名称', group='项目经历 1'), field(2, '你担任了何种职能', group='项目经历 2'),
              field(3, '签证', group='项目经历 2'), field(4, '项目名称', group='项目经历 3'),
              field(5, '岗位特色', group='获奖经历 1')]
    monkeypatch.setattr(workflow, 'call_qwen', lambda items: {i.field_key: 'project_role' for i in items})
    report = start(client, fields)
    body = PrepareFill(request_id='fake-scan', session_id=report['session_id'])
    items = prepare_plan(bridge_state.get_latest(), body, store).items
    assert [(i.field_key, i.lines) for i in items] == [('field_001', ['测试项目1']), ('field_002', ['角色2'])]
    assert client.post('/api/integration/chrome/scan', json=payload(fields), headers=AUTH).status_code == 200
    assert [i.field_key for i in prepare_plan(bridge_state.get_latest(), body, store).items] == ['field_001']


def test_campus_legacy_scan_keeps_project_and_work_separate(local):
    from matching.autofill import PrepareFill, prepare_plan
    from matching.schemas import JDItem
    client, store = local
    resume = profile()
    resume['experience'] = [dict(company='测试单位', position='实习生', start_date=None,
                                 end_date=None, description=['仅属于实习'])]
    resume['projects'] = [dict(resume['projects'][0], name=f'项目{i}', role='测试', description=[f'成果{i}'])
                          for i in range(3)]
    client.put('/api/resume/profile', json=resume)
    fields = [field(1, '公司名称', group='实习经历 1'), field(2, '描述', 'textarea', group='实习经历 1')]
    for _ in range(4):
        for label in ['项目名称', '项目角色', None, None, '项目链接', '描述']:
            fields.append(field(len(fields)+1, label, 'textarea' if label == '描述' else 'text', group='工作经历'))
    report = start(client, fields)
    plan = prepare_plan(bridge_state.get_latest(), PrepareFill(request_id='fake-scan', session_id=report['session_id']), store)
    values = {item.field_key:item.lines for item in plan.items}
    assert values['field_002'] == ['仅属于实习']
    assert [values[f'field_{i:03}'] for i in (8,14,20)] == [['成果0'],['成果1'],['成果2']]
    assert 'field_026' not in values
    assert bridge_state.get_latest()['payload']['fields'][2]['group'] == '工作经历'


def test_campus_unsafe_meanings_and_dates(local, monkeypatch):
    from matching.autofill import PrepareFill, prepare_plan
    from matching.schemas import JDItem
    client, store = local
    resume = profile()
    resume['projects'][0].update(start_date='2025-06', end_date='2025-01')
    client.put('/api/resume/profile', json=resume)
    fields = [field(i, label, group='项目经历 1') for i,label in enumerate(
        ('项目名称', '开始时间', '结束时间', '其他职责', None), 1)]
    fields += [field(6, '描述', group='竞赛 1'),field(7, '证件号码')]
    context = []

    def fake(items):
        context.extend(items)
        return {f.field_key: 'work_details' if f.field_key!='field_005' else 'project_details' for f in items}

    monkeypatch.setattr(workflow, 'call_qwen', fake)
    report = start(client, fields)
    assert any(f.field_key == 'field_005' and '同段字段' in f.group for f in context)
    assert [f['status'] for f in report['fields']] == ['matched','confirm','confirm'] + ['manual']*3
    assert '证件号码' not in str(report)
    plan = prepare_plan(bridge_state.get_latest(), PrepareFill(request_id='fake-scan', session_id=report['session_id']), store)
    assert [item.field_key for item in plan.items] == ['field_001']


def test_contest_projection_counts_evidence_and_exclusions(local):
    from matching.autofill import PrepareFill, prepare_plan
    from matching.records import section_counts
    from resume.schemas import ResumeProfile
    client, store = local
    resume = profile()
    resume['awards'] = [dict(name=name, issuer=None, date=date, description=description) for name, date, description in [
        ('示范创新大赛国家级银奖', '2025年2月', None), ('校级奖学金', '2025-05', None),
        ('示范创新大赛 银奖', None, '国家级'), ('学生案例竞赛 三等奖', '2024-05', '省级'),
    ]]
    resume['projects'][0]['name'] = '竞赛报名系统'
    resume['projects'][0]['role'] = '产品经理'
    resume['additional_sections'] = [{'title': '竞赛经历', 'content': ['校园算法挑战赛 一等奖']},
                                     {'title': '个人兴趣', 'content': ['观看足球比赛']}]
    master = ResumeProfile.model_validate(resume)
    assert section_counts(master, ['competitions', 'projects', 'awards', 'additional_sections']) == {
        'competitions': 3, 'projects': 1, 'awards': 1, 'additional_sections': 1}
    assert section_counts(master, ['awards']) == {'awards': 4}
    client.put('/api/resume/profile', json=resume)
    fields = [field(1, '竞赛名称', 'combobox', group='竞赛 1'), field(2, '描述', 'textarea', group='竞赛 1'),
              field(3, '赛事名称', group='竞赛 2'), field(4, '获奖等级', 'select', group='竞赛 2', options=['三等奖', '一等奖']),
              field(5, '赛事级别', group='竞赛 2'), field(6, '描述', 'textarea', group='竞赛 2'),
              field(7, '比赛名称', group='竞赛 3'), field(8, '获奖日期', 'month', group='竞赛 3'),
              field(9, '项目全称', group='项目经历 1'), field(10, '团队角色', group='项目经历 1'),
              field(11, '奖项名称', group='获奖经历 1'), field(12, '开始时间', group='竞赛 1'),
              field(13, '描述', group='竞赛 4'), field(14, '标题', group='其他信息 1')]
    report = start(client, fields)
    by_id = {f['field_key']: f for f in report['fields']}
    assert by_id['field_003']['evidence'][0]['path'] == 'awards[3].name'
    assert by_id['field_007']['evidence'][0]['path'] == 'additional_sections[0].content'
    assert by_id['field_011']['evidence'][0]['path'] == 'awards[1].name'
    assert {e['path'] for e in by_id['field_002']['evidence']} == {'awards[0].name', 'awards[0].date'}
    plan = prepare_plan(bridge_state.get_latest(), PrepareFill(request_id='fake-scan', session_id=report['session_id']), store)
    assert {int(item.field_key[-3:]): item.lines for item in plan.items} == {
        1: ['示范创新大赛'], 2: ['国家级；银奖；获奖时间：2025年2月'], 3: ['学生案例竞赛'],
        4: ['三等奖'], 5: ['省级'], 6: ['获奖时间：2024-05'], 7: ['校园算法挑战赛'],
        9: ['竞赛报名系统'], 10: ['产品经理'], 11: ['校级奖学金'], 14: ['个人兴趣']}
    assert store.get_master().profile == master


def test_contest_knowledge_retrieval_and_model_boundaries(local, monkeypatch):
    from matching.form_skill import retrieve
    client, _ = local
    resume = profile()
    resume['awards'][0]['name'] = '虚构创意大赛 铜奖'
    client.put('/api/resume/profile', json=resume)
    assert retrieve('竞赛 1', '竞赛名称全称')[0][1] == 'contest_name'
    assert not retrieve('项目经历 1', '获奖等级')
    monkeypatch.setattr(workflow, 'call_qwen', lambda fields: {f.field_key: 'contest_prize' for f in fields})
    report = start(client, [field(1, '竞赛名称', group='竞赛 1'), field(2, '陌生字段', group='竞赛 1'),
                            field(3, '额外问题', group='项目经历 1'), field(4, '参赛角色', group='竞赛 1'),
                            field(5, '获奖等级', 'select', group='竞赛 1', options=['银奖', '金奖'])])
    assert [f['status'] for f in report['fields']] == ['matched', 'manual', 'manual', 'manual', 'confirm']


def test_retrieved_hints_reach_qwen_without_any_candidate_data(monkeypatch):
    import json
    from types import SimpleNamespace
    from unittest.mock import MagicMock
    from bridge_protocol import ScanField
    request = MagicMock()
    reply = SimpleNamespace(finish_reason='stop', message=SimpleNamespace(content='{"meanings":{"field_001":"contest_name"}}'))
    request.return_value = SimpleNamespace(choices=[reply])
    client = MagicMock()
    client.__enter__.return_value.chat.completions.create = request
    monkeypatch.setattr(workflow, 'load_settings', lambda: {'DASHSCOPE_MODEL': 'mock'})
    monkeypatch.setattr(workflow, 'create_model_client', lambda *args, **kwargs: client)
    f = ScanField.model_validate(field(1, '竞赛名称全称', group='竞赛 1', name='PRIVATE_IGNORE'))
    assert workflow.call_qwen([f]) == {'field_001': 'contest_name'}
    data = request.call_args.kwargs['messages'][1]['content']
    assert 'PRIVATE_IGNORE' not in data and 'locator' not in data
    hints = json.loads(data)['fields'][0]['参考字段']
    assert hints[0]['标准键'] == 'contest_name' and len(hints) <= 3


def test_track_a_web_only_autofill_and_explicit_master_sync(local):
    from matching.autofill import PrepareFill, prepare_plan
    from matching.composition import compose
    client, store = local
    base = profile()
    saved = client.put('/api/resume/profile', json=base).json()
    assert saved['version_id'] == 1
    fields = [
        field(1, '姓名'),
        field(2, '电话'),
        field(3, '意向城市', 'select', options=['北京', '上海', '深圳']),
        field(4, '是否接受调剂', 'checkbox', options=['是']),
        field(5, '期望工作性质', 'radio', options=['全职', '实习']),
    ]
    report = start(client, fields)
    url = f"{ROOT}/sessions/{report['session_id']}"
    # Website-only field with sync_to_master=True routes cleanly into Application Knowledge Base (NOT Master Resume profile!)
    res_city = client.put(f'{url}/answers/field_003', headers=HEAD, json={
        'value': '上海', 'save_for_future': True, 'sync_to_master': True, 'include_in_copy': False,
    })
    assert res_city.status_code == 200
    assert res_city.json()['synced_master_version'] is None
    assert client.get('/api/resume/profile').json()['version_id'] == 1
    assert any(s['key'] == 'location_preference' and s['value'] == '上海' for s in client.get(f'{ROOT}/supplements', headers=HEAD).json())
    assert client.put(f'{url}/answers/field_004', headers=HEAD, json={
        'value': ['是'], 'save_for_future': True, 'include_in_copy': False,
    }).status_code == 200
    assert client.put(f'{url}/answers/field_005', headers=HEAD, json={
        'value': '实习', 'save_for_future': True, 'include_in_copy': False,
    }).status_code == 200
    # Missing basic resume fact with explicit sync_to_master=True creates new master version v2, while include_in_copy=False keeps copy untouched
    synced = client.put(f'{url}/answers/field_002', headers=HEAD, json={
        'value': '13800138000', 'save_for_future': False, 'sync_to_master': True, 'include_in_copy': False,
    })
    assert synced.status_code == 200
    assert synced.json()['synced_master_version'] == 2
    master_now = client.get('/api/resume/profile').json()
    assert master_now['version_id'] == 2 and master_now['profile']['personal_info']['phone'] == '13800138000'

    # Tailored copy must NOT have website-only fields or include_in_copy=False answers injected
    from matching.store import MatchStore
    full_report = MatchStore(store).report(report['session_id'])
    revised, placements = compose(full_report, store.get_version(1).profile)
    assert placements == [] and revised.personal_info.phone is None

    # Chrome autofill plan MUST include ALL 5 fields (resume match + user-confirmed web-only answers!)
    plan = prepare_plan(bridge_state.get_latest(), PrepareFill(request_id='fake-scan', session_id=report['session_id']), store)
    by_key = {item.field_key: item.lines for item in plan.items}
    assert by_key == {
        'field_001': ['测试候选人'],
        'field_002': ['13800138000'],
        'field_003': ['上海'],
        'field_004': ['是'],
        'field_005': ['实习'],
    }


def test_cross_section_internship_binding_after_recent_company(local):
    client, _ = local
    resume = profile()
    resume['experience'] = [{
        'company': '星河科技', 'position': 'AI 产品经理实习生',
        'start_date': '2025-03', 'end_date': '2025-09',
        'description': ['负责需求拆解与推进'],
    }]
    assert client.put('/api/resume/profile', json=resume).status_code == 200
    fields = [
        field(1, '最近公司', group='基本信息'),
        field(2, '工作开始时间', 'month', group='工作经历'),
        field(3, '工作结束时间', 'month', group='工作经历'),
        field(4, '公司名称', group='工作经历'),
        field(5, '职位名称', group='工作经历'),
        field(6, '工作职责', 'textarea', group='工作经历'),
        field(7, '实习开始时间', 'month', group='实习经历'),
        field(8, '实习结束时间', 'month', group='实习经历'),
        field(9, '公司名称', group='实习经历'),
        field(10, '职位名称', group='实习经历'),
        field(11, '工作职责', 'textarea', group='实习经历'),
    ]
    report = start(client, fields)
    intern_fields = {f['field_key']: f for f in report['fields'] if f['field_key'] in {'field_007', 'field_008', 'field_009', 'field_010', 'field_011'}}
    assert all(f['status'] == 'matched' for f in intern_fields.values()), intern_fields
    assert intern_fields['field_009']['suggestion'] == '星河科技'
    assert intern_fields['field_010']['suggestion'] == 'AI 产品经理实习生'
    assert intern_fields['field_011']['suggestion'] == '负责需求拆解与推进'


def test_track_b_jd_scoring_grounded_rewrites_and_in_place_replacement(local, monkeypatch):
    import base64
    import pymupdf
    from matching.autofill import PrepareFill, prepare_plan
    from matching.schemas import JDItem
    client, store = local
    resume = profile()
    resume['projects'] = [{
        'name': '智能表单助手', 'role': '产品实习生', 'start_date': '2025-01', 'end_date': '2025-06',
        'description': ['参与页面字段识别和跨端对接，整理了需求文档并推进上线'],
        'technologies': ['Python'],
    }]
    saved = client.put('/api/resume/profile', json=resume).json()
    report = start(client, [
        field(1, '项目名称', group='项目经历'),
        field(2, '项目描述', 'textarea', group='项目经历'),
        field(3, '意向城市', 'select', options=['北京', '上海']),
    ])
    url = f"{ROOT}/sessions/{report['session_id']}"
    # Save a Track A answer first, then attach JD in-place (Track A answer must survive!)
    assert client.put(f'{url}/answers/field_003', headers=HEAD, json={
        'value': '北京', 'save_for_future': False, 'include_in_copy': False,
    }).status_code == 200

    jd_text = '负责 AI 产品需求拆解、跨团队推进与数据驱动迭代，熟悉 Python。'
    monkeypatch.setattr(jd, 'call_jd_model', lambda text, facts: jd.JDAnalysis(
        score=78,
        dimensions=[
            jd.JDDimension(name='硬性条件', score=85, summary='学历与基础背景匹配'),
            jd.JDDimension(name='核心技能', score=80, summary='具备 Python 与产品文档能力'),
        ],
        strengths=['具备 AI 产品跨端落地经验'],
        items=[
            JDItem(requirement='熟悉 Python', status='matched', path='skills', quote='Python', suggestion=''),
            JDItem(requirement='数据驱动迭代', status='missing', path='', quote='', suggestion='如有指标复盘经历可补充'),
        ],
        rewrites=[
            # Valid grounded rewrite (zero new numbers, has missing_data_hint!)
            jd.JDRewrite(
                id='rw_1', target_path='projects[0].description', section_label='项目经历', entry_title='智能表单助手',
                original='参与页面字段识别和跨端对接，整理了需求文档并推进上线',
                suggested='围绕页面字段识别场景梳理 PRD 需求文档，协同研发完成跨端联调并推动功能上线交付',
                keywords=['需求拆解', '跨团队推进'],
                rationale='重塑为场景目标-文档输出-跨端交付结构',
                missing_data_hint='可补充上线周期或识别准确率提升幅度',
            ),
            # Hallucinated new number ("30%") -> MUST be rejected by numeric whitelist!
            jd.JDRewrite(
                id='rw_2', target_path='projects[0].description', section_label='项目经历', entry_title='智能表单助手',
                original='参与页面字段识别和跨端对接，整理了需求文档并推进上线',
                suggested='协同跨端推进页面识别上线，识别效率提升30%',
                keywords=['数据驱动'],
                rationale='编造数字必须被拦',
            ),
        ],
    ))
    attached = client.post(f'{url}/jd', headers=HEAD, json={'jd_text': jd_text})
    assert attached.status_code == 200, attached.text
    jd_data = attached.json()['jd']
    assert jd_data['score'] == 78
    assert len(jd_data['dimensions']) == 2
    assert len(jd_data['rewrites']) == 1  # rw_2 with invented 30% was dropped!
    assert jd_data['rewrites'][0]['id'] == 'rw_1'
    assert jd_data['rewrites'][0]['missing_data_hint'] == '可补充上线周期或识别准确率提升幅度'
    # Verify Track A answer survived attach_jd
    assert next(f for f in attached.json()['fields'] if f['field_key'] == 'field_003')['answer'] == '北京'

    # User edits rewrite with their own verified number and accepts!
    final_bullet = '围绕页面字段识别场景输出 PRD，协同研发完成跨端联调并于 2 周内推动上线'
    accepted = client.put(f'{url}/rewrites/rw_1', headers=HEAD, json={
        'status': 'accepted', 'edited_text': final_bullet,
    })
    assert accepted.status_code == 200
    assert accepted.json()['jd']['rewrites'][0]['status'] == 'accepted'

    # Tailored PDF copy replaces original bullet IN-PLACE, master resume remains untouched!
    pdf_res = client.post(f'{url}/layout', headers=HEAD, json={'format': 'auto', 'automatic': True}).json()
    with pymupdf.open(stream=base64.b64decode(pdf_res['file']), filetype='pdf') as doc:
        pdf_text = ''.join(doc[0].get_text().split())
    assert '围绕页面字段识别场景输出PRD' in pdf_text
    assert '整理了需求文档' not in pdf_text
    assert client.get('/api/resume/profile').json() == saved

    # Autofill plan ALSO receives the accepted rewritten project description + Track A city!
    plan = prepare_plan(bridge_state.get_latest(), PrepareFill(request_id='fake-scan', session_id=report['session_id']), store)
    by_key = {item.field_key: item.lines for item in plan.items}
    assert by_key['field_002'] == [final_bullet]
    assert by_key['field_003'] == ['北京']


def test_batch_update_ai_consolidation_and_cross_site_semantic_recall(local, monkeypatch):
    from matching.autofill import PrepareFill, prepare_plan
    client, store = local
    base = profile()
    base['awards'] = [{'name': '蓝桥杯全国软件大赛一等奖', 'issuer': None, 'date': None, 'description': None}]
    assert client.put('/api/resume/profile', json=base).status_code == 200

    # Site 1: batch update multiple missing fields at once -> AI deduplicates 竞赛获奖 into existing awards[0] + saves web preference
    report1 = start(client, [
        field(1, '电话'),
        field(2, '意向城市', 'select', options=['北京', '上海']),
        field(3, '竞赛获奖说明', 'textarea', group='其他'),
        field(4, '竞赛获奖年份', 'text', group='其他'),
    ])
    # Mark field_003/004 as missing via AI classification mock on Site 1? Let's use fields that are missing directly:
    monkeypatch.setattr(knowledge_sync, 'call_consolidate_model', lambda payload: knowledge_sync.ConsolidateResponse(
        decisions=[
            knowledge_sync.ConsolidateItem(
                field_key='field_003', action='merge_resume', section='awards', leaf='description',
                row_index=0, note='合并至获奖经历',
            ),
        ]
    ))
    # Use a clean Site 1 with missing fields (`电话`, `意向城市`, `个人优势补充` as application)
    report1 = start(client, [
        field(1, '电话'),
        field(2, '意向城市', 'select', options=['北京', '上海']),
        field(3, '为什么最能体现你的竞赛获奖实力', 'textarea'),
    ])
    url1 = f"{ROOT}/sessions/{report1['session_id']}"
    batch_res = client.put(f'{url1}/answers/batch', headers=HEAD, json={
        'items': [
            {'field_key': 'field_001', 'value': '13911112222', 'save_for_future': False, 'sync_to_master': True, 'include_in_copy': False},
            {'field_key': 'field_002', 'value': '上海', 'save_for_future': True, 'sync_to_master': True, 'include_in_copy': False},
            {'field_key': 'field_003', 'value': '蓝桥杯全国软件大赛一等奖获算法组第一', 'save_for_future': False, 'sync_to_master': True, 'include_in_copy': False},
        ],
    })
    assert batch_res.status_code == 200, batch_res.text
    body1 = batch_res.json()
    assert body1['synced_master_version'] == 2
    assert '主简历 v2' in (body1['sync_summary'] or '') and '网申资料库' in (body1['sync_summary'] or '')
    master_v2 = client.get('/api/resume/profile').json()['profile']
    assert master_v2['personal_info']['phone'] == '13911112222'
    # Merged into existing awards[0] WITHOUT creating a duplicate second award!
    assert len(master_v2['awards']) == 1
    assert '算法组第一' in (master_v2['awards'][0]['description'] or '')

    # Manage Application Knowledge Base directly (MyResume CRUD)
    created = client.post(f'{ROOT}/supplements', headers=HEAD, json={'label': '最快到岗时间', 'value': '一周内到岗', 'reusable': True})
    assert created.status_code == 201
    supp_key = created.json()['key']
    updated = client.put(f'{ROOT}/supplements/{supp_key}', headers=HEAD, json={'label': '最快到岗时间', 'value': '两周内到岗', 'reusable': True})
    assert updated.status_code == 200 and updated.json()['value'] == '两周内到岗'

    # Site 2: different wording ("竞赛经历名称", "期望工作地点" with "上海市" option, "入职时间") -> AI recalls automatically!
    def mock_recall(payload):
        unresolved = {f['label']: f['field_key'] for f in payload['unresolved_fields']}
        matches = []
        if '竞赛经历名称' in unresolved:
            matches.append(knowledge_sync.RecallMatch(
                field_key=unresolved['竞赛经历名称'], source_id='resume:awards[0].name',
                matched_value='蓝桥杯全国软件大赛一等奖', confidence=0.95, reason='竞赛与获奖经历等价',
            ))
        if '期望工作地点' in unresolved:
            matches.append(knowledge_sync.RecallMatch(
                field_key=unresolved['期望工作地点'], source_id='supp:location_preference',
                matched_value='上海市', confidence=0.92, reason='复用网申资料库意向城市',
            ))
        return knowledge_sync.RecallResponse(matches=matches)

    monkeypatch.setattr(knowledge_sync, 'call_recall_model', mock_recall)
    report2 = start(client, [
        field(1, '竞赛经历名称', group='竞赛获奖'),
        field(2, '期望工作地点', 'select', options=['北京市', '上海市', '深圳市']),
    ])
    f2 = {f['field_key']: f for f in report2['fields']}
    assert f2['field_001']['status'] == 'matched' and f2['field_001']['suggestion'] == '蓝桥杯全国软件大赛一等奖'
    assert f2['field_002']['status'] == 'matched' and f2['field_002']['suggestion'] == '上海市'
    # Both AI-recalled fields immediately flow into Chrome autofill!
    plan2 = prepare_plan(bridge_state.get_latest(), PrepareFill(request_id='fake-scan', session_id=report2['session_id']), store)
    assert {i.field_key: i.lines for i in plan2.items} == {
        'field_001': ['蓝桥杯全国软件大赛一等奖'],
        'field_002': ['上海市'],
    }
    # Clean delete supplement check
    assert client.delete(f'{ROOT}/supplements/{supp_key}', headers=HEAD).status_code == 204


def test_kuaishou_date_placeholder_duties_skills_and_overwrite_sync(local):
    client, store = local
    resume = profile()
    resume['personal_info']['location'] = '深圳'
    resume['experience'] = [{
        'company': '示例科技', 'position': '产品实习生',
        'start_date': '2026年11月', 'end_date': '至今',
        'description': ['参与示例平台的流程设计', '落地效果：测试任务耗时缩短'],
    }]
    resume['projects'] = [{
        'name': 'ApplyMate', 'role': '产品负责人',
        'start_date': '2023年9月', 'end_date': '2024年10月',
        'description': ['项目背景：求职填表低效', '核心任务：独立设计并推进整页理解方案落地'],
        'technologies': ['Python'],
    }]
    resume['education'][0]['start_date'] = '2025.09'
    resume['skills'] = ['Python', 'SQL', 'Axure']
    assert client.put('/api/resume/profile', json=resume).status_code == 200

    f_work_start = {**field(1, '开始时间', 'text', group='工作经历'), 'placeholder': '请选择开始日期'}
    f_work_res = field(2, '工作业绩', 'textarea', group='工作经历')
    f_proj_start = {**field(3, '开始时间', 'text', group='项目经历'), 'placeholder': '请选择日期'}
    f_proj_end = {**field(4, '结束时间', 'text', group='项目经历'), 'placeholder': '请选择结束日期'}
    f_proj_duties = field(5, '项目职责', 'textarea', group='项目经历')
    f_edu_start = {**field(6, '开始时间', 'text', group='教育经历'), 'placeholder': '请选择入学日期'}
    f_loc = field(7, '当前所处地', 'combobox')
    f_langs = field(8, '开发语言', 'checkbox', options=['Python', 'Java', 'C++'])
    f_wechat = field(9, '微信号', 'text')
    report = start(client, [f_work_start, f_work_res, f_proj_start, f_proj_end, f_proj_duties, f_edu_start, f_loc, f_langs, f_wechat])
    by_key = {f['field_key']: f for f in report['fields']}

    # All 4 Chinese-placeholder dates + duties + results + location + skills subset MUST match cleanly!
    assert by_key['field_001']['status'] == 'matched' and by_key['field_001']['suggestion'] == '2026-11'
    assert by_key['field_002']['status'] == 'matched' and '落地效果' in by_key['field_002']['suggestion']
    assert by_key['field_003']['status'] == 'matched' and by_key['field_003']['suggestion'] == '2023-09'
    assert by_key['field_004']['status'] == 'matched' and by_key['field_004']['suggestion'] == '2024-10'
    assert by_key['field_005']['status'] == 'matched' and '核心任务' in by_key['field_005']['suggestion']
    assert by_key['field_006']['status'] == 'matched' and by_key['field_006']['suggestion'] == '2025-09'
    assert by_key['field_007']['status'] == 'matched' and by_key['field_007']['suggestion'] == '深圳'
    assert by_key['field_008']['status'] == 'matched' and by_key['field_008']['suggestion'] == ['Python']
    assert by_key['field_009']['status'] == 'missing'

    # Saving 微信号 with sync_to_master=True persists to Application Knowledge Base & auto-matches on next site!
    url = f"{ROOT}/sessions/{report['session_id']}"
    assert client.put(f'{url}/answers/field_009', headers=HEAD, json={
        'value': 'wx_applymate_demo', 'save_for_future': True, 'sync_to_master': True, 'include_in_copy': False,
    }).status_code == 200
    # Two distinct custom supplements must NOT overwrite each other on key='unknown'!
    c1 = client.post(f'{ROOT}/supplements', headers=HEAD, json={'label': '户籍地', 'value': '广东深圳', 'reusable': True})
    c2 = client.post(f'{ROOT}/supplements', headers=HEAD, json={'label': '政治面貌', 'value': '群众', 'reusable': True})
    assert c1.status_code == 201 and c2.status_code == 201 and c1.json()['key'] != c2.json()['key']

    # Next website asking for 微信号 & 户籍地 automatically matches from Knowledge Base!
    report2 = start(client, [field(1, '微信号', 'text'), field(2, '户籍地', 'text')])
    b2 = {f['field_key']: f for f in report2['fields']}
    assert b2['field_001']['status'] == 'matched' and b2['field_001']['suggestion'] == 'wx_applymate_demo'
    assert b2['field_002']['status'] == 'matched' and b2['field_002']['suggestion'] == '广东深圳'

    # Explicit overwrite sync into Master Resume when updating an existing field (e.g. date with day precision!)
    report3 = start(client, [field(1, '预计毕业日期', 'date')])
    url3 = f"{ROOT}/sessions/{report3['session_id']}"
    updated = client.put(f'{url3}/answers/field_001', headers=HEAD, json={
        'value': '2027-06-30', 'save_for_future': False, 'sync_to_master': True, 'include_in_copy': False,
    })
    assert updated.status_code == 200 and updated.json()['synced_master_version'] == 2
    assert client.get('/api/resume/profile').json()['profile']['education'][0]['end_date'] == '2027-06-30'
