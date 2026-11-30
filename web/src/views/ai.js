/* AI assistant: natural language -> preview -> confirm -> write. */

import { icon } from "../icons.js";
import { escapeHtml, fmtDuration, fmtTime, minutesBetween, parseDate, toast, today, ymd, addDays } from "../utils.js";
import { applyPlan, openTasks, requestPlan, state, workspaces, workspace, providers } from "../store.js";
import { openSheet, busyButton, readForm } from "../ui.js";

const EXAMPLES = [
  "明天下午要完成项目方案，大约需要两小时；16:00 接孩子；晚上想运动一小时，尽量不要安排太晚。",
  "今天完成季度报销单 30 分钟，下班前；整理 Q4 复盘材料 90 分钟。",
  "下周三上午写产品文档 2 小时，午饭后整理会议纪要 45 分钟，月底前提交年度总结 3 小时。",
];

export function renderAI() {
  const plan = state.plan;
  const provider = providers().find((p) => p.is_default) || providers()[0];
  return `
    <div class="ai-hero">
      <div class="hstack">
        <div style="width:38px;height:38px;border-radius:12px;background:rgba(255,255,255,.14);display:grid;place-items:center">${icon("sparkles", 21)}</div>
        <div>
          <h2>AI 排程助手</h2>
          <p>告诉我你要做什么，我来找空档、排时间、说明理由。</p>
        </div>
      </div>
      <div class="hstack" style="margin-top:14px;gap:8px">
        <span class="pill" style="background:rgba(255,255,255,.16);color:#fff">${provider ? `模型 · ${escapeHtml(provider.model)}` : "本地排程引擎"}</span>
        <span class="pill" style="background:rgba(255,255,255,.16);color:#fff">${icon("shield", 11)} 先预览后写入</span>
      </div>
    </div>

    <div class="section">
      <div class="ai-input-card">
        <textarea data-prompt placeholder="例如：明天下午完成项目方案约两小时，16:00 接孩子，晚上运动一小时，别太晚" rows="3"></textarea>
        <div class="ai-input-foot">
          <button class="icon-btn ghost" data-voice aria-label="语音输入">${icon("mic", 18)}</button>
          <span class="hint">支持“下周三上午”“月底前”“午饭后”等说法</span>
        </div>
        <div class="ai-input-foot" style="border-top:0;padding-top:2px">
          <button class="btn primary block" data-generate>${icon("sparkles", 15)} 生成方案</button>
        </div>
      </div>
    </div>

    <div class="section">
      <div class="section-head"><h2>快速开始</h2></div>
      ${EXAMPLES.map((e, i) => `<button class="example" data-example="${i}">“${escapeHtml(e)}”</button>`).join("")}
    </div>

    <p class="tiny muted" style="margin:8px 4px 0;line-height:1.6">上面的排程使用的是${providers().length ? "你配置的自定义 AI 服务商" : "内置本地排程引擎"}，不依赖账号，不联网。</p>

    <div class="section" id="plan-area">${renderPlanArea(plan)}</div>
  `;
}

