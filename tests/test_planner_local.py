import sys
from datetime import date, timedelta

sys.path.insert(0, ".")
from db import get_db, get_settings, init_db, rowsdict
from planner import build_plan

init_db(seed=False)
conn = get_db()
settings = get_settings()
events = [dict(r) for r in conn.execute("SELECT * FROM events").fetchall()]
for e in events:
    e["recurrence"] = None
tasks = [dict(r) for r in conn.execute("SELECT * FROM tasks").fetchall()]
wss = rowsdict(conn.execute("SELECT * FROM workspaces").fetchall())
cals = rowsdict(conn.execute("SELECT * FROM calendars").fetchall())

prompts = [
    "明天下午要完成项目方案，大约需要两小时；16:00 接孩子；晚上想运动一小时，尽量不要安排太晚。",
    "今天完成季度报销单，30 分钟，下班前；整理 Q4 复盘材料 90 分钟；下午 3 点和客户开电话会 1 小时",
    "下周三上午写产品文档 2 小时，午饭后整理会议纪要 45 分钟，月底前提交年度总结 3 小时",
]
r0 = date.today().isoformat()
r1 = (date.today() + timedelta(days=7)).isoformat()
for prompt in prompts:
    plan = build_plan(prompt, {"range_start": r0, "range_end": r1}, events, tasks, settings, wss, cals)
    print("===", prompt)
    print("parsed:", [(t["title"], t["duration_minutes"], t["date"], t["window"], t["priority"]) for t in plan["parsed"]["tasks"]])
    print("fixed:", [(f["title"], f["start_at"]) for f in plan["parsed"]["fixed"]])
    for b in plan["blocks"]:
        print("  ", b["start_at"], b["end_at"], b["title"], b["status"])
    print("unscheduled:", plan["unscheduled"])
    print("summary:", plan["summary"])
    print()
