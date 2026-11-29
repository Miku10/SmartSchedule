/* Calendar view: month / week / day, filters, drag-to-reschedule. */

import { icon } from "../icons.js";
import {
  escapeHtml,
  fmtDateCN,
  fmtRange,
  fmtTime,
  addDays,
  daysInMonth,
  darken,
  lunarDate,
  minutesOfDay,
  parseDate,
  startOfMonth,
  startOfWeek,
  today,
  ymd,
  ymdhm,
} from "../utils.js";
import { eventsForDay, isVisibleEvent, settings, state, workspace, workspaceColor, workspaces, calendars, toggleFilter, updateEvent } from "../store.js";
import { layoutDay } from "../layout.js";
import { openEventEditor } from "../components/eventEditor.js";
import { openSheet } from "../ui.js";
import { toast } from "../utils.js";

const WD = ["一", "二", "三", "四", "五", "六", "日"];
const DAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"];
const HOUR_H = 46;
const WEEK_HOUR_H = 34;
const WEEK_START = 6;
const WEEK_END = 24;
const DAY_START = 0;
const DAY_END = 24;

function weekStartDay() {
  return Number(settings().week_start ?? 1);
}

function weekdayLabels() {
  const start = weekStartDay();
  return Array.from({ length: 7 }, (_, i) => DAY_LABELS[(start + i) % 7]);
}

function eventDot(ev) {
  const ws = workspace(ev.workspace_id);
  return `<i style="background:${ws.color}"></i>`;
}

export function renderCalendar() {
  const mode = state.calendar.mode;
  const cursor = state.calendar.cursor;
  const body = mode === "month" ? monthView(cursor) : mode === "week" ? weekView(cursor) : dayView(state.calendar.selected);
  return `
    <div class="hstack" style="gap:8px;margin:2px 0 10px">
      <div class="segmented" data-mode>
        <button data-mode-val="month" class="${mode === "month" ? "active" : ""}">月</button>
        <button data-mode-val="week" class="${mode === "week" ? "active" : ""}">周</button>
        <button data-mode-val="day" class="${mode === "day" ? "active" : ""}">日</button>
      </div>
      <div style="flex:1"></div>
      <button class="icon-btn" data-nav="-1" aria-label="上一页">${icon("chevronLeft", 18)}</button>
      <button class="btn sm ghost" data-today style="min-width:56px">今天</button>
      <button class="icon-btn" data-nav="1" aria-label="下一页">${icon("chevron", 18)}</button>
    </div>
    <div class="hstack" style="margin:0 2px 10px">
      <h2 style="font-size:17px;font-weight:700;letter-spacing:-0.02em">${escapeHtml(periodLabel(mode, cursor))}</h2>
      <div style="flex:1"></div>
      <button class="icon-btn ghost" data-filter aria-label="筛选">${icon("filter", 18)}</button>
    </div>
    ${filterChips()}
    <div style="margin-top:10px">${body}</div>
  `;
}

function periodLabel(mode, cursor) {
  const d = parseDate(cursor) || new Date();
  if (mode === "month") return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`;
  if (mode === "week") {
    const s = startOfWeek(d, weekStartDay());
    const e = addDays(s, 6);
    return `${s.getMonth() + 1} 月 ${s.getDate()} 日 – ${e.getMonth() + 1} 月 ${e.getDate()} 日`;
  }
  return fmtDateCN(d);
}

function filterChips() {
  const activeWs = state.filters.workspaces;
  const chips = workspaces()
    .map((w) => {
      const on = activeWs.size === 0 || activeWs.has(w.id);
      return `<button class="chip ${on ? "active" : ""}" data-fws="${w.id}">
        <span class="dot" style="background:${on ? "#fff" : w.color}"></span>${escapeHtml(w.name)}</button>`;
    })
    .join("");
  const calChips = calendars()
    .filter((c) => c.source !== "app")
    .map((c) => `<button class="chip ${state.filters.calendars.has(c.id) ? "active" : ""}" data-fcal="${c.id}">
      <span class="dot" style="background:${state.filters.calendars.has(c.id) ? "#fff" : c.color}"></span>${escapeHtml(c.name)}</button>`)
    .join("");
  return `<div class="chips">${chips}${calChips}</div>`;
}

