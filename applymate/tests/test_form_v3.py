"""Local contract tests. Never contact a provider or use a real resume database."""
from datetime import UTC, datetime
import base64
import json
from pathlib import Path
import runpy

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import chrome_bridge
from bridge_protocol import ScanField, ScanPayload, MAX_MESSAGE
from matching import agent
from matching.autofill import prepare_plan, PrepareFill
from matching.form_skill import retrieve_taxonomy
from matching.schemas import Submit
from matching.store import MatchStore
from matching.workflow import run_match
from resume.profile_store import ResumeStore
from resume.schemas import ResumeProfile


def control(i, label='学校', options=(), **kw):
    return ScanField.model_validate(dict(field_key=f'field_{i:03}', label=label, type='combobox',
        required=True, name=None, id=None, placeholder=None, group='教育经历', label_source='visual_label',
        confidence=.99, options=[dict(label=o) for o in options],
        locator={'steps':[dict(kind='element', selector=f'div:nth-of-type({i})')]}) | kw)


def payload(fields):
    return ScanPayload.model_validate(dict(page=dict(url='https://example.test/form',domain='example.test',
        title='模拟表单',company='示例',job_title='实习生'),fields=fields,
        summary=dict(total=len(fields),required=len(fields),optional=0,unidentified=0),warnings=[]))


@pytest.fixture
def frozen(tmp_path):
    store = ResumeStore(tmp_path / 'isolated.sqlite')
    profile = ResumeProfile.model_validate(dict(personal_info=dict(name='测试',email=None,phone=None,
        location='上海',linkedin=None,website=None), summary=None, education=[
        dict(school='学校777',degree='本科',major='计算机科学与技术',start_date='2020-09',end_date='2024-06',gpa=None,relevant_coursework=[]),
        dict(school='学校888',degree='硕士',major='地理信息科学',start_date='2024-09',end_date='2027-06',gpa=None,relevant_coursework=[])],
        experience=[],projects=[],skills=['中文','英语'],certifications=[],awards=[],languages=[],additional_sections=[]))
    return store, store.save(profile)


def test_large_transfer_and_bad_chunks(monkeypatch):
    host = runpy.run_path(str(Path(__file__).resolve().parents[1]/'native-host/host.py'))
    assembler = host['ScanAssembler']()
    fields = [control(1, options=[f'测试大学的第{i:05}个选项' for i in range(16000)],collection_status='complete')]
    msg = dict(type='scan_result', request_id='test', payload=payload(fields).model_dump(exclude_unset=True))
    raw = json.dumps(msg, ensure_ascii=False).encode()
    assert len(raw) > MAX_MESSAGE
    parts = [raw[i:i+294912] for i in range(0,len(raw),294912)]
    packets = [dict(type='scan_chunk',request_id='test',index=i,count=len(parts),
                    data=base64.b64encode(part).decode()) for i,part in enumerate(parts)]
    with pytest.raises(ValueError):
        assembler.accept(packets[-1])
    assert assembler.accept(packets[0]) is None
    with pytest.raises(ValueError):
        assembler.accept(packets[1] | dict(request_id='other'))
    for part in packets[:-1]:
        assert len(json.dumps(part)) < MAX_MESSAGE
        assert assembler.accept(part) is None
    joined, scan = assembler.accept(packets[-1])
    assert joined == raw and scan.payload.fields[0].options[-1].label.endswith('15999个选项')
    monkeypatch.setenv('APPLYMATE_BRIDGE_TOKEN','x'*40)
    monkeypatch.setattr(chrome_bridge,'classify_fields',lambda _:None)
    app = FastAPI()
    app.include_router(chrome_bridge.create_bridge_router())
    headers = {'Content-Type':'application/json','Authorization':'Bearer '+'x'*40}
    with TestClient(app, base_url='http://127.0.0.1', client=('127.0.0.1',12345)) as c:
        route = '/api/integration/chrome'
        assert c.post(route+'/scan', content=joined, headers=headers).status_code == 413
        assert c.post(route+'/scan/bulk', content=joined, headers=headers).status_code == 200
        assert c.get(route+'/latest',headers=headers).json()['payload']==msg['payload']


