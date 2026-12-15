from collections import defaultdict
import numpy as np
from app.services.cell_segmenter import crop_cell


REVIEW_POLICY = 'minimal_evidence_v3'
OCR_REASONS = {'', '單格字形或信心待確認', '整欄與單格結果不一致；保留原格位',
               '整欄字數不符；未順移字元', '整欄與單格結果不同；保留原格位',
               '整欄候選對齊不明；保留原格位', '整欄漏辨此格；保留原格位'}


def align_candidates(tokens, text):
    """Consider every minimum edit alignment; never move the located cell text."""
    n, m = len(tokens), len(text)
    prefix = [[0] * (m + 1) for _ in range(n + 1)]
    suffix = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n + 1): prefix[i][0] = suffix[n-i][m] = i
    for j in range(m + 1): prefix[0][j] = suffix[n][m-j] = j
    for i in range(n):
        for j in range(m):
            prefix[i+1][j+1] = min(prefix[i][j+1]+1, prefix[i+1][j]+1,
                                    prefix[i][j]+(tokens[i] != text[j]))
    for i in range(n-1, -1, -1):
        for j in range(m-1, -1, -1):
            suffix[i][j] = min(suffix[i+1][j]+1, suffix[i][j+1]+1,
                               suffix[i+1][j+1]+(tokens[i] != text[j]))
    cost = prefix[n][m]
    candidates = [set() for _ in tokens]
    for i in range(n):
        for j in range(m + 1):
            if prefix[i][j]+1+suffix[i+1][j] == cost:
                candidates[i].add(None)
            if j < m and prefix[i][j]+(tokens[i] != text[j])+suffix[i+1][j+1] == cost:
                candidates[i].add(text[j])
    return candidates, cost


def apply_vision_context(cells, transcription):
    """Only unique consensus alignments; never fill or move a grid cell."""
    ordered=sorted((c for c in cells if c.get('text') and (not c.get('excluded') or c.get('role')=='title')),key=lambda c:(-c['column'],c['row']))
    owners=[]; tokens=[]
    for cell in ordered:
        for char in cell['text']: owners.append(cell); tokens.append(char)
    reference=''.join(char for char in transcription if not char.isspace())
    options,distance=align_candidates(tokens,reference)
    by_cell=defaultdict(list)
    for cell,choices in zip(owners,options): by_cell[cell['cell_id']].append(choices)
    edits=[]
    for cell in ordered:
        if isinstance(cell.get('reference_text'),str) or cell.get('manual_edited'):continue
        choices=by_cell[cell['cell_id']]
        if any(len(choice)!=1 or None in choice for choice in choices):
            cell['vision_alignment']='ambiguous';continue
        candidate=''.join(next(iter(choice)) for choice in choices)
        cell['vision_alignment']='matched' if candidate==cell['text'] else 'different'
        if candidate!=cell['text']:
            edit={'cell_id':cell['cell_id'],'text':candidate,'reason':'原圖全文與格位文字的所有最小對齊一致，修正誤辨字'}
            edits.append(edit)
            cell.update(ai_previous_text=cell['text'],text=candidate,ai_edited=True,needs_review=True,ai_reason=edit['reason'])
        else: cell['needs_review']=False
    return {'edits':edits,'alignment_distance':distance}


def review_columns(cells, columns, template):
    """Localise OCR disagreements, retaining low confidence and custom warnings."""
    for prediction in columns:
        group = sorted((c for c in cells if c['column'] == prediction['column']
                        and not c['blank'] and (not c.get('excluded') or c.get('role') == 'title')),
                       key=lambda c: c['row'])
        candidates, distance = align_candidates([c['raw_text'] for c in group], prediction['raw_text'])
        prediction['alignment_distance'] = distance
        prediction['extra_characters'] = max(0, len(prediction['raw_text']) - len(group))
        prediction['alignment_status'] = 'candidate_only' if distance == 0 else 'needs_review'
        for cell, options in zip(group, candidates):
            custom = cell.get('needs_review') and (cell.get('review_reason', '') not in OCR_REASONS or bool(cell.get('ai_reason')))
            low = cell.get('confidence') is None or cell['confidence'] < template['review_threshold'] or len(cell['raw_text']) != 1
            cell.pop('column_candidate', None)
            cell['column_raw_text'] = prediction['raw_text']
            if len(options) == 1 and None not in options:
                cell['column_candidate'] = next(iter(options))
                cell['column_alignment'] = 'matched' if cell['raw_text'] == cell['column_candidate'] else 'different'
            else:
                cell['column_alignment'] = 'missing' if options == {None} else 'ambiguous'
            trusted_column = prediction.get('confidence', 0) >= template['review_threshold']
            confidence = cell.get('confidence')
            severe = confidence is None or len(cell['raw_text']) != 1 or (
                confidence < .60 and cell['column_alignment'] != 'matched')
            # A moderate score or missed/ambiguous column alone is weak evidence.
            # Keep that evidence available without colouring an unchanged glyph.
            clear_difference = cell['column_alignment'] == 'different' and trusted_column
            cell['needs_review'] = bool(custom or severe or clear_difference)
            if not custom:
                cell['review_reason'] = {'different':'整欄與單格結果不同；保留原格位',
                    'ambiguous':'整欄候選對齊不明；保留原格位',
                    'missing':'整欄漏辨此格；保留原格位'}.get(cell['column_alignment'],
                    '單格字形或信心待確認' if low else '')
                if not cell['needs_review']:cell['review_reason']=''


def recognize_columns(image, cells, template, engine, progress=None):
    groups = defaultdict(list)
    for cell in cells:
        if not cell['blank'] and (not cell.get('excluded') or cell.get('role')=='title'):
            groups[cell['column']].append(cell)
    ordered = [sorted(groups[c], key=lambda v: v['row']) for c in sorted(groups, reverse=True)]
    strips = []
    for group in ordered:
        crops = [crop_cell(image, c['bbox']) for c in group]
        height = max(c.shape[0] for c in crops)
        strips.append(np.concatenate([np.pad(c, ((0,height-c.shape[0]),(0,0),(0,0)),constant_values=255) for c in crops], axis=1))
    active = [c for group in ordered for c in group]
    work_total = len(strips) + len(active)
    # Count actual recognition inputs across both stages; switching stages must not reset the bar.
    def column_progress(indices,total):
        progress('columns',len(indices),total,overall_completed=len(indices),overall_total=work_total,
                 read_positions=[ordered[i][0]['column'] for i in indices])

    def cell_progress(indices,total):
        progress('cells',len(indices),total,overall_completed=len(strips)+len(indices),overall_total=work_total,
                 read_positions=[(active[i]['column'],active[i]['row']) for i in indices])
    column_predictions = engine.recognize(strips,progress=column_progress) if progress else engine.recognize(strips)
    crops=[crop_cell(image,c['bbox']) for c in active]
    predictions = engine.recognize(crops,progress=cell_progress) if progress else engine.recognize(crops)
    if len(column_predictions) != len(ordered) or len(predictions) != len(active):
        raise ValueError('辨識結果數量不符')
    for cell, (text, confidence) in zip(active, predictions):
        cell.update(raw_text=text, text=text, confidence=confidence,
                    needs_review=confidence < template['review_threshold'] or len(text) != 1)
        cell['review_reason'] = '單格字形或信心待確認' if cell['needs_review'] else ''
    results = []
    for group, (text, confidence) in zip(ordered, column_predictions):
        results.append(dict(column=group[0]['column'], raw_text=text, confidence=confidence))
    review_columns(cells, results, template)
    return results
