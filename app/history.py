"""Private grading snapshots. Authentication belongs to the existing site middleware."""
import os
from contextlib import closing
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator
from psycopg.types.json import Jsonb

from app import accounts, plan_auth
from app.essay_review import LEVELS

LIMIT = 4 * 1024 * 1024


def available(request):
    name = getattr(request.state, 'member_name', '')
    if (os.getenv('ESSAY_HISTORY_ENABLED') != 'true' or not os.getenv('ESSAY_DATABASE_URL')
            or not name or name.casefold() == 'demo' or not getattr(request.state, 'member_id', None)):
        return False
    return not getattr(request.app.state, 'demo_only', False) or (
        name.startswith('plan_') and plan_auth.enabled())


def owner(request: Request, response: Response):
    response.headers['Cache-Control'] = 'private, no-store'
    if not available(request):
        raise HTTPException(403, '此帳號未開放歷史紀錄。')
    uid = request.state.member_id
    if request.headers.get('x-member-id') != str(uid):
        raise HTTPException(403, '帳號已切換，請重新載入。')
    if request.method != 'GET' and request.headers.get('origin') != str(request.base_url).rstrip('/'):
        raise HTTPException(403, '請從本站操作。')
    return uid


router = APIRouter(prefix='/api/history')


class Title(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=120)


class Page(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, allow_inf_nan=False)
    template: str
    number: int = Field(ge=1, le=50)
    total: int = Field(ge=1, le=50)
    # Row-major: text (null for excluded), uncertainty bit, unreadable bit.
    cells: list[tuple[str | None, bool, bool]] = Field(max_length=600)
    review: dict

    @field_validator('review')
    @classmethod
    def review_fields(cls, value):
        for key in ('original_text', 'level', 'mode'):
            if not isinstance(value.get(key), str):
                raise ValueError('invalid review')
        if value['level'] not in LEVELS or len(value['original_text']) > 8000:
            raise ValueError('invalid review')
        fields = {'marks','comments','focus','improvements','idioms'}
        if set(value) - fields - {'original_text','mode','level','suggestions'}:
            raise ValueError('unexpected review field')
        if not isinstance(value.get('suggestions'), list) or not all(isinstance(s,str) for s in value['suggestions']):
            raise ValueError('invalid suggestions')
        for key in fields:
            items = value.get(key)
            if not isinstance(items, list):
                raise ValueError('missing notes')
            for note in items:
                if not isinstance(note, dict):
                    raise ValueError('invalid note')
                for field, item in note.items():
                    if field == 'cell_ids' and isinstance(item,list) and all(isinstance(s,str) for s in item):
                        continue
                    if field in {'start','end','paragraph'} and (item is None or type(item) is int):
                        continue
                    if field == 'needs_review' and isinstance(item,bool):
                        continue
                    if field not in {'quote','kind','replacement','reason','evidence','note','term','example','rewrite',
                                     'meaning','location','category','basis','suggestion',
                                     'interpretation','anchor_reason'} or not isinstance(item,str):
                        raise ValueError('invalid annotation')
        return value


class Snapshot(Title):
    pages: list[Page] = Field(min_length=1, max_length=50)

    @field_validator('pages')
    @classmethod
    def validate_book(cls, pages):
        from app.site_pages import templates
        sizes = {t['id']: t['columns'] * t['rows'] for t in templates()}
        previous = 0
        for page in pages:
            if (not previous < page.number <= page.total or page.total != pages[0].total
                    or sizes.get(page.template) != len(page.cells)
                    or page.review['level'] != pages[0].review['level']
                    or any(len(text or '') > 80 for text, _, _ in page.cells)):
                raise ValueError('invalid page')
            previous = page.number
        return pages


async def bounded(request, mime):
    if request.headers.get('content-type','').split(';')[0] != mime:
        raise HTTPException(415, '資料格式不符。')
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > LIMIT:
            raise HTTPException(413, '單筆資料不可超過 4 MB。')
        data.extend(chunk)
    return bytes(data)


async def snapshot(request: Request):
    data = await bounded(request, 'application/json')
    try:
        if b'data:' in data.lower() and b'base64,' in data.lower():
            raise ValueError('embedded media')
        return Snapshot.model_validate_json(data)
    except (ValidationError, ValueError):
        raise HTTPException(422, '文字或批註格式不符。') from None


