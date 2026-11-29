"""Smart Schedule Assistant — Flask API + static PWA host."""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import time
from datetime import date, datetime, time as dtime, timedelta
from pathlib import Path
from typing import Any

import requests
from flask import Flask, Response, abort, jsonify, request, send_from_directory

import crypto
import ics as ics_tools
import system_calendar
from auth import (
    SESSION_COOKIE,
    authenticate,
    clean_nickname,
    create_account,
    create_session,
    current_account,
    drop_session,
    initial_of,
    public_account,
    update_profile,
)
from db import (
    DATA_DIR,
    DEFAULT_SETTINGS,
    DB_PATH,
    audit,
    dumps,
    get_db,
    get_settings,
    init_db,
    loads,
    new_id,
    now_iso,
    rowsdict,
    set_settings,
    today_str,
    tx,
)
from planner import (
    PRIORITY_RANK,
    build_plan,
    date_key,
    expand_events,
    fmt,
    parse_dt,
    validate_external_plan,
)

BASE_DIR = Path(__file__).resolve().parent
WEB_DIST = Path(os.environ.get("WEB_DIST", BASE_DIR.parent / "web" / "dist"))
APP_VERSION = "1.0.0"

# Supported AI API formats. Everything is user-configured (BYOK); there is no
# official/subscription tier in this build.
API_FORMATS = {
    "openai": "OpenAI 兼容（/v1/chat/completions）",
    "anthropic": "Anthropic（/v1/messages）",
    "gemini": "Google Gemini（generateContent）",
    "ollama": "Ollama 本地（/api/chat）",
}

app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = 12 * 1024 * 1024
app.json.ensure_ascii = False
app.json.sort_keys = False

init_db(seed=True)


# ---------------------------------------------------------------------------
# Serialization helpers
# ---------------------------------------------------------------------------


