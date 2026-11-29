"""Minimal but real iCalendar import/export (no external dependency)."""
from __future__ import annotations

import ipaddress
import re
import socket
from datetime import date, datetime, time, timedelta, timezone
from typing import Any
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Asia/Shanghai")
WEEKDAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]


def _escape(text: str) -> str:
    return (
        str(text or "")
        .replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
    )


def _fold(line: str) -> str:
    raw = line.encode("utf-8")
    if len(raw) <= 75:
        return line
    chunks = []
    while len(raw) > 75:
        cut = 75
        while cut > 0 and (raw[cut] & 0xC0) == 0x80:
            cut -= 1
        chunks.append(raw[:cut].decode("utf-8"))
        raw = raw[cut:]
    chunks.append(raw.decode("utf-8"))
    return "\r\n ".join(chunks)


def _rrule(rec: dict[str, Any]) -> str | None:
    if not rec:
        return None
    freq = str(rec.get("freq", "")).upper()
    if freq not in ("DAILY", "WEEKLY", "MONTHLY", "YEARLY"):
        return None
    parts = [f"FREQ={freq}", f"INTERVAL={int(rec.get('interval') or 1)}"]
    if rec.get("byWeekday"):
        parts.append("BYDAY=" + ",".join(WEEKDAY_CODES[int(d)] for d in rec["byWeekday"] if 0 <= int(d) <= 6))
    if rec.get("until"):
        parts.append("UNTIL=" + str(rec["until"]).replace("-", "") + "T235900")
    return ";".join(parts)


def export_ics(events: list[dict[str, Any]], calendar_name: str = "智能日程助手") -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Smart Schedule Assistant//CN//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{_escape(calendar_name)}",
        "X-WR-TIMEZONE:Asia/Shanghai",
    ]
    for ev in events:
        start = datetime.fromisoformat(ev["start_at"])
        end = datetime.fromisoformat(ev["end_at"])
        lines.append("BEGIN:VEVENT")
        lines.append(f"UID:{ev['id']}@smart-schedule.local")
        lines.append(f"DTSTAMP:{stamp}")
        if ev.get("all_day"):
            lines.append("DTSTART;VALUE=DATE:" + start.strftime("%Y%m%d"))
            lines.append("DTEND;VALUE=DATE:" + (end.date() + timedelta(days=1)).strftime("%Y%m%d"))
        else:
            lines.append("DTSTART;TZID=Asia/Shanghai:" + start.strftime("%Y%m%dT%H%M%S"))
            lines.append("DTEND;TZID=Asia/Shanghai:" + end.strftime("%Y%m%dT%H%M%S"))
        lines.append("SUMMARY:" + _escape(ev["title"]))
        if ev.get("description"):
            lines.append("DESCRIPTION:" + _escape(ev["description"]))
        if ev.get("location"):
            lines.append("LOCATION:" + _escape(ev["location"]))
        lines.append(f"STATUS:{'CANCELLED' if ev.get('status') == 'cancelled' else 'CONFIRMED'}")
        lines.append(f"TRANSP:{'TRANSPARENT' if ev.get('busy_status') == 'free' else 'OPAQUE'}")
        if ev.get("priority") == "high":
            lines.append("PRIORITY:1")
        elif ev.get("priority") == "low":
            lines.append("PRIORITY:9")
        rr = _rrule(ev.get("recurrence") or {})
        if rr:
            lines.append("RRULE:" + rr)
        if ev.get("exdates"):
            lines.append("EXDATE;TZID=Asia/Shanghai:" + ",".join(
                datetime.fromisoformat(f"{d}T000000").strftime("%Y%m%dT%H%M%S") for d in ev["exdates"]
            ))
        if ev.get("reminder_minutes") is not None:
            lines.append("BEGIN:VALARM")
            lines.append("ACTION:DISPLAY")
            lines.append("DESCRIPTION:" + _escape(ev["title"]))
            lines.append(f"TRIGGER:-PT{int(ev['reminder_minutes'])}M")
            lines.append("END:VALARM")
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return "\r\n".join(_fold(line) for line in lines) + "\r\n"


def _unfold(text: str) -> list[str]:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = []
    for line in text.split("\n"):
        if line.startswith((" ", "\t")) and lines:
            lines[-1] += line[1:]
        else:
            lines.append(line)
    return lines


def _parse_property(line: str) -> tuple[str, dict[str, str], str]:
    head, _, value = line.partition(":")
    bits = head.split(";")
    name = bits[0].upper()
    params = {}
    for bit in bits[1:]:
        k, _, v = bit.partition("=")
        params[k.upper()] = v.strip('"')
    return name, params, value


