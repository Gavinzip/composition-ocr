"""Protect the application with the existing administrator session."""
import os
from fastapi import HTTPException
from fastapi.responses import JSONResponse, RedirectResponse
from starlette.concurrency import run_in_threadpool
from app.admin import authorize, store


def enabled():
    return os.environ.get('SITE_ADMIN_ONLY', 'false').lower() == 'true'


def check_session(request):
    db, _ = store()
    try:
        authorize(request, db)
    finally:
        db.close()


async def gate(request, call_next):
    path = request.url.path
    public = path in ('/admin', '/admin/reset', '/health', '/static/style.css', '/static/admin.css', '/static/admin.js', '/static/password-reset.js') or path.startswith('/api/admin/')
    if enabled() and not public:
        try:
            await run_in_threadpool(check_session, request)
        except HTTPException as exc:
            if path.startswith('/api/'):
                return JSONResponse({'detail': exc.detail}, status_code=exc.status_code, headers={'Cache-Control': 'no-store'})
            return RedirectResponse('/admin', status_code=303, headers={'Cache-Control': 'no-store'})
    response = await call_next(request)
    if enabled():
        response.headers['Cache-Control'] = 'no-store'
    return response
