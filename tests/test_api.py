"""End-to-end API tests against a temporary database."""
from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from datetime import date, timedelta

TMP = tempfile.mkdtemp(prefix="smart-schedule-test-")
os.environ["APP_DB"] = os.path.join(TMP, "test.db")
os.environ["APP_DATA_DIR"] = TMP
os.environ["APP_SECRET_FILE"] = os.path.join(TMP, "secret.key")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "server"))

import app as application  # noqa: E402
from db import DB_PATH  # noqa: E402


class ApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config.update(TESTING=True)
        cls.client = application.app.test_client()

    def test_01_health_and_state(self):
        r = self.client.get("/api/health")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.get_json()["ok"])
        state = self.client.get("/api/state").get_json()
        # Not signed in: only the personal workspace is visible.
        self.assertEqual(len(state["workspaces"]), 1)
        self.assertEqual(state["workspaces"][0]["type"], "personal")
        self.assertGreaterEqual(len(state["events"]), 10)
        self.assertGreaterEqual(len(state["tasks"]), 8)
        self.assertTrue(state["official"].get("removed"))
        self.assertIn("stats", state)

    def test_02_event_crud(self):
        create = self.client.post("/api/events", json={
            "title": "测试日程",
            "start_at": "2026-12-10T09:00",
            "end_at": "2026-12-10T10:00",
            "workspace_id": "ws_work",
            "priority": "high",
            "location": "会议室",
            "reminder_minutes": 15,
        })
        self.assertEqual(create.status_code, 201, create.data)
        ev = create.get_json()["event"]
        self.assertEqual(ev["title"], "测试日程")
        self.assertEqual(ev["priority"], "high")

        moved = self.client.patch(f"/api/events/{ev['id']}", json={
            "start_at": "2026-12-10T11:00", "end_at": "2026-12-10T12:00"
        })
        self.assertEqual(moved.status_code, 200)
        self.assertEqual(moved.get_json()["event"]["start_at"], "2026-12-10T11:00")

        bad = self.client.post("/api/events", json={"title": "坏日程", "start_at": "2026-12-10T10:00", "end_at": "2026-12-10T09:00"})
        self.assertEqual(bad.status_code, 400)

        dup = self.client.post(f"/api/events/{ev['id']}/duplicate")
        self.assertEqual(dup.status_code, 201)
        self.assertIn("副本", dup.get_json()["event"]["title"])

        deleted = self.client.delete(f"/api/events/{ev['id']}")
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(self.client.delete(f"/api/events/{ev['id']}").status_code, 404)

    def test_03_recurring_event_single_delete(self):
        create = self.client.post("/api/events", json={
            "title": "每周复盘",
            "start_at": "2026-12-07T17:00",
            "end_at": "2026-12-07T17:30",
            "recurrence": {"freq": "weekly", "interval": 1, "byWeekday": [0]},
        })
        ev = create.get_json()["event"]
        r = self.client.delete(f"/api/events/{ev['id']}?scope=single&occurrence=2026-12-14T17:00")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["scope"], "single")
        state = self.client.get("/api/state").get_json()
        rows = [e for e in state["events"] if e["id"] == ev["id"]]
        self.assertIn("2026-12-14", rows[0]["exdates"])

    def test_04_task_lifecycle(self):
        create = self.client.post("/api/tasks", json={
            "title": "测试待办",
            "due_at": "2026-12-11T18:00",
            "priority": "high",
            "estimated_minutes": 45,
            "tags": "测试,临时",
            "checklist": [{"text": "第一步", "done": False}],
        })
        self.assertEqual(create.status_code, 201, create.data)
        task = create.get_json()["task"]
        self.assertEqual(task["tags"], ["测试", "临时"])
        self.assertEqual(len(task["checklist"]), 1)

        done = self.client.post(f"/api/tasks/{task['id']}/complete", json={"done": True})
        self.assertEqual(done.get_json()["task"]["status"], "done")
        self.assertIsNotNone(done.get_json()["task"]["completed_at"])
        reopened = self.client.post(f"/api/tasks/{task['id']}/complete", json={"done": False})
        self.assertEqual(reopened.get_json()["task"]["status"], "todo")
        self.assertIsNone(reopened.get_json()["task"]["completed_at"])
        self.assertEqual(self.client.delete(f"/api/tasks/{task['id']}").status_code, 200)

    def test_05_ai_plan_and_apply_idempotent(self):
        today = date.today().isoformat()
        tomorrow = (date.today() + timedelta(days=1)).isoformat()
        r = self.client.post("/api/ai/plan", json={
            "prompt": "明天下午完成项目方案约两小时；16:00 接孩子；晚上运动一小时，别太晚。",
            "range_start": today,
            "range_end": tomorrow,
        })
        self.assertEqual(r.status_code, 200, r.data)
        plan = r.get_json()["plan"]
        self.assertTrue(plan["blocks"])
        self.assertTrue(any(b["kind"] == "fixed" for b in plan["blocks"]))
        self.assertTrue(all(b["start_at"] < b["end_at"] for b in plan["blocks"]))
        self.assertEqual(plan["source"], "local")

        blocks = [b for b in plan["blocks"] if b["kind"] == "task"]
        first = self.client.post("/api/ai/apply", json={"plan_id": plan["id"], "blocks": blocks})
        self.assertEqual(first.status_code, 200, first.data)
        self.assertGreater(first.get_json()["created_count"], 0)
        second = self.client.post("/api/ai/apply", json={"plan_id": plan["id"], "blocks": blocks})
        self.assertTrue(second.get_json()["already_applied"])
        self.assertEqual(first.get_json()["created_count"], second.get_json()["created_count"])

    def test_06_ai_rejects_empty(self):
        r = self.client.post("/api/ai/plan", json={"prompt": "", "task_ids": []})
        self.assertEqual(r.status_code, 400)

    def test_07_settings_and_update_channel(self):
        r = self.client.patch("/api/settings", json={"week_start": 0, "show_lunar": False, "bogus": 1})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["settings"]["week_start"], 0)
        self.assertNotIn("bogus", r.get_json()["settings"])
        channel = self.client.get("/api/app/update").get_json()
        self.assertEqual(channel["channel"], "github")
        # The server-side version/download channel is retired on purpose.
        self.assertEqual(self.client.get("/api/app/version").status_code, 404)

    def test_08_provider_masking_and_encryption(self):
        r = self.client.post("/api/providers", json={
            "name": "测试服务", "base_url": "https://api.example.com/v1", "model": "demo",
            "api_key": "unit-test-key", "is_default": True, "provider_type": "openai",
        })
        self.assertEqual(r.status_code, 201, r.data)
        provider = r.get_json()["provider"]
        self.assertNotIn("api_key", provider)
        self.assertNotIn("api_key_enc", provider)
        self.assertTrue(provider["has_key"])
        self.assertEqual(provider["provider_type"], "openai")
        self.assertNotIn("12345678", json.dumps(provider))
        import crypto
        row = application.get_db().execute("SELECT api_key_enc FROM providers WHERE id=?", (provider["id"],)).fetchone()
        self.assertNotIn("unit-test-key", row["api_key_enc"])
        self.assertEqual(crypto.decrypt(row["api_key_enc"]), "unit-test-key")
        state = self.client.get("/api/state")
        self.assertEqual(state.status_code, 200, state.data)
        listed = [p for p in state.get_json()["providers"] if p["id"] == provider["id"]][0]
        self.assertTrue(listed["has_key"])
        self.assertNotIn("api_key_enc", listed)
        self.assertEqual(self.client.delete(f"/api/providers/{provider['id']}").status_code, 200)

    def test_08b_provider_formats_accepted(self):
        for fmt, base, model in [
            ("anthropic", "https://api.anthropic.com", "claude-sonnet-4-5"),
            ("gemini", "https://generativelanguage.googleapis.com", "gemini-2.0-flash"),
            ("ollama", "http://127.0.0.1:11434", "qwen2.5:7b"),
        ]:
            r = self.client.post("/api/providers", json={
                "name": f"格式-{fmt}", "base_url": base, "model": model,
                "api_key": "x" * 8, "provider_type": fmt,
            })
            self.assertEqual(r.status_code, 201, r.data)
            self.assertEqual(r.get_json()["provider"]["provider_type"], fmt)
        # Unknown format falls back to openai instead of erroring.
        r = self.client.post("/api/providers", json={
            "name": "未知格式", "base_url": "https://x.example.com", "model": "m",
            "api_key": "k" * 8, "provider_type": "nonsense",
        })
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.get_json()["provider"]["provider_type"], "openai")

    def test_09_ics_roundtrip(self):
        r = self.client.get("/api/ics/export")
        self.assertEqual(r.status_code, 200)
        text = r.get_data(as_text=True)
        self.assertIn("BEGIN:VCALENDAR", text)
        self.assertIn("BEGIN:VEVENT", text)
        imp = self.client.post("/api/ics/import", json={
            "text": "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:test-ics-1\r\nSUMMARY:导入的会议\r\nDTSTART;TZID=Asia/Shanghai:20261220T100000\r\nDTEND;TZID=Asia/Shanghai:20261220T110000\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
            "name": "测试导入",
        })
        self.assertEqual(imp.status_code, 200, imp.data)
        self.assertEqual(imp.get_json()["created"], 1)
        again = self.client.post("/api/ics/import", json={
            "text": "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:test-ics-1\r\nSUMMARY:导入的会议\r\nDTSTART;TZID=Asia/Shanghai:20261220T100000\r\nDTEND;TZID=Asia/Shanghai:20261220T110000\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
        })
        self.assertEqual(again.get_json()["created"], 0)
        self.assertEqual(again.get_json()["updated"], 1)

    def test_10_search(self):
        r = self.client.get("/api/search?q=项目")
        self.assertEqual(r.status_code, 200)
        data = r.get_json()
        self.assertTrue(data["events"] or data["tasks"])

    def test_11_connection_disconnect(self):
        r = self.client.post("/api/connections/conn_google/disconnect")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["connection"]["status"], "disconnected")

    def test_12_reset_requires_confirmation(self):
        self.assertEqual(self.client.post("/api/demo/reset", json={}).status_code, 400)
        self.assertEqual(self.client.post("/api/demo/reset", json={"confirm": "RESET"}).status_code, 200)

    def test_13_system_calendar_endpoint(self):
        r = self.client.get("/api/system-calendar/status")
        self.assertEqual(r.status_code, 200)
        data = r.get_json()
        self.assertIn("available", data)
        self.assertIn("sources", data)
        # On a host without EDS this must degrade with a readable error, never 500.
        if not data["available"]:
            self.assertTrue(data["error"])
        sync = self.client.post("/api/system-calendar/sync", json={})
        self.assertIn(sync.status_code, (200, 400))
        if sync.status_code == 400:
            self.assertIn("error", sync.get_json())

    def test_14_system_calendar_calendar_row(self):
        state = self.client.get("/api/state").get_json()
        ids = [c["id"] for c in state["calendars"]]
        self.assertIn("cal_system", ids)
        row = [c for c in state["calendars"] if c["id"] == "cal_system"][0]
        self.assertEqual(row["source"], "system")

    # ------------------------- guest-first account -------------------------

    def test_20_guest_can_use_everything_without_login(self):
        state = self.client.get("/api/state").get_json()
        self.assertFalse(state["signed_in"])
        self.assertIsNone(state["account"])
        self.assertEqual(state["user"]["id"], "local")
        # Core features keep working with no account.
        self.assertGreater(len(state["events"]), 0)
        self.assertEqual(self.client.post("/api/events", json={
            "title": "游客日程", "start_at": "2026-12-15T09:00", "end_at": "2026-12-15T10:00",
        }).status_code, 201)
        plan = self.client.post("/api/ai/plan", json={
            "prompt": "明天上午写周报 1 小时", "range_start": date.today().isoformat(),
            "range_end": (date.today() + timedelta(days=1)).isoformat(),
        })
        self.assertEqual(plan.status_code, 200)
        self.assertEqual(plan.get_json()["plan"]["source"], "local")

    def test_21_local_profile_without_account(self):
        r = self.client.patch("/api/profile", json={"name": "本地小王", "email": "local@example.com", "avatar_color": "#0f766e"})
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.get_json()["user"]["name"], "本地小王")
        self.assertEqual(r.get_json()["user"]["initial"], "王")
        state = self.client.get("/api/state").get_json()
        self.assertEqual(state["user"]["name"], "本地小王")
        self.assertFalse(state["signed_in"])
        self.assertEqual(self.client.patch("/api/profile", json={"name": ""}).status_code, 400)
        self.assertEqual(self.client.patch("/api/profile", json={"email": "not-an-email"}).status_code, 400)

    def test_22_official_tier_removed(self):
        # The subscription tier was removed entirely; these routes must not exist.
        self.assertEqual(self.client.get("/api/official/status").status_code, 404)
        self.assertIn(self.client.post("/api/official/invoke").status_code, (404, 405))
        state = self.client.get("/api/state").get_json()
        self.assertTrue(state["official"].get("removed"))

    def test_23_register_login_logout_flow(self):
        email = f"user{os.getpid()}@example.com"
        reg = self.client.post("/api/account/register", json={
            "email": email, "password": "s3cret-pass", "nickname": "注册用户",
        })
        self.assertEqual(reg.status_code, 201, reg.data)
        account = reg.get_json()["account"]
        self.assertNotIn("password_hash", account)
        self.assertTrue(reg.get_json()["signed_in"])

        # Same client now carries the session cookie.
        state = self.client.get("/api/state").get_json()
        self.assertTrue(state["signed_in"])
        self.assertEqual(state["user"]["name"], "注册用户")

        dup = self.client.post("/api/account/register", json={"email": email, "password": "another1"})
        self.assertEqual(dup.status_code, 400)

        out = self.client.post("/api/account/logout")
        self.assertTrue(out.get_json()["signed_in"] is False)

        bad = self.client.post("/api/account/login", json={"email": email, "password": "wrong-pass"})
        self.assertEqual(bad.status_code, 401)
        good = self.client.post("/api/account/login", json={"email": email, "password": "s3cret-pass"})
        self.assertEqual(good.status_code, 200)
        self.assertTrue(good.get_json()["signed_in"])

        prof = self.client.patch("/api/account/profile", json={"nickname": "改名了"})
        self.assertEqual(prof.status_code, 200)
        self.assertEqual(prof.get_json()["account"]["nickname"], "改名了")

    def test_24_password_validation_and_hashing(self):
        email = f"short{os.getpid()}@example.com"
        self.assertEqual(self.client.post("/api/account/register", json={"email": email, "password": "123"}).status_code, 400)
        self.assertEqual(self.client.post("/api/account/register", json={"email": "bad", "password": "123456"}).status_code, 400)
        self.client.post("/api/account/register", json={"email": email, "password": "goodpass1"})
        import auth

        row = application.get_db().execute("SELECT password_hash FROM accounts WHERE email=?", (email,)).fetchone()
        self.assertTrue(row["password_hash"].startswith("pbkdf2_sha256$"))
        self.assertNotIn("goodpass1", row["password_hash"])
        self.assertTrue(auth.verify_password("goodpass1", row["password_hash"]))
        self.assertFalse(auth.verify_password("goodpass2", row["password_hash"]))
        self.client.post("/api/account/logout")

    def test_25_account_profile_requires_login(self):
        self.assertEqual(self.client.patch("/api/account/profile", json={"nickname": "x"}).status_code, 401)

    def test_26_family_workspace_and_invite_code(self):
        # owner registers, creates a family space, gets an invite code
        owner_email = f"owner{os.getpid()}@example.com"
        self.client.post("/api/account/register", json={
            "email": owner_email, "password": "{{SECRET_k9p2wqmx}}", "nickname": "屋主",
        })
        created = self.client.post("/api/workspaces", json={"name": "我们的家", "type": "family"})
        self.assertEqual(created.status_code, 201, created.data)
        ws = created.get_json()["workspace"]
        code = ws.get("invite_code")
        self.assertTrue(code and len(code) == 6)
        self.assertEqual(ws["members"][0]["role"], "owner")

        # code is hidden from other viewers
        state = self.client.get("/api/state").get_json()
        mine = [w for w in state["workspaces"] if w["id"] == ws["id"]][0]
        self.assertIn("invite_code", mine)

        # a second user joins via the code
        c2 = application.app.test_client()
        c2.post("/api/account/register", json={
            "email": f"mate{os.getpid()}@example.com", "password": "{{SECRET_4gh7rmsj}}", "nickname": "家人",
        })
        joined = c2.post("/api/workspaces/join", json={"code": code.lower()})
        self.assertEqual(joined.status_code, 200, joined.data)
        members = joined.get_json()["workspace"]["members"]
        self.assertEqual(len(members), 2)
        self.assertEqual(members[1]["role"], "member")
        self.assertNotIn("invite_code", joined.get_json()["workspace"])

        # bad code rejected; duplicate join rejected
        self.assertEqual(c2.post("/api/workspaces/join", json={"code": "ZZZZ99"}).status_code, 400)
        self.assertEqual(c2.post("/api/workspaces/join", json={"code": code}).status_code, 400)

        # member sees the workspace in their state
        st2 = c2.get("/api/state").get_json()
        self.assertTrue(any(w["id"] == ws["id"] for w in st2["workspaces"]))

        # only the owner can rotate the code; rotation invalidates the old code
        self.assertEqual(c2.post(f"/api/workspaces/{ws['id']}/invite").status_code, 403)
        rot = self.client.post(f"/api/workspaces/{ws['id']}/invite")
        self.assertEqual(rot.status_code, 200)
        new_code = rot.get_json()["invite_code"]
        self.assertNotEqual(new_code, code)

        # owner can remove the member; member can leave on their own
        mid = members[1]["id"]
        self.assertEqual(self.client.delete(f"/api/workspaces/{ws['id']}/members/{mid}").status_code, 200)
        st2 = c2.get("/api/state").get_json()
        self.assertFalse(any(w["id"] == ws["id"] for w in st2["workspaces"]))

        # guest cannot create or join workspaces
        guest = application.app.test_client()
        self.assertEqual(guest.post("/api/workspaces", json={"name": "x"}).status_code, 400)
        self.assertIn(guest.post("/api/workspaces/join", json={"code": "AAAAAA"}).status_code, (400, 401))
        self.client.post("/api/account/logout")


if __name__ == "__main__":
    unittest.main(verbosity=2)
