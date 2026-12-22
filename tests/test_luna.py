"""Offline contracts for the personal image review. Provider calls are forbidden."""
import json

import cv2
import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import luna
from app.local_settings import LocalSettings
from app.local_site import create_site
from app.services.grid_detector import build_grid


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    monkeypatch.setattr(httpx, 'post', lambda *a, **kw: pytest.fail('unexpected provider request'))


def options():
    return luna.Options(level='middle', genre='narrative', title='', instructions='保留原字')


@pytest.mark.parametrize('template', luna.templates(), ids=lambda t: t['id'])
def test_grid_and_review(template):
    cols, rows = luna.grid_keys(template)
    for schema in (luna.transcription_schema({"right01":[(cols[0],rows[0])]}), luna.ManuscriptReview):
        record = schema.model_json_schema()
        for obj in [record, *record.get('$defs',{}).values()]:
            assert obj['additionalProperties'] is False
            assert set(obj['properties']) == set(obj['required'])
    page = {'template':template, 'cells':build_grid(template)}
    columns = {c:{r:'' for r in rows} for c in cols}
    for row, char in zip(rows[2:], '他在次跑來。'):
        columns[cols[0]][row] = char
    columns[cols[1]]['r00'] = '風'
    columns[cols[1]]['r01'] = '停'
    columns[cols[1]]['r02'] = None
    spans = luna.read_cells(page,columns)
    assert spans[0] == ['他在次跑來。風停']
    review = luna.EssayResult(marks=[
        {'paragraph':1,'quote':'在次','kind':'edit','replacement':'再次','reason':'再一次'},
        {'paragraph':1,'quote':'停','kind':'edit','replacement':'庭','reason':'圖像不清'}
    ], improvements=[], focus=[], suggestions=[], idioms=[])
    luna.apply_review(page, options(), review, *spans)
    first, = page['essay_markup']['marks']
    assert first['cell_ids'] == [cols[0]+'_r03']
    assert first['quote'] == '在' and first['replacement'] == '再'
    assert page['essay_markup']['discarded'] == 1
    assert next(c for c in page['cells'] if c['cell_id'] == cols[1]+'_r02')['vision_uncertain']
    assert page['essay_markup']['original_text'] == spans[0][0]
    with pytest.raises(ValueError):
        luna.read_cells(page,{cols[0]:columns[cols[0]]})
    columns[cols[0]]['r00'] = '填 入'
    with pytest.raises(ValueError):
        luna.read_cells(page,columns)


