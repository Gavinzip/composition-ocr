"""Explicit single-user launch. Never install this site in a network server."""
import argparse
from contextlib import ExitStack
import fcntl
from http.client import HTTPConnection
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[1]


def prepare(data, use_1password, *, preview=False, existing=False):
    key = os.environ.pop('OPENAI_API_KEY', None)
    model = os.environ.get('OCR_MODEL_DIR')
    os.environ.clear()
    if bool(key) != use_1password:
        raise ValueError('來源不符：僅在明確使用 --onepassword 時接受 1Password 注入，未切換到其他來源。')
    from app.local_settings import LocalSettings, private_directory
    if existing:
        from fastapi import HTTPException
        settings = LocalSettings(data / 'settings', existing=True)
        try:
            settings.status()
        except HTTPException:
            raise ValueError('無法核實既有本機設定，未啟動。') from None
    else:
        data = private_directory(data)
        settings = None if preview else LocalSettings(data / 'settings', key)
    runtime = Path(tempfile.mkdtemp(prefix='session-', dir=None if existing else data))
    os.environ.update({
        'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'HOME': str(runtime), 'TMPDIR': str(runtime),
        'LANG': 'en_US.UTF-8', 'NO_PROXY': '*', 'ADMIN_DATA_DIR': str(runtime / 'workbench'),
        'OCR_ADMIN_DISABLED': '1', 'OCR_MKLDNN': '0', 'PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK': 'True',
    })
    if model:
        os.environ['OCR_MODEL_DIR'] = str(Path(model).resolve(strict=True))
    font = Path('/System/Library/Fonts/STHeiti Medium.ttc')
    if sys.platform == 'darwin' and font.is_file():
        os.environ['PADDLE_PDX_LOCAL_FONT_FILE_PATH'] = str(font)
    return settings


def lock_profile(data, existing, stack):
    from app.local_settings import private_directory
    if existing:
        if data.resolve(strict=True) != data:
            raise ValueError('無法確認個人資料位置，未啟動。')
        folder = data / 'settings'
        for path in (folder, folder / 'openai.sqlite3', folder / 'openai.key'):
            info = path.stat()
            if path.is_symlink() or info.st_uid != os.getuid() or info.st_mode & 0o077:
                raise ValueError('無法確認既有個人設定，未啟動。')
            if path != folder and (not path.is_file() or not info.st_size):
                raise ValueError('找不到完整個人設定，未啟動。')
    else:
        private_directory(data)
    fd = os.open(data, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    stack.callback(os.close, fd)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as exc:
        raise ValueError('個人資料正在使用，或無法確認使用狀態。') from exc


def verify_listener(port, instance):
    connection = HTTPConnection('127.0.0.1', port, timeout=4)
    try:
        connection.request('GET', '/')
        response = connection.getresponse()
        if response.status != 200 or response.getheader('X-Workbench-Instance') != instance:
            raise RuntimeError('無法核實本次工作台，未開啟瀏覽器。')
    finally:
        connection.close()


def main():
    parser = argparse.ArgumentParser(description='個人工作台，僅限信任此 Mac 上其他程式的單人環境。')
    parser.add_argument('--port', type=int, default=18771)
    parser.add_argument('--data', type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--onepassword', action='store_true', help='只接受本次由 op run 提供的 OpenAI 設定')
    mode.add_argument('--preview', action='store_true', help='隔離預覽，不讀寫個人設定或送批')
    mode.add_argument('--existing', action='store_true', help='只沿用指定的既有個人資料，不建立新設定')
    parser.add_argument('--open-browser', action='store_true')
    parser.add_argument('--check-ready', action='store_true')
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error('連接埠須為 1 到 65535。')
    if (args.preview or args.existing) and not args.data:
        parser.error('此模式必須指定資料目錄。')
    if args.open_browser and not args.existing:
        parser.error('只允許由既有個人工作台開啟瀏覽器。')
    reducto_config = None if args.preview else Path.home() / ".reducto/config.yaml"
    data = (args.data or Path.home() / '.composition-ocr-personal').absolute()
    os.umask(0o077)
    sys.path.insert(0, str(ROOT))
    with ExitStack() as stack, socket.socket() as sock:
        try:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind(('127.0.0.1', args.port))
            sock.listen(128)
        except OSError:
            parser.error('原服務仍在使用或連接埠已被占用，請確認後重試。')
        try:
            if args.preview:
                if any(data.iterdir()):
                    parser.error('隔離預覽只接受全新空目錄。')
            else:
                lock_profile(data, args.existing, stack)
            settings = prepare(data, args.onepassword, preview=args.preview, existing=args.existing)
        except ValueError as exc:
            parser.error(str(exc))
        except OSError:
            if args.existing:
                parser.error('無法核實既有本機設定，未啟動。')
            parser.error('請檢查獨立本機資料目錄權限及 OCR 模型路徑。')
        import uvicorn
        from app.local_site import create_site
        site = create_site(args.port, settings, preview=args.preview, reducto_config=reducto_config)
        instance = secrets.token_hex(32)

        if args.open_browser or args.check_ready:
            @site.middleware('http')
            async def identify(request, call_next):
                response = await call_next(request)
                if request.url.path == '/' and response.status_code == 200:
                    response.headers['X-Workbench-Instance'] = instance
                return response

        class Workbench(uvicorn.Server):
            async def startup(self, sockets=None):
                await super().startup(sockets=sockets)
                if not self.started:
                    return
                if args.open_browser or args.check_ready:
                    import asyncio
                    await asyncio.to_thread(verify_listener, args.port, instance)
                url = f'http://127.0.0.1:{args.port}/'
                print(f'本機作文工作台：{url}', flush=True)
                if args.open_browser:
                    subprocess.run(['/usr/bin/open', url], check=True)

        config = uvicorn.Config(site, host='127.0.0.1', port=args.port,
                                proxy_headers=False, access_log=False, ws='none', log_level='warning')
        server = Workbench(config)
        server.run(sockets=[sock])
        if not server.started:
            parser.error('工作台啟動失敗。')


if __name__ == '__main__':
    main()
