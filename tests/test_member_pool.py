from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sqlite3
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import accounts, member_pool, site_access


def test_pool_is_lazy_bounded_and_shared(monkeypatch):
    monkeypatch.delenv("ESSAY_POOL_WARM", raising=False)
    assert '!app/member_pool.py' in Path('.vercelignore').read_text().splitlines()
    try:
        with ThreadPoolExecutor(max_workers=12) as executor:
            pools = list(executor.map(member_pool._get_pool, ['dbname=test'] * 20))
        pool = pools[0]
        assert all(item is pool for item in pools)
        assert pool.min_size == 0 and pool.max_size == 8
        assert pool.get_stats()['pool_size'] == 0
        assert pool.kwargs['sslmode'] == 'verify-full'
        assert member_pool._get_pool('dbname=other') is not pool
        assert pool.closed
    finally:
        member_pool.shutdown()


@pytest.mark.parametrize('busy', [member_pool.PoolTimeout, member_pool.TooManyRequests, member_pool.PoolClosed])
def test_busy_pool_during_member_lookup_returns_503(monkeypatch, busy):
    monkeypatch.setenv('SITE_USER_ACCOUNTS', 'true')
    monkeypatch.setenv('SITE_ADMIN_ONLY', 'false')
    monkeypatch.setenv('ESSAY_DATABASE_URL', 'dbname=test')
    def unavailable(url):
        raise busy('private diagnostic')
    monkeypatch.setattr(member_pool, '_get_pool', unavailable)
    app = FastAPI()
    app.middleware('http')(site_access.gate)
    with TestClient(app) as client:
        client.cookies.set(accounts.COOKIE, 'test')
        response = client.get('/api/usage')
        assert response.status_code == 503
        assert response.headers['cache-control'] == 'no-store'
        assert 'private' not in response.text


def test_local_sqlite_rolls_back_and_closes(monkeypatch, tmp_path):
    monkeypatch.delenv('ESSAY_DATABASE_URL', raising=False)
    monkeypatch.delenv('VERCEL', raising=False)
    monkeypatch.setenv('ADMIN_DATA_DIR', str(tmp_path))
    with pytest.raises(ValueError):
        with accounts.connect() as db:
            db.execute("INSERT INTO members(name,password) VALUES('test','unused')")
            raise ValueError()
    with pytest.raises(sqlite3.ProgrammingError):
        db.execute('SELECT 1')
    with accounts.connect() as db:
        assert db.execute('SELECT count(*) FROM members').fetchone()[0] == 0


@pytest.mark.parametrize('setting', ['-1', '9', 'invalid'])
def test_invalid_warm_pool_rejected(monkeypatch, setting):
    monkeypatch.setenv('ESSAY_POOL_WARM', setting)
    with pytest.raises(ValueError):
        member_pool.initial_connections()


def test_prewarms_once_and_allows_idle_shrink(monkeypatch):
    calls = []
    class Pool:
        def __init__(self, url, **kwargs):
            self.conninfo = url
            calls.append((kwargs['min_size'], kwargs['max_size']))
        def resize(self, low, high):
            calls.append((low, high))
        def close(self):
            pass
        check_connection = None
    monkeypatch.setenv('ESSAY_POOL_WARM', '8')
    monkeypatch.setattr(member_pool, 'ConnectionPool', Pool)
    try:
        assert member_pool._get_pool('test') is member_pool._get_pool('test')
        assert calls == [(8, 8), (0, 8)]
    finally:
        member_pool.shutdown()


def test_single_statement_mode_does_not_leak(monkeypatch):
    from contextlib import nullcontext
    from types import SimpleNamespace
    db = SimpleNamespace(autocommit=False, closed=False)
    pool = SimpleNamespace(connection=lambda: nullcontext(db))
    monkeypatch.setattr(member_pool, '_get_pool', lambda url: pool)
    with pytest.raises(ValueError):
        with member_pool.transaction('test', single_statement=True) as connection:
            assert connection.autocommit
            raise ValueError()
    with member_pool.transaction('test') as connection:
        assert not connection.autocommit
