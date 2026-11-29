"""First-run sample data, always anchored to the day the app is installed."""
from __future__ import annotations

from datetime import datetime, timedelta

from db import (
    DEFAULT_SETTINGS,
    dumps,
    get_db,
    new_id,
    now_iso,
    today_str,
    tx,
)

BASE = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)


def day(offset: int) -> str:
    return (BASE + timedelta(days=offset)).strftime("%Y-%m-%d")


def at(offset: int, clock: str) -> str:
    return f"{day(offset)}T{clock}"


def iso(offset: int, clock: str) -> str:
    return at(offset, clock) + ":00"


def seed_if_empty() -> None:
    conn = get_db()
    count = conn.execute("SELECT COUNT(*) AS n FROM workspaces").fetchone()["n"]
    if count:
        return
    seed_all(force=False)


def seed_all(force: bool = False) -> None:
    conn = get_db()
    if force:
        for table in (
            "events",
            "tasks",
            "calendars",
            "members",
            "workspaces",
            "providers",
            "connections",
            "ai_runs",
            "notifications",
            "audit_log",
            "settings",
        ):
            conn.execute(f"DELETE FROM {table}")

    if conn.execute("SELECT COUNT(*) AS n FROM workspaces").fetchone()["n"]:
        return

    created = now_iso()
    with tx() as c:
        for key, value in DEFAULT_SETTINGS.items():
            c.execute(
                "INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)",
                (key, dumps(value)),
            )

        workspaces = [
            ("ws_personal", "个人", "personal", "#3B6FF5", "u_me"),
            ("ws_family", "家庭", "family", "#12B76A", "u_me"),
            ("ws_work", "工作", "work", "#7A5AF8", "u_me"),
        ]
        for wid, name, typ, color, owner in workspaces:
            c.execute(
                "INSERT INTO workspaces(id,name,type,color,owner_id,created_at) VALUES(?,?,?,?,?,?)",
                (wid, name, typ, color, owner, created),
            )

        members = [
            ("m_me", "ws_personal", "林小满", "满", "owner", "#3B6FF5"),
            ("m_mom", "ws_family", "妈妈", "妈", "admin", "#12B76A"),
            ("m_dad", "ws_family", "爸爸", "爸", "editor", "#0E9F6E"),
            ("m_kid", "ws_family", "小树", "树", "viewer", "#F59E0B"),
            ("m_chen", "ws_work", "陈屿", "陈", "admin", "#7A5AF8"),
            ("m_zhou", "ws_work", "周晴", "周", "member", "#A78BFA"),
            ("m_me_w", "ws_work", "林小满", "满", "owner", "#7A5AF8"),
        ]
        for mid, wid, name, initial, role, color in members:
            c.execute(
                "INSERT INTO members(id,workspace_id,name,initial,role,status,color) VALUES(?,?,?,?,?,?,?)",
                (mid, wid, name, initial, role, "active", color),
            )

        calendars = [
            ("cal_personal", "ws_personal", "个人日历", "#3B6FF5", "app", None, 0, 1, 1, "two_way"),
            ("cal_birthday", "ws_personal", "生日与纪念日", "#EC4899", "app", None, 0, 1, 0, "two_way"),
            ("cal_family", "ws_family", "家庭日历", "#12B76A", "app", None, 0, 1, 1, "two_way"),
            ("cal_work", "ws_work", "工作日程", "#7A5AF8", "app", None, 0, 1, 1, "two_way"),
        ]
        for row in calendars:
            c.execute(
                "INSERT INTO calendars(id,workspace_id,name,color,source,source_account,"
                "readonly,visible,is_default,sync_mode,last_sync_at,created_at) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (*row, created, created),
            )

        def event(
            eid,
            workspace,
            calendar,
            title,
            start,
            end,
            *,
            desc="",
            location="",
            priority="normal",
            all_day=0,
            attendees=None,
            task_id=None,
            color=None,
            recurrence=None,
            reminder=10,
            busy="busy",
            visibility="default",
            source="app",
            read_only=0,
        ):
            c.execute(
                "INSERT INTO events(id,workspace_id,calendar_id,title,description,location,start_at,end_at,"
                "all_day,timezone,recurrence,exdates,reminder_minutes,priority,busy_status,visibility,"
                "attendees,task_id,source,source_event_id,read_only,color,status,ai_run_id,created_at,updated_at) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    eid,
                    workspace,
                    calendar,
                    title,
                    desc,
                    location,
                    start,
                    end,
                    all_day,
                    "Asia/Shanghai",
                    dumps(recurrence) if recurrence else None,
                    dumps([]),
                    reminder,
                    priority,
                    busy,
                    visibility,
                    dumps(attendees or []),
                    task_id,
                    source,
                    None,
                    read_only,
                    color,
                    "confirmed",
                    None,
                    created,
                    created,
                ),
            )

        # Today
        event("evt_morning", "ws_personal", "cal_personal", "晨间计划 · 三件最重要的事", at(0, "08:30"), at(0, "08:45"),
              desc="写下今天最重要的三件事，并留出一段不被打扰的时间。", priority="high", reminder=5,
              recurrence={"freq": "daily", "interval": 1, "until": day(120)})
        event("evt_weekly", "ws_work", "cal_work", "产品周同步", at(0, "09:30"), at(0, "10:15"),
              desc="对齐本周目标、风险与需要协同的事项。", location="线上 · 飞书会议", attendees=["陈屿", "周晴"],
              priority="high", reminder=10, recurrence={"freq": "weekly", "interval": 1, "byWeekday": [0], "until": day(180)})
        event("evt_project", "ws_work", "cal_work", "项目方案初稿", at(0, "11:00"), at(0, "12:30"),
              desc="完成 Q4 智能排程模块的方案初稿，重点写清数据流与边界。", location="专注时间",
              priority="high", task_id="t_project", reminder=5, busy="focus")
        event("evt_lunch", "ws_family", "cal_family", "午餐 · 妈妈", at(0, "12:30"), at(0, "13:30"),
              desc="妈妈做了红烧排骨。", location="家", attendees=["妈妈"], priority="normal")
        event("evt_review", "ws_work", "cal_work", "客户需求评审", at(0, "14:00"), at(0, "15:00"),
              desc="Review 新版排程预览流程与异常态。", location="3F 海棠会议室", attendees=["陈屿", "周晴"],
              priority="high", reminder=15)
        event("evt_school", "ws_family", "cal_family", "接小树放学", at(0, "16:00"), at(0, "16:30"),
              desc="幼儿园南门，带上雨伞。", location="青禾幼儿园", attendees=["妈妈"], priority="high", reminder=20)
        event("evt_run", "ws_personal", "cal_personal", "夜跑 5 公里", at(0, "19:30"), at(0, "20:15"),
              desc="轻松跑，结束后拉伸 10 分钟。", location="滨江绿道", task_id="t_gym", priority="normal")

        # Tomorrow and the coming days
        event("evt_design", "ws_work", "cal_work", "设计走查 · 排程结果页", at(1, "10:00"), at(1, "11:00"),
              desc="检查空状态、冲突提示与移动端断点。", location="线上", attendees=["周晴"], priority="high")
        event("evt_dentist", "ws_personal", "cal_personal", "牙医复诊", at(1, "15:00"), at(1, "15:45"),
              desc="带上上次的 X 光片。", location="和睦口腔 · 2 号诊室", priority="high", reminder=60)
        event("evt_retro", "ws_work", "cal_work", "季度复盘会", at(2, "09:30"), at(2, "11:00"),
              desc="回顾 Q3 目标完成度，确定 Q4 的三个关键结果。", location="5F 远山会议室", attendees=["陈屿", "周晴"])
        event("evt_family_dinner", "ws_family", "cal_family", "家庭晚餐", at(2, "18:30"), at(2, "20:00"),
              desc="本周轮到我做饭。", location="家", attendees=["妈妈", "爸爸", "小树"])
        event("evt_book", "ws_personal", "cal_personal", "读书会 · 《深度工作》", at(3, "19:00"), at(3, "21:00"),
              desc="分享第 3 章，准备 5 分钟发言。", location="单向空间", priority="normal")
        event("evt_milestone", "ws_work", "cal_work", "Q4 里程碑：方案定稿", at(5, "17:00"), at(5, "18:00"),
              desc="确认范围、排期与验收口径。", location="线上", priority="high")
        event("evt_camping", "ws_family", "cal_family", "周末露营", day(6), day(7),
              desc="带上帐篷、睡袋和手冲壶。", location="莫干山 · 溪谷营地", all_day=1, priority="normal",
              attendees=["妈妈", "爸爸", "小树"])
        event("evt_rent", "ws_personal", "cal_personal", "房租与账单日", at(1, "09:00"), at(1, "09:15"),
              priority="high", reminder=0,
              recurrence={"freq": "monthly", "interval": 1, "until": day(365)})
        event("evt_grocery", "ws_family", "cal_family", "周末家庭采购", at(2, "09:30"), at(2, "10:30"),
              desc="牛奶、鸡蛋、水果、猫粮。", location="盒马", attendees=["爸爸"],
              recurrence={"freq": "weekly", "interval": 1, "byWeekday": [5], "until": day(180)})

        tasks = [
            ("t_project", "ws_work", "完成 Q4 项目方案", "重点：数据流、AI 预览、失败回滚。先写 1 页摘要，再补细节。",
             at(0, "18:00"), "high", 120, "doing", ["项目", "Q4"], [{"id": "c1", "text": "梳理数据流", "done": True},
             {"id": "c2", "text": "画排程预览草图", "done": True}, {"id": "c3", "text": "补异常态与回滚", "done": False}],
             "Q4 智能排程", None, at(0, "11:00"), at(0, "12:30")),
            ("t_reimburse", "ws_work", "提交季度报销单", "发票已贴在报销袋里，记得拍酒店水单。",
             at(-1, "18:00"), "high", 30, "todo", ["行政"], [{"id": "c1", "text": "整理发票", "done": False}], "", None, None, None),
            ("t_dentist", "ws_personal", "预约牙医", "上次医生建议三个月后复查。", at(1, "12:00"), "normal", 15, "todo",
             ["健康"], [], "", None, at(1, "15:00"), at(1, "15:45")),
            ("t_utilities", "ws_personal", "缴纳水电费", "本月账单已出，支付宝生活缴费。", at(0, "20:00"), "high", 10, "todo",
             ["生活"], [], "", None, None, None),
            ("t_dinner", "ws_family", "订周末家庭餐厅", "爸妈结婚纪念日，找一家有包间的江浙菜。", at(2, "18:00"), "normal", 20, "todo",
             ["家庭"], [], "", None, None, None),
            ("t_report", "ws_work", "整理 Q4 复盘材料", "把三个项目的指标、问题与下一步整理成一页纸。", at(5, "18:00"), "low", 90, "todo",
             ["复盘"], [], "", None, None, None),
            ("t_catfood", "ws_personal", "买猫粮", "", None, "low", 15, "todo", ["生活"], [], "", None, None, None),
            ("t_groceries", "ws_family", "家庭采购清单", "周末露营前采购。", at(2, "08:30"), "normal", 45, "todo", ["家庭", "采购"],
             [{"id": "c1", "text": "牛奶 2 盒", "done": False}, {"id": "c2", "text": "鸡蛋 1 板", "done": False},
              {"id": "c3", "text": "猫粮 1 袋", "done": False}], "", None, at(2, "09:30"), at(2, "10:30")),
            ("t_read", "ws_personal", "读完《深度工作》第 3 章", "做 5 页笔记，准备读书会分享。", at(3, "18:00"), "normal", 45, "todo",
             ["阅读"], [], "", None, None, None),
            ("t_gym", "ws_personal", "夜跑 5 公里", "配速 6'30\"，跑后拉伸。", at(0, "21:00"), "normal", 45, "done", ["运动"], [],
             "", at(0, "20:30"), at(0, "19:30"), at(0, "20:15")),
            ("t_done_email", "ws_work", "回复客户邮件", "", at(-1, "12:00"), "normal", 15, "done", ["沟通"], [], "", at(-1, "11:20:00"), None, None),
            ("t_done_checkup", "ws_personal", "预约年度体检", "", at(-2, "18:00"), "normal", 10, "done", ["健康"], [], "", at(-2, "16:05:00"), None, None),
            ("t_done_minutes", "ws_work", "整理周会纪要", "", at(0, "10:30"), "normal", 20, "done", ["会议"], [], "", at(0, "10:12:00"), None, None),
        ]
        for row in tasks:
            (tid, wid, title, notes, due, priority, est, status, tags, checklist,
             project, completed_at, sched_start, sched_end) = row
            c.execute(
                "INSERT INTO tasks(id,workspace_id,title,notes,due_at,priority,estimated_minutes,status,tags,"
                "checklist,project,completed_at,scheduled_start,scheduled_end,created_at,updated_at) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (tid, wid, title, notes, due, priority, est, status, dumps(tags), dumps(checklist),
                 project, completed_at, sched_start, sched_end, created, created),
            )

        connections = [
            ("conn_device", "device", "此设备 · 浏览器日历", "available", "export",
             dumps(["calendar.read", "calendar.write"]), dumps([]), dumps({})),
            ("conn_google", "google", "Google Calendar", "disconnected", "two_way",
             dumps(["https://www.googleapis.com/auth/calendar"]), dumps([]), dumps({})),
            ("conn_outlook", "outlook", "Outlook / Microsoft 365", "disconnected", "two_way",
             dumps(["Calendars.ReadWrite"]), dumps([]), dumps({"cloud": "global"})),
            ("conn_ics", "ics", "订阅日历 / ICS", "available", "read_only",
             dumps([]), dumps([]), dumps({})),
        ]
        for cid, provider, label, status, mode, scopes, cals, config in connections:
            c.execute(
                "INSERT INTO connections(id,provider,account_label,status,sync_mode,scopes,calendars,config,"
                "last_sync_at,last_error,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (cid, provider, label, status, mode, scopes, cals, config, None, None, created),
            )

        notifications = [
            ("ntf_1", "reminder", "16:00 接小树放学", "青禾幼儿园南门 · 还有 20 分钟提醒", now_iso(), None),
            ("ntf_2", "task", "今天有 2 项待办到期", "完成 Q4 项目方案、缴纳水电费", now_iso(), None),
            ("ntf_3", "share", "妈妈更新了家庭日历", "「周末露营」的时间有调整", now_iso(), None),
        ]
        for nid, kind, title, body, ts, read_at in notifications:
            c.execute(
                "INSERT INTO notifications(id,kind,title,body,created_at,read_at) VALUES(?,?,?,?,?,?)",
                (nid, kind, title, body, ts, read_at),
            )

        c.execute(
            "INSERT INTO audit_log(id,action,detail,created_at) VALUES(?,?,?,?)",
            (new_id("aud"), "seed.initial", dumps({"date": today_str()}), created),
        )
