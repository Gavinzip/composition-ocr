"""R-1 Mini reader. Upload and parse exactly once, without forwarding any OpenAI credentials."""

import base64
import os
import stat
from time import monotonic

import cv2
import httpx
import numpy as np
import yaml
from fastapi import HTTPException

from app.services.reducto_alignment import restore

MODEL = "r-1-mini-latest"


# Server-only marker. Never accept a config path or credential from a form.
CLOUD_CONFIG = object()


def cloud_enabled():
    key = os.environ.get("REDUCTO_API_KEY", "").strip()
    return bool(key and key.isascii() and key.isprintable() and not any(c.isspace() for c in key))


def key_for(config):
    if config is CLOUD_CONFIG:
        if not cloud_enabled():
            raise HTTPException(503, "平台尚未設定 Reducto，未送出。")
        return os.environ["REDUCTO_API_KEY"].strip()

    try:
        if config is None:
            raise ValueError
        fd = os.open(config, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(stream.fileno())
            if (
                not stat.S_ISREG(info.st_mode)
                or info.st_uid != os.getuid()
                or info.st_mode & 0o077
                or info.st_size > 16384
            ):
                raise ValueError
            key = yaml.safe_load(stream.read(16385))["api_key"]
            if (
                not isinstance(key, str)
                or not key.isascii()
                or not key.isprintable()
                or not key.strip()
            ):
                raise ValueError
            return key.strip()
    except (OSError, ValueError, TypeError, KeyError, yaml.YAMLError):
        raise HTTPException(
            409, "無法安全讀取 Reducto CLI 設定，請確認登入及檔案權限。未送出。"
        ) from None


def read(summary, config):
    key = key_for(config)
    png = base64.b64decode(summary["model_image"].split(",", 1)[1], validate=True)
    im = cv2.imdecode(np.frombuffer(png, np.uint8), 0)
    audit = dict(
        provider="reducto",
        model=MODEL,
        stage="image_read",
        status="failed",
        api_calls=0,
        usage=None,
    )
    start = monotonic()
    try:
        with httpx.Client(
            base_url="https://platform.reducto.ai/",
            headers={"Authorization": "Bearer " + key},
            timeout=80,
            trust_env=False,
            follow_redirects=False,
        ) as client:
            audit["api_calls"] = 1
            uploaded = client.post(
                "upload", files={"file": ("grid.png", png, "image/png")}
            )
            fid = uploaded.raise_for_status().json()["file_id"]
            if not isinstance(fid, str) or not fid.startswith("reducto://"):
                raise ValueError
            audit["api_calls"] = 2
            resp = client.post(
                "parse",
                json={
                    "input": fid,
                    "settings": {
                        "model": MODEL,
                        "return_citations": True,
                        "return_ocr_data": True,
                    },
                    "formatting": {"table_output_format": "html"},
                },
            )
            body = resp.raise_for_status().json()
            usage = body["usage"]
            if (
                usage["num_pages"] != 1
                or usage["usage_breakdown"]["parse_model"] != "R-1 Mini"
            ):
                raise ValueError
            audit["usage"] = {"pages": 1}
            if type(usage.get("credits")) in (float, int):
                audit["usage"]["credits"] = usage["credits"]
            grid = restore(
                body["result"],
                summary["ink_rows"],
                im,
                summary["columns"],
                summary["rows"],
            )
            audit.update(
                status="completed", elapsed_seconds=round(monotonic() - start, 2)
            )
            return grid, audit
    except (
        httpx.HTTPError,
        KeyError,
        TypeError,
        ValueError,
        AttributeError,
        IndexError,
        OverflowError,
        cv2.error,
    ) as error:
        audit["elapsed_seconds"] = round(monotonic() - start, 2)
        status = (
            error.response.status_code
            if isinstance(error, httpx.HTTPStatusError)
            else None
        )
        reason = {
            401: "Reducto 登入失效",
            402: "Reducto 額度不足",
            403: "Reducto 未授權",
            429: "Reducto 已達速率或用量限制",
        }.get(status, "Reducto 回覆無法核對")
        raise HTTPException(
            502,
            {
                "code": "reducto_failed",
                "audit": audit,
                "message": reason + "。可能已使用額度，未重送或轉用其他模型，未送批。",
            },
        ) from None
