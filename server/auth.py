"""Guest-first accounts.

The whole app (events, tasks, local AI scheduling, ICS, system calendar) works
without any account, using profile information stored on the device. An account
is only required for official AI capabilities, which additionally need a
server-side entitlement that this deployment does not have.
"""
from __future__ import annotations

import hashlib
import re
import secrets
from datetime import datetime, timedelta
from typing import Any

from db import get_db, new_id, now_iso, tx

SESSION_COOKIE = "ssa_sid"
SESSION_DAYS = 30
PBKDF2_ROUNDS = 120_000
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]{2,}$")


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ROUNDS)
    return f"pbkdf2_sha256${PBKDF2_ROUNDS}${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, rounds, salt_hex, digest_hex = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), int(rounds)
        )
        return secrets.compare_digest(dk.hex(), digest_hex)
    except (ValueError, TypeError):
        return False


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def public_account(row: dict[str, Any] | Any) -> dict[str, Any]:
    item = dict(row)
    item.pop("password_hash", None)
    item["has_password"] = True
    return item


def normalize_email(value: str) -> str:
    email = str(value or "").strip().lower()
    if not EMAIL_RE.match(email):
        raise ValueError("请输入有效的邮箱地址")
    if len(email) > 160:
        raise ValueError("邮箱地址过长")
    return email


def validate_password(value: str) -> str:
    password = str(value or "")
    if len(password) < 6:
        raise ValueError("密码至少 6 位")
    if len(password) > 128:
        raise ValueError("密码过长")
    return password


def clean_nickname(value: str, fallback: str = "") -> str:
    name = str(value or "").strip()[:40]
    return name or fallback


def initial_of(name: str) -> str:
    return (name or "?").strip()[-1:] or "?"


def find_by_email(email: str) -> dict[str, Any] | None:
    row = get_db().execute("SELECT * FROM accounts WHERE email=?", (email,)).fetchone()
    return dict(row) if row else None


def create_account(email: str, password: str, nickname: str = "") -> dict[str, Any]:
    email = normalize_email(email)
    password = validate_password(password)
    if find_by_email(email):
        raise ValueError("该邮箱已注册，请直接登录")
    name = clean_nickname(nickname, email.split("@")[0])
    aid = new_id("acct")
    with tx() as c:
        c.execute(
            "INSERT INTO accounts(id,email,password_hash,nickname,initial,created_at,last_login_at) "
            "VALUES(?,?,?,?,?,?,?)",
            (aid, email, hash_password(password), name, initial_of(name), now_iso(), None),
        )
        row = c.execute("SELECT * FROM accounts WHERE id=?", (aid,)).fetchone()
    return dict(row)


def authenticate(email: str, password: str) -> dict[str, Any] | None:
    try:
        email = normalize_email(email)
    except ValueError:
        return None
    row = find_by_email(email)
    if not row or not verify_password(str(password or ""), row["password_hash"]):
        return None
    with tx() as c:
        c.execute("UPDATE accounts SET last_login_at=? WHERE id=?", (now_iso(), row["id"]))
    row["last_login_at"] = now_iso()
    return row


def create_session(account_id: str) -> str:
    token = secrets.token_urlsafe(32)
    expires = (datetime.now() + timedelta(days=SESSION_DAYS)).isoformat(timespec="seconds")
    with tx() as c:
        c.execute(
            "INSERT INTO sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)",
            (_token_hash(token), account_id, now_iso(), expires),
        )
    return token


def drop_session(token: str) -> None:
    if not token:
        return
    with tx() as c:
        c.execute("DELETE FROM sessions WHERE token_hash=?", (_token_hash(token),))


def account_for_token(token: str | None) -> dict[str, Any] | None:
    if not token:
        return None
    conn = get_db()
    row = conn.execute(
        "SELECT * FROM sessions WHERE token_hash=?", (_token_hash(token),)
    ).fetchone()
    if not row:
        return None
    if row["expires_at"] < now_iso():
        with tx() as c:
            c.execute("DELETE FROM sessions WHERE token_hash=?", (_token_hash(token),))
        return None
    account = conn.execute("SELECT * FROM accounts WHERE id=?", (row["account_id"],)).fetchone()
    return dict(account) if account else None


def token_from_request(request) -> str | None:
    auth_header = request.headers.get("Authorization", "")
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    return request.cookies.get(SESSION_COOKIE)


def current_account(request) -> dict[str, Any] | None:
    return account_for_token(token_from_request(request))


def update_profile(account_id: str, data: dict[str, Any]) -> dict[str, Any]:
    conn = get_db()
    row = conn.execute("SELECT * FROM accounts WHERE id=?", (account_id,)).fetchone()
    if not row:
        raise ValueError("账号不存在")
    current = dict(row)
    email = current["email"]
    if data.get("email"):
        email = normalize_email(data["email"])
        other = find_by_email(email)
        if other and other["id"] != account_id:
            raise ValueError("该邮箱已被其他账号使用")
    nickname = clean_nickname(data.get("nickname"), current["nickname"])
    initial = clean_nickname(data.get("initial"), "") or initial_of(nickname)
    with tx() as c:
        c.execute(
            "UPDATE accounts SET email=?,nickname=?,initial=? WHERE id=?",
            (email, nickname, initial[:2], account_id),
        )
        row = c.execute("SELECT * FROM accounts WHERE id=?", (account_id,)).fetchone()
    return dict(row)
