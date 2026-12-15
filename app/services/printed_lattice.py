"""Recover the cell quadrilaterals of a printed vertical manuscript.

All geometry is measured in source pixels. A writing column needs transverse
rules crossing it. A vertical strip of similar width without those rules may
be a name box, and narrow unruled spaces between columns are annotation gaps.
"""
from __future__ import annotations

import cv2
import numpy as np


def _rotation(ink):
    """Estimate coarse skew from long lines before directional filtering."""
    height, width = ink.shape
    scale = min(1., 540 / max(height, width))
    reduced = cv2.resize(ink, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    size = min(reduced.shape)
    segments = cv2.HoughLinesP((reduced > 40).astype(np.uint8), 1, np.pi / 720, max(30, size // 7),
                               minLineLength=size * .35, maxLineGap=size * .02)
    if segments is None:
        return 0.
    x, y, end_x, end_y = segments[:, 0].T
    dx, dy = end_x - x, end_y - y
    angles = (np.degrees(np.arctan2(dy, dx)) + 45) % 90 - 45
    return float(np.median(angles)) if len(angles) >= 4 else 0.


def _slope(mask):
    height, width = mask.shape
    reduced = cv2.resize(mask, (width // 2, height // 2), interpolation=cv2.INTER_AREA)
    size = reduced.shape[0]
    segments = cv2.HoughLinesP(reduced, 1, np.pi / 1440, max(24, size // 18),
                               minLineLength=size * .15, maxLineGap=size * .015)
    if segments is None:
        return 0.0
    x, y, end_x, end_y = segments[:, 0].T
    dx, dy = end_x - x, end_y - y
    keep = np.abs(dy) > 3 * np.abs(dx)
    return float(np.median(dx[keep] / dy[keep])) if keep.any() else 0.0


def _trace(lines, target, radius):
    """Locate local peaks before fitting so a wide crease cannot outvote a rule."""
    height, width = lines.shape
    axis = np.arange(height)
    samples = target[:, None] + np.arange(-radius, radius + 1)
    hits = lines[axis[:, None], samples.clip(0, width - 1)] > 0
    hits &= (samples >= 0) & (samples < width)
    # Find the most continuous band in each portion of the rule. Only use
    # pixels near those peaks, not the entire search window, when fitting.
    step = max(8, height // 16)
    starts = np.arange(0, height, step)
    hist = np.add.reduceat(hits, starts, axis=0).astype(np.float32)
    distances = np.arange(-radius, radius + 1) / radius
    strength = cv2.GaussianBlur(hist, (5, 1), 1)
    peaks = (strength / (1 + 2 * distances**2)).argmax(axis=1)
    y, offset = np.nonzero(hits)
    near = np.abs(offset - peaks[y // step]) <= max(2, height // 800)
    # A rule in the adjacent scoring panel can be longer than a single
    # crossbar. Discard local peaks inconsistent with the rest of the line.
    active = strength[np.arange(len(peaks)), peaks] > .16 * step
    if active.sum() < 4:
        return None
    distance = np.abs(peaks - np.median(peaks[active]))
    active &= distance <= max(3, 3.5 * np.median(distance[active]))
    near &= active[y // step]
    y, offset = y[near], offset[near]
    if len(y) < height * .15:
        return None
    x = samples[y, offset]
    coeff = np.polyfit(y, x, 2)
    errors = np.abs(x - np.polyval(coeff, y))
    good = errors < max(2., np.median(errors) * 2.5)
    if np.unique(y[good]).size < height * .15:
        return None
    return np.polyval(np.polyfit(y[good], x[good], 2), axis)


def _rules(mask, transversal):
    """Get candidate centers by projection, then trace each rule on original ink."""
    height, width = mask.shape
    size = max(9, round(height * .019) | 1)
    closed = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((max(3, size // 7 | 1), 1), np.uint8))
    lines = cv2.morphologyEx(closed, cv2.MORPH_OPEN, np.ones((size, 1), np.uint8))
    slope = _slope(lines)
    shear = np.float32([[1, -slope, height * slope / 2], [0, 1, 0]])
    aligned = cv2.warpAffine(lines, shear, (width, height), flags=cv2.INTER_NEAREST)
    # Horizontal lines can be interrupted at every annotation gap.
    fraction = .34 if transversal else .45

    def projection(radius):
        broad = cv2.dilate(aligned, np.ones((1, 2 * radius + 1), np.uint8))
        peaks = np.flatnonzero(np.count_nonzero(broad, axis=0) > height * fraction)
        return np.split(peaks, np.flatnonzero(np.diff(peaks) > 1) + 1)

    radius = max(2, height // 650)
    groups = projection(radius)
    # Compression can split a vertical rule into sub-pitch peaks and weaken
    # its neighbour. Widen only fragmented projections, never the source ink.
    if not transversal and radius < 3 and any(
            b[0] - a[-1] < 5 for a, b in zip(groups, groups[1:])):
        groups = projection(3)
    if len(groups) < 5:
        return None
    centers = np.array([np.median(group) for group in groups])
    if transversal:
        # A short extra line (e.g. a row of strokes) can split one full pitch.
        pitch = np.median(np.diff(centers))
        extra = np.abs(centers[2:] - centers[:-2] - pitch) < .15 * pitch
        centers = np.delete(centers, np.flatnonzero(extra) + 1)
        if len(centers) < 5 or not _regular(np.diff(centers)):
            return None
    gaps = np.diff(centers)
    if np.median(gaps) < 8:
        return None
    # Limit each search to its own stripe; adjacent rules cannot be exchanged.
    radii = np.maximum(2, np.minimum(np.r_[gaps[0], gaps], np.r_[gaps, gaps[-1]]) * .38)
    axis = np.arange(height)
    traces = []
    for center, radius in zip(centers, radii.astype(int)):
        target = np.rint(center + (axis - height / 2) * slope).astype(int)
        trace = _trace(lines, target, radius)
        if trace is None:
            return None
        traces.append(trace)
    return np.array(traces), lines


def _regular(distances):
    pitch = np.median(distances)
    return pitch >= 8 and np.all(np.abs(distances - pitch) <= .22 * pitch)


def _intersections(vertical, horizontal):
    """Evaluate x(y) and y(x) jointly so that corners stay on both lines."""
    i = np.arange(len(vertical))[:, None]
    j = np.arange(len(horizontal))[None, :]
    y = horizontal[:, horizontal.shape[1] // 2]
    for _ in range(3):
        x = vertical[i, np.rint(y).astype(int).clip(0, vertical.shape[1] - 1)]
        y = horizontal[j, np.rint(x).astype(int).clip(0, horizontal.shape[1] - 1)]
    return np.stack((x, y), axis=-1)


def _crossings(nodes, horizontal_ink):
    """Measure repeated crossbars inside each strip, excluding the outer frame."""
    height, width = horizontal_ink.shape
    t = np.linspace(.15, .85, 15)[:, None, None, None]
    probes = (1 - t) * nodes[:-1, 1:-1] + t * nodes[1:, 1:-1]
    x, y = np.rint(probes).astype(int).transpose(3, 0, 1, 2)
    near = cv2.dilate(horizontal_ink, np.ones((2 * (height // 850 + 1) + 1, 1), np.uint8))
    votes = near[y.clip(0, height - 1), x.clip(0, width - 1)] > 0
    return votes.mean(axis=(0, 2))


def detect_lattice(image):
    """Return left-to-right, top-to-bottom cells (TL, TR, BR, BL) or None."""
    if not isinstance(image, np.ndarray) or image.dtype != np.uint8:
        return None
    if image.ndim != 2 and not (image.ndim == 3 and image.shape[2] in (3, 4)):
        return None
    # Avoid OpenCV's short-index limit when warping very long scans.
    if min(image.shape[:2]) < 64 or max(image.shape[:2]) >= np.iinfo(np.int16).max:
        return None
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
    ink = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C,
                                cv2.THRESH_BINARY_INV, 31, 13)
    angle = _rotation(ink)
    rotation = None
    if abs(angle) > 1:
        h, w = ink.shape
        rotation = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1.)
        ink = cv2.warpAffine(ink, rotation, (w, h), flags=cv2.INTER_NEAREST)
    horizontal = _rules(ink.T, True)
    if horizontal is None:
        return None
    vertical = _rules(ink, False)
    if vertical is None:
        return None
    nodes = _intersections(vertical[0], horizontal[0])
    coverage = _crossings(nodes, horizontal[1].T)
    body = np.flatnonzero(coverage >= .65)
    if len(body) < 4:
        return None
    left, right = nodes[body], nodes[body + 1]
    widths = right[..., 0] - left[..., 0]
    heights = np.diff(left[..., 1], axis=1)
    if not (_regular(widths) and _regular(heights) and _regular(np.diff(left[..., 0], axis=0))):
        return None
    polygons = np.stack((left[:, :-1], right[:, :-1], right[:, 1:], left[:, 1:]), axis=2)
    if rotation is not None:
        inverse = cv2.invertAffineTransform(rotation)
        polygons = polygons @ inverse[:, :2].T + inverse[:, 2]
    bounds = np.array(gray.shape[::-1]) - 1
    if (polygons < -2).any() or (polygons > bounds + 2).any():
        return None
    return dict(columns=len(body), rows=len(horizontal[0]) - 1,
                polygons=np.clip(polygons, 0, bounds).astype(np.float32),
                confidence=float(coverage[body].mean()))