def test_repeat_tab_scope_and_one_time_consent(tmp_path, monkeypatch):
    from app import local_site
    monkeypatch.setattr(local_site, 'LOCAL_EXAMPLE', tmp_path/'missing.json')
    url = 'http://127.0.0.1:18771'
    settings = LocalSettings(tmp_path/'private')
    client = TestClient(create_site(18771,settings),base_url=url,client=('127.0.0.1',5454),
                        headers={'Origin':url,'Sec-Fetch-Site':'same-origin','X-Local-Intent':'workbench'})
    assert '開始批改' in client.get('/').text
    def tab():
        r = client.post('/api/local/session',json={})
        assert r.status_code == 200
        return {'X-Local-Session':r.json()['session'],'X-CSRF-Token':r.json()['csrf']}
    first, second = tab(), tab()
    assert client.get('/api/local/market-example').status_code == 403
    assert client.get('/api/local/market-example', headers=first).status_code == 404
    catalog = tmp_path / 'catalog.json'
    catalog.write_text('{"version":3,"files":[]}')
    monkeypatch.setattr(local_site, 'LOCAL_EXAMPLE', catalog)
    saved = client.get('/api/local/market-example', headers=first)
    assert saved.status_code == 200 and saved.content == catalog.read_bytes()
    assert 'no-store' in saved.headers['cache-control']
    assert client.get('/api/local/settings',headers=first).status_code == 200
    image = np.full((1200,1200),255,np.uint8)
    image[::60,:] = image[:,::60] = 0
    image[22:36,1150:1178] = 0
    files = {'file':('test.png',cv2.imencode('.png',image)[1].tobytes(),'image/png')}
    data = {'template_id':'composition_400','corners':'[[0,0],[1199,0],[1199,1199],[0,1199]]',
            'options':options().model_dump_json()}
    def request(action, headers):
        return client.post('/api/luna/'+action,headers=headers,files=files,data=data)
    preview = request('prepare',first)
    assert preview.status_code == 200 and preview.json()['columns'] == 20
    plan = preview.json()
    assert sum(map(len,plan['ink_rows'].values())) == plan['ink_count']
    assert plan['ink_rows']['right01'] == [1]
    assert plan['model_image'].startswith('data:image/jpeg;') and plan['model_image'] != plan['image']
    ticket = {'X-Luna-Ticket':plan['ticket']}
    assert request('read',first|ticket).status_code == 403
    consent = ticket|{'X-Luna-Consent':'read-image-paid'}
    assert request('read',second|consent).status_code == 409
    data['options'] = json.dumps({**options().model_dump(),'title':'變更條件'})
    assert request('read',first|consent).status_code == 409
    data['options'] = options().model_dump_json()
    assert request('read',first|consent).status_code == 409
    assert request('prepare',first).json()['model']=='gpt-6-luna'
    # Two local read tickets can coexist. Claiming either remains single-use
    # and each ticket keeps the page/options digest that was previewed.
    first_ticket = request('prepare', first).json()['ticket']
    data['options'] = json.dumps({**options().model_dump(), 'title':'第二頁'})
    second_ticket = request('prepare', first).json()['ticket']
    matching = first | {'X-Luna-Consent':'read-image-paid'}
    first_read = request('read', matching | {'X-Luna-Ticket':first_ticket})
    assert first_read.status_code == 409 and '稿件或要求已變更' in first_read.json()['detail']
    data['options'] = options().model_dump_json()
    second_read = request('read', matching | {'X-Luna-Ticket':second_ticket})
    assert second_read.status_code == 409 and '稿件或要求已變更' in second_read.json()['detail']
    replay = request('read', matching | {'X-Luna-Ticket':second_ticket})
    assert replay.status_code == 409 and '已過期或已使用' in replay.json()['detail']
    for reader,model in [('terra','gpt-6.1-terra'), ('sol','gpt-6.2-sol'), ('reducto','r-1-mini-latest')]:
        data['reader']=reader
        prepared=request('prepare',first).json()
        assert prepared['model']==model and prepared['ink_rows']==plan['ink_rows']
        data['reader']='luna'
        changed=consent|{'X-Luna-Ticket':prepared['ticket']}
        assert request('read',first|changed).status_code==409
    data['reader']='arbitrary'
    assert request('prepare',first).status_code==422
    assert not settings.status()['configured']


@pytest.mark.parametrize('template', luna.templates(), ids=lambda t:t['id'])
def test_sparse_preserves_gaps(template):
    cols, rows = luna.grid_keys(template)
    slots = {'right01': [(cols[0], r) for r in rows[2:5]],
             f'right{len(cols):02d}': [(cols[-1], r) for r in rows[:3]]}
    result = dict(zip(slots,[['回','家','。'],['風',None,'雨']]))
    grid = luna.expand_columns(template, slots, result)
    assert grid[cols[0]]['r02'] == '回'
    assert grid[cols[-1]]['r00'] == '風' and grid[cols[-1]]['r01'] is None
    assert not any(grid[cols[1]].values())
    draft = luna.TextDraft(template_id=template['id'], options=options(), columns=grid)
    chunks, text = luna.draft_text(draft)
    (_, paragraphs, owners, _), = chunks
    assert paragraphs == ['回家。','風雨']
    assert owners[1][1] == cols[-1]+'_r02'
    assert 'image' not in text and 'cells' not in text and '回家。' in text
    for bad in [['漏','字'],['多','回','家','。'],['回',' ','。']]:
        with pytest.raises(luna.GridMismatch, match='右起第 1 欄'):
            luna.expand_columns(template,slots,dict(result,right01=bad))
    with pytest.raises(luna.GridMismatch,match='欄號'):
        luna.expand_columns(template,slots,{'right01': ['回','家','。']})


