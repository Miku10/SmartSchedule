import sys
import traceback
from datetime import date, timedelta

sys.path.insert(0, ".")
import planner as P
from db import get_db, get_settings, init_db, rowsdict
from app import event_out

count = {"n": 0}
orig = P._find_slot

def find_slot(*a, **k):
    count["n"] += 1
    if count["n"] == 3000:
        traceback.print_stack()
        raise SystemExit("stop")
    return orig(*a, **k)

P._find_slot = find_slot

init_db(seed=False)
conn = get_db()
settings = get_settings()
events = [event_out(dict(r)) for r in conn.execute("SELECT * FROM events").fetchall()]
tasks = [dict(r) for r in conn.execute("SELECT * FROM tasks").fetchall()]
wss = rowsdict(conn.execute("SELECT * FROM workspaces").fetchall())
cals = rowsdict(conn.execute("SELECT * FROM calendars").fetchall())
prompt = "明天下午完成项目方案约两小时；16:00 接孩子；晚上运动一小时，别太晚。"
try:
    P.build_plan(prompt, {"range_start": "2026-11-29", "range_end": "2026-12-01"}, events, tasks, settings, wss, cals)
except SystemExit:
    pass
