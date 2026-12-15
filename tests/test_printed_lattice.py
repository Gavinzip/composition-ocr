"""Geometry-only regression tests. No private scans or OCR services needed."""
import cv2
import numpy as np
import pytest

from app.services.printed_lattice import detect_lattice


def ruled_sheet(columns, rows, gap, metadata=False):
    w, h = 36, 38
    left = 120 if metadata else 60
    right, bottom = left + (w + gap) * columns - gap, 60 + h * rows
    image = np.full((bottom + 60, right + 100, 3), 255, dtype=np.uint8)
    cells = np.empty((columns, rows, 4, 2), np.float32)
    for col in range(columns):
        x = left + col * (w + gap)
        for row in range(rows):
            y = 60 + row * h
            cells[col, row] = [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]
            cv2.rectangle(image, (x, y), (x + w, y + h), (0, 0, 0))
    if metadata:
        # Both boxes run the full height. One has fewer rows, the other none.
        cv2.rectangle(image, (30, 60), (left, bottom), (0, 0, 0))
        cv2.rectangle(image, (right, 60), (right + w, bottom), (0, 0, 0))
        for y in range(60 + h * 4, bottom, 4 * h):
            cv2.line(image, (30, y), (left, y), (0, 0, 0))
    return image, cells


@pytest.mark.parametrize('columns, rows, gap, angle, metadata', [
    (24, 25, 0, 0, False),
    (20, 20, 14, .5, False),
    (13, 17, 11, -5, True),
    (15, 12, 0, 0, True),
])
def test_measured_cell_corners(columns, rows, gap, angle, metadata):
    image, expected = ruled_sheet(columns, rows, gap, metadata)
    h, w = image.shape[:2]
    transform = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1)
    scan = cv2.warpAffine(image, transform, (w, h), borderValue=(255, 255, 255))
    result = detect_lattice(scan)
    assert (result['columns'], result['rows']) == (columns, rows)
    original = expected @ transform[:, :2].T + transform[:, 2]
    np.testing.assert_allclose(result['polygons'], original, atol=1.4)
    assert .9 < result['confidence'] <= 1


def test_curved_page_uses_local_intersections():
    image, expected = ruled_sheet(16, 17, 0)
    h, w = image.shape[:2]
    y, x = np.indices((h, w), dtype=np.float32)

    def bend(x):
        return 5 * ((x - w / 2) / (w / 2)) ** 2

    scan = cv2.remap(image, x, y - bend(x), cv2.INTER_LINEAR, borderValue=(255, 255, 255))
    expected[..., 1] += bend(expected[..., 0])
    result = detect_lattice(scan)
    np.testing.assert_allclose(result['polygons'], expected, atol=1.4)


def test_incomplete_and_unruled_pages_are_not_filled_from_a_template():
    image, _ = ruled_sheet(16, 16, 0)
    image[60 + 8 * 38, :] = 255
    assert detect_lattice(image) is None
    image.fill(255)
    image[::40, :] = 0
    assert detect_lattice(image) is None
    image.fill(255)
    assert detect_lattice(image) is None


def test_rejects_contact_sheet_and_invalid_inputs():
    image, _ = ruled_sheet(8, 9, 11)
    assert detect_lattice(np.tile(image, (2, 2, 1))) is None
    assert detect_lattice(None) is None
    assert detect_lattice(image[:, :, :1]) is None
    assert detect_lattice(image.astype(np.uint16)) is None


def test_prepare_keeps_gutters_out_of_preview_and_numbered_strips():
    import base64
    import json
    from app.luna import prepare_image, Options
    from app.main import analyze_image
    image, corners = ruled_sheet(20, 20, 14, metadata=True)
    x, y = np.int32(corners[-1, 1, 0])
    # A distinct colour in the gap must never turn into an OCR tile.
    image[y+4:y+34, x-10:x-4] = (0, 0, 255)
    cv2.line(image, (x+7, y+18), (x+28, y+18), (0, 0, 0), 1)
    cv2.circle(image, (x+18, y+38+18), 1, (0, 0, 0), -1)
    cv2.circle(image, (x+18, y+7*38+18), 1, (0, 0, 0), -1)
    data = cv2.imencode('.png', image)[1].tobytes()
    options = Options(level='middle', genre='narrative', title='', instructions='')
    page, scope, _ = prepare_image(data, 'auto', '', options)
    assert scope['ink_rows'] == {'right01': [2, 3]}
    np.testing.assert_allclose(page['cells'][-19]['original_polygon'], corners[-1, 1], atol=1)
    for key in ('image', 'model_image'):
        raw = base64.b64decode(scope[key].split(',')[1])
        crop = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        assert cv2.absdiff(crop[:, :, 2], crop[:, :, 0]).max() < 32
        assert crop.min() < 64
    again = analyze_image(data, scope['template_id'], json.dumps(page['corners']))
    assert page['scan_layout'] == again['scan_layout']
    assert page['normalized'] == again['normalized']


def test_noisy_back_and_unsupported_shape_do_not_produce_sendable_ink():
    from app.luna import prepare_image, Options
    from fastapi import HTTPException
    image, corners = ruled_sheet(20, 20, 14)
    for x, y in np.int32(corners[:, ::3, 0, :].reshape(-1, 2)):
        cv2.circle(image, (x+17, y+18), 1, (0, 0, 0), -1)
    options = Options(level='middle', genre='narrative', title='', instructions='')
    _, scope, _ = prepare_image(cv2.imencode('.png', image)[1].tobytes(), 'auto', '', options)
    assert scope['ink_count'] == 0 and scope['model_image'] is None
    other, _ = ruled_sheet(13, 17, 10)
    with pytest.raises(HTTPException) as err:
        prepare_image(cv2.imencode('.png', other)[1].tobytes(), 'auto', '', options)
    assert err.value.status_code == 422