def test_text_cannot_be_replayed_or_changed(tmp_path):
    settings = LocalSettings(tmp_path/'private')
    url = 'http://127.0.0.1:18771'
    client = TestClient(create_site(18771,settings),base_url=url,client=('127.0.0.1',5444),
                        headers={'Origin':url,'Sec-Fetch-Site':'same-origin','X-Local-Intent':'workbench'})
    auth = client.post('/api/local/session',json={}).json()
    client.headers.update({'X-Local-Session':auth['session'],'X-CSRF-Token':auth['csrf']})
    t = luna.templates()[0]
    cols, rows = luna.grid_keys(t)
    slots = {'right01':[(cols[0],r) for r in rows[:2]]}
    columns = luna.expand_columns(t,slots,{'right01':['雨','。']})
    body = {'template_id':t['id'],'columns':columns,'options':options().model_dump()}
    ticket = client.post('/api/luna/prepare-text',json=body).json()['ticket']
    headers = {'X-Luna-Ticket':ticket,'X-Luna-Consent':'grade-text-paid'}
    assert client.post('/api/luna/annotate',json=body).status_code == 403
    body['options']['title'] = '不同'
    assert client.post('/api/luna/annotate',json=body,headers=headers).status_code == 409
    body['options']['title'] = ''
    assert client.post('/api/luna/annotate',json=body,headers=headers).status_code == 409
    assert client.post('/api/luna/prepare-text',json={**body,'image':'not allowed'}).status_code == 422


def test_idiom_anchors_and_uncertainty():
    text = '雨越下越大，我走呀走。'
    suggestion = dict(term='傾盆大雨', paragraph=1, quote=text,
                      meaning='雨勢很大', location='雨越下越大，寫出雨勢。', rewrite='雨越下越大，我在傾盆大雨中走呀走。')
    invalid = [dict(suggestion, rewrite=s) for s in (
        '我走呀走。', '傾盆大雨。', '球場突然下起傾盆大雨。', '我在傾盆大雨中走了10分鐘。', '走呀走，傾盆大雨，傾盆大雨。')]
    review = luna.ManuscriptReview(idioms=invalid, marks=[], improvements=[], focus=[], suggestions=[])
    assert luna.eligible_idioms(review.idioms, text) == []
    review = luna.ManuscriptReview(idioms=[suggestion], marks=[], improvements=[], focus=[], suggestions=[])
    page = {}
    for sample, unsure, expected in [(text, [], False), (text*2, [], True), ('沒有相關內容', [], True),
            (text, [luna.UncertainRange(paragraph=1,start=0,end=1)], True)]:
        luna.apply_review(page, options(), review, [sample], [[]], unsure)
        note, = page['essay_markup']['idioms']
        assert note['rewrite'] == suggestion['rewrite']
        assert note['needs_review'] is expected
        if not expected:
            assert sample[note['start']:note['end']] == suggestion['quote']
        assert page['essay_markup']['original_text'] == sample


@pytest.mark.parametrize('template', luna.templates(), ids=lambda t:t['id'])
def test_personal_preview_keeps_whole_grid_and_sends_only_body(template):
    rows,cols = template['rows'],template['columns']
    image = np.full((rows*60+41,cols*60+41),255,np.uint8)
    image[20:-20:60,20:-20] = 0
    image[20:-20,20:-20:60] = 0
    data = cv2.imencode('.png',image)[1].tobytes()
    page,scope,_ = luna.prepare_image(data,'auto','',options())
    assert scope['template_id'] == template['id']
    assert scope['rows'] == rows and scope['columns'] == cols-len(template['excluded_columns'])
    assert len(page['cells']) == cols*rows
    assert not any(cell['text'] for cell in page['cells'])
    wrong = 'composition_600' if cols == 20 else 'composition_400'
    with pytest.raises(luna.HTTPException) as failure:
        luna.prepare_image(data,wrong,'',options())
    assert failure.value.detail['code'] == 'grid_mismatch'


