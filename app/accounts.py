"""Member sessions for the network site only. No administrator privileges."""
from contextlib import closing, contextmanager
from pathlib import Path
import os
import secrets
import sqlite3
import time
from fastapi import APIRouter, Request, HTTPException, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from app.passwords import password_hash, verify_password, fingerprint

router = APIRouter()
COOKIE = 'essay_member'
LIFETIME = 8 * 3600


def enabled():
    return (os.getenv('SITE_USER_ACCOUNTS') == 'true'
            and os.getenv('SITE_ADMIN_ONLY', '').lower() != 'true')


@contextmanager
def connect(*, single_statement=False):
    url = os.getenv('ESSAY_DATABASE_URL')
    if url:
        from app.member_pool import transaction
        with transaction(url, single_statement=single_statement) as db:
            yield db
        return
    with closing(_local_database()) as db, db:
        yield db


def _local_database():
    if os.getenv('VERCEL'):
        raise HTTPException(503, '尚未連接會員資料庫。')
    folder = Path(os.getenv('ADMIN_DATA_DIR', 'data'))
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    db = sqlite3.connect(folder / 'members.sqlite3')
    db.executescript("""
    CREATE TABLE IF NOT EXISTS members(
        id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, password TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS member_sessions(
        digest TEXT PRIMARY KEY, member INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS member_requests(ip TEXT, created INTEGER);
    """)
    return db


def query(db, sql, params):
    if not isinstance(db, sqlite3.Connection):
        sql=sql.replace('?', '%s')
    return db.execute(sql,params)


def identify(request):
    token = request.cookies.get(COOKIE)
    if not token:
        return None
    with connect(single_statement=True) as db:
        return query(db, """SELECT id,name FROM members JOIN member_sessions ON member=id
                             WHERE digest=? AND expires>?""",(fingerprint(token),time.time())).fetchone()


class Credentials(BaseModel):
    name: str = Field(pattern=r'^[a-zA-Z0-9_一-龥]{3,24}$')
    password: str = Field(min_length=4,max_length=128)


@router.get('/account')
def account(request: Request):
    if not enabled():
        raise HTTPException(404)
    if getattr(request.app.state,'demo_only',False):
        from fastapi.responses import HTMLResponse
        html=(Path(__file__).resolve().parents[1]/'static/account.html').read_text()
        from app.plan_auth import enabled as plans_enabled
        action = ('<button type="button" id="chatgpt-login">使用 ChatGPT 繼續</button>'
                  '<small>授權後使用個人訂閱，額度不足會停止。</small>' if plans_enabled() else
                  '<small>個人 ChatGPT 訂閱尚未開放。示範帳號使用平台額度。</small>')
        html=html.replace('</main>', '<section class="plan">'+action+'</section></main>')
        return HTMLResponse(html.replace('minlength="10"', 'minlength="4"').replace('至少 10 個字元','請輸入密碼').replace('<button type="button">建立新帳號</button>', ''))
    return FileResponse(Path(__file__).resolve().parents[1]/'static/account.html')


def check_write(request):
    if not enabled():
        raise HTTPException(404)
    if (request.headers.get('origin') != str(request.base_url).rstrip('/')
            or request.headers.get('content-type') != 'application/json'):
        raise HTTPException(403, '請從本站操作。')
    if request.url.scheme!='https' and request.url.hostname not in ('127.0.0.1','localhost','::1'):
        raise HTTPException(403, '請透過 HTTPS 登入。')


@router.post('/api/account/logout')
def logout(request: Request, response: Response):
    check_write(request)
    if getattr(request.app.state,'demo_only',False):
        member = identify(request)
        if member and member[1].startswith('plan_'):
            from app.plan_routes import disconnect
            revoked = disconnect(member[0])
            response.delete_cookie(COOKIE)
            return {'ok':True,'revoked':revoked}
    with connect() as db:
        query(db, 'DELETE FROM member_sessions WHERE digest=?',(fingerprint(request.cookies.get(COOKIE,'')),))
    response.delete_cookie(COOKIE)
    return {'ok':True}


@router.post('/api/account/{action}')
def authenticate(action: str, request: Request, response: Response, body: Credentials | None = None):
    check_write(request)
    if getattr(request.app.state,'demo_only',False):
        if action != 'login' or not body or body.name != 'demo':
            raise HTTPException(403,'目前僅開放示範帳號登入。')
    elif body and len(body.password)<10:
        raise HTTPException(422,'密碼至少 10 個字元。')
    now=int(time.time())
    old=fingerprint(request.cookies.get(COOKIE,''))
    with connect() as db:
        if action not in ('register','login') or body is None:
            raise HTTPException(400,'請輸入帳號及密碼。')
        ip=fingerprint(request.client.host)
        query(db, 'DELETE FROM member_requests WHERE created<?',(now-300,))
        if query(db, 'SELECT COUNT(*) FROM member_requests WHERE ip=?',(ip,)).fetchone()[0]>=20:
            raise HTTPException(429,'嘗試次數過多，請稍後再試。')
        query(db, 'INSERT INTO member_requests VALUES (?,?)',(ip,now))
        db.commit()
        if action=='register':
            registered=query(db, 'INSERT INTO members(name,password) VALUES (?,?) ON CONFLICT DO NOTHING RETURNING id',
                             (body.name,password_hash(body.password))).fetchone()
            if not registered:
                raise HTTPException(409,'請換一個帳號名稱。')
            uid=registered[0]
        else:
            row=query(db, 'SELECT id,password FROM members WHERE lower(name)=lower(?)',(body.name,)).fetchone()
            if not row or not verify_password(body.password,row[1]):
                raise HTTPException(401,'帳號或密碼不正確。')
            uid=row[0]
        token=secrets.token_urlsafe(32)
        query(db, 'DELETE FROM member_sessions WHERE expires<=? OR digest=?',(now,old))
        query(db, 'INSERT INTO member_sessions VALUES (?,?,?)',(fingerprint(token),uid,now+LIFETIME))
        response.set_cookie(COOKIE,token,max_age=LIFETIME,httponly=True,samesite='strict',
                            secure=request.url.scheme=='https')
        return {'ok':True}
