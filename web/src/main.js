import "./app.css";
import { icon } from "./icons.js";
import {
  $,
  escapeHtml,
  fmtDateCN,
  haptic,
  mountToasts,
  toast,
  today,
} from "./utils.js";
import {
  loadState,
  openTasks,
  settings,
  state,
  subscribe,
  unreadCount,
} from "./store.js";
import { mountSheets, isSheetOpen, closeTopSheet, closeAllSheets, openSheet, promptDialog } from "./ui.js";
import { renderToday, bindToday } from "./views/today.js";
import { renderCalendar, bindCalendar } from "./views/calendar.js";
import { renderTasks, bindTasks } from "./views/tasks.js";
import { renderAI, bindAI } from "./views/ai.js";
import { renderProfile, bindProfile, openNotifications } from "./views/profile.js";
import { openEventEditor } from "./components/eventEditor.js";
import { openQuickAdd, openTaskEditor } from "./components/taskEditor.js";

const TABS = [
  { id: "today", label: "今日", icon: "today" },
  { id: "calendar", label: "日历", icon: "calendar" },
  { id: "tasks", label: "待办", icon: "tasks" },
  { id: "ai", label: "AI 助手", icon: "sparkles" },
  { id: "profile", label: "我的", icon: "user" },
];

const TITLES = {
  today: () => "今天",
  calendar: () => "日历",
  tasks: () => "待办",
  ai: () => "AI 助手",
  profile: () => "我的",
};

let root = null;
let viewOptions = {};

function shell() {
  document.getElementById("app").innerHTML = `
    <div class="app">
      <header class="topbar">
        <div class="topbar-row">
          <div>
            <h1 data-title>今天</h1>
            <div class="sub" data-sub></div>
          </div>
          <div class="spacer"></div>
          <button class="icon-btn" data-search aria-label="搜索">${icon("search", 19)}</button>
          <button class="icon-btn" data-notifications aria-label="通知" style="position:relative">${icon("bell", 19)}<span class="badge-dot" data-unread hidden></span></button>
        </div>
      </header>
      <main class="scroll" data-scroll></main>
      <button class="fab" data-fab aria-label="新建">${icon("plus", 24)}</button>
      <nav class="tabbar" data-tabbar>
        ${TABS.map(
          (t) => `<button class="tab" data-tab="${t.id}" aria-label="${t.label}">${icon(t.icon, 21)}<span>${t.label}</span></button>`,
        ).join("")}
      </nav>
      <div class="toasts" id="toasts"></div>
      <div id="sheet-host"></div>
    </div>
  `;
  mountToasts(document.getElementById("toasts"));
  mountSheets(document.getElementById("sheet-host"));
  root = document.querySelector(".app");
  document.querySelector("[data-tabbar]").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tab]");
    if (btn) navigate(btn.dataset.tab);
  });
  document.querySelector("[data-fab]").addEventListener("click", onFab);
  document.querySelector("[data-search]").addEventListener("click", openSearch);
  document.querySelector("[data-notifications]").addEventListener("click", () => openNotifications());
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isSheetOpen()) closeTopSheet();
  });
}

function onFab() {
  haptic();
  const view = state.view;
  if (view === "tasks") openQuickAdd({});
  else if (view === "ai") document.querySelector("[data-prompt]")?.focus();
  else openEventEditor({ start: `${state.calendar.selected || today()}T${String(new Date().getHours() + 1).padStart(2, "0")}:00` });
}

export function navigate(view, options = {}) {
  if (!TABS.some((t) => t.id === view)) return;
  closeAllSheets();
  state.view = view;
  viewOptions = options || {};
  const scroll = document.querySelector("[data-scroll]");
  if (scroll) scroll.scrollTop = 0;
  render();
}