def _parse_dt(value: str, params: dict[str, str]) -> tuple[datetime, bool]:
    value = value.strip()
    if params.get("VALUE", "").upper() == "DATE" or re.fullmatch(r"\d{8}", value):
        d = datetime.strptime(value[:8], "%Y%m%d")
        return d, True
    utc = value.endswith("Z")
    value = value.rstrip("Z")
    dt = datetime.strptime(value[:15], "%Y%m%dT%H%M%S") if len(value) >= 15 else datetime.strptime(value[:13], "%Y%m%dT%H%M")
    if utc:
        dt = dt.replace(tzinfo=ZoneInfo("UTC")).astimezone(TZ).replace(tzinfo=None)
    elif params.get("TZID"):
        try:
            dt = dt.replace(tzinfo=ZoneInfo(params["TZID"])).astimezone(TZ).replace(tzinfo=None)
        except Exception:
            pass
    return dt, False


def _parse_rrule(value: str) -> dict[str, Any] | None:
    rec: dict[str, Any] = {}
    for part in value.split(";"):
        k, _, v = part.partition("=")
        k = k.upper()
        if k == "FREQ":
            rec["freq"] = v.lower()
        elif k == "INTERVAL":
            rec["interval"] = int(v or 1)
        elif k == "BYDAY":
            days = []
            for token in v.split(","):
                token = token[-2:]
                if token in WEEKDAY_CODES:
                    days.append(WEEKDAY_CODES.index(token))
            if days:
                rec["byWeekday"] = days
        elif k == "UNTIL":
            rec["until"] = f"{v[0:4]}-{v[4:6]}-{v[6:8]}"
    return rec if rec.get("freq") else None


def parse_ics(text: str, workspace_id: str, calendar_id: str) -> list[dict[str, Any]]:
    events = []
    current: dict[str, Any] | None = None
    for line in _unfold(text):
        name, params, value = _parse_property(line)
        if name == "BEGIN" and value.upper() == "VEVENT":
            current = {}
            continue
        if name == "END" and value.upper() == "VEVENT":
            if current and current.get("summary") and current.get("start"):
                start = current["start"]
                end = current.get("end") or (start + timedelta(hours=1))
                events.append({
                    "title": current["summary"][:100],
                    "description": current.get("description", ""),
                    "location": current.get("location", ""),
                    "start_at": start.strftime("%Y-%m-%dT%H:%M"),
                    "end_at": end.strftime("%Y-%m-%dT%H:%M"),
                    "all_day": 1 if current.get("all_day") else 0,
                    "workspace_id": workspace_id,
                    "calendar_id": calendar_id,
                    "source": "ics",
                    "source_event_id": current.get("uid") or f"ics_{len(events)}",
                    "read_only": 1,
                    "recurrence": current.get("recurrence"),
                    "reminder_minutes": current.get("reminder"),
                    "priority": "normal",
                    "busy_status": "busy",
                })
            current = None
            continue
        if current is None:
            continue
        if name == "SUMMARY":
            current["summary"] = value
        elif name == "DESCRIPTION":
            current["description"] = value.replace("\\n", "\n").replace("\\,", ",").replace("\\;", ";")
        elif name == "LOCATION":
            current["location"] = value.replace("\\,", ",").replace("\\;", ";")
        elif name == "UID":
            current["uid"] = value
        elif name in ("DTSTART", "DTEND"):
            dt, all_day = _parse_dt(value, params)
            current["start" if name == "DTSTART" else "end"] = dt
            if name == "DTSTART" and all_day:
                current["all_day"] = True
        elif name == "RRULE":
            current["recurrence"] = _parse_rrule(value)
        elif name == "TRIGGER":
            m = re.search(r"-?PT(?:(\d+)H)?(?:(\d+)M)?", value)
            if m:
                current["reminder"] = int(m.group(1) or 0) * 60 + int(m.group(2) or 0)
    return events


def fetch_ics(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("仅支持 http/https 的 ICS 地址")
    # Prevent obvious SSRF against loopback / link-local addresses.
    try:
        infos = socket.getaddrinfo(parsed.hostname, None)
        for info in infos:
            ip = ipaddress.ip_address(info[4][0])
            if ip.is_loopback or ip.is_link_local or ip.is_private:
                raise ValueError("不允许订阅内网地址")
    except socket.gaierror as exc:
        raise ValueError("无法解析订阅地址") from exc
    import requests

    resp = requests.get(url, timeout=15, headers={"User-Agent": "SmartSchedule/1.0"})
    resp.raise_for_status()
    if len(resp.content) > 2 * 1024 * 1024:
        raise ValueError("ICS 文件过大（上限 2 MB）")
    return resp.text
