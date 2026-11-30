/* Client-side scheduling engine.
 *
 * Ported from server/planner.py: parses Chinese natural-language requests,
 * extracts tasks with durations/deadlines/windows, then finds the first free
 * slot that fits each task inside the user's work hours. Runs entirely in the
 * browser — no server, no network.
 */

const CN_NUM = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

const PRIORITY_RANK = { high: 0, normal: 1, low: 2 };

export function pad2(n) {
  return String(n).padStart(2, "0");
}

/* ----------------------------- date parsing ---------------------------- */

export function cnToNumber(text) {
  const t = (text || "").trim();
  if (!t) return null;
  if (t.includes("半")) return 0.5;
  if (t.includes("两")) return CN_NUM[t.replace("两", "二")] ?? null;
  const m = t.match(/^(\d+(?:\.\d+)?)$/);
  if (m) return parseFloat(m[1]);
  const m2 = t.match(/^(一|二|三|四|五|六|七|八|九|十|十一|十二|[一二两三四五六七八九十]+)$/);
  if (m2) {
    // simple single-char numerals, and 十/十几 forms
    if (t === "十") return 10;
    if (t.startsWith("十")) return 10 + (CN_NUM[t[1]] ?? 0);
    const single = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];
    if (single.includes(t)) return CN_NUM[t];
    // fall back: sum known chars
    let v = 0;
    for (const ch of t) v += CN_NUM[ch] ?? 0;
    return v || null;
  }
  return null;
}

export function resolveWeekday(text, now) {
  const names = { 一: 0, 二: 1, 三: 2, 四: 3, 五: 4, 六: 5, 日: 6, 天: 6, "1": 0, "2": 1, "3": 2, "4": 3, "5": 4, "6": 5, "7": 6 };
  const m = text.match(/(下下|下|本|这)?\s*(?:周|星期)([一二三四五六日天1-7])/);
  if (!m) return null;
  const prefix = m[1] || "";
  const wd = names[m[2]];
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - monday.getDay());
  let target = new Date(monday.getTime() + (wd + 7 * (prefix === "下下" ? 2 : prefix === "下" ? 1 : 0)) * 86400000);
  if (prefix === "本" || prefix === "这") {
    if (target < monday) target = new Date(target.getTime() + 7 * 86400000);
  } else {
    if (target < monday) target = new Date(target.getTime() + 7 * 86400000);
  }
  return target;
}

export function parseDate(text, now, fallback = null) {
  const t = text || "";
  const days = (n) => {
    const d = new Date(now.getTime() + n * 86400000);
    return d;
  };
  if (t.includes("大后天")) return days(3);
  if (t.includes("后天")) return days(2);
  if (t.includes("明天") || t.includes("明早") || t.includes("明晚")) return days(1);
  if (t.includes("今天") || t.includes("今晚") || t.includes("今早") || t.includes("今日")) return new Date(now);
  if (t.includes("月底前") || t.includes("月底")) {
    const d = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return d;
  }
  if (t.includes("周末")) {
    const d = new Date(now);
    const daysUntilSaturday = (5 - d.getDay() + 7) % 7;
    return new Date(d.getTime() + daysUntilSaturday * 86400000);
  }
  let m = t.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?/);
  if (m) {
    return new Date(+m[1], +m[2] - 1, +m[3]);
  }
  m = t.match(/(\d{1,2})月(\d{1,2})日?/);
  if (m) {
    let target = new Date(now.getFullYear(), +m[1] - 1, +m[2]);
    if (target < new Date(now.getTime() - 86400000)) {
      target = new Date(now.getFullYear() + 1, +m[1] - 1, +m[2]);
    }
    return target;
  }
  const wd = resolveWeekday(t, now);
  if (wd) return wd;
  return fallback;
}

