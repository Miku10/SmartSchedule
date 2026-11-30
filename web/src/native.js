/* Native shell bridge (Android APK / iOS WebView).
 *
 * In a browser everything here reports "unavailable" and the app falls back to
 * the server-side integrations. Inside the packaged app the native layer owns
 * reminders (exact alarms) and the phone's own calendar, which a browser can
 * never reach.
 */

const native = typeof window !== "undefined" ? window.SmartScheduleNative : undefined;

export function isNative() {
  return !!(native && typeof native.platform === "function");
}

export function platform() {
  try {
    return isNative() ? native.platform() : "web";
  } catch {
    return "web";
  }
}

export function hasCalendarPermission() {
  try {
    return isNative() ? !!native.hasCalendarPermission() : false;
  } catch {
    return false;
  }
}

/**
 * Requests calendar permission through the system dialog. Returns true if
 * already granted or the request succeeds. The result is also pushed back via
 * window.__onCalendarPermission(granted) when the dialog closes.
 */
export function requestCalendarPermission() {
  if (!isNative() || typeof native.requestCalendarPermission !== "function") {
    return hasCalendarPermission();
  }
  try {
    return !!native.requestCalendarPermission();
  } catch {
    return false;
  }
}

/** List the device calendars (Android provider calendars). */
export function deviceCalendars() {
  try {
    if (!isNative() || typeof native.deviceCalendars !== "function") return [];
    const raw = native.deviceCalendars();
    const list = JSON.parse(raw || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function callJson(method, arg) {
  if (!isNative() || typeof native[method] !== "function") {
    throw new Error("当前环境不支持读写手机日历");
  }
  const raw = native[method](arg);
  let data = null;
  try {
    data = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    data = null;
  }
  if (!data) throw new Error("手机日历没有返回结果");
  return data;
}

/**
 * Writes an event into the phone calendar. Returns
 * { ok, eventId, calendarId, calendarName } or throws with the native reason.
 */
export function writeDeviceCalendarDetailed({ title, description = "", location = "", start, end, allDay = false, reminderMinutes = 10, calendarId = 0 }) {
  const data = callJson("writeCalendar", JSON.stringify({
    title: String(title || ""),
    description: String(description || ""),
    location: String(location || ""),
    start: start.getTime(),
    end: end.getTime(),
    allDay: !!allDay,
    reminderMinutes: Number.isFinite(reminderMinutes) ? reminderMinutes : 10,
    calendarId: Number(calendarId) || 0,
  }));
  if (!data.ok) {
    const err = new Error(data.message || "写入手机日历失败");
    err.code = data.error || "write_failed";
    throw err;
  }
  return data;
}

export function updateDeviceCalendarDetailed({ eventId, title, description = "", location = "", start, end, allDay = false, reminderMinutes = 10 }) {
  const data = callJson("updateCalendar", JSON.stringify({
    eventId: Number(eventId) || 0,
    title: String(title || ""),
    description: String(description || ""),
    location: String(location || ""),
    start: start.getTime(),
    end: end.getTime(),
    allDay: !!allDay,
    reminderMinutes: Number.isFinite(reminderMinutes) ? reminderMinutes : 10,
  }));
  if (!data.ok) {
    const err = new Error(data.message || "更新手机日历失败");
    err.code = data.error || "update_failed";
    throw err;
  }
  return data;
}

export function deleteDeviceCalendarDetailed(eventId) {
  const data = callJson("deleteCalendar", Number(eventId) || 0);
  if (!data.ok) {
    const err = new Error(data.message || "删除手机日历日程失败");
    err.code = data.error || "delete_failed";
    throw err;
  }
  return data;
}

/** Calendar the user picked for new events (0 = let Android decide). */
export function preferredCalendarId() {
  try {
    if (!isNative() || typeof native.preferredCalendar !== "function") return 0;
    return Number(native.preferredCalendar()) || 0;
  } catch {
    return 0;
  }
}

export function setPreferredCalendarId(id) {
  try {
    if (!isNative() || typeof native.setPreferredCalendar !== "function") return false;
    return !!native.setPreferredCalendar(Number(id) || 0);
  } catch {
    return false;
  }
}

/** Which system switches still block reminders / calendar sync. */
export function systemStatus() {
  try {
    if (!isNative() || typeof native.systemStatus !== "function") return null;
    return JSON.parse(native.systemStatus() || "null");
  } catch {
    return null;
  }
}

export function deviceInfo() {
  try {
    if (!isNative() || typeof native.deviceInfo !== "function") return null;
    return JSON.parse(native.deviceInfo() || "null");
  } catch {
    return null;
  }
}

/** Opens a system screen: exactAlarm | battery | install | notifications | app. */
export function openSystemSetting(which) {
  try {
    if (!isNative() || typeof native.openSystemSetting !== "function") return false;
    return !!native.openSystemSetting(String(which || "app"));
  } catch {
    return false;
  }
}

/** Read device-calendar events inside [start, end] as Date objects. */
export function readDeviceCalendar(start, end) {
  if (!isNative() || typeof native.readCalendar !== "function") return [];
  try {
    const raw = native.readCalendar(start.getTime(), end.getTime());
    const list = JSON.parse(raw || "[]");
    if (!Array.isArray(list)) return [];
    if (list.length && list[0] && list[0].error) {
      const err = new Error(list[0].message || "读取系统日历失败");
      err.code = list[0].error;
      throw err;
    }
    return list.map((item) => ({
      id: `device_${item.calendarId}_${item.eventId}_${item.startMillis}`,
      eventId: item.eventId,
      title: item.title || "(无标题)",
      description: item.description || "",
      location: item.location || "",
      start_at: toLocalISO(item.startMillis),
      end_at: toLocalISO(item.endMillis),
      all_day: !!item.allDay,
      calendar_id: "cal_device",
      workspace_id: "ws_personal",
      calendar_name: item.calendarName || "手机日历",
      color: item.color ? `#${(Number(item.color) & 0xffffff).toString(16).padStart(6, "0")}` : undefined,
      source: "device",
      read_only: 0,
      recurrence: item.rrule ? { freq: "custom", rrule: item.rrule } : null,
    }));
  } catch (err) {
    if (err && err.code) throw err;
    return [];
  }
}

/** Schedule an exact local reminder; survives the app being closed. */
export function scheduleNativeReminder({ at, title, body = "", id }) {
  if (!isNative() || typeof native.scheduleReminder !== "function") return false;
  try {
    return !!native.scheduleReminder(at.getTime(), String(title || ""), String(body || ""), Number(id) || 0);
  } catch {
    return false;
  }
}

/**
 * Same as scheduleNativeReminder but reports whether the alarm is exact and
 * whether notifications are allowed — the UI uses it to explain silence.
 */
export function scheduleNativeReminderEx({ at, title, body = "", id }) {
  if (!isNative()) return null;
  try {
    if (typeof native.scheduleReminderEx === "function") {
      return JSON.parse(native.scheduleReminderEx(at.getTime(), String(title || ""), String(body || ""), Number(id) || 0));
    }
    return { ok: scheduleNativeReminder({ at, title, body, id }), exact: true, notifications: true };
  } catch {
    return null;
  }
}

/** Reminder health: { notifications, exactAlarm, pending }. */
export function reminderStatus() {
  if (!isNative() || typeof native.reminderStatus !== "function") return null;
  try {
    return JSON.parse(native.reminderStatus() || "null");
  } catch {
    return null;
  }
}

/** Fires a test notification in 5 seconds. */
export function testReminder() {
  if (!isNative() || typeof native.testReminder !== "function") return null;
  try {
    return JSON.parse(native.testReminder() || "null");
  } catch {
    return null;
  }
}

/** Re-arms every stored reminder (after a reboot / update / ROM cleanup). */
export function rearmReminders() {
  if (!isNative() || typeof native.rearmReminders !== "function") return null;
  try {
    return JSON.parse(native.rearmReminders() || "null");
  } catch {
    return null;
  }
}

/** Posts a real system notification immediately (used while the app is open). */
export function notifyNow(title, body, id) {
  if (!isNative() || typeof native.notifyNow !== "function") return false;
  try {
    return !!native.notifyNow(String(title || ""), String(body || ""), Number(id) || 0);
  } catch {
    return false;
  }
}

/** Opens the app's notification channel page (importance / sound switches). */
export function openNotificationChannel() {
  if (!isNative() || typeof native.openNotificationChannel !== "function") return false;
  try {
    return !!JSON.parse(native.openNotificationChannel() || "null")?.ok;
  } catch {
    return false;
  }
}

/** Calendar provider diagnostics: permission, calendars, writable count. */
export function diagnoseCalendar() {
  if (!isNative() || typeof native.diagnoseCalendar !== "function") return null;
  try {
    return JSON.parse(native.diagnoseCalendar() || "null");
  } catch {
    return null;
  }
}

/** Writes a short test event two minutes from now; returns the native result. */
export function writeTestCalendarEvent() {
  if (!isNative() || typeof native.writeTestEvent !== "function") return null;
  try {
    return JSON.parse(native.writeTestEvent() || "null");
  } catch (err) {
    return { ok: false, error: "exception", message: String(err.message || err) };
  }
}

/* --------------------------- durable data store --------------------------- */

/**
 * Reads the data file kept by the native shell. Returns null in a browser or
 * when nothing has been written yet.
 */
export function readNativeStore() {
  if (!isNative() || typeof native.readStore !== "function") return null;
  try {
    const raw = native.readStore();
    return raw && raw.trim() ? raw : null;
  } catch {
    return null;
  }
}

/** Persists the data file through the native shell. Returns true on success. */
export function writeNativeStore(text) {
  if (!isNative() || typeof native.writeStore !== "function") return false;
  try {
    return !!native.writeStore(String(text || ""));
  } catch {
    return false;
  }
}

export function nativeStorePath() {
  if (!isNative() || typeof native.storePath !== "function") return "";
  try {
    return String(native.storePath() || "");
  } catch {
    return "";
  }
}

export function cancelNativeReminder(id) {
  if (!isNative() || typeof native.cancelReminder !== "function") return;
  try {
    native.cancelReminder(Number(id) || 0);
  } catch {
    /* ignore */
  }
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function toLocalISO(millis) {
  const d = new Date(millis);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ------------------------------ app update ------------------------------ */

/**
 * Updates ship through GitHub Releases only. The packaged shell owns the whole
 * flow (version check, download, installer); the web layer just triggers it.
 */
export function updateRepo() {
  return "Miku10/SmartSchedule";
}

/**
 * Latest release info from GitHub. Primary path is the Service Worker proxy
 * (/github-update/latest) — SW fetch is not subject to CORS or the
 * unauthenticated API rate limit. Falls back to the API, then to direct HTML
 * parsing if SW is unavailable.
 */
export async function checkAppVersion() {
  const viaSw = await checkAppVersionViaSw();
  if (viaSw) return viaSw;
  const apiResult = await checkAppVersionApi();
  if (apiResult) return apiResult;
  return checkAppVersionHtml();
}

async function checkAppVersionViaSw() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    const controller = await navigator.serviceWorker.ready;
    const resp = await fetch("/github-update/latest?repo=" + encodeURIComponent("Miku10/SmartSchedule"), {
      headers: { Accept: "application/json" },
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data.version_name || !data.apk_url) return null;
    return {
      version_name: data.version_name,
      version_code: Number(data.version_code) || versionCodeOf(data.version_name),
      notes: "",
      size: 0,
      apk_url: data.apk_url,
      published_at: "",
      source: "github",
    };
  } catch {
    return null;
  }
}

async function checkAppVersionApi() {
  try {
    const resp = await fetch("https://api.github.com/repos/Miku10/SmartSchedule/releases/latest", {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!resp.ok) return null;
    const json = await resp.json();
    const tag = String(json.tag_name || "");
    const version = tag.replace(/^v/i, "");
    const assets = Array.isArray(json.assets) ? json.assets : [];
    const apk = assets.find((a) => String(a.name || "").toLowerCase().endsWith(".apk"));
    if (!version || !apk) return null;
    return {
      version_name: version,
      version_code: versionCodeOf(version),
      notes: json.body || "",
      size: apk.size || 0,
      apk_url: apk.browser_download_url || "",
      published_at: json.published_at || "",
      source: "github",
    };
  } catch {
    return null;
  }
}

/**
 * Fallback: follow the /releases/latest redirect and parse the tag + APK link
 * from the HTML. GitHub's HTML pages are not rate-limited like the API.
 */
async function checkAppVersionHtml() {
  try {
    const resp = await fetch("https://github.com/Miku10/SmartSchedule/releases/latest", { redirect: "follow" });
    if (!resp.ok || !resp.url) return null;
    const html = await resp.text();
    const tagMatch = resp.url.match(/releases\/tag\/(v[\d.]+)/i);
    const version = (tagMatch ? tagMatch[1] : "").replace(/^v/i, "");
    if (!version) return null;
    const apkMatch = html.match(/href="([^"]+\/releases\/download\/[^"]+\.apk[^"]*)"/i);
    const apkUrl = apkMatch ? apkMatch[1] : "";
    if (!apkUrl) return null;
    return {
      version_name: version,
      version_code: versionCodeOf(version),
      notes: "",
      size: 0,
      apk_url: apkUrl,
      published_at: "",
      source: "github",
    };
  } catch {
    return null;
  }
}

/** "1.2.3" -> 10203, matching the native comparison. */
export function versionCodeOf(version) {
  const parts = String(version || "").split(/[.\-+]/);
  const nums = [0, 0, 0];
  for (let i = 0; i < 3; i += 1) {
    const digits = String(parts[i] ?? "0").replace(/[^0-9]/g, "");
    nums[i] = digits ? Number(digits) : 0;
  }
  return nums[0] * 10000 + nums[1] * 100 + nums[2];
}

/** Ask the native shell to run its own update flow (download + install). */
export function requestNativeUpdate() {
  if (!native || typeof native.checkForUpdate !== "function") return false;
  try {
    native.checkForUpdate();
    return true;
  } catch {
    return false;
  }
}

/** Shell version, only meaningful inside the packaged app. */
export function appVersion() {
  if (!native || typeof native.appVersion !== "function") return null;
  try {
    return native.appVersion();
  } catch {
    return null;
  }
}
