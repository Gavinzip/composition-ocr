"""Bounded, anonymous successful-job timings on the existing persistent volume."""
import json
import math
import os
import sqlite3
import statistics
import time
from contextlib import contextmanager
from pathlib import Path


@contextmanager
def connect():
    directory=Path(os.getenv('ADMIN_DATA_DIR','data'))
    directory.mkdir(parents=True,exist_ok=True)
    db=sqlite3.connect(directory/'ocr_timing.sqlite3',timeout=5)
    db.execute('CREATE TABLE IF NOT EXISTS timings (id INTEGER PRIMARY KEY, created REAL, group_name TEXT, seconds REAL, grid_cells INTEGER, source TEXT, stages TEXT)')
    try:
        with db:yield db
    finally:db.close()


def group_name(mode):
    # Performance and AI model changes should not reuse incompatible timings.
    return '|'.join([mode,os.name]+[os.getenv(name,'default') for name in
                    ('OCR_CPU_THREADS','OCR_BATCH_SIZE','OCR_WORKERS','OCR_JOB_WORKERS','OCR_MKLDNN','OCR_VISION_MODEL')])


def save(group,seconds,result,stages):
    if not result.get('ocr_completed') or not math.isfinite(seconds) or seconds<=0: return
    template=result.get('template',{})
    grid_cells=template.get('columns',0)*template.get('rows',0)
    if grid_cells not in (400,600): return
    source=result.get('recognition_source')
    if source not in ('paddleocr','vision_ai','vision_context_ai'): return
    # Only fixed operational stages; no filename, job ID, user or manuscript data.
    safe_stages={k:round(v,3) for k,v in stages.items() if k in
                 ('preparing','locating','relocating','vision','columns','cells','ai') and math.isfinite(v) and v>=0}
    with connect() as db:
        db.execute('INSERT INTO timings(created,group_name,seconds,grid_cells,source,stages) VALUES (?,?,?,?,?,?)',
                   (time.time(),group,seconds,grid_cells,source,json.dumps(safe_stages)))
        db.execute('DELETE FROM timings WHERE id NOT IN (SELECT id FROM timings ORDER BY id DESC LIMIT 512)')
        db.execute('DELETE FROM timings WHERE created<?',(time.time()-90*86400,))


def estimate(group):
    with connect() as db:
        values=[r[0] for r in db.execute('SELECT seconds FROM timings WHERE group_name=? AND created>? ORDER BY id DESC LIMIT 30',
                                       (group,time.time()-90*86400))]
    return (statistics.median(values) if len(values)>=3 else None,len(values))
