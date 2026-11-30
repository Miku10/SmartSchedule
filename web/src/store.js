/* Central app state: entirely local.
 *
 * Personal data (events, tasks, settings, AI providers, profile) lives in
 * localStorage. No server is required: the app boots offline and every edit is
 * written locally immediately. AI scheduling runs in the browser — against
 * the user's own configured providers, or the built-in local planner.
 */

import { uid, ymdhm, parseDate } from "./utils.js";
import {
  deviceCalendars as nativeDeviceCalendars,
  deviceInfo,
  hasCalendarPermission,
  isNative,
  nativeStorePath,
  notifyNow,
  openNotificationChannel,
  diagnoseCalendar,
  writeTestCalendarEvent,
  openSystemSetting,
  preferredCalendarId,
  readDeviceCalendar,
  readNativeStore,
  setPreferredCalendarId,
  systemStatus,
  writeNativeStore,
  writeDeviceCalendarDetailed,
  updateDeviceCalendarDetailed,
  deleteDeviceCalendarDetailed,
  scheduleNativeReminder,
  cancelNativeReminder,
  requestCalendarPermission,
  reminderStatus,
  rearmReminders,
  scheduleNativeReminderEx,
  testReminder,
} from "./native.js";
import { buildPlan } from "./planner.js";
import { requestPlanFromProvider, testProvider } from "./aiClient.js";

export const state = {
  ready: false,
  data: null,
  view: "today",
  filters: { workspaces: new Set(), calendars: new Set(), showDone: false },
  calendar: { mode: "month", cursor: today(), selected: today() },
  tasksTab: "all",
  search: "",
  plan: null,
  planLoading: false,
  offline: false,
  native: isNative(),
  deviceEvents: [],
  deviceCalendarError: null,
  deviceSyncAt: null,
};

function today() {
  return ymdhm(new Date()).slice(0, 10);
}

/* ------------------------------ persistence ------------------------------ */

const KEY = "ssa.v2";

/** Shape written to disk — everything the user cannot afford to lose. */
function snapshot(data) {
  return {
    events: data.events || [],
    tasks: data.tasks || [],
    settings: data.settings || {},
    providers: data.providers || [],
    connections: data.connections || [],
    calendars: data.calendars || [],
    workspaces: data.workspaces || [],
    user: data.user,
    saved_at: new Date().toISOString(),
  };
}