def test_scoped_retrieval_and_batches(frozen, monkeypatch):
    _, ver = frozen
    opts = [f'学校{i}' for i in range(1000)]
    fields = [control(1,options=opts,group='教育经历 1'),control(2,options=opts,group='教育经历 2',entry_index=2)]
    fields += [control(i,'技能',group='基本信息') for i in range(3,245)]
    seen = []
    def model(payload):
        seen.extend(payload['fields'])
        return agent.AgentMatchResponse(matches=[
            agent.AgentMatchItem(id=x['id'], st='matched', k='school', v='学校888',
                                 src='resume:education[1].school')
            for x in payload['fields'] if x['id'] in {'field_001','field_002'}])
    monkeypatch.setattr(agent,'call_matching_agent_model',model)
    results = agent.run_ai_matching_agent(fields,ver,{})
    assert len(seen)==len(fields) and seen[-1]['id']=='field_244'
    assert seen[0]['options'][0]=='学校777' and seen[1]['options'][0]=='学校888'
    assert [r.suggestion for r in results[:2]] == ['学校777','学校888']
    assert len(results[0].options)==1000
    assert results[-1].status=='confirm'
    assert not retrieve_taxonomy('工作方式',['硕士','地理信息科学','上海','英语'])
    assert len(retrieve_taxonomy('学历',['硕士','地理信息科学','上海','英语']))==1


def test_multi_and_user_lock_round_trip(frozen,monkeypatch):
    store,ver = frozen
    f=control(1,'技能',['中文','英语','其他'],multiple=True,group='基本信息',collection_status='complete')
    scan=payload([f])
    def model(payload):
        assert payload['fields'][0]['multiple']
        return agent.AgentMatchResponse(matches=[agent.AgentMatchItem(id='field_001',st='matched',
            k='skills',v=['中文','英语'],src='resume:skills')])
    monkeypatch.setattr(agent,'call_matching_agent_model',model)
    now = datetime.now(UTC)
    ms = MatchStore(store)
    report = ms.create(run_match(scan,ver,{}),now)
    assert report.fields[0].suggestion == ['中文','英语']
    ms.change(report.session_id,'field_001',Submit(value=['英语','中文'],save_for_future=False,sync_to_master=False))
    plan = prepare_plan(dict(request_id='test',payload=scan.model_dump(),received_at=now),
                        PrepareFill(session_id=report.session_id,request_id='test'),store)
    assert plan.items[0].confirmed and plan.items[0].lines==['英语','中文']
    assert agent._match_option_verbatim(['中文','不存在'],['中文','英语'],True) is None


def test_no_invented_date_or_unrelated_partial_choice(frozen,monkeypatch):
    _,ver = frozen
    fields = [control(1,'学校',['别的大学'],group='教育经历 1', collection_status='searchable'),
              control(2,'毕业时间',group='教育经历 1',type='date')]
    monkeypatch.setattr(agent,'call_matching_agent_model',lambda p:agent.AgentMatchResponse(matches=[
        agent.AgentMatchItem(id='field_001',k='school',st='confirm'),
        agent.AgentMatchItem(id='field_002',k='graduation',st='matched',v='2024-06-01',src='resume:education[0].end_date')]))
    answers=agent.run_ai_matching_agent(fields,ver,{})
    assert answers[0].suggestion=='学校777'
    assert answers[1].suggestion != '2024-06-01'


