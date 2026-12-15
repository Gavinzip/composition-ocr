import pytest
from fastapi import HTTPException

from app.cloud_usage import day_start, provider_headers, DAILY_LIMIT


def test_midnight_in_taipei():
    assert day_start(57599) == -28800
    assert day_start(57600) == 57600
    assert DAILY_LIMIT == 100


def test_no_silent_billing(monkeypatch):
    monkeypatch.delenv('OPENAI_API_KEY', raising=False)
    for member, source, code in [(1,'subscription',403),(None,'platform',403),(1,'platform',503)]:
        with pytest.raises(HTTPException) as exc:
            provider_headers(member,source)
        assert exc.value.status_code == code


def test_plan_scope_is_mandatory():
    from app.plan_auth import seal
    with pytest.raises(ValueError):
        seal({'scope':'openid profile email','refresh_token':'unused'}, 'owner')


def test_plan_request_contract():
    from app.services.plan_transport import plan_request, complete
    req=plan_request({'input':'text','max_output_tokens':500,'store':True,'model':'gpt-6.1-terra'})
    assert req['stream'] and not req['store'] and 'max_output_tokens' not in req
    assert req['input'][0]['role']=='user'
    with pytest.raises(ValueError):
        complete(['data: [DONE]'])


def test_review_schema_has_no_twelve_mark_ceiling():
    from app import luna, essay_review
    from app.services import openai_response
    assert luna.READERS['terra']==openai_response.GRADER=='gpt-6.1-terra'
    for schema in (luna.ManuscriptReview,essay_review.EssayResult):
        assert 'maxItems' not in schema.model_json_schema()['properties']['marks']
    assert '最多 12 處' not in essay_review.REVIEW_RULES


def test_web_client_configuration_and_grant_binding(monkeypatch):
    from cryptography.fernet import Fernet
    from app import plan_auth
    import secrets
    monkeypatch.delenv('OPENAI_CLIENT_ID', raising=False)
    assert not plan_auth.enabled()
    monkeypatch.setenv('OPENAI_CLIENT_ID', secrets.token_urlsafe())
    monkeypatch.setenv('OPENAI_CLIENT_SECRET', secrets.token_urlsafe())
    monkeypatch.setenv('PLAN_TOKEN_KEY', 'invalid')
    assert not plan_auth.enabled()
    monkeypatch.setenv('PLAN_TOKEN_KEY', Fernet.generate_key().decode())
    assert plan_auth.enabled()
    fields = dict(access_token=secrets.token_urlsafe(), refresh_token=secrets.token_urlsafe(),
                  token_type='Bearer', scope=plan_auth.SCOPE, expires_in=600)
    blob = plan_auth.seal(fields, 'first')
    assert plan_auth.unseal(blob,'first')['access_token'] == fields['access_token']
    with pytest.raises(ValueError):
        plan_auth.unseal(blob,'second')
    with pytest.raises(ValueError):
        plan_auth.seal(dict(fields,scope='openid profile email'),'first')
