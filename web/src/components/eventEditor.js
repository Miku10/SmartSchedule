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
  { value: "-1", label: "æ— æé†’" },
  { value: "0", label: "å‡†æ—¶" },
  { value: "5", label: "æå‰ 5 åˆ†é’Ÿ" },
  { value: "10", label: "æå‰ 10 åˆ†é’Ÿ" },
  { value: "15", label: "æå‰ 15 åˆ†é’Ÿ" },
  { value: "30", label: "æå‰ 30 åˆ†é’Ÿ" },
  { value: "60", label: "æå‰ 1 å°æ—¶" },
  { value: "120", label: "æå‰ 2 å°æ—¶" },
  { value: "1440", label: "æå‰ 1 å¤©" },
];

const RECURRENCE = [
  { value: "", label: "ä¸é‡å¤" },
  { value: "daily", label: "æ¯å¤©" },
  { value: "weekly", label: "æ¯å‘¨" },
  { value: "monthly", label: "æ¯æœˆ" },
  { value: "yearly", label: "æ¯å¹´" },
];

const BUSY = [
  { value: "busy", label: "å¿™ç¢Œ" },
  { value: "focus", label: "ä¸“æ³¨" },
  { value: "free", label: "ç©ºé—²" },
  { value: "tentative", label: "æš‚å®š" },
];

