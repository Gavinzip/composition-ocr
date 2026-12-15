"""One numbered model image, with each body square at a known coordinate."""

import base64
import cv2
import numpy as np

from app.services.cell_segmenter import crop_cell

STEP, EDGE, TILE = 72, 16, 56
ORIGIN = EDGE + STEP
INSET = (STEP - TILE) // 2


def render(image, cells, slots):
    height = len(slots)
    width = len(next(iter(slots.values())))
    bounds = {c["cell_id"]: c["bbox"] for c in cells if not c["excluded"]}
    w, h = (width + 1) * STEP + 2 * EDGE, (height + 1) * STEP + 2 * EDGE
    sheet = np.full((h, w, 3), 255, np.uint8)
    sheet[EDGE:ORIGIN, EDGE:-EDGE] = sheet[EDGE:-EDGE, EDGE:ORIGIN] = (237, 233, 230)

    def label(s, x, y):
        font = cv2.FONT_HERSHEY_SIMPLEX
        (tw, th), _ = cv2.getTextSize(s, font, 0.81, 2)
        cv2.putText(
            sheet,
            s,
            (x - tw // 2, y + th // 2),
            font,
            0.81,
            (39, 36, 32),
            2,
            cv2.LINE_AA,
        )

    for j in range(width):
        label(f"{j + 1:02}", ORIGIN + STEP * j + STEP // 2, EDGE + STEP // 2)
    for i, (key, addresses) in enumerate(slots.items()):
        label(key, EDGE + STEP // 2, ORIGIN + STEP * i + STEP // 2)
        for j, (col, row) in enumerate(addresses):
            tile = crop_cell(image, bounds[col + "_" + row])
            x, y = ORIGIN + INSET + j * STEP, ORIGIN + INSET + i * STEP
            sheet[y : y + TILE, x : x + TILE] = cv2.resize(
                tile, (TILE, TILE), interpolation=cv2.INTER_AREA
            )
    for i in range(max(width, height) + 2):
        color = (148, 134, 118) if i % 5 == 1 else (197, 190, 180)
        pos = EDGE + i * STEP
        if i <= width + 1:
            sheet[EDGE : h - EDGE + 1, pos] = color
        if i <= height + 1:
            sheet[pos, EDGE : w - EDGE + 1] = color
    return "data:image/png;base64," + base64.b64encode(
        cv2.imencode(".png", sheet)[1]
    ).decode("ascii")
