"""ZIP entry point: private per-computer settings, bundled runtime, no installer."""
import argparse
import os
from pathlib import Path
from desktop.run import main as run


def main():
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument('--no-admin-prompt', action='store_true')
    options, remaining = parser.parse_known_args()
    data = Path(os.environ.get('LOCALAPPDATA', str(Path.home()))) / 'CompositionOCR-Webapp'
    print('作文 OCR 本地 Webapp：關閉此視窗或按 Ctrl+C 即停止服務。', flush=True)
    print('設定目錄：' + str(data), flush=True)
    print('首次後台登入：帳號 root，密碼留空；進入後請設定管理密碼與 API。', flush=True)
    run(['--data-dir', str(data), *remaining])


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        print('\n本地服務已停止。')