def event_out(row: dict[str, Any]) -> dict[str, Any]:
    item = dict(row)
    for key in ("recurrence", "exdates", "attendees"):
        item[key] = loads(item.get(key), [] if key != "recurrence" else None)
    for key in ("all_day", "read_only"):
        item[key] = bool(item.get(key))
    if item.get("exdates") is None:
        item["exdates"] = []
    item["duration_minutes"] = max(
        0, int((parse_dt(item["end_at"]) - parse_dt(item["start_at"])).total_seconds() // 60)
    ) if parse_dt(item["start_at"]) and parse_dt(item["end_at"]) else 0
    return item


def task_out(row: dict[str, Any]) -> dict[str, Any]:
    item = dict(row)
    item["tags"] = loads(item.get("tags"), [])
    item["checklist"] = loads(item.get("checklist"), [])
    item["overdue"] = bool(
        item.get("due_at") and item.get("status") != "done" and item["due_at"][:10] < today_str()
    )
    return item


def provider_out(row: dict[str, Any]) -> dict[str, Any]:
    item = dict(row)
    item.pop("api_key_enc", None)
    item["is_default"] = bool(item.get("is_default"))
    item["last_test_ok"] = None if item.get("last_test_ok") is None else bool(item["last_test_ok"])
    item["has_key"] = bool(item.get("key_hint"))
    item["provider_type"] = item.get("provider_type") or "openai"
    return item


def connection_out(row: dict[str, Any]) -> dict[str, Any]:
    item = dict(row)
    item["scopes"] = loads(item.get("scopes"), [])
    item["calendars"] = loads(item.get("calendars"), [])
    item["config"] = loads(item.get("config"), {})
    item.pop("access_token", None)
    item.pop("refresh_token", None)
    return item


def stats() -> dict[str, Any]:
    conn = get_db()
    events = [event_out(r) for r in conn.execute("SELECT * FROM events").fetchall()]
    tasks = [task_out(r) for r in conn.execute("SELECT * FROM tasks").fetchall()]
    today = date.today()
    tkey = today_str()
    instances = expand_events(events, today, today)
    due_today = [t for t in tasks if t.get("due_at") and t["due_at"][:10] == tkey]
    done_today = [t for t in tasks if t.get("completed_at") and t["completed_at"][:10] == tkey]
    overdue = [t for t in tasks if t.get("due_at") and t["due_at"][:10] < tkey and t["status"] != "done"]
    focus = sum(
        int((parse_dt(e["end_at"]) - parse_dt(e["start_at"])).total_seconds() // 60)
        for e in instances
        if e.get("task_id") and e.get("busy_status") in ("focus", "busy")
        and parse_dt(e["start_at"]) and parse_dt(e["end_at"])
    )
    week_start = today - timedelta(days=today.weekday())
    week_done = [
        t for t in tasks
        if t.get("completed_at") and datetime.fromisoformat(t["completed_at"]).date() >= week_start
    ]
    total_due_or_done = len([t for t in due_today if t["status"] == "done"] + done_today)
    total_today = len({t["id"] for t in due_today + done_today})
    rate = round(100 * len({t["id"] for t in done_today}) / total_today) if total_today else 0
    streak = 0
    cursor = today
    while True:
        found = any(t.get("completed_at") and t["completed_at"][:10] == cursor.isoformat() for t in tasks)
        if not found:
            break
        streak += 1
        cursor -= timedelta(days=1)
        if streak > 60:
            break
    return {
        "today_events": len(instances),
        "due_today": len([t for t in due_today if t["status"] != "done"]),
        "done_today": len(done_today),
        "completion_rate": rate,
        "overdue": len(overdue),
        "focus_minutes_today": focus,
        "week_completed": len(week_done),
        "focus_minutes_week": sum(
            int((parse_dt(e["end_at"]) - parse_dt(e["start_at"])).total_seconds() // 60)
            for e in expand_events(events, week_start, today)
            if e.get("task_id") and parse_dt(e["start_at"]) and parse_dt(e["end_at"])
        ),
        "streak_days": streak,
        "unread_notifications": conn.execute("SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL").fetchone()["n"],
    }


def serialize_state() -> dict[str, Any]:
    conn = get_db()
    settings = get_settings()
    account = current_account(request)
    if account:
        # Signed in: personal workspace + every shared space this account belongs to.
        ws_rows = conn.execute(
            "SELECT DISTINCT w.* FROM workspaces w LEFT JOIN members m ON m.workspace_id=w.id "
            "WHERE w.type='personal' OR (m.account_id=? AND m.status='active') "
            "ORDER BY CASE w.type WHEN 'personal' THEN 0 WHEN 'family' THEN 1 ELSE 2 END",
            (account["id"],),
        ).fetchall()
    else:
        ws_rows = conn.execute(
            "SELECT * FROM workspaces WHERE type='personal' "
            "ORDER BY CASE type WHEN 'personal' THEN 0 WHEN 'family' THEN 1 ELSE 2 END"
        ).fetchall()
    workspaces = [workspace_out(r, account) for r in ws_rows]
    if account:
        user = {
            "id": account["id"],
            "name": account["nickname"],
            "email": account["email"],
            "initial": account["initial"],
        }
    else:
        user = {
            "id": "local",
            "name": settings["user_name"],
            "email": settings["user_email"],
            "initial": settings["user_initial"],
        }
    return {
        "version": APP_VERSION,
        "server_time": datetime.now().isoformat(timespec="seconds"),
        "today": today_str(),
        "user": user,
        "account": public_account(account) if account else None,
        "signed_in": bool(account),
        "settings": settings,
        "workspaces": workspaces,
        "calendars": rowsdict(conn.execute("SELECT * FROM calendars ORDER BY created_at").fetchall()),
        "events": [event_out(r) for r in conn.execute("SELECT * FROM events ORDER BY start_at").fetchall()],
        "tasks": [task_out(r) for r in conn.execute("SELECT * FROM tasks ORDER BY CASE status WHEN 'done' THEN 1 ELSE 0 END, due_at IS NULL, due_at").fetchall()],
        "providers": [provider_out(r) for r in conn.execute("SELECT * FROM providers ORDER BY is_default DESC, created_at").fetchall()],
        "connections": [connection_out(r) for r in conn.execute("SELECT * FROM connections ORDER BY CASE provider WHEN 'device' THEN 0 WHEN 'ics' THEN 1 WHEN 'google' THEN 2 ELSE 3 END").fetchall()],
        "official": {"enabled": False, "removed": True},
        "stats": stats(),
        "notifications": rowsdict(conn.execute("SELECT * FROM notifications ORDER BY created_at DESC LIMIT 20").fetchall()),
    }


def calendar_for(workspace_id: str, preferred: str | None = None) -> str:
    conn = get_db()
    if preferred:
        row = conn.execute("SELECT id FROM calendars WHERE id=?", (preferred,)).fetchone()
        if row:
            return row["id"]
    row = conn.execute(
        "SELECT id FROM calendars WHERE workspace_id=? ORDER BY is_default DESC, created_at LIMIT 1",
        (workspace_id,),
    ).fetchone()
    if not row:
        raise ValueError("工作空间没有可用日历")
    return row["id"]


# ---------------------------------------------------------------------------
# System calendar (Evolution Data Server)
# ---------------------------------------------------------------------------


def system_connection() -> dict[str, Any]:
    conn = get_db()
    row = conn.execute("SELECT * FROM connections WHERE id='conn_device'").fetchone()
    if not row:
        return {"status": "disconnected", "config": {}}
    item = connection_out(dict(row))
    item["config"] = loads(row["config"], {})
    return item


def system_source_uid() -> str | None:
    return system_connection().get("config", {}).get("source_uid")


def system_ready() -> bool:
    conn = system_connection()
    return conn.get("status") == "connected" and bool(conn.get("config", {}).get("source_uid"))


def _system_push_create(eid: str, payload: dict[str, Any]) -> None:
    if payload.get("calendar_id") != "cal_system" or not system_ready():
        return
    uid = system_calendar.create_event(payload, system_source_uid())
    with tx() as c:
        c.execute(
            "UPDATE events SET source='system', source_event_id=?, read_only=0, updated_at=? WHERE id=?",
            (uid, now_iso(), eid),
        )


def _system_push_update(ev: dict[str, Any], payload: dict[str, Any]) -> None:
    if ev.get("source") != "system" or not ev.get("source_event_id") or not system_ready():
        return
    system_calendar.update_event(ev["source_event_id"], payload, system_source_uid())


def _system_push_delete(ev: dict[str, Any]) -> None:
    if ev.get("source") != "system" or not ev.get("source_event_id") or not system_ready():
        return
    system_calendar.delete_event(ev["source_event_id"], system_source_uid())


def sync_system_calendar() -> dict[str, Any]:
    """Pull events from the desktop system calendar into the app (two-way id)."""
    if not system_ready():
        raise ValueError("系统日历尚未连接")
    remote = system_calendar.list_events(system_source_uid())
    conn = get_db()
    existing = {
        row["source_event_id"]: dict(row)
        for row in conn.execute("SELECT * FROM events WHERE source='system' AND source_event_id IS NOT NULL").fetchall()
    }
    created = updated = removed = 0
    seen = set()
    stamp = now_iso()
    with tx() as c:
        for ev in remote:
            uid = ev["uid"]
            seen.add(uid)
            payload = {
                "title": ev["title"],
                "description": ev["description"],
                "location": ev["location"],
                "start_at": ev["start_at"],
                "end_at": ev["end_at"],
                "all_day": 1 if ev["all_day"] else 0,
                "timezone": "Asia/Shanghai",
                "recurrence": dumps(ev["recurrence"]) if ev.get("recurrence") else None,
                "exdates": dumps([]),
                "reminder_minutes": None,
                "priority": "normal",
                "busy_status": "busy",
                "visibility": "default",
                "attendees": dumps([]),
                "task_id": None,
                "source": "system",
                "source_event_id": uid,
                "read_only": 0,
                "color": None,
                "status": "confirmed",
                "ai_run_id": None,
                "created_at": stamp,
                "updated_at": stamp,
            }
            if uid in existing:
                row = existing[uid]
                c.execute(
                    "UPDATE events SET title=?,description=?,location=?,start_at=?,end_at=?,all_day=?,recurrence=?,"
                    "workspace_id=?,calendar_id=?,updated_at=? WHERE id=?",
                    (payload["title"], payload["description"], payload["location"], payload["start_at"],
                     payload["end_at"], payload["all_day"], payload["recurrence"], "ws_personal", "cal_system",
                     stamp, row["id"]),
                )
                updated += 1
            else:
                c.execute(
                    "INSERT INTO events(id,workspace_id,calendar_id,title,description,location,start_at,end_at,all_day,"
                    "timezone,recurrence,exdates,reminder_minutes,priority,busy_status,visibility,attendees,task_id,source,"
                    "source_event_id,read_only,color,status,ai_run_id,created_at,updated_at) "
                    "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (new_id("evt"), "ws_personal", "cal_system", payload["title"], payload["description"],
                     payload["location"], payload["start_at"], payload["end_at"], payload["all_day"], "Asia/Shanghai",
                     payload["recurrence"], dumps([]), None, "normal", "busy", "default", dumps([]), None,
                     "system", uid, 0, None, "confirmed", None, stamp, stamp),
                )
                created += 1
        for uid, row in existing.items():
            if uid not in seen:
                c.execute("DELETE FROM events WHERE id=?", (row["id"],))
                removed += 1
        c.execute(
            "UPDATE connections SET last_sync_at=?, last_error=NULL, status='connected', calendars=?, account_label=? WHERE id='conn_device'",
            (stamp, dumps([{"id": "cal_system", "name": "系统日历"}]), "系统日历 · Evolution"),
        )
    calibrate = get_db().execute("SELECT * FROM calendars WHERE id='cal_system'").fetchone()
    audit("system.sync", {"created": created, "updated": updated, "removed": removed})
    return {"created": created, "updated": updated, "removed": removed, "total": len(remote), "last_sync_at": stamp}


@app.route("/api/system-calendar/status")
def system_calendar_status():
    ok, err = system_calendar.available()
    sources: list[dict[str, Any]] = []
    if ok:
        try:
            sources = system_calendar.list_sources()
        except Exception as exc:  # pragma: no cover - host dependent
            ok, err = False, str(exc)
    conn = system_connection()
    return jsonify({
        "available": ok,
        "error": err,
        "sources": sources,
        "connected": conn.get("status") == "connected",
        "source_uid": conn.get("config", {}).get("source_uid"),
        "account_label": conn.get("account_label"),
        "last_sync_at": conn.get("last_sync_at"),
        "sync_mode": conn.get("sync_mode", "two_way"),
    })


@app.route("/api/system-calendar/connect", methods=["POST"])
def system_calendar_connect():
    data = request.get_json(force=True) or {}
    source_uid = clean_text(data.get("source_uid"), 80)
    ok, err = system_calendar.available()
    if not ok:
        return jsonify({"ok": False, "error": err}), 503
    sources = system_calendar.list_sources()
    chosen = next((s for s in sources if s["uid"] == source_uid), None) or (sources[0] if sources else None)
    if not chosen:
        return jsonify({"ok": False, "error": "系统里没有可用的日历"}), 400
    conn = system_connection()
    config = conn.get("config", {}) or {}
    config["source_uid"] = chosen["uid"]
    config["source_name"] = chosen["name"]
    with tx() as c:
        c.execute(
            "UPDATE connections SET status='connected', account_label=?, config=?, sync_mode='two_way' WHERE id='conn_device'",
            (f"系统日历 · {chosen['name']}", dumps(config)),
        )
    try:
        result = sync_system_calendar()
    except Exception as exc:
        with tx() as c:
            c.execute("UPDATE connections SET status='error', last_error=? WHERE id='conn_device'", (str(exc)[:200],))
        return jsonify({"ok": False, "error": f"已连接但首次同步失败：{exc}"}), 500
    audit("system.connect", {"source_uid": chosen["uid"], **result})
    return jsonify({"ok": True, "source_uid": chosen["uid"], "source_name": chosen["name"], **result})


@app.route("/api/system-calendar/sync", methods=["POST"])
def system_calendar_sync():
    try:
        result = sync_system_calendar()
        return jsonify({"ok": True, **result})
    except Exception as exc:
        with tx() as c:
            c.execute("UPDATE connections SET status='error', last_error=? WHERE id='conn_device'", (str(exc)[:200],))
        return jsonify({"ok": False, "error": str(exc)}), 400


@app.route("/api/system-calendar/disconnect", methods=["POST"])
def system_calendar_disconnect():
    with tx() as c:
        c.execute(
            "UPDATE connections SET status='disconnected', last_error=NULL, last_sync_at=NULL WHERE id='conn_device'"
        )
    audit("system.disconnect", {})
    return jsonify({"ok": True})


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------


def clean_text(value: Any, limit: int = 5000) -> str:
    return str(value or "").strip()[:limit]


def parse_time_value(value: Any, *, all_day: bool = False) -> datetime:
    text = str(value or "").strip()
    if not text:
        raise ValueError("时间不能为空")
    if all_day and re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return datetime.fromisoformat(text + "T00:00")
    try:
        return datetime.fromisoformat(text.replace("Z", ""))
    except ValueError as exc:
        raise ValueError("时间格式不正确，应为 YYYY-MM-DDTHH:MM") from exc


def normalize_event(data: dict[str, Any], existing: dict[str, Any] | None = None) -> dict[str, Any]:
    base = dict(existing or {})
    title = clean_text(data.get("title", base.get("title")), 100)
    if not title:
        raise ValueError("请填写日程标题")
    all_day = bool(data.get("all_day", base.get("all_day", False)))
    start_raw = data.get("start_at", base.get("start_at"))
    end_raw = data.get("end_at", base.get("end_at"))
    start = parse_time_value(start_raw, all_day=all_day)
    end = parse_time_value(end_raw, all_day=all_day)
    if all_day:
        start = start.replace(hour=0, minute=0)
        end = end.replace(hour=23, minute=59)
    if end <= start:
        raise ValueError("结束时间必须晚于开始时间")
    workspace_id = data.get("workspace_id", base.get("workspace_id")) or get_settings()["default_workspace"]
    conn = get_db()
    if not conn.execute("SELECT 1 FROM workspaces WHERE id=?", (workspace_id,)).fetchone():
        raise ValueError("工作空间不存在")
    calendar_id = data.get("calendar_id", base.get("calendar_id")) or calendar_for(workspace_id)
    if not conn.execute("SELECT 1 FROM calendars WHERE id=?", (calendar_id,)).fetchone():
        raise ValueError("日历不存在")
    reminder = data.get("reminder_minutes", base.get("reminder_minutes", 10))
    if reminder in ("", None):
        reminder = None
    else:
        try:
            reminder = max(0, min(10080, int(reminder)))
        except (TypeError, ValueError):
            reminder = 10
    recurrence = data.get("recurrence", base.get("recurrence"))
    if recurrence in ("", "none"):
        recurrence = None
    if recurrence is not None and not isinstance(recurrence, dict):
        raise ValueError("重复规则格式不正确")
    priority = data.get("priority", base.get("priority", "normal"))
    if priority not in PRIORITY_RANK:
        priority = "normal"
    return {
        "title": title,
        "description": clean_text(data.get("description", base.get("description", "")), 4000),
        "location": clean_text(data.get("location", base.get("location", "")), 300),
        "start_at": start.strftime("%Y-%m-%dT%H:%M"),
        "end_at": end.strftime("%Y-%m-%dT%H:%M"),
        "all_day": 1 if all_day else 0,
        "timezone": clean_text(data.get("timezone", base.get("timezone", "Asia/Shanghai")), 64) or "Asia/Shanghai",
        "recurrence": recurrence,
        "reminder_minutes": reminder,
        "priority": priority,
        "busy_status": data.get("busy_status", base.get("busy_status", "busy")) if data.get("busy_status", base.get("busy_status", "busy")) in ("busy", "free", "focus", "tentative") else "busy",
        "visibility": data.get("visibility", base.get("visibility", "default")) if data.get("visibility", base.get("visibility", "default")) in ("default", "private", "public", "attendees") else "default",
        "attendees": data.get("attendees", base.get("attendees", [])) if isinstance(data.get("attendees", base.get("attendees", [])), list) else [],
        "workspace_id": workspace_id,
        "calendar_id": calendar_id,
        "color": data.get("color", base.get("color")),
        "read_only": int(bool(base.get("read_only", 0))),
        "task_id": data.get("task_id", base.get("task_id")),
    }


def normalize_task(data: dict[str, Any], existing: dict[str, Any] | None = None) -> dict[str, Any]:
    base = dict(existing or {})
    title = clean_text(data.get("title", base.get("title")), 120)
    if not title:
        raise ValueError("请填写待办标题")
    workspace_id = data.get("workspace_id", base.get("workspace_id")) or get_settings()["default_workspace"]
    if not get_db().execute("SELECT 1 FROM workspaces WHERE id=?", (workspace_id,)).fetchone():
        raise ValueError("工作空间不存在")
    due = data.get("due_at", base.get("due_at"))
    due = str(due).strip() if due else None
    if due and not re.match(r"^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$", due):
        raise ValueError("截止时间格式不正确")
    if due and len(due) == 10:
        due += "T18:00"
    priority = data.get("priority", base.get("priority", "normal"))
    if priority not in PRIORITY_RANK:
        priority = "normal"
    tags = data.get("tags", base.get("tags", []))
    if isinstance(tags, str):
        tags = [t.strip() for t in re.split(r"[,，]", tags) if t.strip()]
    tags = [clean_text(t, 24) for t in tags][:8] if isinstance(tags, list) else []
    checklist = data.get("checklist", base.get("checklist", []))
    if not isinstance(checklist, list):
        checklist = []
    checklist = [
        {"id": str(c.get("id") or new_id("c")), "text": clean_text(c.get("text"), 200), "done": bool(c.get("done"))}
        for c in checklist if isinstance(c, dict) and str(c.get("text", "")).strip()
    ][:30]
    status = data.get("status", base.get("status", "todo"))
    if status not in ("todo", "doing", "done", "cancelled"):
        status = "todo"
    completed_at = base.get("completed_at")
    if status == "done" and not completed_at:
        completed_at = now_iso()
    if status != "done":
        completed_at = None
    try:
        estimated = max(5, min(1440, int(data.get("estimated_minutes", base.get("estimated_minutes", 30)))))
    except (TypeError, ValueError):
        estimated = 30
    return {
        "title": title,
        "notes": clean_text(data.get("notes", base.get("notes", "")), 4000),
        "due_at": due,
        "priority": priority,
        "estimated_minutes": estimated,
        "status": status,
        "tags": tags,
        "checklist": checklist,
        "project": clean_text(data.get("project", base.get("project", "")), 60),
        "completed_at": completed_at,
        "scheduled_start": data.get("scheduled_start", base.get("scheduled_start")),
        "scheduled_end": data.get("scheduled_end", base.get("scheduled_end")),
        "workspace_id": workspace_id,
    }


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


@app.after_request
def cors(response: Response) -> Response:
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    if request.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
        origin = request.headers.get("Origin", "")
        if origin.startswith("http://localhost:") or origin.startswith("http://127.0.0.1:"):
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Access-Control-Allow-Headers"] = "Content-Type"
            response.headers["Access-Control-Allow-Methods"] = "GET,POST,PATCH,DELETE,OPTIONS"
    return response


@app.route("/api/<path:_path>", methods=["OPTIONS"])
def options(_path: str):
    return ("", 204)


@app.errorhandler(ValueError)
def handle_value_error(exc: ValueError):
    return jsonify({"error": str(exc)}), 400


@app.errorhandler(404)
def handle_404(_exc):
    if request.path.startswith("/api/"):
        return jsonify({"error": "接口不存在"}), 404
    return send_from_directory(WEB_DIST, "index.html")


@app.route("/api/health")
def health():
    return jsonify({"ok": True, "version": APP_VERSION, "time": datetime.now().isoformat(timespec="seconds"), "db": str(DB_PATH)})


@app.route("/api/state")
def state():
    return jsonify(serialize_state())


@app.route("/api/events", methods=["GET"])
def list_events():
    conn = get_db()
    rows = [event_out(r) for r in conn.execute("SELECT * FROM events ORDER BY start_at").fetchall()]
    start = request.args.get("start")
    end = request.args.get("end")
    if start and end:
        try:
            s = date.fromisoformat(start[:10])
            e = date.fromisoformat(end[:10])
            rows = expand_events(rows, s, e)
        except ValueError:
            pass
    return jsonify({"events": rows})


@app.route("/api/events", methods=["POST"])
def create_event():
    payload = normalize_event(request.get_json(force=True) or {})
    eid = new_id("evt")
    stamp = now_iso()
    with tx() as conn:
        conn.execute(
            "INSERT INTO events(id,workspace_id,calendar_id,title,description,location,start_at,end_at,all_day,"
            "timezone,recurrence,exdates,reminder_minutes,priority,busy_status,visibility,attendees,task_id,source,"
            "source_event_id,read_only,color,status,ai_run_id,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (eid, payload["workspace_id"], payload["calendar_id"], payload["title"], payload["description"],
             payload["location"], payload["start_at"], payload["end_at"], payload["all_day"], payload["timezone"],
             dumps(payload["recurrence"]) if payload["recurrence"] else None, dumps([]), payload["reminder_minutes"],
             payload["priority"], payload["busy_status"], payload["visibility"], dumps(payload["attendees"]),
             payload["task_id"], "app", None, payload["read_only"], payload["color"], "confirmed", None, stamp, stamp),
        )
        row = conn.execute("SELECT * FROM events WHERE id=?", (eid,)).fetchone()
    audit("event.create", {"id": eid, "title": payload["title"]})
    # Mirror into the real system calendar when that calendar was selected.
    system_warning = None
    if payload["calendar_id"] == "cal_system":
        try:
            _system_push_create(eid, payload)
            row = conn.execute("SELECT * FROM events WHERE id=?", (eid,)).fetchone()
        except Exception as exc:  # host dependent (EDS missing / not connected)
            system_warning = f"已保存到 APP，但写入系统日历失败：{exc}"
    result = {"event": event_out(dict(row))}
    if system_warning:
        result["warning"] = system_warning
    return jsonify(result), 201


@app.route("/api/events/<eid>", methods=["PATCH"])
def update_event(eid: str):
    conn = get_db()
    row = conn.execute("SELECT * FROM events WHERE id=?", (eid,)).fetchone()
    if not row:
        abort(404)
    existing = event_out(dict(row))
    if existing.get("read_only") or existing.get("source") in ("google", "outlook") and existing.get("read_only"):
        return jsonify({"error": "这是只读的外部日历事件，不能在此修改"}), 403
    payload = normalize_event(request.get_json(force=True) or {}, existing)
    system_warning = None
    if existing.get("source") == "system":
        try:
            _system_push_update(existing, payload)
        except Exception as exc:
            system_warning = f"APP 内已更新，但同步到系统日历失败：{exc}"
    with tx() as conn:
        conn.execute(
            "UPDATE events SET workspace_id=?,calendar_id=?,title=?,description=?,location=?,start_at=?,end_at=?,"
            "all_day=?,timezone=?,recurrence=?,reminder_minutes=?,priority=?,busy_status=?,visibility=?,attendees=?,"
            "task_id=?,color=?,updated_at=? WHERE id=?",
            (payload["workspace_id"], payload["calendar_id"], payload["title"], payload["description"],
             payload["location"], payload["start_at"], payload["end_at"], payload["all_day"], payload["timezone"],
             dumps(payload["recurrence"]) if payload["recurrence"] else None, payload["reminder_minutes"],
             payload["priority"], payload["busy_status"], payload["visibility"], dumps(payload["attendees"]),
             payload["task_id"], payload["color"], now_iso(), eid),
        )
        row = conn.execute("SELECT * FROM events WHERE id=?", (eid,)).fetchone()
    audit("event.update", {"id": eid, "title": payload["title"]})
    result = {"event": event_out(dict(row))}
    if system_warning:
        result["warning"] = system_warning
    return jsonify(result)


@app.route("/api/events/<eid>", methods=["DELETE"])
def delete_event(eid: str):
    conn = get_db()
    row = conn.execute("SELECT * FROM events WHERE id=?", (eid,)).fetchone()
    if not row:
        abort(404)
    occurrence = request.args.get("occurrence")
    scope = request.args.get("scope", "all")
    if scope == "single" and occurrence and row["recurrence"]:
        exdates = loads(row["exdates"], []) or []
        if occurrence[:10] not in exdates:
            exdates.append(occurrence[:10])
        with tx() as c:
            c.execute("UPDATE events SET exdates=?, updated_at=? WHERE id=?", (dumps(exdates), now_iso(), eid))
        return jsonify({"ok": True, "scope": "single"})
    system_warning = None
    if row["source"] == "system":
        try:
            _system_push_delete(event_out(dict(row)))
        except Exception as exc:
            system_warning = f"APP 内已删除，但从系统日历删除失败：{exc}"
    with tx() as c:
        c.execute("DELETE FROM events WHERE id=?", (eid,))
    audit("event.delete", {"id": eid, "title": row["title"]})
    result = {"ok": True, "scope": "all"}
    if system_warning:
        result["warning"] = system_warning
    return jsonify(result)


@app.route("/api/events/<eid>/duplicate", methods=["POST"])
def duplicate_event(eid: str):
    conn = get_db()
    row = conn.execute("SELECT * FROM events WHERE id=?", (eid,)).fetchone()
    if not row:
        abort(404)
    data = event_out(dict(row))
    data["title"] = data["title"] + "（副本）"
    payload = normalize_event(data, data)
    nid = new_id("evt")
    stamp = now_iso()
    with tx() as c:
        c.execute(
            "INSERT INTO events(id,workspace_id,calendar_id,title,description,location,start_at,end_at,all_day,timezone,"
            "recurrence,exdates,reminder_minutes,priority,busy_status,visibility,attendees,task_id,source,source_event_id,"
            "read_only,color,status,ai_run_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (nid, payload["workspace_id"], payload["calendar_id"], payload["title"], payload["description"],
             payload["location"], payload["start_at"], payload["end_at"], payload["all_day"], payload["timezone"],
             dumps(payload["recurrence"]) if payload["recurrence"] else None, dumps([]), payload["reminder_minutes"],
             payload["priority"], payload["busy_status"], payload["visibility"], dumps(payload["attendees"]),
             None, "app", None, 0, payload["color"], "confirmed", None, stamp, stamp),
        )
        created = c.execute("SELECT * FROM events WHERE id=?", (nid,)).fetchone()
    return jsonify({"event": event_out(dict(created))}), 201


