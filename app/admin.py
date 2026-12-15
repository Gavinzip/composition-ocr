"""Single administrator, durable encrypted provider settings, and revocable sessions."""
from typing import Literal
from app.services import openai_response
import hashlib
import hmac
import os
import secrets
import sqlite3
import threading
import time
import httpx
from pathlib import Path
from urllib.parse import urlsplit

from cryptography.fernet import Fernet
from fastapi import APIRouter, HTTPException, Request, Response, File, Form, UploadFile
from pydantic import BaseModel, Field

router = APIRouter(prefix='/api/admin')
_lock = threading.Lock()
COOKIE = 'composition_admin'


from app.passwords import password_hash, verify_password, fingerprint


def store():
    if os.environ.get('OCR_ADMIN_DISABLED') == '1':
        raise HTTPException(503, '本機工作台不使用管理資料庫。')
    directory = Path(os.environ.get('ADMIN_DATA_DIR', 'data')).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    with _lock:
        db = sqlite3.connect(directory/'admin.sqlite3', timeout=10)
        db.row_factory = sqlite3.Row
        db.executescript('''
            CREATE TABLE IF NOT EXISTS administrator (id INTEGER PRIMARY KEY CHECK(id=1), password TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, csrf TEXT NOT NULL, expires REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS settings (provider TEXT PRIMARY KEY, model TEXT NOT NULL, secret BLOB);
            CREATE TABLE IF NOT EXISTS attempts (address TEXT, created REAL);
            CREATE TABLE IF NOT EXISTS password_resets (token TEXT PRIMARY KEY, expires REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS recovery_attempts (created REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS api_checks (provider TEXT PRIMARY KEY, status TEXT, message TEXT, checked_at REAL, http_status INTEGER, signature TEXT);
        ''')
        if 'password_pending' not in {row[1] for row in db.execute('PRAGMA table_info(administrator)')}:
            db.execute('ALTER TABLE administrator ADD COLUMN password_pending INTEGER NOT NULL DEFAULT 0')
        if not db.execute('SELECT 1 FROM administrator').fetchone():
            initial = os.environ.get('ADMIN_INITIAL_PASSWORD')
            pending = not initial and os.environ.get('ADMIN_ALLOW_EMPTY_INITIAL_PASSWORD') == 'true'
            if not initial and not pending:
                db.close()
                raise HTTPException(503, '管理後台尚未初始化，請設定管理者初始密碼')
            db.execute('INSERT INTO administrator (id,password,password_pending) VALUES (1,?,?)', (password_hash(initial or ''), int(pending)))
        key_path = directory/'encryption.key'
        if not key_path.exists():
            with key_path.open('xb') as file:
                file.write(Fernet.generate_key())
            key_path.chmod(0o600)
        db.execute("INSERT OR IGNORE INTO settings VALUES ('openrouter','qwen/qwen-plus',NULL)")
        db.execute("INSERT OR IGNORE INTO settings VALUES ('deepseek','deepseek-chat',NULL)")
        db.execute("INSERT OR IGNORE INTO settings VALUES ('openai',?,NULL)", (openai_response.GRADER,))
        db.execute("UPDATE settings SET model=? WHERE provider='openai' AND model=?",
                   (openai_response.GRADER,openai_response.MODEL))
        db.commit()
    return db, Fernet(key_path.read_bytes())


def config_signature(row):
    return hashlib.sha256(row['model'].encode() + (row['secret'] or b'')).hexdigest()


def check_state(db, row):
    if not row['secret']:
        return {'status':'not_configured','message':'尚未設定金鑰','checked_at':None}
    check = db.execute('SELECT * FROM api_checks WHERE provider=?', (row['provider'],)).fetchone()
    if not check or check['signature'] != config_signature(row):
        return {'status':'untested','message':'金鑰已設定，尚未測試 API','checked_at':None}
    if check['status']=='checking' and time.time()-check['checked_at']>90:
        return {'status':'connection_error','message':'上次測試未完成，請重新測試','checked_at':check['checked_at']}
    return {name:check[name] for name in ['status','message','checked_at','http_status']}


def same_origin(request):
    origin = request.headers.get('origin')
    if origin and urlsplit(origin).netloc != request.headers.get('host'):
        raise HTTPException(403, '來源驗證失敗')


