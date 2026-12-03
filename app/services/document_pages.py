"""Rasterise one composition per page; keep PDFium calls serial (not thread-safe)."""
import base64
import io
import threading
import warnings
from contextlib import closing
from PIL import Image, ImageOps
import pypdfium2 as pdfium

MAX_PAGES = 50
MAX_OUTPUT_BYTES = 60 * 1024 * 1024
MAX_EDGE = 3508
_pdf_lock = threading.Lock()


def _count(count):
    if not 1 <= count <= MAX_PAGES:
        raise ValueError(f'每個檔案需有 1～{MAX_PAGES} 頁')


def _page(image, number, total, output):
    image = ImageOps.exif_transpose(image).convert('RGB')
    image.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
    if min(image.size) < 100:
        raise ValueError(f'第 {number} 頁尺寸過小')
    buffer = io.BytesIO()
    image.save(buffer, 'JPEG', quality=92)
    raw = buffer.getvalue()
    output['bytes'] += len(raw)
    if output['bytes'] > MAX_OUTPUT_BYTES:
        raise ValueError('拆頁後影像超過 60 MB，請拆成較小的檔案上傳')
    return {'page': number, 'total_pages': total,
            'image': 'data:image/jpeg;base64,' + base64.b64encode(raw).decode('ascii')}


def split_pages(data, filename):
    name = filename.replace('\\', '/').split('/')[-1][:200] or 'document'
    pages, output = [], {'bytes': 0}
    if b'%PDF-' in data[:1024]:
        with _pdf_lock:
            try:
                with pdfium.PdfDocument(data) as document:
                    _count(len(document))
                    for i in range(len(document)):
                        with closing(document[i]) as page:
                            width, height = page.get_size()
                            if width <= 0 or height <= 0:
                                raise ValueError(f'第 {i+1} 頁尺寸無效')
                            scale = min(200 / 72, MAX_EDGE / max(width, height))
                            with closing(page.render(scale=scale)) as bitmap:
                                pages.append(_page(bitmap.to_pil(), i+1, len(document), output))
            except pdfium.PdfiumError as exc:
                raise ValueError('PDF 無法開啟，請先解除密碼保護或修復檔案') from exc
        kind = 'pdf'
    else:
        try:
            with warnings.catch_warnings():
                warnings.simplefilter('error', Image.DecompressionBombWarning)
                with Image.open(io.BytesIO(data)) as image:
                    if image.format != 'TIFF':
                        raise ValueError('請上傳有效的 PDF 或 TIF／TIFF 檔案')
                    total = image.n_frames
                    _count(total)
                    for i in range(total):
                        image.seek(i)
                        if image.width * image.height > 30_000_000:
                            raise ValueError(f'第 {i+1} 頁超過 3000 萬像素')
                        pages.append(_page(image, i+1, total, output))
        except (OSError, EOFError, Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
            raise ValueError('TIFF 無法開啟或尺寸過大，請檢查檔案') from exc
        kind = 'tiff'
    return {'filename': name, 'kind': kind, 'pages': pages}