@app.route("/api/tasks", methods=["GET"])
def list_tasks():
    conn = get_db()
    return jsonify({"tasks": [task_out(r) for r in conn.execute("SELECT * FROM tasks ORDER BY created_at").fetchall()]})


@app.route("/api/tasks", methods=["POST"])
def create_task():
    payload = normalize_task(request.get_json(force=True) or {})
    tid = new_id("tsk")
    stamp = now_iso()
    with tx() as conn:
        conn.execute(
            "INSERT INTO tasks(id,workspace_id,title,notes,due_at,priority,estimated_minutes,status,tags,checklist,"
            "project,completed_at,scheduled_start,scheduled_end,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (tid, payload["workspace_id"], payload["title"], payload["notes"], payload["due_at"], payload["priority"],
             payload["estimated_minutes"], payload["status"], dumps(payload["tags"]), dumps(payload["checklist"]),
             payload["project"], payload["completed_at"], payload["scheduled_start"], payload["scheduled_end"], stamp, stamp),
        )
        row = conn.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone()
    audit("task.create", {"id": tid, "title": payload["title"]})
    return jsonify({"task": task_out(dict(row))}), 201


@app.route("/api/tasks/<tid>", methods=["PATCH"])
def update_task(tid: str):
    conn = get_db()
    row = conn.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone()
    if not row:
        abort(404)
    payload = normalize_task(request.get_json(force=True) or {}, task_out(dict(row)))
    with tx() as conn:
        conn.execute(
            "UPDATE tasks SET workspace_id=?,title=?,notes=?,due_at=?,priority=?,estimated_minutes=?,status=?,tags=?,"
            "checklist=?,project=?,completed_at=?,scheduled_start=?,scheduled_end=?,updated_at=? WHERE id=?",
            (payload["workspace_id"], payload["title"], payload["notes"], payload["due_at"], payload["priority"],
             payload["estimated_minutes"], payload["status"], dumps(payload["tags"]), dumps(payload["checklist"]),
             payload["project"], payload["completed_at"], payload["scheduled_start"], payload["scheduled_end"],
             now_iso(), tid),
        )
        row = conn.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone()
    audit("task.update", {"id": tid, "status": payload["status"]})
    return jsonify({"task": task_out(dict(row))})


