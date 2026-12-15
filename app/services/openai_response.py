"""OpenAI Responses transport for local grading and its model check."""

import httpx


MODEL = 'gpt-6-luna'
GRADER = 'gpt-6.1-terra'
REVIEW_BUDGET = 12000
URL = 'https://api.openai.com/v1/responses'


def send(model, headers, content, *, instructions=None, schema=None, name=None, effort='none',
         max_output_tokens=1200, timeout=45):
    data = {
        'model': model, 'input': content, 'store': False,
        'reasoning': {'effort': effort}, 'max_output_tokens': max_output_tokens,
    }
    if instructions:
        data['instructions'] = instructions
    if schema:
        data['text'] = {'format': {'type': 'json_schema', 'name': name, 'strict': True, 'schema': schema}}
    from app.services import plan_transport
    if isinstance(headers,plan_transport.PlanHeaders):
        return plan_transport.send(URL, data, headers, timeout)
    return httpx.post(URL, json=data, headers=headers, timeout=httpx.Timeout(timeout, connect=5),
                      follow_redirects=False, trust_env=False)


def output_text(record):
    if record.get('status') != 'completed':
        raise ValueError('OpenAI response did not complete')
    parts = [part['text'] for item in record['output'] if item.get('type') == 'message'
             for part in item['content'] if part.get('type') == 'output_text']
    if not parts:
        raise ValueError('OpenAI response did not return text')
    return ''.join(parts)