def authorize(request, db, write=False):
    enforce_initial_local_access(request, db)
    session = db.execute('SELECT * FROM sessions WHERE token=? AND expires>?',
                         (fingerprint(request.cookies.get(COOKIE, '')), time.time())).fetchone()
    if not session:
        raise HTTPException(401, '請先登入管理後台')
    if write:
        same_origin(request)
        if not hmac.compare_digest(session['csrf'], request.headers.get('x-csrf-token', '')):
            raise HTTPException(403, '請重新登入後再操作')
    return session


def enforce_initial_local_access(request, db):
    pending = db.execute('SELECT password_pending FROM administrator WHERE id=1').fetchone()[0]
    if pending and (os.environ.get('ADMIN_ALLOW_EMPTY_INITIAL_PASSWORD') != 'true' or
                    not request.client or request.client.host not in ('127.0.0.1', '::1')):
        raise HTTPException(403, '首次空白密碼登入僅限本機，請先在本機設定管理密碼')
    return bool(pending)


class Login(BaseModel):
    username: str = Field(max_length=100)
    password: str = Field(max_length=512)


class PasswordChange(BaseModel):
    current_password: str = Field(max_length=512)
    new_password: str = Field(min_length=8, max_length=512)


class Provider(BaseModel):
    model: str = Field(min_length=1, max_length=100)
    api_key: str = Field(default='', max_length=4096)
    remove_key: bool = False


class Settings(BaseModel):
    openrouter: Provider
    deepseek: Provider
    openai: Provider | None = None


class PerformancePreference(BaseModel):
    profile: Literal['auto', 'standard', 'high']


def performance_state(request):
    from app.services.local_performance import saved_profile, supported
    enabled = supported()
    return {'supported': enabled,
            'profile': saved_profile(os.environ.get('ADMIN_DATA_DIR', 'data')) or 'auto',
            'current': getattr(request.app.state, 'desktop_performance', None)}


@router.get('/performance')
def performance(request: Request, response: Response):
    db, _ = store()
    try:
        authorize(request, db)
        response.headers['Cache-Control'] = 'no-store'
        return performance_state(request)
    finally:
        db.close()


@router.put('/performance')
def save_performance(body: PerformancePreference, request: Request):
    from app.services.local_performance import supported
    db, _ = store()
    try:
        authorize(request, db, True)
        if not supported():
            raise HTTPException(400, '此設定僅適用 Windows 本機版')
        db.execute('CREATE TABLE IF NOT EXISTS local_preferences (name TEXT PRIMARY KEY, value TEXT NOT NULL)')
        db.execute("INSERT INTO local_preferences VALUES ('performance_profile',?) ON CONFLICT(name) DO UPDATE SET value=excluded.value", (body.profile,))
        db.commit()
        return performance_state(request)
    finally:
        db.close()


@router.get('/samples')
def managed_samples(request: Request, response: Response):
    from app.services.sample_library import list_samples
    db, _ = store()
    try:
        authorize(request, db)
        response.headers['Cache-Control'] = 'no-store'
        return list_samples()
    finally:
        db.close()


@router.put('/samples/{slot}')
def upload_sample(slot: str, request: Request, file: UploadFile = File(...),
                  title: str = Form(...), title_column: int = Form(0)):
    from app.services.sample_library import save_sample, SLOTS
    db, _ = store()
    try:
        authorize(request, db, True)
        if slot not in SLOTS:
            raise HTTPException(404, '未知範例欄位')
        limit = (50 if SLOTS[slot][1] else 15) * 1024 * 1024
        data = file.file.read(limit + 1)
        if len(data) > limit:
            raise HTTPException(413, '範例檔案過大')
        try:
            return save_sample(slot, data, file.filename or '', title, title_column)
        except (ValueError, OverflowError) as exc:
            raise HTTPException(400, str(exc)) from exc
    finally:
        db.close()


@router.delete('/samples/{slot}')
def restore_builtin_sample(slot: str, request: Request):
    from app.services.sample_library import restore_sample
    db, _ = store()
    try:
        authorize(request, db, True)
        try:
            restore_sample(slot)
        except ValueError as exc:
            raise HTTPException(404, str(exc)) from exc
        return {'ok': True}
    finally:
        db.close()


