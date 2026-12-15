"""OAuth transactions, independent plan sessions and explicit disconnection."""
import json
import secrets
import time
from contextlib import closing

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, RedirectResponse

from app import accounts, plan_auth
from app.passwords import fingerprint

router = APIRouter()
BROWSER = '__Host-essay-flow'
START = '/auth/openai'
CALLBACK = START+'/callback'


def redirect(location):
    result = RedirectResponse(location,303,headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer'})
    result.delete_cookie(BROWSER,secure=True,httponly=True,samesite='lax')
    return result


@router.post(START)
def start(request: Request):
    accounts.check_write(request)
    if not plan_auth.enabled():
        raise HTTPException(503,'本站尚未取得 ChatGPT 訂閱授權。')
    if str(request.base_url).rstrip('/') != plan_auth.CALLBACK.removesuffix(CALLBACK):
        raise HTTPException(403,'請由正式網站登入。')
    state,browser,verifier,nonce = [secrets.token_urlsafe(40) for _ in range(4)]
    now = int(time.time())
    pending = plan_auth.cipher().encrypt(json.dumps([verifier,nonce]).encode())
    with closing(accounts.connect()) as db, db:
        db.execute('DELETE FROM plan_signins WHERE expires<=%s',(now,))
        db.execute('INSERT INTO plan_signins VALUES (%s,%s,%s,%s)',
                   (fingerprint(state),fingerprint(browser),pending,now+600))
    response = JSONResponse({'url':plan_auth.authorize_url(state,verifier,nonce)})
    response.set_cookie(BROWSER,browser,max_age=600,secure=True,httponly=True,samesite='lax')
    return response


@router.get(CALLBACK)
def callback(request: Request):
    failed = redirect('/account?plan=failed')
    params = request.query_params
    browser = request.cookies.get(BROWSER)
    if (not plan_auth.enabled() or not browser or len(params.getlist('state'))!=1 or
            str(request.base_url).rstrip('/') != plan_auth.CALLBACK.removesuffix(CALLBACK)):
        return failed
    now = int(time.time())
    with closing(accounts.connect()) as db, db:
        pending = db.execute("""DELETE FROM plan_signins WHERE state_hash=%s AND browser_hash=%s
            AND expires>%s RETURNING pending""",(fingerprint(params['state']),fingerprint(browser),now)).fetchone()
    if not pending or 'error' in params or len(params.getlist('code'))!=1:
        return failed
    import jwt
    try:
        verifier,nonce=json.loads(plan_auth.cipher().decrypt(bytes(pending[0]),ttl=600))
        tokens = plan_auth.exchange(grant_type='authorization_code',code=params['code'],
                                    code_verifier=verifier,redirect_uri=plan_auth.CALLBACK)
        owner = plan_auth.identity(tokens['id_token'],nonce)
        encrypted = plan_auth.seal(tokens,owner)
    except (jwt.PyJWTError,httpx.HTTPError,ValueError,KeyError,TypeError,plan_auth.InvalidToken):
        return failed
    token=secrets.token_urlsafe(32)
    with closing(accounts.connect()) as db, db:
        # One active grant per verified issuer/client/subject. Never attach it to demo.
        db.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s,0))',(owner,))
        db.execute('DELETE FROM member_sessions WHERE expires<=%s',(now,))
        db.execute('DELETE FROM plan_connections p WHERE NOT EXISTS (SELECT 1 FROM member_sessions s WHERE s.member=p.member)')
        row = db.execute('SELECT member FROM plan_connections WHERE identity_hash=%s',(owner,)).fetchone()
        if row:
            uid = row[0]
            db.execute('UPDATE plan_connections SET credentials=%s WHERE member=%s',(encrypted,uid))
        else:
            created = db.execute('INSERT INTO members(name,password) VALUES (%s,%s) ON CONFLICT DO NOTHING RETURNING id',
                             ('plan_'+owner,'!')).fetchone()
            uid = created[0] if created else db.execute('SELECT id FROM members WHERE name=%s',('plan_'+owner,)).fetchone()[0]
            db.execute('INSERT INTO plan_connections VALUES (%s,%s,%s)',(uid,owner,encrypted))
        db.execute('DELETE FROM member_sessions WHERE member=%s OR digest=%s',
                   (uid,fingerprint(request.cookies.get(accounts.COOKIE,''))))
        db.execute('INSERT INTO member_sessions VALUES (%s,%s,%s)',
                   (fingerprint(token),uid,int(time.time())+accounts.LIFETIME))
    result = redirect('/')
    result.set_cookie(accounts.COOKIE,token,max_age=accounts.LIFETIME,secure=True,httponly=True,samesite='lax')
    return result


def disconnect(member):
    with closing(accounts.connect()) as db, db:
        grant=db.execute('DELETE FROM plan_connections WHERE member=%s RETURNING credentials,identity_hash',
                         (member,)).fetchone()
        db.execute('DELETE FROM member_sessions WHERE member=%s',(member,))
    return not grant or plan_auth.revoke(*grant)
