"""Lay out actual ink crops in reading order. Addresses never leave the device."""
import cv2
import numpy as np

from app.services.cell_segmenter import crop_cell

LINE_LENGTH = 15
GROUP = 5


def strip_slots(columns):
    addresses = [address for column in columns.values() for address in column]
    return {f'L{i // LINE_LENGTH + 1:02d}': addresses[i:i+LINE_LENGTH]
            for i in range(0, len(addresses), LINE_LENGTH)}


def render_strips(normalized, cells, lines):
    """Copy each crop upright, with gutters every five squares and a separate line label."""
    bounds = {cell['cell_id']: cell['bbox'] for cell in cells if not cell['excluded']}
    width = max(map(len, lines.values()))
    step, height, label, gap = 60, 72, 82, 12
    size = (height*len(lines), label + step*width + gap*((width-1)//GROUP) + 8)
    sheet = np.full((*size, *normalized.shape[2:]), 255, dtype=normalized.dtype)
    for index, (key, addresses) in enumerate(lines.items()):
        top = index * height
        sheet[top:top+height, :label-8] = 240
        cv2.putText(sheet, key, (10, top+45), cv2.FONT_HERSHEY_SIMPLEX,
                    .86, (58, 58, 58), 2, cv2.LINE_AA)
        sheet[top, :] = 192
        for i, (col, row) in enumerate(addresses):
            crop = crop_cell(normalized, bounds[col+'_'+row])
            h, w = crop.shape[:2]
            x = label + i*step + (i//GROUP)*gap + (step-w)//2
            y = top + (height-h)//2
            sheet[y:y+h, x:x+w] = crop
    return sheet
