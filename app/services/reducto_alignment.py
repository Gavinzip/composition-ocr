"""Restore numbered table rows using ink, bounding boxes and punctuation geometry."""

from collections import defaultdict
import html
import math
import re
import cv2
import numpy as np
from app.services.numbered_grid import STEP, ORIGIN, INSET, TILE


def clean(s):
    return html.unescape(re.sub(r"<[^>]*>", "", s)).strip()


def tokens(s, n):
    s = re.sub(r"\s+", "", s)
    opts = [list(s), re.findall(r"[A-Za-z]+|\d+(?:\.\d+)?|.", s)]
    return min(opts, key=lambda t: abs(len(t) - n))


def table(s, width):
    out = []
    occupied = set()
    for i, r in enumerate(re.findall(r"<tr.*?>(.*?)</tr>", s, re.S)):
        cells = []
        j = 0
        for attr, content in re.findall(r"<t[hd]([^>]*)>(.*?)</t[hd]>", r, re.S):
            while (i, j) in occupied:
                cells.append("")
                j += 1

            def span(k):
                m = re.search(k + r'=["\x27]?(\d+)', attr)
                return max(1, min(int(m[1]), 64)) if m else 1

            a = span("colspan")
            b = span("rowspan")
            t = clean(content)
            parts = tokens(t, a)
            if j == 1 and a >= width - 1:
                # A merged row has no reliable internal positions. Retain the sequence
                # for alignment, but never put the entire string into one square.
                cells += [t]
            else:
                cells += parts if len(parts) == a else [t] + [""] * (a - 1)
            occupied.update(
                (y, x) for y in range(i + 1, i + b) for x in range(j, j + a)
            )
            j += a
        out.append(cells)
    return out


pun = "，。、；：「」『』！？（）…～"
symbols = pun + ",.?!:;()〃○□／\\︑︐﹑﹐“”‘’—"


def norm(x):
    return (x or "").translate(str.maketrans(",.!?;:()", "，。！？；：（）"))


def shape(cell):
    # Detect single strokes by area, slant and enclosed loops, without using transcripts.
    im = (cell < 147).astype("uint8")
    n, labels, stats, _ = cv2.connectedComponentsWithStats(im)
    keep = [
        i
        for i in range(1, n)
        if stats[i, 4] >= 6
        and (
            stats[i, 0] + stats[i, 2] > 3
            and stats[i, 1] + stats[i, 3] > 3
            and stats[i, 0] < 53
            and stats[i, 1] < 53
        )
    ]
    if not keep:
        return "", False
    mask = np.isin(labels, keep).astype("uint8")
    y, x = np.nonzero(mask)
    w = int(np.ptp(x)) + 1
    h = int(np.ptp(y)) + 1
    if len(keep) > 3 or w > 34 or h > 36 or len(y) > 315:
        return "", False
    _, hier = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    holes = [cv2.contourArea(c) for i, c in enumerate(_) if hier[0][i, 3] >= 0]
    if (
        max(holes, default=0) >= 8
        and len(keep) == 1
        and 0.5 < w / h < 1.75
        and max(w, h) <= 26
    ):
        return "。", True
    if len(keep) == 2 and w <= 9 and h >= 14:
        return "", True
    if len(keep) != 1:
        return "", max(w, h) < 19
    if h < 6 or w / h > 2.6:
        return "", max(w, h) <= 13
    slope = np.mean((x - x.mean()) * (y - y.mean())) / max(y.var(), 1)
    if 0.22 < slope < 1.75 and w / h < 1.8:
        return "、", True
    if -1.5 < slope < -0.10 and w / h < 1.2:
        return "，", True
    return "", max(w, h) <= 23 or w <= 9


def align(seq, anchors, n):
    # Needleman-Wunsch alignment against high-confidence anchored positions.
    dp = {(0, 0): (0, [])}
    for i in range(n + 1):
        for j in range(len(seq) + 1):
            if not (i + j):
                continue
            opts = []
            if i * j:
                val, ls = dp[i - 1, j - 1]
                a = anchors.get(i - 1)
                opts.append(
                    (
                        val
                        + (0 if not a else 2 if norm(a) == norm(seq[j - 1]) else -1),
                        ls + [seq[j - 1]],
                    )
                )
            if i:
                val, ls = dp[i - 1, j]
                opts.append((val - 2.5, ls + [None]))
            if j:
                val, ls = dp[i, j - 1]
                opts.append((val - 2.5, ls))
            dp[i, j] = max(opts, key=lambda z: z[0])
    return dp[n, len(seq)][1]


