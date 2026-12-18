"""Cloud entry point. Expose only the authenticated grading routes."""
import os

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app import accounts, luna, site_pages, site_access, plan_auth, plan_routes
from app.cloud_usage import CloudUsage, DAILY_LIMIT, used
from app.main import document_pages
from contextlib import closing
import time

os.environ.update(SITE_USER_ACCOUNTS='true', SITE_ADMIN_ONLY='false', OCR_ADMIN_DISABLED='1')
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.state.demo_only = True
app.middleware('http')(site_access.gate)
app.include_router(accounts.router)
app.include_router(plan_routes.router)
app.include_router(site_pages.router)


def authorize(request: Request):
    if not getattr(request.state,'member_id',None):
        raise HTTPException(401, '請先登入。')
    if request.headers.get('origin') != str(request.base_url).rstrip('/'):
        raise HTTPException(403,'請從本站操作。')
    request.state.cloud_usage = CloudUsage(request)
    request.state.reducto_config = None


app.include_router(luna.router, dependencies=[Depends(authorize)])
app.post('/api/pages', dependencies=[Depends(authorize)])(document_pages)
from app.delivery import asset
app.get('/static/bundle/{name}')(asset)
app.mount('/static', StaticFiles(directory=site_pages.ROOT / 'static'), name='static')


@app.get('/api/samples')
def samples():
    return []


@app.get('/api/usage')
def usage(request: Request):
    if request.state.member_name!='demo':
        if not plan_auth.enabled():
            raise HTTPException(403,'本站尚未開通個人訂閱。')
        from app.services import plan_transport
        with closing(accounts.connect()) as db, db:
            headers=plan_auth.headers(db,request.state.member_id)
        return {'source':'subscription','configured':True,'subscription_enabled':True,
                'models':plan_transport.catalog(headers)}
    with closing(accounts.connect()) as db:
        count = used(db, request.state.member_id, int(time.time()))
    return {'source':'platform','remaining':max(0, DAILY_LIMIT-count),'limit':DAILY_LIMIT,
            'configured':bool(os.getenv('OPENAI_API_KEY','').strip()),'subscription_enabled':plan_auth.enabled()}


@app.get('/api/drive/{key}')
def drive_sample(key: str, request: Request):
    from fastapi.responses import FileResponse
    if getattr(request.state, 'member_name', None) != 'demo':
        raise HTTPException(403, '僅供示範帳號使用。')
    if key.endswith('-levels'):
        return site_pages.level_pack(key[:-7])
    folder = site_pages.ROOT / 'app' / 'drive_grids'
    if key == 'index':
        return FileResponse(folder / 'index.json', media_type='application/json')
    import re
    if re.fullmatch(r'[0-9]{2}-(read|scans|pdf|pages)', key):
        if not key.endswith('-read'):
            from app.delivery import original_part
            data = original_part(*key.split('-'))
            if key.endswith('-pdf'):
                import gzip, json
                geometry = folder / (key[:2] + '-geometry.json.gz')
                if geometry.exists():
                    cached = json.loads(gzip.decompress(geometry.read_bytes()))
                    if cached['sha256'] == data['sha256']:
                        data['points'] = cached['points']
            return data
        path = folder / (key + '.json.gz')
        if not path.is_file():
            raise HTTPException(404)
        return FileResponse(path, media_type='application/json', headers={'Content-Encoding':'gzip'})
    if len(key) != 2 or not key.isascii() or not key.isdigit():
        raise HTTPException(404)
    path = folder / (key + '.json.gz')
    if not path.is_file():
        raise HTTPException(404)
    return FileResponse(path, media_type='application/json', headers={'Content-Encoding':'gzip'})

from app import edge
app.post('/api/luna/grid-ticket', dependencies=[Depends(authorize)])(edge.ticket)
app.post('/api/luna/grid-read', dependencies=[Depends(authorize)])(edge.read)
