/* Tasks view: tabs, quick add, grouping, complete/edit. */

import { icon } from "../icons.js";
import { escapeHtml, fmtDue, fmtDuration, relativeDay, today, ymd, addDays } from "../utils.js";
import { completeTask, openTasks, state, tasks, workspace, workspaces } from "../store.js";
import { openTaskEditor, openQuickAdd } from "../components/taskEditor.js";
import { toast } from "../utils.js";
import { openSheet } from "../ui.js";

const TABS = [
  { id: "all", label: "全部" },
  { id: "today", label: "今天" },
  { id: "week", label: "本周" },
  { id: "overdue", label: "逾期" },
  { id: "done", label: "已完成" },
];

export function renderTasks() {
  const tab = state.tasksTab || "all";
  const all = tasks();
  const tkey = today();
  const weekEnd = ymd(addDays(new Date(), 7));
  let list = all;
  if (tab === "today") list = all.filter((t) => t.status !== "done" && t.due_at && t.due_at.slice(0, 10) <= tkey);
  else if (tab === "week") list = all.filter((t) => t.status !== "done" && (!t.due_at || t.due_at.slice(0, 10) <= weekEnd));
  else if (tab === "overdue") list = all.filter((t) => t.status !== "done" && t.due_at && t.due_at.slice(0, 10) < tkey);
  else if (tab === "done") list = all.filter((t) => t.status === "done");
  else list = all.filter((t) => t.status !== "done");

  const grouped = groupTasks(list, tab);
  const open = all.filter((t) => t.status !== "done");
  const doneToday = all.filter((t) => t.status === "done" && t.completed_at && t.completed_at.slice(0, 10) === tkey);
  const totalToday = open.filter((t) => t.due_at && t.due_at.slice(0, 10) <= tkey).length + doneToday.length;
  const pct = totalToday ? Math.round((doneToday.length / totalToday) * 100) : 0;

  return `
    <div class="card" style="display:flex;align-items:center;gap:14px">
      <div class="ring" style="--p:${pct};background:conic-gradient(var(--brand) calc(var(--p) * 1%), #e8edf7 0);width:52px;height:52px">
        <span style="font-size:13px;color:var(--ink)">${pct}%</span>
      </div>
      <div style="flex:1">
        <div style="font-size:15px;font-weight:680">今日进度</div>
        <div class="tiny muted">${doneToday.length} / ${totalToday} 已完成${open.length ? ` · 还有 ${open.length} 项待办` : ""}</div>
      </div>
      <button class="icon-btn" data-quick-add aria-label="快速添加">${icon("plus", 20)}</button>
    </div>

    <div class="section">
      <div class="chips" data-tabs>
        ${TABS.map((t) => {
          const count = t.id === "all" ? open.length : t.id === "today" ? all.filter((x) => x.status !== "done" && x.due_at && x.due_at.slice(0, 10) <= tkey).length
            : t.id === "week" ? all.filter((x) => x.status !== "done" && (!x.due_at || x.due_at.slice(0, 10) <= weekEnd)).length
            : t.id === "overdue" ? all.filter((x) => x.status !== "done" && x.due_at && x.due_at.slice(0, 10) < tkey).length
            : all.filter((x) => x.status === "done").length;
          return `<button class="chip ${tab === t.id ? "active" : ""}" data-tab="${t.id}">${t.label}<span style="opacity:.65;font-size:11.5px">${count}</span></button>`;
        }).join("")}
      </div>
    </div>

    ${
      grouped.length
        ? grouped
            .map(
              (group) => `<div class="section">
                <div class="section-head"><h2>${escapeHtml(group.title)}</h2><span class="count">${group.items.length}</span></div>
                ${group.items.map(taskRow).join("")}
              </div>`,
            )
            .join("")
        : `<div class="card" style="margin-top:16px">${emptyTasks(tab)}</div>`
    }
  `;
}

function emptyTasks(tab) {
  const map = {
    all: ["没有待办", "点击右上角 + 快速记录一件事"],
    today: ["今天没有到期待办", "可以给未来的事安排个日期"],
    week: ["本周很轻松", "试试把长期目标拆成小步骤"],
    overdue: ["没有逾期事项", "保持得很好"],
    done: ["还没有完成记录", "完成一项待办后会出现在这里"],
  };
  const [title, hint] = map[tab] || map.all;
  return `<div class="empty"><div class="ico">${icon("inbox", 26)}</div><p><strong style="display:block;color:var(--ink-2);font-size:14px;margin-bottom:4px">${title}</strong>${hint}</p></div>`;
}

