from contextlib import asynccontextmanager
import base64
import json
import logging
import time
from pathlib import Path
import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, Response, Request
from pydantic import BaseModel, Field
import threading
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from app.services.image_processor import decode_image, normalize
from app.services.grid_detector import build_grid, project_grid, rectify_lattice
from app.services.cell_segmenter import crop_cell
from app.services.scan_streaks import filter_streaks
from app.services.blank_detector import is_blank, content_mask, mark_occupancy
from app.services.context_aligner import recognize_columns, review_columns, REVIEW_POLICY, apply_vision_context
from app.services.ocr_engine import engine
from app.services.document_pages import split_pages
from app.services.ocr_jobs import jobs
from app.services.sample_calibration import calibrate_pages
from app.admin import router as admin_router, same_origin
from app.services.sentence_ai import correct as correct_sentences
from app.services.vision_ai import recognize as recognize_vision
from app.services.ai_locator import locate as locate_ai, locate_printed_grid
from app.essay_review import router as essay_router

ROOT = Path(__file__).resolve().parent.parent

@asynccontextmanager
async def lifespan(app):
    from app.services.local_performance import supported, saved_profile, apply_record
    import os
    if supported() and getattr(app.state, 'desktop_performance', None) is None:
        directory = Path(os.environ.get('ADMIN_DATA_DIR', 'data')).resolve()
        profile = saved_profile(directory)
        if profile:
            from desktop.tune import select
            record = select(ROOT, directory, profile)
            apply_record(record)
            app.state.desktop_performance = record
    jobs.configure(int(os.getenv('OCR_JOB_WORKERS','1')))
    yield
    jobs.close()
    engine.close()

app = FastAPI(title='作文格位核對 V2', lifespan=lifespan)
from app.site_access import gate
app.middleware('http')(gate)
app.mount('/static', StaticFiles(directory=ROOT/'static'), name='static')
from app.accounts import router as accounts_router
app.include_router(accounts_router)
app.include_router(admin_router)
app.include_router(essay_router)
from app.password_recovery import router as recovery_router
app.include_router(recovery_router)


@app.get('/api/samples')
def public_samples(response: Response):
    from app.services.sample_library import list_samples
    response.headers['Cache-Control'] = 'no-store'
    return list_samples()


@app.get('/api/samples/{slot}/file')
def download_sample(slot: str):
    from app.services.sample_library import list_samples, sample_path
    sample = next((s for s in list_samples() if s['id'] == slot), None)
    if sample is None:
        raise HTTPException(404, '未知範例欄位')
    try:
        path = sample_path(slot)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    return FileResponse(path, filename=sample['filename'], media_type=sample['mime_type'],
                        headers={'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'})

@app.get('/admin')
def admin_page():
    return FileResponse(ROOT/'static/admin.html', headers={'Cache-Control':'no-store'})

@app.get('/admin/reset')
def password_reset_page():
    return FileResponse(ROOT/'static/password-reset.html', headers={'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer'})

from app.site_pages import router as site_router, home, health, templates
app.include_router(site_router)


class SentenceCell(BaseModel):
    cell_id: str = Field(max_length=20)
    column: int = Field(ge=0,lt=24)
    row: int = Field(ge=0,lt=25)
    text: str = Field(max_length=32)
    column_candidate: str | None = Field(default=None,max_length=64)
    reference_text: str | None = Field(default=None,max_length=32)
    excluded: bool = False
    role: str = Field(default='body',max_length=10)
    needs_review: bool = False
    manual_edited: bool = False


class SentenceRequest(BaseModel):
    template_id: str = Field(max_length=40)
    cells: list[SentenceCell] = Field(min_length=400,max_length=600)


_ai_requests={}
_ai_request_lock=threading.Lock()


