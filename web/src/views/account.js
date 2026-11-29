/* Local profile only: name, email, avatar color. No accounts, no login. */

import { icon } from "../icons.js";
import { busyButton, field, openSheet, readForm } from "../ui.js";
import { escapeHtml, toast } from "../utils.js";
import { settings, saveSettings, state, user } from "../store.js";

const AVATAR_COLORS = ["#2b52cc", "#0f766e", "#b42318", "#7c3aed", "#b45309", "#0f172a"];

export function openLocalProfile() {
  const s = settings();
  const u = user();
  openSheet({
    title: "个人信息",
    key: "profile",
    body: `
      <div class="card" style="display:flex;align-items:center;gap:14px">
        <span class="avatar lg" data-avatar style="background-color:${escapeHtml(s.avatar_color || "#2b52cc")}">${escapeHtml(u.initial || "我")}</span>
        <div class="grow">
          <div style="font-size:15px;font-weight:650">本机资料</div>
          <div class="tiny muted" style="margin-top:2px;line-height:1.55">只保存在这台设备上，不联网。</div>
        </div>
      </div>

      ${field({ label: "昵称", name: "name", value: u.name || "", placeholder: "例如：林小满" })}
      ${field({ label: "邮箱（可选）", name: "email", value: u.email || "", placeholder: "name@example.com", type: "email" })}

      <div class="field"><label>头像颜色</label>
        <div class="chips" data-colors>
          ${AVATAR_COLORS.map((c) => `<button class="chip ${c === (s.avatar_color || "#2b52cc") ? "active" : ""}" data-color="${c}" style="padding:0;width:34px;height:34px;justify-content:center">
            <span style="width:20px;height:20px;border-radius:50%;background:${c}"></span></button>`).join("")}
        </div>
      </div>

      <div class="notice info" style="margin-top:6px">${icon("shield", 15)}<span>个人信息仅保存在本机，不会上传到任何服务器。</span></div>
    `,
    foot: `<button class="btn ghost" data-cancel>取消</button><button class="btn primary" data-save>保存</button>`,
    onMount(apiSheet) {
      let color = s.avatar_color || "#2b52cc";
      const nameInput = apiSheet.el.querySelector('[name="name"]');
      const avatar = apiSheet.el.querySelector("[data-avatar]");
      nameInput.addEventListener("input", () => {
        const v = nameInput.value.trim();
        avatar.textContent = v ? v.slice(-1) : "我";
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
          const name = form.name.trim();
          const initial = name.slice(-1);
          saveSettings({
            user_name: name,
            user_email: form.email.trim(),
            user_initial: initial,
            avatar_color: color,
          });
          state.data.user = { id: "local", name, email: form.email.trim(), initial };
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
