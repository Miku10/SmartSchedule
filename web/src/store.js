/* Central app state: server snapshot, filters, and mutation helpers. */

import { api, toast, today, uid, ymdhm, parseDate } from "./utils.js";
import {
  deviceCalendars as nativeDeviceCalendars,
  hasCalendarPermission,
  isNative,
  readDeviceCalendar,
  writeDeviceCalendar,
  scheduleNativeReminder,
  cancelNativeReminder,
} from "./native.js";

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
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emit(reason = "") {
  for (const fn of listeners) fn(reason);
}

export async function loadState({ silent = false } = {}) {
  try {
    const data = await api("/api/state");
    state.data = data;
    state.ready = true;
    state.offline = false;
    if (!silent) emit("state");
    return data;
  } catch (err) {
    state.offline = true;
    if (!silent) {
      toast(`无法连接服务器：${err.message}`, { type: "err" });
      emit("state");
    }
    throw err;
  } finally {
    refreshDeviceCalendar();
  }
}

/* --------------------------- device calendar --------------------------- */

export function nativeAvailable() {
  return isNative();
}

export function deviceCalendarReady() {
  return isNative() && hasCalendarPermission();
}

export function deviceCalendars() {
  try {
    return nativeDeviceCalendars();
  } catch {
    return [];
  }
}

/**
 * Pull the phone's own calendar into `state.deviceEvents`. Only meaningful
 * inside the packaged app; in a browser it is a no-op.
 */
export function refreshDeviceCalendar({ silent = true } = {}) {
  if (!deviceCalendarReady()) {
    state.deviceEvents = [];
    return;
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
    if (!silent) emit("device-calendar");
  } catch (err) {
    state.deviceEvents = [];
    state.deviceCalendarError = err.message || "读取手机日历失败";
    if (!silent) toast(state.deviceCalendarError, { type: "err" });
  }
}

export function isDeviceEvent(ev) {
  return ev && ev.source === "device";
}

/** Write an event into the phone calendar and mirror it into app state. */
export function saveToDeviceCalendar(payload) {
  const start = parseDate(payload.start_at);
  const end = parseDate(payload.end_at);
  if (!start || !end) throw new Error("时间格式不正确");
  const eventId = writeDeviceCalendar({
    title: payload.title,
    description: payload.description || "",
    location: payload.location || "",
    start,
    end,
    allDay: !!payload.all_day,
    reminderMinutes: payload.reminder_minutes == null ? 10 : Number(payload.reminder_minutes),
  });
  const local = {
    ...payload,
    id: `device_${eventId}`,
    eventId,
    source: "device",
    calendar_id: "cal_device",
    read_only: false,
    created_at: ymdhm(new Date()),
    updated_at: ymdhm(new Date()),
  };
  state.deviceEvents = [...state.deviceEvents, local];
  emit("events");
  return local;
}

/** Native exact-alarm reminder so it fires with the app closed. */
export function scheduleReminder(ev) {
  if (!isNative()) return false;
  const start = parseDate(ev.start_at);
  if (!start) return false;
  const lead = ev.reminder_minutes == null ? 10 : Number(ev.reminder_minutes);
  const at = new Date(start.getTime() - lead * 60000);
  if (at.getTime() <= Date.now()) return false;
  return scheduleNativeReminder({
    at,
    title: ev.title,
    body: `${ev.start_at.slice(11, 16)} 开始${ev.location ? ` · ${ev.location}` : ""}`,
    id: hashId(ev.id),
  });
}

export function cancelReminder(ev) {
  if (!isNative()) return;
  cancelNativeReminder(hashId(ev.id));
}

function hashId(value) {
  let h = 0;
  const text = String(value || "");
  for (let i = 0; i < text.length; i += 1) {
    h = (h * 31 + text.charCodeAt(i)) % 2147483647;
  }
  return h;
}

export function settings() {
  return state.data?.settings || {};
}

export function workspaces() {
  return state.data?.workspaces || [];
}

export function workspace(id) {
  return workspaces().find((w) => w.id === id) || workspaces()[0] || { id: "ws_personal", name: "个人", type: "personal", color: "#3B6FF5" };
}

