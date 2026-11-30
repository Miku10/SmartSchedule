/* Event create / edit sheet. */

import { icon } from "../icons.js";
import { openSheet, readForm, busyButton, confirmDialog, field } from "../ui.js";
import { escapeHtml, fmtDateCN, fmtDuration, minutesBetween, parseDate, toast, ymd, ymdhm } from "../utils.js";
import {
  calendar as getCalendar,
  calendars,
  connections,
  createEvent,
  deleteEvent,
  deviceCalendarReady,
  duplicateEvent,
  nativeAvailable,
  updateEvent,
  workspace,
  workspaceColor,
  workspaces,
} from "../store.js";

/** Calendars that can be written to, in the given workspace. */
function writableCalendars(workspaceId) {
  const device = connections().find((c) => c.provider === "device");
  const systemConnected = device?.status === "connected";
  return calendars().filter((c) => {
    if (c.readonly) return false;
    // The phone calendar belongs to the personal workspace but is offered in
    // every workspace, exactly like a device account would be.
    if (c.id === "cal_device") return true;
    if (c.workspace_id !== workspaceId) return false;
    if (c.source === "system") return systemConnected;
    return true;
  });
}

const REMINDERS = [
  { value: "-1", label: "无提醒" },
  { value: "0", label: "准时" },
  { value: "5", label: "提前 5 分钟" },
  { value: "10", label: "提前 10 分钟" },
  { value: "15", label: "提前 15 分钟" },
  { value: "30", label: "提前 30 分钟" },
  { value: "60", label: "提前 1 小时" },
  { value: "120", label: "提前 2 小时" },
  { value: "1440", label: "提前 1 天" },
];

const RECURRENCE = [
  { value: "", label: "不重复" },
  { value: "daily", label: "每天" },
  { value: "weekly", label: "每周" },
  { value: "monthly", label: "每月" },
  { value: "yearly", label: "每年" },
];

const BUSY = [
  { value: "busy", label: "忙碌" },
  { value: "focus", label: "专注" },
  { value: "free", label: "空闲" },
  { value: "tentative", label: "暂定" },
];

const VISIBILITY = [
  { value: "default", label: "空间默认" },
  { value: "private", label: "仅自己可见" },
  { value: "attendees", label: "仅参与人可见" },
];

function defaultsFor(startISO, workspaceId) {
  const s = parseDate(startISO) || new Date();
  const end = new Date(s.getTime() + 60 * 60000);
  const ws = workspaceId || workspaces()[0]?.id;
  const list = writableCalendars(ws);
  const cal = list.find((c) => c.source === "app") || list[0];
  return {
    title: "",
    workspace_id: ws,
    calendar_id: cal?.id || "",
    start_at: ymdhm(s),
    end_at: ymdhm(end),
    all_day: false,
    location: "",
    description: "",
    reminder_minutes: "0",
    priority: "normal",
    busy_status: "busy",
    visibility: "default",
    recurrence: "",
  };
}