function monthView(cursor) {
  const base = parseDate(cursor) || new Date();
  const first = startOfMonth(base);
  const lead = (first.getDay() - weekStartDay() + 7) % 7;
  const start = addDays(first, -lead);
  const total = daysInMonth(base.getFullYear(), base.getMonth());
  const cells = [];
  const rows = Math.ceil((lead + total) / 7);
  const sel = state.calendar.selected;
  for (let i = 0; i < rows * 7; i += 1) {
    const d = addDays(start, i);
    const key = ymd(d);
    const inMonth = d.getMonth() === base.getMonth();
    const evs = eventsForDay(key).slice(0, 4);
    const isToday = key === today();
    const lunar = lunarDate(d);
    cells.push(`<button class="day-cell ${inMonth ? "" : "out"} ${isToday ? "today" : ""} ${key === sel ? "selected" : ""}" data-day="${key}">
      <span class="num">${d.getDate()}</span>
      <span style="font-size:10.5px;color:${inMonth ? "var(--muted)" : "#4d5a70"};line-height:1.1">${escapeHtml(lunar.term || lunar.short)}</span>
      <span class="dots">${evs.map((e) => eventDot(e)).join("")}</span>
    </button>`);
  }
  const selEvents = eventsForDay(sel);
  return `
    <div class="card" style="padding:12px 10px">
      <div class="month-grid">
        ${weekdayLabels().map((w) => `<div class="wd">${w}</div>`).join("")}
        ${cells.join("")}
      </div>
    </div>
    <div class="section">
      <div class="section-head"><h2>${escapeHtml(fmtDateCN(sel))}</h2><span class="count">${selEvents.length} 项</span>
        <button class="more" data-add-day="${sel}">新建</button></div>
      ${selEvents.length ? selEvents.map(dayRow).join("") : `<div class="card center muted" style="padding:22px;font-size:13px">这一天还没有安排</div>`}
    </div>
  `;
}

function dayRow(ev) {
  const ws = workspace(ev.workspace_id);
  return `<button class="row tap" data-event="${ev.id}" data-instance="${ev.occurrence_start || ev.start_at}" style="width:100%;text-align:left">
    <span style="width:4px;height:34px;border-radius:4px;background:${ws.color};flex:none"></span>
    <div class="grow">
      <div class="title">${escapeHtml(ev.title)}${ev.source === "ai" ? ` <span class="pill warn" style="font-size:10px">AI</span>` : ""}</div>
      <div class="meta">${escapeHtml(fmtRange(ev.start_at, ev.end_at, ev.all_day))} · ${escapeHtml(ws.name)}${ev.location ? ` · ${escapeHtml(ev.location)}` : ""}</div>
    </div>
    ${icon("chevron", 16, "chev")}
  </button>`;
}