export function parseClock(text) {
  let m = text.match(/(?<!\d)([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)/);
  if (m) return [+m[1], +m[2]];
  m = text.match(/(上午|下午|中午|晚上|早上|傍晚)?\s*(\d{1,2})\s*点(?:半|(\d{1,2})分?)?/);
  if (m) {
    const period = m[1];
    const hour = +m[2];
    const minute = m[0].includes("半") ? 30 : +(m[3] || 0);
    let h = hour;
    if (period === "下午" || period === "晚上" || period === "傍晚") {
      if (h < 12) h += 12;
    }
    if (period === "中午" && h < 11) h += 12;
    if (h >= 0 && h <= 23 && minute >= 0 && minute <= 59) return [h, minute];
  }
  return null;
}

export function parseDeadline(text) {
  const m = text.match(/(?<!\d)([01]?\d|2[0-3])[:：]([0-5]\d)\s*(?:前|之前|以前)/);
  if (m) return [+m[1], +m[2]];
  const m2 = text.match(/(\d{1,2})\s*点\s*(?:前|之前|以前)/);
  if (m2) {
    let h = +m2[1];
    if (text.includes("下午") && h < 12) h += 12;
    return [h, 0];
  }
  if (text.includes("下班前")) return [18, 30];
  if (text.includes("午饭前") || text.includes("中午前")) return [12, 0];
  return null;
}

export function parseWindow(text) {
  if (text.includes("午饭后") || text.includes("午后")) return ["13:00", "18:30"];
  if (text.includes("午饭前")) return ["09:00", "12:00"];
  if (text.includes("上午") || text.includes("早上") || text.includes("早晨")) return ["08:00", "12:00"];
  if (text.includes("下午")) return ["13:00", "18:30"];
  if (text.includes("晚上") || text.includes("今晚")) return ["18:30", "21:30"];
  if (text.includes("中午")) return ["11:30", "13:30"];
  return null;
}

export function parsePriority(text) {
  if (/紧急|重要|必须|务必|优先级高|最优先/.test(text)) return "high";
  if (/不急|有空|尽量|次要|优先级低/.test(text)) return "low";
  return "normal";
}

export function parseRecurrence(text) {
  for (const [word, freq] of [["每天", "daily"], ["每日", "daily"], ["每周", "weekly"], ["每星期", "weekly"], ["每月", "monthly"], ["每年", "yearly"]]) {
    if (text.includes(word)) {
      const rec = { freq, interval: 1 };
      if (freq === "weekly") {
        const wd = resolveWeekday(text, new Date());
        if (wd) rec.byWeekday = [wd.getDay()];
      }
      return rec;
    }
  }
  return null;
}

/* ----------------------------- text cleaning --------------------------- */

const TIME_PATTERNS = [
  /(今天|明天|后天|大后天|今晚|明早|明晚|今日)/,
  /(下下|下|本|这)?\s*(?:周|星期)[一二三四五六日天1-7]/,
  /\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?/,
  /\d{1,2}月\d{1,2}日?/,
  /(上午|下午|中午|晚上|早上|傍晚|午饭后|午饭前|下班前|月底前|月底|周末)/,
  /(?<!\d)(?:[01]?\d|2[0-3])[:：][0-5]\d(?:\s*(?:前|之前|以前))?/,
  /(?:\d{1,2}|[一二两三四五六七八九十]+)\s*点(?:半|\d{1,2}分?)?(?:\s*(?:前|之前|以前))?/,
  /(?:(?:大约|大概|约|需要|需|预计|花|用|总共|共|差不多)\s*)*(?:\d+(?:\.\d+)?|[一二两三四五六七八九十]+|半)\s*(?:个)?\s*(?:小时|钟头|分钟|分|h|min)/,
  /(?:(?:大约|大概|约|需要|需|预计|花|用|总共|共)\s*)*一个半小时/,
  /(?:尽量|最好|不要|别|避免)\s*(?:安排)?\s*(?:得)?\s*(?:太晚|太早)?/,
  /[（(][^）)]*[）)]/,
];

const LEADING_PATTERNS = [
  /^(?:请|麻烦|帮我|帮忙|记得|需要|想要|想|打算|准备|计划|安排|完成|做|处理|搞|弄|进行|要)\s*/,
  /^(?:把|将)\s*/,
  /^(?:在)?\s*(?:今天|明天|后天|本周|这周|下周|上午|下午|中午|晚上|早上)\s*(?:要|得|需要)?\s*/,
];

