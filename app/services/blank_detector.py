import cv2
import numpy as np

from app.services.cell_segmenter import crop_cell


def content_mask(image, template):
    """Identify printed lines across cells, without altering the original OCR image."""
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    ink = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
    cw = round(template['width'] / template['columns'])
    ch = round(template['height'] / template['rows'])
    horizontal = cv2.morphologyEx(ink, cv2.MORPH_OPEN,
        cv2.getStructuringElement(cv2.MORPH_RECT, (cw * 2, 1)))
    vertical = cv2.morphologyEx(ink, cv2.MORPH_OPEN,
        cv2.getStructuringElement(cv2.MORPH_RECT, (1, ch * 3)))
    grid = cv2.dilate(cv2.bitwise_or(horizontal, vertical), np.ones((3, 3), np.uint8))
    lines = cv2.HoughLinesP(ink, 1, np.pi / 180, threshold=80,
        minLineLength=cw * 2, maxLineGap=round(cw * .2))
    if lines is not None:
        for x0, y0, x1, y1 in lines[:, 0]:
            dx, dy = abs(x1 - x0), abs(y1 - y0)
            if (dx >= cw * 2 and dy <= dx * .03) or (dy >= ch * 3 and dx <= dy * .03):
                cv2.line(grid, (x0, y0), (x1, y1), 255, 5)
    return cv2.subtract(ink, grid)


def is_blank(crop, threshold, ink_mask=None, small_marks=True):
    if ink_mask is None:
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        ink = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
    else:
        ink = ink_mask
    return _ink_strength(ink, threshold, small_marks, ink_mask is not None) == 0


def _ink_strength(ink, threshold, small_marks=True, masked=True):
    """Separate isolated specks/possible punctuation from full strokes."""
    # Residual printed grid edges must not turn otherwise empty cells into text.
    h,w = ink.shape
    # A long central stroke can be the handwritten character 一. Only clean edges.
    horizontal = cv2.morphologyEx(ink,cv2.MORPH_OPEN,
        cv2.getStructuringElement(cv2.MORPH_RECT,(max(3,round(w*.4)),1)))
    band = max(1,round(h*.12))
    horizontal[band:-band,:] = 0
    vertical = cv2.morphologyEx(ink,cv2.MORPH_OPEN,
        cv2.getStructuringElement(cv2.MORPH_RECT,(1,max(3,round(h*.85)))))
    vertical[:,round(w*.3):round(w*.9)] = 0
    # A skewed gutter edge may not survive a straight morphological opening.
    # This mask is used only for blank detection; original OCR crops stay untouched.
    lines = cv2.HoughLinesP(ink,1,np.pi/180,threshold=max(3,round(h*.5)),
        minLineLength=round(h*.75),maxLineGap=round(h*.15))
    if lines is not None:
        for x0,y0,x1,y1 in lines[:,0]:
            near_edge = max(x0,x1)<w*.3 or min(x0,x1)>w*.9
            if near_edge and abs(x1-x0)<=max(2,round(w*.05)) and abs(y1-y0)>=round(h*.75):
                cv2.line(vertical,(x0,y0),(x1,y1),255,max(3,round(w*.08)))
    ink = cv2.subtract(ink,cv2.bitwise_or(horizontal,vertical))
    if not masked:
        return 2 if cv2.countNonZero(ink) / ink.size >= threshold else 0
    # Tiny punctuation occupies less area than a character. Retain compact ink
    # components rather than discarding every cell below the density threshold.
    _, _, stats, centers = cv2.connectedComponentsWithStats(ink, 8)
    minimum = max(3, round(ink.size * threshold / (4 if small_marks else 1)))
    strength = 0
    for (x,y,width,height,area), center in zip(stats[1:], centers[1:]):
        # Oversized title lettering can spill a short fragment across a boundary.
        # It belongs to the neighbouring title cell, not an additional title glyph.
        if (not small_marks and width < w * .12 and height < h * .5
                and (y <= band or y + height >= h - band)):
            continue
        if (x < 3 or x + width > w - 3) and height >= h * .4 and width < w * .12:
            continue
        if area >= minimum and 2 < center[0] < w - 2 and 2 < center[1] < h - 2:
            if area >= ink.size * threshold * 1.25 or max(width/w,height/h) >= .27:
                return 2
            strength = 1
    return strength


def mark_occupancy(cells, mask, threshold):
    """Keep tiny trailing marks next to writing, never propagate a chain of dust.

    An ink speck in an otherwise blank region can be as big as a punctuation
    mark. Use the preceding writing cell, including across a column break.
    Only the OCR slot list changes. All original polygons and ink are retained.
    """
    previous = 0
    for cell in sorted(cells, key=lambda c: (-c['column'], c['row'])):
        body = not cell['excluded']
        current = _ink_strength(crop_cell(mask, cell['bbox']), threshold, body)
        cell['blank'] = current == 0 or (body and current == 1 and previous != 2)
        previous = current if body else 0
