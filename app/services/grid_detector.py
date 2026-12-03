from app.services.roi_detector import body_roi


def build_grid(template):
    x0, y0, x1, y1 = body_roi(template)
    cells = []
    for column in range(template["columns"]):
        for row in range(template["rows"]):
            bbox = [round(x0+(x1-x0)*column/template["columns"]),
                    round(y0+(y1-y0)*row/template["rows"]),
                    round(x0+(x1-x0)*(column+1)/template["columns"]),
                    round(y0+(y1-y0)*(row+1)/template["rows"])]
            cells.append(dict(cell_id=f"c{column:02d}_r{row:02d}", column=column, row=row,
                bbox=bbox, normalized_bbox=[bbox[0]/template["width"],bbox[1]/template["height"],bbox[2]/template["width"],bbox[3]/template["height"]],
                raw_text="", text="", confidence=None, blank=False, needs_review=True))
    return cells