def test_date_source_and_interval(frozen, monkeypatch):
    from fastapi import HTTPException
    from bridge_protocol import FillItem
    from matching.autofill import _check_date_ranges
    _,ver = frozen
    f = control(1,'毕业时间',group='教育经历 1',type='date')
    monkeypatch.setattr(agent,'call_matching_agent_model',lambda p:agent.AgentMatchResponse(matches=[
        agent.AgentMatchItem(id='field_001',k='graduation',st='matched',v='2020-09',src='resume:education[0].start_date')]))
    assert agent.run_ai_matching_agent([f],ver,{})[0].status=='confirm'
    items = [FillItem(field_key=f'field_00{i}',lines=[v],record_path='education[0]',source='测试')
             for i,v in enumerate(['2024-06-28','2024-05'],1)]
    keys = {'field_001':'education_start','field_002':'graduation'}
    with pytest.raises(HTTPException):
        _check_date_ranges(items,keys)
    items[1].lines=['2024-06']
    _check_date_ranges(items,keys)
    items[1].lines=['2023-05']
    items[1].record_path='education[1]'
    _check_date_ranges(items,keys)


def test_unbound_model_title_does_not_break_retrieval(frozen):
    from types import SimpleNamespace
    from matching.retrieval import field_facts
    _,ver = frozen
    assert field_facts(control(1),'school',SimpleNamespace(path='教育经历'),ver.profile,{}) == []


def test_manual_search_does_not_forge_observed_options(frozen,monkeypatch):
    store,ver = frozen
    f=control(1,'学校',['其他学校'],group='教育经历 1',collection_status='searchable')
    scan=payload([f])
    monkeypatch.setattr(agent,'call_matching_agent_model',lambda p:agent.AgentMatchResponse(matches=[
        agent.AgentMatchItem(id='field_001',k='school',st='confirm')]))
    now=datetime.now(UTC)
    ms=MatchStore(store)
    report=ms.create(run_match(scan,ver,{}),now)
    ms.change(report.session_id,'field_001',Submit(value='学校777',save_for_future=False,sync_to_master=False))
    plan=prepare_plan(dict(request_id='test',payload=scan.model_dump(),received_at=now),
                      PrepareFill(session_id=report.session_id,request_id='test'),store)
    assert plan.items[0].confirmed and plan.items[0].lines==['学校777']
    assert ms.report(report.session_id).fields[0].options==['其他学校']


def test_qualification_and_offline_ambiguity():
    from matching.form_skill import credentials_supported
    from bridge_protocol import V2OptionQuery
    from page_fill_v2 import _local_taxonomy_fallback
    assert not credentials_supported('IELTS 7','熟练')
    assert not credentials_supported('英语六级','英语四级')
    assert credentials_supported('CET-6','大学英语六级')
    assert not credentials_supported('全日制本科','本科')
    q=V2OptionQuery(field_key='field_001',label='语言等级',desired=['熟练'],options=['英语六级','雅思7'])
    assert _local_taxonomy_fallback(q,None)==[]
    q=V2OptionQuery(field_key='field_001',label='学历',desired=['硕士'],options=['Master','硕士研究生'])
    assert _local_taxonomy_fallback(q,None)==[]


def test_new_private_fields_not_stored_or_sent_to_model():
    from matching.form_privacy import public_payload, public_scan, private
    from bridge_protocol import ScanMessage
    private_labels=['出生日期','身份证件类型','民族','政治面貌','残障情况','紧急联系人','宗教信仰','婚育情况',
                    '家庭成员','详细住址','月薪','健康状况','电子签名','授权声明','dateOfBirth','emergency_contact',
                    'address-line1','salaryExpectation','maritalStatus','证件号码','银行卡号','验证码']
    assert all(private(l) for l in private_labels)
    assert not private('中央民族大学')
    assert not private('广西民族师范学院')
    fields = [control(i,l,group='信息') for i,l in enumerate(private_labels[:17],1)]
    fields.append(control(20,'手机号',group='紧急联系人'))
    fields.append(control(21,'报名类型',['普通','其他']))
    msg=ScanMessage(type='scan_result',request_id='req1',payload=payload(fields))
    safe=public_scan(msg)
    assert [f.label for f in safe.payload.fields]==['报名类型']
    assert safe.payload.summary.required==1
    data = dict(supplements=[dict(label='出生日期',value='1999-01-23'),dict(label='期望薪资',value='secret pay')],
                resume=dict(personal_info=dict(birth_date='1999-01-23'),education=[dict(end_date='2028-02-29')],
                            additional_sections=[dict(title='家庭成员',items=['secret person'])]))
    clean=json.dumps(public_payload(data))
    assert all(v not in clean for v in ['1999-01-23','secret pay','secret person'])
    assert '2028-02-29' in clean