function parseCache(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function loadCache() {
  let local = null;
  try {
    local = parseCache(localStorage.getItem(KEY));
  } catch {
    local = null;
  }
  // The native file is the durable copy: it survives app updates and any change
  // of the WebView origin. When both exist, the newer snapshot wins.
  const nativeCache = parseCache(readNativeStore());
  if (nativeCache && local) {
    const a = Date.parse(nativeCache.saved_at || 0) || 0;
    const b = Date.parse(local.saved_at || 0) || 0;
    return a >= b ? nativeCache : local;
  }
  return nativeCache || local;
}

function saveCache(data) {
  const cache = snapshot(data);
  const text = JSON.stringify(cache);
  try {
    localStorage.setItem(KEY, text);
  } catch {
    try {
      cache.events = cache.events.slice(0, 300);
      localStorage.setItem(KEY, JSON.stringify(cache));
    } catch {
      /* give up quietly */
    }
  }
  // Mirror to the app's private data file so an update can never wipe it.
  writeNativeStore(text);
}

function defaultState() {
  return {
    version: "local",
    server_time: new Date().toISOString(),
    today: today(),
    user: { id: "local", name: "我", email: "", initial: "我" },
    settings: { notify_enabled: true, notify_lead_minutes: 0 },
    workspaces: [{ id: "ws_personal", name: "个人", type: "personal", color: "#2b52cc" }],
    calendars: [
      { id: "cal_personal", workspace_id: "ws_personal", name: "我的日历", color: "#2b52cc", source: "app", readonly: 0, visible: 1 },
    ],
    events: [],
    tasks: [],
    providers: [],
    connections: [],
    official: { removed: true },
    stats: {},
    notifications: [],
  };
}

/** Load personal data from localStorage. Falls back to an empty-but-usable state. */
export function loadState({ silent = false } = {}) {
  const cached = loadCache();
  if (cached) {
    state.data = {
      ...defaultState(),
      ...cached,
      settings: { ...defaultState().settings, ...cached.settings },
      events: cached.events || [],
      tasks: cached.tasks || [],
    };
    state.ready = true;
    state.offline = false;
    if (!silent) emit("state");
    return state.data;
  }
  state.data = defaultState();
  state.ready = true;
  state.offline = false;
  saveCache(state.data);
  if (!silent) emit("state");
  return state.data;
}

/** Persist the current personal data to localStorage. */
export function saveLocal() {
  if (!state.data) return;
  saveCache(state.data);
}

/* ------------------------------ selectors ------------------------------ */

export function events() {
  const base = state.data?.events || [];
  const device = state.deviceEvents || [];
  if (!device.length) return base;
  // A phone-calendar event that we already mirror locally would otherwise show
  // up twice (once from the app, once from the provider).
  const mirrored = new Set();
  for (const ev of base) {
    if (ev.eventId != null) mirrored.add(String(ev.eventId));
  }
  const extra = device.filter((d) => d.eventId == null || !mirrored.has(String(d.eventId)));
  return extra.length ? [...base, ...extra] : base;
}

export function tasks() {
  const todayKey = new Date().toISOString().slice(0, 10);
  return (state.data?.tasks || []).map((t) => ({
    ...t,
    overdue: !!t.due_at && t.status !== "done" && t.due_at.slice(0, 10) < todayKey,
  }));
}

export function openTasks() {
  return tasks().filter((t) => t.status !== "done");
}

export function tasksDueOn(dayKey) {
  return tasks().filter((t) => t.due_at && t.due_at.slice(0, 10) === dayKey && t.status !== "done");
}

export function settings() {
  const s = state.data?.settings || {};
  // Reminder lead is never null: "on time" is 0 minutes.
  const rawLead = s.notify_lead_minutes;
  const lead = rawLead == null || rawLead === "" ? 0 : Math.max(0, Number(rawLead) || 0);
  return { notify_enabled: true, ...s, notify_lead_minutes: lead };
}

export function providers() {
  return state.data?.providers || [];
}

export function providerById(id) {
  return providers().find((p) => p.id === id);
}

export function defaultProvider() {
  const list = providers();
  return list.find((p) => p.is_default) || list[0] || null;
}

export function calendars() {
  const list = state.data?.calendars || [];
  // The phone's own calendar is a first-class calendar in the app, so the user
  // can tell "手机日历" apart from "我的日历" and nothing disappears when an
  // event is moved between them.
  if (!deviceCalendarReady() || list.some((c) => c.id === "cal_device")) return list;
  return [
    ...list,
    {
      id: "cal_device",
      workspace_id: "ws_personal",
      name: "手机日历",
      color: "#0f766e",
      source: "device",
      readonly: 0,
      visible: 1,
      device: true,
    },
  ];
}

export function calendar(id) {
  return calendars().find((c) => c.id === id);
}

export function workspaces() {
  return state.data?.workspaces || [];
}

export function workspace(id) {
  return workspaces().find((w) => w.id === id);
}

export function connections() {
  return state.data?.connections || [];
}

export function notifications() {
  return state.data?.notifications || [];
}

export function user() {
  return state.data?.user || { id: "local", name: "我", email: "", initial: "我" };
}

export function unreadCount() {
  return notifications().filter((n) => !n.read).length;
}

export function activeWorkspaces() {
  const set = state.filters.workspaces;
  if (!set || set.size === 0) return workspaces().map((w) => w.id);
  return [...set];
}

export function activeCalendars() {
  const set = state.filters.calendars;
  const all = calendars().filter((c) => c.visible);
  const base = set && set.size ? all.filter((c) => set.has(c.id)) : all;
  return base.map((c) => c.id);
}

export function isVisibleEvent(ev) {
  const wss = activeWorkspaces();
  const cals = activeCalendars();
  if (wss.length && !wss.includes(ev.workspace_id)) return false;
  if (cals.length && !cals.includes(ev.calendar_id)) return false;
  return true;
}

/** All events visible for a given calendar day, expanding recurrences. */
export function eventsForDay(dayKey) {
  const day = new Date(dayKey + "T00:00:00");
  const next = new Date(day);
  next.setDate(next.getDate() + 1);
  const nextKey = next.toISOString().slice(0, 10);
  const out = [];
  for (const ev of events()) {
    if (!isVisibleEvent(ev)) continue;
    if (ev.recurrence?.freq) {
      let start = new Date(ev.start_at);
      const end = new Date(ev.end_at);
      const freq = ev.recurrence.freq;
      const interval = ev.recurrence.interval || 1;
      for (let i = 0; i < 60; i += 1) {
        const s = new Date(start.getTime() + i * 86400000 * interval);
        if (s > next) break;
        if (s >= day && s < next) {
          out.push({ ...ev, start_at: fmtDate(s), end_at: fmtDate(new Date(s.getTime() + (end - start))) });
        }
      }
    } else if ((ev.start_at || "").slice(0, 10) === dayKey) {
      out.push(ev);
    }
  }
  return out.sort((a, b) => (a.start_at || "").localeCompare(b.start_at || ""));
}

export function toggleFilter(kind, id) {
  const set = state.filters[kind];
  if (!set) return;
  if (set.has(id)) set.delete(id);
  else set.add(id);
}

export function workspaceColor(id) {
  return workspace(id)?.color || "#2b52cc";
}

function fmtDate(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ------------------------------ mutations ------------------------------ */

export function saveSettings(patch) {
  const next = { ...state.data.settings, ...patch };
  if (next.notify_lead_minutes == null || next.notify_lead_minutes === "") {
    next.notify_lead_minutes = 0;
  } else {
    next.notify_lead_minutes = Math.max(0, Number(next.notify_lead_minutes) || 0);
  }
  state.data.settings = next;
  saveLocal();
  emit("settings");
  return state.data.settings;
}

export function createEvent(payload) {
  const targetDevice = payload.calendar_id === "cal_device" && deviceCalendarReady();
  const event = {
    id: uid("ev"),
    workspace_id: payload.workspace_id || "ws_personal",
    calendar_id: payload.calendar_id || "cal_personal",
    title: payload.title,
    description: payload.description || "",
    location: payload.location || "",
    start_at: payload.start_at,
    end_at: payload.end_at,
    all_day: !!payload.all_day,
    timezone: payload.timezone || "Asia/Shanghai",
    recurrence: payload.recurrence || null,
    reminder_minutes: payload.reminder_minutes ?? 10,
    priority: payload.priority || "normal",
    busy_status: payload.busy_status || "busy",
    visibility: payload.visibility || "default",
    attendees: payload.attendees || [],
    color: payload.color,
    read_only: 0,
    task_id: payload.task_id,
    exdates: [],
    eventId: null,
    created_at: ymdhm(new Date()),
    updated_at: ymdhm(new Date()),
  };

  // "手机日历" is the phone's own calendar: the event lives there and in the
  // phone only. Nothing is mirrored into the app store, so the two calendars
  // stay genuinely independent (and there is nothing to go stale).
  if (targetDevice) {
    const start = parseDate(event.start_at);
    const end = parseDate(event.end_at);
    if (!start || !end) throw new Error("时间格式不正确");
    const result = writeDeviceCalendarDetailed({
      title: event.title,
      description: event.description,
      location: event.location,
      start,
      end,
      allDay: event.all_day,
      reminderMinutes: Number(event.reminder_minutes) < 0 ? -1 : event.reminder_minutes,
      calendarId: deviceCalendarTarget(),
    });
    event.eventId = result.eventId;
    event.deviceCalendarName = result.calendarName || "手机日历";
    event.deviceCalendarId = result.calendarId || 0;
    refreshDeviceCalendar({ silent: true });
    scheduleReminder(event);
    emit("events");
    return event;
  }

  state.data.events.push(event);
  state.data.events.sort((a, b) => (a.start_at || "").localeCompare(b.start_at || ""));
  // 「我的日历」的日程同时镜像到手机系统日历，这样系统日历和通知栏里都能看到；
  // 应用仍然保存自己的字段（工作区、优先级、提醒等），以应用为准。
  if (deviceCalendarReady()) {
    const start = parseDate(event.start_at);
    const end = parseDate(event.end_at);
    if (start && end) {
      try {
        const mirrored = writeDeviceCalendarDetailed({
          title: event.title,
          description: event.description,
          location: event.location,
          start,
          end,
          allDay: event.all_day,
          reminderMinutes: Number(event.reminder_minutes) < 0 ? -1 : event.reminder_minutes,
          calendarId: deviceCalendarTarget(),
        });
        event.eventId = mirrored.eventId;
        event.deviceCalendarId = mirrored.calendarId || 0;
        event.deviceCalendarName = mirrored.calendarName || "手机日历";
      } catch (err) {
        // Keep the local event, but record why the phone calendar is empty so it
        // shows up in 我的 → 通知 and in the 手机日历 sheet.
        event.warning = `已保存到「我的日历」，但没写入手机系统日历：${err.message}`;
        state.deviceCalendarError = event.warning;
        addNotification({
          title: "日程没写入手机日历",
          detail: `${event.title}：${err.message}`,
          type: "error",
          key: `cal-fail:${event.id}`,
        });
      }
    }
  }
  saveLocal();
  scheduleReminder(event);
  refreshDeviceCalendar({ silent: true });
  emit("events");
  return event;
}

export function updateEvent(id, payload) {
  const idx = state.data.events.findIndex((e) => e.id === id);
  if (idx < 0) {
    // Event that lives only in the phone calendar: edit it there directly.
    const deviceEvent = (state.deviceEvents || []).find((e) => e.id === id);
    if (!deviceEvent) throw new Error("日程不存在");
    const merged = { ...deviceEvent, ...payload, id };
    if (!updateInDeviceCalendar(merged)) throw new Error("更新手机日历失败");
    refreshDeviceCalendar({ silent: true });
    emit("events");
    return merged;
  }
  const prev = state.data.events[idx];
  state.data.events[idx] = { ...prev, ...payload, id, updated_at: ymdhm(new Date()) };
  state.data.events.sort((a, b) => (a.start_at || "").localeCompare(b.start_at || ""));
  saveLocal();
  cancelReminder(prev);
  scheduleReminder(state.data.events[idx]);
  // Two-way sync: push updates back to the system calendar.
  if (deviceCalendarReady() && state.data.events[idx].eventId) {
    updateInDeviceCalendar(state.data.events[idx]);
  }
  emit("events");
  return state.data.events[idx];
}

export function deleteEvent(id, scope = "all", occurrence = null) {
  const ev = state.data.events.find((e) => e.id === id);
  if (!ev) {
    // Event that lives only in the phone calendar: delete it there too.
    const deviceEvent = (state.deviceEvents || []).find((e) => e.id === id);
    if (deviceEvent && deviceEvent.eventId != null) {
      deleteFromDeviceCalendar(deviceEvent.eventId);
      state.deviceEvents = state.deviceEvents.filter((e) => e.id !== id);
      emit("events");
    }
    return;
  }
  cancelReminder(ev);
  if (scope === "single" && occurrence && ev) {
    ev.exdates = [...(ev.exdates || []), occurrence.slice(0, 10)];
    saveLocal();
    emit("events");
    return;
  }
  // Two-way sync: delete from the system calendar too.
  if (deviceCalendarReady() && ev.eventId) {
    deleteFromDeviceCalendar(ev.eventId);
  }
  state.data.events = state.data.events.filter((e) => e.id !== id);
  saveLocal();
  emit("events");
}

export function duplicateEvent(id) {
  const src = state.data.events.find((e) => e.id === id);
  if (!src) throw new Error("日程不存在");
  const copy = { ...src, id: uid("ev"), start_at: shiftDay(src.start_at, 1), end_at: shiftDay(src.end_at, 1), created_at: ymdhm(new Date()), updated_at: ymdhm(new Date()) };
  state.data.events.push(copy);
  state.data.events.sort((a, b) => (a.start_at || "").localeCompare(b.start_at || ""));
  saveLocal();
  emit("events");
  return copy;
}

export function createTask(payload) {
  const task = {
    id: uid("tk"),
    workspace_id: payload.workspace_id || "ws_personal",
    title: payload.title,
    notes: payload.notes || "",
    due_at: payload.due_at || null,
    estimated_minutes: payload.estimated_minutes || 30,
    priority: payload.priority || "normal",
    status: "open",
    tags: payload.tags || [],
    checklist: payload.checklist || [],
    project: payload.project || "",
    created_at: ymdhm(new Date()),
    updated_at: ymdhm(new Date()),
  };
  state.data.tasks.unshift(task);
  saveLocal();
  emit("tasks");
  return task;
}

export function updateTask(id, payload) {
  const idx = state.data.tasks.findIndex((t) => t.id === id);
  if (idx < 0) throw new Error("待办不存在");
  state.data.tasks[idx] = { ...state.data.tasks[idx], ...payload, id, updated_at: ymdhm(new Date()) };
  saveLocal();
  emit("tasks");
  return state.data.tasks[idx];
}

export function deleteTask(id) {
  state.data.tasks = state.data.tasks.filter((t) => t.id !== id);
  saveLocal();
  emit("tasks");
}

export function completeTask(id, done = true) {
  const idx = state.data.tasks.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const task = state.data.tasks[idx];
  state.data.tasks[idx] = {
    ...task,
    status: done ? "done" : "open",
    completed_at: done ? ymdhm(new Date()) : null,
    updated_at: ymdhm(new Date()),
  };
  saveLocal();
  emit("tasks");
  return state.data.tasks[idx];
}

export function createProvider(payload) {
  const provider = {
    id: uid("prov"),
    name: payload.name || "自定义服务",
    provider_type: payload.provider_type || "openai",
    base_url: (payload.base_url || "").replace(/\/+$/, ""),
    model: payload.model,
    api_key: payload.api_key || "",
    is_default: payload.is_default ?? providers().length === 0,
    temperature: payload.temperature ?? 0.3,
    max_tokens: payload.max_tokens ?? 1200,
    timeout: payload.timeout ?? 45,
    created_at: ymdhm(new Date()),
    last_test_at: null,
    last_test_ok: null,
  };
  state.data.providers.unshift(provider);
  saveLocal();
  emit("providers");
  return provider;
}

export function updateProvider(id, payload) {
  const idx = state.data.providers.findIndex((p) => p.id === id);
  if (idx < 0) throw new Error("配置不存在");
  const prev = state.data.providers[idx];
  state.data.providers[idx] = { ...prev, ...payload, id };
  saveLocal();
  emit("providers");
  return state.data.providers[idx];
}

export function deleteProvider(id) {
  state.data.providers = state.data.providers.filter((p) => p.id !== id);
  if (!state.data.providers.some((p) => p.is_default)) {
    const first = state.data.providers[0];
    if (first) first.is_default = true;
  }
  saveLocal();
  emit("providers");
}

/* ------------------------------ scheduling ------------------------------ */

export async function requestPlan(payload) {
  state.planLoading = true;
  emit("plan");
  try {
    const provider = defaultProvider();
    const local = buildPlan(payload.prompt, payload, events(), { parsed: parsePromptLocal(payload.prompt) });
    if (provider && provider.api_key) {
      try {
        const llmPlan = await requestPlanFromProvider(
          provider,
          payload.prompt,
          payload,
          events(),
          { ...local, parsed: parsePromptLocal(payload.prompt), _context_events: events() },
        );
        validateExternalPlan(llmPlan, local);
        // The model only returns time blocks; carry over the to-dos parsed
        // locally so AI scheduling always fills both 日程 and 待办.
        if (!Array.isArray(llmPlan.todos) || !llmPlan.todos.length) {
          llmPlan.todos = local.todos || [];
        }
        return llmPlan;
      } catch (err) {
        local.warning = `自定义 AI 调用失败（${String(err.message).slice(0, 120)}），已回退到本地排程引擎`;
        return local;
      }
    }
    local.warning = provider ? "未填写 API Key，使用本地排程引擎" : "";
    return local;
  } finally {
    state.planLoading = false;
    emit("plan");
  }
}

export async function applyPlan(planId, blocks, todos = []) {
  let created = 0;
  let taskCreated = 0;
  for (const b of blocks) {
    try {
      createEvent({
        title: b.title,
        start_at: b.start_at,
        end_at: b.end_at,
        workspace_id: b.workspace_id || "ws_personal",
        calendar_id: b.calendar_id || "cal_personal",
        priority: b.priority || "normal",
        reason: b.reason,
      });
      created += 1;
    } catch {
      /* skip failed blocks */
    }
  }
  // The same request usually also produces to-dos; without a due date they are
  // still useful as a checklist of what the AI understood.
  for (const t of todos) {
    if (!t || !t.title) continue;
    const exists = (state.data.tasks || []).some(
      (task) => task.title === t.title && (task.due_at || "") === (t.due_at || ""),
    );
    if (exists) continue;
    try {
      createTask({
        title: t.title,
        due_at: t.due_at || null,
        estimated_minutes: t.estimated_minutes || 30,
        priority: t.priority || "normal",
        notes: t.reason || "",
        workspace_id: t.workspace_id || "ws_personal",
      });
      taskCreated += 1;
    } catch {
      /* skip failed todos */
    }
  }
  return {
    created_count: created,
    task_count: taskCreated,
    failed_count: blocks.length - created,
  };
}

/* ------------------------------ AI provider ops ------------------------------ */

export async function testProviderConfig(provider) {
  const result = await testProvider(provider);
  state.data.providers = state.data.providers.map((p) =>
    p.id === provider.id ? { ...p, last_test_at: ymdhm(new Date()), last_test_ok: result.ok } : p,
  );
  saveLocal();
  emit("providers");
  return result;
}

/* ------------------------------ device calendar ------------------------------ */

export function nativeAvailable() {
  return isNative();
}

export function deviceCalendarReady() {
  return isNative() && hasCalendarPermission();
}

/**
 * Requests calendar permission and refreshes device events once granted.
 * Returns true when the permission is (now) granted.
 */
export function requestDeviceCalendar() {
  const already = deviceCalendarReady();
  if (already) {
    refreshDeviceCalendar({ silent: false });
    return true;
  }
  requestCalendarPermission();
  return false;
}

export function deviceCalendars() {
  try {
    return nativeDeviceCalendars();
  } catch {
    return [];
  }
}

/** Write target inside the phone: the picked calendar, else Android's default. */
export function deviceCalendarTarget() {
  const saved = Number(state.data?.settings?.device_calendar_id) || 0;
  if (saved > 0) return saved;
  return preferredCalendarId();
}

export function setDeviceCalendarTarget(calendarId) {
  const id = Number(calendarId) || 0;
  state.data.settings = { ...state.data.settings, device_calendar_id: id };
  setPreferredCalendarId(id);
  saveLocal();
  emit("settings");
  return id;
}

/** Calendar name for the current target, for user-facing confirmations. */
export function deviceCalendarTargetName() {
  const id = deviceCalendarTarget();
  const found = deviceCalendars().find((c) => Number(c.id) === id);
  return found?.name || "手机日历";
}

/** Switches still blocking reminders / installs (OEM battery savers etc.). */
export function systemSettingsStatus() {
  return systemStatus();
}

export function deviceModelInfo() {
  return deviceInfo();
}

export function openSettingPage(which) {
  return openSystemSetting(which);
}

export function refreshDeviceCalendar({ silent = true } = {}) {
  if (!deviceCalendarReady()) {
    state.deviceEvents = [];
    return [];
  }
  try {
    const from = new Date();
    from.setDate(from.getDate() - 45);
    from.setHours(0, 0, 0, 0);
    const to = new Date();
    to.setDate(to.getDate() + 180);
    to.setHours(23, 59, 59, 0);
    state.deviceEvents = readDeviceCalendar(from, to);
    state.deviceCalendarError = null;
    state.deviceSyncAt = ymdhm(new Date());
    if (!silent) emit("device-calendar");
    return state.deviceEvents;
  } catch (err) {
    state.deviceEvents = [];
    state.deviceCalendarError = err.message || "读取手机日历失败";
    if (!silent) {
      toast(state.deviceCalendarError, { type: "err" });
      emit("device-calendar");
    }
    return [];
  }
}

/**
 * Manual sync with visible feedback: the button shows a busy state, the result
 * comes back as a toast. Returns { ok, count, error }.
 */
export async function syncDeviceCalendar() {
  if (!isNative()) {
    return { ok: false, error: "此功能仅在手机 App 中可用" };
  }
  if (!deviceCalendarReady()) {
    requestCalendarPermission();
    return { ok: false, error: "需要先允许日历权限，请在弹出的系统窗口点击「允许」" };
  }
  const list = refreshDeviceCalendar({ silent: false });
  if (state.deviceCalendarError) {
    return { ok: false, error: state.deviceCalendarError };
  }
  emit("device-calendar");
  return { ok: true, count: list.length };
}

/** Deletes an event from the system calendar by its provider event id. */
export function deleteFromDeviceCalendar(eventId) {
  if (!deviceCalendarReady()) return false;
  try {
    return !!deleteDeviceCalendarDetailed(eventId).ok;
  } catch {
    return false;
  }
}

/** Updates an event in the system calendar by its provider event id. */
export function updateInDeviceCalendar(event) {
  if (!deviceCalendarReady() || !event.eventId) return false;
  const start = parseDate(event.start_at);
  const end = parseDate(event.end_at);
  if (!start || !end) return false;
  try {
    return !!updateDeviceCalendarDetailed({
      eventId: event.eventId,
      title: event.title,
      description: event.description || "",
      location: event.location || "",
      start,
      end,
      allDay: !!event.all_day,
      reminderMinutes: event.reminder_minutes == null ? 10 : Number(event.reminder_minutes),
    }).ok;
  } catch (err) {
    state.deviceCalendarError = err.message || "更新手机日历失败";
    return false;
  }
}

export function scheduleReminder(ev) {
  if (!isNative()) return false;
  // -1 means the user explicitly chose 「无提醒」.
  if (Number(ev.reminder_minutes) < 0) return false;
  const start = parseDate(ev.start_at);
  if (!start) return false;
  if (start.getTime() <= Date.now()) return false;
  const lead = ev.reminder_minutes == null ? Number(settings().notify_lead_minutes ?? 10) : Number(ev.reminder_minutes);
  let at = new Date(start.getTime() - lead * 60000);
  // Created closer than the lead time: remind right away instead of silently
  // skipping, which looked like "提醒没响".
  if (at.getTime() <= Date.now()) {
    at = new Date(Date.now() + 5000);
  }
  const result = scheduleNativeReminderEx({
    at,
    title: ev.title,
    body: `${ev.start_at.slice(11, 16)} 开始${ev.location ? ` · ${ev.location}` : ""}`,
    id: hashId(ev.id),
  });
  if (result) {
    state.reminderInfo = {
      ok: !!result.ok,
      exact: result.exact !== false,
      notifications: result.notifications !== false,
      pending: result.pending || 0,
    };
  }
  return !!(result && result.ok);
}

/** Reminders for to-dos: fire at the due time (or a little before). */
function scheduleTaskReminder(task) {
  if (!isNative() || !task?.due_at) return false;
  const due = parseDate(task.due_at);
  if (!due) return false;
  const at = new Date(due.getTime());
  if (at.getTime() <= Date.now()) return false;
  const result = scheduleNativeReminderEx({
    at,
    title: task.title,
    body: "待办该完成了",
    id: hashId(`task_${task.id}`),
  });
  return !!(result && result.ok);
}

/**
 * Re-registers every future reminder. Alarms are dropped on reboot, on app
 * update and when a Chinese ROM force-stops the app, and events created before
 * an upgrade never got one — this makes reminders self-healing.
 */
export function rescheduleAllReminders() {
  if (!isNative()) return { count: 0 };
  const now = Date.now();
  let count = 0;
  for (const ev of state.data?.events || []) {
    if (Number(ev.reminder_minutes) < 0) continue;
    const start = parseDate(ev.start_at);
    if (!start) continue;
    if (start.getTime() <= now) continue;
    if (scheduleReminder(ev)) count += 1;
  }
  for (const task of state.data?.tasks || []) {
    if (task.status === "done") continue;
    if (scheduleTaskReminder(task)) count += 1;
  }
  state.reminderInfo = { ...(state.reminderInfo || {}), pending: count, scheduled: count };
  return { count };
}

/** Reminder health for the settings screen. */
export function reminderHealth() {
  return reminderStatus();
}

/** Fires a test notification 5 秒后 so the user can confirm it works. */
export function sendTestReminder() {
  return testReminder();
}

/** Calendar provider diagnostics for the 手机日历 sheet. */
export function deviceCalendarDiagnostics() {
  return diagnoseCalendar();
}

/** Writes a 5-minute test event so the user can verify system-calendar sync. */
export function writeTestEventToDevice() {
  const result = writeTestCalendarEvent();
  if (result && result.ok) {
    refreshDeviceCalendar({ silent: true });
    addNotification({
      title: "已写入手机系统日历",
      detail: `测试日程已写入「${result.calendarName || "手机日历"}」，请打开系统日历确认`,
      type: "success",
    });
  } else if (result) {
    const detail = describeCalendarFailure(result);
    state.deviceCalendarError = detail;
    addNotification({ title: "写入手机日历失败", detail, type: "error" });
  }
  return result;
}

/** Turns a native failure payload into one readable sentence. */
export function describeCalendarFailure(result) {
  if (!result) return "手机日历没有返回结果";
  const base = result.message || "写入手机日历失败";
  const tried = Array.isArray(result.attempts) ? result.attempts.length : Number(result.tried || 0);
  return tried > 1 ? `${base}（已尝试 ${tried} 个日历）` : base;
}

export function rearmAllReminders() {
  return rearmReminders();
}

/** Opens the app's notification-channel page (importance / sound / banner). */
export function openNotificationChannelPage() {
  return openNotificationChannel();
}

/**
 * Records an item in the in-app notification centre (「我的 → 通知」).
 * Until now nothing ever wrote here, so the list was always empty.
 */
export function addNotification({ title, detail = "", type = "info", key = "" }) {
  if (!state.data) return null;
  const list = state.data.notifications || [];
  // Same event + same minute should not pile up when the app is reopened.
  if (key && list.some((n) => n.key === key)) return null;
  const item = {
    id: uid("ntf"),
    key: key || undefined,
    title: String(title || "提醒"),
    detail: String(detail || ""),
    type,
    read: false,
    created_at: ymdhm(new Date()),
  };
  state.data.notifications = [item, ...list].slice(0, 120);
  saveLocal();
  emit("notifications");
  return item;
}

export function markNotificationsRead() {
  if (!state.data) return;
  state.data.notifications = (state.data.notifications || []).map((n) => ({ ...n, read: true }));
  saveLocal();
  emit("notifications");
}

export function clearNotifications() {
  if (!state.data) return;
  state.data.notifications = [];
  saveLocal();
  emit("notifications");
}

/**
 * Shows a notification in the system tray. Inside the app we go through the
 * native NotificationManager (same channel as scheduled reminders) instead of
 * the Web Notifications API, so behaviour is identical whether the app is open
 * or closed. Every push is also recorded in the in-app通知 center.
 */
export function pushSystemNotification(title, body, id, options = {}) {
  addNotification({
    title: title || "日程提醒",
    detail: body || "",
    type: options.type || "reminder",
    key: options.key || `notif:${id}:${new Date().toISOString().slice(0, 16)}`,
  });
  if (isNative() && notifyNow(title, body, id)) return true;
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      new Notification(title, { body, tag: String(id || title) });
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

export function cancelReminder(ev) {
  if (!isNative()) return;
  cancelNativeReminder(hashId(ev.id));
}

/* ------------------------------ helpers ------------------------------ */

function parsePromptLocal(prompt) {
  return { parsed: { tasks: [] } };
}

function validateExternalPlan(llmPlan, localPlan) {
  if (!llmPlan || !Array.isArray(llmPlan.blocks)) {
    llmPlan.blocks = localPlan.blocks;
    llmPlan.summary = localPlan.summary;
  }
  llmPlan.range_start = localPlan.range_start;
  llmPlan.range_end = localPlan.range_end;
  return llmPlan;
}

function hashId(value) {
  let h = 0;
  const text = String(value || "");
  for (let i = 0; i < text.length; i += 1) {
    h = (h * 31 + text.charCodeAt(i)) % 2147483647;
  }
  return h;
}

function shiftDay(value, days) {
  const d = parseDate(value);
  if (!d) return value;
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/* ------------------------------ listeners ------------------------------ */

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emit(reason = "") {
  for (const fn of listeners) fn(reason);
}

/* ------------------------------ reset ------------------------------ */

export function resetAll() {
  localStorage.removeItem(KEY);
  state.data = defaultState();
  state.plan = null;
  state.ready = true;
  saveLocal();
  emit("state");
}
