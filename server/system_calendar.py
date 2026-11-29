"""Real system-calendar access through Evolution Data Server (ECal/EDS).

This talks to the same calendar store the desktop calendar app uses
(`~/.local/share/evolution/calendar/...` via evolution-calendar-factory over
D-Bus), so events created here show up in the system calendar and events the
user adds in the system calendar are readable here.

If EDS or PyGObject is unavailable the module reports `available=False` and the
API surfaces a clear message instead of pretending to be connected.
"""
from __future__ import annotations

import os
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

STATE: dict[str, Any] = {"error": None, "gi": None, "import_error": None}


def _bus_address() -> str | None:
    addr = os.environ.get("DBUS_SESSION_BUS_ADDRESS")
    if addr:
        return addr
    # Windows / non-POSIX hosts have no D-Bus session bus at all.
    if not hasattr(os, "getuid"):
        return None
    uid = os.getuid()
    runtime = os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{uid}"
    candidate = f"unix:path={runtime}/bus"
    if os.path.exists(f"{runtime}/bus"):
        os.environ["DBUS_SESSION_BUS_ADDRESS"] = candidate
        return candidate
    return None


def _load():
    """Import gi lazily; EDS is only touched when a calendar action runs."""
    if STATE["gi"] is not None:
        return STATE["gi"]
    if STATE["import_error"]:
        return None
    try:
        import gi

        gi.require_version("ICalGLib", "3.0")
        gi.require_version("ECal", "2.0")
        gi.require_version("EDataServer", "1.2")
        from gi.repository import ECal, EDataServer, ICalGLib

        STATE["gi"] = {"gi": gi, "ECal": ECal, "EDataServer": EDataServer, "ICalGLib": ICalGLib}
        return STATE["gi"]
    except Exception as exc:  # pragma: no cover - depends on host
        STATE["import_error"] = f"{type(exc).__name__}: {exc}"
        return None


def available() -> tuple[bool, str | None]:
    if not _bus_address():
        return False, "没有可用的桌面会话总线（D-Bus），系统日历服务未运行"
    mods = _load()
    if not mods:
        return False, f"缺少系统日历组件：{STATE['import_error']}"
    return True, None


def _registry():
    mods = _load()
    return mods["EDataServer"].SourceRegistry.new_sync(None)


def list_sources() -> list[dict[str, Any]]:
    ok, err = available()
    if not ok:
        raise RuntimeError(err)
    mods = _load()
    EDataServer = mods["EDataServer"]
    registry = _registry()
    out = []
    for src in registry.list_sources(EDataServer.SOURCE_EXTENSION_CALENDAR):
        out.append({
            "uid": src.get_uid(),
            "name": src.get_display_name(),
            "writable": bool(src.get_writable()),
            "color": _source_color(src),
        })
    return out


def _source_color(src) -> str | None:
    try:
        mods = _load()
        EDataServer = mods["EDataServer"]
        ext = src.get_extension(EDataServer.SOURCE_EXTENSION_CALENDAR)
        if ext is None:
            return None
        return ext.get_color() or None
    except Exception:
        return None


def _client(source_uid: str | None):
    ok, err = available()
    if not ok:
        raise RuntimeError(err)
    mods = _load()
    ECal = mods["ECal"]
    EDataServer = mods["EDataServer"]
    registry = _registry()
    sources = registry.list_sources(EDataServer.SOURCE_EXTENSION_CALENDAR)
    if not sources:
        raise RuntimeError("系统里没有可用的日历")
    chosen = None
    for src in sources:
        if source_uid and src.get_uid() == source_uid:
            chosen = src
            break
    if chosen is None:
        for src in sources:
            if src.get_uid() == "system-calendar":
                chosen = src
                break
    if chosen is None:
        chosen = sources[0]
    client = ECal.Client.connect_sync(chosen, ECal.ClientSourceType.EVENTS, 30, None)
    if client is None:
        raise RuntimeError("无法连接系统日历")
    return client, chosen


def _ical_dt(value: datetime) -> str:
    return value.strftime("%Y%m%dT%H%M%S")


def _to_local(ical_time) -> tuple[datetime, bool] | tuple[None, bool]:
    """Convert an ICalGLib.Time to (naive local datetime, is_all_day).

    EDS stores three flavours:
      * UTC values      -> convert epoch to local wall clock
      * floating values -> the wall clock is already local, keep it as-is
      * DATE values     -> all-day, keep the calendar date
    """
    if ical_time is None:
        return None, False
    try:
        if ical_time.is_null_time():
            return None, False
    except Exception:
        pass
    try:
        is_date = bool(ical_time.is_date())
    except Exception:
        is_date = False
    try:
        is_utc = bool(ical_time.is_utc())
    except Exception:
        is_utc = False
    try:
        tzid = ical_time.get_tzid()
    except Exception:
        tzid = None
    try:
        epoch = ical_time.as_timet()
        if epoch in (None, 0):
            return None, is_date
        utc_dt = datetime.fromtimestamp(int(epoch), tz=timezone.utc)
        if is_utc or tzid:
            return utc_dt.astimezone().replace(tzinfo=None), is_date
        # Floating time: the epoch already encodes the local wall clock.
        return utc_dt.replace(tzinfo=None), is_date
    except Exception:
        return None, is_date


def _recurrence_of(comp) -> dict[str, Any] | None:
    try:
        rr = comp.get_rrule()
        if not rr:
            return None
        freq = str(rr.get_freq()).split("_")[-1].lower()
        rec: dict[str, Any] = {"freq": freq, "interval": max(1, rr.get_count() or 1)}
        until = rr.get_until()
        if until and not until.is_null():
            dt, _ = _to_local(until)
            if dt:
                rec["until"] = dt.strftime("%Y-%m-%d")
        return rec
    except Exception:
        return None