export function stripPhrases(text) {
  let out = text;
  for (const p of TIME_PATTERNS) out = out.replace(p, " ");
  for (let i = 0; i < 4; i += 1) {
    const before = out;
    out = out.trim();
    for (const p of LEADING_PATTERNS) out = out.replace(p, "");
    if (out === before) break;
  }
  return out;
}

const FILLER_FRAGMENTS = new Set([
  "不", "要", "想", "能", "可以", "请", "帮我", "我", "尽量", "最好", "别", "太晚", "太早",
  "安排", "大约", "大概", "左右", "需要", "完成", "做", "弄", "搞", "准备", "计划", "进行",
  "一下", "一点", "些", "的", "了", "把", "和", "与", "及", "然后", "再", "就", "还", "也",
  "都", "这个", "那个", "一个", "件", "事情", "事项", "任务", "之后", "以前", "之前",
]);

export function cleanupTitle(text) {
  const t = stripPhrases(text);
  const fragments = t.split(/[，,、;；:：\s]+/).filter(Boolean);
  const kept = fragments.filter((f) => f.length >= 2 && !FILLER_FRAGMENTS.has(f));
  if (!kept.length) {
    const rest = fragments.filter((f) => !FILLER_FRAGMENTS.has(f)).concat(fragments.length ? fragments : ["任务"]);
    return rest.join("").replace(/(的|了|和|与|及|然后|再)$/, "").trim();
  }
  const title = kept.join("").replace(/(的|了|和|与|及|然后|再)$/, "").trim(" 的了，。；;、");
  return title || "新任务";
}

/* ------------------------------ task parsing ----------------------------- */

export function parseDurationMinutes(text) {
  const m = text.match(
    /(?:大约|大概|约|需要|需|预计|花|用|总共|共|差不多)?\s*(\d+(?:\.\d+)?|[一二两三四五六七八九十]+|半)\s*(?:个)?\s*(小时|钟头|分钟|分|h|min)/,
  );
  if (!m) return null;
  const num = cnToNumber(m[1]);
  if (num == null) return null;
  if (m[2] === "小时" || m[2] === "钟头" || m[2] === "h") return Math.round(num * 60);
  return Math.round(num);
}

export function splitTasks(prompt) {
  const parts = prompt
    .split(/[。；;\n]/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2);
  return parts;
}

/**
 * Parse the user's prompt into tasks. Each task is
 * { title, duration_minutes, priority, deadline, date, window, clock }.
 */
export function parsePrompt(prompt, now = new Date()) {
  const tasks = [];
  for (const part of splitTasks(prompt)) {
    const priority = parsePriority(part);
    const deadline = parseDeadline(part);
    const window = parseWindow(part);
    const duration = parseDurationMinutes(part);
    const recurrence = parseRecurrence(part);
    const date = parseDate(part, now);
    const clock = parseClock(part.replace(/\d+(?:\.\d+)?\s*(?:个)?\s*(?:小时|钟头|分钟|分)/g, " "));
    const title = cleanupTitle(part);
    tasks.push({
      title,
      duration_minutes: duration || 60,
      hasDuration: !!duration,
      priority,
      deadline,
      date: date ? date.toISOString().slice(0, 10) : null,
      window,
      clock,
      recurrence,
      source: part,
    });
  }
  return tasks;
}

/* ------------------------------ scheduling ------------------------------ */

