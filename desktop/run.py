"""Portable localhost app. Start environment/tuning before importing the server."""
import argparse
import json
import multiprocessing
import os
import socket
import sys
import threading
import time
import webbrowser
from pathlib import Path


def main(argv=None):
    parser=argparse.ArgumentParser();parser.add_argument('--profile',choices=['auto','standard','high'],default=None);parser.add_argument('--no-browser',action='store_true');parser.add_argument('--retune',action='store_true');parser.add_argument('--port',type=int,default=0);parser.add_argument('--tune-only',action='store_true')
    parser.add_argument('--data-dir',type=Path,help='Override local settings and benchmark directory')
    args=parser.parse_args(argv);root=Path(__file__).resolve().parent.parent
    os.chdir(root)
    data=(args.data_dir.expanduser().resolve() if args.data_dir else Path(os.getenv('LOCALAPPDATA',str(root)))/'CompositionOCR');data.mkdir(parents=True,exist_ok=True)
    os.environ['ADMIN_DATA_DIR']=str(data/'admin')
    os.environ['ADMIN_COOKIE_SECURE']='false'
    os.environ['ADMIN_ALLOW_EMPTY_INITIAL_PASSWORD']='true'
    os.environ['PADDLE_PDX_CACHE_HOME']=str(data/'paddlex')
    model=root/'models/PP-OCRv5_server_rec'
    if not model.exists():model=Path.home()/'.paddlex/official_models/PP-OCRv5_server_rec'
    if model.exists():os.environ['OCR_MODEL_DIR']=str(model)
    from desktop.tune import select
    def report(value):print('DESKTOP_STATUS:'+json.dumps(value,ensure_ascii=False),flush=True)
    from app.services.local_performance import saved_profile
    profile=args.profile or saved_profile(data/'admin') or 'auto'
    record=select(root,data,profile,args.retune,status=report)
    from app.services.local_performance import apply_record
    apply_record(record)
    report(dict(stage='ready',**record))
    (data/'last-performance.json').write_text(json.dumps(record,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(record,ensure_ascii=False),flush=True)
    if args.tune_only:return
    import uvicorn
    from app.main import app
    app.state.desktop_performance=record
    @app.get('/api/desktop-performance')
    def performance():return record
    port=args.port
    if not port:
        with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
    url='http://127.0.0.1:'+str(port)
    report(dict(stage='serving',url=url,**record))
    if not args.no_browser:
        def open_when_ready():
            import urllib.request
            for _ in range(100):
                try:
                    urllib.request.urlopen(url+'/health',timeout=1).close();webbrowser.open(url);return
                except OSError:time.sleep(.3)
        threading.Thread(target=open_when_ready,daemon=True).start()
    uvicorn.run(app,host='127.0.0.1',port=port)


if __name__=='__main__':
    multiprocessing.freeze_support();main()
