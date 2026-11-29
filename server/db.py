"""SQLite storage for the Smart Schedule Assistant."""
from __future__ import annotations

import json
import os
import secrets
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Iterable

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("APP_DATA_DIR", BASE_DIR.parent / "data"))
DB_PATH = Path(os.environ.get("APP_DB", DATA_DIR / "app.db"))

_local = threading.local()


def now_iso() -> str:
    return datetime.now().replace(second=0, microsecond=0).isoformat(timespec="minutes")


def today_str() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def loads(value: Any, default: Any = None) -> Any:
    if value in (None, ""):
        return default
    if isinstance(value, (dict, list)):
        return value
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return default


def connect(path: Path | str | None = None) -> sqlite3.Connection:
    path = Path(path or DB_PATH)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=15, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=8000")
    return conn


def get_db() -> sqlite3.Connection:
    """One connection per thread (Waitress uses a small thread pool)."""
    key = str(DB_PATH)
    conn = getattr(_local, "conn", None)
    if conn is None or getattr(_local, "key", None) != key:
        conn = connect(DB_PATH)
        _local.conn = conn
        _local.key = key
    return conn


@contextmanager
def tx() -> Iterable[sqlite3.Connection]:
    conn = get_db()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise


SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  color TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  invite_code TEXT UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name TEXT NOT NULL,
  initial TEXT NOT NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  color TEXT NOT NULL DEFAULT '#64748B',
  account_id TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS calendars (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'app',
  source_account TEXT,
  readonly INTEGER NOT NULL DEFAULT 0,
  visible INTEGER NOT NULL DEFAULT 1,
  is_default INTEGER NOT NULL DEFAULT 0,
  sync_mode TEXT NOT NULL DEFAULT 'two_way',
  last_sync_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  calendar_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  location TEXT DEFAULT '',
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  all_day INTEGER NOT NULL DEFAULT 0,
  timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  recurrence TEXT,
  exdates TEXT,
  reminder_minutes INTEGER,
  priority TEXT NOT NULL DEFAULT 'normal',
  busy_status TEXT NOT NULL DEFAULT 'busy',
  visibility TEXT NOT NULL DEFAULT 'default',
  attendees TEXT,
  task_id TEXT,
  source TEXT NOT NULL DEFAULT 'app',
  source_event_id TEXT,
  read_only INTEGER NOT NULL DEFAULT 0,
  color TEXT,
  status TEXT NOT NULL DEFAULT 'confirmed',
  ai_run_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_start ON events(start_at);
CREATE INDEX IF NOT EXISTS idx_events_task ON events(task_id);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  title TEXT NOT NULL,
  notes TEXT DEFAULT '',
  due_at TEXT,
  priority TEXT NOT NULL DEFAULT 'normal',
  estimated_minutes INTEGER NOT NULL DEFAULT 30,
  status TEXT NOT NULL DEFAULT 'todo',
  tags TEXT,
  checklist TEXT,
  project TEXT DEFAULT '',
  completed_at TEXT,
  scheduled_start TEXT,
  scheduled_end TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_at);

CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider_type TEXT NOT NULL DEFAULT 'openai_compatible',
  base_url TEXT NOT NULL,
  model TEXT NOT NULL,
  api_key_enc TEXT,
  key_hint TEXT DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0,
  temperature REAL NOT NULL DEFAULT 0.3,
  max_tokens INTEGER NOT NULL DEFAULT 1200,
  timeout INTEGER NOT NULL DEFAULT 45,
  created_at TEXT NOT NULL,
  last_test_at TEXT,
  last_test_ok INTEGER
);

CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  account_label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'disconnected',
  sync_mode TEXT NOT NULL DEFAULT 'two_way',
  scopes TEXT,
  calendars TEXT,
  config TEXT,
  last_sync_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_runs (
  id TEXT PRIMARY KEY,
  prompt TEXT NOT NULL,
  constraints TEXT,
  plan TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  source TEXT NOT NULL DEFAULT 'local',
  model TEXT,
  warning TEXT,
  created_at TEXT NOT NULL,
  applied_at TEXT
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'system',
  title TEXT NOT NULL,
  body TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  read_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  nickname TEXT NOT NULL,
  initial TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id);