function weekView(cursor) {
  const s = startOfWeek(parseDate(cursor) || new Date(), weekStartDay());
  const days = Array.from({ length: 7 }, (_, i) => addDays(s, i));
  const height = (WEEK_END - WEEK_START) * WEEK_HOUR_H;
  const hours = [];
  const gridLines = [];
  for (let h = WEEK_START; h <= WEEK_END; h += 2) {
    const top = (h - WEEK_START) * WEEK_HOUR_H;
    hours.push(`<div style="position:absolute;left:0;width:30px;text-align:right;top:${top}px;font-size:10.5px;color:#4d5a70;transform:translateY(-6px)">${String(h % 24).padStart(2, "0")}</div>`);
    if (h < WEEK_END) gridLines.push(`<div style="position:absolute;left:32px;right:0;top:${top}px;height:1px;background:#eef1f7"></div>`);
  }
  const cols = days
    .map((d) => {
      const key = ymd(d);
      const evs = eventsForDay(key);
      const timed = evs.filter((e) => !e.all_day);
      const allday = evs.filter((e) => e.all_day);
      const blocks = timed
        .map((ev) => {
          const start = minutesOfDay(ev.start_at);
          const end = Math.max(start + 25, minutesOfDay(ev.end_at));
          const top = ((start - WEEK_START * 60) / 60) * WEEK_HOUR_H;
          const h = Math.max(26, ((end - start) / 60) * WEEK_HOUR_H - 1);
          const ws = workspace(ev.workspace_id);
          return `<button class="week-ev ws-${ws.type} ${ev.source === "ai" ? "is-ai" : ""}" style="top:${top}px;height:${h}px" data-event="${ev.id}" data-instance="${ev.occurrence_start || ev.start_at}">${escapeHtml(ev.title)}</button>`;
        })
        .join("");
      const alldayHtml = allday
        .map((ev) => `<div class="week-ev" style="position:static;margin:0 0 1px;background:var(--warn)" data-event="${ev.id}" data-instance="${ev.occurrence_start || ev.start_at}">${escapeHtml(ev.title)}</div>`)
        .join("");
      return `<div class="week-col" style="height:${height}px" data-day-col="${key}" data-pph="${WEEK_HOUR_H}">
        ${alldayHtml}
        ${blocks}
      </div>`;
    })
    .join("");
  return `
    <div class="card" style="padding:10px 8px 14px">
      <div style="display:grid;grid-template-columns:32px repeat(7,minmax(0,1fr));">
        <div></div>
        ${days.map((d) => `<button class="week-head" data-week-day="${ymd(d)}" style="border:0;background:transparent;padding:2px 0 6px">
          <span style="font-size:10.5px">${weekdayLabels()[(d.getDay() - weekStartDay() + 7) % 7]}</span>
          <b style="font-size:13px;${ymd(d) === today() ? "color:var(--brand)" : ""}">${d.getDate()}</b></button>`).join("")}
      </div>
      <div style="position:relative;margin-top:2px">
        ${hours.join("")}${gridLines.join("")}
        <div class="week-grid" style="position:absolute;inset:0;left:0">
          <div></div>
          ${cols}
        </div>
      </div>
    </div>
    <p class="tiny muted center" style="margin-top:8px">点击空白列可新建日程 · 长按事件可拖动调整</p>
  `;
}

function dayView(dayKey) {
  const evs = eventsForDay(dayKey);
  const height = (DAY_END - DAY_START) * HOUR_H;
  const now = new Date();
  const nowMin = minutesOfDay(now);
  const hours = [];
  for (let h = DAY_START; h <= DAY_END; h += 1) {
    hours.push(`<div style="position:absolute;left:0;width:40px;text-align:right;top:${(h - DAY_START) * HOUR_H}px;font-size:10.5px;color:#4d5a70;transform:translateY(-7px)">${String(h).padStart(2, "0")}:00</div>`);
    if (h < DAY_END) hours.push(`<div style="position:absolute;left:48px;right:0;top:${(h - DAY_START) * HOUR_H}px;height:1px;background:#eef1f7"></div>`);
  }
  const grid = layoutDay(evs, { hourStart: DAY_START, hourEnd: DAY_END, hourHeight: HOUR_H });
  const blocks = grid.items
    .map(({ ev, top, height: h, left, width }) => {
      const ws = workspace(ev.workspace_id);
      const cls = [`ws-${ws.type}`, ev.source === "ai" ? "is-ai" : "", ev.source === "system" ? "is-system" : "", h <= 28 ? "mini" : h < 54 ? "compact" : ""].join(" ");
      const leftPct = (left / 100).toFixed(4);
      const widthPct = (width / 100).toFixed(4);
      return `<button class="ev-block ${cls}" style="top:${top}px;height:${h}px;right:auto;left:calc(52px + (100% - 56px) * ${leftPct});width:calc((100% - 56px) * ${widthPct} - 3px)"
        data-event="${ev.id}" data-instance="${ev.occurrence_start || ev.start_at}">
        <div class="ev-time">${fmtRange(ev.start_at, ev.end_at, ev.all_day)}</div>
        <div class="ev-title">${escapeHtml(ev.title)}</div>
        ${h >= 78 && ev.location ? `<div class="ev-meta">${escapeHtml(ev.location)}</div>` : ""}
      </button>`;
    })
    .join("");
  return `<div class="card" style="padding:12px 12px 12px 6px">
    <div style="position:relative;height:${Math.max(height, grid.contentHeight)}px" data-pph="${HOUR_H}">
      ${hours.join("")}
      ${dayKey === today() ? `<div class="timeline-now" style="left:44px;top:${((nowMin - DAY_START * 60) / 60) * HOUR_H}px"></div>` : ""}
      ${blocks}
    </div>
  </div>`;
}

