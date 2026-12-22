"""Persist consent across serverless instances. Never store original text, images or API keys."""
import os
import secrets
import time

from fastapi import HTTPException

from app import accounts, classroom
from app.passwords import fingerprint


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
        self.job = request.headers.get('x-classroom-job','')
        self.step = request.headers.get('x-classroom-step','')

    def issue(self, digest):
        purpose = 'grade-text-paid' if self.path.endswith('prepare-text') else 'read-image-paid'
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        with accounts.connect(single_statement=True) as db:
            db.execute("""WITH expired AS (
                         DELETE FROM grading_tickets WHERE expires<=%s)
                       INSERT INTO grading_tickets VALUES (%s,%s,%s,%s,%s)""",
                       (now, fingerprint(token), self.session, purpose, digest, now+300))
        return token

    def claim(self, token, intent):
        with accounts.connect(single_statement=True) as db:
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
            with accounts.connect() as db:
                classroom.reserve_step(db,self)
                return plan_auth.headers(db,self.member)
        headers = provider_headers(self.member, self.source)
        attempt = (self.member, int(time.time()), self.intent, self.source)
        with accounts.connect(single_statement=True) as db:
            if self.job or self.step:
                classroom.reserve_step(db, self, attempt=attempt)
            else:
                db.execute('INSERT INTO grading_attempts VALUES (%s,%s,%s,%s)', attempt)
        return headers
