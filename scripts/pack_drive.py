"""Export only verified manuscript grids. Never copy the source PDF or its metadata."""
import base64
import gzip
import hashlib
import io
import json
from pathlib import Path

from PIL import Image, ImageDraw

from app.main import analyze_image
from app.services.document_pages import split_pages

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "app" / "drive_grids"


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()


def pack(item):
    raw = base64.b64decode(item["content"], validate=True)
    assert hashlib.sha256(raw).hexdigest() == item["sha256"]
    pages = split_pages(raw, item["filename"])["pages"]
    assert len(pages) == 2
    scanned = []
    for p in pages:
        data = base64.b64decode(p["image"].split(",")[1])
        scan = analyze_image(data, "composition_400")
        grid = scan["normalized"]
        # Include only the body. Stop if grid detection includes the outer fields.
        assert all(290 < x < 2310 and 30 < y < 1600 for x,y in scan["corners"])
        if p["page"] not in item["blank"]:
            saved = next(r for r in item["pages"] if r["source"]["page"] == p["page"])
            assert grid == saved["normalized"] and not saved["metadata"]["seat_number"]
        # Preserve the source grid at its native resolution, including outer strokes.
        img = Image.open(io.BytesIO(data)).convert("L")
        mask = Image.new("1", img.size)
        ImageDraw.Draw(mask).polygon([tuple(pt) for pt in scan["corners"]], fill=1, outline=1)
        ImageDraw.Draw(mask).line([tuple(pt) for pt in scan["corners"]+[scan["corners"][0]]], fill=1, width=7)
        paper = Image.new("L", img.size, 255)
        paper.paste(img, mask=mask)
        scanned.append(paper)
    pdf = io.BytesIO()
    scanned[0].save(pdf,format="PDF",resolution=200,quality=90,save_all=True,append_images=scanned[1:],
                    creationDate=None,modDate=None)
    safe = pdf.getvalue()
    assert len(safe)<4*1024**2
    split=split_pages(safe,item["filename"])
    assert len(encode(split))<4*1024**2
    for page in split["pages"]:
        result=analyze_image(base64.b64decode(page["image"].split(",")[1]),"auto")
        assert len(result["cells"])==400
    item.update(content=base64.b64encode(safe).decode(),sha256=hashlib.sha256(safe).hexdigest())
    out = gzip.compress(encode(item),mtime=0)
    assert len(out)<4*1024**2
    return out


if __name__ == "__main__":
    catalog = json.loads((ROOT/"app/examples/market-review.json").read_text())
    assert catalog["version"] == 3 and len(catalog["files"]) == 8
    OUT.mkdir(exist_ok=True)
    names={}
    for item in catalog["files"]:
        key=Path(item["filename"]).stem
        assert key.isdecimal() and len(key)==2 and key not in names
        data=pack(item)
        (OUT/(key+".json.gz")).write_bytes(data)
        first=item["pages"][0]
        thumb=Image.open(io.BytesIO(base64.b64decode(first["normalized"].split(",")[1])))
        thumb.thumbnail((300,300))
        buf=io.BytesIO()
        thumb.convert("L").save(buf,format="JPEG",quality=75)
        names[key]=dict(filename=item["filename"],title=item["title"],blank=item["blank"],
                        pages=[dict(id=p["id"],source=p["source"]) for p in item["pages"]])
        # Reuse EssaySource.heading in the browser for the compact title.
        names[key]["heading"] = dict(source=first["source"],template={"columns":first["template"]["columns"]},
            cells=[{k:c[k] for k in ("row","column","text")} for c in first["cells"]
                   if c["column"]==first["template"]["columns"]-1])
        names[key]["pages"][0]["normalized"]="data:image/jpeg;base64,"+base64.b64encode(buf.getvalue()).decode()
        print(key,len(data))
    (OUT/"index.json").write_bytes(encode(dict(version=3,defaultId=catalog["defaultId"],files=list(names.values()))))
