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

/** Write an event into the phone calendar. Returns the provider event id. */
export function writeDeviceCalendar({ title, description = "", location = "", start, end, allDay = false, reminderMinutes = 10 }) {
  if (!isNative() || typeof native.writeCalendar !== "function") {
    throw new Error("当前环境不支持写入手机日历");
  }
  const id = native.writeCalendar(
    String(title || ""),
    String(description || ""),
    String(location || ""),
    start.getTime(),
    end.getTime(),
    !!allDay,
    Number.isFinite(reminderMinutes) ? reminderMinutes : 10,
  );
  if (id === -2) throw new Error("未授予日历权限");
  if (id < 0) throw new Error("写入手机日历失败");
  return id;
}

/** Updates an existing system-calendar event. Returns true on success. */
export function updateDeviceCalendar({ eventId, title, description = "", location = "", start, end, allDay = false, reminderMinutes = 10 }) {
  if (!isNative() || typeof native.updateCalendar !== "function") {
    throw new Error("当前环境不支持更新手机日历");
  }
  const ok = native.updateCalendar(
    Number(eventId) || 0,
    String(title || ""),
    String(description || ""),
    String(location || ""),
    start.getTime(),
    end.getTime(),
    !!allDay,
    Number.isFinite(reminderMinutes) ? reminderMinutes : 10,
  );
  if (!ok) throw new Error("更新手机日历失败");
  return ok;
}

/** Deletes an event from the system calendar. Returns true on success. */
export function deleteDeviceCalendar(eventId) {
  if (!isNative() || typeof native.deleteCalendar !== "function") {
    throw new Error("当前环境不支持删除手机日历事件");
  }
  return !!native.deleteCalendar(Number(eventId) || 0);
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