function updateChrome() {
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === state.view);
  });
  const title = document.querySelector("[data-title]");
  const sub = document.querySelector("[data-sub]");
  if (state.view === "today") {
    title.textContent = "今天";
    sub.textContent = `${fmtDateCN(new Date())} · 共 ${openTasks().length} 项待办`;
  } else if (state.view === "calendar") {
    title.textContent = "日历";
    sub.textContent = "个人 · 家庭 · 工作";
  } else if (state.view === "tasks") {
    const open = openTasks().length;
    title.textContent = "待办";
    sub.textContent = open ? `${open} 项待完成` : "全部完成";
  } else if (state.view === "ai") {
    title.textContent = "AI 助手";
    sub.textContent = "自然语言排程 · 先预览后写入";
  } else {
    title.textContent = "我的";
    sub.textContent = settings().user_email || "";
  }
  const badge = document.querySelector("[data-unread]");
  if (badge) badge.hidden = unreadCount() === 0;
  const fab = document.querySelector("[data-fab]");
  if (fab) fab.style.display = state.view === "profile" ? "none" : "grid";
}

export function render() {
  if (!state.ready) {
    document.querySelector("[data-scroll]").innerHTML = skeleton();
    return;
  }
  window.__state = state.data;
  window.__navigate = navigate;
  window.__rerender = render;
  const scroll = document.querySelector("[data-scroll]");
  const top = scroll.scrollTop;
  const view = state.view;
  let html = "";
  if (view === "today") html = renderToday();
  else if (view === "calendar") html = renderCalendar();
  else if (view === "tasks") html = renderTasks();
  else if (view === "ai") html = renderAI();
  else html = renderProfile();
  scroll.innerHTML = html;
  if (view === "today") bindToday(scroll);
  else if (view === "calendar") bindCalendar(scroll);
  else if (view === "tasks") bindTasks(scroll);
  else if (view === "ai") bindAI(scroll, viewOptions);
  else bindProfile(scroll);
  updateChrome();
  scroll.scrollTop = top;
}

/**
 * The header bell lives outside .scroll, so it is bound exactly once in shell().
 * In-page bells (e.g. the one in the profile header) are bound by their own
 * view, and the previous double-bind opened two stacked sheets.
 */
function bindGlobal(_scroll) {
  /* intentionally empty: kept for call-site compatibility */
}

function skeleton() {
  return `<div class="skeleton" style="height:150px;border-radius:22px"></div>
    <div class="skeleton" style="height:18px;width:120px;margin:20px 0 12px"></div>
    <div class="skeleton" style="height:280px;border-radius:16px"></div>`;
}

