import base64
import gzip
import json
from io import BytesIO

import pytest
from fastapi import HTTPException
from PIL import Image

from app import delivery, edge, luna


def test_demo_geometry_matches_version_and_blank_pages():
    catalog = json.loads(delivery.bootstrap(True))['catalog']
    assert 'catalog' not in json.loads(delivery.bootstrap(False))
    count = empty = 0
    for item in catalog['files']:
        path = delivery.FOLDER / (item['filename'][:-4] + '-geometry.json.gz')
        cache = json.loads(gzip.decompress(path.read_bytes()))
        assert cache['sha256'] == item['sha256']
        for n, points in enumerate(cache['points'], 1):
            count += 1
            if n in item['blank']:
                assert points is None
                empty += 1
            else:
                assert len(points) == 400
                assert all(len(p)==4 and all(len(xy)==2 for xy in p) for p in points)
    assert (count, empty) == (16, 2)


def test_edge_rejects_malformed_or_empty_before_model():
    buf = BytesIO()
    Image.new('RGB',(1200,1200),'white').save(buf, 'JPEG')
    options = luna.Options(level='primary56', genre='other', title='', instructions='')
    for body in ('invalid','data:image/jpeg;base64,'+base64.b64encode(buf.getvalue()).decode()):
        with pytest.raises(HTTPException) as exc:
            edge.prepare(edge.Sheet(body=body, reader='terra', ink={'right01':[1]}, options=options))
        assert exc.value.status_code == 422


def test_grid_assets_compress_losslessly():
    for name, path in delivery.grid_assets().items():
        assert path.startswith('/static/bundle/')
        assert gzip.decompress(delivery.compressed(name)) == (delivery.ROOT/'static/grid'/name).read_bytes()


def test_cloud_allowlist_includes_edge_runtime():
    entries = (delivery.ROOT/'.vercelignore').read_text().splitlines()
    for path in ['app/edge.py','static/grid',*('static/grid/'+n for n in delivery.grid_assets())]:
        assert '!'+path in entries
        assert (delivery.ROOT/path).exists()
