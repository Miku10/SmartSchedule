/* Today view: greeting hero, timeline, unscheduled tasks, overdue. */

import { icon } from "../icons.js";
import { escapeHtml, fmtDateCN, fmtDuration, fmtTime, greeting, lunarDate, minutesBetween, minutesOfDay, parseDate, today, ymd, relativeDay } from "../utils.js";
import { layoutDay } from "../layout.js";
import {
  events,
  eventsForDay,
  isVisibleEvent,
  openTasks,
  settings,
  tasksDueOn,
  unreadCount,
  workspace,
  workspaceColor,
  workspaces,
} from "../store.js";
import { openEventEditor } from "../components/eventEditor.js";
import { openTaskEditor, openQuickAdd } from "../components/taskEditor.js";
import { completeTask } from "../store.js";
import { toast } from "../utils.js";
import { openNotifications } from "./profile.js";

const HOUR_START = 6;
const HOUR_END = 24;
const HOUR_H = 62;

export function renderToday() {
  const now = new Date();
  const dayKey = today();
  const s = settings();
  const instances = eventsForDay(dayKey);
  const timed = instances.filter((e) => !e.all_day);
  const allDay = instances.filter((e) => e.all_day);
  const stats = window.__state?.stats || {};
  const due = tasksDueOn(dayKey).filter((t) => t.status !== "done");
  const overdue = openTasks().filter((t) => t.due_at && t.due_at.slice(0, 10) < dayKey);
  const unscheduled = openTasks().filter(
    (t) => !t.scheduled_start && (!t.due_at || t.due_at.slice(0, 10) > dayKey),
  );
  const lunar = lunarDate(now);
  const nowMin = minutesOfDay(now);
  const showNow = nowMin >= HOUR_START * 60 && nowMin <= HOUR_END * 60;
  const nowOffset = ((nowMin - HOUR_START * 60) / 60) * HOUR_H;

  const grid = layoutDay(timed, { hourStart: HOUR_START, hourEnd: HOUR_END, hourHeight: HOUR_H });
  const blocks = grid.items;
  const height = grid.contentHeight;

  const hours = [];
  for (let h = HOUR_START; h <= HOUR_END; h += 1) {
    const y = (h - HOUR_START) * HOUR_H;
    hours.push(`<div class="timeline-hour" style="top:${y}px">${String(h % 24).padStart(2, "0")}:00</div>`);
    if (h < HOUR_END) hours.push(`<div class="timeline-line" style="top:${y}px"></div>`);
  }

  const evHtml = blocks
    .map(({ ev, top, height: h, left, width }) => {
      const ws = workspace(ev.workspace_id);
      const cls = [
        `ws-${ws.type}`,
        ev.source === "ai" ? "is-ai" : "",
        ev.source === "system" ? "is-system" : "",
        ev.source === "device" ? "is-device" : "",
        h <= 28 ? "mini" : h < 54 ? "compact" : "",
      ].join(" ");
      const leftPct = (left / 100).toFixed(4);
      const widthPct = (width / 100).toFixed(4);
      return `<button class="ev-block ${cls}" data-event="${ev.id}" data-instance="${ev.occurrence_start || ev.start_at}"
        style="top:${top}px;height:${h}px;right:auto;left:calc(56px + (100% - 60px) * ${leftPct});width:calc((100% - 60px) * ${widthPct} - 3px)">
        <div class="ev-time">${fmtTime(ev.start_at)} – ${fmtTime(ev.end_at)}${ev.source === "ai" ? " · AI" : ""}${ev.source === "device" ? " · 手机日历" : ""}</div>
        <div class="ev-title">${escapeHtml(ev.title)}</div>
        ${h >= 78 && ev.location ? `<div class="ev-meta">${icon("pin", 10)} ${escapeHtml(ev.location)}</div>` : ""}
      </button>`;
    })
    .join("");

  const allDayHtml = allDay.length
    ? `<div class="wrap" style="margin-bottom:10px">${allDay
        .map((ev) => `<button class="pill info" data-event="${ev.id}" style="padding:5px 10px;font-size:12px">${icon("sun", 12)} ${escapeHtml(ev.title)}${ev.source === "device" ? " · 手机日历" : ""}</button>`)
        .join("")}</div>`
    : "";

  const nextUp = timed.find((e) => minutesOfDay(e.start_at) >= nowMin);

  return `
    <div class="hero">
      <div class="hero-top">
        <div>
          <div class="hero-date">${fmtDateCN(now)} · 农历${escapeHtml(lunar.label)}${lunar.term ? ` · ${lunar.term}` : ""}</div>
          <div class="hero-greet">${greeting()}，${escapeHtml(window.__state?.user?.name?.slice(-2) || "朋友")}</div>
          <div class="hero-meta">${nextUp ? `接下来：${fmtTime(nextUp.start_at)} ${escapeHtml(nextUp.title)}` : "今天没有更多固定日程"}</div>
        </div>
        <div class="hero-ring">
          <div class="ring" style="--p:${stats.completion_rate ?? 0}"><span>${stats.completion_rate ?? 0}%</span></div>
          <div class="ring-label">今日完成</div>
        </div>
      </div>
      <div class="hero-stats">
        <div class="hero-stat"><b>${stats.today_events ?? instances.length}</b><span>今日日程</span></div>
        <div class="hero-stat"><b>${stats.due_today ?? due.length}</b><span>待办到期</span></div>
        <div class="hero-stat"><b>${fmtDuration(stats.focus_minutes_today || 0).replace(" ", "")}</b><span>专注时间</span></div>
      </div>
    </div>

    <div class="section">
      <div class="section-head">
        <h2>今日时间线</h2>
        <span class="count">${instances.length} 项</span>
        <button class="more" data-act="ai-today">让 AI 安排今天</button>
      </div>
      ${allDayHtml}
      <div class="card" style="padding:14px 14px 14px 8px">
        <div class="timeline" style="height:${height}px">
          ${hours.join("")}
          ${showNow ? `<div class="timeline-now" style="top:${nowOffset}px"><span class="timeline-now-label">现在 ${fmtTime(now)}</span></div>` : ""}
          ${evHtml}
          ${blocks.length === 0 ? `<div style="position:absolute;top:40px;left:56px;right:8px" class="empty">${icon("sun", 22)}<p style="margin-top:6px">今天还没有日程<br/>留白也是一种安排</p></div>` : ""}
        </div>
      </div>
    </div>

    ${
      due.length
        ? `<div class="section">
            <div class="section-head"><h2>今天到期</h2><span class="count">${due.length}</span>
              <button class="more" data-act="go-tasks">全部待办</button></div>
            ${due.map(taskCard).join("")}
          </div>`
        : ""
    }

    ${
      overdue.length
        ? `<div class="section">
            <div class="section-head"><h2>已逾期</h2><span class="count">${overdue.length}</span></div>
            ${overdue.slice(0, 4).map(taskCard).join("")}
          </div>`
        : ""
    }

    ${
      unscheduled.length
        ? `<div class="section">
            <div class="section-head"><h2>待安排</h2><span class="count">${unscheduled.length}</span>
              <button class="more" data-act="ai-unscheduled">交给 AI</button></div>
            ${unscheduled
              .slice(0, 5)
              .map(
                (t) => `<div class="task-row" data-task="${t.id}">
                  <button class="check" data-complete="${t.id}" aria-label="完成">${icon("check", 13)}</button>
                  <div class="body">
                    <div class="t">${escapeHtml(t.title)}</div>
                    <div class="m">${workspace(t.workspace_id).name} · 预计 ${fmtDuration(t.estimated_minutes)}${t.due_at ? ` · 截止 ${relativeDay(t.due_at)}` : ""}</div>
                  </div>
                  <button class="icon-btn ghost" data-plan-task="${t.id}" aria-label="安排">${icon("sparkles", 17)}</button>
                </div>`,
              )
              .join("")}
          </div>`
        : ""
    }

    <div class="section">
      <div class="section-head"><h2>本周概览</h2></div>
      <div class="card">
        <div class="summary-strip" style="margin:0">
          <div class="cell" style="box-shadow:none;background:var(--surface-2)"><b>${stats.week_completed ?? 0}</b><span>本周完成待办</span></div>
          <div class="cell" style="box-shadow:none;background:var(--surface-2)"><b>${fmtDuration(stats.focus_minutes_week || 0).replace(" ", "")}</b><span>本周专注</span></div>
          <div class="cell" style="box-shadow:none;background:var(--surface-2)"><b>${stats.streak_days ?? 0} 天</b><span>连续完成</span></div>
        </div>
      </div>
    </div>
  `;
}