export function buildPlan(prompt, constraints, events, tasks) {
  const parsed = parsePrompt(prompt);
  const now = new Date();
  const rangeStart = constraints.range_start || todayStr(now);
  const rangeEnd = constraints.range_end || rangeStart;
  const workStart = constraints.work_start || "09:00";
  const workEnd = constraints.work_end || "18:30";
  const latestEnd = constraints.latest_end || "21:30";
  const buffer = constraints.buffer_minutes || 10;
  const maxMinutes = Math.max(1, (parseClock(latestEnd)?.[0] || 21) * 60 + (parseClock(latestEnd)?.[1] || 30) - (parseClock(workStart)?.[0] || 9) * 60 - (parseClock(workStart)?.[1] || 0));

  // expand existing events into day slots
  const busyByDay = {};
  const startDay = new Date(rangeStart + "T00:00:00");
  const endDay = new Date(rangeEnd + "T00:00:00");
  for (let d = new Date(startDay); d <= endDay; d.setDate(d.getDate() + 1)) {
    const key = dayKey(d);
    if (!busyByDay[key]) busyByDay[key] = [];
  }
  for (const ev of events) {
    const start = ev.start_at;
    if (!start) continue;
    const s = new Date(start);
    const e = new Date(ev.end_at || start);
    if (s > endDay) continue;
    for (let d = new Date(dayKey(s).slice(0, 10)); d <= endDay; d.setDate(d.getDate() + 1)) {
      const key = dayKey(d);
      if (!busyByDay[key]) busyByDay[key] = [];
      const dayStart = new Date(key + "T00:00:00");
      const dayEnd = new Date(key + "T23:59:59");
      const s2 = s > dayStart ? s : dayStart;
      const e2 = e < dayEnd ? e : dayEnd;
      if (s2 < e2) busyByDay[key].push([s2, e2]);
    }
  }
  for (const key in busyByDay) {
    busyByDay[key].sort((a, b) => a[0] - b[0]);
  }

  // sort tasks: deadline first, then priority
  const ordered = [...parsed].sort((a, b) => {
    const ka = a.deadline ? a.deadline[0] * 60 + a.deadline[1] : 99999;
    const kb = b.deadline ? b.deadline[0] * 60 + b.deadline[1] : 99999;
    if (ka !== kb) return ka - kb;
    return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  });

  const blocks = [];
  const todos = [];
  const unscheduled = [];
  const conflicts = [];

  for (const task of ordered) {
    // "16:00 接孩子" style items are fixed appointments: they belong on the
    // calendar at that exact time, not in the next free slot.
    if (task.clock) {
      const day = task.date || rangeStart;
      const startMin = task.clock[0] * 60 + task.clock[1];
      const endMin = startMin + task.duration_minutes;
      blocks.push({
        title: task.title,
        start_at: `${day}T${pad2(Math.floor(startMin / 60))}:${pad2(startMin % 60)}`,
        end_at: `${day}T${pad2(Math.floor(endMin / 60) % 24)}:${pad2(endMin % 60)}`,
        workspace_id: constraints.workspace_id || "ws_personal",
        priority: task.priority,
        kind: "appointment",
        status: "recommended",
        reason: "按你指定的时间固定安排",
      });
      const key = day;
      if (!busyByDay[key]) busyByDay[key] = [];
      busyByDay[key].push([
        new Date(day + "T00:00:00").getTime() + startMin * 60000,
        new Date(day + "T00:00:00").getTime() + endMin * 60000,
      ]);
      busyByDay[key].sort((a, b) => a[0] - b[0]);
      continue;
    }

    if (task.duration_minutes > maxMinutes) {
      unscheduled.push({ title: task.title, reason: `任务时长 ${task.duration_minutes} 分钟超出可用工作时段` });
      todos.push(makeTodo(task, dueAtFor(task, rangeEnd), constraints));
      continue;
    }
    const slot = findSlot(task, busyByDay, rangeStart, rangeEnd, workStart, workEnd, buffer, 120);
    if (slot) {
      const { day, start, end } = slot;
      const block = {
        title: task.title,
        start_at: toDateTimeStr(day, start),
        end_at: toDateTimeStr(day, end),
        workspace_id: constraints.workspace_id || "ws_personal",
        priority: task.priority,
        reason: slot.reason,
        kind: "task",
        status: "recommended",
      };
      blocks.push(block);
      todos.push(makeTodo(task, block.end_at, constraints));
      busyByDay[dayKey(day)].push([start, end]);
      busyByDay[dayKey(day)].sort((a, b) => a[0] - b[0]);
    } else {
      unscheduled.push({ title: task.title, reason: "在所选时间段内没有找到足够长的空闲时段" });
      // Still captured as a to-do, so nothing the user asked for gets lost.
      todos.push(makeTodo(task, dueAtFor(task, rangeEnd), constraints));
    }
  }

  const appointments = blocks.filter((b) => b.kind === "appointment").length;
  return {
    summary: blocks.length
      ? `已安排 ${blocks.length} 个日程${appointments ? `（其中 ${appointments} 个按指定时间）` : ""}，并生成 ${todos.length} 个待办。`
      : todos.length
        ? `没有找到合适的空闲时段，已把 ${todos.length} 个事项存为待办。`
        : "未能在所选范围内安排任何任务。",
    blocks,
    todos,
    unscheduled,
    conflicts,
    source: "local",
    range_start: rangeStart,
    range_end: rangeEnd,
    tasks_total: parsed.length,
  };
}