def word_anchors(result, ink, im):
    h, w = im.shape
    votes = defaultdict(set)
    for word in (result.get("ocr") or {}).get("words", []):
        box = word.get("bbox")
        text = re.sub(r"\s+", "", word.get("text") or "")
        if not box or not text or (word.get("confidence", 1) or 0) < 0.75:
            continue
        left = (w * box["left"] - ORIGIN) / STEP
        right = left + w * box["width"] / STEP
        row = math.floor((h * (box["top"] + 0.5 * box["height"]) - ORIGIN) / STEP)
        if not 0 <= row < len(ink) or right <= 0 or h * box["height"] > 1.3 * STEP:
            continue
        if left < 0:
            if not re.match("^[Cc][0-9Oo]{2}", text):
                continue
            text = text[3:]
        ids = [j for j in ink[row] if left - 0.07 <= j + 0.5 <= right + 0.07]
        if len(ids) == len(text):
            for j, ch in zip(ids, text):
                votes[row, j].add(ch)
    return {k: next(iter(v)) for k, v in votes.items() if len(v) == 1}


def place(row, ids, width):
    if len(row) == 1:
        return list(row[0]) if len(row[0]) == len(ids) else [""] * len(ids)
    raw = (row + [""] * width)[:width]
    parts = [v.strip() for v in raw if v and not re.fullmatch(r"[_.\- ]{2,}", v)]
    choices = [
        parts,
        [s for v in parts for s in v.split()],
        [s for v in parts for s in re.findall(r"[a-zA-Z]+|\d+(?:\.\d+)?|[^\s]", v)],
        [s for v in parts for s in v if not s.isspace()],
    ]
    for seq in choices:
        if len(seq) == len(ids):
            return seq
    return [raw[j] for j in ids]


def restore(result, ink_rows, im, height, width):
    if im.shape != ((height + 1) * STEP + 32, (width + 1) * STEP + 32):
        raise ValueError
    ink = [[j - 1 for j in ink_rows.get(f"right{i + 1:02}", [])] for i in range(height)]
    words = word_anchors(result, ink, im)
    rows = {}
    for chunk in result["chunks"]:
        for block in chunk["blocks"]:
            for r in table(block["content"], width):
                if not r or not re.fullmatch(r"C\d\d", r[0]):
                    continue
                if r[0] in rows:
                    raise ValueError
                rows[r[0]] = r[1:]
    output = {}
    for i, ids in enumerate(ink):
        key = f"C{i + 1:02}"
        line = output[key] = [""] * width
        if not ids:
            continue
        # Missing or merged table cells require independent position evidence.
        row = rows.get(key, [])
        before = place(row, ids, width)
        anchors = {k: words[i, j] for k, j in enumerate(ids) if (i, j) in words}
        for k, a in anchors.items():
            if not before[k] or len(before[k]) > 1:
                before[k] = a
        seq = tokens("".join(row), len(ids))
        if len(seq) > width * 4:
            raise ValueError
        after = align(seq, anchors, len(ids))

        def support(values):
            return sum(norm(values[k]) == norm(a) for k, a in anchors.items())

        if support(after) >= max(5, 4 + support(before)):
            before = [v or anchors.get(k) for k, v in enumerate(after)]
        for k, j in enumerate(ids):
            ch = before[k] or ""
            a = anchors.get(k, "")
            y, x = ORIGIN + INSET + i * STEP, ORIGIN + INSET + j * STEP
            sig, _ = shape(im[y : y + TILE, x : x + TILE])
            if ch and ch in symbols:
                if norm(ch) in pun:
                    ch = norm(ch)
                elif sig and (not a or norm(a) == sig or ch in "〃○\\"):
                    ch = sig
            elif ch and sig and norm(a) == sig:
                ch = sig
            line[j] = ch or after[k] or None
    return output