@pytest.mark.parametrize('template', luna.templates(), ids=lambda t:t['id'])
def test_geometry_owns_addresses_even_for_skipped_columns_and_punctuation(template):
    cols, rows = luna.grid_keys(template)
    cells = build_grid(template)
    for c in cells:
        c['excluded'] = c['column'] in template['excluded_columns']
        c['blank'] = c['column'] != int(cols[0][1:]) or c['row'] not in (2, 5, 6)
    slots = luna.reading_slots({'cells':list(reversed(cells)), 'template':template})
    assert slots == {'right01':[(cols[0],r) for r in ['r02','r05','r06']]}
    schema = luna.transcription_schema(slots).model_json_schema()['properties']['right01']
    assert schema['minItems']==schema['maxItems']==3
    values = {'right01':['雨','水。',None]}
    grid = luna.expand_columns(template,slots,values)
    assert [grid[cols[0]][r] for r in rows[:7]] == ['', '', '雨', '', '', '水。', None]
    with pytest.raises(luna.GridMismatch, match='第 6 格'):
        luna.expand_columns(template,slots,{'right01':['雨','水 水',None]})


def test_comment_preserves_source_and_checks_anchor():
    text = '我聽見水聲。我聽見雨聲。'
    comment = dict(paragraph=1,quote='雨聲',note='滴在哪裡？',reason='試著找出聲音的來處。')
    for quote, expected in [('雨聲', False), ('我聽見', True), ('下雨', True)]:
        review = luna.ManuscriptReview(marks=[],suggestions=[{**comment,'quote':quote}],
                                       focus=[],idioms=[],improvements=[])
        page = {}
        luna.apply_review(page,options(),review,[text],[[]],[])
        result = page['essay_markup']
        assert result['original_text'] == text
        assert result['suggestions']==[comment['note']]
        note, = result['comments']
        assert note['needs_review'] is expected
        if not expected:
            assert text[note['start']:note['end']] == quote


@pytest.mark.parametrize('template', luna.templates(), ids=lambda t:t['id'])
def test_strip_order_and_roundtrip(template):
    cols, rows = luna.grid_keys(template)
    cells = build_grid(template)
    for cell in cells:
        cell['excluded'] = cell['column'] in template['excluded_columns']
        cell['blank'] = cell['column'] in (1, 3) or cell['row'] in (0, 5)
    page = {'template':template, 'cells':list(reversed(cells))}
    lines = luna.strip_slots(luna.reading_slots(page))
    ordered = [(c, r) for c in cols if c not in ('c01','c03') for r in rows if r not in ('r00','r05')]
    assert [addr for line in lines.values() for addr in line] == ordered
    assert len(lines['L01']) == 15
    identity = {addr:str(i) for i,addr in enumerate(ordered)}
    values = {key:[identity[addr] for addr in line] for key,line in lines.items()}
    grid = luna.expand_columns(template, lines, values)
    for c in cols:
        for r in rows:
            assert grid[c][r] == identity.get((c,r), '')
    values['L02'].pop()
    with pytest.raises(luna.GridMismatch, match='分行圖 L02'):
        luna.expand_columns(template,lines,values)