@app.route("/api/tasks/<tid>", methods=["DELETE"])
def delete_task(tid: str):
    conn = get_db()
    row = conn.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone()
    if not row:
        abort(404)
    with tx() as c:
        c.execute("DELETE FROM tasks WHERE id=?", (tid,))
        c.execute("UPDATE events SET task_id=NULL WHERE task_id=?", (tid,))
    audit("task.delete", {"id": tid, "title": row["title"]})
    return jsonify({"ok": True})


@app.route("/api/tasks/<tid>/complete", methods=["POST"])
def complete_task(tid: str):
    conn = get_db()
    row = conn.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone()
    if not row:
        abort(404)
    done = bool((request.get_json(silent=True) or {}).get("done", True))
    with tx() as c:
        c.execute(
            "UPDATE tasks SET status=?,completed_at=?,updated_at=? WHERE id=?",
            ("done" if done else "todo", now_iso() if done else None, now_iso(), tid),
        )
        row = c.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone()
    audit("task.complete" if done else "task.reopen", {"id": tid})
    return jsonify({"task": task_out(dict(row))})


@app.route("/api/settings", methods=["PATCH"])
def update_settings():
    payload = request.get_json(force=True) or {}
    allowed = set(DEFAULT_SETTINGS)
    clean = {k: v for k, v in payload.items() if k in allowed}
    settings = set_settings(clean)
    audit("settings.update", {"keys": list(clean)})
    return jsonify({"settings": settings})


@app.route("/api/search")
def search():
    q = clean_text(request.args.get("q", ""), 100).lower()
    if not q:
        return jsonify({"events": [], "tasks": [], "members": []})
    conn = get_db()
    events = []
    for row in conn.execute("SELECT * FROM events").fetchall():
        ev = event_out(dict(row))
        haystack = " ".join(str(ev.get(k) or "") for k in ("title", "description", "location")).lower()
        if q in haystack:
            events.append(ev)
    tasks = []
    for row in conn.execute("SELECT * FROM tasks").fetchall():
        task = task_out(dict(row))
        haystack = " ".join([str(task.get(k) or "") for k in ("title", "notes", "project")] + task.get("tags", [])).lower()
        if q in haystack:
            tasks.append(task)
    members = rowsdict(conn.execute("SELECT * FROM members WHERE lower(name) LIKE ?", (f"%{q}%",)).fetchall())
    return jsonify({"events": events[:30], "tasks": tasks[:30], "members": members[:20]})


# ---------------------------------------------------------------------------
# AI providers & planning
# ---------------------------------------------------------------------------


def provider_endpoint(base_url: str, suffix: str, fmt: str = "openai") -> str:
    """Join a user-supplied base URL with the endpoint suffix for the format.

    Accepts any of these shapes and normalizes them:
      https://host            -> host + /v1/chat/completions (openai)
      https://host/v1         -> host/v1/chat/completions
      https://host/v1/chat/completions -> used as-is (trailing resource dropped)
    """
    base = base_url.rstrip("/")
    for known in ("/chat/completions", "/messages", "/generateContent", "/api/chat", "/models"):
        if base.lower().endswith(known):
            base = base[: -len(known)]
            break
    if fmt == "gemini":
        if re.search(r"/v\d+(?:beta)?$|/v1beta$", base, re.I):
            return base + suffix
        return base + "/v1beta" + suffix
    if fmt == "ollama":
        return base + suffix
    if base.endswith("/v1") or re.search(r"/v\d+$", base):
        return base + suffix
    return base + "/v1" + suffix


@app.route("/api/providers", methods=["POST"])
def create_provider():
    data = request.get_json(force=True) or {}
    name = clean_text(data.get("name"), 60) or "自定义服务"
    base_url = clean_text(data.get("base_url"), 300).rstrip("/")
    model = clean_text(data.get("model"), 100)
    fmt = clean_text(data.get("provider_type"), 20).lower() or "openai"
    if fmt not in API_FORMATS:
        fmt = "openai"
    if not base_url.startswith(("https://", "http://")):
        raise ValueError("接口地址必须以 https:// 或 http:// 开头")
    if not model:
        raise ValueError("请填写模型名称")
    api_key = clean_text(data.get("api_key"), 400)
    pid = new_id("prov")
    try:
        temperature = max(0.0, min(2.0, float(data.get("temperature", 0.3))))
    except (TypeError, ValueError):
        temperature = 0.3
    try:
        max_tokens = max(100, min(32000, int(data.get("max_tokens", 1200))))
    except (TypeError, ValueError):
        max_tokens = 1200
    with tx() as conn:
        if data.get("is_default"):
            conn.execute("UPDATE providers SET is_default=0")
        if not conn.execute("SELECT 1 FROM providers").fetchone():
            is_default = 1
        else:
            is_default = 1 if data.get("is_default") else 0
        conn.execute(
            "INSERT INTO providers(id,name,provider_type,base_url,model,api_key_enc,key_hint,is_default,temperature,"
            "max_tokens,timeout,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (pid, name, fmt, base_url, model, crypto.encrypt(api_key) if api_key else None, crypto.hint(api_key) if api_key else "",
             is_default, temperature, max_tokens, int(data.get("timeout", 45)), now_iso()),
        )
        row = conn.execute("SELECT * FROM providers WHERE id=?", (pid,)).fetchone()
    audit("ai.provider.create", {"id": pid, "name": name, "base_url": base_url, "format": fmt})
    return jsonify({"provider": provider_out(dict(row))}), 201


@app.route("/api/providers/<pid>", methods=["PATCH"])
def update_provider(pid: str):
    conn = get_db()
    row = conn.execute("SELECT * FROM providers WHERE id=?", (pid,)).fetchone()
    if not row:
        abort(404)
    data = request.get_json(force=True) or {}
    base_url = clean_text(data.get("base_url", row["base_url"]), 300).rstrip("/")
    if not base_url.startswith(("https://", "http://")):
        raise ValueError("接口地址格式不正确")
    fmt = clean_text(data.get("provider_type", row["provider_type"]), 20).lower() or "openai"
    if fmt not in API_FORMATS:
        fmt = "openai"
    api_key_enc = row["api_key_enc"]
    key_hint = row["key_hint"]
    if data.get("api_key"):
        api_key_enc = crypto.encrypt(str(data["api_key"]))
        key_hint = crypto.hint(str(data["api_key"]))
    if data.get("clear_key"):
        api_key_enc, key_hint = None, ""
    with tx() as c:
        if data.get("is_default"):
            c.execute("UPDATE providers SET is_default=0")
        c.execute(
            "UPDATE providers SET name=?,provider_type=?,base_url=?,model=?,api_key_enc=?,key_hint=?,is_default=?,temperature=?,max_tokens=? WHERE id=?",
            (clean_text(data.get("name", row["name"]), 60), fmt, base_url, clean_text(data.get("model", row["model"]), 100),
             api_key_enc, key_hint, 1 if data.get("is_default", row["is_default"]) else 0,
             float(data.get("temperature", row["temperature"])), int(data.get("max_tokens", row["max_tokens"])), pid),
        )
        row = c.execute("SELECT * FROM providers WHERE id=?", (pid,)).fetchone()
    return jsonify({"provider": provider_out(dict(row))})


@app.route("/api/providers/<pid>", methods=["DELETE"])
def delete_provider(pid: str):
    with tx() as conn:
        conn.execute("DELETE FROM providers WHERE id=?", (pid,))
        if not conn.execute("SELECT 1 FROM providers WHERE is_default=1").fetchone():
            first = conn.execute("SELECT id FROM providers LIMIT 1").fetchone()
            if first:
                conn.execute("UPDATE providers SET is_default=1 WHERE id=?", (first["id"],))
    audit("ai.provider.delete", {"id": pid})
    return jsonify({"ok": True})


