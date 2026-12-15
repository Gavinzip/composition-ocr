"""Persist consent across serverless instances. Never store original text, images or API keys."""
from contextlib import closing
import os
import secrets
import time

from fastapi import HTTPException

from app import accounts
from app.passwords import fingerprint

DAILY_LIMIT = 100


def day_start(now):
    return (now + 28800) // 86400 * 86400 - 28800


def used(db, member, now):
    return db.execute('SELECT count(*) FROM grading_attempts WHERE member=%s AND created >= %s',
                      (member, day_start(now))).fetchone()[0]


def provider_headers(member, source):
    # A missing grant must never silently consume the platform balance.
    if not member or source != 'platform':
        raise HTTPException(403, '尚未取得個人訂閱授權。')
    key = os.getenv('OPENAI_API_KEY', '').strip()
    if not key:
        raise HTTPException(503, '平台尚未設定批改服務。')
    return {'Authorization': 'Bearer ' + key}


class CloudUsage:
    def __init__(self, request):
        self.session = fingerprint(request.cookies[accounts.COOKIE])
        self.member = request.state.member_id
        self.source = 'platform' if request.state.member_name=='demo' else 'subscription'
        if request.headers.get('x-usage-source','platform') != self.source:
            raise HTTPException(409,'帳號或額度來源已更換，請重新載入。未送出。')
        if self.source=='subscription' and request.headers.get('x-member-id')!=str(self.member):
            raise HTTPException(409,'個人帳號已更換，請重新載入。未送出。')
        self.path = request.url.path

    def issue(self, digest):
        purpose = 'grade-text-paid' if self.path.endswith('prepare-text') else 'read-image-paid'
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        with closing(accounts.connect()) as db, db:
            db.execute('DELETE FROM grading_tickets WHERE expires<=%s', (now,))
            db.execute('INSERT INTO grading_tickets VALUES (%s,%s,%s,%s,%s)',
                       (fingerprint(token), self.session, purpose, digest, now+300))
        return token

    def claim(self, token, intent):
        with closing(accounts.connect()) as db, db:
            row = db.execute("""DELETE FROM grading_tickets
                WHERE token_hash=%s AND session_hash=%s AND purpose=%s AND expires>%s RETURNING digest""",
                (fingerprint(token), self.session, intent, int(time.time()))).fetchone()
        if not row:
            raise HTTPException(409, '送件確認已失效或已使用，未重送。')
        self.intent = intent
        return bytes(row[0])

    def reserve(self):
        if self.source=='subscription':
            from app import plan_auth
            with closing(accounts.connect()) as db, db:
                return plan_auth.headers(db,self.member)
        headers = provider_headers(self.member, self.source)
        with closing(accounts.connect()) as db, db:
            db.execute('SELECT pg_advisory_xact_lock(%s::bigint)', (self.member,))
            now = int(time.time())
            if used(db,self.member,now) >= DAILY_LIMIT:
                raise HTTPException(429, f'今日 {DAILY_LIMIT} 次平台額度已用完，台北時間午夜重設。')
            db.execute('INSERT INTO grading_attempts VALUES (%s,%s,%s,%s)',
                       (self.member,now,self.intent,self.source))
        return headers
