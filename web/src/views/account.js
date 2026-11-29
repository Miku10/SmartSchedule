/* Account + guest profile sheets: local profile, register, login, official gate. */

import { icon } from "../icons.js";
import { busyButton, field, openSheet, readForm, switchRow } from "../ui.js";
import { escapeHtml, toast, api } from "../utils.js";
import { loadState, official, providers, saveSettings, settings, state } from "../store.js";

const AVATAR_COLORS = ["#2b52cc", "#0f766e", "#b42318", "#7c3aed", "#b45309", "#0f172a"];

function account() {
  return state.data?.account || null;
}

export function signedIn() {
  return !!state.data?.signed_in;
}

/* ------------------------------ guest profile ------------------------------ */

export function openLocalProfile() {
  const s = settings();
  const user = state.data?.user || {};
  openSheet({
    title: "个人信息",
    body: `
      <div class="card" style="display:flex;align-items:center;gap:14px">
        <span class="avatar lg" data-avatar style="background-color:${escapeHtml(s.avatar_color || "#2b52cc")}">${escapeHtml(user.initial || "满")}</span>
        <div class="grow">
          <div style="font-size:15px;font-weight:650">本机资料</div>
          <div class="tiny muted" style="margin-top:2px;line-height:1.55">只保存在这台设备上，不需要注册。<br/>官方 AI 能力需要登录后才能使用。</div>
        </div>
      </div>

      ${field({ label: "昵称", name: "name", value: user.name || "", placeholder: "例如：林小满" })}
      ${field({ label: "邮箱（可选，用于登录后关联）", name: "email", value: user.email || "", placeholder: "name@example.com", type: "email" })}

      <div class="field"><label>头像颜色</label>
        <div class="chips" data-colors>
          ${AVATAR_COLORS.map((c) => `<button class="chip ${c === (s.avatar_color || "#2b52cc") ? "active" : ""}" data-color="${c}" style="padding:0;width:34px;height:34px;justify-content:center">
            <span style="width:20px;height:20px;border-radius:50%;background:${c}"></span></button>`).join("")}
        </div>
      </div>

      <div class="notice info" style="margin-top:6px">${icon("shield", 15)}<span>本机资料仅用于界面展示与默认场景，不会上传到任何服务器；切换设备需要重新填写。</span></div>
    `,
    foot: `<button class="btn ghost" data-cancel>取消</button><button class="btn primary" data-save>保存</button>`,
    onMount(apiSheet) {
      let color = s.avatar_color || "#2b52cc";
      const nameInput = apiSheet.el.querySelector('[name="name"]');
      const avatar = apiSheet.el.querySelector("[data-avatar]");
      nameInput.addEventListener("input", () => {
        const v = nameInput.value.trim();
        avatar.textContent = v ? v.slice(-1) : "满";
      });
      apiSheet.el.querySelectorAll("[data-color]").forEach((btn) => {
        btn.addEventListener("click", () => {
          color = btn.dataset.color;
          apiSheet.el.querySelectorAll("[data-color]").forEach((b) => b.classList.toggle("active", b === btn));
          avatar.style.backgroundColor = color;
        });
      });
      apiSheet.el.querySelector("[data-cancel]").addEventListener("click", () => apiSheet.close());
      apiSheet.el.querySelector("[data-save]").addEventListener("click", async (e) => {
        const form = readForm(apiSheet.el);
        if (!form.name?.trim()) {
          toast("请填写昵称", { type: "err" });
          nameInput.focus();
          return;
        }
        const restore = busyButton(e.currentTarget, "保存中");
        try {
          const res = await api("/api/profile", {
            method: "PATCH",
            body: { name: form.name.trim(), email: form.email.trim(), avatar_color: color },
          });
          state.data.user = res.user;
          state.data.settings = res.settings;
          await loadState({ silent: true });
          apiSheet.close();
          window.__rerender();
          toast("个人信息已保存（本机）", { type: "ok" });
        } catch (err) {
          restore();
          toast(err.message, { type: "err" });
        }
      });
    },
  });
}

/* ------------------------------ account ------------------------------ */

