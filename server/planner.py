"""Deterministic Chinese natural-language scheduling engine.

This is the always-available local planner. When the user configures a BYOK
OpenAI-compatible provider, app.py may ask that model for a richer plan, but
the result is validated and this engine remains the fallback.
"""
from __future__ import annotations

import calendar
import re
import uuid
from datetime import date, datetime, time, timedelta
from typing import Any, Iterable

WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
CN_NUM = {"零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10}
PRIORITY_RANK = {"high": 0, "normal": 1, "low": 2}
PRIORITY_LABEL = {"high": "高", "normal": "中", "low": "低"}


def parse_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", ""))
    except ValueError:
        return None


def date_key(value: date | datetime | str) -> str:
    if isinstance(value, str):
        return value[:10]
    return value.strftime("%Y-%m-%d")


def minutes_between(a: datetime, b: datetime) -> int:
    return max(0, int((b - a).total_seconds() // 60))


def fmt(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M")


def combine(day: date, clock: str) -> datetime:
    h, m = [int(x) for x in clock.split(":")]
    return datetime.combine(day, time(h, m))


def _cn_number(text: str) -> int | None:
    text = text.strip()
    if not text:
        return None
    if text.isdigit():
        return int(text)
    if text == "十":
        return 10
    if text.startswith("十"):
        return 10 + CN_NUM.get(text[1:], 0)
    if text.endswith("十"):
        return CN_NUM.get(text[:-1], 0) * 10
    if "十" in text:
        left, right = text.split("十", 1)
        return CN_NUM.get(left, 0) * 10 + CN_NUM.get(right, 0)
    return CN_NUM.get(text)


def parse_duration(text: str) -> int | None:
    """Return minutes for Chinese/English duration phrases."""
    if not text:
        return None
    t = text.replace(" ", "")
    if "一个半小时" in t or "一小时半" in t or "1.5小时" in t or "1.5h" in t.lower():
        return 90
    m = re.search(r"(\d+(?:\.\d+)?)\s*(?:个)?\s*(?:小时|钟头|h|hour)", t, re.I)
    if m:
        return int(float(m.group(1)) * 60)
    m = re.search(r"([一二两三四五六七八九十]+)\s*(?:个)?\s*(?:小时|钟头)", t)
    if m:
        n = _cn_number(m.group(1))
        return n * 60 if n else None
    m = re.search(r"(\d+)\s*(?:分钟|分|min)", t, re.I)
    if m:
        return int(m.group(1))
    m = re.search(r"([一二两三四五六七八九十]+)\s*(?:分钟|分)", t)
    if m:
        n = _cn_number(m.group(1))
        return n
    if "半小时" in t or "半个小时" in t:
        return 30
    if "一小时" in t:
        return 60
    if "两小时" in t:
        return 120
    return None


def _resolve_weekday(text: str, today: date) -> date | None:
    names = {"一": 0, "二": 1, "三": 2, "四": 3, "五": 4, "六": 5, "日": 6, "天": 6,
             "1": 0, "2": 1, "3": 2, "4": 3, "5": 4, "6": 5, "7": 6}
    m = re.search(r"(下下|下|本|这)?\s*(?:周|星期)([一二三四五六日天1-7])", text)
    if not m:
        return None
    prefix, wd = m.group(1) or "", names[m.group(2)]
    monday = today - timedelta(days=today.weekday())
    if prefix == "下":
        target = monday + timedelta(days=7 + wd)
    elif prefix == "下下":
        target = monday + timedelta(days=14 + wd)
    elif prefix in ("本", "这"):
        target = monday + timedelta(days=wd)
        if target < today:
            target += timedelta(days=7)
    else:
        target = monday + timedelta(days=wd)
        if target < today:
            target += timedelta(days=7)
    return target


def parse_date(text: str, today: date, default: date | None = None) -> date | None:
    t = text
    if "大后天" in t:
        return today + timedelta(days=3)
    if "后天" in t:
        return today + timedelta(days=2)
    if "明天" in t or "明早" in t or "明晚" in t:
        return today + timedelta(days=1)
    if "今天" in t or "今晚" in t or "今早" in t or "今日" in t:
        return today
    if "月底前" in t or "月底" in t:
        return date(today.year, today.month, calendar.monthrange(today.year, today.month)[1])
    if "周末" in t:
        days = (5 - today.weekday()) % 7
        return today + timedelta(days=days)
    m = re.search(r"(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?", t)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            return None
    m = re.search(r"(\d{1,2})月(\d{1,2})日?", t)
    if m:
        try:
            target = date(today.year, int(m.group(1)), int(m.group(2)))
            if target < today - timedelta(days=1):
                target = target.replace(year=today.year + 1)
            return target
        except ValueError:
            return None
    wd = _resolve_weekday(t, today)
    if wd:
        return wd
    return default


def parse_clock(text: str) -> tuple[int, int] | None:
    m = re.search(r"(?<!\d)([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)", text)
    if m:
        return int(m.group(1)), int(m.group(2))
    m = re.search(r"(上午|下午|中午|晚上|早上|傍晚)?\s*(\d{1,2})\s*点(?:半|(\d{1,2})分?)?", text)
    if m:
        period, hour = m.group(1), int(m.group(2))
        minute = 30 if "半" in m.group(0) else int(m.group(3) or 0)
        if period in ("下午", "晚上", "傍晚") and hour < 12:
            hour += 12
        if period == "中午" and hour < 11:
            hour += 12
        if 0 <= hour <= 23 and 0 <= minute <= 59:
            return hour, minute
    return None


def parse_deadline(text: str) -> tuple[int, int] | None:
    for m in re.finditer(r"(?<!\d)([01]?\d|2[0-3])[:：]([0-5]\d)\s*(?:前|之前|以前)", text):
        return int(m.group(1)), int(m.group(2))
    m = re.search(r"(\d{1,2})\s*点\s*(?:前|之前|以前)", text)
    if m:
        h = int(m.group(1))
        if "下午" in text and h < 12:
            h += 12
        return h, 0
    if "下班前" in text:
        return 18, 30
    if "午饭前" in text or "中午前" in text:
        return 12, 0
    return None


def parse_window(text: str) -> tuple[str, str] | None:
    if "午饭后" in text or "午后" in text:
        return "13:00", "18:30"
    if "午饭前" in text:
        return "09:00", "12:00"
    if "上午" in text or "早上" in text or "早晨" in text:
        return "08:00", "12:00"
    if "下午" in text:
        return "13:00", "18:30"
    if "晚上" in text or "今晚" in text:
        return "18:30", "21:30"
    if "中午" in text:
        return "11:30", "13:30"
    return None


def parse_priority(text: str) -> str:
    if any(k in text for k in ("紧急", "重要", "必须", "务必", "优先级高", "最优先")):
        return "high"
    if any(k in text for k in ("不急", "有空", "尽量", "次要", "优先级低")):
        return "low"
    return "normal"


def parse_recurrence(text: str) -> dict[str, Any] | None:
    for word, freq in (("每天", "daily"), ("每日", "daily"), ("每周", "weekly"), ("每星期", "weekly"),
                       ("每月", "monthly"), ("每年", "yearly")):
        if word in text:
            rec: dict[str, Any] = {"freq": freq, "interval": 1}
            if freq == "weekly":
                wd = _resolve_weekday(text, date.today())
                if wd:
                    rec["byWeekday"] = [wd.weekday()]
            return rec
    return None


TIME_PATTERNS = [
    r"(今天|明天|后天|大后天|今晚|明早|明晚|今日)",
    r"(下下|下|本|这)?\s*(?:周|星期)[一二三四五六日天1-7]",
    r"\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?",
    r"\d{1,2}月\d{1,2}日?",
    r"(上午|下午|中午|晚上|早上|傍晚|午饭后|午饭前|下班前|月底前|月底|周末)",
    r"(?<!\d)(?:[01]?\d|2[0-3])[:：][0-5]\d(?:\s*(?:前|之前|以前))?",
    r"(?:\d{1,2}|[一二两三四五六七八九十]+)\s*点(?:半|\d{1,2}分?)?(?:\s*(?:前|之前|以前))?",
    r"(?:(?:大约|大概|约|需要|需|预计|花|用|总共|共|差不多)\s*)*(?:\d+(?:\.\d+)?|[一二两三四五六七八九十]+|半)\s*(?:个)?\s*(?:小时|钟头|分钟|分|h|min)",
    r"(?:(?:大约|大概|约|需要|需|预计|花|用|总共|共)\s*)*一个半小时",
    r"(?:尽量|最好|不要|别|避免)\s*(?:安排)?\s*(?:得)?\s*(?:太晚|太早)?",
    r"[（(][^）)]*[）)]",
]

# Leading verbs / fillers are only stripped at the start of a clause, so that
# words such as 会议纪要 or 重要客户 keep their characters.
LEADING_PATTERNS = [
    r"^(?:请|麻烦|帮我|帮忙|记得|需要|想要|想|打算|准备|计划|安排|完成|做|处理|搞|弄|进行|要)\s*",
    r"^(?:把|将)\s*",
    r"^(?:在)?\s*(?:今天|明天|后天|本周|这周|下周|上午|下午|中午|晚上|早上)\s*(?:要|得|需要)?\s*",
]


def _strip_phrases(text: str) -> str:
    out = text
    for p in TIME_PATTERNS:
        out = re.sub(p, " ", out)
    for _ in range(4):
        before = out
        for p in LEADING_PATTERNS:
            out = re.sub(p, "", out.strip())
        if out == before:
            break
    return out


FILLER_FRAGMENTS = {
    "不", "要", "想", "能", "可以", "请", "帮我", "我", "尽量", "最好", "别", "太晚", "太早",
    "安排", "大约", "大概", "左右", "需要", "完成", "做", "弄", "搞", "准备", "计划", "进行",
    "一下", "一点", "些", "的", "了", "把", "和", "与", "及", "然后", "再", "就", "还", "也",
    "都", "这个", "那个", "一个", "件", "事情", "事项", "任务", "然后", "之后", "以前", "之前",
}


def cleanup_title(text: str) -> str:
    t = _strip_phrases(text)
    fragments = [f for f in re.split(r"[，,、;；:：\s]+", t) if f]
    kept = [f for f in fragments if len(f) >= 2 and f not in FILLER_FRAGMENTS]
    if not kept:
        kept = [f for f in fragments if f not in FILLER_FRAGMENTS] or fragments
    title = "".join(kept).strip(" 的了，。；;、")
    # A trailing 的/了 or dangling connector is noise, not part of a title.
    title = re.sub(r"(?:的|了|和|与|及|然后|再)$", "", title).strip()
    if not title:
        title = text.strip("，。；; ")
    return title[:60]


def split_segments(prompt: str) -> list[str]:
    """Split a Chinese prompt into task clauses.

    Semicolons and full stops always separate clauses. A comma only separates
    when the text after it starts a new task (a new date / time-of-day marker
    followed by an action), so "上午写文档 2 小时，午饭后整理纪要" stays two
    tasks while "写文档 2 小时，午饭后…" does not glue them together.
    """
    coarse = [p.strip(" ，,") for p in re.split(r"[；;\n。]+", prompt) if p.strip(" ，,")]
    out: list[str] = []
    for part in coarse:
        pieces = [p.strip(" ，,") for p in re.split(r"[，,]", part) if p.strip(" ，,")]
        buffer = ""
        for piece in pieces:
            starts_new = bool(re.match(
                r"^(今天|明天|后天|大后天|今晚|明早|明晚|下周|本周|这周|周[一二三四五六日天]|星期[一二三四五六日天]|"
                r"上午|下午|中午|晚上|早上|傍晚|午饭后|午饭前|下班前|月底|周末|\d{1,2}[:：]\d{2}|"
                r"\d{1,2}\s*点|每月|每天|每周)", piece))
            has_action = bool(re.search(
                r"(完成|整理|写|做|读|买|订|缴|预约|运动|跑|复盘|准备|回复|提交|开会|会议|接|送|看|打|联系|安排|处理|学习|练)", piece))
            has_duration = parse_duration(piece) is not None
            if buffer and starts_new and (has_action or has_duration):
                out.append(buffer.strip(" ，,"))
                buffer = piece
            elif buffer:
                buffer = f"{buffer}，{piece}"
            else:
                buffer = piece
        if buffer:
            out.append(buffer.strip(" ，,"))
    return out



def detect_workspace(text: str, default_id: str, workspaces: list[dict]) -> str:
    family_words = ("孩子", "接小树", "妈妈", "爸爸", "家庭", "家务", "做饭", "露营", "采购", "晚餐", "家人")
    work_words = ("会议", "客户", "项目", "方案", "周会", "评审", "汇报", "同事", "工作", "需求", "复盘", "邮件")
    by_type = {w["type"]: w["id"] for w in workspaces}
    if any(k in text for k in family_words) and "family" in by_type:
        return by_type["family"]
    if any(k in text for k in work_words) and "work" in by_type:
        return by_type["work"]
    return default_id


def parse_prompt(prompt: str, constraints: dict[str, Any], settings: dict[str, Any],
                 workspaces: list[dict]) -> dict[str, Any]:
    today = date.today()
    default_ws = constraints.get("workspace_id") or settings.get("default_workspace") or "ws_personal"
    range_start = parse_date(str(constraints.get("range_start", "")), today) or today
    range_end = parse_date(str(constraints.get("range_end", "")), today) or range_start
    if range_end < range_start:
        range_end = range_start
    global_date = parse_date(prompt, today)
    parsed_tasks: list[dict[str, Any]] = []
    fixed: list[dict[str, Any]] = []
    preferences: list[str] = []
    if any(k in prompt for k in ("不要太晚", "别太晚", "太晚")):
        preferences.append("尽量不安排太晚")
    if "上午" in prompt and "深度" in prompt:
        preferences.append("深度工作优先上午")

    for idx, seg in enumerate(split_segments(prompt)):
        if not seg:
            continue
        # Skip pure preference clauses.
        if re.fullmatch(r"(尽量|最好|不要|别|请|麻烦)?[^，。;；]{0,30}(太晚|太早|即可|就行)[。！!]?", seg):
            preferences.append(seg)
            continue
        dur = parse_duration(seg)
        deadline = parse_deadline(seg)
        window = parse_window(seg)
        prio = parse_priority(seg)
        recur = parse_recurrence(seg)
        clocks = re.findall(r"(?<!\d)([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)", seg)
        one_clock = parse_clock(seg)
        event_words = ("接", "会议", "开会", "评审", "课", "预约", "出发", "航班", "火车", "午餐", "晚餐", "电话", "面试", "看牙", "复诊")
        is_fixed = len(clocks) >= 2 or (one_clock and any(w in seg for w in event_words) and dur is None)
        if is_fixed:
            seg_date = parse_date(seg, today, global_date or range_start) or range_start
            start_clock = one_clock or (int(clocks[0][0]), int(clocks[0][1]))
            if len(clocks) >= 2:
                end_clock = (int(clocks[1][0]), int(clocks[1][1]))
            else:
                end_clock = ((start_clock[0] + 1) % 24, start_clock[1])
            start_dt = datetime.combine(seg_date, time(*start_clock))
            end_dt = datetime.combine(seg_date, time(*end_clock))
            if end_dt <= start_dt:
                end_dt += timedelta(days=1)
            title = cleanup_title(seg)
            if not title:
                title = "固定安排"
            fixed.append({
                "title": title,
                "start_at": fmt(start_dt),
                "end_at": fmt(end_dt),
                "workspace_id": detect_workspace(seg, default_ws, workspaces),
                "priority": prio,
                "reason": "你指定的固定时间，排程时只避让、不移动",
            })
            continue
        if dur is None and not any(k in seg for k in ("完成", "整理", "写", "做", "读", "买", "订", "缴", "预约", "运动", "跑", "复盘", "准备", "回复", "提交", "方案", "材料", "会议", "开", "接", "送", "看", "打", "联系", "学习", "练")):
            # A clause with no action and no duration is a preference / context.
            if len(seg) < 24:
                preferences.append(seg)
                continue
        duration = dur or 45
        title = cleanup_title(seg)
        if not title:
            continue
        seg_date = parse_date(seg, today, global_date or range_start)
        if seg_date is None:
            seg_date = range_start
        deadline_dt = None
        if deadline:
            deadline_dt = datetime.combine(seg_date, time(*deadline))
        due_text = str(constraints.get("due_at") or "")
        if not deadline_dt and due_text:
            deadline_dt = parse_dt(due_text)
        if not window and "月底" in seg:
            # "月底前" is a deadline, not a scheduling window.
            window = None
        parsed_tasks.append({
            "id": f"pt_{idx + 1}",
            "title": title,
            "date": date_key(seg_date),
            "duration_minutes": duration,
            "duration_estimated": dur is None,
            "priority": prio,
            "deadline": fmt(deadline_dt) if deadline_dt else None,
            "window": window,
            "workspace_id": detect_workspace(seg, default_ws, workspaces),
            "recurrence": recur,
            "source_text": seg,
        })

    # Merge tasks with identical titles.
    merged: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for task in parsed_tasks:
        key = (task["title"], task["date"])
        if key in seen:
            continue
        seen.add(key)
        merged.append(task)

    if not merged and not fixed:
        raise ValueError("没有识别到可安排的任务，请补充任务名称或预计时长。")

    return {
        "tasks": merged,
        "fixed": fixed,
        "preferences": list(dict.fromkeys(preferences)),
        "range_start": date_key(min([range_start] + [datetime.fromisoformat(t["date"]).date() for t in merged])),
        "range_end": date_key(max([range_end] + [datetime.fromisoformat(t["date"]).date() for t in merged])),
    }


def _occurs_on(ev: dict[str, Any], day: date) -> bool:
    rec = ev.get("recurrence") or {}
    base = parse_dt(ev["start_at"])
    if not base:
        return False
    bd = base.date()
    if not rec:
        return bd == day
    freq = rec.get("freq")
    interval = max(1, int(rec.get("interval") or 1))
    until = parse_dt(rec.get("until") + "T23:59") if rec.get("until") else None
    if until and datetime.combine(day, time(23, 59)) > until:
        return False
    if day < bd:
        return False
    if freq == "daily":
        return (day - bd).days % interval == 0
    if freq == "weekly":
        allowed = rec.get("byWeekday")
        if allowed:
            if day.weekday() not in allowed:
                return False
            monday = day - timedelta(days=day.weekday())
            base_monday = bd - timedelta(days=bd.weekday())
            return ((monday - base_monday).days // 7) % interval == 0
        return (day - bd).days % (7 * interval) == 0
    if freq == "monthly":
        if day.day != bd.day:
            return False
        months = (day.year - bd.year) * 12 + (day.month - bd.month)
        return months % interval == 0
    if freq == "yearly":
        return day.month == bd.month and day.day == bd.day and (day.year - bd.year) % interval == 0
    return False


def expand_events(events: Iterable[dict[str, Any]], start: date, end: date) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for ev in events:
        base = parse_dt(ev.get("start_at"))
        finish = parse_dt(ev.get("end_at"))
        if not base or not finish:
            continue
        if finish <= base:
            continue
        duration = finish - base
        exdates = set(ev.get("exdates") or [])
        if not ev.get("recurrence"):
            if finish.date() >= start and base.date() <= end:
                item = dict(ev)
                item["instance_id"] = ev["id"]
                item["occurrence_start"] = fmt(base)
                out.append(item)
            continue
        cursor = max(base.date(), start - timedelta(days=1))
        stop = min(end, finish.date() + timedelta(days=400))
        while cursor <= stop:
            if _occurs_on(ev, cursor) and date_key(cursor) not in exdates:
                shift = cursor - base.date()
                s = base + shift
                e = finish + shift
                if e >= datetime.combine(start, time(0, 0)) and s <= datetime.combine(end, time(23, 59)):
                    item = dict(ev)
                    item["instance_id"] = f"{ev['id']}@{date_key(cursor)}"
                    item["occurrence_start"] = fmt(s)
                    item["start_at"] = fmt(s)
                    item["end_at"] = fmt(e)
                    out.append(item)
            cursor += timedelta(days=1)
    out.sort(key=lambda x: x["start_at"])
    return out


def _add_busy(busy: list[tuple[datetime, datetime]], start: datetime, end: datetime) -> None:
    if end > start:
        busy.append((start, end))
        busy.sort(key=lambda x: x[0])


def _overlaps(start: datetime, end: datetime, busy: list[tuple[datetime, datetime]], buffer: int) -> tuple[datetime, datetime] | None:
    pad = timedelta(minutes=buffer)
    for bs, be in busy:
        if start < be + pad and end > bs - pad:
            return bs, be
    return None


def _window_for(day: date, settings: dict[str, Any], constraints: dict[str, Any]) -> tuple[datetime, datetime] | None:
    weekend = day.weekday() >= 5
    if weekend and not settings.get("weekend_planning", True):
        return None
    work_start = str(constraints.get("work_start") or (("10:00" if weekend else settings.get("work_start")) or "09:00"))
    work_end = str(constraints.get("work_end") or settings.get("work_end") or "18:30")
    if weekend and not constraints.get("work_start"):
        work_start = "10:00"
        work_end = "18:00" if work_end == "18:30" else work_end
    return combine(day, work_start), combine(day, work_end)


def _find_slot(
    day: date,
    duration: int,
    busy: list[tuple[datetime, datetime]],
    settings: dict[str, Any],
    constraints: dict[str, Any],
    *,
    earliest: datetime | None,
    deadline: datetime | None,
    window: tuple[str, str] | None,
    buffer: int,
) -> tuple[datetime, datetime] | None:
    bounds = _window_for(day, settings, constraints)
    if not bounds:
        return None
    w_start, w_end = bounds
    latest = combine(day, str(constraints.get("latest_end") or settings.get("latest_end") or "21:30"))
    if window:
        # An explicit "evening" / "morning" preference may extend beyond the
        # normal working window, but never beyond the user's latest end.
        w_start = max(combine(day, "00:00"), combine(day, window[0]))
        w_end = min(combine(day, window[1]), latest)
        if window[0] >= str(settings.get("work_start") or "09:00"):
            w_start = max(w_start, bounds[0])
    else:
        w_end = min(w_end, latest)
    if deadline and deadline.date() == day:
        w_end = min(w_end, deadline)
    if deadline and deadline.date() < day:
        return None
    if earliest and earliest.date() == day:
        w_start = max(w_start, earliest)
    if earliest and earliest.date() > day:
        return None
    if w_end <= w_start:
        return None
    lunch_s = combine(day, settings.get("lunch_start") or "12:00")
    lunch_e = combine(day, settings.get("lunch_end") or "13:30")
    avoid_lunch = settings.get("ai_avoid_lunch", True) and day.weekday() < 5
    cursor = w_start.replace(minute=(w_start.minute // 15) * 15, second=0, microsecond=0)
    if cursor < w_start:
        cursor += timedelta(minutes=15)
    limit = w_end - timedelta(minutes=duration)
    guard = 0
    while cursor <= limit:
        guard += 1
        if guard > 2000:
            return None
        end = cursor + timedelta(minutes=duration)
        if avoid_lunch and cursor < lunch_e and end > lunch_s:
            cursor = lunch_e.replace(minute=(lunch_e.minute // 15) * 15, second=0)
            if cursor < lunch_e:
                cursor += timedelta(minutes=15)
            continue
        hit = _overlaps(cursor, end, busy, buffer)
        if hit:
            nxt = hit[1] + timedelta(minutes=buffer)
            nxt = nxt.replace(minute=(nxt.minute // 15) * 15, second=0)
            if nxt <= cursor:
                nxt = cursor + timedelta(minutes=15)
            cursor = nxt
            continue
        return cursor, end
    return None


def _split_duration(total: int) -> list[int]:
    if total <= 120:
        return [total]
    parts: list[int] = []
    remaining = total
    while remaining > 0:
        chunk = 90 if remaining > 120 else remaining
        parts.append(chunk)
        remaining -= chunk
    return parts


def build_plan(
    prompt: str,
    constraints: dict[str, Any],
    events: list[dict[str, Any]],
    tasks: list[dict[str, Any]],
    settings: dict[str, Any],
    workspaces: list[dict[str, Any]],
    calendars: list[dict[str, Any]],
) -> dict[str, Any]:
    parsed = parse_prompt(prompt, constraints, settings, workspaces)
    start = datetime.fromisoformat(parsed["range_start"]).date()
    end = datetime.fromisoformat(parsed["range_end"]).date()
    default_ws = constraints.get("workspace_id") or settings.get("default_workspace") or "ws_personal"
    cal_by_ws: dict[str, str] = {}
    for c in calendars:
        if c.get("source") != "app":
            continue
        wid = c["workspace_id"]
        if wid not in cal_by_ws or c.get("is_default"):
            cal_by_ws[wid] = c["id"]
    if constraints.get("calendar_id"):
        cal_by_ws = {k: constraints["calendar_id"] for k in cal_by_ws}
    buffer = int(constraints.get("buffer_minutes", settings.get("buffer_minutes", 10)) or 10)
    now = datetime.now().replace(second=0, microsecond=0)
    earliest = max(now + timedelta(minutes=5), datetime.combine(start, time(0, 0)))

    # All events in range, expanded.
    instances = expand_events(events, start - timedelta(days=1), end + timedelta(days=1))
    busy: list[tuple[datetime, datetime]] = []
    existing_blocks: list[dict[str, Any]] = []
    for ev in instances:
        s = parse_dt(ev.get("start_at"))
        e = parse_dt(ev.get("end_at"))
        if not s or not e:
            continue
        if ev.get("all_day"):
            s = datetime.combine(s.date(), time(0, 0))
            e = datetime.combine(e.date(), time(23, 59))
        _add_busy(busy, s, e)
        existing_blocks.append({"title": ev["title"], "start_at": s, "end_at": e, "workspace_id": ev.get("workspace_id")})

    blocks: list[dict[str, Any]] = []
    conflicts: list[dict[str, Any]] = []
    # Fixed items from the prompt are immovable and occupy time.
    for fixed in parsed["fixed"]:
        s = parse_dt(fixed["start_at"])
        e = parse_dt(fixed["end_at"])
        if not s or not e:
            continue
        hit = None
        for bs, be in busy:
            if s < be and e > bs:
                hit = (bs, be)
                break
        status = "fixed"
        if hit:
            status = "conflict"
            conflicts.append({
                "title": fixed["title"],
                "detail": f"与已有安排「{_title_at(existing_blocks, hit[0], hit[1])}」重叠",
                "start_at": fmt(hit[0]),
                "end_at": fmt(hit[1]),
            })
        _add_busy(busy, s, e)
        blocks.append({
            "id": f"blk_fixed_{len(blocks)}",
            "title": fixed["title"],
            "start_at": fixed["start_at"],
            "end_at": fixed["end_at"],
            "workspace_id": fixed["workspace_id"],
            "calendar_id": cal_by_ws.get(fixed["workspace_id"]),
            "priority": fixed["priority"],
            "status": status,
            "reason": fixed["reason"],
            "task_id": None,
            "locked": True,
            "kind": "fixed",
        })

    # Greedy planner, ordered by deadline then priority.
    ordered = sorted(parsed["tasks"], key=lambda t: (t.get("deadline") or "9999", PRIORITY_RANK.get(t["priority"], 1)))
    scheduled_minutes: dict[str, int] = {}
    for task in ordered:
        deadline = parse_dt(task.get("deadline"))
        duration_total = int(task["duration_minutes"])
        chunks = _split_duration(duration_total)
        task_blocks: list[dict[str, Any]] = []
        cursor = max(earliest, datetime.combine(datetime.fromisoformat(task["date"]).date(), time(0, 0)))

        def place(chunk: int, cursor: datetime, limit_day: date | None = None) -> tuple[datetime, datetime] | None:
            search_day = cursor.date()
            last_day = min(end, limit_day) if limit_day else end
            while search_day <= last_day:
                slot = _find_slot(
                    search_day,
                    chunk,
                    busy,
                    settings,
                    constraints,
                    earliest=cursor if search_day == cursor.date() else datetime.combine(search_day, time(0, 0)),
                    deadline=deadline,
                    window=task.get("window"),
                    buffer=buffer,
                )
                if slot:
                    return slot
                search_day += timedelta(days=1)
            return None

        task_day = datetime.fromisoformat(task["date"]).date()
        remaining = duration_total
        attempts = 0
        while remaining > 0 and attempts < 12:
            attempts += 1
            # Prefer the intended day: try the full remainder, then shorter
            # sittings, and only spill into later days as a last resort.
            chunk = remaining
            slot = place(chunk, cursor, limit_day=task_day)
            if not slot:
                candidate = chunk
                while candidate > 30 and not slot:
                    candidate = max(30, ((candidate - 1) // 2) // 15 * 15)
                    if candidate >= chunk:
                        candidate = chunk - 15
                    if candidate < 30:
                        break
                    slot = place(candidate, cursor, limit_day=task_day)
                    if slot:
                        chunk = candidate
            if not slot:
                slot = place(remaining, cursor)
                chunk = remaining
            if not slot:
                break
            s, e = slot
            _add_busy(busy, s, e)
            scheduled_minutes[task["date"]] = scheduled_minutes.get(task["date"], 0) + chunk
            if scheduled_minutes[task["date"]] > int(settings.get("max_daily_minutes", 360)):
                busy.remove((s, e))
                break
            reason = _reason_for(s, e, deadline, chunk, existing_blocks, settings)
            if chunk < duration_total:
                reason = f"为避开已有安排，拆分为 {chunk} 分钟的一段。" + reason
            task_blocks.append({
                "id": f"blk_{task['id']}_{len(task_blocks)}",
                "title": task["title"],
                "start_at": fmt(s),
                "end_at": fmt(e),
                "workspace_id": task["workspace_id"],
                "calendar_id": cal_by_ws.get(task["workspace_id"]),
                "priority": task["priority"],
                "status": "recommended",
                "reason": reason,
                "task_id": None,
                "parsed_task_id": task["id"],
                "locked": False,
                "kind": "task",
                "duration_minutes": chunk,
                "split": chunk < duration_total,
            })
            cursor = e + timedelta(minutes=buffer)
            remaining -= chunk
        if task_blocks:
            blocks.extend(task_blocks)
        if remaining > 0:
            parsed.setdefault("unscheduled", []).append({
                "title": task["title"],
                "duration_minutes": remaining,
                "deadline": task.get("deadline"),
                "reason": _unscheduled_reason(task, existing_blocks, settings, start, end),
            })

    blocks.sort(key=lambda b: b["start_at"])
    # Detect overlaps among recommended blocks themselves.
    for i, block in enumerate(blocks):
        if block["status"] == "conflict":
            continue
        s = parse_dt(block["start_at"])
        e = parse_dt(block["end_at"])
        for other in blocks[i + 1:]:
            os_ = parse_dt(other["start_at"])
            oe = parse_dt(other["end_at"])
            if s and e and os_ and oe and s < oe and e > os_:
                block["status"] = "conflict"
                conflicts.append({
                    "title": block["title"],
                    "detail": f"与「{other['title']}」时间重叠",
                    "start_at": block["start_at"],
                    "end_at": block["end_at"],
                })
                break

    total_minutes = sum(int(b.get("duration_minutes") or 0) for b in blocks if b["kind"] == "task")
    if not blocks:
        summary = "在这段时间里没有找到可用的空档。可以扩大范围、缩短任务时长，或减少固定会议。"
    elif conflicts:
        summary = f"已排出 {sum(1 for b in blocks if b['kind'] == 'task')} 个时间块，但有 {len(conflicts)} 处冲突需要你确认。"
    else:
        summary = f"为你排出了 {sum(1 for b in blocks if b['kind'] == 'task')} 个时间块，共 {total_minutes // 60} 小时 {total_minutes % 60} 分钟，已避开已有日程和午休。"
    plan = {
        "id": f"plan_{uuid.uuid4().hex[:10]}",
        "prompt": prompt,
        "constraints": constraints,
        "parsed": parsed,
        "blocks": blocks,
        "unscheduled": parsed.get("unscheduled", []),
        "conflicts": conflicts,
        "preferences": parsed.get("preferences", []),
        "summary": summary,
        "source": "local",
        "model": "本地排程引擎",
        "warning": None,
        "range_start": parsed["range_start"],
        "range_end": parsed["range_end"],
        "created_at": datetime.now().isoformat(timespec="seconds"),
    }
    return plan


def _title_at(existing: list[dict[str, Any]], s: datetime, e: datetime) -> str:
    for item in existing:
        if item["start_at"] < e and item["end_at"] > s:
            return item["title"]
    return "已有日程"


def _reason_for(s: datetime, e: datetime, deadline: datetime | None, minutes: int,
                existing: list[dict[str, Any]], settings: dict[str, Any]) -> str:
    parts = []
    if deadline and deadline.date() == s.date():
        parts.append(f"在 {deadline.strftime('%H:%M')} 截止前完成")
    elif deadline:
        parts.append(f"早于 {deadline.strftime('%m月%d日 %H:%M')} 的截止时间")
    else:
        parts.append("这是当前最早的可连续空档")
    before = [x for x in existing if x["end_at"] <= s and x["end_at"].date() == s.date()]
    if before:
        last = max(before, key=lambda x: x["end_at"])
        gap = int((s - last["end_at"]).total_seconds() // 60)
        if 0 <= gap <= 90:
            parts.append(f"在「{last['title']}」后留出 {gap} 分钟缓冲")
    if s.hour < 12:
        parts.append("安排在上午，专注度更高")
    elif s.hour >= 18:
        parts.append("放在傍晚后的轻量时段")
    parts.append(f"连续 {minutes} 分钟不被会议打断")
    return "；".join(parts) + "。"


def _unscheduled_reason(task: dict[str, Any], existing: list[dict[str, Any]], settings: dict[str, Any],
                        start: date, end: date) -> str:
    if task.get("deadline"):
        deadline = parse_dt(task.get("deadline"))
        if deadline and deadline < datetime.now():
            return "截止时间已经过去，今天剩余时段无法再安排；建议顺延到明天或调整截止时间。"
        return f"截止时间前没有足够的连续空档（需要 {task['duration_minutes']} 分钟），建议缩短时长或调整截止时间。"
    return f"所选范围内的工作时段已被占满，找不到 {task['duration_minutes']} 分钟的连续空档。"


def validate_external_plan(plan: dict[str, Any], fallback: dict[str, Any]) -> dict[str, Any]:
    """Accept an LLM plan only if it keeps the required shape; otherwise fallback."""
    if not isinstance(plan, dict):
        return fallback
    blocks = plan.get("blocks")
    if not isinstance(blocks, list) or not blocks:
        return fallback
    clean = []
    for i, b in enumerate(blocks):
        if not isinstance(b, dict) or not b.get("title") or not b.get("start_at") or not b.get("end_at"):
            continue
        try:
            s = datetime.fromisoformat(str(b["start_at"]))
            e = datetime.fromisoformat(str(b["end_at"]))
        except ValueError:
            continue
        if e <= s:
            continue
        clean.append({
            "id": b.get("id") or f"blk_llm_{i}",
            "title": str(b["title"])[:100],
            "start_at": fmt(s),
            "end_at": fmt(e),
            "workspace_id": b.get("workspace_id") or fallback.get("parsed", {}).get("tasks", [{}])[0].get("workspace_id") or "ws_personal",
            "calendar_id": b.get("calendar_id"),
            "priority": b.get("priority") if b.get("priority") in PRIORITY_RANK else "normal",
            "status": b.get("status") if b.get("status") in ("recommended", "fixed", "conflict") else "recommended",
            "reason": str(b.get("reason") or "由 AI 根据你的约束生成")[:300],
            "task_id": b.get("task_id"),
            "locked": bool(b.get("locked")),
            "kind": "task",
        })
    if not clean:
        return fallback
    plan["blocks"] = clean
    plan.setdefault("summary", fallback["summary"])
    plan.setdefault("unscheduled", [])
    plan.setdefault("conflicts", [])
    plan["source"] = "byok"
    return plan