def required(row):
    if row is None:
        raise HTTPException(404, '找不到這筆紀錄。')
    return row


@router.get('')
def recent(q: str = Query('', max_length=120), offset: int = Query(0, ge=0), member=Depends(owner)):
    with closing(accounts.connect()) as db:
        rows = db.execute("""
            SELECT h.id, h.title, h.level, h.page_count, h.created_at, o.extension
            FROM essay_history h LEFT JOIN essay_originals o USING (member,id)
            WHERE h.member=%s AND strpos(lower(h.title),lower(%s))>0
            ORDER BY h.created_at DESC, h.id DESC LIMIT 21 OFFSET %s
        """,(member, q.strip(), offset)).fetchall()
    return {'items':[dict(id=i,title=t,level=l,pages=n,created=ts,original=ext)
                     for i,t,l,n,ts,ext in rows[:20]], 'more':len(rows)>20}


@router.put('/{key}')
def save(key: UUID, member=Depends(owner), book: Snapshot=Depends(snapshot)):
    pages = [page.model_dump(mode='json') for page in book.pages]
    with closing(accounts.connect()) as db, db:
        # The client reuses this UUID only when retrying the same grading run.
        db.execute("""INSERT INTO essay_history(member,id,title,level,page_count,pages)
                      VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT (member,id) DO NOTHING""",
                   (member,key,book.title,pages[0]['review']['level'],len(pages),Jsonb(pages)))
    return {'id':key}


@router.get('/{key}')
def read(key: UUID, member=Depends(owner)):
    with closing(accounts.connect()) as db:
        title, pages = required(db.execute(
            'SELECT title,pages FROM essay_history WHERE member=%s AND id=%s',(member,key)).fetchone())
    return {'title':title,'pages':pages}


@router.patch('/{key}')
def rename(key: UUID, body: Title, member=Depends(owner)):
    with closing(accounts.connect()) as db, db:
        required(db.execute('UPDATE essay_history SET title=%s WHERE member=%s AND id=%s RETURNING id',
                            (body.title,member,key)).fetchone())
    return {'title':body.title}


@router.delete('/{key}')
def remove(key: UUID, member=Depends(owner)):
    with closing(accounts.connect()) as db, db:
        required(db.execute('DELETE FROM essay_history WHERE member=%s AND id=%s RETURNING id',
                            (member,key)).fetchone())
    return {'ok':True}


async def original(request: Request):
    if request.headers.get('x-save-original') != 'yes':
        raise HTTPException(400, '請確認另存整份原稿。')
    data = await bounded(request, 'application/octet-stream')
    for magic,ext in [(b'%PDF-','pdf'),(b'\xff\xd8\xff','jpg'),(b'\x89PNG\r\n\x1a\n','png'),
                      (b'II*\0','tif'),(b'MM\0*','tif')]:
        if data.startswith(magic):
            return data,ext
    if data.startswith(b'RIFF') and data[8:12]==b'WEBP':
        return data,'webp'
    raise HTTPException(415,'不支援的原稿格式。')


@router.put('/{key}/original')
def attach(key: UUID, member=Depends(owner), file=Depends(original)):
    data, ext = file
    with closing(accounts.connect()) as db, db:
        required(db.execute('SELECT id FROM essay_history WHERE member=%s AND id=%s FOR KEY SHARE',
                            (member,key)).fetchone())
        db.execute("""INSERT INTO essay_originals(member,id,extension,content)
                      VALUES(%s,%s,%s,%s) ON CONFLICT (member,id) DO NOTHING""",(member,key,ext,data))
    return {'ok':True}


@router.get('/{key}/original')
def download(key: UUID, member=Depends(owner)):
    with closing(accounts.connect()) as db:
        data,ext = required(db.execute('SELECT content,extension FROM essay_originals WHERE member=%s AND id=%s',
                                       (member,key)).fetchone())
    return Response(bytes(data), media_type='application/octet-stream',
                    headers={'Content-Disposition':f'attachment; filename="original.{ext}"',
                             'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store'})


@router.delete('/{key}/original')
def detach(key: UUID, member=Depends(owner)):
    with closing(accounts.connect()) as db, db:
        required(db.execute('DELETE FROM essay_originals WHERE member=%s AND id=%s RETURNING id',
                            (member,key)).fetchone())
    return {'ok':True}
