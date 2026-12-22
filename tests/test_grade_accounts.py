import secrets
from fastapi.testclient import TestClient
from app.main import app
from app.services.ocr_jobs import OCRJobs
from app.luna import Options, ManuscriptReview
from app.essay_review import LEVELS


def test_all_grade_options():
    for level in ('primary34','primary56','middle','high','auto','elementary'):
        assert Options(level=level,genre='other',instructions='',title='').level in LEVELS
    assert ManuscriptReview.model_json_schema()['properties']['idioms']['maxItems']==5


def test_members(tmp_path, monkeypatch):
    # This test registers accounts in a temporary SQLite store, even in a cloud checkout.
    monkeypatch.delenv('ESSAY_DATABASE_URL', raising=False)
    monkeypatch.setenv('ADMIN_DATA_DIR',str(tmp_path))
    monkeypatch.setenv('SITE_ADMIN_ONLY','false')
    monkeypatch.setenv('SITE_USER_ACCOUNTS','true')
    monkeypatch.setenv('ADMIN_INITIAL_PASSWORD',secrets.token_urlsafe(28))
    url='https://testserver'
    def client():
        return TestClient(app,base_url=url,headers={'Origin':url})
    a,b=client(),client()
    assert a.get('/api/templates').status_code==401
    payload=dict(name='StudentA',password=secrets.token_urlsafe(20))
    assert a.post('/api/account/register',json=payload,headers={'Origin':'https://other.test'}).status_code==403
    assert a.post('/api/account/register',json=payload).status_code==200
    assert b.post('/api/account/register',json=payload).status_code==409
    assert b.post('/api/account/login',json=dict(payload,password='incorrect-pass')).status_code==401
    assert b.post('/api/account/register',json=dict(payload,name='StudentB')).status_code==200
    assert 'StudentA · 登出' in a.get('/').text
    assert 'StudentB · 登出' in b.get('/').text
    assert b.get('/api/admin/settings').status_code==401
    old=a.cookies.get('essay_member')
    assert a.post('/api/account/logout',json={}).status_code==200
    assert a.get('/api/templates',headers={'Cookie':'essay_member='+old}).status_code==401
    assert b.get('/api/templates').status_code==200
    assert a.post('/api/account/login',json=payload).status_code==200
    assert a.cookies.get('essay_member')!=old


def test_owner_only():
    jobs=OCRJobs()
    try:
        job=jobs.submit(lambda progress: {'count':1},owner=12)
        assert jobs.get(job,owner=12) is not None
        assert jobs.get(job,owner=21) is None
        assert jobs.get(job) is None
    finally:
        jobs.close()
