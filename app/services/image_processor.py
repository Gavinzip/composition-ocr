import io
import cv2
import numpy as np
from PIL import Image, ImageOps


def decode_image(data):
    try:
        with Image.open(io.BytesIO(data)) as image:
            if image.width * image.height > 30_000_000:
                raise ValueError("圖片不可超過 3000 萬像素")
            image = ImageOps.exif_transpose(image).convert("RGB")
            result = cv2.cvtColor(np.array(image), cv2.COLOR_RGB2BGR)
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError("請上傳有效的 JPG、PNG 或 WebP 圖片") from exc
    if min(result.shape[:2]) < 100:
        raise ValueError("圖片尺寸過小")
    return result


def detect_corners(image):
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 40, 120)
    contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    for contour in sorted(contours, key=cv2.contourArea, reverse=True):
        if cv2.contourArea(contour) < image.shape[0] * image.shape[1] * .25:
            break
        polygon = cv2.approxPolyDP(contour, .02 * cv2.arcLength(contour, True), True)
        if len(polygon) == 4 and cv2.isContourConvex(polygon):
            points = polygon.reshape(4, 2).astype(float)
            center = points.mean(axis=0)
            points = points[np.argsort(np.arctan2(points[:, 1]-center[1], points[:, 0]-center[0]))]
            points = np.roll(points, -np.argmin(points.sum(axis=1)), axis=0)
            return points.tolist(), "偵測到候選四角，請確認是否為正文格線外框"
    h, w = image.shape[:2]
    return [[0, 0], [w-1, 0], [w-1, h-1], [0, h-1]], "未找到可靠外框，請在原圖依序點選正文四角"


def normalize(image, corners, template):
    points = np.asarray(corners, dtype=np.float32)
    h, w = image.shape[:2]
    if points.shape != (4, 2) or not np.isfinite(points).all():
        raise ValueError("四角必須包含四組有效座標")
    if (points < 0).any() or (points[:, 0] >= w).any() or (points[:, 1] >= h).any():
        raise ValueError("四角超出圖片範圍")
    if not cv2.isContourConvex(points.astype(np.int32)) or cv2.contourArea(points) < 100:
        raise ValueError("請依左上、右上、右下、左下順序選取四角")
    width, height = template["width"], template["height"]
    target = np.float32([[0,0],[width-1,0],[width-1,height-1],[0,height-1]])
    matrix = cv2.getPerspectiveTransform(points, target)
    return cv2.warpPerspective(image, matrix, (width,height)), matrix
