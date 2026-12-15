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