def test_strips_keep_ink_upright_and_outside_pixels_private():
    template = next(t for t in luna.templates() if t['columns'] == 24)
    cells = build_grid(template)
    for c in cells:
        c['excluded'] = c['column'] == 23
        c['blank'] = c['column'] not in (22,21) or c['row'] != 1
    lines = luna.strip_slots(luna.reading_slots({'template':template,'cells':cells}))
    assert lines == {'L01':[('c22','r01'), ('c21','r01')]}
    raw = np.full((1500,1440),255,dtype=np.uint8)
    raw[:,23*60:] = 1
    raw[65:71,22*60+8:22*60+14] = 2
    raw[104:110,21*60+40:21*60+46] = 3
    image = luna.render_strips(raw,cells,lines)
    assert not (image==1).any()
    first, second = (np.argwhere(image==ink) for ink in (2,3))
    assert len(first) == len(second) == 36
    assert first[:,1].max() < second[:,1].min() and first[:,0].max() < second[:,0].min()
    values = luna.expand_columns(template, lines, {'L01':['天。','']})
    assert values['c22']['r01']=='天。' and values['c21']['r01'] is None


def test_auto_review_routes_identical_sentences_to_their_own_page():
    pages = []
    for template in luna.templates()[:2]:
        cols, rows = luna.grid_keys(template)
        grid = {c:dict.fromkeys(rows, '') for c in cols}
        grid[cols[0]].update(zip(rows[2:], '我以經到家。'))
        pages.append({'template_id':template['id'], 'columns':grid})
    opts = luna.Options(level='auto', genre='other', title='', instructions='')
    draft = luna.TextDraft(**pages[0], options=opts, continuations=pages[1:])
    chunks, content = luna.draft_text(draft)
    payload = json.loads(content)
    assert payload['題目'] == payload['修改要求'] == ''
    assert [(p['頁'], p['段號']) for p in payload['原稿']] == [(1,1), (2,2)]
    response = luna.ManuscriptReview(marks=[{
        'paragraph':2, 'quote':'以經', 'kind':'edit', 'replacement':'已經', 'reason':'錯字'
    }], improvements=[], focus=[], suggestions=[], idioms=[])
    first, second = luna.page_reviews(chunks, draft, response)
    assert first['original_text'] == second['original_text'] == '我以經到家。'
    assert first['level'] == second['level'] == 'auto'
    assert not first['marks']
    mark, = second['marks']
    assert mark['paragraph'] == 1 and mark['cell_ids'] == [cols[0] + '_r03']
    assert mark['quote'] == '以' and mark['replacement'] == '已'


def test_idioms_are_checked_across_pages_before_local_anchoring():
    text = '我拿到禮物，非常開心。'
    note = dict(paragraph=2, quote=text, term='心花怒放', meaning='非常高興',
                location='非常開心寫出收到禮物的心情。', rewrite='我拿到禮物，心花怒放。')
    response = luna.ManuscriptReview(marks=[], improvements=[], focus=[], suggestions=[], idioms=[note, note])
    draft = luna.TextDraft(template_id=luna.templates()[0]['id'], columns={}, options=options())
    for opening, count in [('大家都心花怒放。', 0), ('今天發禮物。', 1)]:
        chunks = [({}, [p], [[]], []) for p in (opening, text)]
        first, second = luna.page_reviews(chunks, draft, response)
        assert not first['idioms']
        assert len(second['idioms']) == count
        if count:
            assert second['idioms'][0]['paragraph'] == 1
            assert second['idioms'][0]['quote'] == text


def test_blank_page_never_issues_consent_ticket(tmp_path):
    url = 'http://127.0.0.1:18771'
    client = TestClient(create_site(18771,LocalSettings(tmp_path/'private')),base_url=url,
        client=('127.0.0.1',5454),
        headers={'Origin':url,'Sec-Fetch-Site':'same-origin','X-Local-Intent':'workbench'})
    session = client.post('/api/local/session', json={}).json()
    image = np.full((1241,1241), 255, np.uint8)
    image[20:-20:60,20:-20] = image[20:-20,20:-20:60] = 0
    response = client.post('/api/luna/prepare',
        files={'file':('empty.png',cv2.imencode('.png',image)[1].tobytes(),'image/png')},
        data={'template_id':'auto','corners':'','options':options().model_dump_json()},
        headers={'X-Local-Session':session['session'],'X-CSRF-Token':session['csrf']})
    assert response.status_code == 422 and response.json()['detail']['code'] == 'empty_page'
    assert 'ticket' not in response.json()


