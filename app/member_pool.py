"""Process-local leases for short membership and grading transactions."""
import atexit
from contextlib import contextmanager
import os
import threading

import certifi
from fastapi import HTTPException
from psycopg_pool import ConnectionPool, PoolClosed, PoolTimeout, TooManyRequests

MAX_CONNECTIONS = 8


def initial_connections():
    target = int(os.getenv('ESSAY_POOL_WARM', '0'))
    if not 0 <= target <= MAX_CONNECTIONS:
        raise ValueError('ESSAY_POOL_WARM must be between 0 and 8')
    return target


_lock = threading.Lock()
_pool = None


def _get_pool(url):
    global _pool
    with _lock:
        if _pool is not None and _pool.conninfo != url:
            _pool.close()
            _pool = None
        if _pool is None:
            initial = initial_connections()
            pool = ConnectionPool(
                url, open=True, min_size=initial, max_size=MAX_CONNECTIONS, max_idle=60,
                timeout=8, max_waiting=32, reconnect_timeout=8,
                check=ConnectionPool.check_connection,
                kwargs=dict(sslmode='verify-full', sslrootcert=certifi.where(),
                            prepare_threshold=None, connect_timeout=8),
            )
            # Open schedules the initial connections on worker threads. Let the
            # pool shrink to zero again once the first burst has passed.
            if initial:
                pool.resize(0, MAX_CONNECTIONS)
            _pool = pool
        return _pool


@atexit.register
def shutdown():
    global _pool
    with _lock:
        if _pool is not None:
            _pool.close()
            _pool = None


@contextmanager
def transaction(url, *, single_statement=False):
    try:
        with _get_pool(url).connection() as db:
            if not single_statement:
                yield db
                return
            # A single PostgreSQL statement is already atomic. Do not leave
            # autocommit enabled for the next borrower.
            db.autocommit = True
            try:
                yield db
            finally:
                if not db.closed:
                    db.autocommit = False
    except (PoolTimeout, TooManyRequests, PoolClosed) as exc:
        raise HTTPException(503, '會員資料庫忙碌，請稍後再試。') from exc