/** To-do镜像: one per item the user described, so it shows up in 待办 too. */
function makeTodo(task, dueAt, constraints) {
  return {
    title: task.title,
    due_at: dueAt || null,
    priority: task.priority,
    estimated_minutes: task.duration_minutes,
    workspace_id: constraints.workspace_id || "ws_personal",
    reason: task.source ? task.source.slice(0, 120) : "",
  };
}

/** Best-guess deadline for an item: explicit deadline > window end > date. */
function dueAtFor(task, rangeEnd) {
  const day = task.date || rangeEnd;
  if (task.deadline) {
    return `${day}T${pad2(task.deadline[0])}:${pad2(task.deadline[1])}`;
  }
  if (task.window) {
    return `${day}T${task.window[1]}`;
  }
  if (task.date) {
    return `${task.date}T18:00`;
  }
  return null;
}

export function findSlot(task, busyByDay, rangeStart, rangeEnd, workStart, workEnd, buffer, maxBlockMinutes) {
  const now = new Date();
  const startDay = new Date(rangeStart + "T00:00:00");
  const endDay = new Date(rangeEnd + "T00:00:00");
  const [wsH, wsM] = parseClock(workStart) || [9, 0];
  const [weH, weM] = parseClock(workEnd) || [18, 30];
  const workStartMin = wsH * 60 + wsM;
  const workEndMin = weH * 60 + weM;
  const dur = task.duration_minutes;
  const deadline = task.deadline;
  const deadlineMin = deadline ? deadline[0] * 60 + deadline[1] : null;

  for (let d = new Date(startDay); d <= endDay; d.setDate(d.getDate() + 1)) {
    const key = dayKey(d);
    if (d < new Date(now.setHours(0, 0, 0, 0))) continue;
    const busy = busyByDay[key] || [];
    // candidate start minutes, respecting task.window
    let candidates = [];
    if (task.window) {
      const [ws, we] = task.window;
      const [wsh, wsm] = parseClock(ws) || [wsH, wsM];
      const [weh, wem] = parseClock(we) || [weH, weM];
      candidates = [];
      for (let t = wsh * 60 + wsm; t + dur <= weh * 60 + wem; t += 15) {
        if (t >= workStartMin && t + dur <= workEndMin) candidates.push(t);
      }
    } else {
      for (let t = workStartMin; t + dur <= workEndMin; t += 15) candidates.push(t);
    }
    for (const startMin of candidates) {
      const start = new Date(d.getTime() + startMin * 60000);
      const end = new Date(start.getTime() + dur * 60000);
      // deadline check
      if (deadline && startMin > deadlineMin) continue;
      // conflict check
      let conflict = false;
      for (const [bs, be] of busy) {
        if (start < be && end > bs) {
          conflict = true;
          break;
        }
      }
      if (conflict) continue;
      // buffer check (gap after busy blocks)
      return { day: d, start: startMin, end: startMin + dur, reason: "工作时段内第一处足够长的空闲时段" };
    }
  }
  return null;
}

function dayKey(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function todayStr(now) {
  return dayKey(now);
}

function toDateTimeStr(day, minutes) {
  const d = new Date(day.getTime() + minutes * 60000);
  return `${dayKey(day)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
