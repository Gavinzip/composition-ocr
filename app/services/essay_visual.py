"""Read the original handwritten cells before crossing any writing out."""

import base64
import binascii
import json

import cv2
import httpx
import numpy as np
from pydantic import BaseModel, ConfigDict, Field

from app.services import openai_response

from app.services.image_processor import decode_image


class EvidenceCell(BaseModel):
    id: str = Field(max_length=20)
    bbox: tuple[int, int, int, int]
    confirmed: bool = False


class ManuscriptEvidence(BaseModel):
    image: str = Field(max_length=8_000_000)
    owners: list[list[str]] = Field(max_length=80)
    cells: list[EvidenceCell] = Field(max_length=600)


class Reading(BaseModel):
    model_config = ConfigDict(extra='forbid')
    number: int
    text: str


class Readings(BaseModel):
    model_config = ConfigDict(extra='forbid')
    readings: list[Reading]


def cell_crops(mark, evidence, lookup, image):
    if mark['paragraph'] > len(evidence.owners):
        return [], None
    owners = evidence.owners[mark['paragraph'] - 1][mark['start']:mark['end']]
    cells = [lookup.get(key) for key in owners]
    if len(cells) != len(mark['quote']) or not cells or not all(cells):
        return [], None
    if all(cell.confirmed for cell in cells):
        return [], mark['quote']
    if image is None or len(set(owners)) != len(owners):
        return [], None
    height, width = image.shape[:2]
    crops = []
    for cell in cells:
        left, top, right, bottom = cell.bbox
        if not (0 <= left < right <= width and 0 <= top < bottom <= height and right - left > 10 and bottom - top > 10):
            return [], None
        crops.append(cv2.resize(image[top + 2:bottom - 2, left + 2:right - 2], (116, 116), interpolation=cv2.INTER_CUBIC))
    return crops, None


def read_contact_sheet(url, model, rows, *, headers=None):
    height = len(rows) * 142
    width = 66 + max(len(crops) for _, crops in rows) * 116
    sheet = np.full((height, width, 3), 255, dtype=np.uint8)
    for row, (number, crops) in enumerate(rows):
        top = row * 142
        cv2.putText(sheet, str(number), (10, top + 73), cv2.FONT_HERSHEY_SIMPLEX, .8, (0, 0, 0), 2)
        for index, crop in enumerate(crops):
            left = 60 + index * 116
            sheet[top + 12:top + 128, left:left + 116] = crop
    encoded = base64.b64encode(cv2.imencode('.jpg', sheet)[1]).decode('ascii')
    prompt = ('每列左邊是編號，右邊是學生原稿的筆跡，每個切片一字，由左往右。'
              '只抄看到的字，不通順也照抄。標點原樣抄寫。看不清楚填「?」。'
              '只輸出 JSON，格式 {"readings":[{"number":1,"text":"逐字抄錄"}]}，每個編號各一筆。')
    image_url = 'data:image/jpeg;base64,' + encoded
    schema = Readings.model_json_schema()
    if url == openai_response.URL:
        response = openai_response.send(model, headers, [{'role': 'user', 'content': [
            {'type': 'input_text', 'text': prompt}, {'type': 'input_image', 'image_url': image_url, 'detail': 'high'},
        ]}], schema=schema, name='handwriting_check', max_output_tokens=800, timeout=38)
        response.raise_for_status()
        result = json.loads(openai_response.output_text(response.json()))
    else:
        response = httpx.post(url, json={
            'model': model, 'temperature': 0, 'reasoning_effort': 'none', 'max_tokens': 600,
            'response_format': {'type': 'json_schema', 'json_schema': {
                'name': 'handwriting_check', 'strict': True, 'schema': schema,
            }},
            'messages': [{'role': 'user', 'content': [
                {'type': 'text', 'text': prompt}, {'type': 'image_url', 'image_url': {'url': image_url}},
            ]}],
        }, timeout=httpx.Timeout(38, connect=5), trust_env=False)
        response.raise_for_status()
        result = json.loads(response.json()['choices'][0]['message']['content'])
    readings = {}
    for item in result['readings']:
        if isinstance(item, dict) and type(item.get('number')) is int and isinstance(item.get('text'), str):
            number = item['number']
            readings[number] = item['text'].strip() if number not in readings else None
    return readings


def verify_marks(marks, evidence, provider, url, model, *, headers=None):
    checks = [(i, mark) for i, mark in enumerate(marks, 1) if mark['kind'] != 'verify']
    if not checks or evidence is None:
        return marks
    image = None
    if provider in ('lm-studio', 'openai'):
        try:
            prefix, encoded = evidence.image.split(',', 1)
            if prefix in ('data:image/jpeg;base64', 'data:image/png;base64', 'data:image/webp;base64'):
                image = decode_image(base64.b64decode(encoded, validate=True))
        except (ValueError, binascii.Error, cv2.error):
            pass
    lookup = {cell.id: cell for cell in evidence.cells}
    readings, rows, human_verified = {}, [], set()
    for i, mark in checks:
        crops, confirmed = cell_crops(mark, evidence, lookup, image)
        if confirmed is not None:
            readings[i] = confirmed
            human_verified.add(i)
        elif crops:
            rows.append((i, crops))
    if rows:
        try:
            readings.update(read_contact_sheet(url, model, rows[:12], headers=headers))
        except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError, cv2.error):
            # A text-only guess is insufficient evidence for a red cross.
            pass
    for i, mark in checks:
        observed = readings.get(i)
        if observed != mark['quote']:
            reason = '原稿筆跡尚未核實，請先核對這一格。'
            if observed and '?' not in observed and len(observed) <= 8:
                reason = f'影像覆核讀到「{observed}」，與初次辨識不同。請對照原稿。'
            mark.update(kind='verify', replacement='', reason=reason, evidence='needs_review')
        else:
            mark['evidence'] = 'confirmed_reference' if i in human_verified else 'vision_read'
    return marks