function taskCard(t) {
  const ws = workspace(t.workspace_id);
  return `<div class="task-row ${t.status === "done" ? "done" : ""}" data-task="${t.id}">
    <button class="check ${t.status === "done" ? "on" : ""}" data-complete="${t.id}" aria-label="完成">${icon("check", 13)}</button>
    <div class="body">
      <div class="t">${escapeHtml(t.title)}</div>
      <div class="m">
        <span class="pill ${ws.type === "work" ? "work" : ws.type === "family" ? "family" : "info"}">${escapeHtml(ws.name)}</span>
        ${t.priority === "high" ? `<span class="pill high">高优先级</span>` : ""}
        ${t.overdue ? `<span class="pill high">逾期</span>` : t.due_at ? `<span>${escapeHtml(fmtDueLabel(t.due_at))}</span>` : ""}
        ${t.checklist?.length ? `<span>${t.checklist.filter((c) => c.done).length}/${t.checklist.length} 子项</span>` : ""}
      </div>
    </div>
    <button class="icon-btn ghost" data-edit-task="${t.id}" aria-label="编辑">${icon("edit", 16)}</button>
  </div>`;
}

function fmtDueLabel(value) {
  const d = parseDate(value);
  if (!d) return "";
  const time = fmtTime(d);
  return `${relativeDay(d)} ${time}`;
}