@app.post('/api/sentence-review')
def sentence_review(body:SentenceRequest,request:Request,response:Response):
    same_origin(request)
    template=next((t for t in templates() if t['id']==body.template_id),None)
    cells=[c.model_dump() for c in body.cells]
    if template is None or len(cells)!=template['rows']*template['columns'] or len({c['cell_id'] for c in cells})!=len(cells):
        raise HTTPException(400,'需要完整且唯一的原稿格位')
    for c in cells:
        if c['column']>=template['columns'] or c['row']>=template['rows'] or c['cell_id']!=f"c{c['column']:02}_r{c['row']:02}":
            raise HTTPException(400,'格位與稿紙格式不同')
    now=time.monotonic();address=request.client.host if request.client else 'unknown'
    with _ai_request_lock:
        for key in list(_ai_requests):
            _ai_requests[key]=[t for t in _ai_requests[key] if now-t<60]
            if not _ai_requests[key]:del _ai_requests[key]
        attempts=_ai_requests.setdefault(address,[])
        if len(attempts)>=8 or len(_ai_requests)>1024:raise HTTPException(429,'AI 整句修正頻率過高，請稍後再試')
        attempts.append(now)
    response.headers['Cache-Control']='no-store'
    return correct_sentences(cells,template['columns'])


@app.post('/api/review')
def recheck_review(payload:dict):
    """Re-evaluate saved OCR evidence without sending images or calling a model."""
    template=next((t for t in templates() if t['id']==payload.get('template_id')),None)
    cells,columns=payload.get('cells'),payload.get('columns')
    if template is None or not isinstance(cells,list) or not isinstance(columns,list):
        raise HTTPException(400,'缺少有效模板或辨識紀錄')
    try:
        if len(cells)!=template['columns']*template['rows'] or len(columns)>template['columns']:
            raise ValueError()
        if len({c['cell_id'] for c in cells})!=len(cells):raise ValueError()
        for c in cells:
            if not isinstance(c['column'],int) or not isinstance(c['row'],int) or not 0<=c['column']<template['columns'] or not 0<=c['row']<template['rows'] or c['cell_id']!=f"c{c['column']:02}_r{c['row']:02}" or not isinstance(c['raw_text'],str) or len(c['raw_text'])>256:
                raise ValueError()
            if c.get('confidence') is not None and not 0<=c['confidence']<=1:raise ValueError()
        for col in columns:
            if not 0<=col['column']<template['columns'] or not isinstance(col['raw_text'],str) or len(col['raw_text'])>400:
                raise ValueError()
        active_columns={c['column'] for c in cells if not c['blank'] and (not c.get('excluded') or c.get('role')=='title')}
        if {p['column'] for p in columns}!=active_columns or len({p['column'] for p in columns})!=len(columns):raise ValueError()
        review_columns(cells,columns,template)
    except (KeyError,TypeError,ValueError):
        raise HTTPException(400,'辨識紀錄格位或候選資料不完整') from None
    keys=('cell_id','needs_review','review_reason','column_candidate','column_alignment')
    return {'review_policy':REVIEW_POLICY,'cells':[{k:c[k] for k in keys if k in c} for c in cells],
            'columns':columns}

def image_data(image):
    return 'data:image/jpeg;base64,'+base64.b64encode(cv2.imencode('.jpg',image)[1]).decode()

@app.post('/api/pages')
def document_pages(file:UploadFile=File(...)):
    data=file.file.read(50*1024*1024+1)
    if len(data)>50*1024*1024:
        raise HTTPException(413,'PDF／TIFF 不可超過 50 MB')
    try:
        return calibrate_pages(data,split_pages(data,file.filename or 'document'))
    except (ValueError,OverflowError) as exc:
        raise HTTPException(400,str(exc)) from exc

@app.post('/api/analyze')
def analyze(file:UploadFile=File(...),template_id:str=Form('composition_600'),
            corners:str=Form(''),run_ocr:bool=Form(False),confirmed:bool=Form(False),
            title_column:int=Form(-1)):
    data=file.file.read(15*1024*1024+1)
    return analyze_image(data,template_id,corners,run_ocr,confirmed,title_column)