def list_events(source_uid: str | None, days_back: int = 30, days_forward: int = 180) -> list[dict[str, Any]]:
    mods = _load()
    client, src = _client(source_uid)
    start = (datetime.now() - timedelta(days=days_back)).strftime("%Y%m%dT%H%M%SZ")
    end = (datetime.now() + timedelta(days=days_forward)).strftime("%Y%m%dT%H%M%SZ")
    # ECal S-expression: events occurring inside the window.
    query = f'(occur-in-time-range? (make-time "{start}") (make-time "{end}"))'
    ok, comps = client.get_object_list_as_comps_sync(query, None)
    if not ok:
        raise RuntimeError("读取系统日历失败")
    out: list[dict[str, Any]] = []
    for c in comps or []:
        comp = c.get_icalcomponent()
        if comp is None:
            continue
        uid = comp.get_uid()
        summary = comp.get_summary() or "(无标题)"
        dtstart, all_day = _to_local(comp.get_dtstart())
        dtend, _ = _to_local(comp.get_dtend())
        if dtstart is None:
            continue
        if dtend is None or dtend <= dtstart:
            dtend = dtstart + (timedelta(days=1) if all_day else timedelta(hours=1))
        if all_day:
            dtstart = dtstart.replace(hour=0, minute=0)
            dtend = (dtend - timedelta(minutes=1)).replace(hour=23, minute=59) if dtend.date() > dtstart.date() else dtstart.replace(hour=23, minute=59)
        out.append({
            "source_uid": src.get_uid(),
            "uid": uid,
            "title": str(summary)[:100],
            "description": str(comp.get_description() or "")[:2000],
            "location": str(comp.get_location() or "")[:300],
            "start_at": dtstart.strftime("%Y-%m-%dT%H:%M"),
            "end_at": dtend.strftime("%Y-%m-%dT%H:%M"),
            "all_day": all_day,
            "recurrence": _recurrence_of(comp),
        })
    out.sort(key=lambda e: e["start_at"])
    return out


def _build_component(payload: dict[str, Any], uid: str | None = None) -> str:
    uid = uid or f"{uuid.uuid4().hex[:16]}@smart-schedule"
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    start = datetime.fromisoformat(payload["start_at"].replace("Z", ""))
    end = datetime.fromisoformat(payload["end_at"].replace("Z", ""))
    lines = [
        "BEGIN:VEVENT",
        f"UID:{uid}",
        f"DTSTAMP:{stamp}",
        f"DTSTART:{_ical_dt(start)}",
        f"DTEND:{_ical_dt(end)}",
        f"SUMMARY:{_escape(payload.get('title') or '未命名日程')}",
    ]
    if payload.get("description"):
        lines.append(f"DESCRIPTION:{_escape(payload['description'])}")
    if payload.get("location"):
        lines.append(f"LOCATION:{_escape(payload['location'])}")
    rec = payload.get("recurrence")
    if isinstance(rec, dict) and rec.get("freq"):
        parts = [f"FREQ={str(rec['freq']).upper()}", f"INTERVAL={int(rec.get('interval') or 1)}"]
        if rec.get("byWeekday"):
            codes = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]
            parts.append("BYDAY=" + ",".join(codes[int(d)] for d in rec["byWeekday"] if 0 <= int(d) <= 6))
        if rec.get("until"):
            parts.append("UNTIL=" + str(rec["until"]).replace("-", "") + "T235900")
        lines.append("RRULE:" + ";".join(parts))
    if payload.get("reminder_minutes") not in (None, ""):
        lines += [
            "BEGIN:VALARM",
            "ACTION:DISPLAY",
            f"DESCRIPTION:{_escape(payload.get('title') or '提醒')}",
            f"TRIGGER:-PT{int(payload['reminder_minutes'])}M",
            "END:VALARM",
        ]
    lines.append("END:VEVENT")
    return "\r\n".join(lines) + "\r\n"


def _escape(text: str) -> str:
    return (
        str(text)
        .replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
    )


def create_event(payload: dict[str, Any], source_uid: str | None = None) -> str:
    mods = _load()
    ICalGLib = mods["ICalGLib"]
    ECal = mods["ECal"]
    client, _src = _client(source_uid)
    comp = ICalGLib.Component.new_from_string(_build_component(payload))
    if comp is None:
        raise RuntimeError("无法构造日历事件")
    result = client.create_object_sync(comp, ECal.OperationFlags.NONE, None)
    ok = result[0] if isinstance(result, tuple) else result
    uid = result[1] if isinstance(result, tuple) and len(result) > 1 else None
    if not ok:
        raise RuntimeError("写入系统日历失败")
    return uid or ""


def update_event(uid: str, payload: dict[str, Any], source_uid: str | None = None) -> None:
    mods = _load()
    ICalGLib = mods["ICalGLib"]
    ECal = mods["ECal"]
    client, _src = _client(source_uid)
    comp = ICalGLib.Component.new_from_string(_build_component(payload, uid=uid))
    if comp is None:
        raise RuntimeError("无法构造日历事件")
    ok = client.modify_object_sync(comp, ECal.ObjModType.ALL, ECal.OperationFlags.NONE, None)
    if not ok:
        raise RuntimeError("更新系统日历失败")


def delete_event(uid: str, source_uid: str | None = None) -> None:
    mods = _load()
    ECal = mods["ECal"]
    client, _src = _client(source_uid)
    # Signature: remove_object_sync(uid, rid, mod, opflags, cancellable)
    ok = client.remove_object_sync(uid, None, ECal.ObjModType.ALL, ECal.OperationFlags.NONE, None)
    if not ok:
        raise RuntimeError("从系统日历删除失败")
