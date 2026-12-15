"""OAuth Responses transport. Only a verified server-side grant can select it."""
import json

import httpx
from fastapi import HTTPException


class PlanHeaders(dict):
    """Carry the selected authorization type without adding a custom HTTP header."""


def plan_request(payload):
    data = {k:v for k,v in payload.items() if k in
            ('model','instructions','input','text','reasoning')}
    if isinstance(data['input'],str):
        data['input'] = [{'role':'user','content':data['input']}]
    data.update(store=False,stream=True)
    return data


def complete(events):
    for line in events:
        if not line.startswith('data:'):
            continue
        raw = line[5:].strip()
        if raw == '[DONE]':
            break
        event = json.loads(raw)
        if event.get('type') == 'response.completed':
            return event['response']
        if event.get('type') in ('response.failed','response.incomplete','error'):
            break
    raise ValueError('Subscription response did not complete')


def catalog(headers):
    try:
        response = httpx.get('https://api.openai.com/v1/models',headers=headers,timeout=10,trust_env=False)
        response.raise_for_status()
        return [m['id'] for m in response.json()['data']]
    except (httpx.HTTPError,ValueError,KeyError,TypeError):
        raise HTTPException(403,'無法取得訂閱可用模型，請重新授權。沒有改用平台額度。') from None


def send(url, data, headers, timeout):
    with httpx.Client(timeout=httpx.Timeout(timeout, connect=5), trust_env=False,
                      follow_redirects=False) as client:
        if data['model'] not in catalog(headers):
            raise HTTPException(403,'個人訂閱未提供所選模型，未改用平台額度。')
        with client.stream('POST',url,json=plan_request(data),headers=headers) as res:
            if res.status_code != 200:
                raise HTTPException(502,'個人訂閱未完成請求，請確認授權及剩餘額度。未改用平台額度。')
            return httpx.Response(200,json=complete(res.iter_lines()),request=res.request)
