import sys
from datetime import date, timedelta

sys.path.insert(0, ".")
from db import get_db, get_settings, init_db, rowsdict
from planner import build_plan

init_db(seed=False)
conn = get_db()
settings = get_settings()
events = [dict(r) for r in conn.execute("SELECT * FROM events").fetchall()]
tasks = [dict(r) for r in conn.execute("SELECT * FROM tasks").fetchall()]
wss = rowsdict(conn.execute("SELECT * FROM workspaces").fetchall())
cals = rowsdict(conn.execute("SELECT * FROM calendars").fetchall())
prompt = "明天下午完成项目方案约两小时；16:00 接孩子；晚上运动一小时，别太晚。"
print("planning...", flush=True)
plan = build_plan(prompt, {"range_start": date.today().isoformat(), "range_end": (date.today() + timedelta(days=2)).isoformat()}, events, tasks, settings, wss, cals)
print("done", plan["summary"])
for b in plan["blocks"]:
    print(b["start_at"], b["end_at"], b["title"], b["status"])
print("unscheduled", plan["unscheduled"])