export function openAccountSheet() {
  if (signedIn()) {
    openAccountDetail();
    return;
  }
  openSheet({
    title: "登录 / 注册",
    key: "account-gate",
    body: `
      <div class="card">
        <div class="hstack"><span style="width:34px;height:34px;border-radius:10px;background:#eef2f7;display:grid;place-items:center;color:#475569">${icon("user", 18)}</span>
          <div class="grow"><div style="font-size:14px;font-weight:600">不登录也能用</div>
            <div class="tiny muted">日程、待办、本地 AI 排程、系统日历、ICS 都不需要账号。</div></div>
        </div>
        <div class="hr"></div>
        <div class="tiny" style="line-height:1.7;color:var(--ink-2)">
          注册登录后可以：使用<strong>官方 AI 能力</strong>（需官方服务端授权）、在设备间同步账号资料。
          当前部署没有官方服务端授权，登录后官方能力仍会显示“未授权”。
        </div>
      </div>
      <div class="btn-row" style="margin-top:14px">
        <button class="btn ghost" data-go="login">已有账号，登录</button>
        <button class="btn primary" data-go="register">注册账号</button>
      </div>
    `,
    onMount(apiSheet) {
      apiSheet.el.querySelector('[data-go="login"]').addEventListener("click", () => {
        apiSheet.close();
        openLoginForm();
      });
      apiSheet.el.querySelector('[data-go="register"]').addEventListener("click", () => {
        apiSheet.close();
        openRegisterForm();
      });
    },
  });
}

export function openLoginForm() {
  openSheet({
    title: "登录",
    key: "login-form",
    body: `
      ${field({ label: "邮箱", name: "email", type: "email", placeholder: "name@example.com" })}
      ${field({ label: "密码", name: "password", type: "password", placeholder: "至少 6 位" })}
      <div data-error></div>
      <p class="tiny muted" style="margin-top:8px;line-height:1.6">登录只用于官方 AI 能力与账号资料。你的日程数据仍然保存在本机。</p>
    `,
    foot: `<button class="btn ghost" data-back>返回</button><button class="btn primary" data-submit>登录</button>`,
    onMount(apiSheet) {
      const root = apiSheet.el;
      root.querySelector('[name="email"]').focus();
      root.querySelector("[data-back]").addEventListener("click", () => {
        apiSheet.close();
        openAccountSheet();
      });
      const submit = async () => {
        const form = readForm(root);
        const err = root.querySelector("[data-error]");
        if (!form.email || !form.password) {
          err.innerHTML = `<div class="notice danger">${icon("warning", 15)}<span>请填写邮箱与密码</span></div>`;
          return;
        }
        const restore = busyButton(root.querySelector("[data-submit]"), "登录中");
        try {
          const res = await api("/api/account/login", { method: "POST", body: form });
          state.data.signed_in = true;
          state.data.account = res.account;
          state.data.official = res.official;
          await loadState({ silent: true });
          apiSheet.close();
          window.__rerender();
          toast(`已登录：${res.account.nickname}`, { type: "ok" });
        } catch (e) {
          restore();
          err.innerHTML = `<div class="notice danger">${icon("warning", 15)}<span>${escapeHtml(e.message)}</span></div>`;
        }
      };
      root.querySelector("[data-submit]").addEventListener("click", submit);
      root.querySelectorAll("input").forEach((el) => el.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); }));
    },
  });
}

export function openRegisterForm() {
  openSheet({
    title: "注册账号",
    key: "register-form",
    body: `
      ${field({ label: "昵称", name: "nickname", placeholder: "例如：林小满" })}
      ${field({ label: "邮箱", name: "email", type: "email", placeholder: "name@example.com" })}
      ${field({ label: "密码", name: "password", type: "password", placeholder: "至少 6 位" })}
      <div data-error></div>
      <div class="notice info" style="margin-top:10px">${icon("info", 15)}<span>账号只用于官方 AI 能力与资料同步。注册后官方能力仍需官方服务端授权，当前显示“未授权”。</span></div>
    `,
    foot: `<button class="btn ghost" data-back>返回</button><button class="btn primary" data-submit>注册并登录</button>`,
    onMount(apiSheet) {
      const root = apiSheet.el;
      root.querySelector('[name="nickname"]').focus();
      root.querySelector("[data-back]").addEventListener("click", () => {
        apiSheet.close();
        openAccountSheet();
      });
      const submit = async () => {
        const form = readForm(root);
        const err = root.querySelector("[data-error]");
        err.innerHTML = "";
        if (!form.email || !form.password) {
          err.innerHTML = `<div class="notice danger">${icon("warning", 15)}<span>请填写邮箱与密码</span></div>`;
          return;
        }
        const restore = busyButton(root.querySelector("[data-submit]"), "注册中");
        try {
          const res = await api("/api/account/register", { method: "POST", body: form });
          state.data.signed_in = true;
          state.data.account = res.account;
          state.data.official = res.official;
          await loadState({ silent: true });
          apiSheet.close();
          window.__rerender();
          toast("注册成功，已登录", { type: "ok" });
        } catch (e) {
          restore();
          err.innerHTML = `<div class="notice danger">${icon("warning", 15)}<span>${escapeHtml(e.message)}</span></div>`;
        }
      };
      root.querySelector("[data-submit]").addEventListener("click", submit);
      root.querySelectorAll("input").forEach((el) => el.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); }));
    },
  });
}

