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
  deviceCalendarReady,
  loadState,
  openSettingPage,
  openTasks,
  pushSystemNotification,
  refreshDeviceCalendar,
  reminderHealth,
  rescheduleAllReminders,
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
        const q = input.value.trim().toLowerCase();
        if (!q) {
          results.innerHTML = `<p class="tiny muted center" style="margin-top:24px">输入关键词开始搜索</p>`;
          return;
        }
        const matchesEvents = (state.data?.events || []).filter((e) =>
          [e.title, e.description, e.location].some((f) => (f || "").toLowerCase().includes(q)),
        );
        const matchesTasks = (state.data?.tasks || []).filter((t) =>
          [t.title, t.notes, t.project].some((f) => (f || "").toLowerCase().includes(q)),
        );
        const parts = [];
        if (matchesEvents.length) {
          parts.push(`<div class="section-head" style="margin-top:4px"><h2>日程</h2><span class="count">${matchesEvents.length}</span></div>`);
          parts.push(
            matchesEvents
              .slice(0, 6)
              .map(
                (ev) => `<div class="row tap" data-ev="${ev.id}"><div class="grow"><div class="title" style="font-size:14px">${escapeHtml(ev.title)}</div>
                    <div class="meta">${escapeHtml(ev.start_at.replace("T", " ").slice(5, 16))}${ev.location ? ` · ${escapeHtml(ev.location)}` : ""}</div></div>${icon("chevron", 15, "chev")}</div>`,
              )
              .join(""),
          );
        }
        if (matchesTasks.length) {
          parts.push(`<div class="section-head" style="margin-top:12px"><h2>待办</h2><span class="count">${matchesTasks.length}</span></div>`);
          parts.push(
            matchesTasks
              .slice(0, 6)
              .map(
                (t) => `<div class="row tap" data-tk="${t.id}"><div class="grow"><div class="title" style="font-size:14px">${escapeHtml(t.title)}</div>
                    <div class="meta">${t.status === "done" ? "已完成" : t.due_at ? `截止 ${escapeHtml(t.due_at.replace("T", " ").slice(5, 16))}` : "无日期"}</div></div>${icon("chevron", 15, "chev")}</div>`,
              )
              .join(""),
          );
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

/**
 * Keeps the bottom tab bar out of the way when the soft keyboard opens.
 *
 * <p>Android resizes the whole WebView (adjustResize), so a `position: absolute`
 * tab bar would otherwise be lifted to sit right above the keyboard — it looks
 * like the navigation jumped into the middle of the screen. We tag <body> with
 * `kb-open` instead and let CSS slide it away; the focused field is scrolled
 * into view so nothing is hidden behind the keyboard.
 */
function watchKeyboard() {
  const vv = window.visualViewport;
  const baseHeight = Math.max(window.innerHeight, vv ? vv.height : 0);
  let focusedField = false;
  const apply = (open) => {
    document.body.classList.toggle("kb-open", open);
  };
  const detect = () => {
    const height = vv ? vv.height : window.innerHeight;
    const shrunk = height < baseHeight - 140;
    apply(shrunk);
    if (shrunk && focusedField) {
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) {
        setTimeout(() => {
          try {
            el.scrollIntoView({ block: "center", behavior: "smooth" });
          } catch {
            /* ignore */
          }
        }, 120);
      }
    }
  };
  document.addEventListener("focusin", (e) => {
    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || (e.target && e.target.isContentEditable)) {
      focusedField = true;
      setTimeout(detect, 250);
    }
  });
  document.addEventListener("focusout", () => {
    focusedField = false;
    setTimeout(detect, 120);
  });
  if (vv) {
    vv.addEventListener("resize", detect);
    vv.addEventListener("scroll", detect);
  }
  window.addEventListener("resize", detect);
  detect();
}

/**
 * Global tap guard: buttons that create/save things must not fire twice when a
 * finger bounces. The first tap wins, repeats inside the window are swallowed.
 */