@app.route("/api/providers/<pid>/test", methods=["POST"])
def test_provider(pid: str):
    conn = get_db()
    row = conn.execute("SELECT * FROM providers WHERE id=?", (pid,)).fetchone()
    if not row:
        abort(404)
    fmt = (row["provider_type"] or "openai").lower()
    key = crypto.decrypt(row["api_key_enc"])
    if fmt != "ollama" and not key:
        return jsonify({"ok": False, "message": "尚未填写 API Key"}), 400
    start = time.time()
    ok = False
    message = ""
    model_count = None
    try:
        timeout = min(20, int(row["timeout"] or 20))
        if fmt == "anthropic":
            url = provider_endpoint(row["base_url"], "/messages", fmt)
            resp = requests.post(
                url,
                headers={"x-api-key": key, "anthropic-version": "2023-06-01"},
                json={"model": row["model"], "messages": [{"role": "user", "content": "回复 OK"}], "max_tokens": 8},
                timeout=timeout,
            )
            if resp.status_code == 200:
                ok = True
                message = "连接成功，模型可用"
            else:
                message = _api_error(resp)
        elif fmt == "gemini":
            url = provider_endpoint(row["base_url"], f"/models/{row['model']}:generateContent", fmt)
            resp = requests.post(
                url,
                headers={"x-goog-api-key": key},
                json={"contents": [{"parts": [{"text": "回复 OK"}]}]},
                timeout=timeout,
            )
            if resp.status_code == 200:
                ok = True
                message = "连接成功，模型可用"
            else:
                message = _api_error(resp)
        elif fmt == "ollama":
            url = provider_endpoint(row["base_url"], "/api/tags", fmt)
            resp = requests.get(url, timeout=timeout)
            if resp.status_code == 200:
                ok = True
                try:
                    model_count = len(resp.json().get("models", []))
                except Exception:
                    model_count = None
                message = "连接成功"
            else:
                message = _api_error(resp)
        else:
            resp = requests.get(
                provider_endpoint(row["base_url"], "/models", fmt),
                headers={"Authorization": f"Bearer {key}"},
                timeout=timeout,
            )
            if resp.status_code == 200:
                ok = True
                try:
                    model_count = len(resp.json().get("data", []))
                except Exception:
                    model_count = None
                message = "连接成功，密钥有效"
            else:
                # Some gateways don't expose /models; try a tiny completion.
                resp2 = requests.post(
                    provider_endpoint(row["base_url"], "/chat/completions", fmt),
                    headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                    json={"model": row["model"], "messages": [{"role": "user", "content": "回复 OK"}], "max_tokens": 8},
                    timeout=min(30, int(row["timeout"] or 30)),
                )
                if resp2.status_code == 200:
                    ok = True
                    message = "连接成功，模型可用"
                else:
                    message = _api_error(resp2)
    except requests.RequestException as exc:
        message = f"网络错误：{exc.__class__.__name__}"
    latency = int((time.time() - start) * 1000)
    with tx() as c:
        c.execute("UPDATE providers SET last_test_at=?,last_test_ok=? WHERE id=?", (now_iso(), 1 if ok else 0, pid))
    return jsonify({"ok": ok, "message": message if message else ("连接成功" if ok else "连接失败"), "latency_ms": latency, "model_count": model_count})


def default_provider() -> dict[str, Any] | None:
    conn = get_db()
    row = conn.execute("SELECT * FROM providers WHERE is_default=1 LIMIT 1").fetchone()
    if not row:
        row = conn.execute("SELECT * FROM providers LIMIT 1").fetchone()
    return dict(row) if row else None


