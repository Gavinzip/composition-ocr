"""Anchor comments to single, exact spans of the recognized original."""

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from typing_extensions import Annotated


class ProposedMark(BaseModel):
    model_config = ConfigDict(extra='forbid')
    paragraph: int = Field(ge=1, le=80)
    quote: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=28)]
    kind: Literal['edit', 'verify']
    replacement: str = Field(max_length=28)
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=180)]


class UncertainRange(BaseModel):
    paragraph: int = Field(ge=1, le=80)
    start: int = Field(ge=0, lt=8000)
    end: int = Field(ge=1, le=8000)


def narrow_replacement(before, after):
    """Keep shared context off the teacher's mark."""
    start = 0
    stop, after_stop = len(before), len(after)
    while start < min(stop, after_stop) and before[start] == after[start]:
        start += 1
    while stop > start and after_stop > start and before[stop - 1] == after[after_stop - 1]:
        stop -= 1
        after_stop -= 1
    return start, stop, after[start:after_stop]


def anchor_marks(proposals, paragraphs, uncertain):
    marks = []
    discarded = 0
    for mark in proposals:
        if mark.paragraph > len(paragraphs):
            discarded += 1
            continue
        paragraph = paragraphs[mark.paragraph - 1]
        start = paragraph.find(mark.quote)
        if start == -1 or paragraph.find(mark.quote, start + 1) != -1:
            discarded += 1
            continue
        end = start + len(mark.quote)
        kind = 'verify'
        replacement = ''
        if mark.kind == 'edit':
            replacement = mark.replacement.strip()
            left, right, replacement = narrow_replacement(mark.quote, replacement)
            end = start + right
            start += left
            kind = 'replace'
            if start == end:
                if not replacement:
                    discarded += 1
                    continue
                kind = 'insert'
                if end == 0:
                    discarded += 1
                    continue
                start, end = end - 1, end
            elif not replacement:
                kind = 'delete'
        if end - start > (2 if kind == 'delete' else 6) or len(replacement) > 8:
            discarded += 1
            continue
        low_evidence = any(
            item.paragraph == mark.paragraph and start < item.end and end > item.start
            for item in uncertain
        )
        if any(item['paragraph'] == mark.paragraph and start < item['end'] and end > item['start'] for item in marks):
            discarded += 1
            continue
        if low_evidence:
            kind, replacement = 'verify', ''
        marks.append({
            'paragraph': mark.paragraph, 'start': start, 'end': end,
            'quote': paragraph[start:end], 'kind': kind, 'replacement': replacement,
            'reason': '這個位置的掃描字形待核對，請比對原稿。' if low_evidence else mark.reason,
        })
    marks.sort(key=lambda x: (x['paragraph'], x['start']))
    return marks, discarded


# Match the complete food name at a word or activity boundary. The source can
# also contain 義大利面積 or 義大利面臨, where 面 belongs to the next word.
ITALIAN_NOODLES = re.compile(
    r"[義意]大利面(?=$|[\s，。、；：！？…」』）]|看誰|疊|拌|下鍋|加醬|條|很好吃)"
)


# Match context as well as the target. Never edit across uncertain OCR cells.
LOCAL_EDITS = (
    (r'(?P<target>以)經(?=到|是|有|完|把|看|走|吃|在|做|去|來|離|學|過)', '已', '表示事情已發生，用「已經」。'),
    (r'(?P<target>錯)折(?=感|使|讓|後)', '挫', '碰到困難或失敗用「挫折」。'),
    (r'迫不(?P<target>急)待', '及', '來不及等待，寫成「迫不及待」。'),
    (r'再接再(?P<target>勵)', '厲', '繼續努力的成語是「再接再厲」。'),
    (r'(?:噴灑|施用|殘留|不噴|不用|使用)(?P<target>濃)藥', '農', '用在農作物上的藥劑稱作農藥。'),
    (r'(?:跑|跳|疊|爬|飛|站|游|舉|唱)(?P<target>的)最(?:高|快|遠|低|慢|好)(?=$|[，。！、？]|再來|就|才)', '得', '動作後面說明程度，用「得」。'),
    (r'(?:下次|下回)(?:還能|希望能|能|可以|還可以)(?P<target>在)(?:來|去|看到|見到|參加)(?=$|[，。！？]|這次|一次)', '再', '表示下一次重做同一件事，用「再」。'),
    (r'(?:了|過|完|分|鐘|天|時|秒)(?P<target>之)又(?:去|來|回|到)了', '+後', '「之後」銜接前後發生的事情。'),
    (r'(?<![的目])的(?P<target>的)(?!的|確|士|話|目|時候)', '', '連續兩個結構助詞重複，刪去一個。'),
)


def grammar_marks(paragraphs, owners, uncertain):
    for number, text in enumerate(paragraphs, 1):
        for pattern, replacement, reason in LOCAL_EDITS:
            for match in re.finditer(pattern, text):
                if any(g.paragraph==number and match.start() <= g.end and match.end() >= g.start for g in uncertain):
                    continue
                start,end=match.span('target')
                ids=list(dict.fromkeys(owners[number-1][start:end]))
                if ids and len(ids)==1 and owners[number-1].count(ids[0])==1:
                    yield dict(paragraph=number, start=start, end=end, quote=text[start:end],
                               kind='insert' if replacement.startswith('+') else 'replace' if replacement else 'delete',
                               replacement=replacement.lstrip('+'), reason=reason, cell_ids=ids, evidence='local_grammar')


def spelling_marks(paragraphs, owners, uncertain):
    """Confirm a food-name spelling and emit only the existing character's cell."""
    marks = []
    for number, paragraph in enumerate(paragraphs, 1):
        for match in ITALIAN_NOODLES.finditer(paragraph):
            span_start, end = match.span()
            if any(gap.paragraph == number and span_start < gap.end and end > gap.start
                   for gap in uncertain):
                continue
            start = end - 1
            ids = list(dict.fromkeys(owners[number - 1][start:end]))
            if ids:
                marks.append(dict(paragraph=number, start=start, end=end, quote='面',
                                  kind='replace', replacement='麵',
                                  reason='食物名稱「義大利麵」的麵用麥部。',
                                  cell_ids=ids, evidence='taiwan_spelling'))
    return marks


def prefer_spelling(marks, spelling):
    kept = [m for m in marks if not any(
        s['paragraph'] == m['paragraph'] and s['start'] < m['end'] and s['end'] > m['start']
        and (s.get('kind') == 'insert') == (m.get('kind') == 'insert')
        for s in spelling
    )]
    return sorted([*kept, *spelling], key=lambda mark: (mark['paragraph'], mark['start']))