def test_literal_transcription_and_unreadable_cells_stay_separate():
    template = luna.templates()[0]
    cols, rows = luna.grid_keys(template)
    values = ['以','經','，','兩','把','傘','。','因','該',None,'回','來','。']
    slots = {'L01':[(cols[0], r) for r in rows[2:2+len(values)]]}
    columns = luna.expand_columns(template, slots, {'L01':values})
    assert [columns[c][r] for c,r in slots['L01']] == values
    draft = luna.TextDraft(template_id=template['id'], options=options(), columns=columns)
    chunks, text = luna.draft_text(draft)
    assert json.loads(text)['原稿'][0]['文字'] == '以經，兩把傘。因該〔待核對〕回來。'
    page, paragraphs, _, _ = chunks[0]
    before = [(cell['cell_id'], cell['text'], cell['raw_text']) for cell in page['cells']]
    assert paragraphs == ['以經，兩把傘。因該回來。']
    response = luna.ManuscriptReview(marks=[
        dict(paragraph=1, quote='以經', replacement='已經', kind='edit', reason='同音字'),
        dict(paragraph=1, quote='回', replacement='', kind='edit', reason='刪字'),
    ], improvements=[], focus=[], suggestions=[], idioms=[])
    review, = luna.page_reviews(chunks, draft, response)
    assert review['original_text'] == paragraphs[0]
    assert [(m['kind'],m['replacement']) for m in review['marks']] == [('replace','已')]
    assert review['discarded'] == 1
    assert before == [(c['cell_id'],c['text'],c['raw_text']) for c in page['cells']]
    assert all(c['text']==c['ocr_text']==c['raw_text'] for c in page['cells'] if c['column'] not in template['excluded_columns'])


def test_food_spelling_marks_single_cell_without_touching_area_or_unreadable_word():
    from app.services.essay_annotations import spelling_marks
    paragraphs = ['讓們義大利面看誰疊的最高。義大利面積大。', '他煮了義大利面。']
    owners = [[f'cell-{i}' for i in range(len(text))] for text in paragraphs]
    end = paragraphs[1].index('面')
    uncertain = [luna.UncertainRange(paragraph=2, start=end-1, end=end+1)]
    mark, = spelling_marks(paragraphs, owners, uncertain)
    position = paragraphs[0].index('面')
    assert mark['quote'] == '面' and mark['replacement'] == '麵'
    assert mark['cell_ids'] == [owners[0][position]]
    assert mark['start'] == position and mark['end'] == position + 1


def test_grammar_requires_context_and_a_single_readable_cell():
    def marks(text, gaps=()):
        return list(luna.grammar_marks([text], [list(range(len(text)))], gaps))
    text = '誰疊的最高。滿滿的的中藥材。'
    assert [(m['kind'],m['replacement']) for m in marks(text)] == [('replace','得'),('delete','')]
    assert not marks('的的確確是有目的的。跑的最高紀錄。')
    assert not marks('疊的最高。',[luna.UncertainRange(paragraph=1,start=1,end=2)])
    assert not list(luna.grammar_marks(['疊的最高。'],[[0,0,1,2,3]],[]))


def test_parallel_tickets_are_independent_single_use():
    from types import SimpleNamespace
    req = SimpleNamespace(url=SimpleNamespace(path="/api/luna/prepare-text"), state=SimpleNamespace(luna={}), headers={'x-luna-consent':'grade-text-paid'})
    tickets = [luna.issue_ticket(req, digest) for digest in (b'first', b'second')]
    for token, expected in zip(reversed(tickets), (b'second',b'first')):
        req.headers['x-luna-ticket'] = token
        assert luna.claim_ticket(req,'grade-text-paid') == expected
        with pytest.raises(luna.HTTPException) as expired:
            luna.claim_ticket(req,'grade-text-paid')
        assert expired.value.status_code == 409
