import sys
from datetime import date, datetime, timedelta

sys.path.insert(0, ".")
import planner as P
from db import get_db, get_settings, init_db, rowsdict
from app import event_out

init_db(seed=False)
conn = get_db()
settings = get_settings()
events = [event_out(dict(r)) for r in conn.execute("SELECT * FROM events").fetchall()]
busy = []
for ev in P.expand_events(events, date(2026, 11, 28), date(2026, 12, 3)):
    s = P.parse_dt(ev["start_at"])
    e = P.parse_dt(ev["end_at"])
    busy.append((s, e))
    if s.date() == date(2026, 11, 30) or e.date() == date(2026, 11, 30):
        print("busy", s, e, ev["title"])
print("---- find 120")
print(P._find_slot(date(2026, 11, 30), 120, busy, settings, {"latest_end": "21:30"}, earliest=datetime(2026, 11, 30), deadline=None, window=("13:00", "18:30"), buffer=10))
print("---- find 45")
print(P._find_slot(date(2026, 11, 30), 45, busy, settings, {"latest_end": "21:30"}, earliest=datetime(2026, 11, 30), deadline=None, window=("13:00", "18:30"), buffer=10))
print("---- find 120 on 12-01")
print(P._find_slot(date(2026, 12, 1), 120, busy, settings, {"latest_end": "21:30"}, earliest=datetime(2026, 12, 1), deadline=None, window=("13:00", "18:30"), buffer=10))
