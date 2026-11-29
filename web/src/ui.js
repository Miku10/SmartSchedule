/* UI primitives: bottom sheets, dialogs, form fields, small renderers. */

import { $, escapeHtml, haptic, darken } from "./utils.js";
import { icon } from "./icons.js";

let sheetHost = null;
const openSheets = [];
/* Guards against double-open of the same panel (e.g. a button bound twice). */
const openingKeys = new Set();

export function mountSheets(host) {
  sheetHost = host;
}

export function isSheetOpen() {
  return openSheets.length > 0;
}

/** Close every open sheet, used when switching tabs. */
export function closeAllSheets() {
  [...openSheets].forEach((s) => s.close());
  openingKeys.clear();
}

export function openSheet({ title, body, foot, onMount, onClose, dismissible = true, className = "", key = null }) {
  if (!sheetHost) return null;
  // A panel opened twice in the same tick would stack two backdrops, which is
  // exactly the "must close twice" bug. Panels that opt in with an explicit
  // `key` ignore the duplicate open instead of stacking. Dialogs that resolve a
  // promise (confirm/prompt) pass no key, so they are never deduped.
  const dedupeKey = key || null;
  if (dedupeKey) {
    const existing = openSheets.find((s) => s.key === dedupeKey);
    if (existing) return existing;
    if (openingKeys.has(dedupeKey)) return null;
    openingKeys.add(dedupeKey);
  }
  const backdrop = document.createElement("div");
  backdrop.className = "sheet-backdrop";
  backdrop.innerHTML = `
    <div class="sheet ${className}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title || "面板")}">
      <div class="sheet-grab"></div>
      <div class="sheet-head">
        <h3>${escapeHtml(title || "")}</h3>
        <div class="spacer"></div>
        <button class="icon-btn ghost" data-close aria-label="关闭">${icon("close", 18)}</button>
      </div>
      <div class="sheet-body">${body || ""}</div>
      ${foot ? `<div class="sheet-foot">${foot}</div>` : ""}
    </div>`;
  sheetHost.appendChild(backdrop);
  const api = {
    el: backdrop,
    key: dedupeKey,
    body: backdrop.querySelector(".sheet-body"),
    close(result) {
      const idx = openSheets.indexOf(api);
      if (idx >= 0) openSheets.splice(idx, 1);
      if (api.key) openingKeys.delete(api.key);
      backdrop.classList.remove("show");
      setTimeout(() => backdrop.remove(), 220);
      onClose?.(result);
    },
    setFoot(html) {
      const footEl = backdrop.querySelector(".sheet-foot");
      if (footEl) footEl.innerHTML = html;
      else {
        const div = document.createElement("div");
        div.className = "sheet-foot";
        div.innerHTML = html;
        backdrop.querySelector(".sheet").appendChild(div);
      }
    },
  };
  openSheets.push(api);
  if (dedupeKey) {
    // Release the in-flight guard on the next frame; the sheet is now tracked
    // in openSheets, so later duplicate opens are rejected by the lookup above.
    requestAnimationFrame(() => openingKeys.delete(dedupeKey));
  }
  requestAnimationFrame(() => backdrop.classList.add("show"));
  backdrop.querySelector("[data-close]").addEventListener("click", () => api.close());
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop && dismissible) api.close();
  });
  onMount?.(api);
  return api;
}

export function closeTopSheet() {
  const top = openSheets[openSheets.length - 1];
  if (top) top.close();
}

export function confirmDialog({ title = "确认", message = "", okText = "确定", cancelText = "取消", danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const sheet = openSheet({
      title,
      body: `<p style="font-size:14px;line-height:1.65;color:var(--ink-2);padding:2px 2px 10px">${escapeHtml(message)}</p>`,
      foot: `<button class="btn ghost" data-no>${escapeHtml(cancelText)}</button>
             <button class="btn ${danger ? "danger" : "primary"}" data-yes>${escapeHtml(okText)}</button>`,
      onMount(api) {
        api.el.querySelector("[data-yes]").addEventListener("click", () => {
          settled = true;
          resolve(true);
          api.close();
        });
        api.el.querySelector("[data-no]").addEventListener("click", () => {
          settled = true;
          resolve(false);
          api.close();
        });
      },
      onClose() {
        if (!settled) resolve(false);
      },
    });
    if (!sheet) resolve(false);
  });
}