def test_day_precision_preserved_through_plan(frozen,monkeypatch):
    from matching.workflow import format_value
    store,ver=frozen
    ver.profile.education[0].end_date='2024年06月09日'
    ver=store.save(ver.profile)
    f=control(1,'毕业时间',type='date',group='教育经历 1')
    g=control(2,'毕业日期',type='text',placeholder='YYYY年MM月DD日',group='教育经历 1')
    assert format_value('2024年06月09日',g,'graduation')=='2024年06月09日'
    assert format_value('2024-6-9',f,'graduation')=='2024-06-09'
    with pytest.raises(ValueError):
        format_value('2024-06',f,'graduation')
    with pytest.raises(ValueError):
        format_value('2023-02-29',f,'graduation')
    monkeypatch.setattr(agent,'call_matching_agent_model',lambda p:agent.AgentMatchResponse(matches=[
        agent.AgentMatchItem(id='field_001',k='graduation',st='matched',v='2024-06',src='resume:education[0].end_date')]))
    scan=payload([f])
    now=datetime.now(UTC)
    report=MatchStore(store).create(run_match(scan,ver,{}),now)
    plan=prepare_plan(dict(request_id='day',payload=scan.model_dump(),received_at=now),
                      PrepareFill(session_id=report.session_id,request_id='day'),store)
    assert plan.items[0].lines==['2024-06-09']
    monkeypatch.setattr(agent,'call_matching_agent_model',lambda p:agent.AgentMatchResponse(matches=[]))
    assert agent.run_ai_matching_agent([f],ver,{})[0].suggestion=='2024-06-09'


def test_unread_and_skipped_dropdown_remains_editable(frozen,monkeypatch):
    from matching.screening import screen
    store,ver=frozen
    fields = [control(i,'可选方向',name='area',group='职业意向',collection_status='unknown') for i in (1,2)]
    assert len(screen(fields)[0])==2
    monkeypatch.setattr(agent,'call_matching_agent_model',lambda p:agent.AgentMatchResponse(matches=[
        agent.AgentMatchItem(id='field_001',st='skip'),agent.AgentMatchItem(id='field_002',st='confirm')]))
    scan=payload(fields)
    now=datetime.now(UTC)
    ms=MatchStore(store)
    report=ms.create(run_match(scan,ver,{}),now)
    assert [f.status for f in report.fields]==['confirm','confirm']
    ms.change(report.session_id,'field_001',Submit(value='产品',save_for_future=False,sync_to_master=False))
    plan=prepare_plan(dict(request_id='dd',payload=scan.model_dump(),received_at=now),
                      PrepareFill(session_id=report.session_id,request_id='dd'),store)
    assert plan.items[0].confirmed and plan.items[0].lines==['产品']


