import sys
from datetime import date, timedelta

sys.path.insert(0, ".")
from db import get_db, get_settings, init_db, rowsdict
from planner import build_plan, expand_events, parse_dt

init_db(seed=False)
conn = get_db()
settings = get_settings()
events = [dict(r) for r in conn.execute("SELECT * FROM events").fetchall()]
for e in events:
    e["recurrence"] = None
tasks = [dict(r) for r in conn.execute("SELECT * FROM tasks").fetchall()]
wss = rowsdict(conn.execute("SELECT * FROM workspaces").fetchall())
cals = rowsdict(conn.execute("SELECT * FROM calendars").fetchall())
r0 = date.today()
r1 = r0 + timedelta(days=7)
for ev in expand_events(events, r0, r1):
    print(ev["start_at"], ev["end_at"], ev["title"], ev.get("all_day"))