@router.post('/login')
def login(body: Login, request: Request, response: Response):
    same_origin(request)
    db, _ = store()
    try:
        pending = enforce_initial_local_access(request, db)
        address = request.client.host if request.client else 'unknown'
        now = time.time()
        db.execute('DELETE FROM attempts WHERE created<?', (now-300,))
        if db.execute('SELECT COUNT(*) FROM attempts WHERE address=?', (address,)).fetchone()[0] >= 5:
            raise HTTPException(429, '登入嘗試過多，請於五分鐘後重試')
        db.execute('INSERT INTO attempts VALUES (?,?)', (address, now)); db.commit()
        encoded = db.execute('SELECT password FROM administrator WHERE id=1').fetchone()[0]
        password_ok = verify_password(body.password, encoded)
        if body.username != 'root' or not password_ok:
            raise HTTPException(401, '帳號或密碼不正確')
        token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        db.execute('DELETE FROM sessions WHERE expires<?', (now,))
        db.execute('DELETE FROM attempts WHERE address=?', (address,))
        db.execute('INSERT INTO sessions VALUES (?,?,?)', (fingerprint(token), csrf, now+8*3600)); db.commit()
        response.delete_cookie(COOKIE, path='/api/admin')
        response.set_cookie(COOKIE, token, httponly=True, secure=os.environ.get('ADMIN_COOKIE_SECURE','true')=='true',
                            samesite='strict', max_age=8*3600, path='/')
        response.headers['Cache-Control'] = 'no-store'
        return {'username':'root', 'csrf_token':csrf, 'password_required':pending}
    finally:
        db.close()


@router.get('/session')
def session(request: Request, response: Response):
    db, _ = store()
    try:
        value = authorize(request, db)
        response.headers['Cache-Control'] = 'no-store'
        return {'username':'root', 'csrf_token':value['csrf'], 'password_required':enforce_initial_local_access(request, db)}
    finally:
        db.close()


@router.post('/logout')
def logout(request: Request, response: Response):
    db, _ = store()
    try:
        authorize(request, db, True)
        db.execute('DELETE FROM sessions WHERE token=?',(fingerprint(request.cookies[COOKIE]),)); db.commit()
        response.delete_cookie(COOKIE, path='/')
        return {'ok':True}
    finally:
        db.close()


@router.post('/password')
def change_password(body: PasswordChange, request: Request, response: Response):
    db, _ = store()
    try:
        authorize(request, db, True)
        encoded = db.execute('SELECT password FROM administrator WHERE id=1').fetchone()[0]
        if not verify_password(body.current_password, encoded):
            raise HTTPException(400, '目前密碼不正確')
        db.execute('UPDATE administrator SET password=?, password_pending=0 WHERE id=1', (password_hash(body.new_password),))
        db.execute('DELETE FROM password_resets')
        db.execute('DELETE FROM sessions'); db.commit()
        response.delete_cookie(COOKIE, path='/')
        return {'ok':True}
    finally:
        db.close()


@router.get('/settings')
def settings(request: Request, response: Response):
    db, _ = store()
    try:
        authorize(request, db)
        response.headers['Cache-Control'] = 'no-store'
        return {row['provider']:{'model':row['model'], 'key_configured':bool(row['secret']), 'api_check':check_state(db,row)}
                for row in db.execute('SELECT * FROM settings')}
    finally:
        db.close()


PROVIDER_URLS = {
    'openrouter':'https://openrouter.ai/api/v1/chat/completions',
    'deepseek':'https://api.deepseek.com/chat/completions',
    'openai':openai_response.URL,
}


