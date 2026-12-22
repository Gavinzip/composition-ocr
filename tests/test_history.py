"""History defaults and boundaries, without access to a production database."""
import json
import secrets
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.history import Snapshot
from app.main import app
from app.site_pages import templates


def test_private_history_requires_opt_in_and_postgres(tmp_path, monkeypatch):
    monkeypatch.delenv('ESSAY_DATABASE_URL', raising=False)
    monkeypatch.delenv('ESSAY_HISTORY_ENABLED', raising=False)
    monkeypatch.setenv('SITE_USER_ACCOUNTS', 'true')
    monkeypatch.setenv('SITE_ADMIN_ONLY', 'false')
    monkeypatch.setenv('ADMIN_DATA_DIR', str(tmp_path))
    origin = 'https://testserver'
    client = TestClient(app, base_url=origin, headers={'Origin': origin})
    assert client.get('/api/history').status_code == 401
    user = {'name': 'Reader', 'password': secrets.token_urlsafe(22)}
    assert client.post('/api/account/register', json=user).status_code == 200
    for enabled in ('false', 'true'):
        monkeypatch.setenv('ESSAY_HISTORY_ENABLED', enabled)
        assert 'data-history="enabled"' not in client.get('/').text
        assert client.get('/api/history').status_code == 403
        assert client.put(f'/api/history/{uuid4()}', json={}).status_code == 403


def test_snapshot_rejects_extra_data_and_invalid_pages():
    template = templates()[0]
    page = dict(template=template['id'], number=1, total=2,
                cells=[['', False, False]] * (template['columns'] * template['rows']),
                review=dict(original_text='', level='primary56', mode='luna_text', marks=[],
                            suggestions=[], comments=[], focus=[], idioms=[], improvements=[]))
    def validate(pages, **extra):
        return Snapshot.model_validate_json(json.dumps(dict(title='作文', pages=pages, **extra)))

    assert validate([page, dict(page, number=2)]).pages[1].number == 2
    for key in ['original', 'filename', 'seat_number']:
        with pytest.raises(ValidationError):
            validate([page], **{key: 'private'})
    for invalid in ([page, page], [dict(page, cells=[])], [dict(page, template='invalid')],
                    [dict(page, review=dict(page['review'], instructions='private'))],
                    [dict(page, review=dict(page['review'], marks=[dict(image='private')]))]):
        with pytest.raises(ValidationError):
            validate(invalid)