function guardRapidTaps() {
  const last = new WeakMap();
  const WINDOW_MS = 450;
  document.addEventListener(
    "click",
    (e) => {
      const el = e.target && e.target.closest
        ? e.target.closest("button, [data-act], [data-op], [data-confirm], [data-tab], [data-fab], [role='button']")
        : null;
      if (!el) return;
      // Tabs and the timeline blocks stay responsive; only destructive /
      // submitting controls are rate-limited.
      const isSubmit = el.matches(
        "button, [data-act], [data-op], [data-confirm], [data-generate], [data-save], [data-sync], [data-native], [data-fab]",
      );
      if (!isSubmit) return;
      const now = Date.now();
      const prev = last.get(el) || 0;
      if (now - prev < WINDOW_MS) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      last.set(el, now);
    },
    true,
  );
}

async function boot() {
  shell();
  document.querySelector("[data-scroll]").innerHTML = skeleton();
  guardRapidTaps();
  watchKeyboard();
  subscribe(() => {
    if (state.ready) render();
    else updateChrome();
  });
  // All data is local — no network dependency, no error path.
  loadState();
  // Pull the phone calendar in on every launch: this is what makes events
  // created outside the app show up in the timeline.
  if (deviceCalendarReady()) {
    refreshDeviceCalendar({ silent: true });
    if (state.ready) render();
  }
  // Reminders are alarms: Android drops them on reboot/update/force-stop, so
  // register them again every time the app starts.
  rescheduleAllReminders();
  // Silence is the worst failure mode for a reminder app: say it out loud.
  const health = reminderHealth();
  if (health && health.notifications === false) {
    setTimeout(() => {
      toast("通知权限被关闭了，日程提醒不会弹出", {
        type: "err",
        duration: 6000,
        action: "去开启",
        onAction: () => openSettingPage("notifications"),
      });
    }, 1200);
  }
  // Refresh device calendar quietly when the app regains focus.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      refreshDeviceCalendar({ silent: true });
      render();
    }
  });
  // Native shell pushes calendar-permission results here; refresh immediately
  // so newly-granted permission syncs device events into the app.
  window.__onCalendarPermission = (granted) => {
    if (granted) refreshDeviceCalendar({ silent: false });
  };
  // Local reminder scheduling (device notifications, best-effort) plus an
  // in-app safety net: if an alarm was dropped by the ROM, this still fires
  // while the app is open.
  setInterval(checkReminders, 20000);
  checkReminders();
}

let notified = new Set();
function checkReminders() {
  const s = settings();
  if (!s.notify_enabled) return;
  const now = Date.now();
  for (const ev of state.data?.events || []) {
    const start = new Date(ev.start_at).getTime();
    if (Number.isNaN(start)) continue;
    const lead = (ev.reminder_minutes ?? s.notify_lead_minutes ?? 0) * 60000;
    const key = `${ev.id}:${ev.start_at}`;
    // Window: from lead-time before the start until the start minute ends.
    // Missing the exact minute (app asleep, ROM throttling) no longer eats the
    // reminder — it fires as soon as the app next runs, before the event ends.
    const end = start + 60000;
    if (!notified.has(key) && now >= start - lead && now < end) {
      notified.add(key);
      const body = `${ev.start_at.slice(11, 16)} 开始${ev.location ? ` · ${ev.location}` : ""}`;
      // Native first: the same channel/importance as scheduled reminders, so the
      // notification appears in the system tray even with the app in foreground.
      pushSystemNotification(ev.title, body, hashString(key));
    }
  }
  for (const task of state.data?.tasks || []) {
    if (task.status === "done" || !task.due_at) continue;
    const due = new Date(task.due_at).getTime();
    if (Number.isNaN(due)) continue;
    const key = `task:${task.id}:${task.due_at}`;
    if (!notified.has(key) && now >= due && now - due < 3600000) {
      notified.add(key);
      pushSystemNotification(task.title, "待办已到期", hashString(key));
    }
  }
}

function hashString(value) {
  let h = 0;
  const text = String(value || "");
  for (let i = 0; i < text.length; i += 1) {
    h = (h * 31 + text.charCodeAt(i)) % 2147483647;
  }
  return h;
}

window.addEventListener("DOMContentLoaded", boot);

const canUseSW = "serviceWorker" in navigator;
if (canUseSW) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

