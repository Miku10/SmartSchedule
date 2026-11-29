"""API-key encryption at rest.

The Fernet key is stored beside the SQLite database (0600). For a production
deployment this should be replaced by an OS keychain / KMS reference, as the
PRD requires. Keys are never written to logs or returned by the API.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
from pathlib import Path

from db import DATA_DIR

KEY_FILE = Path(os.environ.get("APP_SECRET_FILE", DATA_DIR / "secret.key"))

try:
    from cryptography.fernet import Fernet, InvalidToken

    _HAS_FERNET = True
except Exception:  # pragma: no cover - fallback for minimal environments
    Fernet = None
    InvalidToken = Exception
    _HAS_FERNET = False


def _key() -> bytes:
    env = os.environ.get("APP_SECRET_KEY")
    if env:
        return base64.urlsafe_b64encode(hashlib.sha256(env.encode("utf-8")).digest())
    KEY_FILE.parent.mkdir(parents=True, exist_ok=True)
    if not KEY_FILE.exists():
        KEY_FILE.write_bytes(Fernet.generate_key() if _HAS_FERNET else os.urandom(32))
        try:
            KEY_FILE.chmod(0o600)
        except OSError:
            pass
    return KEY_FILE.read_bytes().strip()


def encrypt(value: str) -> str:
    if not value:
        return ""
    raw = value.encode("utf-8")
    if _HAS_FERNET:
        return "fernet:" + Fernet(_key()).encrypt(raw).decode("ascii")
    key = _key()
    stream = b""
    counter = 0
    while len(stream) < len(raw):
        stream += hashlib.sha256(key + counter.to_bytes(4, "big")).digest()
        counter += 1
    body = bytes(a ^ b for a, b in zip(raw, stream))
    tag = hmac.new(key, body, hashlib.sha256).hexdigest()
    return "xor:" + base64.urlsafe_b64encode(body).decode("ascii") + ":" + tag


def decrypt(token: str) -> str:
    if not token:
        return ""
    try:
        if token.startswith("fernet:") and _HAS_FERNET:
            return Fernet(_key()).decrypt(token[7:].encode("ascii")).decode("utf-8")
        if token.startswith("xor:"):
            _, body_b64, tag = token.split(":", 2)
            body = base64.urlsafe_b64decode(body_b64.encode("ascii"))
            key = _key()
            expected = hmac.new(key, body, hashlib.sha256).hexdigest()
            if not hmac.compare_digest(tag, expected):
                return ""
            stream = b""
            counter = 0
            while len(stream) < len(body):
                stream += hashlib.sha256(key + counter.to_bytes(4, "big")).digest()
                counter += 1
            return bytes(a ^ b for a, b in zip(body, stream)).decode("utf-8")
    except (InvalidToken, ValueError, TypeError):
        return ""
    return ""


def hint(value: str) -> str:
    if not value:
        return ""
    if len(value) <= 8:
        return "••••"
    return value[:3] + "…" + value[-4:]
