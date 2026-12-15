"""Geometry regressions for scan-time filtering. No student scans in Git."""

import base64

import cv2
import numpy as np
import pytest

from app.services.blank_detector import mark_occupancy
from app.services.scan_streaks import filter_streaks
from app.services.grid_detector import build_grid
from app.services.numbered_grid import render, ORIGIN, INSET, TILE, STEP
from app.luna import numbered_slots, reading_slots, templates


def sample(template, column=1):
    mask = np.zeros((template["height"], template["width"]), np.uint8)
    cells = build_grid(template)
    for c in cells:
        c["excluded"] = c["column"] in template["excluded_columns"]
    body = mask[:, column * 60 : (column + 1) * 60]
    body[4:56, 29:31] = 255
    body[64:67, 29:32] = 255
    body[130:141, 29:31] = 255
    body[200:212, 30:32] = 255
    body[214:236, 30:32] = 255
    body[244:261, 31:33] = 255
    body[263:278, 31:33] = 255
    return cells, mask, body


def scan(template, cells, mask):
    mark_occupancy(cells, mask, template["blank_threshold"])
    before = {c["cell_id"] for c in cells if not c["blank"]}
    image = cv2.cvtColor(255 - mask, cv2.COLOR_GRAY2BGR)
    result = filter_streaks(cells, mask, image, template["blank_threshold"])
    assert np.array_equal(image[:, :, 0], 255 - mask)
    return result, before - {c["cell_id"] for c in cells if not c["blank"]}


@pytest.mark.parametrize("t", templates(), ids=lambda t: t["id"])
def test_streak_removed_in_model_input_only(t):
    cells, mask, body = sample(t)
    body[326:329, 6:53] = 255  # Keep a handwritten horizontal.
    result, removed = scan(t, cells, mask)
    assert removed == {"c01_r00", "c01_r01", "c01_r03", "c01_r04"}
    assert result[327, 80, 0] == 0
    assert sum(map(len, reading_slots({"template": t, "cells": cells}).values())) == 1
    slots = numbered_slots(t)
    image = render(result, cells, slots)
    sheet = cv2.imdecode(
        np.frombuffer(base64.b64decode(image.split(",")[1]), np.uint8), 0
    )
    line = next(i for i, row in enumerate(slots.values()) if row[0][0] == "c01")
    y = ORIGIN + INSET + line * STEP
    for i in [0, 1, 3, 4, 5]:
        x = ORIGIN + INSET + i * STEP
        assert bool(np.all(sheet[y : y + TILE, x : x + TILE] == 255)) == (i != 5)


def test_small_punctuation_keeps_previous_context():
    t = templates()[0]
    cells, mask, body = sample(t)
    body[60:120, :] = 0
    body[82:85, 29:32] = 255
    result, removed = scan(t, cells, mask)
    assert "c01_r00" in removed and "c01_r01" not in removed
    assert result[83, 90, 0] == 0


def test_partial_unbroken_one_and_overlapping_ink_survive():
    t = templates()[0]
    cells, mask, body = sample(t)
    body[200:236, 30:32] = 255
    result, removed = scan(t, cells, mask)
    assert "c01_r03" not in removed and result[215, 90, 0] == 0
    body[30:33, 10:43] = 255
    result, removed = scan(t, cells, mask)
    assert "c01_r00" not in removed and result[31, 90, 0] == 0


def test_no_other_column_or_title_evidence():
    t = next(t for t in templates() if t["excluded_columns"])
    cells, mask, body = sample(t, t["excluded_columns"][0])
    mask[4:56, 29:31] = 255
    mask[64:67, 29:32] = 255
    mask[2 * 60 :, 60:120] = body[2 * 60 :]
    result, removed = scan(t, list(reversed(cells)), mask)
    assert not removed
    np.testing.assert_array_equal(result[:, :, 0], 255 - mask)


def test_split_projection_is_one_printed_rule():
    from app.services.printed_lattice import _rules

    # One vertical rule with a scan offset in the lower half can produce
    # two narrow peaks. All seven original rules must retain their order.
    mask = np.zeros((800, 350), np.uint8)
    mask[:, 30::48] = 255
    mask[400:, 30] = 0
    mask[400:, 36] = 255
    traces, _ = _rules(mask, False)
    assert traces.shape == (7, 800)
    np.testing.assert_allclose(traces[1:, 400], np.arange(78, 350, 48), atol=1)