def call_llm(provider: dict[str, Any], prompt: str, constraints: dict[str, Any], local_plan: dict[str, Any]) -> dict[str, Any]:
    fmt = (provider.get("provider_type") or "openai").lower()
    key = crypto.decrypt(provider["api_key_enc"])
    if fmt != "ollama" and not key:
        raise ValueError("API Key 为空")
    now = datetime.now()
    busy = []
    for ev in local_plan.get("_context_events", [])[:40]:
        busy.append(f"- {ev['start_at']} ~ {ev['end_at']} {ev['title']}")
    tasks = []
    for t in local_plan.get("parsed", {}).get("tasks", []):
        tasks.append(f"- {t['title']}，{t['duration_minutes']} 分钟，优先级{t['priority']}，日期 {t['date']}，截止 {t.get('deadline') or '无'}")
    system = (
        "你是一个严谨的中文日程排程助手。只输出 JSON，不要输出 Markdown。"
        "你只能建议，不得声称已写入日历。必须遵守固定日程、截止时间、午休和最晚结束时间，"
        "不要编造空闲时间；排不下的任务放入 unscheduled 并说明原因。"
    )
    user = f"""当前时间：{now.strftime('%Y-%m-%d %H:%M')}（Asia/Shanghai）
用户需求：{prompt}
排程范围：{constraints.get('range_start')} 至 {constraints.get('range_end')}
工作时段：{constraints.get('work_start') or '09:00'} - {constraints.get('work_end') or '18:30'}；最晚结束：{constraints.get('latest_end') or '21:30'}
已有日程：
{chr(10).join(busy) or '（无）'}
识别出的任务：
{chr(10).join(tasks) or '（由你从需求中识别）'}
可用工作空间 ID：ws_personal（个人）、ws_family（家庭）、ws_work（工作）
输出 JSON 结构：
{{"summary":"一句话说明","blocks":[{{"title":"任务名","start_at":"YYYY-MM-DDTHH:MM","end_at":"YYYY-MM-DDTHH:MM","workspace_id":"ws_work","priority":"high|normal|low","reason":"安排理由，40字内","status":"recommended"}}],"unscheduled":[{{"title":"任务名","reason":"原因"}}],"conflicts":[{{"title":"任务名","detail":"冲突说明"}}]}}
时间必须落在排程范围内，且不能与已有日程重叠。每个任务块不超过 120 分钟。"""
    temperature = float(provider["temperature"] or 0.3)
    max_tokens = int(provider["max_tokens"] or 1200)
    timeout = min(90, int(provider["timeout"] or 45))

    if fmt == "anthropic":
        url = provider_endpoint(provider["base_url"], "/messages", fmt)
        resp = requests.post(
            url,
            headers={
                "x-api-key": key,
                "anthropic-version": "2023-06-01",
                "Content-Type": "application/json",
            },
            json={
                "model": provider["model"],
                "system": system,
                "messages": [{"role": "user", "content": user}],
                "max_tokens": max_tokens,
                "temperature": temperature,
            },
            timeout=timeout,
        )
        if resp.status_code != 200:
            raise ValueError(_api_error(resp))
        data = resp.json()
        text = "".join(
            part.get("text", "") for part in data.get("content", []) if part.get("type") == "text"
        )
        usage = data.get("usage")
    elif fmt == "gemini":
        url = provider_endpoint(provider["base_url"], f"/models/{provider['model']}:generateContent", fmt)
        resp = requests.post(
            url,
            headers={"x-goog-api-key": key, "Content-Type": "application/json"},
            json={
                "systemInstruction": {"parts": [{"text": system}]},
                "contents": [{"role": "user", "parts": [{"text": user}]}],
                "generationConfig": {"temperature": temperature, "maxOutputTokens": max_tokens},
            },
            timeout=timeout,
        )
        if resp.status_code != 200:
            raise ValueError(_api_error(resp))
        data = resp.json()
        text = data.get("candidates", [{}])[0].get("content", {}).get("parts", [{}])[0].get("text", "")
        usage = data.get("usageMetadata")
    elif fmt == "ollama":
        url = provider_endpoint(provider["base_url"], "/api/chat", fmt)
        payload = {
            "model": provider["model"],
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "stream": False,
        }
        if temperature:
            payload["options"] = {"temperature": temperature}
        resp = requests.post(url, json=payload, timeout=timeout)
        if resp.status_code != 200:
            raise ValueError(_api_error(resp))
        data = resp.json()
        text = data.get("message", {}).get("content", "")
        usage = {"prompt_tokens": data.get("prompt_eval_count"), "completion_tokens": data.get("eval_count")}
    else:
        # openai-compatible: OpenAI, DeepSeek, 通义, Moonshot, GLM, 中转站…
        url = provider_endpoint(provider["base_url"], "/chat/completions", fmt)
        resp = requests.post(
            url,
            headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
            json={
                "model": provider["model"],
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                "temperature": temperature,
                "max_tokens": max_tokens,
            },
            timeout=timeout,
        )
        if resp.status_code != 200:
            raise ValueError(_api_error(resp))
        data = resp.json()
        text = data.get("choices", [{}])[0].get("message", {}).get("content", "")
        usage = data.get("usage")

    text = str(text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    lo, hi = text.find("{"), text.rfind("}")
    if lo < 0 or hi <= lo:
        raise ValueError("模型没有返回可解析的 JSON")
    parsed = json.loads(text[lo:hi + 1])
    parsed["model"] = provider["model"]
    parsed["provider_name"] = provider["name"]
    parsed["usage"] = usage
    return parsed


def _api_error(resp) -> str:
    """Normalize an error body from any LLM API into a short message."""
    try:
        data = resp.json()
    except Exception:
        detail = resp.text[:160]
    else:
        err = data.get("error")
        if isinstance(err, dict):
            detail = err.get("message", "")
        elif isinstance(err, str):
            detail = err
        else:
            detail = data.get("message", "")
    return f"服务商返回 HTTP {resp.status_code}{('：' + detail) if detail else ''}"[:240]


@app.route("/api/ai/plan", methods=["POST"])
def ai_plan():
    data = request.get_json(force=True) or {}
    prompt = clean_text(data.get("prompt"), 4000)
    task_ids = data.get("task_ids") or []
    conn = get_db()
    tasks = [task_out(r) for r in conn.execute("SELECT * FROM tasks WHERE status!='done'").fetchall()]
    if task_ids:
        tasks = [t for t in tasks if t["id"] in set(task_ids)]
    if not prompt and task_ids and tasks:
        lines = []
        for t in tasks:
            line = f"{t['title']}"
            if t.get("due_at"):
                line += f"，截止 {t['due_at'].replace('T', ' ')}"
            line += f"，预计 {t['estimated_minutes']} 分钟，优先级{'高' if t['priority'] == 'high' else ('低' if t['priority'] == 'low' else '中')}"
            lines.append(line)
        prompt = "；".join(lines) + "。请安排在今天。"
    if not prompt:
        raise ValueError("请先输入要安排的任务")
    constraints = {
        "range_start": data.get("range_start") or today_str(),
        "range_end": data.get("range_end") or today_str(),
        "workspace_id": data.get("workspace_id") or get_settings().get("default_workspace"),
        "work_start": data.get("work_start"),
        "work_end": data.get("work_end"),
        "latest_end": data.get("latest_end") or get_settings().get("latest_end"),
        "buffer_minutes": data.get("buffer_minutes", get_settings().get("buffer_minutes", 10)),
        "calendar_id": data.get("calendar_id"),
        "allow_evening": data.get("allow_evening", False),
    }
    settings = get_settings()
    events = [event_out(r) for r in conn.execute("SELECT * FROM events").fetchall()]
    workspaces = rowsdict(conn.execute("SELECT * FROM workspaces").fetchall())
    calendars = rowsdict(conn.execute("SELECT * FROM calendars").fetchall())
    local_plan = build_plan(prompt, constraints, events, tasks, settings, workspaces, calendars)
    # Context for the LLM prompt (removed before returning).
    start = date.fromisoformat(local_plan["range_start"])
    end = date.fromisoformat(local_plan["range_end"])
    local_plan["_context_events"] = [
        {"title": e["title"], "start_at": e["start_at"], "end_at": e["end_at"]}
        for e in expand_events(events, start, end)
    ]
    provider = default_provider()
    warning = None
    plan = local_plan
    if provider and data.get("use_llm", True):
        try:
            llm_plan = call_llm(provider, prompt, constraints, local_plan)
            llm_plan["prompt"] = prompt
            llm_plan["constraints"] = constraints
            llm_plan["range_start"] = local_plan["range_start"]
            llm_plan["range_end"] = local_plan["range_end"]
            llm_plan["parsed"] = local_plan["parsed"]
            llm_plan.setdefault("unscheduled", [])
            llm_plan.setdefault("conflicts", [])
            llm_plan["preferences"] = local_plan.get("preferences", [])
            llm_plan.setdefault("summary", local_plan["summary"])
            llm_plan["created_at"] = datetime.now().isoformat(timespec="seconds")
            plan = validate_external_plan(llm_plan, local_plan)
            if plan is local_plan:
                warning = "自定义 AI 返回的方案不完整，已回退到本地排程引擎"
        except Exception as exc:
            warning = f"自定义 AI 调用失败（{str(exc)[:120]}），已回退到本地排程引擎"
    plan.pop("_context_events", None)
    plan["warning"] = warning
    with tx() as c:
        c.execute(
            "INSERT INTO ai_runs(id,prompt,constraints,plan,status,source,model,warning,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
            (plan["id"], prompt, dumps(constraints), dumps(plan), "draft", plan.get("source", "local"),
             plan.get("model"), warning, now_iso()),
        )
    audit("ai.plan", {"id": plan["id"], "source": plan.get("source"), "blocks": len(plan["blocks"])})
    return jsonify({"plan": plan})


@app.route("/api/ai/apply", methods=["POST"])
def ai_apply():
    data = request.get_json(force=True) or {}
    plan_id = data.get("plan_id")
    blocks = data.get("blocks")
    conn = get_db()
    run = None
    if plan_id:
        run = conn.execute("SELECT * FROM ai_runs WHERE id=?", (plan_id,)).fetchone()
    if run and run["status"] == "applied":
        existing = rowsdict(conn.execute(
            "SELECT * FROM events WHERE ai_run_id=? ORDER BY start_at", (plan_id,)
        ).fetchall())
        return jsonify({"ok": True, "created_count": len(existing), "events": [event_out(e) for e in existing],
                        "results": [{"ok": True, "id": e["id"], "title": e["title"]} for e in existing],
                        "already_applied": True})
    if not blocks:
        if not run:
            raise ValueError("方案不存在，请重新生成")
        blocks = loads(run["plan"], {}).get("blocks", [])
    if not isinstance(blocks, list) or not blocks:
        raise ValueError("方案里没有可确认的时间块")
    results = []
    created = []
    settings = get_settings()
    with tx() as c:
        for block in blocks:
            try:
                if not isinstance(block, dict):
                    raise ValueError("时间块格式错误")
                if data.get("skip_fixed") and block.get("locked"):
                    results.append({"ok": True, "skipped": True, "title": block.get("title", "固定安排")})
                    continue
                start = parse_dt(str(block.get("start_at")))
                end = parse_dt(str(block.get("end_at")))
                if not start or not end or end <= start:
                    raise ValueError("时间块缺少有效的开始/结束时间")
                workspace_id = block.get("workspace_id") or settings["default_workspace"]
                calendar_id = block.get("calendar_id") or calendar_for(workspace_id)
                # Idempotency: same AI run + same title + start = one event.
                if plan_id:
                    dup = c.execute(
                        "SELECT * FROM events WHERE ai_run_id=? AND title=? AND start_at=?",
                        (plan_id, str(block.get("title", ""))[:100], start.strftime("%Y-%m-%dT%H:%M")),
                    ).fetchone()
                    if dup:
                        created.append(event_out(dict(dup)))
                        results.append({"ok": True, "id": dup["id"], "title": dup["title"], "duplicate": True})
                        continue
                task_id = block.get("task_id")
                if not task_id and block.get("parsed_task_id"):
                    task_id = None
                if not task_id and block.get("title"):
                    trow = c.execute(
                        "SELECT id FROM tasks WHERE title=? AND status!='done' ORDER BY created_at LIMIT 1",
                        (str(block["title"])[:120],),
                    ).fetchone()
                    if trow:
                        task_id = trow["id"]
                eid = new_id("evt")
                stamp = now_iso()
                c.execute(
                    "INSERT INTO events(id,workspace_id,calendar_id,title,description,location,start_at,end_at,all_day,"
                    "timezone,recurrence,exdates,reminder_minutes,priority,busy_status,visibility,attendees,task_id,source,"
                    "source_event_id,read_only,color,status,ai_run_id,created_at,updated_at) "
                    "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (eid, workspace_id, calendar_id, str(block.get("title", "AI 安排"))[:100],
                     str(block.get("reason", ""))[:2000], "", start.strftime("%Y-%m-%dT%H:%M"),
                     end.strftime("%Y-%m-%dT%H:%M"), 0, "Asia/Shanghai", None, dumps([]),
                     int(settings.get("notify_lead_minutes", 10)), block.get("priority", "normal"),
                     "focus" if block.get("kind") == "task" else "busy", "default", dumps([]),
                     task_id, "ai", None, 0, None, "confirmed", plan_id, stamp, stamp),
                )
                if task_id:
                    c.execute(
                        "UPDATE tasks SET scheduled_start=?,scheduled_end=?,updated_at=? WHERE id=? AND status!='done'",
                        (start.strftime("%Y-%m-%dT%H:%M"), end.strftime("%Y-%m-%dT%H:%M"), stamp, task_id),
                    )
                row = c.execute("SELECT * FROM events WHERE id=?", (eid,)).fetchone()
                created.append(event_out(dict(row)))
                results.append({"ok": True, "id": eid, "title": block.get("title", "")})
            except Exception as exc:
                results.append({"ok": False, "title": block.get("title", "") if isinstance(block, dict) else "", "error": str(exc)})
        if plan_id:
            c.execute("UPDATE ai_runs SET status='applied',applied_at=? WHERE id=?", (now_iso(), plan_id))
    ok_count = sum(1 for r in results if r.get("ok") and not r.get("skipped"))
    audit("ai.apply", {"plan_id": plan_id, "created": ok_count, "failed": len(results) - ok_count})
    return jsonify({
        "ok": all(r.get("ok") for r in results),
        "created_count": ok_count,
        "failed_count": sum(1 for r in results if not r.get("ok")),
        "events": created,
        "results": results,
    })


@app.route("/api/ai/history")
def ai_history():
    conn = get_db()
    rows = rowsdict(conn.execute("SELECT id,prompt,status,source,model,warning,created_at,applied_at FROM ai_runs ORDER BY created_at DESC LIMIT 20").fetchall())
    return jsonify({"runs": rows})


# ---------------------------------------------------------------------------
# Account: optional for everything; AI is fully BYOK
# ---------------------------------------------------------------------------


def set_session_cookie(response, token: str) -> None:
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=30 * 24 * 3600,
        httponly=True,
        samesite="Lax",
        path="/",
    )


@app.route("/api/account/session")
def account_session():
    account = current_account(request)
    return jsonify({
        "signed_in": bool(account),
        "account": public_account(account) if account else None,
        "official": {"enabled": False, "removed": True},
    })


@app.route("/api/account/register", methods=["POST"])
def account_register():
    data = request.get_json(force=True) or {}
    account = create_account(
        data.get("email", ""),
        data.get("password", ""),
        data.get("nickname", ""),
    )
    token = create_session(account["id"])
    audit("account.register", {"id": account["id"], "email": account["email"]})
    response = jsonify({
        "signed_in": True,
        "account": public_account(account),
        "official": {"enabled": False, "removed": True},
    })
    set_session_cookie(response, token)
    return response, 201


@app.route("/api/account/login", methods=["POST"])
def account_login():
    data = request.get_json(force=True) or {}
    account = authenticate(data.get("email", ""), data.get("password", ""))
    if not account:
        return jsonify({"error": "邮箱或密码不正确"}), 401
    token = create_session(account["id"])
    audit("account.login", {"id": account["id"]})
    response = jsonify({
        "signed_in": True,
        "account": public_account(account),
        "official": {"enabled": False, "removed": True},
    })
    set_session_cookie(response, token)
    return response


@app.route("/api/account/logout", methods=["POST"])
def account_logout():
    drop_session(request.cookies.get(SESSION_COOKIE) or "")
    audit("account.logout", {})
    response = jsonify({"signed_in": False, "account": None, "official": {"enabled": False, "removed": True}})
    response.delete_cookie(SESSION_COOKIE, path="/")
    return response


@app.route("/api/account/profile", methods=["PATCH"])
def account_profile():
    account = current_account(request)
    if not account:
        return jsonify({"error": "请先登录"}), 401
    data = request.get_json(force=True) or {}
    updated = update_profile(account["id"], data)
    audit("account.profile", {"id": account["id"]})
    return jsonify({"signed_in": True, "account": public_account(updated), "official": {"enabled": False, "removed": True}})