def analyze_image(data,template_id,corners='',run_ocr=False,confirmed=False,title_column=-1,progress=None,vision_first=False,
                  *, lattice=None, include_pixels=False):
    started=time.monotonic()
    if len(data)>15*1024*1024: raise HTTPException(413,'圖片不可超過 15 MB')
    if run_ocr and not confirmed: raise HTTPException(400,'請先確認正文四角與格位')
    try:
        image = decode_image(data)
    except (ValueError, cv2.error) as exc:
        raise HTTPException(400, {'code':'invalid_image','message':'請換清晰完整的正文原圖，未送出。'}) from exc
    available = templates()
    if lattice is None:
        # Re-opening an automatic result submits its four outside corners.
        # Rebuild the same measured cells instead of evenly dividing that box.
        found = locate_printed_grid(image, available)
        if not corners:
            if not found:
                raise HTTPException(422, {'code':'grid_not_found',
                    'message':'無法確認完整的 400 或 600 格稿紙。請核對原圖與格數，未送出。'})
            if template_id not in ('auto', found['template_id']):
                raise HTTPException(422, {'code':'grid_mismatch',
                    'message':'所選格數與原稿不同，請核對規格。未送出。'})
            template_id = found['template_id']
            corners = json.dumps(found['corners'])
            lattice = found['lattice']
        elif found and found['template_id'] == template_id:
            try:
                if json.loads(corners) == found['corners']:
                    lattice = found['lattice']
            except ValueError as exc:
                raise HTTPException(400,'請確認正文四角') from exc
    template=next((t for t in available if t['id']==template_id),None)
    if template is None: raise HTTPException(400,'未知稿紙模板')
    if not -1<=title_column<=template['columns']: raise HTTPException(400,'標題欄超出範圍')
    if title_column>=0:
        template['excluded_columns']=[template['columns']-title_column] if title_column else []
    cells=build_grid(template)
    try:
        points=json.loads(corners)
        height, width = image.shape[:2]
        if lattice is not None:
            notice='已沿原稿印刷格線逐格定位。'
            normalized,layout=rectify_lattice(image,cells,template,lattice)
        else:
            notice='已使用手動選取的正文四角'
            normalized,matrix=normalize(image,points,template)
            inverse=np.linalg.inv(matrix)
            layout = project_grid(template, inverse, width, height)
    except (ValueError,TypeError,cv2.error) as exc:
        raise HTTPException(400,str(exc)) from exc
    # Estimate occupancy before filtering so a trailing punctuation mark keeps its context.
    ink=content_mask(normalized,template)
    if run_ocr and progress:
        scale = min(1, 640 / max(normalized.shape[:2]))
        paper = cv2.resize(normalized, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        progress('preparing', 0, 0, scan_layout=layout,
                 scan_paper={'image':image_data(paper),'roi':template['roi']})
    for cell in cells:
        cell['excluded']=cell['column'] in template['excluded_columns']
        cell['role']='title' if cell['excluded'] else 'body'
        # Rescue small prose punctuation; title letters keep the stricter ink minimum
        # so isolated scanner specks cannot create extra title characters.
        cell['needs_review']=False
        cell['reference_text']=None
        if lattice is None:
            cell['blank']=bool(is_blank(crop_cell(normalized,cell['bbox']),template['blank_threshold'],
                                      crop_cell(ink,cell['bbox']),small_marks=cell['role']=='body'))
            x0,y0,x1,y1=cell['bbox']
            cell['original_polygon']=cv2.perspectiveTransform(np.float32([[[x0,y0],[x1,y0],[x1,y1],[x0,y1]]]),inverse)[0].tolist()
    if lattice is not None:
        mark_occupancy(cells,ink,template['blank_threshold'])
    scan = filter_streaks(cells, ink, normalized, template['blank_threshold'])
    results=[]; vision=None
    prepared=time.monotonic()
    if run_ocr:
        if vision_first: vision=recognize_vision(scan,cells,template,progress)
        try:
            if not vision or vision['status']!='completed':
                results=recognize_columns(scan,cells,template,engine,progress)
        except Exception as exc:
            logging.exception('OCR failed')
            raise HTTPException(503,'OCR 啟動或辨識失敗，請檢查模型及部署記錄') from exc
    visual=bool(vision and vision['status']=='completed')
    if not visual:
        for cell in cells: cell['ocr_text']=cell['text']
    contextual=bool(not visual and vision and vision.get('transcription'))
    if contextual:
        consensus=apply_vision_context(cells,vision['transcription'])
        if progress: progress('ai',0,1,overall_completed=95,overall_total=100)
        correction=correct_sentences(cells,template['columns'],vision['transcription'])
        correction['vision_consensus']=consensus
        vision['correction']=correction
        by_id={c['cell_id']:c for c in cells}
        for edit in correction.get('edits',[]):
            cell=by_id[edit['cell_id']]
            if cell['text']!=edit['text']:
                cell.update(ai_previous_text=cell['text'],text=edit['text'],ai_edited=True,needs_review=True,ai_reason=edit['reason'])
        for item in correction.get('uncertain',[]):
            by_id[item['cell_id']].update(needs_review=True,ai_uncertain=True,ai_reason=item['reason'])
    title=''.join(cell['text'] for cell in sorted(cells,key=lambda c:(-c['column'],c['row'])) if cell['role']=='title').strip()
    result={'schema_version':2,'template':template,'corners':points,'notice':notice,'scan_layout':layout,
            'metadata':{'title':title,'seat_number':'','title_source':'grid' if template['excluded_columns'] else 'manual'},
            'ocr_completed':run_ocr,'recognition_source':('vision_ai' if visual else 'vision_context_ai' if contextual else 'paddleocr') if run_ocr else None,
            'review_policy':REVIEW_POLICY if run_ocr else None,'columns':results,'original':image_data(image),
            'normalized':image_data(normalized),'cells':cells,
            'timing':{'total_seconds':round(time.monotonic()-started,2),
                      'preparation_seconds':round(prepared-started,2),
                      'ocr_seconds':round(time.monotonic()-prepared,2) if run_ocr else 0}}
    if vision:
        result['vision_recognition']=vision
        if vision.get('provider'):
            result['ai_runs']=[{k:v for k,v in vision.items() if k in ('provider','model','status','usage','api_calls','stage')}]
    if visual or contextual:
        result['review_policy']='vision_first_v1' if visual else REVIEW_POLICY
        result['pipeline']='image_context_then_grid_then_sentence_then_red'
        result['ai_correction']=vision['correction']
        correction=vision['correction']
        if correction.get('provider'):
            result['ai_runs'].append({k:v for k,v in correction.items() if k in ('provider','model','status','usage','api_calls')})
    return (result, scan) if include_pixels else result


@app.post('/api/ocr-jobs',status_code=202)
def start_ocr(request:Request,file:UploadFile=File(...),template_id:str=Form('composition_600'),
              corners:str=Form(''),confirmed:bool=Form(False),title_column:int=Form(-1),automatic:bool=Form(False),vision_first:bool=Form(False)):
    data=file.file.read(15*1024*1024+1)
    local = hasattr(request.state, 'local_settings')

    def locate(image, available, progress=None, chosen=None):
        found = locate_printed_grid(image, available)
        if found:
            return found
        if local:
            raise HTTPException(422, {'code':'grid_not_found',
                                     'message':'找不到完整的稿紙格線。請確認格數，或換一張四邊完整、格線清楚的照片。'})
        return locate_ai(image, chosen) if chosen else locate_ai(image,candidates=available,progress=progress)

    if local or template_id=='auto':
        if len(data)>15*1024*1024: raise HTTPException(413,'圖片不可超過 15 MB')
        try: image=decode_image(data)
        except (ValueError,cv2.error) as exc:
            if local:
                message = str(exc) if isinstance(exc,ValueError) else '無法讀取圖片'
                raise HTTPException(400,{'code':'invalid_image','message':message+'。請換一張清晰的原圖。'}) from exc
            raise HTTPException(400,str(exc)) from exc
    if template_id=='auto':
        def automatic_page(progress):
            available = templates()
            progress('locating',0,1)
            location = locate(image, available, progress=progress)
            if location['status']!='completed':
                raise HTTPException(422,'全自動定位未完成：'+location['message']+'。原圖已保留，可重新執行。')
            result=analyze_image(data,location['template_id'],json.dumps(location['corners']),True,True,
                                 location['title_column'],progress,not local,lattice=location.pop('lattice',None))
            result['ai_location']=location
            result['notice']=location['message']
            result.setdefault('ai_runs',[])
            if location.get('provider'):
                result['ai_runs'].insert(0,{k:v for k,v in location.items()
                                                     if k in ('provider','model','status','usage','reported_usage','api_calls','stage')})
            if not local and not result.get('ai_correction'):
                progress('ai',0,1,overall_completed=95,overall_total=100)
                correction=correct_sentences(result['cells'],result['template']['columns'])
                result['ai_correction']=correction
                if correction.get('provider'):
                    result['ai_runs'].append({k:v for k,v in correction.items()
                                             if k in ('provider','model','status','usage','api_calls')})
                by_id={c['cell_id']:c for c in result['cells']}
                for edit in correction.get('edits',[]):
                    cell=by_id[edit['cell_id']]
                    if cell['text']!=edit['text']:
                        cell.update(ai_previous_text=cell['text'],text=edit['text'],ai_edited=True,
                                    needs_review=True,ai_reason=edit['reason'])
                for item in correction.get('uncertain',[]):
                    by_id[item['cell_id']].update(needs_review=True,ai_uncertain=True,ai_reason=item['reason'])
            result['automatic_review']=True
            return result
        try: key=jobs.submit(automatic_page,owner=getattr(request.state,'member_id',None),timing_group='auto')
        except ValueError as exc: raise HTTPException(429,str(exc)) from exc
        return {'job_id':key,'initial':None}
    if not confirmed:raise HTTPException(400,'請先確認正文四角與格位')
    lattice=None
    if automatic and not corners:
        if not local:
            image = decode_image(data)
        available = templates()
        chosen = next((t for t in available if t['id']==template_id),None)
        if chosen is None: raise HTTPException(400,'未知稿紙模板')
        location = locate(image, available, chosen=chosen)
        if location.get('template_id',template_id) != template_id:
            cells = 400 if location['template_id'] == 'composition_400' else 600
            message = f'這頁是 {cells} 格，和選取的 {chosen["columns"] * chosen["rows"]} 格不符。'
            if local:
                raise HTTPException(422, {'code':'grid_mismatch','message':message+f'請選 {cells} 格，再按重新辨識。'})
            raise HTTPException(422, message+f'請在下方「稿紙格數」改選 {cells} 格，再按重新辨識。')
        if location['status']!='completed':
            raise HTTPException(422,'無法可靠定位作文格線：'+location['message']+'。請在進階設定重選正文四角，確認後重新辨識。')
        corners=json.dumps(location['corners'])
        title_column=location['title_column']
        lattice=location.pop('lattice',None)
        initial=analyze_image(data,template_id,corners,False,False,title_column,lattice=lattice)
        initial['notice']=location['message']
        initial['ai_location']=location
    else:
        initial=analyze_image(data,template_id,corners,False,False,title_column)
    def recognize_page(progress):
        result=analyze_image(data,template_id,corners,True,True,title_column,progress,vision_first and not local,lattice=lattice)
        if initial.get('ai_location'):
            result['ai_location']=initial['ai_location']
            result['notice']=initial['notice']
            if initial['ai_location'].get('provider'):
                result.setdefault('ai_runs',[]).append({k:v for k,v in initial['ai_location'].items()
                                                   if k in ('provider','model','status','usage','api_calls','stage')})
        return result
    try:
        key=jobs.submit(recognize_page,owner=getattr(request.state,'member_id',None),timing_group=template_id+(':vision' if vision_first else ':local'))
    except ValueError as exc:
        raise HTTPException(429,str(exc)) from exc
    return {'job_id':key,'initial':initial}


@app.get('/api/ocr-jobs/{job_id}')
def ocr_status(job_id:str,response:Response,request:Request):
    response.headers['Cache-Control']='no-store'
    record=jobs.get(job_id,owner=getattr(request.state,'member_id',None))
    if record is None:raise HTTPException(404,'辨識工作已過期，請重新辨識')
    return record