const VISIBILITY = [
  { value: "default", label: "ç©ºé—´é»˜è®¤" },
  { value: "private", label: "ä»…è‡ªå·±å¯è§" },
  { value: "attendees", label: "ä»…å‚ä¸Žäººå¯è§" },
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
      <input class="input" name="title" placeholder="å‡†å¤‡åšä»€ä¹ˆï¼Ÿ" value="${escapeHtml(data.title)}"
        style="font-size:17px;font-weight:650;border:0;padding:8px 2px;background:transparent" ${readOnly ? "disabled" : ""} />
    </div>
    ${readOnly ? `<div class="notice info" style="margin-bottom:12px">${icon("lock", 15)}<span>è¿™æ˜¯åªè¯»çš„è®¢é˜…æ—¥åŽ†äº‹ä»¶ï¼Œåªèƒ½æŸ¥çœ‹ï¼Œä¸èƒ½åœ¨æ­¤ä¿®æ”¹ã€‚</span></div>` : ""}
    <div class="field-row">
      <div class="field"><label>å¼€å§‹</label><input class="input" type="datetime-local" name="start_at" value="${escapeHtml(data.start_at)}" ${readOnly ? "disabled" : ""} /></div>
      <div class="field"><label>ç»“æŸ</label><input class="input" type="datetime-local" name="end_at" value="${escapeHtml(data.end_at)}" ${readOnly ? "disabled" : ""} /></div>
    </div>
    <div class="field">
      <div class="switch-row" style="padding-top:2px">
        <div class="grow"><div class="title">å…¨å¤©</div><div class="meta">ä¸å ç”¨å…·ä½“æ—¶æ®µ</div></div>
        <button class="switch ${data.all_day ? "on" : ""}" data-toggle="all_day" role="switch" aria-checked="${!!data.all_day}"></button>
      </div>
    </div>
    <div class="field">
      <label>åœºæ™¯ / æ—¥åŽ†</label>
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
      <div class="field"><label>æé†’</label>
        <select class="select" name="reminder_minutes">${REMINDERS.map((r) => `<option value="${r.value}" ${String(r.value) === String(data.reminder_minutes) ? "selected" : ""}>${r.label}</option>`).join("")}</select>
      </div>
      <div class="field"><label>é‡å¤</label>
        <select class="select" name="recurrence">${RECURRENCE.map((r) => `<option value="${r.value}" ${r.value === data.recurrence ? "selected" : ""}>${r.label}</option>`).join("")}</select>
      </div>
    </div>
    ${field({ label: "åœ°ç‚¹", name: "location", value: data.location || "", placeholder: "æ·»åŠ åœ°ç‚¹æˆ–ä¼šè®®é“¾æŽ¥" })}
    ${field({ label: "å¤‡æ³¨", name: "description", value: data.description || "", rows: 3, placeholder: "è¡¥å……è¯´æ˜Žã€è®®ç¨‹æˆ–å‡†å¤‡äº‹é¡¹" })}
    <div class="field-row">
      <div class="field"><label>ä¼˜å…ˆçº§</label>
        <select class="select" name="priority">
          <option value="high" ${data.priority === "high" ? "selected" : ""}>é«˜</option>
          <option value="normal" ${data.priority === "normal" ? "selected" : ""}>ä¸­</option>
          <option value="low" ${data.priority === "low" ? "selected" : ""}>ä½Ž</option>
        </select>
      </div>
      <div class="field"><label>å¿™é—²</label>
        <select class="select" name="busy_status">${BUSY.map((b) => `<option value="${b.value}" ${b.value === data.busy_status ? "selected" : ""}>${b.label}</option>`).join("")}</select>
      </div>
    </div>
    <div class="field"><label>å¯è§æ€§</label>
      <select class="select" name="visibility">${VISIBILITY.map((v) => `<option value="${v.value}" ${v.value === data.visibility ? "selected" : ""}>${v.label}</option>`).join("")}</select>
    </div>
    ${isEdit ? `<div class="hr"></div>
      <div class="row" style="border:0;padding:4px 0">
        <div class="grow"><div class="title" style="font-size:13px">æ¥æº</div>
          <div class="meta">${escapeHtml(sourceLabel(data))} Â· æœ€åŽä¿®æ”¹ ${escapeHtml((data.updated_at || "").replace("T", " ").slice(0, 16))}</div></div>
        ${data.read_only ? `<span class="pill">${icon("lock", 12)} åªè¯»</span>` : `<span class="pill ok">å¯ç¼–è¾‘</span>`}
      </div>` : ""}
  `;

  const foot = isEdit && !readOnly
    ? `<button class="btn ghost" data-act="more" style="flex:0 0 46px;padding:0">${icon("grip", 18)}</button>
       <button class="btn primary" data-act="save">ä¿å­˜</button>`
    : readOnly
      ? `<button class="btn ghost" data-act="close">å…³é—­</button>`
      : `<button class="btn ghost" data-act="close">å–æ¶ˆ</button><button class="btn primary" data-act="save">åˆ›å»ºæ—¥ç¨‹</button>`;

  const sheet = openSheet({
    title: isEdit ? "ç¼–è¾‘æ—¥ç¨‹" : "æ–°å»ºæ—¥ç¨‹",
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
          title: "æ›´å¤šæ“ä½œ",
          body: `<div class="card" style="padding:6px 14px">
            ${onDevice ? "" : `<div class="row tap" data-op="duplicate" style="cursor:pointer">${icon("copy", 18)}<div class="grow"><div class="title">å¤åˆ¶æ—¥ç¨‹</div></div>${icon("chevron", 16, "chev")}</div>`}
            ${onDevice || !event.recurrence ? "" : `<div class="row tap" data-op="delete-single" style="cursor:pointer">${icon("calendar", 18)}<div class="grow"><div class="title">ä»…åˆ é™¤æœ¬æ¬¡</div><div class="meta">ä¿ç•™é‡å¤ç³»åˆ—ä¸­çš„å…¶ä»–å®‰æŽ’</div></div>${icon("chevron", 16, "chev")}</div>`}
            <div class="row tap" data-op="delete" style="cursor:pointer">${icon("trash", 18)}<div class="grow"><div class="title" style="color:#b42318">åˆ é™¤æ—¥ç¨‹</div><div class="meta">${onDevice ? "åŒæ—¶ä»Žæ‰‹æœºç³»ç»Ÿæ—¥åŽ†ä¸­åˆ é™¤" : ""}</div></div>${icon("chevron", 16, "chev")}</div>
          </div>`,
          onMount(sub) {
            sub.el.querySelector('[data-op="duplicate"]')?.addEventListener("click", async () => {
              sub.close();
              try {
                await duplicateEvent(event.id);
                api.close();
                toast("å·²åˆ›å»ºå‰¯æœ¬", { type: "ok" });
                onSaved?.();
              } catch (err) {
                toast(err.message, { type: "err" });
              }
            });
            sub.el.querySelector('[data-op="delete"]').addEventListener("click", async () => {
              sub.close();
              const ok = await confirmDialog({ title: "åˆ é™¤æ—¥ç¨‹", message: `ç¡®å®šåˆ é™¤ã€Œ${event.title}ã€ï¼Ÿæ­¤æ“ä½œä¸å¯æ’¤é”€ã€‚`, okText: "åˆ é™¤", danger: true });
              if (!ok) return;
              try {
                await deleteEvent(event.id);
                api.close();
                toast("æ—¥ç¨‹å·²åˆ é™¤");
                onSaved?.();
              } catch (err) {
                toast(err.message, { type: "err" });
              }
            });
            sub.el.querySelector('[data-op="delete-single"]')?.addEventListener("click", async () => {
              if (!event.recurrence) {
                toast("è¿™ä¸æ˜¯é‡å¤æ—¥ç¨‹");
                return;
              }
              sub.close();
              try {
                await deleteEvent(event.id, "single", event.occurrence_start || event.start_at);
                api.close();
                toast("å·²åˆ é™¤æœ¬æ¬¡å®‰æŽ’", { type: "ok" });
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
          toast("è¯·å¡«å†™æ—¥ç¨‹æ ‡é¢˜", { type: "err" });
          titleInput.focus();
          return;
        }
        const allDay = root.querySelector('[data-toggle="all_day"]').classList.contains("on");
        const startVal = allDay ? `${form.start_at.slice(0, 10)}T00:00` : form.start_at;
        const endVal = allDay ? `${form.end_at.slice(0, 10)}T23:59` : form.end_at;
        if (parseDate(endVal) <= parseDate(startVal)) {
          toast("ç»“æŸæ—¶é—´å¿…é¡»æ™šäºŽå¼€å§‹æ—¶é—´", { type: "err" });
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
        const restore = busyButton(btn, isEdit ? "ä¿å­˜ä¸­" : "åˆ›å»ºä¸­");
        try {
          if (isEdit) {
            const res = await updateEvent(event.id, payload);
            if (res?.warning) toast(res.warning, { type: "err", duration: 5000 });
            else if (event.source === "device") toast("å·²æ›´æ–°æ‰‹æœºæ—¥åŽ†", { type: "ok" });
            else toast("æ—¥ç¨‹å·²æ›´æ–°", { type: "ok" });
          } else {
            const res = await createEvent(payload);
            if (payload.calendar_id === "cal_device") {
              const name = res.deviceCalendarName || "æ‰‹æœºæ—¥åŽ†";
              toast(`å·²å†™å…¥æ‰‹æœºæ—¥åŽ† Â· ${name}`, { type: "ok", duration: 3000 });
            } else if (payload.calendar_id === "cal_system") {
              toast("å·²å†™å…¥ç³»ç»Ÿæ—¥åŽ†", { type: "ok" });
            } else {
              toast("æ—¥ç¨‹å·²åˆ›å»º", { type: "ok" });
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
  if (ev.source === "ai") return "AI å®‰æŽ’ï¼ˆå·²ç¡®è®¤ï¼‰";
  if (ev.source === "ics") return "è®¢é˜…æ—¥åŽ†";
  if (ev.source === "google") return "Google Calendar";
  if (ev.source === "outlook") return "Outlook";
  const cal = getCalendar(ev.calendar_id);
  return cal ? `APP å†…æ—¥åŽ† Â· ${cal.name}` : "APP å†…æ—¥åŽ†";
}