def probe_provider(provider, model, key):
    """Small real text request; never forwards a student's image or upstream error body."""
    try:
        if provider == 'openai':
            response = openai_response.send(model, {'Authorization': 'Bearer '+key}, 'Reply only OK.',
                                            max_output_tokens=32, timeout=40)
        else:
            with httpx.Client(timeout=httpx.Timeout(40,connect=5), follow_redirects=False) as client:
                response=client.post(PROVIDER_URLS[provider], headers={'Authorization':'Bearer '+key},
                    json={'model':model,'messages':[{'role':'user','content':'Reply only OK.'}],
                          'max_tokens':16,'stream':False})
    except httpx.TimeoutException:
        return 'timeout','連線逾時，請稍後重試',None
    except (httpx.HTTPError, ValueError):
        return 'connection_error','無法連線至 API 服務，請稍後重試',None
    code=response.status_code
    errors={401:('invalid_key','金鑰無效或已失效'),402:('insufficient_credit','額度不足或已達金鑰預算上限'),
            403:('permission_denied','權限不足，請檢查金鑰及模型存取權限'),
            404:('model_unavailable','模型不存在或目前不可用，請檢查模型名稱'),
            429:('rate_limited','請求受限，請稍後重試')}
    if code in errors:
        status,message=errors[code];return status,message,code
    if code>=500:
        return 'provider_error','API 服務暫時無法處理請求',code
    if code!=200:
        return 'request_error','API 拒絕測試請求，請檢查模型設定（HTTP '+str(code)+'）',code
    try:
        body=response.json()
        # Some providers report errors in a successful HTTP response.
        if isinstance(body.get('error'),dict):
            error_code=body['error'].get('code')
            if error_code in errors:
                status,message=errors[error_code];return status,message,error_code
            return 'provider_error','API 回傳服務錯誤，請稍後重試',code
        if provider == 'openai':
            text = openai_response.output_text(body)
        else:
            message=body['choices'][0]['message']
            text = message.get('content') or message.get('reasoning_content')
        if not text:
            return 'response_error','API 未回傳可用文字，請重新測試或檢查模型',code
    except (ValueError,KeyError,IndexError,TypeError,AttributeError):
        return 'response_error','API 回應格式不符，請檢查模型設定',code
    return 'available','API 可用：此模型文字呼叫成功；未驗證圖片辨識能力',code


@router.post('/providers/{provider}/test')
def test_provider(provider: str, request: Request, response: Response):
    if provider not in PROVIDER_URLS:
        raise HTTPException(404,'未知 AI 服務')
    db,cipher=store()
    try:
        authorize(request,db,True)
        # Serialize the claim, so concurrent clicks do not create duplicate paid requests.
        db.execute('BEGIN IMMEDIATE')
        row=db.execute('SELECT * FROM settings WHERE provider=?',(provider,)).fetchone()
        if not row['secret']:
            return {'status':'not_configured','message':'請先儲存 API 金鑰','checked_at':None}
        last=db.execute('SELECT checked_at FROM api_checks WHERE provider=?',(provider,)).fetchone()
        if last and time.time()-last[0]<30:
            raise HTTPException(429,'請等待 30 秒後再測試此服務')
        key=cipher.decrypt(row['secret']).decode()
        model=row['model'];signature=config_signature(row)
        db.execute('INSERT OR REPLACE INTO api_checks VALUES (?,?,?,?,?,?)',
                   (provider,'checking','正在測試 API……',time.time(),None,signature));db.commit()
    finally:
        db.close()
    status,message,http_status=probe_provider(provider,model,key)
    checked_at=time.time()
    db,_=store()
    try:
        db.execute('INSERT OR REPLACE INTO api_checks VALUES (?,?,?,?,?,?)',
                   (provider,status,message,checked_at,http_status,signature));db.commit()
        response.headers['Cache-Control']='no-store'
        current=db.execute('SELECT * FROM settings WHERE provider=?',(provider,)).fetchone()
        return check_state(db,current)
    finally:
        db.close()


@router.put('/settings')
def update_settings(body: Settings, request: Request):
    db, cipher = store()
    try:
        authorize(request, db, True)
        for name, provider in [('openrouter',body.openrouter),('deepseek',body.deepseek),('openai',body.openai)]:
            if provider is None:
                continue
            if name == 'openai' and provider.model != openai_response.GRADER:
                raise HTTPException(400, '作文批改模型為 Terra Low')
            if not provider.model.strip() or any(ch.isspace() for ch in provider.model):
                raise HTTPException(400, '模型名稱不可包含空白')
            if provider.remove_key and provider.api_key:
                raise HTTPException(400, '不能同時更新與移除同一金鑰')
            if provider.remove_key:
                db.execute('UPDATE settings SET secret=NULL WHERE provider=?', (name,))
            elif provider.api_key.strip():
                db.execute('UPDATE settings SET secret=? WHERE provider=?',
                           (cipher.encrypt(provider.api_key.strip().encode()),name))
            db.execute('UPDATE settings SET model=? WHERE provider=?', (provider.model,name))
        db.commit()
        return {'ok':True}
    finally:
        db.close()
