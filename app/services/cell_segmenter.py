def crop_cell(image, bbox):
    x0,y0,x1,y1 = bbox
    # Trim only the outer grid border; retain punctuation near cell edges.
    margin = max(1, round(min(x1-x0,y1-y0)*.04))
    return image[y0+margin:y1-margin,x0+margin:x1-margin].copy()
