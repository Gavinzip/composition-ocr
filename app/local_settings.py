"""Per-user OpenAI settings, separate from the administrator database."""
from contextlib import closing, contextmanager
import os
from pathlib import Path
import re
import secrets
import sqlite3
import stat

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException


def valid_key(value):
    return isinstance(value, str) and bool(re.fullmatch(r'sk-[a-zA-Z0-9_-]{20,4093}', value))


def private_directory(directory: Path):
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = directory.stat()
    if directory.is_symlink() or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise PermissionError('本機設定目錄須為本人專用（0700）。')
    return directory


class LocalSettings:
    def __init__(self, directory, injected=None, *, existing=False):
        if existing and injected is not None:
            raise ValueError('既有設定不能切換來源。')
        if injected is not None and not valid_key(injected):
            raise ValueError('未取得有效格式的 1Password 參照，未切換到其他來源。')
        self.injected = injected
        self.existing = existing
        self._identity = None
        self.revision = None if existing else secrets.token_hex(16)
        if injected is None:
            self.directory = directory if existing else private_directory(directory)

    def _read_existing(self):
        import fcntl

        folder = self.directory
        path = folder / 'openai.sqlite3'
        material = folder / 'openai.key'

        def snapshot():
            if folder.resolve(strict=True) != folder:
                raise PermissionError
            checks = []
            for item in (folder.parent, folder, path, material):
                info = item.lstat()
                if info.st_uid != os.getuid() or info.st_mode & 0o077:
                    raise PermissionError
                if item in (folder.parent, folder):
                    if not stat.S_ISDIR(info.st_mode):
                        raise PermissionError
                elif not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or not 0 < info.st_size <= 1024*1024:
                    raise PermissionError
                checks.append((info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns))
            if any(item.name.startswith(path.name+'-') for item in folder.iterdir()):
                raise PermissionError
            return checks

        def open_readonly(name, flags):
            return os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)

        try:
            before = snapshot()
            if before[3][2] != 44:
                raise ValueError
            identity = [item[:2] for item in before]
            if self._identity is not None and identity != self._identity:
                raise PermissionError
            with open(path,'rb',opener=open_readonly) as stream, open(material,'rb',opener=open_readonly) as key:
                fcntl.lockf(stream, fcntl.LOCK_SH | fcntl.LOCK_NB)
                for handle,expected in zip((stream,key),identity[2:]):
                    info = os.fstat(handle.fileno())
                    if (info.st_dev,info.st_ino) != expected:
                        raise PermissionError
                data = stream.read(1024*1024+1)
                if len(data) != before[2][2] or data[18:20] != b'\x01\x01':
                    raise ValueError
                with closing(sqlite3.connect(':memory:')) as db:
                    db.deserialize(data)
                    db.execute('PRAGMA trusted_schema=OFF')
                    db.execute('PRAGMA query_only=ON')
                    if db.execute('PRAGMA quick_check').fetchone() != ('ok',):
                        raise ValueError
                    if db.execute("SELECT type,name FROM sqlite_schema").fetchall() != [('table','credential')]:
                        raise ValueError
                    row, = db.execute('SELECT id,revision,encrypted FROM credential LIMIT 2').fetchall()
                if row[0] != 1 or not re.fullmatch('[0-9a-f]{32}',row[1]) or not isinstance(row[2],bytes):
                    raise ValueError
                current = Fernet(key.read(45)).decrypt(row[2]).decode()
                if not valid_key(current) or snapshot() != before:
                    raise ValueError
                self._identity = identity
                return current,row[1]
        except (OSError, sqlite3.Error, InvalidToken, ValueError, TypeError, RuntimeError, AttributeError) as exc:
            raise HTTPException(503,'無法確認既有本機設定，未建立或替換設定。') from exc

    @contextmanager
    def connect(self):
        path = self.directory / 'openai.sqlite3'
        cipher_path = self.directory / 'openai.key'
        try:
            for item in (path, cipher_path):
                if item.is_symlink() or (item.exists() and (not item.is_file()
                        or item.stat().st_uid != os.getuid() or item.stat().st_mode & 0o077)):
                    raise PermissionError
            if not path.exists():
                path.touch(mode=0o600, exist_ok=True)
            with closing(sqlite3.connect(path, timeout=3)) as db, db:
                db.execute('BEGIN IMMEDIATE')
                db.execute('CREATE TABLE IF NOT EXISTS credential (id INTEGER PRIMARY KEY CHECK(id=1), '
                           'revision TEXT NOT NULL, encrypted BLOB NOT NULL)')
                row = db.execute('SELECT revision, encrypted FROM credential WHERE id=1').fetchone()
                if not row and not cipher_path.exists():
                    with open(cipher_path, 'xb', opener=lambda name, flags: os.open(name, flags, 0o600)) as output:
                        output.write(Fernet.generate_key())
                cipher = Fernet(cipher_path.read_bytes())
                current = cipher.decrypt(row[1]).decode() if row else None
                if row and not valid_key(current):
                    raise InvalidToken
                yield db, cipher, current, row[0] if row else 'empty'
        except (OSError, sqlite3.Error, InvalidToken, ValueError) as exc:
            raise HTTPException(503, '無法讀取或儲存本機設定。請檢查檔案權限與加密檔，原設定未被替換。') from exc

    def read(self):
        if self.existing:
            return self._read_existing()
        if self.injected is not None:
            return self.injected, self.revision
        with self.connect() as (_, _, current, revision):
            return current, revision

    def status(self):
        current, revision = self.read()
        return {'source': '1password' if self.injected is not None else 'local',
                'configured': current is not None, 'revision': revision}

    def save(self, value, expected):
        if self.injected is not None:
            raise HTTPException(403, '本次由 1Password 提供，無法在此更換來源。')
        if not valid_key(value):
            raise HTTPException(400, '請輸入完整的 OpenAI API 金鑰。留空不會變更設定。')
        with self.connect() as (db, cipher, _, revision):
            if expected != revision:
                raise HTTPException(409, '設定已在其他視窗更新。請重新開啟設定後再確認。')
            new_revision = secrets.token_hex(16)
            db.execute('INSERT OR REPLACE INTO credential VALUES (1, ?, ?)',
                       (new_revision, cipher.encrypt(value.encode())))
        return {'source': 'local', 'configured': True, 'revision': new_revision}

    def for_review(self, expected):
        key, revision = self.read()
        if not key:
            raise HTTPException(503, '本機尚未設定 OpenAI，已保留辨識稿。')
        if expected != revision:
            raise HTTPException(409, '本機設定已變更。未送出批改，請確認設定。')
        return key