@app.route("/api/profile", methods=["PATCH"])
def local_profile():
    """Guest profile: stored on this deployment, no account required."""
    data = request.get_json(force=True) or {}
    patch: dict[str, Any] = {}
    if "name" in data:
        name = clean_nickname(data.get("name"), "")
        if not name:
            raise ValueError("请填写昵称")
        patch["user_name"] = name
        patch["user_initial"] = clean_nickname(data.get("initial"), "") or initial_of(name)
    if "email" in data:
        email = str(data.get("email") or "").strip()
        if email and "@" not in email:
            raise ValueError("邮箱格式不正确")
        patch["user_email"] = email[:160]
    if "avatar_color" in data:
        patch["avatar_color"] = str(data.get("avatar_color") or "")[:16]
    if not patch:
        raise ValueError("没有可保存的内容")
    set_settings(patch)
    audit("profile.local", {"keys": list(patch)})
    return jsonify({"user": serialize_state()["user"], "settings": get_settings()})


# ---------------------------------------------------------------------------
# Family / shared workspaces: invite codes + joining (login required)
# ---------------------------------------------------------------------------

INVITE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"  # no 0/O/1/I/L: easy to read aloud


def _ws_member_ids(ws_id: str) -> set[str]:
    return {
        r["account_id"]
        for r in get_db().execute(
            "SELECT account_id FROM members WHERE workspace_id=? AND status='active'", (ws_id,)
        ).fetchall()
    }


def _generate_invite_code() -> str:
    for _ in range(50):
        code = "".join(secrets.choice(INVITE_ALPHABET) for _ in range(6))
        if not get_db().execute("SELECT 1 FROM workspaces WHERE invite_code=?", (code,)).fetchone():
            return code
    raise ValueError("邀请码生成失败，请重试")


def require_account() -> dict[str, Any]:
    account = current_account(request)
    if not account:
        raise ValueError("请先登录后再使用家庭空间")
    return account


def workspace_out(row: dict[str, Any], account: dict[str, Any] | None = None) -> dict[str, Any]:
    item = dict(row)
    members = rowsdict(get_db().execute(
        "SELECT * FROM members WHERE workspace_id=? AND status='active' ORDER BY created_at", (item["id"],)
    ).fetchall())
    item["members"] = members
    item["is_owner"] = bool(account and item.get("owner_id") == account["id"])
    if item["is_owner"]:
        item["invite_code"] = item.get("invite_code")
    else:
        # Only the owner may see (and rotate) the invite code.
        item.pop("invite_code", None)
    return item


@app.route("/api/workspaces", methods=["POST"])
def create_workspace():
    account = require_account()
    data = request.get_json(force=True) or {}
    name = clean_text(data.get("name"), 40)
    if not name:
        raise ValueError("请填写空间名称")
    ws_type = data.get("type") if data.get("type") in ("family", "work") else "family"
    color = clean_text(data.get("color"), 16) or ("#0f766e" if ws_type == "family" else "#b45309")
    code = _generate_invite_code()
    ws_id = new_id("ws")
    with tx() as c:
        c.execute(
            "INSERT INTO workspaces(id,name,type,color,owner_id,invite_code,created_at) VALUES(?,?,?,?,?,?,?)",
            (ws_id, name, ws_type, color, account["id"], code, now_iso()),
        )
        c.execute(
            "INSERT INTO members(id,workspace_id,name,initial,role,status,color,account_id,created_at) "
            "VALUES(?,?,?,?,?,?,?,?,?)",
            (new_id("mem"), ws_id, account["nickname"], account["initial"], "owner", "active",
             "#2b52cc", account["id"], now_iso()),
        )
        c.execute(
            "INSERT INTO calendars(id,workspace_id,name,color,source,readonly,visible,is_default,sync_mode,created_at) "
            "VALUES(?,?,?,?,?,?,?,?,?,?)",
            (new_id("cal"), ws_id, f"{name}共享", color, "app", 0, 1, 1, "two_way", now_iso()),
        )
    row = get_db().execute("SELECT * FROM workspaces WHERE id=?", (ws_id,)).fetchone()
    audit("workspace.create", {"id": ws_id, "type": ws_type})
    return jsonify({"workspace": workspace_out(dict(row), account)}), 201


@app.route("/api/workspaces/join", methods=["POST"])
def join_workspace():
    account = require_account()
    data = request.get_json(force=True) or {}
    code = clean_text(data.get("code"), 10).upper().replace(" ", "")
    if len(code) != 6:
        raise ValueError("请输入 6 位家庭码")
    row = get_db().execute("SELECT * FROM workspaces WHERE invite_code=?", (code,)).fetchone()
    if not row:
        raise ValueError("家庭码不存在，请核对后重试")
    existing = get_db().execute(
        "SELECT * FROM members WHERE workspace_id=? AND account_id=?", (row["id"], account["id"])
    ).fetchone()
    if existing:
        if existing["status"] == "active":
            raise ValueError("你已在该空间中")
        with tx() as c:
            c.execute("UPDATE members SET status='active' WHERE id=?", (existing["id"],))
    else:
        with tx() as c:
            c.execute(
                "INSERT INTO members(id,workspace_id,name,initial,role,status,color,account_id,created_at) "
                "VALUES(?,?,?,?,?,?,?,?,?)",
                (new_id("mem"), row["id"], account["nickname"], account["initial"], "member", "active",
                 "#64748b", account["id"], now_iso()),
            )
    audit("workspace.join", {"workspace_id": row["id"]})
    return jsonify({"workspace": workspace_out(dict(row), account)})


@app.route("/api/workspaces/<ws_id>/invite", methods=["POST"])
def regenerate_invite(ws_id: str):
    account = require_account()
    row = get_db().execute("SELECT * FROM workspaces WHERE id=?", (ws_id,)).fetchone()
    if not row:
        abort(404)
    if row["owner_id"] != account["id"]:
        return jsonify({"error": "只有空间创建者可以重新生成家庭码"}), 403
    code = _generate_invite_code()
    with tx() as c:
        c.execute("UPDATE workspaces SET invite_code=? WHERE id=?", (code, ws_id))
    audit("workspace.invite.rotate", {"workspace_id": ws_id})
    return jsonify({"invite_code": code})


@app.route("/api/workspaces/<ws_id>/leave", methods=["POST"])
def leave_workspace(ws_id: str):
    account = require_account()
    row = get_db().execute("SELECT * FROM workspaces WHERE id=?", (ws_id,)).fetchone()
    if not row:
        abort(404)
    if row["owner_id"] == account["id"]:
        raise ValueError("创建者不能退出自己的空间；可删除空间或转让后退出")
    with tx() as c:
        c.execute(
            "UPDATE members SET status='left' WHERE workspace_id=? AND account_id=?",
            (ws_id, account["id"]),
        )
    audit("workspace.leave", {"workspace_id": ws_id})
    return jsonify({"ok": True})


@app.route("/api/workspaces/<ws_id>", methods=["DELETE"])
def delete_workspace(ws_id: str):
    account = require_account()
    row = get_db().execute("SELECT * FROM workspaces WHERE id=?", (ws_id,)).fetchone()
    if not row:
        abort(404)
    if row["owner_id"] != account["id"]:
        return jsonify({"error": "只有空间创建者可以删除空间"}), 403
    if row["type"] == "personal":
        raise ValueError("个人空间不能删除")
    with tx() as c:
        c.execute("DELETE FROM members WHERE workspace_id=?", (ws_id,))
        c.execute("DELETE FROM calendars WHERE workspace_id=?", (ws_id,))
        c.execute("DELETE FROM workspaces WHERE id=?", (ws_id,))
    audit("workspace.delete", {"workspace_id": ws_id})
    return jsonify({"ok": True})


@app.route("/api/workspaces/<ws_id>/members/<mid>", methods=["DELETE"])
def remove_member(ws_id: str, mid: str):
    account = require_account()
    row = get_db().execute("SELECT * FROM workspaces WHERE id=?", (ws_id,)).fetchone()
    if not row:
        abort(404)
    if row["owner_id"] != account["id"]:
        return jsonify({"error": "只有空间创建者可以移除成员"}), 403
    member = get_db().execute("SELECT * FROM members WHERE id=? AND workspace_id=?", (mid, ws_id)).fetchone()
    if not member:
        abort(404)
    if member["role"] == "owner":
        raise ValueError("不能移除空间创建者")
    with tx() as c:
        c.execute("UPDATE members SET status='left' WHERE id=?", (mid,))
    audit("workspace.member.remove", {"workspace_id": ws_id, "member_id": mid})
    return jsonify({"ok": True})


# ---------------------------------------------------------------------------
# Mobile app distribution
# ---------------------------------------------------------------------------
# App updates ship exclusively through GitHub Releases:
#   https://github.com/Miku10/SmartSchedule/releases
# The server deliberately exposes no version manifest or APK download, so there
# is exactly one update channel and no stale copy to fall out of sync.

UPDATE_REPO = "Miku10/SmartSchedule"


@app.route("/api/app/update")
def app_update():
    """Where the packaged app looks for updates (informational only)."""
    return jsonify({
        "channel": "github",
        "repo": UPDATE_REPO,
        "releases_url": f"https://github.com/{UPDATE_REPO}/releases",
        "api_url": f"https://api.github.com/repos/{UPDATE_REPO}/releases/latest",
    })


# ---------------------------------------------------------------------------
# Calendar connections / ICS
# ---------------------------------------------------------------------------


@app.route("/api/connections/<cid>", methods=["PATCH"])
def update_connection(cid: str):
    conn = get_db()
    row = conn.execute("SELECT * FROM connections WHERE id=?", (cid,)).fetchone()
    if not row:
        abort(404)
    data = request.get_json(force=True) or {}
    config = loads(row["config"], {})
    if isinstance(data.get("config"), dict):
        config.update({k: v for k, v in data["config"].items() if k in ("client_id", "tenant", "cloud", "url", "calendar_name", "client_secret_set")})
    with tx() as c:
        c.execute(
            "UPDATE connections SET account_label=?,sync_mode=?,config=?,status=? WHERE id=?",
            (clean_text(data.get("account_label", row["account_label"]), 120),
             data.get("sync_mode", row["sync_mode"]),
             dumps(config),
             data.get("status", row["status"]), cid),
        )
        row = c.execute("SELECT * FROM connections WHERE id=?", (cid,)).fetchone()
    audit("connection.update", {"id": cid, "status": row["status"]})
    return jsonify({"connection": connection_out(dict(row))})


