from pathlib import Path
import os
import secrets

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import local_site
from app.local_settings import LocalSettings
from app.main import app
from scripts.run_personal import prepare


URL = 'http://127.0.0.1:18771'
HEADERS = {'Origin': URL, 'Sec-Fetch-Site': 'same-origin', 'X-Local-Intent': 'workbench'}
FAKE = 'sk-' + 'not-a-real-key-' * 3


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setenv('ADMIN_DATA_DIR', str(tmp_path / 'unused'))
    monkeypatch.setenv('OCR_ADMIN_DISABLED', '1')
    monkeypatch.delenv('OPENAI_API_KEY', raising=False)
    monkeypatch.setattr(httpx, 'post', lambda *a, **kw: pytest.fail('unexpected provider request'))


def client(settings, port=18771, peer='127.0.0.1'):
    return TestClient(local_site.create_site(port, settings), base_url=f'http://127.0.0.1:{port}',
                      client=(peer, 41111), headers=HEADERS)


def session(browser):
    result = browser.post('/api/local/session', json={})
    assert result.status_code == 200 and 'set-cookie' not in result.headers
    browser.headers.update({'X-Local-Session': result.json()['session'], 'X-CSRF-Token': result.json()['csrf']})


def test_personal_site_is_scoped(tmp_path):
    settings = LocalSettings(tmp_path / 'personal')
    browser = client(settings)
    assert '本機設定' in browser.get('/').text
    assert 'login-panel' not in browser.get('/admin').text
    assert browser.get('/api/local/settings').status_code == 403
    for headers in ({'Origin': ''}, {'Origin': 'http://127.0.0.1:18772'}, {'Origin': 'https://127.0.0.1:18771'},
                    {'Sec-Fetch-Site': 'cross-site'}, {'Sec-Fetch-Site': 'same-site'}, {'X-Local-Intent': ''},
                    {'Host': 'localhost:18771'}, {'Host': 'rebind.invalid'}, {'X-Forwarded-For': '127.0.0.1'},
                    {'Forwarded': 'host=127.0.0.1:18771'}, {'X-Real-IP': '127.0.0.1'}):
        assert browser.post('/api/local/session', json={}, headers=headers).status_code == 403
    assert client(settings, peer='192.0.2.1').get('/admin').status_code == 403
    assert browser.get('http://192.0.2.1:18771/admin', headers={'host': '127.0.0.1:18771'}).status_code == 403
    session(browser)
    for route in ('/api/admin/settings', '/admin/reset', '/api/admin/session', '/static/admin.html',
                  '/api/admin/samples', '/docs', '/openapi.json', '/static/index.html'):
        assert browser.get(route).status_code == 403
    for route in ('/api/admin/login', '/api/admin/password', '/api/admin/providers/openai/test',
                  '/api/admin/password/reset', '/api/admin/samples'):
        assert browser.post(route, json={}).status_code == 403
    assert browser.get('/api/samples').json() == []
    assert browser.get('/api/templates').status_code == 200
    assert not (tmp_path / 'unused').exists()


def test_session_csrf_origin_expiry_and_restart(tmp_path, monkeypatch):
    settings = LocalSettings(tmp_path / 'personal')
    browser = client(settings)
    session(browser)
    payload = {'api_key': FAKE, 'revision': 'empty'}
    for h in ({'Origin': 'http://127.0.0.1:18772'}, {'Origin': 'null'}, {'Origin': ''},
              {'X-Local-Session': ''}, {'X-CSRF-Token': 'wrong'}, {'Content-Type': 'text/plain'},
              {'Sec-Fetch-Site': 'cross-site'}, {'Host': 'evil.example'}):
        assert browser.put('/api/local/settings', json=payload, headers=h).status_code == 403
        assert browser.post('/api/essay-review', json={}, headers=h).status_code == 403
    other = client(settings)
    assert other.put('/api/local/settings', json=payload, headers=browser.headers).status_code == 403
    session(other)
    assert browser.put('/api/local/settings', json=payload,
                       headers={'X-CSRF-Token': other.headers['X-CSRF-Token']}).status_code == 403
    later = local_site.monotonic() + 601
    monkeypatch.setattr(local_site, 'monotonic', lambda: later)
    assert browser.put('/api/local/settings', json=payload).status_code == 403
    assert not settings.status()['configured']