function openSearch() {
  openSheet({
    title: "搜索",
    body: `<div class="field"><input class="input" data-q placeholder="搜索日程、待办、地点或成员" /></div>
      <div data-results><p class="tiny muted center" style="margin-top:24px">输入关键词开始搜索</p></div>`,
    onMount(api) {
      const input = api.el.querySelector("[data-q]");
      const results = api.el.querySelector("[data-results]");
      setTimeout(() => input.focus(), 150);
      let timer;
      const run = async () => {
        const q = input.value.trim();
        if (!q) {
          results.innerHTML = `<p class="tiny muted center" style="margin-top:24px">输入关键词开始搜索</p>`;
          return;
        }
        try {
          const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`).then((r) => r.json());
          const parts = [];
          if (res.events?.length) {
            parts.push(`<div class="section-head" style="margin-top:4px"><h2>日程</h2><span class="count">${res.events.length}</span></div>`);
            parts.push(
              res.events
                .slice(0, 6)
                .map(
                  (ev) => `<div class="row tap" data-ev="${ev.id}"><div class="grow"><div class="title" style="font-size:14px">${escapeHtml(ev.title)}</div>
                    <div class="meta">${escapeHtml(ev.start_at.replace("T", " ").slice(5, 16))}${ev.location ? ` · ${escapeHtml(ev.location)}` : ""}</div></div>${icon("chevron", 15, "chev")}</div>`,
                )
                .join(""),
            );
          }
          if (res.tasks?.length) {
            parts.push(`<div class="section-head" style="margin-top:12px"><h2>待办</h2><span class="count">${res.tasks.length}</span></div>`);
            parts.push(
              res.tasks
                .slice(0, 6)
                .map(
                  (t) => `<div class="row tap" data-tk="${t.id}"><div class="grow"><div class="title" style="font-size:14px">${escapeHtml(t.title)}</div>
                    <div class="meta">${t.status === "done" ? "已完成" : t.due_at ? `截止 ${escapeHtml(t.due_at.replace("T", " ").slice(5, 16))}` : "无日期"}</div></div>${icon("chevron", 15, "chev")}</div>`,
                )
                .join(""),
            );
          }
          if (res.members?.length) {
            parts.push(`<div class="section-head" style="margin-top:12px"><h2>成员</h2></div>`);
            parts.push(res.members.map((m) => `<div class="row"><div class="grow"><div class="title" style="font-size:14px">${escapeHtml(m.name)}</div><div class="meta">${escapeHtml(m.role)}</div></div></div>`).join(""));
          }
          results.innerHTML = parts.length ? `<div class="card" style="padding:4px 14px">${parts.join("")}</div>` : `<p class="tiny muted center" style="margin-top:24px">没有找到匹配结果</p>`;
          results.querySelectorAll("[data-ev]").forEach((el) =>
            el.addEventListener("click", () => {
              const ev = state.data.events.find((e) => e.id === el.dataset.ev);
              api.close();
              if (ev) openEventEditor({ event: ev });
            }),
          );
          results.querySelectorAll("[data-tk]").forEach((el) =>
            el.addEventListener("click", () => {
              const t = state.data.tasks.find((x) => x.id === el.dataset.tk);
              api.close();
              if (t) openTaskEditor({ task: t });
            }),
          );
        } catch {
          results.innerHTML = `<p class="tiny muted center" style="margin-top:24px">搜索失败，请重试</p>`;
        }
      };
      input.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(run, 260);
      });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") run();
      });
    },
  });
}

async function boot() {
  shell();
  document.querySelector("[data-scroll]").innerHTML = skeleton();
  subscribe(() => {
    if (state.ready) render();
    else updateChrome();
  });
  try {
    await loadState();
  } catch {
    document.querySelector("[data-scroll]").innerHTML = `
      <div class="card" style="margin-top:20px;text-align:center;padding:26px">
        ${icon("cloud", 30)}
        <p style="margin-top:10px;font-weight:600">无法连接服务</p>
        <p class="tiny muted" style="margin-top:6px">请检查网络后重试</p>
        <button class="btn primary" style="margin-top:14px" onclick="location.reload()">重新加载</button>
      </div>`;
  }
  // Refresh stats quietly when the tab regains focus.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) loadState({ silent: true }).then(() => render()).catch(() => {});
  });
  // Local reminder scheduling (device notifications, best-effort).
  setInterval(checkReminders, 60000);
  checkReminders();
}

let notified = new Set();
function checkReminders() {
  const s = settings();
  if (!s.notify_enabled || typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const now = Date.now();
  for (const ev of state.data?.events || []) {
    const start = new Date(ev.start_at).getTime();
    if (Number.isNaN(start)) continue;
    const lead = (ev.reminder_minutes ?? s.notify_lead_minutes ?? 10) * 60000;
    const key = `${ev.id}:${ev.start_at}`;
    if (!notified.has(key) && now >= start - lead && now < start && now - start < 60000) {
      notified.add(key);
      try {
        new Notification(ev.title, { body: `${ev.start_at.slice(11, 16)} 开始${ev.location ? ` · ${ev.location}` : ""}`, tag: key });
      } catch {
        /* ignore */
      }
    }
  }
}

window.addEventListener("DOMContentLoaded", boot);

const canUseSW =
  "serviceWorker" in navigator &&
  (location.protocol === "https:" ||
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1");
if (canUseSW) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

