def body_roi(template):
    x0, y0, x1, y1 = template["roi"]
    if not 0 <= x0 < x1 <= 1 or not 0 <= y0 < y1 <= 1:
        raise ValueError("模板 ROI 必須是有效的正規化範圍")
    return [round(x0*template["width"]), round(y0*template["height"]),
            round(x1*template["width"]), round(y1*template["height"])]
