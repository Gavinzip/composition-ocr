"""Email recovery for the single administrator; tokens are stored as hashes."""
import os
import re
import secrets
import smtplib
import ssl
import time
from email.message import EmailMessage
from email.headerregistry import Address
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from app.admin import COOKIE, fingerprint, password_hash, same_origin, store

router = APIRouter(prefix='/api/admin/recovery')
TTL = 15 * 60


def recovery_recipient():
    recipient = os.environ.get('ADMIN_RECOVERY_EMAIL', '').strip()
    if not re.fullmatch(r'[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+', recipient):
        raise HTTPException(503, '管理員復原信箱尚未設定，請聯絡網站管理者')
    try:
        Address(addr_spec=recipient)
    except ValueError:
        raise HTTPException(503, '管理員復原信箱格式不正確，請聯絡網站管理者') from None
    return recipient


def mail_configuration():
    recovery_recipient()
    names = ('SMTP_HOST', 'SMTP_USERNAME', 'SMTP_PASSWORD', 'SMTP_FROM', 'ADMIN_PUBLIC_URL')
    config = {name: os.environ.get(name, '').strip() for name in names}
    parsed = urlsplit(config['ADMIN_PUBLIC_URL'])
    if not all(config.values()) or parsed.scheme != 'https' or not parsed.netloc or parsed.username or parsed.query or parsed.fragment:
        raise HTTPException(503, '密碼重設寄信服務尚未設定，請聯絡網站管理者')
    return config


def send_reset_email(config, token):
    message = EmailMessage()
    message['Subject'] = '作文 OCR：重設管理員密碼'
    message['From'] = config['SMTP_FROM']
    message['To'] = recovery_recipient()
    link = config['ADMIN_PUBLIC_URL'].rstrip('/') + '/admin/reset#' + token
    message.set_content(f'請於 15 分鐘內開啟以下連結，設定 root 的新密碼：\n\n{link}\n\n連結只能使用一次。若不是你提出的要求，請忽略此信；原密碼不會改變。')
    port = int(os.environ.get('SMTP_PORT', '587'))
    context = ssl.create_default_context()
    if port == 465:
        connection = smtplib.SMTP_SSL(config['SMTP_HOST'], port, timeout=20, context=context)
    else:
        connection = smtplib.SMTP(config['SMTP_HOST'], port, timeout=20)
    with connection as smtp:
        if port != 465:
            smtp.starttls(context=context)
        smtp.login(config['SMTP_USERNAME'], config['SMTP_PASSWORD'])
        smtp.send_message(message)


@router.post('/request')
def request_reset(request: Request, response: Response):
    same_origin(request)
    config = mail_configuration()
    db, _ = store()
    token = secrets.token_urlsafe(32)
    now = time.time()
    try:
        db.execute('BEGIN IMMEDIATE')
        db.execute('DELETE FROM recovery_attempts WHERE created<?', (now - 3600,))
        attempts = db.execute('SELECT created FROM recovery_attempts ORDER BY created DESC').fetchall()
        if len(attempts) >= 3 or (attempts and now - attempts[0][0] < 60):
            raise HTTPException(429, '重設信寄送次數過多，請稍後再試')
        db.execute('INSERT INTO recovery_attempts VALUES (?)', (now,))
        db.execute('INSERT INTO password_resets VALUES (?,?)', (fingerprint(token), now + TTL))
        db.commit()
        try:
            send_reset_email(config, token)
        except Exception:
            db.execute('DELETE FROM password_resets WHERE token=?', (fingerprint(token),))
            db.commit()
            raise HTTPException(502, '重設信寄送失敗，請稍後再試或聯絡網站管理者') from None
        db.execute('DELETE FROM password_resets WHERE token<>?', (fingerprint(token),))
        db.commit()
        response.headers['Cache-Control'] = 'no-store'
        return {'ok': True, 'message': '重設連結已寄至管理員信箱，請於 15 分鐘內使用。'}
    finally:
        db.close()


class Reset(BaseModel):
    token: str = Field(min_length=40, max_length=100)
    new_password: str = Field(min_length=8, max_length=512)


@router.post('/reset')
def reset_password(body: Reset, request: Request, response: Response):
    same_origin(request)
    encoded = password_hash(body.new_password)
    db, _ = store()
    try:
        db.execute('BEGIN IMMEDIATE')
        row = db.execute('SELECT expires FROM password_resets WHERE token=?', (fingerprint(body.token),)).fetchone()
        if not row or row[0] <= time.time():
            raise HTTPException(400, '重設連結已失效，請重新申請')
        db.execute('UPDATE administrator SET password=?,password_pending=0 WHERE id=1', (encoded,))
        db.execute('DELETE FROM password_resets')
        db.execute('DELETE FROM sessions')
        db.execute('DELETE FROM attempts')
        db.commit()
        response.delete_cookie(COOKIE, path='/')
        response.delete_cookie(COOKIE, path='/api/admin')
        response.headers['Cache-Control'] = 'no-store'
        return {'ok': True}
    finally:
        db.close()
