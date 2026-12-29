import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
from openai import OpenAIError

import chrome_bridge
import page_review
from bridge_protocol import EntranceRequest
from config import ModelConfigurationError

BASE = '/api/integration/chrome'


def sample():
    return {
        'request_id':'q1', 'type':'entrance_request', 'snapshot_id':'s1',
        'sections':[
            dict(id='section_1', title='培训经历', scope='n1', fields=0, parent=None),
            dict(id='section_2', title='培训经历', scope='n2', fields=0, parent=None),
        ],
        'buttons':[dict(id='n3', scope='n1', text='补充经历', title=None, aria='新增', plus=True,
                        graphic=True, pointer=True, visible=True, disabled=False, signals=[],
                        dom=None, target=None, nearest='section_1', nearby=[
                            dict(section='section_1', dx=100, dy=0, gap=22, row=True, column=False, inside=False)])]
    }


def decision(**changes):
    return dict({'id':'n3', 'kind':'add', 'section':'section_1', 'evidence':['wording','row']}, **changes)


@pytest.mark.parametrize('bad', [dict(value='输入值'), dict(text='验证码'), dict(text='添加 13300000000'),
                                 dict(text='添加 test@example.com'), dict(dom='section_2'), dict(target='section_9')])
def test_reject_unsafe_or_cross_scope(bad):
    payload = sample()
    payload['buttons'][0].update(bad)
    with pytest.raises(ValidationError):
        EntranceRequest.model_validate(payload)


@pytest.mark.parametrize('rows', [[], [decision(id='n9')], [decision(section='section_2')],
                                  [decision(),decision()], [decision(click=True)],
                                  [decision(kind='other')], [decision(evidence=['fake'])]])
def test_no_fabricated_actions(monkeypatch,rows):
    monkeypatch.setattr(page_review, 'ask', lambda _:rows)
    out = page_review.review(EntranceRequest.model_validate(sample()))
    assert out.status == 'invalid' and not out.decisions


def test_grounded_evidence_and_unknown():
    request = EntranceRequest.model_validate(sample())
    [d] = page_review.verify(request,[decision(evidence=['row','inside','dom','popup'])])
    assert d.evidence == ['row']
    [d] = page_review.verify(request,[decision(evidence=['dom'])])
    assert d.kind == 'unknown' and d.section is None
    [d] = page_review.verify(request,[decision(section='',evidence=['wording'])])
    assert d.kind == 'add' and d.section is None


def test_column_below_section_evidence():
    payload = sample()
    payload['buttons'][0]['nearby'] = [
        dict(section='section_1', dx=0, dy=48, gap=14, row=False, column=True, inside=False)
    ]
    request = EntranceRequest.model_validate(payload)
    [d] = page_review.verify(request, [decision(evidence=['wording', 'column', 'nearest', 'row'])])
    assert d.kind == 'add' and d.section == 'section_1' and d.evidence == ['wording', 'column', 'nearest']


@pytest.mark.parametrize('exception,status', [(ModelConfigurationError,'unconfigured'), (OpenAIError,'unavailable')])
def test_model_failure(monkeypatch,exception,status):
    def fail(_):
        raise exception('do not echo input')
    monkeypatch.setattr(page_review,'ask',fail)
    out = page_review.review(EntranceRequest.model_validate(sample()))
    assert out.status == status and 'echo' not in out.model_dump_json()


def test_review_session_does_not_store_scan(monkeypatch):
    monkeypatch.setenv('APPLYMATE_BRIDGE_TOKEN','x'*40)
    monkeypatch.setattr(page_review,'ask',lambda _:[decision()])
    app=FastAPI()
    app.include_router(chrome_bridge.create_bridge_router())
    sid='a'*32
    with TestClient(app,base_url='http://127.0.0.1:8000',client=('127.0.0.1',54321)) as client:
        url=BASE+'/entrances'
        assert client.post(url,json=sample()).status_code==401
        client.headers.update({'Authorization':'Bearer '+'x'*40,'X-ApplyMate-Session':sid})
        assert client.post(url,json=sample()).status_code==409
        assert client.post(BASE+'/presence',json={'session_id':sid,'connected':True}).status_code==204
        result=client.post(url,json=sample())
        assert result.status_code==200
        assert result.json()['decisions']==[decision()]
        assert result.headers['cache-control']=='no-store'
        assert client.get(BASE+'/jobs').json()==[]
        assert client.get(BASE+'/latest').json() is None
