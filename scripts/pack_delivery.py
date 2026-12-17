"""Build authenticated, deterministic projections of the de-identified Drive records."""
import base64
import gzip
import io
import hashlib

from app.main import analyze_image, split_pages
import json
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1] / 'app' / 'drive_grids'


def compact(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()


def cover(page):
    # Preserve the exact pixels used by entry.js, without the rest of the scan.
    scan = Image.open(io.BytesIO(base64.b64decode(page['normalized'].split(',')[1])))
    cells = [{k: c[k] for k in ('cell_id', 'text', 'column', 'row', 'excluded', 'role') if k in c}
             for c in page['cells']]
    atlas = Image.new('RGB', (480, 540), 'white')
    n = 0
    for cell, src in zip(cells, page['cells']):
        col = cell['column']
        if not cell['text'] or col not in (19, 16, 15, 14, 5) or (col == 14 and cell['row'] >= 9):
            continue
        x, y = n % 8 * 60, n // 8 * 60
        left, top, right, bottom = src['bbox']
        assert right-left == bottom-top == 60 and y < atlas.height
        atlas.paste(scan.crop((left+3, top+3, right-3, bottom-3)), (x+3, y+3))
        cell['bbox'] = [x, y, x+60, y+60]
        n += 1
    buf = io.BytesIO()
    atlas.save(buf, 'WEBP', lossless=True)
    return dict(cells=cells, template=page['template'], metadata=page['metadata'],
                essay_markup=page['essay_markup'],
                normalized='data:image/webp;base64,'+base64.b64encode(buf.getvalue()).decode())


def build():
    index = json.loads((ROOT / 'index.json').read_bytes())
    for summary in index['files']:
        key = Path(summary['filename']).stem
        data = json.loads(gzip.decompress((ROOT / f'{key}.json.gz').read_bytes()))
        assert data['filename'] == summary['filename']
        if data['pages'][0]['id'] == index['defaultId']:
            index['excerpt'] = cover(data['pages'][0])
        for page in summary['pages']:
            page.pop('normalized', None)
        data['levelsPack'] = json.loads(gzip.decompress((ROOT / f'{key}-levels.json.gz').read_bytes()))
        assert data['levelsPack']['filename'] == data['filename']
        raw = base64.b64decode(data.pop('content'))
        assert hashlib.sha256(raw).hexdigest() == data['sha256']
        split = split_pages(raw, data['filename'])['pages']
        for page in data['pages']:
            raster = split[page['source']['page'] - 1]['image']
            pixels = base64.b64decode(raster.split(',')[1])
            scan = analyze_image(pixels, page['template']['id'])
            # The redacted PDF was re-encoded. Check ink alignment, not JPEG bytes.
            def ink(uri):
                image = Image.open(io.BytesIO(base64.b64decode(uri.split(',')[1])))
                return image.convert('L').point(lambda v: 255 if v < 140 else 0, '1')
            from PIL import ImageChops
            a, b = ink(scan['normalized']), ink(page['normalized'])
            overlap = ImageChops.logical_and(a, b).histogram()[255]
            union = ImageChops.logical_or(a, b).histogram()[255]
            assert union and overlap / union > .90, page['id']
            assert [c['cell_id'] for c in scan['cells']] == [c['cell_id'] for c in page['cells']]
            page['pdfGrid'] = dict(digest=hashlib.sha256(pixels).hexdigest(),
                                   polygons=[[[round(x, 2), round(y, 2)] for x, y in c['original_polygon']]
                                             for c in scan['cells']])

        summary['sha256'] = data['sha256']
        for page in data['pages']:
            page.pop('normalized')
        data.pop('ocr_versions', None)  # Already covered by the four-reader level pack.
        (ROOT / f'{key}-read.json.gz').write_bytes(gzip.compress(compact(data), mtime=0))
    assert index['excerpt']
    (ROOT / 'start.json.gz').write_bytes(gzip.compress(compact(index), mtime=0))


if __name__ == '__main__':
    build()
