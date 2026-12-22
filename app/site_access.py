"""Protect the application with the existing administrator session."""
import os
from app import accounts
from fastapi import HTTPException
from fastapi.responses import JSONResponse, RedirectResponse
from starlette.concurrency import run_in_threadpool



def enabled():
    return os.environ.get('SITE_ADMIN_ONLY', 'false').lower() == 'true'


def check_session(request):
    from app.admin import authorize, store
    db, _ = store()
    try:
        authorize(request, db)
    finally:
        db.close()


async def gate(request, call_next):
    path = request.url.path
    demo = getattr(request.app.state,'demo_only',False)
    if demo and not os.getenv('ESSAY_DATABASE_URL'):
        return JSONResponse({'detail':'會員服務尚未設定。'},503)
    public = path in ('/admin', '/admin/reset', '/health', '/static/style.css', '/static/admin.css', '/static/admin.js', '/static/password-reset.js') or path.startswith('/api/admin/')
    if demo and path in ('/auth/openai','/auth/openai/callback'):
        public = True
    members=accounts.enabled() and not hasattr(request.state,'local_settings')
    assets=path.startswith('/static/bundle/') or path.startswith('/static/') and path.endswith(('.js','.css'))
    if members and not public and not assets and path not in ('/account','/static/account.js','/static/account.css') and not path.startswith(('/api/account/', '/api/local/')):
        try:
            member = await run_in_threadpool(accounts.identify, request)
        except HTTPException as exc:
            return JSONResponse({'detail': exc.detail}, status_code=exc.status_code,
                                headers={'Cache-Control': 'no-store'})
        if not member or (demo and member[1]!='demo' and not member[1].startswith('plan_')):
            if path.startswith('/api/'):
                return JSONResponse({'detail':'請先登入。'},401,headers={'Cache-Control':'no-store'})
            return RedirectResponse('/account',303,headers={'Cache-Control':'no-store'})
        request.state.member_id,request.state.member_name=member
    if enabled() and not public:
        try:
            await run_in_threadpool(check_session, request)
        except HTTPException as exc:
            if path.startswith('/api/'):
                return JSONResponse({'detail': exc.detail}, status_code=exc.status_code, headers={'Cache-Control': 'no-store'})
            return RedirectResponse('/admin', status_code=303, headers={'Cache-Control': 'no-store'})
    response = await call_next(request)
    if demo and path.startswith('/static/bundle/') and response.status_code == 200:
        response.headers['Cache-Control'] = 'public, max-age=31536000, immutable'
    elif enabled() or members:
        response.headers['Cache-Control'] = 'no-store'
    return response
