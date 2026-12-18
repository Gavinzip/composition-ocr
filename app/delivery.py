"""Cloud-only loading. Only code shared by every account is cacheable."""
import gzip
import hashlib
import json
import re
from functools import lru_cache

from fastapi import HTTPException, Response, Request

from app.site_pages import ROOT, templates

FOLDER = ROOT / 'app' / 'drive_grids'
SCRIPT = re.compile(r'<script (?:defer )?src="/static/([\w.-]+\.js)(?:\?v=\d+)?"(?: defer)?></script>')
STYLE = re.compile(r'<link rel="stylesheet" href="/static/([\w.-]+\.css)(?:\?v=\d+)?">')


@lru_cache(maxsize=1)
def bundles():
    from app.cloud_page import workbench
    page = workbench((ROOT / 'static/index.html').read_text())
    result = {}
    for ext, pattern, separator in [('css', STYLE, b'\n'), ('js', SCRIPT, b'\n;\n'),
                                    ('css', None, b'')]:
        names = pattern.findall(page) if pattern else ['workspace.css']
        content = separator.join((ROOT / 'static' / name).read_bytes() for name in names)
        path = '/static/bundle/' + hashlib.sha256(content).hexdigest()[:24] + '.' + ext
        result[path] = content
    return result


@lru_cache(maxsize=1)
def grid_assets():
    files = ('locate.mjs','grid.wasm','pdf.min.mjs','pdf.worker.min.mjs')
    return {name: '/static/bundle/' + hashlib.sha256((ROOT/'static/grid'/name).read_bytes()).hexdigest()[:24]
            + '-' + name for name in files}


def asset(name, request: Request):
    from fastapi.responses import FileResponse
    for file, url in grid_assets().items():
        if url == '/static/bundle/' + name:
            mime = 'application/wasm' if file.endswith('.wasm') else 'text/javascript'
            path = ROOT/'static/grid'/file
            if 'gzip' in request.headers.get('accept-encoding',''):
                return Response(compressed(file), media_type=mime,
                                headers={'Content-Encoding':'gzip','Vary':'Accept-Encoding'})
            return FileResponse(path, media_type=mime, headers={'Vary':'Accept-Encoding'})
    content = bundles().get('/static/bundle/' + name)
    if not content:
        raise HTTPException(404)
    mime = 'text/css' if name.endswith('.css') else 'text/javascript'
    if 'gzip' in request.headers.get('accept-encoding',''):
        return Response(compressed(name), media_type=mime,
                        headers={'Content-Encoding':'gzip','Vary':'Accept-Encoding'})
    return Response(content, media_type=mime, headers={'Vary':'Accept-Encoding'})


@lru_cache(maxsize=7)
def compressed(name):
    data = bundles().get('/static/bundle/' + name)
    if data is None:
        data = (ROOT/'static/grid'/name).read_bytes()
    return gzip.compress(data, compresslevel=5, mtime=0)


@lru_cache(maxsize=2)
def bootstrap(demo):
    body = dict(templates=templates(), grid=grid_assets())
    if demo:
        body['catalog'] = json.loads(gzip.decompress((FOLDER / 'start.json.gz').read_bytes()))
    return json.dumps(body, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')


def optimize(page, demo):
    css, js, print_css = bundles()
    page = STYLE.sub('', SCRIPT.sub('', page))
    page = page.replace('/static/workspace.css?v=10', print_css)
    return page.replace('</head>', f'<link rel="stylesheet" href="{css}">'
                        f'<script defer src="{js}"></script></head>').replace(
                        '</body>', '<script id="startup-data" type="application/json">'+
                        bootstrap(demo)+'</script></body>')


def original_part(key, kind):
    """Read only on inspection/export. Keep a single source for full-resolution bytes."""
    path = FOLDER / f'{key}.json.gz'
    if not path.is_file():
        raise HTTPException(404)
    data = json.loads(gzip.decompress(path.read_bytes()))
    if kind == 'pages':
        from base64 import b64decode
        from app.services.document_pages import split_pages
        pages = split_pages(b64decode(data['content']), data['filename'])
        return dict(pages, sha256=data['sha256'])
    if kind == 'pdf':
        return {k: data[k] for k in ('content', 'filename', 'sha256')}
    return {page['id']: page['normalized'] for page in data['pages']}