export function promptDialog({ title = "输入", label = "", value = "", placeholder = "", okText = "确定", type = "text" }) {
  return new Promise((resolve) => {
    let settled = false;
    const sheet = openSheet({
      title,
      body: `<div class="field"><label>${escapeHtml(label)}</label>
        <input class="input" data-input type="${type}" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}" /></div>`,
      foot: `<button class="btn ghost" data-no>取消</button><button class="btn primary" data-yes>${escapeHtml(okText)}</button>`,
      onMount(api) {
        const input = api.el.querySelector("[data-input]");
        setTimeout(() => input.focus(), 120);
        api.el.querySelector("[data-yes]").addEventListener("click", () => {
          settled = true;
          resolve(input.value.trim());
          api.close();
        });
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            settled = true;
            resolve(input.value.trim());
            api.close();
          }
        });
        api.el.querySelector("[data-no]").addEventListener("click", () => {
          settled = true;
          resolve(null);
          api.close();
        });
      },
      onClose() {
        if (!settled) resolve(null);
      },
    });
    if (!sheet) resolve(null);
  });
}

/* ----------------------------- renderers ----------------------------- */

export function chipRow(items, activeId, { dataAttr = "data-chip", allowEmpty = true } = {}) {
  return `<div class="chips">${items
    .map((item) => {
      const active = Array.isArray(activeId) ? activeId.includes(item.id) : item.id === activeId;
      return `<button class="chip ${active ? "active" : ""}" ${dataAttr}="${escapeHtml(item.id)}">
        ${item.color ? `<span class="dot" style="background:${active ? "#fff" : item.color}"></span>` : ""}
        ${escapeHtml(item.label)}
        ${item.count !== undefined ? `<span style="opacity:.7;font-size:11.5px">${item.count}</span>` : ""}
      </button>`;
    })
    .join("")}</div>`;
}

export function pill(text, cls = "") {
  return `<span class="pill ${cls}">${escapeHtml(text)}</span>`;
}

export function avatar(name, color, cls = "") {
  return `<span class="avatar ${cls}" style="background:${darken(color, 0.3)}">${escapeHtml((name || "?").slice(-1))}</span>`;
}

export function emptyState(title, hint, iconName = "inbox") {
  return `<div class="empty"><div class="ico">${icon(iconName, 26)}</div><p><strong style="display:block;color:var(--ink-2);font-size:14px;margin-bottom:4px">${escapeHtml(title)}</strong>${escapeHtml(hint)}</p></div>`;
}

export function switchRow({ id, title, meta, on, data = "" }) {
  return `<div class="switch-row">
    <div class="grow"><div class="title">${escapeHtml(title)}</div>${meta ? `<div class="meta">${escapeHtml(meta)}</div>` : ""}</div>
    <button class="switch ${on ? "on" : ""}" role="switch" aria-checked="${on}" data-switch="${escapeHtml(id)}" ${data}></button>
  </div>`;
}

export function field({ label, name, value = "", type = "text", placeholder = "", rows = 0, attrs = "", options = null }) {
  if (options) {
    return `<div class="field"><label>${escapeHtml(label)}</label>
      <select class="select" name="${escapeHtml(name)}" ${attrs}>
        ${options.map((o) => `<option value="${escapeHtml(o.value)}" ${String(o.value) === String(value) ? "selected" : ""}>${escapeHtml(o.label)}</option>`).join("")}
      </select></div>`;
  }
  if (rows) {
    return `<div class="field"><label>${escapeHtml(label)}</label>
      <textarea class="textarea" name="${escapeHtml(name)}" rows="${rows}" placeholder="${escapeHtml(placeholder)}" ${attrs}>${escapeHtml(value)}</textarea></div>`;
  }
  return `<div class="field"><label>${escapeHtml(label)}</label>
    <input class="input" type="${type}" name="${escapeHtml(name)}" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}" ${attrs} /></div>`;
}

export function readForm(root) {
  const data = {};
  root.querySelectorAll("input[name], select[name], textarea[name]").forEach((el) => {
    if (el.type === "checkbox") data[el.name] = el.checked;
    else if (el.type === "number") data[el.name] = el.value === "" ? null : Number(el.value);
    else data[el.name] = el.value;
  });
  return data;
}

export function busyButton(btn, label = "处理中") {
  if (!btn) return () => {};
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<span class="spin"></span>${escapeHtml(label)}`;
  return () => {
    btn.disabled = false;
    btn.innerHTML = original;
  };
}

export function bindSwitches(root, handler) {
  root.querySelectorAll("[data-switch]").forEach((el) => {
    el.addEventListener("click", async () => {
      const next = !el.classList.contains("on");
      el.classList.toggle("on", next);
      el.setAttribute("aria-checked", String(next));
      haptic();
      await handler(el.dataset.switch, next, el);
    });
  });
}
