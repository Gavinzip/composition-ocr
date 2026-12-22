import os
import json
from pathlib import Path
from fastapi import APIRouter, Request
from fastapi.responses import FileResponse

from app import history

ROOT = Path(__file__).resolve().parents[1]

router = APIRouter()
router.include_router(history.router)

@router.get('/')
def home(request:Request):
    if hasattr(request.state,'member_id'):
        from html import escape
        from fastapi.responses import HTMLResponse
        page=(ROOT/'static/index.html').read_text(encoding='utf-8')
        personal_plan = getattr(request.app.state,'demo_only',False) and request.state.member_name.startswith('plan_')
        source = 'subscription' if personal_plan else 'platform'
        label = '解除 ChatGPT 並登出' if personal_plan else escape(request.state.member_name)+' · 登出'
        enabled = history.available(request)
        if enabled and not personal_plan:
            label = '<span>'+escape(request.state.member_name)+' ·&nbsp;</span>登出'
        page=page.replace('<body ',f'<body data-member="{request.state.member_id}" data-source="{source}" ')
        page=page.replace('</nav>',f'<button type="button" id="logout">{label}</button></nav>',1)
        if getattr(request.app.state,'demo_only',False):
            from app import classroom
            if classroom.enabled():
                page = page.replace('<body ', '<body data-classroom="enabled" ')
            from app.cloud_page import workbench
            from app.delivery import optimize
            from app.services.reducto_reader import cloud_enabled
            demo = request.state.member_name == "demo"
            page = optimize(workbench(page, reducto=demo and cloud_enabled()), demo)
            if personal_plan:
                page=page.replace('使用平台額度','使用個人 ChatGPT 訂閱')
        if enabled:
            page = page.replace('<body ', '<body data-history="enabled" ')
        return HTMLResponse(page)
    return FileResponse(ROOT/'static/index.html', headers={'Cache-Control':'no-store'})

@router.get('/health')
def health():
    return {'status':'ok','version':'2.0.0'}

@router.get('/api/templates')
def templates():
    return [json.loads(p.read_text(encoding='utf-8')) for p in sorted((ROOT/'sheet_templates').glob('*.json'))]


def level_pack(key):
    from fastapi import HTTPException
    if len(key) != 2 or not key.isascii() or not key.isdigit():
        raise HTTPException(404)
    path = ROOT / 'app' / 'drive_grids' / f'{key}-levels.json.gz'
    if not path.is_file():
        raise HTTPException(404)
    return FileResponse(path, media_type='application/json',
                        headers={'Content-Encoding':'gzip','Cache-Control':'private, no-store'})
