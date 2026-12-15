from pathlib import Path
import base64
import numpy as np
import cv2
import pytest
from fastapi import HTTPException
from app import luna
from app.services import numbered_grid, reducto_reader


@pytest.mark.parametrize("template", luna.templates())
def test_numbered_grid_body_only(template):
    slots = luna.numbered_slots(template)
    rows = len(slots)
    cols = template["rows"]
    cells = [
        dict(cell_id=c + "_" + r, bbox=(0, 0, 60, 60), excluded=False)
        for line in slots.values()
        for c, r in line
    ]
    assert rows == template["columns"] - len(template["excluded_columns"])
    uri = numbered_grid.render(np.full((60, 60, 3), 255, np.uint8), cells, slots)
    im = cv2.imdecode(np.frombuffer(base64.b64decode(uri.split(",")[1]), np.uint8), 0)
    assert im.shape == ((rows + 1) * 72 + 32, (cols + 1) * 72 + 32)
    result = {
        "chunks": [
            {
                "blocks": [
                    {"content": f'<tr><td>C01</td><td colspan="{cols}">以經</td></tr>'}
                ]
            }
        ]
    }
    grid = reducto_reader.restore(
        result, {"right01": [3, 4], "right03": [1]}, im, rows, cols
    )
    assert grid["C01"][:5] == ["", "", "以", "經", ""]
    assert grid["C03"][0] is None
    assert all(v == "" for v in grid["C02"])
    result["chunks"] *= 2
    with pytest.raises(ValueError):
        reducto_reader.restore(result, {"right01": [3, 4]}, im, rows, cols)


def test_unavailable_reducto_config_is_not_sent():
    for path in (None, Path("/dev/null"), Path(__file__)):
        with pytest.raises(HTTPException) as err:
            reducto_reader.key_for(path)
        assert err.value.status_code == 409