function groupTasks(list, tab) {
  const tkey = today();
  if (tab === "done") {
    const byDate = {};
    for (const t of list) {
      const key = t.completed_at ? t.completed_at.slice(0, 10) : "更早";
      byDate[key] = byDate[key] || [];
      byDate[key].push(t);
    }
    return Object.keys(byDate)
      .sort((a, b) => b.localeCompare(a))
      .map((key) => ({ title: key === tkey ? "今天完成" : key === "更早" ? "更早" : `${relativeDay(key)} · ${key.slice(5)}`, items: byDate[key] }));
  }
  const buckets = { overdue: [], today: [], tomorrow: [], week: [], later: [], none: [] };
  const weekEnd = ymd(addDays(new Date(), 7));
  for (const t of list) {
    if (!t.due_at) buckets.none.push(t);
    else {
      const key = t.due_at.slice(0, 10);
      if (key < tkey) buckets.overdue.push(t);
      else if (key === tkey) buckets.today.push(t);
      else if (key === ymd(addDays(new Date(), 1))) buckets.tomorrow.push(t);
      else if (key <= weekEnd) buckets.week.push(t);
      else buckets.later.push(t);
    }
  }
  const out = [];
  if (buckets.overdue.length) out.push({ title: "已逾期", items: buckets.overdue });
  if (buckets.today.length) out.push({ title: "今天", items: buckets.today });
  if (buckets.tomorrow.length) out.push({ title: "明天", items: buckets.tomorrow });
  if (buckets.week.length) out.push({ title: "本周稍后", items: buckets.week });
  if (buckets.later.length) out.push({ title: "以后", items: buckets.later });
  if (buckets.none.length) out.push({ title: "未安排日期", items: buckets.none });
  return out;
}

function taskRow(t) {
  const ws = workspace(t.workspace_id);
  const done = t.status === "done";
  const subtasks = t.checklist || [];
  return `<div class="task-row ${done ? "done" : ""}" data-task="${t.id}">
    <button class="check ${done ? "on" : ""}" data-complete="${t.id}" aria-label="完成">${icon("check", 13)}</button>
    <div class="body">
      <div class="t">${escapeHtml(t.title)}</div>
      <div class="m">
        <span class="pill ${ws.type === "work" ? "work" : ws.type === "family" ? "family" : "info"}">${escapeHtml(ws.name)}</span>
        ${t.priority === "high" ? `<span class="pill high">高</span>` : t.priority === "low" ? `<span class="pill low">低</span>` : ""}
        ${t.due_at ? `<span class="${t.overdue ? "pill high" : ""}">${escapeHtml(fmtDue(t.due_at))}</span>` : `<span class="muted">无日期</span>`}
        <span>${fmtDuration(t.estimated_minutes)}</span>
        ${t.scheduled_start ? `<span class="pill ok">${icon("calendar", 10)} 已排 ${t.scheduled_start.slice(11, 16)}</span>` : ""}
        ${t.tags?.length ? t.tags.slice(0, 2).map((tag) => `<span class="pill">#${escapeHtml(tag)}</span>`).join("") : ""}
      </div>
      ${subtasks.length ? `<div class="m" style="gap:8px">${subtasks.slice(0, 4).map((c) => `<span style="display:inline-flex;align-items:center;gap:3px;font-size:11px;color:${c.done ? "var(--ok)" : "var(--muted)"}">${c.done ? icon("check", 10) : "○"} ${escapeHtml(c.text)}</span>`).join("")}</div>` : ""}
    </div>
    <button class="icon-btn ghost" data-edit-task="${t.id}" aria-label="编辑">${icon("edit", 16)}</button>
  </div>`;
}

export function bindTasks(root) {
  root.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.tasksTab = btn.dataset.tab;
      window.__rerender();
    });
  });
  root.querySelector("[data-quick-add]")?.addEventListener("click", () => openQuickAdd({}));
  root.querySelectorAll("[data-complete]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = btn.dataset.complete;
      const done = !btn.classList.contains("on");
      btn.classList.toggle("on", done);
      try {
        await completeTask(id, done);
        toast(done ? "已完成" : "已恢复", { type: "ok" });
      } catch (err) {
        btn.classList.toggle("on", !done);
        toast(err.message, { type: "err" });
      }
    });
  });
  root.querySelectorAll("[data-task]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-complete]") || e.target.closest("[data-edit-task]")) return;
      const task = tasks().find((t) => t.id === el.dataset.task);
      if (task) openTaskEditor({ task });
    });
  });
  root.querySelectorAll("[data-edit-task]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const task = tasks().find((t) => t.id === btn.dataset.editTask);
      if (task) openTaskEditor({ task });
    });
  });
}
