"""Loopback-only workbench. Not installed on the regular ASGI application."""
from pathlib import Path
import re
import secrets
from time import monotonic

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse

from app.main import app as workbench, lifespan
from app.luna import router as luna_router


STATIC = Path(__file__).resolve().parents[1] / 'static'
# The personal installation supplies this file separately from app assets.
LOCAL_EXAMPLE = Path(__file__).parent / 'examples' / 'market-review.json'
SESSION_SECONDS = 600
READ = {'/api/templates', '/api/samples', '/api/local/settings', '/api/local/market-example'}
WRITE = {'/api/analyze', '/api/pages', '/api/ocr-jobs', '/api/review', '/api/sentence-review',
         '/api/essay-review', '/api/local/session', '/api/luna/prepare', '/api/luna/read',
         '/api/luna/prepare-text', '/api/luna/annotate'}


def create_site(port, settings, *, preview=False, reducto_config=None):
    if preview != (settings is None):
        raise ValueError('預覽與個人設定不可混用。')
    site = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    host = f'127.0.0.1:{port}'
    origin = 'http://' + host
    sessions = {}
    page = (STATIC / 'index.html').read_text(encoding='utf-8')
    identity = '隔離預覽' if preview else '用戶 A'
    label = '預覽設定' if preview else '本機設定'
    page = page.replace('<body ', f'<body data-instance="{"preview" if preview else "personal"}" ')
    page = page.replace('作文批改</a>', f'作文批改<span class="instance-label">{identity}</span></a>')
    page = page.replace('管理後台</a>', label + '</a>').replace(
        '</head>', '<link rel="stylesheet" href="/static/local.css?v=1">'
        '<script defer src="/static/local.js?v=3"></script></head>')
    dialogs = 'preview-dialog.html' if preview else 'local-dialogs.html'
    page = page.replace('</body>', (STATIC / dialogs).read_text(encoding='utf-8') + '</body>')
    if preview:
        page = page.replace('先核對辨識出的原文，再決定是否送出批改。', '可辨識、核對與儲存原文。隔離預覽，不能送批。')
        page = page.replace('>確認批改</button>', '>返回核對</button>')
    else:
        page = page.replace('</head>', '<link rel="stylesheet" href="/static/luna.css?v=4">'
                            '<script defer src="/static/luna-progress.js?v=2"></script>'
                            '<script defer src="/static/luna.js?v=8"></script></head>')
        page = page.replace('>開始辨識</button>', '>開始批改</button>'
                            '<button id="local-only" type="submit" form="essay-upload" hidden>僅本機辨識</button>')
        page = page.replace('>重新辨識</button>', '>用本機重新辨識</button>')
    assets = set(re.findall(r'(?:src|href)="(/static/[\w.-]+\.(?:css|js))\?', page))

    def allowed(request):
        scope, headers, method = request.scope, request.headers, request.method
        path = scope['path']
        if preview and (path.startswith('/api/luna/') or path in
                        ('/api/local/settings', '/api/local/market-example', '/api/essay-review', '/api/sentence-review')):
            return False
        if (not request.client or request.client.host != '127.0.0.1'
                or tuple(scope.get('server') or ()) != ('127.0.0.1', port) or scope['scheme'] != 'http'
                or headers.getlist('host') != [host] or scope.get('raw_path') != path.encode()
                or any(k == 'forwarded' or k.startswith('x-forwarded-') or k == 'x-real-ip' for k in headers)
                or headers.getlist('origin') not in ([], [origin])
                or headers.get('sec-fetch-site', 'none') not in ('none', 'same-origin')):
            return False
        if method == 'GET' and (path in ('/', '/admin', '/health') or path in assets):
            return True
        if headers.getlist('sec-fetch-site') != ['same-origin'] or scope['query_string']:
            return False
        if method == 'GET':
            if not preview and re.fullmatch(r'/api/drive/[0-9]{2}-levels', path):
                pass
            elif path not in READ and not re.fullmatch(r'/api/ocr-jobs/[0-9a-f]{32}', path):
                return False
        else:
            if not ((method == 'POST' and path in WRITE) or (method == 'PUT' and path == '/api/local/settings')):
                return False
            if headers.getlist('origin') != [origin]:
                return False
            if path in ('/api/pages', '/api/analyze', '/api/ocr-jobs','/api/luna/prepare','/api/luna/read'):
                if not headers.get('content-type', '').startswith('multipart/form-data; boundary='):
                    return False
            elif headers.getlist('content-type') != ['application/json']:
                return False
            if path == '/api/local/session':
                return headers.getlist('x-local-intent') == ['workbench']
        session = sessions.get(headers.get('x-local-session'))
        return bool(session and session[0] > monotonic() and
                    (method == 'GET' or secrets.compare_digest(session[1], headers.get('x-csrf-token', '').encode())))

    @site.middleware('http')
    async def guard(request, call_next):
        if not allowed(request):
            return JSONResponse({'detail': '僅限本機工作台。請重新開啟頁面。'}, 403,
                                headers={'Cache-Control': 'no-store'})
        request.state.local_settings = settings
        if request.scope['path'].startswith('/api/luna/'):
            request.state.reducto_config = reducto_config
            request.state.luna = sessions[request.headers['x-local-session']][2]
        response = await call_next(request)
        response.headers.update({
            'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
            'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; "
            "form-action 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'",
        })
        return response

    @site.get('/')
    @site.get('/admin')
    def home():
        return HTMLResponse(page)

    @site.post('/api/local/session')
    async def start():
        now = monotonic()
        for token, session in list(sessions.items()):
            if session[0] <= now:
                del sessions[token]
        if len(sessions) >= 64:
            raise HTTPException(429, '本機工作階段過多，請稍後再試。')
        token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        sessions[token] = (now + SESSION_SECONDS, csrf.encode(), {})
        return {'session': token, 'csrf': csrf, 'seconds': SESSION_SECONDS}

    @site.get('/api/local/settings')
    def status():
        return settings.status()

    @site.put('/api/local/settings')
    async def save(request: Request):
        if not request.headers.get('content-length', '').isdigit() or int(request.headers['content-length']) > 4608:
            raise HTTPException(413, '設定內容過長。')
        try:
            payload = await request.json()
        except ValueError:
            raise HTTPException(400, '設定格式不正確。') from None
        if not isinstance(payload, dict) or set(payload) != {'api_key', 'revision'}:
            raise HTTPException(400, '只能儲存本機 OpenAI 金鑰。')
        return settings.save(payload['api_key'], payload['revision'])

    if not preview:
        site.include_router(luna_router)
        page = page.replace('<body ', '<body data-level-packs="true" ')

        @site.get('/api/drive/{key}-levels')
        def sample_levels(key: str):
            from app.site_pages import level_pack
            return level_pack(key)

        @site.get('/api/local/market-example')
        def saved_example():
            if not LOCAL_EXAMPLE.is_file():
                raise HTTPException(404, '尚未安裝本機手寫範例。')
            return FileResponse(LOCAL_EXAMPLE, media_type='application/json')

    site.mount('/', workbench)
    return site