function renderPlanArea(plan) {
  if (state.planLoading) {
    return `<div class="card" style="padding:20px"><div class="hstack"><span class="spin" style="border-color:#dfe4ee;border-top-color:var(--brand)"></span><span style="font-size:13.5px;color:var(--muted)">正在分析空闲时间与约束…</span></div></div>`;
  }
  if (!plan) {
    return `<div class="card">${emptyPlan()}</div>`;
  }
  const blocks = plan.blocks || [];
  const tasks = blocks.filter((b) => b.kind !== "fixed");
  const todos = plan.todos || [];
  const total = tasks.reduce((sum, b) => sum + minutesBetween(b.start_at, b.end_at), 0);
  const applied = plan.applied;
  return `
    <div class="section-head">
      <h2>排程方案</h2>
      <span class="count">${blocks.length} 个日程 · ${todos.length} 个待办</span>
      <button class="more" data-regen>${icon("refresh", 13)} 重新生成</button>
    </div>
    ${plan.warning ? `<div class="notice" style="margin-bottom:10px">${icon("warning", 15)}<span>${escapeHtml(plan.warning)}</span></div>` : ""}
    <div class="summary-strip">
      <div class="cell"><b>${tasks.length}</b><span>可安排任务</span></div>
      <div class="cell"><b>${todos.length}</b><span>生成待办</span></div>
      <div class="cell"><b>${fmtDuration(total).replace(" ", "")}</b><span>总时长</span></div>
      <div class="cell"><b>${(plan.unscheduled || []).length}</b><span>未排入</span></div>
    </div>
    <div class="card" style="padding:13px 14px;margin-bottom:10px">
      <div style="font-size:13.5px;line-height:1.6;color:var(--ink-2)">${escapeHtml(plan.summary || "")}</div>
      <div class="tiny muted" style="margin-top:6px">来源：${plan.source === "byok" ? `自定义 AI · ${escapeHtml(plan.model || "")}` : "本地排程引擎"} · 范围 ${escapeHtml(plan.range_start || "")} ~ ${escapeHtml(plan.range_end || "")}</div>
    </div>
    ${(plan.conflicts || []).length ? `<div class="notice danger" style="margin-bottom:10px">${icon("warning", 15)}<div>${plan.conflicts.map((c) => `<div>${escapeHtml(c.title)}：${escapeHtml(c.detail)}</div>`).join("")}</div></div>` : ""}
    ${blocks.map((b, i) => planBlock(b, i, applied)).join("")}
    ${todos.length
      ? `<div class="card" style="margin-top:10px">
          <div class="card-title" style="margin-bottom:8px">同时生成 ${todos.length} 个待办</div>
          ${todos.map((t) => `<div class="row" style="border:0;padding:6px 0">
            <span class="avatar" style="background:#334155;width:22px;height:22px;font-size:10px">${icon("check", 11)}</span>
            <div class="grow"><div class="title" style="font-size:13.5px">${escapeHtml(t.title)}</div><div class="meta">${t.due_at ? `截止 ${escapeHtml(t.due_at.replace("T", " "))}` : "无截止时间"}${t.estimated_minutes ? ` · 预计 ${t.estimated_minutes} 分钟` : ""}</div></div>
          </div>`).join("")}
        </div>`
      : ""}
    ${(plan.unscheduled || []).length
      ? `<div class="card" style="margin-top:10px">
          <div class="card-title" style="margin-bottom:8px">未排入的任务</div>
          ${plan.unscheduled.map((u) => `<div class="row" style="border:0;padding:6px 0">
            <span style="width:6px;height:6px;border-radius:50%;background:var(--warn)"></span>
            <div class="grow"><div class="title" style="font-size:13.5px">${escapeHtml(u.title)}</div><div class="meta">${escapeHtml(u.reason || "")}</div></div>
          </div>`).join("")}
        </div>`
      : ""}
    <div class="card" style="margin-top:10px;background:var(--surface-2);box-shadow:none">
      <div class="hstack"><span style="color:var(--muted)">${icon("info", 16)}</span><span class="tiny muted" style="line-height:1.55">AI 生成的安排只是建议。点击“确认安排”后才会写入 APP 日历；写入后可随时编辑或删除。</span></div>
    </div>
    <div class="btn-row" style="margin-top:12px">
      <button class="btn ghost" data-adjust>调整方案</button>
      <button class="btn primary" data-confirm ${applied ? "disabled" : ""}>${applied ? "已写入日历" : `确认安排${blocks.length ? `（${blocks.length}）` : ""}`}</button>
    </div>
  `;
}

function emptyPlan() {
  return `<div class="empty"><div class="ico">${icon("sparkles", 26)}</div>
    <p><strong style="display:block;color:var(--ink-2);font-size:14px;margin-bottom:4px">还没有生成方案</strong>
    输入任务后点击“生成方案”，我会结合已有日程、午休和最晚结束时间给出建议。</p></div>`;
}

function planBlock(b, index, applied) {
  const fixed = b.kind === "fixed" || b.locked;
  const conflict = b.status === "conflict";
  const ws = workspace(b.workspace_id);
  return `<div class="plan-block ${fixed ? "fixed" : ""} ${conflict ? "conflict" : ""}" data-block="${index}">
    <div class="time">${escapeHtml(fmtTime(b.start_at))}<br/><span class="muted">${escapeHtml(fmtTime(b.end_at))}</span></div>
    <div class="body">
      <div class="t">${escapeHtml(b.title)}
        ${fixed ? `<span class="pill" style="margin-left:4px">${icon("lock", 10)} 固定</span>` : ""}
        ${conflict ? `<span class="pill high" style="margin-left:4px">冲突</span>` : ""}
        <span class="pill ${ws.type === "work" ? "work" : ws.type === "family" ? "family" : "info"}" style="margin-left:4px">${escapeHtml(ws.name)}</span>
      </div>
      <div class="r">${escapeHtml(b.reason || "")}</div>
      ${!fixed && !applied ? `<div class="acts">
        <button class="btn sm ghost" data-nudge="${index}:-15">提前 15 分</button>
        <button class="btn sm ghost" data-nudge="${index}:15">推迟 15 分</button>
        <button class="btn sm ghost" data-drop="${index}">移除</button>
      </div>` : ""}
    </div>
  </div>`;
}