export function bindCalendar(root) {
  root.querySelectorAll("[data-mode-val]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.calendar.mode = btn.dataset.modeVal;
      window.__rerender();
    });
  });
  root.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dir = Number(btn.dataset.nav);
      const d = parseDate(state.calendar.cursor) || new Date();
      if (state.calendar.mode === "month") d.setMonth(d.getMonth() + dir);
      else if (state.calendar.mode === "week") d.setDate(d.getDate() + dir * 7);
      else d.setDate(d.getDate() + dir);
      state.calendar.cursor = ymd(d);
      state.calendar.selected = ymd(d);
      window.__rerender();
    });
  });
  root.querySelector("[data-today]")?.addEventListener("click", () => {
    state.calendar.cursor = today();
    state.calendar.selected = today();
    window.__rerender();
  });
  root.querySelector("[data-filter]")?.addEventListener("click", openFilterSheet);
  root.querySelectorAll("[data-fws]").forEach((btn) => {
    btn.addEventListener("click", () => {
      toggleFilter("workspaces", btn.dataset.fws);
      window.__rerender();
    });
  });
  root.querySelectorAll("[data-fcal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      toggleFilter("calendars", btn.dataset.fcal);
      window.__rerender();
    });
  });
  root.querySelectorAll("[data-day]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.calendar.selected = btn.dataset.day;
      state.calendar.cursor = btn.dataset.day;
      window.__rerender();
    });
  });
  root.querySelectorAll("[data-add-day]").forEach((btn) => {
    btn.addEventListener("click", () => openEventEditor({ start: `${btn.dataset.addDay}T09:00` }));
  });
  root.querySelectorAll("[data-event]").forEach((el) => {
    el.addEventListener("click", () => {
      if (el.dataset.suppressClick === "1") return;
      const ev = window.__state.events.find((e) => e.id === el.dataset.event);
      if (ev) openEventEditor({ event: ev });
    });
  });
  // Click empty space in day/week grid -> create at that hour.
  root.querySelectorAll("[data-day-col]").forEach((col) => {
    col.addEventListener("click", (e) => {
      if (e.target !== col) return;
      const rect = col.getBoundingClientRect();
      const y = e.clientY - rect.top;
      const hour = Math.max(WEEK_START, Math.min(WEEK_END - 1, WEEK_START + Math.floor(y / WEEK_HOUR_H)));
      openEventEditor({ start: `${col.dataset.dayCol}T${String(hour).padStart(2, "0")}:00` });
    });
  });
  root.querySelectorAll("[data-week-day]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.calendar.selected = btn.dataset.weekDay;
      state.calendar.cursor = btn.dataset.weekDay;
      state.calendar.mode = "day";
      window.__rerender();
    });
  });
  enableDrag(root);
}