export function bindToday(root) {
  root.querySelectorAll("[data-complete]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = btn.dataset.complete;
      const done = !btn.classList.contains("on");
      btn.classList.toggle("on", done);
      try {
        await completeTask(id, done);
        toast(done ? "已完成，做得好" : "已恢复为待办", { type: "ok" });
      } catch (err) {
        btn.classList.toggle("on", !done);
        toast(err.message, { type: "err" });
      }
    });
  });
  root.querySelectorAll("[data-task]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-complete]")) return;
      const task = window.__state.tasks.find((t) => t.id === el.dataset.task);
      if (task) openTaskEditor({ task });
    });
  });
  root.querySelectorAll("[data-edit-task]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const task = window.__state.tasks.find((t) => t.id === btn.dataset.editTask);
      if (task) openTaskEditor({ task });
    });
  });
  root.querySelectorAll("[data-event]").forEach((el) => {
    el.addEventListener("click", () => {
      // events() also contains the phone-calendar row(s), which are not part of
      // the local store array.
      const ev = events().find((e) => e.id === el.dataset.event);
      if (ev) openEventEditor({ event: ev });
    });
  });
  root.querySelector('[data-act="go-tasks"]')?.addEventListener("click", () => window.__navigate("tasks"));
  root.querySelector('[data-act="ai-today"]')?.addEventListener("click", () => window.__navigate("ai", { prompt: "帮我安排今天剩下的时间" }));
  root.querySelector('[data-act="ai-unscheduled"]')?.addEventListener("click", () => {
    const ids = openTasks().filter((t) => !t.scheduled_start).slice(0, 6).map((t) => t.id);
    window.__navigate("ai", { taskIds: ids });
  });
  root.querySelectorAll("[data-plan-task]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      window.__navigate("ai", { taskIds: [btn.dataset.planTask] });
    });
  });
  root.querySelectorAll("[data-notifications]").forEach((btn) => {
    btn.addEventListener("click", () => openNotifications());
  });
}
