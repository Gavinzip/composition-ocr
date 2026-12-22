"""Build protected, image-free grade packs from stored readings and paired reviews."""
import gzip
import json
from pathlib import Path

from scripts.drive_idioms import curate

LEVELS = ("primary34","primary56","middle","high")
OUT = Path(__file__).resolve().parents[1]/"app"/"drive_grids"


def pack(item, runs, *, partial=False):
    key = item["filename"][:2]
    versions = []
    for i, book in enumerate([item, *item["ocr_versions"]]):
        pages = book["pages"]
        readings = []
        for page in pages:
            cells = {c["cell_id"]: None if c.get("vision_uncertain") and not c["text"]
                     else c["text"] for c in page["cells"]}
            readings.append(dict(id=page["id"], cells=cells, audit=page["ai_runs"][0],
                                 source=page["recognition_source"]))
        levels = {}
        for level in LEVELS:
            def load(part):
                result = json.loads((runs/f"{key}-{i}-{level}-{part}.json").read_text())
                audit = result.pop("audit")
                if audit["stage"] != part or audit["status"] != "completed":
                    raise ValueError("incomplete audit")
                result.pop("proposed", None)
                more = result.pop("continuations", [])
                return [result, *more]
            edits = load("corrections")
            try:
                reviews = load("coaching")
            except FileNotFoundError:
                if not partial:
                    raise
                reviews = [dict(edit, missing_coaching=True) for edit in edits]
            for page, edit, review in zip(pages, edits, reviews, strict=True):
                if not (edit["original_text"] == review["original_text"] == page["essay_markup"]["original_text"]
                        and edit["level"] == review["level"] == level):
                    raise ValueError("review does not belong to this page")
                review.update(marks=edit["marks"], discarded=edit["discarded"])
            if not any(r.get("missing_coaching") for r in reviews):
                curate(key, reviews)
            levels[level] = reviews
        versions.append(dict(readings=readings, levels=levels))
    if len(versions)!=4 or len({v["readings"][0]["audit"]["model"] for v in versions}) != 4:
        raise ValueError("expected four readers")
    data = json.dumps(dict(filename=item["filename"], versions=versions),ensure_ascii=False,separators=(',',':'))
    (OUT/f"{key}-levels.json.gz").write_bytes(gzip.compress(data.encode(),mtime=0))