@app.route("/api/connections/<cid>/disconnect", methods=["POST"])
def disconnect(cid: str):
    conn = get_db()
    row = conn.execute("SELECT * FROM connections WHERE id=?", (cid,)).fetchone()
    if not row:
        abort(404)
    with tx() as c:
        c.execute(
            "UPDATE connections SET status='disconnected',last_error=NULL,calendars='[]',last_sync_at=NULL WHERE id=?",
            (cid,),
        )
        row = c.execute("SELECT * FROM connections WHERE id=?", (cid,)).fetchone()
    audit("connection.disconnect", {"id": cid})
    return jsonify({"connection": connection_out(dict(row))})


@app.route("/api/connections/<cid>/sync", methods=["POST"])
def sync_connection(cid: str):
    conn = get_db()
    row = conn.execute("SELECT * FROM connections WHERE id=?", (cid,)).fetchone()
    if not row:
        abort(404)
    provider = row["provider"]
    if provider == "ics":
        config = loads(row["config"], {})
        url = config.get("url")
        if not url:
            return jsonify({"ok": False, "message": "请先配置 ICS 订阅地址"}), 400
        try:
            text = ics_tools.fetch_ics(url)
            result = import_ics_text(text, "ws_personal", f"订阅 · {config.get('calendar_name') or 'ICS'}")
            with tx() as c:
                c.execute("UPDATE connections SET last_sync_at=?,last_error=?,status='connected',calendars=? WHERE id=?",
                          (now_iso(), None, dumps(result["calendars"]), cid))
            return jsonify({"ok": True, **result})
        except Exception as exc:
            with tx() as c:
                c.execute("UPDATE connections SET last_error=?,status='error' WHERE id=?", (str(exc)[:200], cid))
            return jsonify({"ok": False, "message": str(exc)}), 400
    if provider == "device":
        return jsonify({"ok": True, "message": "浏览器无法直接读取系统日历，请使用导出 .ics 或导入 .ics 的方式。", "mode": "ics"})
    return jsonify({"ok": False, "message": "该连接器需要服务端 OAuth 应用凭据，当前尚未配置；不会伪造连接状态。"}), 501


@app.route("/api/connections/oauth/start", methods=["POST"])
def oauth_start():
    data = request.get_json(force=True) or {}
    provider = data.get("provider")
    client_id = clean_text(data.get("client_id"), 300)
    if provider not in ("google", "outlook"):
        raise ValueError("不支持的连接器")
    if not client_id:
        raise ValueError("请先填写 OAuth Client ID")
    return jsonify({
        "ok": False,
        "message": "OAuth 授权需要服务端配置客户端密钥与回调地址。应用不保存第三方账号密码，也不伪造授权成功。",
        "provider": provider,
        "next": "在“连接设置”中填写 Client ID，并在部署环境中配置 OAuth 密钥后启用。",
    }), 501


def import_ics_text(text: str, workspace_id: str, name: str) -> dict[str, Any]:
    conn = get_db()
    safe_name = re.sub(r"[^\w\u4e00-\u9fff ·\-]", "", name)[:40] or "ICS 订阅"
    digest = hashlib.sha1((name + text[:2000]).encode("utf-8")).hexdigest()[:8]
    cid = f"cal_ics_{digest}"
    row = conn.execute("SELECT * FROM calendars WHERE id=?", (cid,)).fetchone()
    if not row:
        with tx() as c:
            c.execute(
                "INSERT INTO calendars(id,workspace_id,name,color,source,source_account,readonly,visible,is_default,"
                "sync_mode,last_sync_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (cid, workspace_id, safe_name, "#F59E0B", "ics", name, 1, 1, 0, "read_only", now_iso(), now_iso()),
            )
    events = ics_tools.parse_ics(text, workspace_id, cid)
    created = 0
    updated = 0
    with tx() as c:
        for ev in events:
            existing = c.execute(
                "SELECT id FROM events WHERE source='ics' AND source_event_id=? AND calendar_id=?",
                (ev["source_event_id"], cid),
            ).fetchone()
            if existing:
                c.execute(
                    "UPDATE events SET title=?,description=?,location=?,start_at=?,end_at=?,all_day=?,recurrence=?,updated_at=? WHERE id=?",
                    (ev["title"], ev["description"], ev["location"], ev["start_at"], ev["end_at"], ev["all_day"],
                     dumps(ev["recurrence"]) if ev["recurrence"] else None, now_iso(), existing["id"]),
                )
                updated += 1
            else:
                eid = new_id("evt")
                c.execute(
                    "INSERT INTO events(id,workspace_id,calendar_id,title,description,location,start_at,end_at,all_day,"
                    "timezone,recurrence,exdates,reminder_minutes,priority,busy_status,visibility,attendees,task_id,source,"
                    "source_event_id,read_only,color,status,ai_run_id,created_at,updated_at) "
                    "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (eid, workspace_id, cid, ev["title"], ev["description"], ev["location"], ev["start_at"],
                     ev["end_at"], ev["all_day"], "Asia/Shanghai", dumps(ev["recurrence"]) if ev["recurrence"] else None,
                     dumps([]), ev.get("reminder_minutes"), ev["priority"], ev["busy_status"], "default", dumps([]),
                     None, "ics", ev["source_event_id"], 1, None, "confirmed", None, now_iso(), now_iso()),
                )
                created += 1
    audit("ics.import", {"name": safe_name, "created": created, "updated": updated, "calendar_id": cid})
    return {"created": created, "updated": updated, "calendar_id": cid, "calendars": [{"id": cid, "name": safe_name}]}


@app.route("/api/ics/import", methods=["POST"])
def import_ics():
    workspace_id = request.form.get("workspace_id") or (request.get_json(silent=True) or {}).get("workspace_id") or "ws_personal"
    name = request.form.get("name") or "导入的日历"
    text = ""
    if "file" in request.files:
        raw = request.files["file"].read()
        if len(raw) > 2 * 1024 * 1024:
            raise ValueError("文件过大（上限 2 MB）")
        text = raw.decode("utf-8", "replace")
    else:
        data = request.get_json(silent=True) or {}
        text = str(data.get("text") or "")
        if not text and data.get("url"):
            text = ics_tools.fetch_ics(str(data["url"]))
            name = data.get("name") or "ICS 订阅"
    if "BEGIN:VCALENDAR" not in text.upper():
        raise ValueError("这不是有效的 ICS 文件")
    result = import_ics_text(text, workspace_id, name)
    return jsonify({"ok": True, **result})


@app.route("/api/ics/export")
def export_ics():
    conn = get_db()
    events = [event_out(r) for r in conn.execute("SELECT * FROM events").fetchall()]
    workspace = request.args.get("workspace")
    start = request.args.get("start")
    end = request.args.get("end")
    if workspace and workspace != "all":
        events = [e for e in events if e["workspace_id"] == workspace]
    if start and end:
        events = expand_events(events, date.fromisoformat(start[:10]), date.fromisoformat(end[:10]))
    text = ics_tools.export_ics(events)
    return Response(
        text,
        mimetype="text/calendar; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="smart-schedule.ics"'},
    )


# ---------------------------------------------------------------------------
# Notifications, export, data reset
# ---------------------------------------------------------------------------


@app.route("/api/notifications/<nid>/read", methods=["POST"])
def read_notification(nid: str):
    with tx() as c:
        c.execute("UPDATE notifications SET read_at=? WHERE id=?", (now_iso(), nid))
    return jsonify({"ok": True})


@app.route("/api/notifications/read-all", methods=["POST"])
def read_all_notifications():
    with tx() as c:
        c.execute("UPDATE notifications SET read_at=? WHERE read_at IS NULL", (now_iso(),))
    return jsonify({"ok": True})


@app.route("/api/export")
def export_data():
    conn = get_db()
    data = {
        "exported_at": now_iso(),
        "version": APP_VERSION,
        "settings": get_settings(),
        "workspaces": rowsdict(conn.execute("SELECT * FROM workspaces").fetchall()),
        "members": rowsdict(conn.execute("SELECT * FROM members").fetchall()),
        "calendars": rowsdict(conn.execute("SELECT * FROM calendars").fetchall()),
        "events": [event_out(r) for r in conn.execute("SELECT * FROM events").fetchall()],
        "tasks": [task_out(r) for r in conn.execute("SELECT * FROM tasks").fetchall()],
        "connections": [connection_out(r) for r in conn.execute("SELECT * FROM connections").fetchall()],
    }
    return Response(
        json.dumps(data, ensure_ascii=False, indent=2),
        mimetype="application/json",
        headers={"Content-Disposition": 'attachment; filename="smart-schedule-export.json"'},
    )


@app.route("/api/demo/reset", methods=["POST"])
def reset_demo():
    data = request.get_json(force=True) or {}
    if data.get("confirm") != "RESET":
        raise ValueError("请输入 RESET 确认重置数据")
    from db import ensure_system_calendar, reset_data

    reset_data(force=True)
    ensure_system_calendar()
    audit("demo.reset", {})
    return jsonify({"ok": True})


# ---------------------------------------------------------------------------
# Static PWA
# ---------------------------------------------------------------------------


@app.route("/", defaults={"path": ""})
@app.route("/<path:path>")
def static_files(path: str):
    if path.startswith("api/"):
        abort(404)
    target = WEB_DIST / path
    if path and target.is_file():
        if path == "sw.js":
            response = send_from_directory(WEB_DIST, path)
            response.headers["Cache-Control"] = "no-cache"
            response.headers["Service-Worker-Allowed"] = "/"
            return response
        if path.startswith("assets/"):
            response = send_from_directory(WEB_DIST, path)
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            return response
        return send_from_directory(WEB_DIST, path)
    if not (WEB_DIST / "index.html").exists():
        return Response("前端尚未构建。请运行 cd web && pnpm build。", mimetype="text/plain", status=503)
    response = send_from_directory(WEB_DIST, "index.html")
    response.headers["Cache-Control"] = "no-cache"
    return response


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    app.run(host="0.0.0.0", port=port, debug=False, threaded=True)