function openAccountDetail() {
  const acct = account();
  openSheet({
    title: "账号",
    body: `
      <div class="card" style="display:flex;align-items:center;gap:14px">
        <span class="avatar lg" style="background-color:#2b52cc">${escapeHtml(acct.initial)}</span>
        <div class="grow">
          <div style="font-size:16px;font-weight:700">${escapeHtml(acct.nickname)}</div>
          <div class="tiny muted">${escapeHtml(acct.email)}</div>
          <div class="hstack" style="margin-top:6px;gap:6px"><span class="pill ok">已登录</span><span class="pill">官方能力未授权</span></div>
        </div>
      </div>
      ${field({ label: "昵称", name: "nickname", value: acct.nickname })}
      ${field({ label: "邮箱", name: "email", value: acct.email, type: "email" })}
      <div class="notice info">${icon("info", 15)}<span>登录状态只影响官方 AI 能力与账号资料；日程数据仍保存在本机。</span></div>
      <button class="btn danger block" style="margin-top:16px" data-logout>退出登录</button>
    `,
    foot: `<button class="btn ghost" data-cancel>取消</button><button class="btn primary" data-save>保存资料</button>`,
    onMount(apiSheet) {
      apiSheet.el.querySelector("[data-cancel]").addEventListener("click", () => apiSheet.close());
      apiSheet.el.querySelector("[data-save]").addEventListener("click", async (e) => {
        const form = readForm(apiSheet.el);
        const restore = busyButton(e.currentTarget, "保存中");
        try {
          const res = await api("/api/account/profile", { method: "PATCH", body: form });
          state.data.account = res.account;
          await loadState({ silent: true });
          apiSheet.close();
          window.__rerender();
          toast("账号资料已保存", { type: "ok" });
        } catch (err) {
          restore();
          toast(err.message, { type: "err" });
        }
      });
      apiSheet.el.querySelector("[data-logout]").addEventListener("click", async () => {
        try {
          await api("/api/account/logout", { method: "POST" });
          state.data.signed_in = false;
          state.data.account = null;
          await loadState({ silent: true });
          apiSheet.close();
          window.__rerender();
          toast("已退出登录，本机数据保留");
        } catch (err) {
          toast(err.message, { type: "err" });
        }
      });
    },
  });
}

/* ------------------------------ official gate ------------------------------ */

export function openOfficialGate() {
  const info = official();
  const loggedIn = signedIn();
  openSheet({
    title: "官方 AI 服务",
    key: "official-gate",
    body: `
      <div class="card">
        <div class="notice ${loggedIn ? "danger" : "info"}">
          ${icon(loggedIn ? "warning" : "lock", 15)}
          <span>${loggedIn
            ? "已登录，但官方服务端未授权，官方能力仍然不可用。"
            : "官方 AI 能力需要注册并登录后才能使用。"}</span>
        </div>
        <div style="margin-top:12px">
          ${(info.features || []).map((f) => `<div class="row">
            <div class="grow"><div class="title" style="font-size:13.5px">${escapeHtml(f.name)}</div>
              <div class="meta">${escapeHtml(f.message)}</div></div>
            <span class="pill">${loggedIn ? "未授权" : "需登录"}</span>
          </div>`).join("")}
        </div>
      </div>
      <div class="card">
        <div class="tiny" style="line-height:1.7;color:var(--ink-2)">
          不使用官方能力完全不影响使用：自定义 AI 服务商（自带 Key）与本地排程引擎都可以直接用。
          官方套餐入口预留但不展示虚构价格、额度或可用模型。
        </div>
      </div>
    `,
    foot: loggedIn
      ? `<button class="btn ghost" data-close>知道了</button>`
      : `<button class="btn ghost" data-close>暂不登录</button><button class="btn primary" data-login>去登录</button>`,
    onMount(apiSheet) {
      apiSheet.el.querySelector("[data-close]").addEventListener("click", () => apiSheet.close());
      apiSheet.el.querySelector("[data-login]")?.addEventListener("click", () => {
        apiSheet.close();
        openAccountSheet();
      });
    },
  });
}
