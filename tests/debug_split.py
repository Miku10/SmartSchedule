import sys
from datetime import date, timedelta

sys.path.insert(0, ".")
import planner as P
from db import get_db, get_settings, init_db, rowsdict
from app import event_out

init_db(seed=False)
conn = get_db()
settings = get_settings()
events = [event_out(dict(r)) for r in conn.execute("SELECT * FROM events").fetchall()]
tasks = [dict(r) for r in conn.execute("SELECT * FROM tasks").fetchall()]
wss = rowsdict(conn.execute("SELECT * FROM workspaces").fetchall())
cals = rowsdict(conn.execute("SELECT * FROM calendars").fetchall())
prompt = "明天下午完成项目方案约两小时；16:00 接孩子；晚上运动一小时，别太晚。"

# replicate build_plan with prints
parsed = P.parse_prompt(prompt, {"range_start": "2026-11-29", "range_end": "2026-12-01"}, settings, wss)
start = date.fromisoformat(parsed["range_start"])
end = date.fromisoformat(parsed["range_end"])
print("range", start, end, "tasks", [(t["title"], t["duration_minutes"], t["date"], t["window"]) for t in parsed["tasks"]])
for t in parsed["tasks"]:
    print("task", t["title"], P._split_duration(t["duration_minutes"]))
