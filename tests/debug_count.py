import sys
from datetime import date, timedelta

sys.path.insert(0, ".")
import planner as P
from db import get_db, get_settings, init_db, rowsdict
from app import event_out

calls = {"find": 0, "overlap": 0, "maxiter": 0}

orig_find = P._find_slot
def find_slot(*args, **kwargs):
    calls["find"] += 1
    if calls["find"] % 1000 == 0:
        print("find calls", calls["find"], flush=True)
    return orig_find(*args, **kwargs)
P._find_slot = find_slot

orig_over = P._overlaps
def overlaps(*args, **kwargs):
    calls["overlap"] += 1
    if calls["overlap"] % 100000 == 0:
        print("overlap calls", calls["overlap"], "busy", len(args[2]), flush=True)
    return orig_over(*args, **kwargs)
P._overlaps = overlaps

init_db(seed=False)
conn = get_db()
settings = get_settings()
events = [event_out(dict(r)) for r in conn.execute("SELECT * FROM events").fetchall()]
tasks = [dict(r) for r in conn.execute("SELECT * FROM tasks").fetchall()]
wss = rowsdict(conn.execute("SELECT * FROM workspaces").fetchall())
cals = rowsdict(conn.execute("SELECT * FROM calendars").fetchall())
prompt = "明天下午完成项目方案约两小时；16:00 接孩子；晚上运动一小时，别太晚。"
print("start", flush=True)
plan = P.build_plan(prompt, {"range_start": "2026-11-29", "range_end": "2026-12-01"}, events, tasks, settings, wss, cals)
print("done", calls, plan["summary"])
