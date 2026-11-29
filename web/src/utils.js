/* Shared helpers: dates, formatting, lunar calendar, API client, toasts. */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export const pad = (n) => String(n).padStart(2, "0");

export function parseDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  const text = String(value).replace(" ", "T");
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
}

export function ymd(date) {
  const d = parseDate(date) || new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function ymdhm(date) {
  const d = parseDate(date) || new Date();
  return `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function today() {
  return ymd(new Date());
}

export function addDays(date, days) {
  const d = new Date(parseDate(date) || new Date());
  d.setDate(d.getDate() + days);
  return d;
}

export function startOfWeek(date, weekStart = 1) {
  const d = new Date(parseDate(date) || new Date());
  d.setHours(0, 0, 0, 0);
  const diff = (d.getDay() - weekStart + 7) % 7;
  d.setDate(d.getDate() - diff);
  return d;
}

export function endOfWeek(date, weekStart = 1) {
  return addDays(startOfWeek(date, weekStart), 6);
}

export function startOfMonth(date) {
  const d = new Date(parseDate(date) || new Date());
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

export function daysInMonth(year, month) {
  return new Date(year, month + 1, 0).getDate();
}

export function minutesOfDay(value) {
  const d = parseDate(value);
  return d ? d.getHours() * 60 + d.getMinutes() : 0;
}

export function minutesBetween(a, b) {
  const da = parseDate(a);
  const db = parseDate(b);
  if (!da || !db) return 0;
  return Math.max(0, Math.round((db - da) / 60000));
}

export function fmtTime(value) {
  const d = parseDate(value);
  if (!d) return "";
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtRange(start, end, allDay) {
  if (allDay) return "全天";
  return `${fmtTime(start)} – ${fmtTime(end)}`;
}

export function fmtDuration(minutes) {
  const m = Math.max(0, Math.round(minutes || 0));
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} 小时 ${rest} 分钟` : `${h} 小时`;
}

export function fmtDateCN(date, opts = {}) {
  const d = parseDate(date) || new Date();
  const weekday = "日一二三四五六"[d.getDay()];
  if (opts.withWeekday === false) return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 周${weekday}`;
}

export function fmtDateShort(date) {
  const d = parseDate(date);
  if (!d) return "";
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function relativeDay(date, base = new Date()) {
  const a = ymd(date);
  const b = ymd(base);
  const diff = Math.round((parseDate(a) - parseDate(b)) / 86400000);
  if (diff === 0) return "今天";
  if (diff === 1) return "明天";
  if (diff === 2) return "后天";
  if (diff === -1) return "昨天";
  if (diff === -2) return "前天";
  if (diff > 0 && diff < 7) return `${diff} 天后`;
  if (diff < 0 && diff > -7) return `${-diff} 天前`;
  return fmtDateShort(a);
}

export function fmtDue(value) {
  if (!value) return "";
  const d = parseDate(value);
  const now = new Date();
  const diff = Math.round((parseDate(ymd(d)) - parseDate(ymd(now))) / 86400000);
  const time = fmtTime(d);
  if (diff < 0) return `逾期 ${-diff} 天 · ${time}`;
  if (diff === 0) return `今天 ${time}`;
  if (diff === 1) return `明天 ${time}`;
  if (diff < 7) return `${relativeDay(d)} ${time}`;
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${time}`;
}

export function greeting() {
  const h = new Date().getHours();
  if (h < 5) return "夜深了";
  if (h < 9) return "早上好";
  if (h < 12) return "上午好";
  if (h < 14) return "中午好";
  if (h < 18) return "下午好";
  if (h < 22) return "晚上好";
  return "夜深了";
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Darken a #rrggbb colour until white text on it reaches ≥4.5:1 contrast. */
export function darken(hex, amount = 0.28) {
  const m = String(hex || "").match(/^#?([0-9a-f]{6})$/i);
  if (!m) return hex || "#3B6FF5";
  const num = parseInt(m[1], 16);
  const base = { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  let k = amount;
  let out = base;
  for (let i = 0; i < 14; i += 1) {
    out = {
      r: Math.round(base.r * (1 - k)),
      g: Math.round(base.g * (1 - k)),
      b: Math.round(base.b * (1 - k)),
    };
    const ratio = 1.05 / (lum(out) + 0.05);
    if (ratio >= 4.6) break;
    k += 0.06;
  }
  return `#${((1 << 24) + (out.r << 16) + (out.g << 8) + out.b).toString(16).slice(1)}`;
}

export function uid(prefix = "id") {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

/* ------------------------------- lunar ------------------------------- */

const LUNAR_INFO = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2,
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977,
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970,
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950,
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557,
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0,
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0,
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6,
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570,
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x05ac0, 0x0ab60, 0x096d5, 0x092e0,
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5,
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530,
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0,
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0,
  0x092e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4,
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0,
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160,
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252,
  0x0d520,
];

const LUNAR_MONTHS = ["正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "冬", "腊"];
const LUNAR_DAYS = [
  "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
  "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
  "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
];
const SOLAR_TERMS = ["小寒", "大寒", "立春", "雨水", "惊蛰", "春分", "清明", "谷雨", "立夏", "小满",
  "芒种", "夏至", "小暑", "大暑", "立秋", "处暑", "白露", "秋分", "寒露", "霜降", "立冬", "小雪",
  "大雪", "冬至"];

function leapMonth(y) { return LUNAR_INFO[y - 1900] & 0xf; }
function leapDays(y) { return leapMonth(y) ? (LUNAR_INFO[y - 1900] & 0x10000 ? 30 : 29) : 0; }
function monthDays(y, m) { return LUNAR_INFO[y - 1900] & (0x10000 >> m) ? 30 : 29; }
function lunarYearDays(y) {
  let sum = 348;
  for (let i = 0x8000; i > 0x8; i >>= 1) sum += LUNAR_INFO[y - 1900] & i ? 1 : 0;
  return sum + leapDays(y);
}

export function lunarDate(date) {
  const d = parseDate(date) || new Date();
  let offset = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1900, 0, 31)) / 86400000);
  let year = 1900;
  while (year < 2101 && offset >= lunarYearDays(year)) {
    offset -= lunarYearDays(year);
    year += 1;
  }
  const leap = leapMonth(year);
  let isLeap = false;
  let month = 1;
  while (month < 13) {
    let days;
    if (leap && month === leap + 1 && !isLeap) {
      days = leapDays(year);
      isLeap = true;
      month -= 1;
    } else {
      days = monthDays(year, month);
    }
    if (offset < days) break;
    offset -= days;
    if (isLeap && month === leap) isLeap = false;
    month += 1;
  }
  const day = offset + 1;
  // Solar term approximation (within a day for display purposes).
  const termIndex = solarTermIndex(d);
  return {
    month: LUNAR_MONTHS[(month - 1 + 12) % 12],
    day: LUNAR_DAYS[day - 1] || "",
    isLeap,
    label: `${isLeap ? "闰" : ""}${LUNAR_MONTHS[(month - 1 + 12) % 12]}月${LUNAR_DAYS[day - 1] || ""}`,
    short: day === 1 ? `${LUNAR_MONTHS[(month - 1 + 12) % 12]}月` : LUNAR_DAYS[day - 1],
    term: termIndex >= 0 ? SOLAR_TERMS[termIndex] : "",
  };
}

function solarTermIndex(d) {
  const base = [6, 21];
  const month = d.getMonth();
  const day = d.getDate();
  const approxA = base[0] + (month === 0 ? 0 : 0);
  // Rough term dates: the 5th/6th and 20th/21st of each month.
  if (day === 5 || day === 6) return month * 2;
  if (day === 20 || day === 21) return month * 2 + 1;
  return -1;
}

/* ------------------------------- API ------------------------------- */

const API_BASE = "";

export async function api(path, { method = "GET", body, form } = {}) {
  const init = { method, headers: {} };
  if (form) {
    init.body = form;
  } else if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const resp = await fetch(API_BASE + path, init);
  const text = await resp.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!resp.ok) {
    const message = (data && (data.error || data.message)) || `请求失败（${resp.status}）`;
    const err = new Error(message);
    err.status = resp.status;
    err.data = data;
    throw err;
  }
  return data;
}

/* ------------------------------- toasts ------------------------------- */

let toastHost = null;

export function mountToasts(host) {
  toastHost = host;
}

export function toast(message, { type = "", action, onAction, duration = 3200 } = {}) {
  if (!toastHost) return;
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  const span = document.createElement("span");
  span.textContent = message;
  el.appendChild(span);
  if (action) {
    const btn = document.createElement("button");
    btn.textContent = action;
    btn.addEventListener("click", () => {
      onAction?.();
      el.remove();
    });
    el.appendChild(btn);
  }
  toastHost.appendChild(el);
  setTimeout(() => {
    el.style.transition = "opacity .2s ease, transform .2s ease";
    el.style.opacity = "0";
    el.style.transform = "translateY(8px)";
    setTimeout(() => el.remove(), 220);
  }, duration);
}

export function haptic(ms = 8) {
  if (navigator.vibrate) navigator.vibrate(ms);
}

export function debounce(fn, wait = 220) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}
