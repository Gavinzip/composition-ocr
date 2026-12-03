"""Reproducible portable-folder build; no private backend data is bundled."""
import os
import argparse
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT=Path(__file__).resolve().parent.parent
OUT=ROOT/'artifacts/CompositionOCR-Windows'

if __name__=='__main__':
    if os.name!='nt':raise SystemExit('Build on Windows x64 with Python 3.11')
    parser=argparse.ArgumentParser()
    parser.add_argument('--output',type=Path,default=OUT,help='Fresh portable-folder destination')
    OUT=parser.parse_args().output.expanduser().resolve()
    OUT.mkdir(parents=True,exist_ok=True)
    runtime=OUT/'runtime';runtime.mkdir(exist_ok=True)
    archive=ROOT/'artifacts/python-3.11.9-embed-amd64.zip'
    if not archive.exists():
        import urllib.request
        urllib.request.urlretrieve('https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip',archive)
    with zipfile.ZipFile(archive) as source:source.extractall(runtime)
    site=Path(sys.prefix)/'Lib/site-packages'
    shutil.copytree(site,runtime/'Lib/site-packages',dirs_exist_ok=True,ignore=shutil.ignore_patterns('__pycache__','pip','pip-*','pytest','_pytest'))
    (runtime/'python311._pth').write_text('python311.zip\n.\nLib/site-packages\n..\nimport site\n',encoding='utf-8')
    for folder in ('app','static','sheet_templates','desktop','docs'):
        shutil.copytree(ROOT/folder,OUT/folder,dirs_exist_ok=True,ignore=shutil.ignore_patterns('__pycache__'))
    shutil.copytree(Path.home()/'.paddlex/official_models/PP-OCRv5_server_rec',OUT/'models/PP-OCRv5_server_rec',dirs_exist_ok=True)
    shutil.copy2(ROOT/'README.md',OUT/'README.md')
    shutil.copy2(ROOT/'desktop/使用說明.txt',OUT/'使用說明.txt')
    compiler=Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    for name in ('CompositionOCR.exe','CompositionOCR-Standard.exe','CompositionOCR-High.exe'):
        subprocess.run([str(compiler),'/nologo','/target:winexe','/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:System.Web.Extensions.dll','/out:'+str(OUT/name),str(ROOT/'desktop/Launcher.cs')],check=True)
    print(OUT)
