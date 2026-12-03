"""Four administrator-managed sample slots; immutable bundled defaults remain available."""
import hashlib
import io
import json
import os
import sqlite3
import threading
import time
import uuid
import warnings
from pathlib import Path
from PIL import Image
from app.services.document_pages import split_pages

ROOT = Path(__file__).resolve().parents[2]
SLOTS = {'mid-autumn': (600, False), 'alishan': (400, False),
         'multipage-600': (600, True), 'multipage-400': (400, True)}
_lock = threading.Lock()


def directory():
    return Path(os.environ.get('ADMIN_DATA_DIR', 'data')).resolve() / 'samples'


def database():
    folder = directory()
    folder.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(folder / 'library.sqlite3', timeout=10)
    db.row_factory = sqlite3.Row
    db.execute('CREATE TABLE IF NOT EXISTS samples (id TEXT PRIMARY KEY, stored_name TEXT NOT NULL, metadata TEXT NOT NULL)')
    return db


def defaults():
    samples = json.loads((ROOT / 'static/samples/manifest.json').read_text(encoding='utf-8'))
    for sample in samples:
        sample.setdefault('filename', sample['url'].rsplit('/', 1)[-1])
        sample.setdefault('short_name', sample['name'].replace('（內建測試）', ''))
        sample.setdefault('page_count', 1)
        sample.setdefault('mime_type', 'image/png')
        sample['custom'] = False
    return samples


def list_samples():
    samples = defaults()
    if not (directory() / 'library.sqlite3').exists():
        return samples
    db = database()
    try:
        overrides = {row['id']: json.loads(row['metadata']) for row in db.execute('SELECT * FROM samples')}
        return [overrides.get(sample['id'], sample) for sample in samples]
    finally:
        db.close()


def sample_path(slot):
    if slot not in SLOTS:
        raise ValueError('未知範例欄位')
    db = database()
    try:
        row = db.execute('SELECT stored_name FROM samples WHERE id=?', (slot,)).fetchone()
        if row:
            path = (directory() / row['stored_name']).resolve()
            if path.parent != directory() or not path.is_file():
                raise ValueError('範例原檔不存在')
            return path
        sample = next(s for s in defaults() if s['id'] == slot)
        return ROOT / sample['url'].lstrip('/')
    finally:
        db.close()


def save_sample(slot, data, filename, title, title_column):
    if slot not in SLOTS:
        raise ValueError('未知範例欄位')
    size, multi = SLOTS[slot]
    limit = (50 if multi else 15) * 1024 * 1024
    if len(data) > limit:
        raise ValueError(f'檔案不可超過 {50 if multi else 15} MB')
    title = title.strip()
    if not 1 <= len(title) <= 80 or any(ord(ch) < 32 for ch in title):
        raise ValueError('範例名稱需為 1～80 個字元')
    if title_column not in (0, 1):
        raise ValueError('標題欄只能選擇無或右起第 1 欄')
    filename = filename.replace('\\', '/').rsplit('/', 1)[-1][:200]
    if not filename or any(ord(ch) < 32 for ch in filename):
        raise ValueError('檔名無效')
    suffix = Path(filename).suffix.lower()
    if multi:
        if suffix not in ('.pdf', '.tif', '.tiff'):
            raise ValueError('多頁範例請上傳 PDF 或 TIF／TIFF')
        result = split_pages(data, filename)
        if (result['kind'] == 'pdf') != (suffix == '.pdf'):
            raise ValueError('檔案內容與副檔名不一致')
        count = len(result['pages'])
        if count < 2:
            raise ValueError('多頁範例至少需要 2 頁')
        mime = 'application/pdf' if result['kind'] == 'pdf' else 'image/tiff'
    else:
        if suffix != '.png':
            raise ValueError('單頁範例請上傳 PNG')
        try:
            with warnings.catch_warnings():
                warnings.simplefilter('error', Image.DecompressionBombWarning)
                with Image.open(io.BytesIO(data)) as image:
                    if image.format != 'PNG' or getattr(image, 'n_frames', 1) != 1:
                        raise ValueError('請上傳單頁 PNG，不能使用動畫或改名檔案')
                    if image.width * image.height > 30_000_000 or min(image.size) < 100:
                        raise ValueError('PNG 尺寸需至少 100 像素且不超過 3000 萬像素')
                    image.load()
        except (OSError, Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
            raise ValueError('PNG 無法開啟或尺寸過大') from exc
        count, mime = 1, 'image/png'
    revision = uuid.uuid4().hex
    metadata = {'id': slot, 'name': title, 'short_name': title, 'filename': filename,
                'template_id': f'composition_{size}', 'title_column': title_column,
                'page_count': count, 'mime_type': mime, 'custom': True,
                'revision': revision, 'updated_at': time.time(),
                'sha256': hashlib.sha256(data).hexdigest(),
                'url': f'/api/samples/{slot}/file?v={revision}',
                'checks': [], 'uncertain': [], 'pages': [], 'title': ''}
    if multi:
        metadata['kind'] = 'multipage'
    # Publish only after decoding every page. A failed update cannot replace the current sample.
    with _lock:
        db = database()
        path = directory() / (revision + suffix)
        try:
            path.write_bytes(data)
            db.execute('INSERT OR REPLACE INTO samples VALUES (?,?,?)',
                       (slot, path.name, json.dumps(metadata, ensure_ascii=False)))
            db.commit()
        except Exception:
            db.rollback()
            path.unlink(missing_ok=True)
            raise
        finally:
            db.close()
    return metadata


def restore_sample(slot):
    if slot not in SLOTS:
        raise ValueError('未知範例欄位')
    with _lock:
        db = database()
        try:
            db.execute('DELETE FROM samples WHERE id=?', (slot,))
            db.commit()
        finally:
            db.close()
