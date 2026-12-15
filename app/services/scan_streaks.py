"""Conservative vertical scanner streak removal on rectified manuscript cells."""

from dataclasses import dataclass
from itertools import pairwise

import cv2
import numpy as np

from app.services.blank_detector import _ink_strength
from app.services.cell_segmenter import crop_cell


@dataclass(frozen=True)
class Segment:
    row: int
    center: float
    coverage: float
    top: float
    bottom: float
    strong: bool
    narrow: bool
    interrupted: bool


def _components(tile):
    _, labels, stats, _ = cv2.connectedComponentsWithStats(tile)
    y, x = np.nonzero((labels > 0) & (stats[labels, cv2.CC_STAT_AREA] >= 3))
    return y, x, stats[1:, cv2.CC_STAT_HEIGHT]


def _segment(row, tile):
    h, w = tile.shape
    area = cv2.countNonZero(tile)
    if area < 5:
        return None
    y, x, heights = _components(tile)
    if (
        not len(x)
        or np.ptp(x) + 1 > w * 0.15
        or x.min() < w * 0.12
        or x.max() > w * 0.88
    ):
        return None
    rows = np.unique(y).size
    if len(x) > rows * w * 0.052:
        return None
    strong = (
        rows >= h * 0.5
        and np.ptp(x) + 1 <= w * 0.10
        and (y.min() <= h * 0.11 or y.max() >= h * 0.89)
    )
    # A continuous partial stroke can be a handwritten 1. Require two
    # substantial fragments unless the line reaches both cell boundaries.
    edge = round(h * 0.11)
    interrupted = (y.min() <= edge and y.max() >= h - 1 - edge) or np.count_nonzero(
        heights >= edge
    ) >= 2
    yy, xx = np.nonzero(tile)
    if np.ptp(xx) > round(w * 0.18):
        yy, xx = y, x
    narrow = np.ptp(xx) <= round(w * 0.11) and len(xx) <= np.unique(yy).size * w * (
        2.4 / 56
    )
    return Segment(
        row,
        x.mean() / w,
        rows / h,
        y.min() / h,
        (y.max() + 1) / h,
        strong,
        narrow,
        interrupted,
    )


def _confirmed(group):
    if (
        len(group) < 4
        or not any(s.coverage >= 0.80 for s in group)
        or not any(0.08 <= s.coverage < 0.4 for s in group)
    ):
        return set()
    if not any(
        a.strong
        and b.strong
        and b.row == a.row + 1
        and a.bottom > 0.89
        and b.top < 0.11
        for a, b in pairwise(group)
    ):
        return set()
    return {s.row for s in group if s.strong}


def _trailing_speck(tile, previous, threshold):
    # Only discard a weak continuation on the same line at the top edge.
    # Never recompute the next cell's punctuation status after removal.
    if _ink_strength(tile, threshold) != 1:
        return False
    h, w = tile.shape
    y, x, _ = _components(tile)
    edge = np.nonzero(previous[-round(h * 0.14) :])[1]
    tolerance = round(w * 0.055)
    return (
        len(edge)
        and len(x)
        and y.max() <= round(h * 0.11)
        and np.ptp(x) <= tolerance
        and abs(x.mean() - np.median(edge)) <= tolerance
    )


def _column_streaks(tiles, threshold):
    group = []
    candidates = set()
    segments = {}
    for row, tile in sorted(tiles.items()):
        segment = _segment(row, tile)
        if segment is None:
            continue
        if group and (
            row - group[-1].row > 2 or abs(segment.center - group[-1].center) > 0.075
        ):
            candidates.update(_confirmed(group))
            group = []
        group.append(segment)
        segments[row] = segment
    candidates.update(_confirmed(group))

    for row in sorted(candidates):
        segment = segments[row]
        if not segment.narrow:
            continue
        tile = tiles[row]
        h = tile.shape[0]
        y = np.nonzero(tile)[0]
        top, bottom = y.min() <= round(h * 0.11), y.max() >= h - 1 - round(h * 0.11)
        if not (
            (top and bottom)
            or (top and row - 1 in candidates)
            or (bottom and row + 1 in candidates)
        ):
            continue
        if segment.interrupted or _ink_strength(tile, threshold) == 1:
            yield row
        if (
            row + 1 in tiles
            and row + 1 not in candidates
            and _trailing_speck(tiles[row + 1], tile, threshold)
        ):
            yield row + 1


def filter_streaks(cells, mask, image, threshold):
    """Update only confirmed body blanks. Keep original pixels for proofing."""
    columns = {}
    for cell in cells:
        if not cell["excluded"]:
            columns.setdefault(cell["column"], {})[cell["row"]] = cell
    scan = image
    for column in columns.values():
        tiles = {r: crop_cell(mask, c["bbox"]) for r, c in column.items()}
        for row in _column_streaks(tiles, threshold):
            cell = column[row]
            if cell["blank"]:
                continue
            cell["blank"] = True
            if scan is image:
                scan = image.copy()
            x0, y0, x1, y1 = cell["bbox"]
            scan[y0:y1, x0:x1] = 255
    return scan
