import cv2
import numpy as np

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


def project_grid(template, inverse, image_width, image_height):
    """Project the fitted grid back onto the uploaded photo for progress display."""
    left, top, right, bottom = body_roi(template)
    right, bottom = min(right, template['width'] - 1), min(bottom, template['height'] - 1)
    columns, rows = template['columns'], template['rows']
    vertical = [[(x, top), (x, bottom)] for x in np.linspace(left, right, columns + 1)]
    horizontal = [[(left, y), (right, y)] for y in np.linspace(top, bottom, rows + 1)]
    lines = cv2.perspectiveTransform(np.float32(vertical + horizontal).reshape(1, -1, 2), inverse)
    lines = (lines / [image_width, image_height]).reshape(-1, 4)
    return {'columns': columns, 'rows': rows, 'lines': np.round(lines, 5).tolist()}


def rectify_lattice(image, cells, template, lattice):
    """Sample the measured quadrilaterals into the existing OCR tile atlas.

    Template coordinates are destinations only. A gap between two columns has
    no source cell and must not be included in the neighbouring character.
    """
    polygons = np.asarray(lattice['polygons'], dtype=np.float32)
    height, width = image.shape[:2]
    if (polygons.shape != (template['columns'], template['rows'], 4, 2)
            or not np.isfinite(polygons).all() or (polygons < 0).any()
            or (polygons > [width - 1, height - 1]).any()):
        raise ValueError('格線交點與稿紙不符')
    atlas = np.full((template['height'], template['width'], 3), 255, np.uint8)
    segments = {}
    for cell in cells:
        quad = polygons[cell['column'], cell['row']]
        if not cv2.isContourConvex(quad) or cv2.contourArea(quad, oriented=True) <= 1:
            raise ValueError('格線交錯，無法確認字格')
        cell['original_polygon'] = quad.tolist()
        x0, y0, x1, y1 = cell['bbox']
        w, h = x1 - x0, y1 - y0
        target = np.float32([[0, 0], [w-1, 0], [w-1, h-1], [0, h-1]])
        transform = cv2.getPerspectiveTransform(quad, target)
        atlas[y0:y1, x0:x1] = cv2.warpPerspective(image, transform, (w, h))
        for i in range(4):
            a, b = tuple(quad[i-1]), tuple(quad[i])
            segments[tuple(sorted((a, b)))] = (*a, *b)
    lines = np.array(list(segments.values())) / [width, height, width, height]
    layout = {'columns': template['columns'], 'rows': template['rows'],
              'lines': np.round(lines, 6).tolist(), 'method': 'printed_intersections'}
    return atlas, layout
