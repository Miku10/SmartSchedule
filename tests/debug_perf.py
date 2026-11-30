import sys
import time
from datetime import date, timedelta

sys.path.insert(0, ".")
from db import get_db, get_settings, init_db, rowsdict
from planner import parse_prompt, expand_events, build_plan

init_db(seed=False)
conn = get_db()
settings = get_settings()
events = [dict(r) for r in conn.execute("SELECT * FROM events").fetchall()]
from app import event_out
events = [event_out(e) for e in events]
tasks = [dict(r) for r in conn.execute("SELECT * FROM tasks").fetchall()]
wss = rowsdict(conn.execute("SELECT * FROM workspaces").fetchall())
cals = rowsdict(conn.execute("SELECT * FROM calendars").fetchall())
prompt = "明天下午完成项目方案约两小时；16:00 接孩子；晚上运动一小时，别太晚。"
t0 = time.time()
parsed = parse_prompt(prompt, {"range_start": "2026-11-29", "range_end": "2026-12-01"}, settings, wss)
print("parse", round(time.time() - t0, 3), parsed["tasks"])
start = date.fromisoformat(parsed["range_start"])
end = date.fromisoformat(parsed["range_end"])
t0 = time.time()
inst = expand_events(events, start - timedelta(days=1), end + timedelta(days=1))
print("expand", round(time.time() - t0, 3), len(inst))
t0 = time.time()
try:
    plan = build_plan(prompt, {"range_start": "2026-11-29", "range_end": "2026-12-01"}, events, tasks, settings, wss, cals)
    print("build", round(time.time() - t0, 3))
except Exception as exc:
    print("ERR", exc)
