"""Persist local OCR mode alongside the administrator database."""
import os
import sqlite3
from pathlib import Path


def supported():
    return os.name == 'nt'


def saved_profile(directory):
    path = Path(directory) / 'admin.sqlite3'
    if not path.exists():
        return None
    with sqlite3.connect(path, timeout=10) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='local_preferences'").fetchone():
            return None
        row = db.execute("SELECT value FROM local_preferences WHERE name='performance_profile'").fetchone()
        return row[0] if row and row[0] in ('auto', 'standard', 'high') else None


def apply_record(record):
    config = record['selected']
    os.environ.update(OCR_CPU_THREADS=str(config['threads']), OCR_BATCH_SIZE=str(config['batch']),
                      OCR_WORKERS=str(config['workers']), OCR_MKLDNN=str(config['mkldnn']),
                      OCR_JOB_WORKERS='10' if record['effective_profile']=='high' else '1')
    record['parallel_jobs']=int(os.environ['OCR_JOB_WORKERS'])