export function openEventEditor({ event = null, start = null, onSaved } = {}) {
  const isEdit = !!event;
  const data = event
    ? {
        ...event,
        recurrence: event.recurrence?.freq || "",
        reminder_minutes: event.reminder_minutes === null || event.reminder_minutes === undefined ? "0" : String(event.reminder_minutes),
        start_at: event.start_at.slice(0, 16),
        end_at: event.end_at.slice(0, 16),
      }
    : defaultsFor(start);

  const ws = workspace(data.workspace_id);
  const readOnly = isEdit && (data.read_only || data.source === "ics");

  const body = `
    <div class="field">
      <input class="input" name="title" placeholder="准备做什么？" value="${escapeHtml(data.title)}"
        style="font-size:17px;font-weight:650;border:0;padding:8px 2px;background:transparent" ${readOnly ? "disabled" : ""} />
    </div>
    ${readOnly ? `<div class="notice info" style="margin-bottom:12px">${icon("lock", 15)}<span>这是只读的订阅日历事件，只能查看，不能在此修改。</span></div>` : ""}
    <div class="field-row">
      <div class="field"><label>开始</label><input class="input" type="datetime-local" name="start_at" value="${escapeHtml(data.start_at)}" ${readOnly ? "disabled" : ""} /></div>
      <div class="field"><label>结束</label><input class="input" type="datetime-local" name="end_at" value="${escapeHtml(data.end_at)}" ${readOnly ? "disabled" : ""} /></div>
    </div>
    <div class="field">
      <div class="switch-row" style="padding-top:2px">
        <div class="grow"><div class="title">全天</div><div class="meta">不占用具体时段</div></div>
        <button class="switch ${data.all_day ? "on" : ""}" data-toggle="all_day" role="switch" aria-checked="${!!data.all_day}"></button>
      </div>
    </div>
    <div class="field">
      <label>场景 / 日历</label>
      <div class="chips" style="margin-bottom:8px" data-ws-chips>
        ${workspaces()
          .map(
            (w) => `<button class="chip ${w.id === data.workspace_id ? "active" : ""}" data-ws="${w.id}">
              <span class="dot" style="background:${w.id === data.workspace_id ? "#fff" : w.color}"></span>${escapeHtml(w.name)}</button>`,
          )
          .join("")}
      </div>
      <select class="select" name="calendar_id" data-cal-select>
        ${writableCalendars(data.workspace_id)
          .map((c) => `<option value="${c.id}" ${c.id === data.calendar_id ? "selected" : ""}>${escapeHtml(c.name)}</option>`)
          .join("")}
      </select>
    </div>
    <div class="field-row">
      <div class="field"><label>提醒</label>
        <select class="select" name="reminder_minutes">${REMINDERS.map((r) => `<option value="${r.value}" ${String(r.value) === String(data.reminder_minutes) ? "selected" : ""}>${r.label}</option>`).join("")}</select>
      </div>
      <div class="field"><label>重复</label>
        <select class="select" name="recurrence">${RECURRENCE.map((r) => `<option value="${r.value}" ${r.value === data.recurrence ? "selected" : ""}>${r.label}</option>`).join("")}</select>
      </div>
    </div>
    ${field({ label: "地点", name: "location", value: data.location || "", placeholder: "添加地点或会议链接" })}
    ${field({ label: "备注", name: "description", value: data.description || "", rows: 3, placeholder: "补充说明、议程或准备事项" })}
    <div class="field-row">
      <div class="field"><label>优先级</label>
        <select class="select" name="priority">
          <option value="high" ${data.priority === "high" ? "selected" : ""}>高</option>
          <option value="normal" ${data.priority === "normal" ? "selected" : ""}>中</option>
          <option value="low" ${data.priority === "low" ? "selected" : ""}>低</option>
        </select>
      </div>
      <div class="field"><label>忙闲</label>
        <select class="select" name="busy_status">${BUSY.map((b) => `<option value="${b.value}" ${b.value === data.busy_status ? "selected" : ""}>${b.label}</option>`).join("")}</select>
      </div>
    </div>
    <div class="field"><label>可见性</label>
      <select class="select" name="visibility">${VISIBILITY.map((v) => `<option value="${v.value}" ${v.value === data.visibility ? "selected" : ""}>${v.label}</option>`).join("")}</select>
    </div>
    ${isEdit ? `<div class="hr"></div>
      <div class="row" style="border:0;padding:4px 0">
        <div class="grow"><div class="title" style="font-size:13px">来源</div>
          <div class="meta">${escapeHtml(sourceLabel(data))} · 最后修改 ${escapeHtml((data.updated_at || "").replace("T", " ").slice(0, 16))}</div></div>
        ${data.read_only ? `<span class="pill">${icon("lock", 12)} 只读</span>` : `<span class="pill ok">可编辑</span>`}
      </div>` : ""}
  `;

  const foot = isEdit && !readOnly
    ? `<button class="btn ghost" data-act="more" style="flex:0 0 46px;padding:0">${icon("grip", 18)}</button>
       <button class="btn primary" data-act="save">保存</button>`
    : readOnly
      ? `<button class="btn ghost" data-act="close">关闭</button>`
      : `<button class="btn ghost" data-act="close">取消</button><button class="btn primary" data-act="save">创建日程</button>`;

  const sheet = openSheet({
    title: isEdit ? "编辑日程" : "新建日程",
    body,
    foot,
    onMount(api) {
      const root = api.el;
      const titleInput = root.querySelector('[name="title"]');
      if (!readOnly) setTimeout(() => titleInput.focus(), 180);

      const toggle = root.querySelector('[data-toggle="all_day"]');
      toggle?.addEventListener("click", () => {
        const on = !toggle.classList.contains("on");
        toggle.classList.toggle("on", on);
        toggle.setAttribute("aria-checked", String(on));
        const s = root.querySelector('[name="start_at"]');
        const e = root.querySelector('[name="end_at"]');
        if (on) {
          s.value = `${s.value.slice(0, 10)}T00:00`;
          e.value = `${e.value.slice(0, 10)}T23:59`;
          s.type = "date";
          e.type = "date";
          s.value = s.value.slice(0, 10);
          e.value = e.value.slice(0, 10);
        } else {
          s.type = "datetime-local";
          e.type = "datetime-local";
          s.value = `${s.value.slice(0, 10)}T09:00`;
          e.value = `${e.value.slice(0, 10)}T10:00`;
        }
      });
      if (data.all_day) {
        const s = root.querySelector('[name="start_at"]');
        const e = root.querySelector('[name="end_at"]');
        s.type = "date";
        e.type = "date";
        s.value = data.start_at.slice(0, 10);
        e.value = data.end_at.slice(0, 10);
      }

      root.querySelectorAll("[data-ws]").forEach((btn) => {
        btn.addEventListener("click", () => {
          root.querySelectorAll("[data-ws]").forEach((b) => b.classList.toggle("active", b === btn));
          const wid = btn.dataset.ws;
          const select = root.querySelector("[data-cal-select]");
          const options = writableCalendars(wid);
          select.innerHTML = options.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
        });
      });

      const startEl = root.querySelector('[name="start_at"]');
      const endEl = root.querySelector('[name="end_at"]');
      startEl?.addEventListener("change", () => {
        const s = parseDate(startEl.value);
        const e = parseDate(endEl.value);
        if (s && e && e <= s) {
          const dur = Math.max(30, minutesBetween(data.start_at, data.end_at) || 60);
          const next = new Date(s.getTime() + dur * 60000);
          endEl.value = endEl.type === "date" ? ymd(next) : ymdhm(next);
        }
      });

      root.querySelector('[data-act="close"]')?.addEventListener("click", () => api.close());

      root.querySelector('[data-act="more"]')?.addEventListener("click", () => {
        const onDevice = event.source === "device";
        openSheet({
          title: "更多操作",
          body: `<div class="card" style="padding:6px 14px">
            ${onDevice ? "" : `<div class="row tap" data-op="duplicate" style="cursor:pointer">${icon("copy", 18)}<div class="grow"><div class="title">复制日程</div></div>${icon("chevron", 16, "chev")}</div>`}
            ${onDevice || !event.recurrence ? "" : `<div class="row tap" data-op="delete-single" style="cursor:pointer">${icon("calendar", 18)}<div class="grow"><div class="title">仅删除本次</div><div class="meta">保留重复系列中的其他安排</div></div>${icon("chevron", 16, "chev")}</div>`}
            <div class="row tap" data-op="delete" style="cursor:pointer">${icon("trash", 18)}<div class="grow"><div class="title" style="color:#b42318">删除日程</div><div class="meta">${onDevice ? "同时从手机系统日历中删除" : ""}</div></div>${icon("chevron", 16, "chev")}</div>
          </div>`,
          onMount(sub) {
            sub.el.querySelector('[data-op="duplicate"]')?.addEventListener("click", async () => {
              sub.close();
              try {
                await duplicateEvent(event.id);
                api.close();
                toast("已创建副本", { type: "ok" });
                onSaved?.();
              } catch (err) {
                toast(err.message, { type: "err" });
              }
            });
            sub.el.querySelector('[data-op="delete"]').addEventListener("click", async () => {
              sub.close();
              const ok = await confirmDialog({ title: "删除日程", message: `确定删除「${event.title}」？此操作不可撤销。`, okText: "删除", danger: true });
              if (!ok) return;
              try {
                await deleteEvent(event.id);
                api.close();
                toast("日程已删除");
                onSaved?.();
              } catch (err) {
                toast(err.message, { type: "err" });
              }
            });
            sub.el.querySelector('[data-op="delete-single"]')?.addEventListener("click", async () => {
              if (!event.recurrence) {
                toast("这不是重复日程");
                return;
              }
              sub.close();
              try {
                await deleteEvent(event.id, "single", event.occurrence_start || event.start_at);
                api.close();
                toast("已删除本次安排", { type: "ok" });
                onSaved?.();
              } catch (err) {
                toast(err.message, { type: "err" });
              }
            });
          },
        });
      });

      root.querySelector('[data-act="save"]')?.addEventListener("click", async (ev) => {
        const btn = ev.currentTarget;
        const form = readForm(root);
        if (!form.title || !form.title.trim()) {
          toast("请填写日程标题", { type: "err" });
          titleInput.focus();
          return;
        }
        const allDay = root.querySelector('[data-toggle="all_day"]').classList.contains("on");
        const startVal = allDay ? `${form.start_at.slice(0, 10)}T00:00` : form.start_at;
        const endVal = allDay ? `${form.end_at.slice(0, 10)}T23:59` : form.end_at;
        if (parseDate(endVal) <= parseDate(startVal)) {
          toast("结束时间必须晚于开始时间", { type: "err" });
          return;
        }
        const payload = {
          title: form.title.trim(),
          start_at: startVal,
          end_at: endVal,
          all_day: allDay,
          workspace_id: root.querySelector("[data-ws].active")?.dataset.ws || data.workspace_id,
          calendar_id: form.calendar_id,
          location: form.location,
          description: form.description,
          reminder_minutes: form.reminder_minutes === "" ? 10 : Number(form.reminder_minutes),
          priority: form.priority,
          busy_status: form.busy_status,
          visibility: form.visibility,
          recurrence: form.recurrence ? { freq: form.recurrence, interval: 1 } : null,
        };
        const restore = busyButton(btn, isEdit ? "保存中" : "创建中");
        try {
          if (isEdit) {
            const res = await updateEvent(event.id, payload);
            if (res?.warning) toast(res.warning, { type: "err", duration: 5000 });
            else if (event.source === "device") toast("已更新手机日历", { type: "ok" });
            else toast("日程已更新", { type: "ok" });
          } else {
            const res = await createEvent(payload);
            if (payload.calendar_id === "cal_device") {
              toast(`已写入手机日历 · ${res.deviceCalendarName || "手机日历"}`, { type: "ok", duration: 3000 });
            } else if (res?.warning) {
              toast(res.warning, { type: "err", duration: 5000 });
            } else if (payload.calendar_id === "cal_system") {
              toast("已写入系统日历", { type: "ok" });
            } else {
              toast("日程已创建", { type: "ok" });
            }
          }
          api.close();
          onSaved?.();
        } catch (err) {
          restore();
          toast(err.message, { type: "err", duration: 5000 });
        }
      });
    },
  });
  return sheet;
}

function sourceLabel(ev) {
  if (ev.source === "ai") return "AI 安排（已确认）";
  if (ev.source === "ics") return "订阅日历";
  if (ev.source === "google") return "Google Calendar";
  if (ev.source === "outlook") return "Outlook";
  const cal = getCalendar(ev.calendar_id);
  return cal ? `APP 内日历 · ${cal.name}` : "APP 内日历";
}
