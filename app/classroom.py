"""Session-bound pull queue. The tab holds papers and renders each completed job.

Only indexes, leases and one-shot operation names cross the queue boundary.
An expired lease is never replayed: a provider may already have billed it.
"""
import os
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from app import accounts

router = APIRouter(prefix='/api/classroom')
AFTER_FIRST = 2  # Legacy first-essay policy, independent of model slots.


def bounded_setting(name, minimum, maximum, default):
    value = int(os.getenv(name, str(default)))
    if value < minimum or value > maximum:
        raise ValueError(f'{name} must be between {minimum} and {maximum}')
    return value


# Read once per deployment. Keep subscription traffic on the original policy.
PARALLEL = bounded_setting('CLASSROOM_PARALLEL', 2, 16, 16)
RPM = bounded_setting('CLASSROOM_RPM', 8, 60, 60)
INITIAL = bounded_setting('CLASSROOM_INITIAL', 1, 8, 8)


def policy(usage):
    if enabled() and usage.source == 'platform':
        return PARALLEL, RPM
    return 2, 8


def issue_count(usage, completed=None):
    initial = INITIAL if usage.source == 'platform' else 1
    if completed is None:
        return initial
    return AFTER_FIRST if initial == 1 and completed == 0 else 1


def enabled():
    return os.getenv('CLASSROOM_QUEUE') == '1'


class Batch(BaseModel):
    model_config = ConfigDict(extra='forbid')
    batch: UUID
    pages: list[Annotated[int, Field(strict=True, ge=1, le=50)]] = Field(min_length=2, max_length=50)


class Receipt(BaseModel):
    model_config = ConfigDict(extra='forbid')
    batch: UUID
    job: UUID
    state: Literal['done', 'failed']


def owner(request):
    if not enabled():
        raise HTTPException(404, '佇列未啟用。')
    return request.state.cloud_usage.session


def take(db, session, batch, count):
    rows = db.execute("""
        UPDATE classroom_jobs SET state='running', started_at=now(),
          lease_until=now()+interval '8 minutes'
        WHERE id IN (SELECT id FROM classroom_jobs
          WHERE session_hash=%s AND batch=%s AND state='waiting'
          ORDER BY ordinal LIMIT %s FOR UPDATE SKIP LOCKED)
        RETURNING id,ordinal""", (session, batch, count)).fetchall()
    return [{'job':str(uid),'index':index} for uid,index in sorted(rows, key=lambda row:row[1])]


@router.post('/start')
def start(request: Request, data: Batch):
    session = owner(request)
    if sum(data.pages) > 50:
        raise HTTPException(422, '每批最多 50 頁。')
    with accounts.connect() as db:
        db.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))', (session,))
        db.execute("DELETE FROM classroom_jobs WHERE created_at < now()-interval '8 hours'")
        if db.execute("""SELECT 1 FROM classroom_jobs WHERE session_hash=%s
            AND (batch=%s OR (state='running' AND lease_until>now())) LIMIT 1""",
                      (session, data.batch)).fetchone():
            raise HTTPException(409, '這個分頁或另一個分頁已有送件紀錄，未重送。')
        db.execute("""UPDATE classroom_jobs SET state='failed',finished_at=now()
            WHERE session_hash=%s AND state IN ('waiting','running')""", (session,))
        db.execute("""INSERT INTO classroom_jobs (session_hash,batch,ordinal,pages)
            SELECT %s,%s,n-1,p FROM unnest(%s::smallint[]) WITH ORDINALITY AS x(p,n)""",
                   (session, data.batch, data.pages))
        usage = request.state.cloud_usage
        parallel, rpm = policy(usage)
        jobs = take(db, session, data.batch, issue_count(usage))
        return {'jobs':jobs, 'parallel':parallel, 'rpm':rpm}


@router.post('/advance')
def advance(request: Request, receipt: Receipt):
    session = owner(request)
    with accounts.connect() as db:
        row = db.execute("""UPDATE classroom_jobs SET state=%s,finished_at=now(),lease_until=NULL
            WHERE id=%s AND session_hash=%s AND batch=%s AND state='running' AND lease_until>now()
              AND (%s='failed' OR cardinality(steps)=pages+2) RETURNING ordinal""",
            (receipt.state,receipt.job,session,receipt.batch,receipt.state)).fetchone()
        if not row:
            raise HTTPException(409,'工作未完成、已結束或已過期。未重送。')
        count = issue_count(request.state.cloud_usage, row[0])
        return {'jobs':take(db, session, receipt.batch, count)}


def reserve_step(db, usage, *, attempt=None):
    """Part of the same transaction as billing. A duplicate cannot consume quota."""
    if not usage.job and not usage.step:
        return
    try:
        job = UUID(usage.job)
    except ValueError:
        raise HTTPException(409,'工作編號不符。') from None
    step = usage.step
    reading = usage.intent == 'read-image-paid'
    if not enabled() or (reading and step not in {str(i) for i in range(50)}) or (
            not reading and step not in ('corrections','coaching')):
        raise HTTPException(409,'佇列步驟不符。')
    sql = """UPDATE classroom_jobs SET steps=array_append(steps,%s),
          lease_until=now()+interval '8 minutes'
        WHERE id=%s AND session_hash=%s AND state='running' AND lease_until>now()
          AND NOT (%s=ANY(steps)) AND pages>%s
          AND (%s OR cardinality(steps)>=pages) RETURNING id"""
    params = (step, job, usage.session, step, int(step) if reading else -1, reading)
    if attempt is not None:
        # Only a successfully claimed step can create a billing row.
        sql = f"""WITH claimed AS ({sql})
            INSERT INTO grading_attempts (member, created, purpose, source)
            SELECT %s, %s, %s, %s FROM claimed RETURNING 1"""
        params += attempt
    row = db.execute(sql, params).fetchone()
    if not row:
        raise HTTPException(409,'工作已過期、順序不符或步驟重複，未送出。')
