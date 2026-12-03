"""Build a clean Windows localhost ZIP from the known bundled Python/model assets."""
import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import zipfile
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IGNORE = shutil.ignore_patterns('__pycache__', '*.pyc', '.env', '*.sqlite3', '*.db', 'encryption.key')


def runtime_ignore(directory, names):
    ignored = set(IGNORE(directory, names))
    # Inference uses the bundled binaries; C++ development headers cause Windows path failures.
    if Path(directory).as_posix().endswith('/Lib/site-packages/paddle'):
        ignored.add('include')
    return ignored


def build(destination, assets):
    destination = destination.resolve()
    if destination.exists():
        raise FileExistsError('Use a fresh output directory; existing packages are never overwritten')
    for required in ('runtime/python.exe', 'runtime/python311._pth',
                     'models/PP-OCRv5_server_rec/inference.pdiparams'):
        if not (assets / required).is_file():
            raise FileNotFoundError(assets / required)
    destination.mkdir(parents=True)
    for folder in ('runtime', 'models'):
        shutil.copytree(assets / folder, destination / folder, ignore=runtime_ignore if folder == 'runtime' else IGNORE)
    for folder in ('app', 'static', 'sheet_templates', 'docs'):
        shutil.copytree(ROOT / folder, destination / folder, ignore=IGNORE)
    (destination / 'desktop').mkdir()
    for name in ('__init__.py', 'run.py', 'webapp.py', 'hardware.py', 'tune.py', 'benchmark_worker.py'):
        shutil.copy2(ROOT / 'desktop' / name, destination / 'desktop' / name)
    for name in ('README.md', 'CODING_PLAN_V1.md', 'CODING_PLAN_GRID_OCR_V2.md',
                 'requirements.txt', 'requirements-ocr.txt'):
        shutil.copy2(ROOT / name, destination / name)
    shutil.copy2(ROOT / 'desktop/Start-Webapp.cmd', destination / 'Start-Webapp.cmd')
    shutil.copy2(ROOT / 'docs/LOCAL_WEBAPP_ZIP.md', destination / '使用說明.txt')
    runtime = destination / 'runtime/python.exe'
    check = subprocess.run([str(runtime), '-c',
        'import fastapi,uvicorn,cv2,numpy,PIL,pypdfium2,cryptography,httpx,paddle,paddleocr;'
        'from app.main import app;print("Bundled dependencies and latest backend import OK")'],
        cwd=destination, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if check.returncode:
        raise RuntimeError(check.stderr)
    print(check.stdout.strip(), flush=True)
    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    dirty = bool(subprocess.check_output(['git', 'status', '--porcelain'], cwd=ROOT, text=True).strip())
    (destination / 'PACKAGE.json').write_text(json.dumps({
        'created_at': datetime.now().astimezone().isoformat(), 'source_commit': revision,
        'working_tree_changes': dirty, 'platform': 'Windows x64', 'python': '3.11.9',
        'model': 'PP-OCRv5_server_rec', 'entry': 'Start-Webapp.cmd',
        'private_settings_included': False,
    }, ensure_ascii=False, indent=2), encoding='utf-8')
    packages = subprocess.check_output([str(runtime), '-c',
        'from importlib.metadata import distributions;'
        'print("\\n".join(sorted(d.metadata["Name"]+"=="+d.version for d in distributions() if d.metadata["Name"])))'],
        cwd=destination, text=True, encoding='utf-8')
    (destination / 'BUNDLED-PACKAGES.txt').write_text(packages, encoding='utf-8')
    files = sorted(p for p in destination.rglob('*') if p.is_file() and '__pycache__' not in p.parts and p.suffix != '.pyc')
    hashes = {p.relative_to(destination).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
    integrity = destination / 'FILE-SHA256.json'
    integrity.write_text(json.dumps(hashes, ensure_ascii=False, indent=2), encoding='utf-8')
    archive = destination.with_suffix('.zip')
    if archive.exists():
        raise FileExistsError(archive)
    with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as output:
        for path in [*files, integrity]:
            output.write(path, 'CompositionOCR-Webapp/' + path.relative_to(destination).as_posix())
    with zipfile.ZipFile(archive) as output:
        corrupt = output.testzip()
        if corrupt:
            raise RuntimeError('ZIP CRC verification failed: ' + corrupt)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    archive.with_suffix('.zip.sha256').write_text(digest + '  ' + archive.name + '\n', encoding='ascii')
    print(json.dumps({'zip': str(archive), 'bytes': archive.stat().st_size, 'files': len(files) + 1,
                      'sha256': digest}, indent=2), flush=True)
    return archive


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--assets', type=Path, default=ROOT / 'artifacts/CompositionOCR-Windows')
    args = parser.parse_args()
    build(args.output, args.assets)