def test_encrypted_save_read_restart_and_conflict(tmp_path):
    folder = tmp_path / 'personal'
    settings = LocalSettings(folder)
    browser = client(settings)
    session(browser)
    url = '/api/local/settings'
    assert browser.get(url).json() == {'configured': False, 'source': 'local', 'revision': 'empty'}
    response = browser.put(url, json={'api_key': FAKE, 'revision': 'empty'})
    assert response.status_code == 200 and response.json()['configured']
    revision = response.json()['revision']
    assert FAKE not in response.text
    restarted = LocalSettings(folder)
    other = client(restarted)
    session(other)
    assert other.get(url).json() == response.json()
    assert restarted.for_review(revision) == FAKE
    for value in ('', ' ', 'op://not-accepted', {}, None):
        assert other.put(url, json={'api_key': value, 'revision': revision}).status_code == 400
    for bad in ({'api_key': FAKE}, {'api_key': FAKE, 'revision': revision, 'root': True}):
        error = other.put(url, json=bad)
        assert error.status_code == 400 and FAKE not in error.text
    assert other.put(url, json={'api_key': FAKE + 'x', 'revision': 'empty'}).status_code == 409
    assert restarted.for_review(revision) == FAKE
    for path in folder.iterdir():
        assert not path.stat().st_mode & 0o077 and FAKE.encode() not in path.read_bytes()
    (folder / 'openai.key').rename(folder / 'key-unavailable')
    assert other.get(url).status_code == 503
    assert other.put(url, json={'api_key': FAKE + 'x', 'revision': revision}).status_code == 503
    assert not (folder / 'openai.key').exists()


def test_only_explicit_source_and_no_fallback(tmp_path, monkeypatch):
    folder = tmp_path / 'personal'
    saved = LocalSettings(folder)
    revision = saved.save(FAKE, 'empty')['revision']
    alternate = FAKE + 'x'
    injected = LocalSettings(folder, alternate)
    browser = client(injected)
    session(browser)
    state = browser.get('/api/local/settings').json()
    assert state['source'] == '1password' and state['configured']
    assert injected.for_review(state['revision']) == alternate
    assert browser.put('/api/local/settings', json={'api_key': FAKE, 'revision': state['revision']}).status_code == 403
    with pytest.raises(HTTPException, match='設定已變更'):
        injected.for_review(revision)
    with pytest.raises(ValueError):
        LocalSettings(folder, 'op://unresolved')
    assert saved.for_review(revision) == FAKE
    monkeypatch.setenv('OPENAI_API_KEY', FAKE)
    empty = client(LocalSettings(tmp_path / 'separate'))
    session(empty)
    answer = empty.post('/api/essay-review', json={'text': '這是一篇合成稿。', 'level': 'middle'})
    assert answer.status_code == 503


def test_launcher_removes_inherited_secrets(tmp_path, monkeypatch):
    original = dict(os.environ)
    try:
        monkeypatch.setenv('OPENAI_API_KEY', FAKE)
        with pytest.raises(ValueError):
            prepare(tmp_path / 'private', False)
        with pytest.raises(ValueError):
            prepare(tmp_path / 'private', True)
        os.environ.update(OPENAI_API_KEY=FAKE, ADMIN_DATA_DIR=str(tmp_path / 'legacy'),
                          ADMIN_INITIAL_PASSWORD='unused', OCR_ESSAY_PROVIDER='lm-studio')
        settings = prepare(tmp_path / 'private', True)
        assert settings.read()[0] == FAKE and 'OPENAI_API_KEY' not in os.environ
        assert not {'ADMIN_INITIAL_PASSWORD', 'OCR_ESSAY_PROVIDER'}.intersection(os.environ)
        assert Path(os.environ['ADMIN_DATA_DIR']).is_relative_to(tmp_path / 'private')
        assert not (tmp_path / 'legacy').exists() and not (tmp_path / 'private/settings').exists()
    finally:
        os.environ.clear()
        os.environ.update(original)


def test_network_admin_still_requires_login(tmp_path, monkeypatch):
    monkeypatch.delenv('OCR_ADMIN_DISABLED')
    monkeypatch.setenv('ADMIN_INITIAL_PASSWORD', secrets.token_urlsafe(24))
    browser = TestClient(app, base_url=URL, client=('127.0.0.1', 41234))
    assert 'login-panel' in browser.get('/admin').text
    assert browser.get('/api/admin/settings').status_code == 401
    assert browser.post('/api/local/session', json={}, headers=HEADERS).status_code == 404
    monkeypatch.setenv('SITE_ADMIN_ONLY', 'true')
    assert browser.get('/', follow_redirects=False).status_code == 303
    assert browser.post('/api/essay-review', json={}).status_code == 401
