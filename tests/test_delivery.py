"""Public code must never include the demo manuscripts."""
import base64
import gzip
import hashlib
import json
import re

from app.cloud_page import workbench
from app.delivery import FOLDER, ROOT, bootstrap, bundles, optimize, original_part


def test_bundle_is_versioned_and_contains_no_member_data():
    page = workbench((ROOT / 'static/index.html').read_text())
    live = optimize(page, False)
    assert 'catalog' not in json.loads(bootstrap(False))
    assert 'data:image/webp;base64,' not in live
    assert 'data:application/pdf' not in live
    assert not re.search(r'(href|src)="/static/(?!bundle/)', live)
    for path, body in bundles().items():
        assert path in live and hashlib.sha256(body).hexdigest()[:24] in path
        assert '見學之旅'.encode() not in body
        assert gzip.compress(body) and len(gzip.compress(body)) < 100_000


def test_demo_loads_excerpt_and_verified_text_without_scans_or_pdf():
    start = json.loads(bootstrap(True))['catalog']
    assert len(start['files']) == 8
    assert start['excerpt']['normalized'].startswith('data:image/webp;base64,')
    assert len(gzip.compress(bootstrap(True).encode())) < 100_000
    for item in start['files']:
        key = item['filename'].split('.')[0]
        assert all('normalized' not in p for p in item['pages'])
        path = FOLDER / f'{key}-read.json.gz'
        assert path.stat().st_size < 100_000
        data = json.loads(gzip.decompress(path.read_bytes()))
        assert 'content' not in data and 'ocr_versions' not in data
        assert data['levelsPack'] == json.loads(gzip.decompress((FOLDER / f'{key}-levels.json.gz').read_bytes()))
        pdf = original_part(key, 'pdf')
        assert hashlib.sha256(base64.b64decode(pdf['content'])).hexdigest() == item['sha256'] == data['sha256']
        rendered = original_part(key, 'pages')
        assert len(json.dumps(rendered)) < 4 * 1024**2
        scans = original_part(key, 'scans')
        for page in data['pages']:
            assert 'normalized' not in page and 'original' not in page
            assert scans[page['id']].startswith('data:image/')
            raster = rendered['pages'][page['source']['page']-1]['image']
            grid = page['pdfGrid']
            assert grid['digest'] == hashlib.sha256(base64.b64decode(raster.split(',')[1])).hexdigest()
            assert len(grid['polygons']) == len(page['cells']) == 400
