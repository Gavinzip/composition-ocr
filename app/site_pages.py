import os
import json
from pathlib import Path
from fastapi import APIRouter, Request
from fastapi.responses import FileResponse

ROOT = Path(__file__).resolve().parents[1]
router = APIRouter()

@router.get('/')
def home(request:Request):
    if hasattr(request.state,'member_id'):
        from html import escape
        from fastapi.responses import HTMLResponse
        page=(ROOT/'static/index.html').read_text(encoding='utf-8')
        page=page.replace('<body ',f'<body data-member="{request.state.member_id}" ')
        page=page.replace('</nav>',f'<button type="button" id="logout">{escape(request.state.member_name)} · 登出</button></nav>',1)
        if getattr(request.app.state,'demo_only',False):
            from app.cloud_page import workbench
            page = workbench(page)
        return HTMLResponse(page)
    return FileResponse(ROOT/'static/index.html', headers={'Cache-Control':'no-store'})

@router.get('/health')
def health():
    return {'status':'ok','version':'2.0.0'}

@router.get('/api/templates')
def templates():
    return [json.loads(p.read_text(encoding='utf-8')) for p in sorted((ROOT/'sheet_templates').glob('*.json'))]
