"""Cloud entry point. Expose only the authenticated grading routes."""
import os

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app import accounts, luna, site_pages, site_access
from app.cloud_usage import CloudUsage, DAILY_LIMIT, used
from app.main import document_pages
from contextlib import closing
import time

os.environ.update(SITE_USER_ACCOUNTS='true', SITE_ADMIN_ONLY='false', OCR_ADMIN_DISABLED='1')
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.state.demo_only = True
app.middleware('http')(site_access.gate)
app.include_router(accounts.router)
app.include_router(site_pages.router)


def authorize(request: Request):
    if getattr(request.state,'member_name',None) != 'demo':
        raise HTTPException(401, '請先登入。')
    if request.headers.get('origin') != str(request.base_url).rstrip('/'):
        raise HTTPException(403,'請從本站操作。')
    request.state.cloud_usage = CloudUsage(request)
    request.state.reducto_config = None


app.include_router(luna.router, dependencies=[Depends(authorize)])
app.post('/api/pages', dependencies=[Depends(authorize)])(document_pages)
app.mount('/static', StaticFiles(directory=site_pages.ROOT / 'static'), name='static')


@app.get('/api/samples')
def samples():
    return []


@app.get('/api/usage')
def usage(request: Request):
    with closing(accounts.connect()) as db:
        count = used(db, request.state.member_id, int(time.time()))
    return {'source':'platform','remaining':max(0, DAILY_LIMIT-count),'limit':DAILY_LIMIT,
            'configured':bool(os.getenv('OPENAI_API_KEY','').strip()),'subscription_enabled':False}
