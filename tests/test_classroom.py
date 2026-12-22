"""Queue metadata contracts and fail-closed guards. No API keys needed."""
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4
import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from app import classroom, delivery


def test_classroom_assets():
    assert '!app/classroom.py' in (Path(__file__).parents[1]/'.vercelignore').read_text().splitlines()
    assert any(b'/api/classroom/' in data for data in delivery.bundles().values())


def test_metadata_only():
    for extra in ({'body':'no'}, {'name':'no'}, {'pages':[True,2]}, {'pages':[1]}, {'pages':[0,1]}):
        with pytest.raises(ValidationError):
            classroom.Batch.model_validate({'batch':uuid4(), 'pages':[1,2], **extra})


def test_disabled_and_oversized_rejected_before_database(monkeypatch):
    request=SimpleNamespace(state=SimpleNamespace(cloud_usage=SimpleNamespace(session='test')))
    data=classroom.Batch(batch=uuid4(),pages=[50,1])
    monkeypatch.delenv('CLASSROOM_QUEUE',raising=False)
    with pytest.raises(HTTPException) as e:
        classroom.start(request,data)
    assert e.value.status_code==404
    monkeypatch.setenv('CLASSROOM_QUEUE','1')
    with pytest.raises(HTTPException) as e:
        classroom.start(request,data)
    assert e.value.status_code==422


def test_jobs_cannot_mix_grading_and_read_intents(monkeypatch):
    monkeypatch.setenv('CLASSROOM_QUEUE','1')
    for s,op in [('corrections','read-image-paid'),('0','grade-text-paid'),('','read-image-paid'),
                 ('50','read-image-paid'),('-1','read-image-paid'),('combined','grade-text-paid')]:
        with pytest.raises(HTTPException) as exc:
            classroom.reserve_step(None,SimpleNamespace(job=str(uuid4()),step=s,intent=op))
        assert exc.value.status_code==409


def test_queue_and_regular_share_capacity(monkeypatch):
    from app import essay_review as review
    from contextlib import ExitStack
    monkeypatch.setenv('CLASSROOM_QUEUE','1')
    monkeypatch.setattr(classroom,'PARALLEL',4)
    monkeypatch.setattr(classroom,'RPM',24)
    monkeypatch.setattr(review,'attempts_by_client',{})
    usage=SimpleNamespace(job='queued',source='platform')
    req=SimpleNamespace(state=SimpleNamespace(cloud_usage=usage),client=None)
    with ExitStack() as stack:
        for _ in range(4):
            stack.enter_context(review.review_slot(req))
        for job in ('queued',''):
            usage.job=job
            with pytest.raises(HTTPException) as exc:
                stack.enter_context(review.review_slot(req))
            assert exc.value.status_code==429
    assert review.active_requests==0
    usage.job='queued'
    for _ in range(20):
        with review.review_slot(req):
            pass
    with pytest.raises(HTTPException) as exc:
        with review.review_slot(req):
            pass
    assert exc.value.status_code==429
    assert classroom.policy(SimpleNamespace(source='subscription'))==(2,8)


def test_invalid_limits_rejected(monkeypatch):
    for value in ('-1','0','17','x'):
        monkeypatch.setenv('CLASSROOM_PARALLEL', value)
        with pytest.raises(ValueError):
            classroom.bounded_setting('CLASSROOM_PARALLEL',2,16,4)


def test_queue_policy_defaults_and_overrides(monkeypatch):
    for key,minimum,maximum,default in [('CLASSROOM_PARALLEL',2,16,16),('CLASSROOM_RPM',8,60,60),('CLASSROOM_INITIAL',1,8,8)]:
        monkeypatch.delenv(key,raising=False)
        assert classroom.bounded_setting(key,minimum,maximum,default)==default
        monkeypatch.setenv(key,str(minimum))
        assert classroom.bounded_setting(key,minimum,maximum,default)==minimum


def test_initial_allocation_does_not_overfill_after_first(monkeypatch):
    demo=SimpleNamespace(source='platform')
    plan=SimpleNamespace(source='subscription')
    monkeypatch.setattr(classroom,'INITIAL',8)
    assert classroom.issue_count(demo)==8
    assert [classroom.issue_count(demo,n) for n in (0,1,7)]==[1,1,1]
    assert classroom.issue_count(plan)==1 and classroom.issue_count(plan,0)==2
    monkeypatch.setattr(classroom,'INITIAL',1)
    assert classroom.issue_count(demo)==1 and classroom.issue_count(demo,0)==2
    assert classroom.issue_count(demo,2)==1


def test_16_slots_do_not_override_server_budget(monkeypatch):
    from app import essay_review as review
    from contextlib import ExitStack
    monkeypatch.setenv('CLASSROOM_QUEUE','1')
    monkeypatch.setattr(classroom,'PARALLEL',16)
    monkeypatch.setattr(classroom,'RPM',60)
    monkeypatch.setattr(review,'attempts_by_client',{})
    req=SimpleNamespace(state=SimpleNamespace(cloud_usage=SimpleNamespace(job='queued',source='platform')),client=None)
    with ExitStack() as stack:
        for _ in range(16):
            stack.enter_context(review.review_slot(req))
        with pytest.raises(HTTPException) as exc:
            stack.enter_context(review.review_slot(req))
        assert exc.value.status_code==429
    assert review.active_requests==0


def test_clock_skew_waits_before_dispatch_and_rechecks(monkeypatch):
    from app import essay_review as review
    monkeypatch.setenv('CLASSROOM_QUEUE','1')
    monkeypatch.setattr(classroom,'RPM',24)
    now=[59.0]
    monkeypatch.setattr(review,'monotonic',lambda: now[0])
    starts={'unknown':[0.0,0.5]+[10.0]*22}
    monkeypatch.setattr(review,'attempts_by_client',starts)
    delays=[]
    def wait(seconds):
        assert not review.attempts_lock.locked()
        assert review.active_requests==0
        delays.append(seconds)
        now[0]+=seconds
    monkeypatch.setattr(review,'sleep',wait)
    usage=SimpleNamespace(job='queued',source='platform')
    req=SimpleNamespace(state=SimpleNamespace(cloud_usage=usage),client=None)
    for _ in range(2):
        with review.review_slot(req):
            assert review.active_requests==1
            assert len(starts['unknown'])==24
    assert delays==[1.0,0.5]
    usage.job=''
    with pytest.raises(HTTPException) as exc:
        with review.review_slot(req):
            pass
    assert exc.value.status_code==429 and len(delays)==2
