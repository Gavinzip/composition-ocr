"""Authenticated cloud OCR of a body-only, rectified 400-cell sheet."""
import base64
import hashlib
from io import BytesIO
from typing import Literal

import cv2
import numpy as np
from fastapi import HTTPException, Request
from PIL import Image
from pydantic import BaseModel, Field

from app import luna
from app.services.blank_detector import content_mask, mark_occupancy


class Ticket(BaseModel):
    digest: str = Field(pattern=r'^[0-9a-f]{64}$')


class Sheet(BaseModel):
    body: str = Field(max_length=3000000)
    ink: dict[str, list[int]]
    reader: Literal['terra','sol','luna','reducto']
    options: luna.Options


def prepare(sheet):
    try:
        raw = base64.b64decode(sheet.body.split(',', 1)[1], validate=True)
        with Image.open(BytesIO(raw)) as image:
            if image.format != 'JPEG' or image.size != (1200, 1200):
                raise ValueError
            scan = cv2.cvtColor(np.asarray(image.convert('RGB')), cv2.COLOR_RGB2BGR)
    except (ValueError, IndexError, OSError, Image.DecompressionBombError):
        raise HTTPException(422, '正文影像格式不符。') from None
    template = next(t for t in luna.templates() if t['id'] == 'composition_400')
    cells = luna.build_grid(template)
    for cell in cells:
        cell.update(excluded=False, role='body')
    # A fast browser ink candidate can be dust. Apply the same punctuation
    # and streak policy as cloud positioning without changing model pixels.
    mark_occupancy(cells, content_mask(scan, template), template['blank_threshold'])
    for cell in cells:
        key = f"right{20-cell['column']:02}"
        cell['blank'] = bool(cell['blank'] or cell['row']+1 not in sheet.ink.get(key, []))
    page = dict(schema_version=2, template=template, cells=cells, columns=[],
                metadata=dict(title='', seat_number='', title_source='manual'),
                timing=dict(total_seconds=0, preparation_seconds=0, ocr_seconds=0))
    slots = luna.reading_slots(page)
    if not slots:
        raise HTTPException(422, '未找到正文筆跡。')
    summary = dict(reader=sheet.reader, model=luna.READERS[sheet.reader],
                   options=sheet.options.model_dump(), ink_rows={key:[int(row[1:])+1 for _,row in line] for key,line in slots.items()},
                   columns=template['columns']-len(template['excluded_columns']), rows=template['rows'],
                   ink_count=sum(map(len,slots.values())),
                   model_image=luna.numbered_grid.render(scan, cells, luna.numbered_slots(template)))
    return page, summary


def ticket(request: Request, payload: Ticket):
    return {'ticket': luna.issue_ticket(request, bytes.fromhex(payload.digest))}


async def read(request: Request, sheet: Sheet):
    from starlette.concurrency import run_in_threadpool
    digest = hashlib.sha256(await request.body()).digest()

    def recognize():
        config = luna.reader_config(request, sheet.reader)
        expected = luna.claim_ticket(request, 'read-image-paid')
        page, summary = prepare(sheet)
        with luna.review_slot(request):
            headers = luna.approved_headers(request, expected, digest)
            return luna.read_image(page, summary, headers, reducto_config=config)
    return await run_in_threadpool(recognize)
