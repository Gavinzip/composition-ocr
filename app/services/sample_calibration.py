"""Reuse measured geometry only for byte-identical built-in documents."""
import hashlib
import json
from functools import lru_cache
from pathlib import Path


@lru_cache(maxsize=1)
def _known_documents():
    root=Path(__file__).resolve().parents[2]
    manifest=json.loads((root/'static/samples/manifest.json').read_text(encoding='utf-8'))
    known={}
    for sample in manifest:
        if sample.get('kind')!='multipage':continue
        source=root/sample['url'].lstrip('/')
        known[hashlib.sha256(source.read_bytes()).digest()]=sample
    return known


def calibrate_pages(data,result):
    sample=_known_documents().get(hashlib.sha256(data).digest())
    if not sample:return result
    from app.services.sample_library import list_samples
    current=next(s for s in list_samples() if s['id']==sample['id'])
    if current.get('custom'):return result
    for page in result['pages']:
        calibration=next(p for p in sample['pages'] if p['page']==page['page'])
        page['calibration']={'template_id':sample['template_id'],
            'title_column':calibration.get('title_column',sample['title_column']),
            'corners_normalized':calibration['corners_normalized'],
            'title':calibration.get('title','')}
    return result
