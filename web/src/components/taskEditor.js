/* Task create / edit sheet + quick-add. */

import { icon } from "../icons.js";
import { busyButton, confirmDialog, openSheet, readForm } from "../ui.js";
import { escapeHtml, parseDate, relativeDay, today, toast, ymd, ymdhm, addDays } from "../utils.js";
import { createTask, deleteTask, updateTask, workspaces, workspace } from "../store.js";

const QUICK_DATES = [
  { key: "today", label: "今天" },
  { key: "tomorrow", label: "明天" },
  { key: "weekend", label: "本周" },
  { key: "nextweek", label: "下周" },
  { key: "none", label: "不设日期" },
];

function quickDate(key) {
  const now = new Date();
  if (key === "today") return `${today()}T18:00`;
  if (key === "tomorrow") return `${ymd(addDays(now, 1))}T18:00`;
  if (key === "weekend") {
    const diff = (6 - now.getDay() + 7) % 7 || 6;
    return `${ymd(addDays(now, diff))}T18:00`;
  }
  if (key === "nextweek") {
    const diff = ((1 - now.getDay() + 7) % 7) + 7;
    return `${ymd(addDays(now, diff))}T18:00`;
  }
  return null;
}

export function openTaskEditor({ task = null, defaults = {}, onSaved } = {}) {
  const isEdit = !!task;
  const data = task
    ? { ...task, due_date: task.due_at ? task.due_at.slice(0, 10) : "", due_time: task.due_at ? task.due_at.slice(11, 16) : "" }
    : {
        title: "",
        notes: "",
        due_date: defaults.due_date || "",
        due_time: defaults.due_time || "18:00",
        priority: "normal",
        estimated_minutes: 30,
        workspace_id: defaults.workspace_id || workspaces()[0]?.id,
        tags: [],
        checklist: [],
        project: "",
        status: "todo",
        ...defaults,
      };

  const body = `
    <div class="field">
      <input class="input" name="title" placeholder="要完成什么？" value="${escapeHtml(data.title)}"
        style="font-size:17px;font-weight:650;border:0;padding:8px 2px;background:transparent" />
    </div>
    <div class="field">
      <label>截止日期</label>
      <div class="chips" data-quick style="margin-bottom:8px">
        ${QUICK_DATES.map((q) => `<button class="chip" data-quick-key="${q.key}">${q.label}</button>`).join("")}
      </div>
      <div class="field-row">
        <input class="input" type="date" name="due_date" value="${escapeHtml(data.due_date)}" />
        <input class="input" type="time" name="due_time" value="${escapeHtml(data.due_time)}" style="max-width:130px" />
      </div>
    </div>
    <div class="field-row">
      <div class="field"><label>优先级</label>
        <select class="select" name="priority">
          <option value="high" ${data.priority === "high" ? "selected" : ""}>高</option>
          <option value="normal" ${data.priority === "normal" ? "selected" : ""}>中</option>
          <option value="low" ${data.priority === "low" ? "selected" : ""}>低</option>
        </select>
      </div>
      <div class="field"><label>预计耗时（分钟）</label>
        <input class="input" type="number" min="5" max="1440" step="5" name="estimated_minutes" value="${data.estimated_minutes}" />
      </div>
    </div>
    <div class="field"><label>场景</label>
      <div class="chips" data-ws-chips>
        ${workspaces().map((w) => `<button class="chip ${w.id === data.workspace_id ? "active" : ""}" data-ws="${w.id}">
          <span class="dot" style="background:${w.id === data.workspace_id ? "#fff" : w.color}"></span>${escapeHtml(w.name)}</button>`).join("")}
      </div>
    </div>
    ${isEdit ? `<div class="field"><label>状态</label>
      <select class="select" name="status">
        <option value="todo" ${data.status === "todo" ? "selected" : ""}>待办</option>
        <option value="doing" ${data.status === "doing" ? "selected" : ""}>进行中</option>
        <option value="done" ${data.status === "done" ? "selected" : ""}>已完成</option>
      </select></div>` : ""}
    <div class="field"><label>描述</label>
      <textarea class="textarea" name="notes" rows="3" placeholder="补充背景、链接或下一步">${escapeHtml(data.notes || "")}</textarea></div>
    <div class="field"><label>标签（用逗号分隔）</label>
      <input class="input" name="tags" value="${escapeHtml((data.tags || []).join("，"))}" placeholder="例如：项目，Q4" /></div>
  `;

  const foot = isEdit
    ? `<button class="btn ghost" data-act="delete" style="flex:0 0 46px;padding:0;color:#b42318">${icon("trash", 18)}</button>
       <button class="btn primary" data-act="save">保存</button>`
    : `<button class="btn ghost" data-act="close">取消</button><button class="btn primary" data-act="save">添加待办</button>`;

  return openSheet({
    title: isEdit ? "编辑待办" : "新建待办",
    body,
    foot,
    onMount(api) {
      const root = api.el;
      setTimeout(() => root.querySelector('[name="title"]')?.focus(), 160);
      root.querySelectorAll("[data-quick-key]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const val = quickDate(btn.dataset.quickKey);
          const dateEl = root.querySelector('[name="due_date"]');
          const timeEl = root.querySelector('[name="due_time"]');
          if (val) {
            dateEl.value = val.slice(0, 10);
            timeEl.value = val.slice(11, 16);
          } else {
            dateEl.value = "";
            timeEl.value = "";
          }
          root.querySelectorAll("[data-quick-key]").forEach((b) => b.classList.toggle("active", b === btn));
        });
      });
      root.querySelectorAll("[data-ws]").forEach((btn) => {
        btn.addEventListener("click", () => {
          root.querySelectorAll("[data-ws]").forEach((b) => b.classList.toggle("active", b === btn));
        });
      });
      root.querySelector('[data-act="close"]')?.addEventListener("click", () => api.close());
      root.querySelector('[data-act="delete"]')?.addEventListener("click", async () => {
        const ok = await confirmDialog({ title: "删除待办", message: `确定删除「${task.title}」？`, okText: "删除", danger: true });
        if (!ok) return;
        try {
          await deleteTask(task.id);
          api.close();
          toast("待办已删除");
          onSaved?.();
        } catch (err) {
          toast(err.message, { type: "err" });
        }
      });
      root.querySelector('[data-act="save"]')?.addEventListener("click", async (ev) => {
        const btn = ev.currentTarget;
        const form = readForm(root);
        if (!form.title?.trim()) {
          toast("请填写待办标题", { type: "err" });
          return;
        }
        const due = form.due_date ? `${form.due_date}T${form.due_time || "18:00"}` : null;
        const payload = {
          title: form.title.trim(),
          notes: form.notes,
          due_at: due,
          priority: form.priority,
          estimated_minutes: Number(form.estimated_minutes) || 30,
          workspace_id: root.querySelector("[data-ws].active")?.dataset.ws || data.workspace_id,
          tags: form.tags,
          status: form.status || data.status || "todo",
        };
        const restore = busyButton(btn, "保存中");
        try {
          if (isEdit) await updateTask(task.id, payload);
          else await createTask(payload);
          api.close();
          toast(isEdit ? "待办已更新" : "待办已添加", { type: "ok" });
          onSaved?.();
        } catch (err) {
          restore();
          toast(err.message, { type: "err" });
        }
      });
    },
  });
}

export function openQuickAdd({ start = null, onSaved } = {}) {
  const body = `
    <div class="field">
      <input class="input" name="title" placeholder="快速记录一件事…" style="font-size:16px" />
    </div>
    <div class="chips" data-quick>
      ${QUICK_DATES.map((q) => `<button class="chip ${q.key === "today" ? "active" : ""}" data-quick-key="${q.key}">${q.label}</button>`).join("")}
    </div>
    <p class="tiny muted" style="margin:10px 2px 0">先记下来，稍后可在「待办」里安排时间或交给 AI 排程。</p>
  `;
  return openSheet({
    title: "快速记录",
    body,
    foot: `<button class="btn ghost" data-act="full">完整表单</button><button class="btn primary" data-act="save">保存</button>`,
    onMount(api) {
      const root = api.el;
      const input = root.querySelector('[name="title"]');
      setTimeout(() => input.focus(), 160);
      let quick = "today";
      root.querySelectorAll("[data-quick-key]").forEach((btn) => {
        btn.addEventListener("click", () => {
          quick = btn.dataset.quickKey;
          root.querySelectorAll("[data-quick-key]").forEach((b) => b.classList.toggle("active", b === btn));
        });
      });
      const submit = async () => {
        const title = input.value.trim();
        if (!title) {
          toast("请填写内容", { type: "err" });
          return;
        }
        try {
          await createTask({ title, due_at: quickDate(quick), priority: "normal", estimated_minutes: 30 });
          api.close();
          toast("已加入待办", { type: "ok" });
          onSaved?.();
        } catch (err) {
          toast(err.message, { type: "err" });
        }
      };
      root.querySelector('[data-act="save"]').addEventListener("click", submit);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") submit();
      });
      root.querySelector('[data-act="full"]').addEventListener("click", () => {
        api.close();
        openTaskEditor({ defaults: { title: input.value, due_date: quickDate(quick)?.slice(0, 10) }, onSaved });
      });
    },
  });
}