function openFilterSheet() {
  const body = `
    <div class="card" style="padding:8px 14px">
      ${workspaces()
        .map(
          (w) => `<div class="switch-row">
            <span class="avatar" style="background:${darken(w.color, 0.3)};width:28px;height:28px;font-size:12px">${escapeHtml(w.name.slice(0, 1))}</span>
            <div class="grow"><div class="title">${escapeHtml(w.name)}空间</div><div class="meta">${w.members?.length || 0} 位成员</div></div>
            <button class="switch ${state.filters.workspaces.size === 0 || state.filters.workspaces.has(w.id) ? "on" : ""}" data-fw="${w.id}"></button>
          </div>`,
        )
        .join("")}
    </div>
    <div class="section"><div class="section-head"><h2>日历来源</h2></div>
      <div class="card" style="padding:8px 14px">
        ${calendars()
          .map(
            (c) => `<div class="switch-row">
              <span style="width:10px;height:10px;border-radius:3px;background:${c.color}"></span>
              <div class="grow"><div class="title">${escapeHtml(c.name)}</div><div class="meta">${c.source === "app" ? "APP 内日历" : c.source === "ics" ? "订阅日历（只读）" : escapeHtml(c.source)}</div></div>
              <button class="switch ${c.visible ? "on" : ""}" data-fc="${c.id}"></button>
            </div>`,
          )
          .join("")}
      </div>
    </div>
  `;
  openSheet({
    title: "筛选与显示",
    body,
    foot: `<button class="btn ghost" data-reset>清除筛选</button><button class="btn primary" data-close>完成</button>`,
    onMount(api) {
      api.el.querySelectorAll("[data-fw]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const on = !btn.classList.contains("on");
          btn.classList.toggle("on", on);
          const id = btn.dataset.fw;
          const set = state.filters.workspaces;
          if (set.size === 0) workspaces().forEach((w) => set.add(w.id));
          if (on) set.add(id);
          else set.delete(id);
          if (set.size === workspaces().length) set.clear();
        });
      });
      api.el.querySelectorAll("[data-fc]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const on = !btn.classList.contains("on");
          btn.classList.toggle("on", on);
          const cal = calendars().find((c) => c.id === btn.dataset.fc);
          if (cal) {
            cal.visible = on ? 1 : 0;
            fetch(`/api/state`); // visibility is local-only for now
          }
        });
      });
      api.el.querySelector("[data-reset]").addEventListener("click", () => {
        state.filters.workspaces.clear();
        state.filters.calendars.clear();
        api.close();
        window.__rerender();
      });
      api.el.querySelector("[data-close]").addEventListener("click", () => {
        api.close();
        window.__rerender();
      });
    },
  });
}

function enableDrag(root) {
  root.querySelectorAll("[data-event]").forEach((el) => {
    let timer = null;
    let dragging = false;
    let startY = 0;
    let startX = 0;
    let originTop = 0;
    let pph = HOUR_H;
    const ev = () => window.__state.events.find((e) => e.id === el.dataset.event);
    const down = (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      startY = e.clientY;
      startX = e.clientX;
      originTop = parseFloat(el.style.top || "0");
      pph = Number(el.closest("[data-pph]")?.dataset.pph || HOUR_H);
      timer = setTimeout(() => {
        dragging = true;
        el.classList.add("dragging");
        el.setPointerCapture?.(e.pointerId);
      }, 260);
    };
    const move = (e) => {
      if (!dragging) {
        if (Math.abs(e.clientY - startY) > 8 || Math.abs(e.clientX - startX) > 8) clearTimeout(timer);
        return;
      }
      const dy = e.clientY - startY;
      const snap = pph / 4;
      el.style.top = `${Math.round((originTop + dy) / snap) * snap}px`;
      e.preventDefault();
    };
    const up = async () => {
      clearTimeout(timer);
      if (!dragging) return;
      dragging = false;
      el.classList.remove("dragging");
      el.dataset.suppressClick = "1";
      setTimeout(() => { delete el.dataset.suppressClick; }, 400);
      const target = ev();
      if (!target) return;
      if (target.read_only) {
        toast("只读事件不能拖动");
        window.__rerender();
        return;
      }
      const deltaPx = parseFloat(el.style.top || "0") - originTop;
      const deltaMin = Math.round((deltaPx / pph) * 60 / 15) * 15;
      if (!deltaMin) {
        window.__rerender();
        return;
      }
      const start = parseDate(target.start_at);
      const end = parseDate(target.end_at);
      const newStart = new Date(start.getTime() + deltaMin * 60000);
      const newEnd = new Date(end.getTime() + deltaMin * 60000);
      try {
        await updateEvent(target.id, { start_at: ymdhm(newStart), end_at: ymdhm(newEnd) });
        toast(`已移至 ${fmtTime(newStart)}`, {
          type: "ok",
          action: "撤销",
          onAction: async () => {
            await updateEvent(target.id, { start_at: target.start_at, end_at: target.end_at });
            window.__rerender();
          },
        });
      } catch (err) {
        toast(err.message, { type: "err" });
      }
      window.__rerender();
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("contextmenu", (e) => e.preventDefault());
  });
}