export function bindAI(root, opts = {}) {
  const textarea = root.querySelector("[data-prompt]");
  if (opts.prompt && textarea) textarea.value = opts.prompt;

  root.querySelectorAll("[data-example]").forEach((btn) => {
    btn.addEventListener("click", () => {
      textarea.value = EXAMPLES[Number(btn.dataset.example)];
      textarea.focus();
    });
  });

  const generate = async () => {
    const prompt = textarea.value.trim();
    if (!prompt) {
      toast("先说说你要安排什么", { type: "err" });
      textarea.focus();
      return;
    }
    try {
      const plan = await requestPlan({
        prompt,
        range_start: opts.rangeStart || today(),
        range_end: opts.rangeEnd || ymd(addDays(new Date(), 2)),
        task_ids: opts.taskIds || [],
      });
      state.plan = plan;
      window.__rerender();
      document.getElementById("plan-area")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) {
      toast(err.message, { type: "err" });
    }
  };

  root.querySelector("[data-generate]")?.addEventListener("click", (e) => {
    const btn = e.currentTarget;
    generate();
  });
  textarea?.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") generate();
  });

  root.querySelector("[data-voice]")?.addEventListener("click", () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      toast("当前浏览器不支持语音输入，请使用文字输入");
      return;
    }
    const rec = new SR();
    rec.lang = "zh-CN";
    rec.interimResults = false;
    rec.onresult = (ev) => {
      textarea.value = (textarea.value + " " + ev.results[0][0].transcript).trim();
    };
    rec.onerror = () => toast("语音识别失败，请重试", { type: "err" });
    rec.start();
    toast("正在聆听…");
  });

  root.querySelector("[data-regen]")?.addEventListener("click", generate);

  root.querySelectorAll("[data-nudge]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [idx, delta] = btn.dataset.nudge.split(":").map(Number);
      const b = state.plan.blocks[idx];
      const s = new Date(parseDate(b.start_at).getTime() + delta * 60000);
      const e = new Date(parseDate(b.end_at).getTime() + delta * 60000);
      b.start_at = `${ymd(s)}T${String(s.getHours()).padStart(2, "0")}:${String(s.getMinutes()).padStart(2, "0")}`;
      b.end_at = `${ymd(e)}T${String(e.getHours()).padStart(2, "0")}:${String(e.getMinutes()).padStart(2, "0")}`;
      window.__rerender();
    });
  });
  root.querySelectorAll("[data-drop]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.drop);
      state.plan.blocks.splice(idx, 1);
      window.__rerender();
    });
  });

  root.querySelector("[data-adjust]")?.addEventListener("click", () => {
    openSheet({
      title: "调整排程范围",
      body: `
        <div class="field-row">
          <div class="field"><label>开始日期</label><input class="input" type="date" name="range_start" value="${today()}" /></div>
          <div class="field"><label>结束日期</label><input class="input" type="date" name="range_end" value="${ymd(addDays(new Date(), 2))}" /></div>
        </div>
        <div class="field"><label>每天最晚结束</label><input class="input" type="time" name="latest_end" value="21:30" /></div>
        <p class="tiny muted">调整后会重新生成方案，已有日程和固定会议始终优先。</p>
      `,
      foot: `<button class="btn ghost" data-cancel>取消</button><button class="btn primary" data-go>重新生成</button>`,
      onMount(api) {
        api.el.querySelector("[data-cancel]").addEventListener("click", () => api.close());
        api.el.querySelector("[data-go]").addEventListener("click", async () => {
          const form = readForm(api.el);
          api.close();
          try {
            const plan = await requestPlan({
              prompt: textarea.value.trim() || "重新安排这些任务",
              range_start: form.range_start,
              range_end: form.range_end,
              latest_end: form.latest_end,
            });
            state.plan = plan;
            window.__rerender();
          } catch (err) {
            toast(err.message, { type: "err" });
          }
        });
      },
    });
  });

  root.querySelector("[data-confirm]")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (!state.plan) return;
    const blocks = state.plan.blocks.filter((b) => b.kind !== "fixed");
    const todos = state.plan.todos || [];
    if (!blocks.length && !todos.length) {
      toast("没有可写入的内容");
      return;
    }
    const restore = busyButton(btn, "写入中");
    try {
      const res = await applyPlan(state.plan.id, blocks, todos);
      state.plan.applied = true;
      state.plan.appliedResult = res;
      const parts = [];
      if (res.created_count) parts.push(`${res.created_count} 个日程`);
      if (res.task_count) parts.push(`${res.task_count} 个待办`);
      toast(`已写入 ${parts.join("、") || "0 项"}${res.failed_count ? `，${res.failed_count} 个失败` : ""}`, { type: res.failed_count ? "err" : "ok", action: "查看日历", onAction: () => window.__navigate("calendar") });
      window.__rerender();
    } catch (err) {
      restore();
      toast(err.message, { type: "err" });
    }
  });
}