"""


DEFAULT_SETTINGS: dict[str, Any] = {
    "user_name": "林小满",
    "user_email": "xiaoman.lin@example.com",
    "user_initial": "满",
    "locale": "zh-CN",
    "region": "CN",
    "timezone": "Asia/Shanghai",
    "week_start": 1,
    "date_format": "YYYY/MM/DD",
    "time_format": "24",
    "theme": "light",
    "default_workspace": "ws_personal",
    "default_view": "week",
    "show_lunar": True,
    "notify_enabled": True,
    "notify_lead_minutes": 10,
    "notify_sound": True,
    "work_start": "09:00",
    "work_end": "18:30",
    "lunch_start": "12:00",
    "lunch_end": "13:30",
    "latest_end": "21:30",
    "max_daily_minutes": 360,
    "buffer_minutes": 10,
    "ai_privacy_mode": False,
    "ai_send_titles": True,
    "ai_send_notes": False,
    "ai_avoid_lunch": True,
    "ai_prefer_morning": True,
    "onboarded": False,
    "current_workspace": "ws_personal",
    "weekend_planning": True,
    "official_ai_requested": False,
    # Guest profile: stored locally on this deployment, no account needed.
    "profile_source": "local",
    "avatar_color": "#2b52cc",
}


def init_db(seed: bool = True) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = connect(DB_PATH)
    conn.executescript(SCHEMA)
    _migrate(conn)
    conn.commit()
    conn.close()
    if seed:
        from seed import seed_if_empty  # local import avoids a cycle

        seed_if_empty()
    ensure_system_calendar()


def _migrate(conn) -> None:
    """Lightweight column migrations for databases created before a column existed."""
    ws_cols = {r[1] for r in conn.execute("PRAGMA table_info(workspaces)").fetchall()}
    if "invite_code" not in ws_cols:
        # SQLite cannot add a UNIQUE column in place; add the column then the index.
        conn.execute("ALTER TABLE workspaces ADD COLUMN invite_code TEXT")
        conn.commit()
        try:
            conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_ws_invite ON workspaces(invite_code)")
            conn.commit()
        except Exception:
            pass
    mem_cols = {r[1] for r in conn.execute("PRAGMA table_info(members)").fetchall()}
    if "account_id" not in mem_cols:
        conn.execute("ALTER TABLE members ADD COLUMN account_id TEXT")
        conn.commit()
    if "created_at" not in mem_cols:
        conn.execute("ALTER TABLE members ADD COLUMN created_at TEXT")
        conn.commit()


def ensure_system_calendar() -> None:
    """Make sure the writable device-calendar row exists (idempotent)."""
    conn = get_db()
    row = conn.execute("SELECT id FROM calendars WHERE id='cal_system'").fetchone()
    if row:
        return
    with tx() as c:
        c.execute(
            "INSERT INTO calendars(id,workspace_id,name,color,source,source_account,readonly,visible,is_default,"
            "sync_mode,last_sync_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            ("cal_system", "ws_personal", "系统日历", "#0F766E", "system", None, 0, 1, 0, "two_way", None, now_iso()),
        )


def get_settings() -> dict[str, Any]:
    conn = get_db()
    rows = conn.execute("SELECT key, value FROM settings").fetchall()
    stored = {r["key"]: loads(r["value"], r["value"]) for r in rows}
    merged = dict(DEFAULT_SETTINGS)
    merged.update(stored)
    return merged


def set_settings(values: dict[str, Any]) -> dict[str, Any]:
    with tx() as conn:
        for key, value in values.items():
            if key not in DEFAULT_SETTINGS:
                continue
            conn.execute(
                "INSERT INTO settings(key,value) VALUES(?,?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (key, dumps(value)),
            )
    return get_settings()


def audit(action: str, detail: Any = None) -> None:
    with tx() as conn:
        conn.execute(
            "INSERT INTO audit_log(id,action,detail,created_at) VALUES(?,?,?,?)",
            (new_id("aud"), action, dumps(detail or {}), now_iso()),
        )


def reset_data(force: bool = False) -> None:
    from seed import seed_all

    seed_all(force=force)


def rowdict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(row) if row is not None else None


def rowsdict(rows: Iterable[sqlite3.Row]) -> list[dict[str, Any]]:
    return [dict(r) for r in rows]
