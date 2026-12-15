"""Confidential web client for approved OpenAI plan access. No dynamic registration."""
import base64
import hashlib
import json
import os
import secrets
import time
from urllib.parse import urlencode

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException

from app.services.plan_transport import PlanHeaders

ISSUER = 'https://auth.openai.com'
RESOURCE = 'https://api.openai.com/v1'
CALLBACK = 'https://composition-ocr.vercel.app/auth/openai/callback'
PLAN = {'resource.invoke', 'chatgpt.tokens.use.direct'}
SCOPE = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'


def enabled():
    # The server credentials start OAuth. Only the returned grant permits billing.
    if not all(os.getenv(k,'').strip() for k in ('OPENAI_CLIENT_ID','OPENAI_CLIENT_SECRET')):
        return False
    try:
        Fernet(os.environ['PLAN_TOKEN_KEY'].encode())
    except (KeyError,ValueError):
        return False
    return True


def cipher():
    if not enabled():
        raise HTTPException(503,'尚未開通 ChatGPT 訂閱授權。')
    return Fernet(os.environ['PLAN_TOKEN_KEY'].encode())


def authorize_url(state, verifier, nonce):
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
    return ISSUER+'/api/accounts/authorize?'+urlencode(dict(
        response_type='code', client_id=os.environ['OPENAI_CLIENT_ID'], redirect_uri=CALLBACK,
        scope=SCOPE, resource=RESOURCE, state=state, nonce=nonce,
        code_challenge=challenge, code_challenge_method='S256'))


def exchange(**form):
    with httpx.Client(timeout=12,trust_env=False) as client:
        response = client.post(ISSUER+'/api/accounts/oauth/token', data={
            **form, 'client_id':os.environ['OPENAI_CLIENT_ID'],
            'client_secret':os.environ['OPENAI_CLIENT_SECRET'], 'resource':RESOURCE})
        response.raise_for_status()
        return response.json()


def identity(token, nonce):
    import jwt
    keys = jwt.PyJWKClient(ISSUER+'/.well-known/jwks.json',timeout=10)
    key = keys.get_signing_key_from_jwt(token).key
    client = os.environ['OPENAI_CLIENT_ID']
    claims = jwt.decode(token,key,algorithms=['RS256'],audience=client,issuer=ISSUER,
                        options={'require':['iss','sub','aud','iat','exp','nonce']})
    if not secrets.compare_digest(claims['nonce'],nonce) or claims.get('azp',client)!=client:
        raise ValueError('Invalid OpenID binding')
    if isinstance(claims['aud'],list) and len(claims['aud'])>1 and claims.get('azp')!=client:
        raise ValueError('Missing authorized party')
    return hashlib.sha256(json.dumps([ISSUER,client,claims['sub']]).encode()).hexdigest()


def seal(data, owner, previous=None):
    previous = previous or {}
    scopes = data.get('scope',previous.get('scope',''))
    refresh = data.get('refresh_token',previous.get('refresh_token'))
    if (not PLAN.issubset(scopes.split()) or not refresh or not data.get('access_token')
            or data['token_type'].lower()!='bearer' or int(data['expires_in'])<=0):
        raise ValueError('Missing plan authorization')
    grant = dict(owner=owner,access_token=data['access_token'],refresh_token=refresh,
                 scope=scopes,expires=int(time.time())+int(data['expires_in']))
    return cipher().encrypt(json.dumps(grant).encode())


def unseal(blob, owner):
    grant = json.loads(cipher().decrypt(bytes(blob)))
    if grant['owner']!=owner or not PLAN.issubset(grant['scope'].split()):
        raise ValueError('Invalid token binding')
    return grant


def headers(db, member):
    try:
        row = db.execute('SELECT identity_hash,credentials FROM plan_connections WHERE member=%s FOR UPDATE',
                         (member,)).fetchone()
        if not row:
            raise HTTPException(403,'請重新連接個人訂閱。')
        owner, blob = row
        grant = unseal(blob,owner)
        if grant['expires'] <= time.time()+90:
            result = exchange(grant_type='refresh_token',refresh_token=grant['refresh_token'])
            new = seal(result,owner,grant)
            db.execute('UPDATE plan_connections SET credentials=%s WHERE member=%s',(new,member))
            grant = unseal(new,owner)
        return PlanHeaders(Authorization='Bearer '+grant['access_token'])
    except (InvalidToken,httpx.HTTPError,KeyError,TypeError,ValueError):
        raise HTTPException(403,'個人訂閱授權已失效，請重新連接。未改扣平台額度。') from None


def revoke(blob, owner):
    try:
        grant = unseal(blob,owner)
        res = httpx.post(ISSUER+'/api/accounts/oauth/revoke',data={
            'client_id':os.environ['OPENAI_CLIENT_ID'],'client_secret':os.environ['OPENAI_CLIENT_SECRET'],
            'token':grant['refresh_token'],'token_type_hint':'refresh_token'},timeout=10,trust_env=False)
        return res.status_code==200
    except (InvalidToken,httpx.HTTPError,KeyError,TypeError,ValueError,HTTPException):
        return False