def test_period_web_override_roundtrip(frozen,monkeypatch):
    from resume.errors import ResumeError
    store,ver=frozen
    ver.profile.education[0].start_date='2023.09.08'
    ver.profile.education[0].end_date='至今'
    ver=store.save(ver.profile)
    fields = [control(i,l,type='text',group='教育经历 1',placeholder=l,semantic_key=k,semantic_label=l,semantic_source='ai',semantic_confidence=.97)
              for i,l,k in [(1,'开始日期','education_start'),(2,'结束日期','graduation')]]
    monkeypatch.setattr(agent,'call_matching_agent_model',lambda p:agent.AgentMatchResponse(matches=[
        agent.AgentMatchItem(id='field_001',k='education_start',st='matched',v='2023-09',src='resume:education[0].start_date'),
        agent.AgentMatchItem(id='field_002',k='graduation',st='matched',v='至今',src='resume:education[0].end_date')]))
    scan=payload(fields)
    now=datetime.now(UTC)
    ms=MatchStore(store)
    report=ms.create(run_match(scan,ver,{}),now)
    assert [f.suggestion for f in report.fields]==['2023.09.08','至今']
    def answer(value,**kwargs):
        return ms.change(report.session_id,'field_002',Submit(value=value,include_in_copy=False,**kwargs))
    for v in ('2024-02-30','2024-02','2023-09-07'):
        with pytest.raises(ResumeError):
            answer(v)
    with pytest.raises(ResumeError):
        answer('2024-02-29',sync_to_master=True)
    answer('2024-02-29')
    plan=prepare_plan(dict(request_id='range',payload=scan.model_dump(),received_at=now),
                      PrepareFill(session_id=report.session_id,request_id='range'),store)
    assert [i.lines for i in plan.items]==[['2023.09.08'],['2024-02-29']]
    assert plan.items[1].confirmed and plan.items[1].record_path=='education[0]'
    assert store.get_master().profile.education[0].end_date=='至今'
    from datetime import timedelta
    again=prepare_plan(dict(request_id='range',payload=scan.model_dump(),received_at=now+timedelta(seconds=1)),
                       PrepareFill(session_id=report.session_id,request_id='range'),store)
    assert 'field_002' not in {it.field_key for it in again.items}
    monkeypatch.setattr(agent,'call_matching_agent_model',lambda p:agent.AgentMatchResponse(matches=[]))
    assert [f.suggestion for f in agent.run_ai_matching_agent(fields,ver,{})]==['2023.09.08','至今']


def test_expanded_periods_recover_lost_days(frozen):
    from matching.date_ranges import align_ranges
    store,ver=frozen
    profile=ver.profile
    profile.education[0].start_date='2020年9月5日'
    profile.education[0].end_date='2024.6.09'
    profile.education[1].start_date='2024.9.01'
    profile.education[1].end_date='至今'
    outline=['[e1] input(text)','[e2] date-input readonly range=start','[e3] date-input readonly range=end',
             '[e4] input(text)','[e5] date-input readonly range=start','[e6] date-input readonly range=end']
    raw={'fill':[dict(n=['e1'],l='院校名称',v=['学校888']),dict(n=['e2','e3'],l='起止时间',v=['2024-09','2026-06-01']),
                 dict(n=['e4'],l='学校名称',v=['学校777'])]}
    vals=lambda r: {a['n'][0]:a['v'][0] for a in r['fill']}
    assert vals(align_ranges(raw,outline,profile))==dict(e1='学校888',e4='学校777',
      e2='2024-09-01',e3='至今',e5='2020-09-05',e6='2024-06-09')
    raw['fill'][1]['r']='education[0]'
    assert 'e2' not in vals(align_ranges(raw,outline,profile))
    assert 'e6' not in vals(align_ranges(raw,outline[:-1]+[outline[-1]+' [已填]'],profile))
    assert not align_ranges({'fill':[dict(n=['e2'],l='开始日期',v=['2024-09-01'])]},outline,profile)['fill']
    shortened={'fill':[dict(n=['e2'],l='开始日期',v=['2020-09']),dict(n=['e3'],l='结束日期',v=['2024-06'])]}
    assert vals(align_ranges(shortened,outline,profile))==dict(e2='2020-09-05',e3='2024-06-09')
    profile.education[1].school='学校777'
    assert 'e6' not in vals(align_ranges(raw,outline,profile))
