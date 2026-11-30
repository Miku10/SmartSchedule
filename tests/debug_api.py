import faulthandler
import sys
import threading

sys.path.insert(0, ".")
faulthandler.dump_traceback_later(8, repeat=False)

from app import app

client = app.test_client()
resp = client.post("/api/ai/plan", json={
    "prompt": "明天下午完成项目方案约两小时；16:00 接孩子；晚上运动一小时，别太晚。",
    "range_start": "2026-11-29",
    "range_end": "2026-12-01",
})
print(resp.status_code)
data = resp.get_json()
print(data.get("plan", {}).get("summary"))
for b in data.get("plan", {}).get("blocks", []):
    print(b["start_at"], b["end_at"], b["title"], b["status"])
print("unscheduled", data.get("plan", {}).get("unscheduled"))