export function workspaceType(id) {
  return workspace(id).type;
}

export function workspaceColor(id) {
  return workspace(id).color;
}

export function calendars() {
  return state.data?.calendars || [];
}

export function calendar(id) {
  return calendars().find((c) => c.id === id);
}

export function events() {
  const base = state.data?.events || [];
  const device = state.deviceEvents || [];
  return device.length ? [...base, ...device] : base;
}

export function tasks() {
  return state.data?.tasks || [];
}

export function providers() {
  return state.data?.providers || [];
}

export function connections() {
  return state.data?.connections || [];
}

export function notifications() {
  return state.data?.notifications || [];
}

export function official() {
  return state.data?.official || { enabled: false, features: [] };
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
  if (isDeviceEvent(ev)) return true;
  const wss = activeWorkspaces();
  const cals = activeCalendars();
  if (wss.length && !wss.includes(ev.workspace_id)) return false;
  if (cals.length && !cals.includes(ev.calendar_id)) return false;
  return true;
}

export function toggleFilter(kind, id) {
  const set = state.filters[kind];
  if (!set) return;
  if (set.has(id)) set.delete(id);
  else set.add(id);
  emit("filters");
}

export function clearFilters() {
  state.filters.workspaces.clear();
  state.filters.calendars.clear();
  emit("filters");
}

/* ------------------------------ mutations ------------------------------ */

export async function createEvent(payload) {
  const res = await api("/api/events", { method: "POST", body: payload });
  state.data.events.push(res.event);
  state.data.events.sort((a, b) => a.start_at.localeCompare(b.start_at));
  await refreshStats();
  emit("events");
  return res.event;
}

export async function updateEvent(id, payload) {
  const res = await api(`/api/events/${id}`, { method: "PATCH", body: payload });
  const idx = state.data.events.findIndex((e) => e.id === id);
  if (idx >= 0) state.data.events[idx] = res.event;
  state.data.events.sort((a, b) => a.start_at.localeCompare(b.start_at));
  await refreshStats();
  emit("events");
  return res.event;
}

export async function deleteEvent(id, scope = "all", occurrence = null) {
  const qs = new URLSearchParams({ scope });
  if (occurrence) qs.set("occurrence", occurrence);
  await api(`/api/events/${id}?${qs.toString()}`, { method: "DELETE" });
  if (scope === "single" && occurrence) {
    const ev = state.data.events.find((e) => e.id === id);
    if (ev) {
      ev.exdates = [...(ev.exdates || []), occurrence.slice(0, 10)];
    }
  } else {
    state.data.events = state.data.events.filter((e) => e.id !== id);
  }
  await refreshStats();
  emit("events");
}

export async function duplicateEvent(id) {
  const res = await api(`/api/events/${id}/duplicate`, { method: "POST" });
  state.data.events.push(res.event);
  emit("events");
  return res.event;
}

export async function createTask(payload) {
  const res = await api("/api/tasks", { method: "POST", body: payload });
  state.data.tasks.unshift(res.task);
  await refreshStats();
  emit("tasks");
  return res.task;
}

export async function updateTask(id, payload) {
  const res = await api(`/api/tasks/${id}`, { method: "PATCH", body: payload });
  const idx = state.data.tasks.findIndex((t) => t.id === id);
  if (idx >= 0) state.data.tasks[idx] = res.task;
  await refreshStats();
  emit("tasks");
  return res.task;
}

export async function deleteTask(id) {
  await api(`/api/tasks/${id}`, { method: "DELETE" });
  state.data.tasks = state.data.tasks.filter((t) => t.id !== id);
  await refreshStats();
  emit("tasks");
}

export async function completeTask(id, done = true) {
  const res = await api(`/api/tasks/${id}/complete`, { method: "POST", body: { done } });
  const idx = state.data.tasks.findIndex((t) => t.id === id);
  if (idx >= 0) state.data.tasks[idx] = res.task;
  await refreshStats();
  emit("tasks");
  return res.task;
}

export async function saveSettings(patch) {
  const res = await api("/api/settings", { method: "PATCH", body: patch });
  state.data.settings = res.settings;
  emit("settings");
  return res.settings;
}

export async function refreshStats() {
  try {
    const data = await api("/api/state");
    state.data.stats = data.stats;
    state.data.notifications = data.notifications;
    state.data.official = data.official;
  } catch {
    /* keep the previous stats on transient errors */
  }
}

export async function requestPlan(payload) {
  state.planLoading = true;
  emit("plan");
  try {
    const res = await api("/api/ai/plan", { method: "POST", body: payload });
    state.plan = res.plan;
    return res.plan;
  } finally {
    state.planLoading = false;
    emit("plan");
  }
}

export async function applyPlan(planId, blocks) {
  const res = await api("/api/ai/apply", { method: "POST", body: { plan_id: planId, blocks } });
  await loadState({ silent: true });
  emit("events");
  return res;
}

/* ------------------------------ selectors ------------------------------ */

export function eventsForDay(dayKey) {
  const out = [];
  for (const ev of events()) {
    if (!isVisibleEvent(ev)) continue;
    for (const inst of expand(ev, dayKey)) out.push(inst);
  }
  return out.sort((a, b) => a.start_at.localeCompare(b.start_at));
}

const WEEKDAY_CODES = [0, 1, 2, 3, 4, 5, 6];

function occursOn(ev, dayKey) {
  const rec = ev.recurrence;
  const base = parseDate(ev.start_at);
  const day = parseDate(dayKey);
  if (!base || !day) return false;
  const bd = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  if (!rec) return bd.getTime() === day.getTime();
  if ((ev.exdates || []).includes(dayKey)) return false;
  if (day < bd) return false;
  if (rec.until && dayKey > rec.until) return false;
  const interval = Math.max(1, rec.interval || 1);
  const dayDiff = Math.round((day - bd) / 86400000);
  if (rec.freq === "daily") return dayDiff % interval === 0;
  if (rec.freq === "weekly") {
    if (rec.byWeekday && rec.byWeekday.length) {
      if (!rec.byWeekday.includes(day.getDay() === 0 ? 6 : day.getDay() - 1)) return false;
      const monday = new Date(day);
      monday.setDate(day.getDate() - ((day.getDay() + 6) % 7));
      const baseMonday = new Date(bd);
      baseMonday.setDate(bd.getDate() - ((bd.getDay() + 6) % 7));
      return Math.round((monday - baseMonday) / (86400000 * 7)) % interval === 0;
    }
    return dayDiff % (7 * interval) === 0;
  }
  if (rec.freq === "monthly") {
    if (day.getDate() !== bd.getDate()) return false;
    const months = (day.getFullYear() - bd.getFullYear()) * 12 + day.getMonth() - bd.getMonth();
    return months % interval === 0;
  }
  if (rec.freq === "yearly") {
    return day.getMonth() === bd.getMonth() && day.getDate() === bd.getDate();
  }
  return false;
}

export function expand(ev, dayKey) {
  const base = parseDate(ev.start_at);
  const end = parseDate(ev.end_at);
  if (!base || !end) return [];
  if (!ev.recurrence) {
    const dayStart = parseDate(dayKey);
    const dayEnd = new Date(dayStart.getTime() + 86400000);
    if (end > dayStart && base < dayEnd) {
      return [{ ...ev, instance_id: ev.id, occurrence_start: ev.start_at, start_at: ev.start_at, end_at: ev.end_at, is_recurring: false }];
    }
    return [];
  }
  if (!occursOn(ev, dayKey)) return [];
  const target = parseDate(dayKey);
  const shift = target - new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const s = new Date(base.getTime() + shift);
  const e = new Date(end.getTime() + shift);
  return [{
    ...ev,
    instance_id: `${ev.id}@${dayKey}`,
    occurrence_start: ymdhm(s),
    start_at: ymdhm(s),
    end_at: ymdhm(e),
    is_recurring: true,
  }];
}

export function tasksDueOn(dayKey) {
  return tasks().filter((t) => t.due_at && t.due_at.slice(0, 10) === dayKey);
}

export function openTasks() {
  return tasks().filter((t) => t.status !== "done");
}

export function unreadCount() {
  return notifications().filter((n) => !n.read_at).length;
}
