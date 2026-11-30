/* Profile / settings: personal info, AI services, notifications, preferences,
 * data export & reset. All local — no server involved. */

import { icon } from "../icons.js";
import { escapeHtml, toast, today } from "../utils.js";
import {
  createProvider,
  clearNotifications,
  deleteProvider,
  deviceCalendars,
  deviceCalendarReady,
  deviceCalendarDiagnostics,
  deviceCalendarTarget,
  deviceCalendarTargetName,
  deviceModelInfo,
  markNotificationsRead,
  nativeAvailable,
  notifications,
  openSettingPage,
  openNotificationChannelPage,
  providers,
  rearmAllReminders,
  refreshDeviceCalendar,
  reminderHealth,
  requestDeviceCalendar,
  rescheduleAllReminders,
  resetAll as resetLocal,
  saveLocal,
  saveSettings,
  sendTestReminder,
  setDeviceCalendarTarget,
  settings,
  state,
  syncDeviceCalendar,
  systemSettingsStatus,
  testProviderConfig,
  unreadCount,
  updateProvider,
  writeTestEventToDevice,
} from "../store.js";

import { busyButton, confirmDialog, field, openSheet, readForm, switchRow } from "../ui.js";
import { appVersion, checkAppVersion, requestNativeUpdate, versionCodeOf } from "../native.js";
import { openLocalProfile } from "./account.js";

const PROVIDER_PRESETS = [
  { name: "OpenAI", fmt: "openai", base_url: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { name: "DeepSeek", fmt: "openai", base_url: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  { name: "通义千问", fmt: "openai", base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus" },
  { name: "Claude (Anthropic)", fmt: "anthropic", base_url: "https://api.anthropic.com", model: "claude-sonnet-4-5" },
  { name: "Google Gemini", fmt: "gemini", base_url: "https://generativelanguage.googleapis.com", model: "gemini-2.0-flash" },
  { name: "Ollama 本地", fmt: "ollama", base_url: "http://127.0.0.1:11434", model: "qwen2.5:7b" },
  { name: "自定义", fmt: "openai", base_url: "", model: "" },
];

const API_FORMATS = [
  { value: "openai", label: "OpenAI 兼容" },
  { value: "anthropic", label: "Anthropic" },
  { value: "gemini", label: "Google Gemini" },
  { value: "ollama", label: "Ollama（本地）" },
];

const FMT_HINTS = {
  openai: "适用于 OpenAI、DeepSeek、通义、Moonshot、GLM 及任何 OpenAI 兼容中转站。",
  anthropic: "Claude 系列。接口地址填 https://api.anthropic.com，模型如 claude-sonnet-4-5。",
  gemini: "Google 官方接口。接口地址填 https://generativelanguage.googleapis.com。",
  ollama: "本地 Ollama 默认 http://127.0.0.1:11434，先运行 ollama pull 拉取模型。",
};

export function renderProfile() {
  const s = settings();
  const u = state.data?.user || {};
  const provs = providers();
  const unread = unreadCount();

  return `
    <div class="card" style="display:flex;align-items:center;gap:14px">
      <button class="avatar lg" data-act="profile" style="background-color:${escapeHtml(s.avatar_color || "#2b52cc")};background-image:none;border:0;padding:0;cursor:pointer" aria-label="编辑个人信息">${escapeHtml(u.initial || "我")}</button>
      <div style="flex:1;min-width:0">
        <div style="font-size:18px;font-weight:700;letter-spacing:-0.02em">${escapeHtml(u.name || "")}</div>
        <div class="tiny muted">${escapeHtml(u.email || "未填写邮箱")} · ${escapeHtml(s.region === "CN" ? "中国大陆" : s.region || "默认")}</div>
      </div>
      <button class="icon-btn ghost" data-notifications aria-label="通知" style="position:relative">
        ${icon("bell", 19)}${unread ? `<span class="badge-dot"></span>` : ""}
      </button>
    </div>

    <div class="section">
      <div class="section-head"><h2>AI 服务</h2><button class="more" data-act="ai-settings">设置</button></div>
      <div class="card" style="padding:6px 14px">
        <div class="row tap" data-act="ai-settings">
          <span class="avatar" style="background:#0f172a;width:30px;height:30px;font-size:12px">${icon("sparkles", 15)}</span>
          <div class="grow">
            <div class="title">我的 AI 服务商</div>
            <div class="meta">${provs.length ? `${provs.length} 个配置 · 默认 ${escapeHtml(provs.find((p) => p.is_default)?.name || provs[0].name)}` : "未配置 · 使用本地排程引擎"}</div>
          </div>
          ${icon("chevron", 16, "chev")}
        </div>
      </div>
    </div>

    <div class="section">
      <div class="section-head"><h2>设备日历</h2></div>
      <div class="card" style="padding:6px 14px">
        ${nativeAvailable()
          ? `<div class="row tap" data-act="device-calendar">
              <span class="avatar" style="background:#0f766e;width:30px;height:30px;font-size:12px">${icon("calendar", 15)}</span>
              <div class="grow">
                <div class="title">手机系统日历</div>
                <div class="meta">${deviceCalendarReady() ? "已授权 · 可读写" : "需要日历权限"}</div>
              </div>
              <span class="pill ${deviceCalendarReady() ? "ok" : ""}">${deviceCalendarReady() ? "已连接" : "未授权"}</span>
            </div>`
          : `<div class="card"><div class="empty" style="padding:14px"><div class="tiny muted" style="line-height:1.6">安装手机 App 后可读写系统日历；在浏览器中打开时此功能不可用。</div></div></div>`}
      </div>
    </div>

    <div class="section">
      <div class="section-head"><h2>偏好设置</h2></div>
      <div class="card" style="padding:6px 14px">
        <div class="row tap" data-act="region">
          <div class="grow"><div class="title">语言与地区</div><div class="meta">${escapeHtml(regionLabel(s.region))} · ${s.time_format === "12" ? "12 小时制" : "24 小时制"} · 周${s.week_start === 1 ? "一" : "日"}开始</div></div>
          ${icon("chevron", 16, "chev")}
        </div>
        <div class="row tap" data-act="notify">
          <div class="grow"><div class="title">通知与提醒</div><div class="meta">${s.notify_enabled ? `已开启 · 默认提前 ${s.notify_lead_minutes} 分钟` : "已关闭"}</div></div>
          ${icon("chevron", 16, "chev")}
        </div>
        <div class="row tap" data-act="privacy">
          <div class="grow"><div class="title">隐私与 AI 数据</div><div class="meta">${s.ai_privacy_mode ? "仅发送忙闲信息" : "发送任务标题与时间"}</div></div>
          ${icon("chevron", 16, "chev")}
        </div>
        <div class="row tap" data-act="work-hours">
          <div class="grow"><div class="title">工作时间与排程偏好</div><div class="meta">${s.work_start || "09:00"} – ${s.work_end || "18:30"} · 最晚 ${s.latest_end || "21:30"} · 每日上限 ${Math.round((s.max_daily_minutes || 360) / 60)} 小时</div></div>
          ${icon("chevron", 16, "chev")}
        </div>
      </div>
    </div>

    <div class="section">
      <div class="section-head"><h2>数据</h2></div>
      <div class="card" style="padding:6px 14px">
        <div class="row tap" data-act="export">
          <span class="avatar" style="background:#334155;width:30px;height:30px;font-size:12px">${icon("download", 15)}</span>
          <div class="grow"><div class="title">导出备份</div><div class="meta">下载 JSON 备份，可在另一台设备导入</div></div>
          ${icon("chevron", 16, "chev")}
        </div>
        <div class="row tap" data-act="import">
          <span class="avatar" style="background:#334155;width:30px;height:30px;font-size:12px">${icon("upload", 15)}</span>
          <div class="grow"><div class="title">导入备份</div><div class="meta">从 JSON 备份恢复</div></div>
          ${icon("chevron", 16, "chev")}
        </div>
        <div class="row tap" data-act="export-ics">
          <span class="avatar" style="background:#334155;width:30px;height:30px;font-size:12px">${icon("calendar", 15)}</span>
          <div class="grow"><div class="title">导出 .ics 日历</div><div class="meta">导入到系统日历或第三方应用</div></div>
          ${icon("chevron", 16, "chev")}
        </div>
        <div class="row tap" data-act="reset">
          <div class="grow"><div class="title" style="color:#b42318">重置为初始数据</div><div class="meta">清空本机日程、待办、设置</div></div>
          ${icon("chevron", 16, "chev")}
        </div>
      </div>
    </div>

    <div class="section">
      <div class="card" style="background:var(--surface-2);box-shadow:none">
        <div class="hstack"><span style="color:var(--muted)">${icon("shield", 16)}</span>
          <span class="tiny muted" style="line-height:1.6">所有数据（日程、待办、设置、AI 配置）只保存在本机，不上传任何服务器。AI 排程使用你配置的服务商，密钥仅存本机。</span>
        </div>
      </div>
      <div class="card" style="padding:6px 14px;margin-top:12px">
        <div class="row tap" data-act="check-update">
          <span class="avatar" style="background:#334155;width:30px;height:30px;font-size:12px">${icon("download", 15)}</span>
          <div class="grow">
            <div class="title">检查更新</div>
            <div class="meta" data-update-meta>${appVersion() ? `当前版本 ${escapeHtml(appVersion())}` : "网页版 · 从 GitHub 获取最新版本"}</div>
          </div>
          ${icon("chevron", 16, "chev")}
        </div>
      </div>
      <p class="tiny muted center" style="margin:14px 0 6px">智能日程助手 v${escapeHtml(appVersion() || state.data?.version || "1.0.0")}</p>
    </div>
  `;
}

function regionLabel(region) {
  return { CN: "中国大陆", TW: "台湾", HK: "香港", MO: "澳门", OTHER: "其他地区" }[region] || "默认";
}

/* ------------------------------ bindings ------------------------------ */

export function bindProfile(root) {
  root.querySelectorAll("[data-notifications]").forEach((b) => b.addEventListener("click", () => openNotifications()));
  root.querySelectorAll('[data-act="ai-settings"]').forEach((el) => el.addEventListener("click", openAISettings));
  root.querySelectorAll('[data-act="profile"]').forEach((el) => el.addEventListener("click", openLocalProfile));
  root.querySelector('[data-act="device-calendar"]')?.addEventListener("click", openDeviceCalendar);
  root.querySelector('[data-act="region"]')?.addEventListener("click", openRegion);
  root.querySelector('[data-act="notify"]')?.addEventListener("click", openNotificationsSettings);
  root.querySelector('[data-act="privacy"]')?.addEventListener("click", openPrivacy);
  root.querySelector('[data-act="work-hours"]')?.addEventListener("click", openWorkHours);
  root.querySelector('[data-act="export"]')?.addEventListener("click", openExport);
  root.querySelector('[data-act="import"]')?.addEventListener("click", openImport);
  root.querySelector('[data-act="export-ics"]')?.addEventListener("click", openExportICS);
  root.querySelector('[data-act="reset"]')?.addEventListener("click", resetAll);
  root.querySelector('[data-act="check-update"]')?.addEventListener("click", openUpdateSheet);
}

/* ------------------------------ AI settings ------------------------------ */

function openAISettings() {
  const provs = providers();
  openSheet({
    title: "AI 服务设置",
    body: `
      <div class="section-head" style="margin-top:4px"><h2>我的 AI 服务商</h2>
        <button class="more" data-add>${icon("plus", 13)} 添加</button></div>
      ${
        provs.length
          ? `<div class="card" style="padding:6px 14px">${provs
              .map(
                (p) => `<div class="row tap" data-prov="${p.id}">
                  <div class="grow"><div class="title">${escapeHtml(p.name)}${p.is_default ? ` <span class="pill info">默认</span>` : ""}</div>
                    <div class="meta">${escapeHtml(p.model)} · ${escapeHtml(p.base_url)}</div>
                    <div class="tiny muted" style="margin-top:2px">${API_FORMATS.find((f) => f.value === p.provider_type)?.label || "OpenAI 兼容"} · 密钥 ${p.api_key ? "已保存（仅本机）" : "未填写"}${p.last_test_at ? ` · 最近测试 ${p.last_test_ok ? "成功" : "失败"}` : ""}</div>
                  </div>
                  ${icon("chevron", 16, "chev")}
                </div>`,
              )
              .join("")}</div>`
          : `<div class="card"><div class="empty" style="padding:18px"><p><strong style="display:block;color:var(--ink-2);margin-bottom:4px">还没有配置自定义 AI</strong>未配置时使用内置本地排程引擎，基础日程与提醒不受影响。</p></div></div>`
      }
      <p class="tiny muted" style="margin:10px 4px 0;line-height:1.6">所有 AI 能力均为你自带的配置（BYOK），支持 OpenAI 兼容、Anthropic、Gemini 与本地 Ollama。密钥只保存在本机，不会上传。</p>
    `,
    onMount(apiSheet) {
      apiSheet.el.querySelector("[data-add]").addEventListener("click", () => {
        apiSheet.close();
        openProviderEditor(null);
      });
      apiSheet.el.querySelectorAll("[data-prov]").forEach((el) =>
        el.addEventListener("click", () => {
          const p = providers().find((x) => x.id === el.dataset.prov);
          apiSheet.close();
          openProviderEditor(p);
        }),
      );
    },
  });
}

function openProviderEditor(provider) {
  const isEdit = !!provider;
  const preset = PROVIDER_PRESETS[0];
  const fmt = provider?.provider_type || "openai";
  openSheet({
    title: isEdit ? "编辑 AI 服务商" : "添加 AI 服务商",
    body: `
      ${!isEdit ? `<div class="field"><label>快速选择</label><div class="chips" style="flex-wrap:wrap">${PROVIDER_PRESETS.map((p, i) => `<button class="chip ${i === 0 ? "active" : ""}" data-preset="${i}">${p.name}</button>`).join("")}</div></div>` : ""}
      <div class="field"><label>API 格式</label>
        <select class="select" name="provider_type">${API_FORMATS.map((f) => `<option value="${f.value}" ${f.value === fmt ? "selected" : ""}>${f.label}</option>`).join("")}</select>
        <p class="tiny muted" style="margin-top:6px" data-fmt-hint></p>
      </div>
      ${field({ label: "名称", name: "name", value: provider?.name || preset.name, placeholder: "例如：我的 OpenAI" })}
      ${field({ label: "接口地址（Base URL）", name: "base_url", value: provider?.base_url || preset.base_url, placeholder: "https://api.openai.com/v1" })}
      ${field({ label: "模型名称", name: "model", value: provider?.model || preset.model, placeholder: "gpt-4o-mini" })}
      ${fmt === "ollama"
        ? `<div class="notice info">${icon("info", 15)}<span>Ollama 本地运行，无需 API Key。</span></div>`
        : `<div class="field"><label>API Key</label>
        <input class="input" type="password" name="api_key" placeholder="${isEdit && provider.api_key ? `已保存（仅本机），留空则不修改` : "sk-..."}" autocomplete="off" />
        <p class="tiny muted" style="margin-top:6px">密钥只保存在本机 localStorage，不会上传。</p>
      </div>`}
      <div class="field-row">
        <div class="field"><label>Temperature</label><input class="input" type="number" step="0.1" min="0" max="2" name="temperature" value="${provider?.temperature ?? 0.3}" /></div>
        <div class="field"><label>最大 Token</label><input class="input" type="number" min="100" max="32000" name="max_tokens" value="${provider?.max_tokens ?? 1200}" /></div>
      </div>
      ${switchRow({ id: "is_default", title: "设为默认", meta: "AI 排程优先使用该配置", on: provider?.is_default ?? !providers().length })}
      <div data-test-result></div>
    `,
    foot: isEdit
      ? `<button class="btn ghost" data-act="delete" style="flex:0 0 46px;padding:0;color:#b42318">${icon("trash", 18)}</button>
          <button class="btn ghost" data-act="test">测试连接</button>
          <button class="btn primary" data-act="save">保存</button>`
      : `<button class="btn ghost" data-act="test" disabled>测试连接</button><button class="btn primary" data-act="save">保存</button>`,
    onMount(apiSheet) {
      const root = apiSheet.el;
      let defaultOn = provider?.is_default ?? !providers().length;
      const sw = root.querySelector('[data-switch="is_default"]');
      sw?.addEventListener("click", () => {
        defaultOn = !defaultOn;
        sw.classList.toggle("on", defaultOn);
      });

      const setHint = (value) => {
        const el = root.querySelector("[data-fmt-hint]");
        if (el) el.textContent = FMT_HINTS[value] || "";
      };
      const fmtSelect = root.querySelector('[name="provider_type"]');
      setHint(fmt);
      fmtSelect?.addEventListener("change", () => setHint(fmtSelect.value));

      root.querySelectorAll("[data-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const p = PROVIDER_PRESETS[Number(btn.dataset.preset)];
          root.querySelectorAll("[data-preset]").forEach((b) => b.classList.toggle("active", b === btn));
          root.querySelector('[name="name"]').value = p.name;
          root.querySelector('[name="base_url"]').value = p.base_url;
          root.querySelector('[name="model"]').value = p.model;
          if (p.fmt && fmtSelect) {
            fmtSelect.value = p.fmt;
            setHint(p.fmt);
          }
        });
      });
      root.querySelector('[data-act="save"]')?.addEventListener("click", async (e) => {
        const form = readForm(root);
        if (!form.base_url || !form.model) {
          toast("请填写接口地址与模型名称", { type: "err" });
          return;
        }
        const chosenFmt = fmtSelect ? fmtSelect.value : "openai";
        const needsKey = chosenFmt !== "ollama";
        if (needsKey && !form.api_key && !isEdit) {
          toast("请填写 API Key（Ollama 本地模式无需 Key）", { type: "err" });
          return;
        }
        const restore = busyButton(e.currentTarget, "保存中");
        try {
          const payload = { ...form, provider_type: chosenFmt, is_default: defaultOn };
          if (isEdit) {
            if (!payload.api_key) delete payload.api_key;
            updateProvider(provider.id, payload);
          } else {
            if (chosenFmt === "ollama") delete payload.api_key;
            createProvider(payload);
          }
          apiSheet.close();
          window.__rerender();
          toast(isEdit ? "已保存" : "已添加 AI 服务商", { type: "ok" });
        } catch (err) {
          restore();
          toast(err.message, { type: "err" });
        }
      });
      root.querySelector('[data-act="test"]')?.addEventListener("click", async (e) => {
        if (!isEdit) return;
        const restore = busyButton(e.currentTarget, "测试中");
        const box = root.querySelector("[data-test-result]");
        try {
          const res = await testProviderConfig(provider);
          box.innerHTML = `<div class="notice ${res.ok ? "ok" : "danger"}" style="margin-top:8px">${icon(res.ok ? "check" : "warning", 15)}<span>${escapeHtml(res.message)} · ${res.latency_ms}ms</span></div>`;
        } catch (err) {
          box.innerHTML = `<div class="notice danger" style="margin-top:8px">${icon("warning", 15)}<span>${escapeHtml(err.message)}</span></div>`;
        } finally {
          restore();
        }
      });
      root.querySelector('[data-act="delete"]')?.addEventListener("click", async () => {
        const ok = await confirmDialog({ title: "删除配置", message: `确定删除「${provider.name}」？密钥会一并删除。`, okText: "删除", danger: true });
        if (!ok) return;
        deleteProvider(provider.id);
        apiSheet.close();
        window.__rerender();
        toast("已删除");
      });
    },
  });
}

/* ------------------------------ device calendar ------------------------------ */

function openDeviceCalendar() {
  if (!nativeAvailable()) {
    toast("此功能仅在手机 App 中可用");
    return;
  }
  refreshDeviceCalendar({ silent: true });
  const ready = deviceCalendarReady();
  const writable = deviceCalendars().filter((c) => c.writable);
  const target = deviceCalendarTarget();
  const targetName = deviceCalendarTargetName();
  const sys = systemSettingsStatus() || {};
  const info = deviceModelInfo() || {};
  const localCount = (state.data?.events || []).filter((e) => e.eventId != null).length;
  const diag = ready ? deviceCalendarDiagnostics() : null;

  const statusRow = (title, ok, meta, action, label) => `
    <div class="row" style="border:0">
      <div class="grow"><div class="title">${escapeHtml(title)}</div><div class="meta">${escapeHtml(meta)}</div></div>
      <span class="pill ${ok ? "ok" : ""}">${ok ? "已开启" : "未开启"}</span>
      ${ok ? "" : `<button class="btn sm ghost" data-setting="${action}">${escapeHtml(label)}</button>`}
    </div>`;

  openSheet({
    title: "手机日历",
    body: `
      <div class="card">
        <div class="row" style="border:0">
          <span class="avatar" style="background:#0f766e;width:34px;height:34px;font-size:13px">${icon("calendar", 17)}</span>
          <div class="grow">
            <div class="title">手机系统日历</div>
            <div class="meta">${ready
              ? `已授权 · 读到 ${state.deviceEvents?.length || 0} 个日程 · 已写入 ${localCount} 个`
              : "还没有日历权限，无法读写手机日历"}</div>
          </div>
          <span class="pill ${ready ? "ok" : ""}">${ready ? "已连接" : "未授权"}</span>
        </div>
        ${ready && state.deviceSyncAt ? `<div class="tiny muted" style="padding:0 4px 8px">上次同步 ${escapeHtml(state.deviceSyncAt)}</div>` : ""}
        ${state.deviceCalendarError ? `<div class="notice danger" style="margin:10px 0">${icon("warning", 15)}<span>${escapeHtml(state.deviceCalendarError)}</span></div>` : ""}
      </div>

      ${ready
        ? `<div class="section" style="margin-top:14px">
             <div class="section-head"><h2>写入哪个手机日历</h2></div>
             <div class="card" style="padding:6px 14px">
               <div class="row" style="border:0">
                 <div class="grow"><div class="title">${escapeHtml(targetName)}</div>
                 <div class="meta">新建「手机日历」日程时写入这里</div></div>
               </div>
               ${writable.length > 1
                 ? `<div class="field" style="padding:0 0 10px">
                      <select class="input" data-cal-target>
                        <option value="0" ${target ? "" : "selected"}>自动选择（推荐）</option>
                        ${writable.map((c) => `<option value="${c.id}" ${Number(c.id) === Number(target) ? "selected" : ""}>${escapeHtml(c.name)}${c.account ? ` · ${escapeHtml(c.account)}` : ""}</option>`).join("")}
                      </select>
                    </div>`
                 : ""}
             </div>
           </div>
           <div class="btn-row" style="margin-top:12px">
             <button class="btn primary" data-sync>${icon("refresh", 14)} 立即同步</button>
             <button class="btn ghost" data-export>导出 .ics</button>
           </div>
           <div class="btn-row" style="margin-top:8px">
             <button class="btn ghost block" data-test-write>写入一条测试日程（验证同步）</button>
           </div>
           ${diag
             ? `<div class="card" style="margin-top:12px;padding:10px 14px">
                  <div class="tiny muted" style="line-height:1.7">
                    诊断：系统日历 ${Number(diag.total || 0)} 个，其中可写 ${Number(diag.writable || 0)} 个<br/>
                    读写权限：${diag.read ? "读 ✓" : "读 ✗"} ${diag.write ? "写 ✓" : "写 ✗"}<br/>
                    ${Array.isArray(diag.calendars) && diag.calendars.length
                      ? `日历列表：${diag.calendars.map((c) => `${escapeHtml(c.name)}${c.writable ? "" : "(只读)"}`).join("、")}`
                      : "未读取到任何日历账户"}
                  </div>
                </div>`
             : ""}
           <p class="tiny muted" style="margin-top:10px;line-height:1.7">「手机日历」和「我的日历」是两个独立日历：选「手机日历」的日程只写进手机系统日历，选「我的日历」的只留在应用里，互不影响。系统日历里已有的日程会显示在时间线上并标注「手机日历」。</p>`
        : `<button class="btn primary block" style="margin-top:12px" data-request>授权并读取</button>
           <p class="tiny muted" style="margin-top:10px;line-height:1.7">授权后可以读取手机日历里的日程，也可以把新建的日程写进手机日历。</p>`}

      <div class="section" style="margin-top:18px">
        <div class="section-head">
          <h2>系统权限（小米 / OPPO / vivo / 华为）</h2>
        </div>
        <div class="card" style="padding:6px 14px">
          ${statusRow("通知权限", sys.notifications !== false, "关掉就收不到日程提醒", "notifications", "去开启")}
          ${statusRow("精确闹钟", sys.exactAlarm !== false, "关闭后提醒可能延迟几分钟", "exactAlarm", "去开启")}
          ${statusRow("后台运行 / 电池优化", sys.batteryUnrestricted !== false, "MIUI、ColorOS、Funtouch 常会杀掉后台提醒", "battery", "去设置")}
          ${statusRow("安装未知应用", sys.installPackages !== false, "用于安装从 GitHub 下载的新版本", "install", "去开启")}
        </div>
        ${info.maker ? `<p class="tiny muted" style="margin-top:8px;line-height:1.6">当前设备：${escapeHtml(info.maker)} ${escapeHtml(info.model || "")} · Android ${escapeHtml(String(info.sdk || ""))}</p>` : ""}
      </div>
    `,
    onMount(apiSheet) {
      const rerender = () => {
        apiSheet.close();
        openDeviceCalendar();
      };
      apiSheet.el.querySelector("[data-request]")?.addEventListener("click", () => {
        // requestDeviceCalendar triggers the system permission dialog; when it
        // closes the shell pushes __onCalendarPermission, which refreshes
        // the device events and re-renders.
        const granted = requestDeviceCalendar();
        if (granted) rerender();
        else toast("请在系统弹窗中点击「允许」，然后回到这里");
      });
      apiSheet.el.querySelector("[data-cal-target]")?.addEventListener("change", (e) => {
        setDeviceCalendarTarget(Number(e.currentTarget.value) || 0);
        toast(Number(e.currentTarget.value) ? `写入日历已切换为 ${deviceCalendarTargetName()}` : "已改为自动选择日历", { type: "ok" });
        rerender();
      });
      apiSheet.el.querySelector("[data-sync]")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        const original = btn.innerHTML;
        // Immediate visual feedback: the provider read is synchronous, so paint
        // the busy state first and let the toast carry the result.
        btn.disabled = true;
        btn.innerHTML = `<span class="spin" style="border-color:#cdd7ea;border-top-color:var(--brand)"></span> 同步中…`;
        await new Promise((r) => setTimeout(r, 120));
        try {
          const res = await syncDeviceCalendar();
          btn.disabled = false;
          btn.innerHTML = original;
          if (res.ok) {
            toast(`同步完成：手机日历里有 ${res.count} 个日程`, { type: "ok", duration: 3000 });
            rerender();
          } else {
            toast(res.error || "同步失败", { type: "err", duration: 4000 });
            rerender();
          }
        } catch (err) {
          btn.disabled = false;
          btn.innerHTML = original;
          toast(err.message || "同步失败", { type: "err" });
        }
      });
      apiSheet.el.querySelector("[data-export]")?.addEventListener("click", () => openExportICS());
      apiSheet.el.querySelector("[data-test-write]")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        const original = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = `<span class="spin" style="border-color:#cdd7ea;border-top-color:var(--brand)"></span> 正在写入…`;
        await new Promise((r) => setTimeout(r, 120));
        try {
          const res = writeTestEventToDevice();
          btn.disabled = false;
          btn.innerHTML = original;
          if (res?.ok) {
            toast(`写入成功：${res.calendarName || "手机日历"}（2 分钟后开始，可在系统日历查看）`, { type: "ok", duration: 4500 });
          } else {
            toast(res?.message || "写入失败，请查看下方诊断信息", { type: "err", duration: 5000 });
          }
          rerender();
        } catch (err) {
          btn.disabled = false;
          btn.innerHTML = original;
          toast(err.message || "写入失败", { type: "err" });
        }
      });
      apiSheet.el.querySelectorAll("[data-setting]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const ok = openSettingPage(btn.dataset.setting);
          if (!ok) toast("请到系统设置里手动开启", { type: "err" });
        });
      });
    },
  });
}

/* ------------------------------ preferences ------------------------------ */

function openRegion() {
  const s = settings();
  openSheet({
    title: "语言与地区",
    body: `
      ${field({ label: "地区", name: "region", value: s.region, options: [
        { value: "CN", label: "中国大陆" }, { value: "TW", label: "台湾" }, { value: "HK", label: "香港" },
        { value: "MO", label: "澳门" }, { value: "OTHER", label: "其他地区" }] })}
      ${field({ label: "时区", name: "timezone", value: s.timezone, options: [
        { value: "Asia/Shanghai", label: "Asia/Shanghai (UTC+8)" }, { value: "Asia/Hong_Kong", label: "Asia/Hong_Kong" },
        { value: "Asia/Taipei", label: "Asia/Taipei" }, { value: "Asia/Macau", label: "Asia/Macau" }] })}
      ${field({ label: "时间制式", name: "time_format", value: s.time_format, options: [
        { value: "24", label: "24 小时制" }, { value: "12", label: "12 小时制" }] })}
      ${field({ label: "每周起始日", name: "week_start", value: String(s.week_start), options: [
        { value: "1", label: "周一" }, { value: "0", label: "周日" }] })}
      ${switchRow({ id: "show_lunar", title: "显示农历与节气", meta: "在月历和首页显示农历日期", on: s.show_lunar })}
    `,
    foot: `<button class="btn ghost" data-cancel>取消</button><button class="btn primary" data-save>保存</button>`,
    onMount(apiSheet) {
      let lunar = s.show_lunar;
      apiSheet.el.querySelector('[data-switch="show_lunar"]')?.addEventListener("click", (e) => {
        lunar = !lunar;
        e.currentTarget.classList.toggle("on", lunar);
      });
      apiSheet.el.querySelector("[data-cancel]").addEventListener("click", () => apiSheet.close());
      apiSheet.el.querySelector("[data-save]").addEventListener("click", () => {
        const form = readForm(apiSheet.el);
        saveSettings({ ...form, week_start: Number(form.week_start), show_lunar: lunar });
        apiSheet.close();
        window.__rerender();
        toast("已保存", { type: "ok" });
      });
    },
  });
}

function openNotificationsSettings() {
  const s = settings();
  const health = reminderHealth() || {};
  const inApp = nativeAvailable();
  openSheet({
    title: "通知与提醒",
    body: `
      ${switchRow({ id: "notify_enabled", title: "开启通知提醒", meta: "日程开始前通过系统通知提醒", on: s.notify_enabled })}
      ${field({ label: "默认提前分钟（0 = 准时提醒）", name: "notify_lead_minutes", value: s.notify_lead_minutes ?? 0, type: "number" })}
      ${switchRow({ id: "quiet_hours", title: "专注时段不提醒", meta: "设置时间内静默（09:00-12:00）", on: s.quiet_hours })}
      ${inApp
        ? `<div class="section" style="margin-top:14px">
             <div class="section-head"><h2>提醒自检</h2></div>
             <div class="card" style="padding:6px 14px">
               <div class="row" style="border:0">
                 <div class="grow"><div class="title">通知权限</div><div class="meta">关掉就收不到任何提醒</div></div>
                 <span class="pill ${health.notifications !== false ? "ok" : ""}">${health.notifications !== false ? "已开启" : "未开启"}</span>
               </div>
               <div class="row" style="border:0">
                 <div class="grow"><div class="title">精确闹钟</div><div class="meta">关闭后提醒可能晚几分钟</div></div>
                 <span class="pill ${health.exactAlarm !== false ? "ok" : ""}">${health.exactAlarm !== false ? "已开启" : "未开启"}</span>
               </div>
               <div class="row" style="border:0">
                 <div class="grow"><div class="title">通知渠道</div><div class="meta">「日程提醒」通知分类，影响是否横幅弹出</div></div>
                 <span class="pill ${Number(health.channelImportance || 0) >= 3 ? "ok" : ""}">${Number(health.channelImportance || 0) >= 3 ? "高优先级" : "可能静音"}</span>
                 <button class="btn sm ghost" data-channel>去设置</button>
               </div>
               <div class="row" style="border:0">
                 <div class="grow"><div class="title">已登记的提醒</div><div class="meta">将在到点时弹出系统通知</div></div>
                 <span class="pill info">${Number(health.pending || 0)} 条</span>
               </div>
             </div>
             <div class="btn-row" style="margin-top:10px">
               <button class="btn ghost" data-test>发送测试提醒</button>
               <button class="btn ghost" data-rearm>重新登记</button>
             </div>
             <p class="tiny muted" style="margin-top:8px;line-height:1.6">测试提醒会在 5 秒后弹出通知。如果通知没出现，请到「手机日历 → 系统权限」里把通知和后台运行都打开（小米 / OPPO / vivo 默认会限制后台）。</p>
           </div>`
        : ""}
    `,
    foot: `<button class="btn ghost" data-cancel>取消</button><button class="btn primary" data-save>保存</button>`,
    onMount(apiSheet) {
      const sw = apiSheet.el.querySelector('[data-switch="notify_enabled"]');
      sw?.addEventListener("click", (e) => e.currentTarget.classList.toggle("on"));
      const sw2 = apiSheet.el.querySelector('[data-switch="quiet_hours"]');
      sw2?.addEventListener("click", (e) => e.currentTarget.classList.toggle("on"));
      apiSheet.el.querySelector("[data-test]")?.addEventListener("click", () => {
        const res = sendTestReminder();
        if (!res) {
          toast("当前环境无法发送系统通知", { type: "err" });
          return;
        }
        if (!res.notifications) {
          toast("通知权限被关闭了，请先到系统设置里允许通知", { type: "err", duration: 4500 });
          return;
        }
        toast(res.exact === false ? "已安排测试提醒（精确闹钟未开启，可能延迟）" : "5 秒后会弹出一条测试提醒", { type: "ok", duration: 3500 });
      });
      apiSheet.el.querySelector("[data-channel]")?.addEventListener("click", () => {
        const ok = openNotificationChannelPage();
        if (!ok) toast("请到系统设置 → 通知 → 智能日程助手 中调整", { type: "err" });
      });
      apiSheet.el.querySelector("[data-rearm]")?.addEventListener("click", () => {
        const res = rearmAllReminders();
        const scheduled = rescheduleAllReminders();
        toast(`已重新登记 ${Math.max(Number(res?.armed || 0), scheduled.count)} 条提醒`, { type: "ok" });
      });
      apiSheet.el.querySelector("[data-cancel]").addEventListener("click", () => apiSheet.close());
      apiSheet.el.querySelector("[data-save]").addEventListener("click", () => {
        const form = readForm(apiSheet.el);
        const enabled = sw?.classList.contains("on");
        const quiet = sw2?.classList.contains("on");
        saveSettings({ ...form, notify_enabled: !!enabled, quiet_hours: !!quiet });
        rescheduleAllReminders();
        apiSheet.close();
        window.__rerender();
        toast("已保存", { type: "ok" });
      });
    },
  });
}

function openPrivacy() {
  const s = settings();
  openSheet({
    title: "隐私与 AI 数据",
    body: `
      ${switchRow({ id: "ai_privacy_mode", title: "仅发送忙闲信息", meta: "开启后只发送时间占用，不发送任务标题", on: s.ai_privacy_mode })}
      <div class="notice info" style="margin-top:12px">${icon("info", 15)}<span>使用自定义 AI 服务商时，提示词与排程上下文会直接发送给你配置的服务商。AI 配置与密钥只保存在本机，不会上传。</span></div>
    `,
    foot: `<button class="btn ghost" data-cancel>取消</button><button class="btn primary" data-save>保存</button>`,
    onMount(apiSheet) {
      const sw = apiSheet.el.querySelector('[data-switch="ai_privacy_mode"]');
      sw?.addEventListener("click", (e) => e.currentTarget.classList.toggle("on"));
      apiSheet.el.querySelector("[data-cancel]").addEventListener("click", () => apiSheet.close());
      apiSheet.el.querySelector("[data-save]").addEventListener("click", () => {
        saveSettings({ ai_privacy_mode: !!sw?.classList.contains("on") });
        apiSheet.close();
        window.__rerender();
        toast("已保存", { type: "ok" });
      });
    },
  });
}

function openWorkHours() {
  const s = settings();
  openSheet({
    title: "工作时间与排程偏好",
    body: `
      <div class="field-row">
        <div class="field"><label>工作开始</label><input class="input" type="time" name="work_start" value="${s.work_start || "09:00"}" /></div>
        <div class="field"><label>工作结束</label><input class="input" type="time" name="work_end" value="${s.work_end || "18:30"}" /></div>
      </div>
      <div class="field"><label>最晚结束时间</label><input class="input" type="time" name="latest_end" value="${s.latest_end || "21:30"}" /></div>
      <div class="field"><label>每日安排上限（小时）</label><input class="input" type="number" step="0.5" min="1" max="16" name="max_daily_hours" value="${Math.round((s.max_daily_minutes || 360) / 60)}" /></div>
      <div class="field"><label>任务间隔缓冲（分钟）</label><input class="input" type="number" min="0" max="120" name="buffer_minutes" value="${s.buffer_minutes || 10}" /></div>
      <p class="tiny muted" style="margin-top:8px;line-height:1.6">这些参数用于 AI 排程与本地排程引擎，决定任务安排在什么时段、多长任务排不下时如何提示。</p>
    `,
    foot: `<button class="btn ghost" data-cancel>取消</button><button class="btn primary" data-save>保存</button>`,
    onMount(apiSheet) {
      apiSheet.el.querySelector("[data-cancel]").addEventListener("click", () => apiSheet.close());
      apiSheet.el.querySelector("[data-save]").addEventListener("click", () => {
        const form = readForm(apiSheet.el);
        const hours = Number(form.max_daily_hours) || 6;
        saveSettings({ ...form, max_daily_minutes: hours * 60 });
        apiSheet.close();
        window.__rerender();
        toast("已保存", { type: "ok" });
      });
    },
  });
}

/* ------------------------------ notifications ------------------------------ */

export function openNotifications() {
  const items = notifications();
  openSheet({
    title: "通知",
    key: "notifications",
    body: items.length
      ? `<div class="card" style="padding:6px 14px">${items
          .map(
            (n) => `<div class="row">
              <div class="grow">
                <div class="title" style="font-size:13.5px">${escapeHtml(n.title)}</div>
                <div class="meta" style="line-height:1.5">${escapeHtml(n.detail || "")}</div>
              </div>
              <span class="pill ${n.type === "error" ? "high" : n.type === "success" ? "ok" : ""}">${escapeHtml((n.created_at || "").slice(5, 16))}</span>
            </div>`,
          )
          .join("")}</div>
         <div class="btn-row" style="margin-top:10px">
           <button class="btn ghost" data-readall>全部标为已读</button>
           <button class="btn ghost" data-clear>清空</button>
         </div>`
      : `<div class="empty"><div class="ico">${icon("bell", 26)}</div><p><strong style="display:block;color:var(--ink-2);font-size:14px;margin-bottom:4px">暂无通知</strong><span class="tiny muted">日程提醒、手机日历写入失败都会记录在这里</span></p></div>`,
    foot: `<button class="btn ghost" data-cancel>关闭</button>`,
    onMount(apiSheet) {
      apiSheet.el.querySelector("[data-cancel]")?.addEventListener("click", () => apiSheet.close());
      apiSheet.el.querySelector("[data-readall]")?.addEventListener("click", () => {
        markNotificationsRead();
        window.__rerender();
        apiSheet.close();
      });
      apiSheet.el.querySelector("[data-clear]")?.addEventListener("click", () => {
        clearNotifications();
        window.__rerender();
        apiSheet.close();
      });
      // Opening the list counts as reading it.
      if (items.some((n) => !n.read)) markNotificationsRead();
    },
  });
}

/* ------------------------------ data ------------------------------ */

function openExport() {
  const data = JSON.stringify(
    {
      version: state.data?.version || "local",
      exported_at: new Date().toISOString(),
      user: state.data?.user,
      events: state.data?.events || [],
      tasks: state.data?.tasks || [],
      settings: state.data?.settings || {},
      providers: (state.data?.providers || []).map((p) => ({ ...p, api_key: p.api_key || "" })),
    },
    null,
    2,
  );
  openSheet({
    title: "导出备份",
    body: `
      <div class="notice info">${icon("info", 15)}<span>备份包含全部日程、待办、设置与 AI 配置。请妥善保存。</span></div>
      <textarea class="input" style="margin-top:10px;min-height:160px" readonly>${escapeHtml(data.slice(0, 4000))}${data.length > 4000 ? "\n…（已截断，点击下载获取完整备份）" : ""}</textarea>
    `,
    foot: `<button class="btn ghost" data-cancel>取消</button><button class="btn primary" data-download>下载 JSON</button>`,
    onMount(apiSheet) {
      apiSheet.el.querySelector("[data-cancel]").addEventListener("click", () => apiSheet.close());
      apiSheet.el.querySelector("[data-download]").addEventListener("click", () => {
        const blob = new Blob([data], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `smart-schedule-backup-${today()}.json`;
        a.click();
        URL.revokeObjectURL(url);
        apiSheet.close();
        toast("备份已下载", { type: "ok" });
      });
    },
  });
}

function openImport() {
  openSheet({
    title: "导入备份",
    body: `
      ${field({ label: "选择备份文件", type: "file", accept: ".json,application/json" })}
      <div class="notice info" style="margin-top:8px">${icon("info", 15)}<span>导入会覆盖当前本机的日程、待办与设置。</span></div>
    `,
    foot: `<button class="btn ghost" data-cancel>取消</button><button class="btn primary" data-import>导入</button>`,
    onMount(apiSheet) {
      const file = apiSheet.el.querySelector('input[type="file"]');
      apiSheet.el.querySelector("[data-cancel]").addEventListener("click", () => apiSheet.close());
      apiSheet.el.querySelector("[data-import]").addEventListener("click", () => {
        if (!file?.files?.length) {
          toast("请选择备份文件", { type: "err" });
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const backup = JSON.parse(reader.result);
            if (!backup.events && !backup.tasks) throw new Error("备份格式不正确");
            state.data.events = backup.events || [];
            state.data.tasks = backup.tasks || [];
            state.data.settings = { ...state.data.settings, ...(backup.settings || {}) };
            state.data.providers = backup.providers || [];
            state.data.user = backup.user || state.data.user;
            saveLocal();
            apiSheet.close();
            window.__rerender();
            toast("导入完成", { type: "ok" });
          } catch (err) {
            toast(err.message, { type: "err" });
          }
        };
        reader.readAsText(file.files[0]);
      });
    },
  });
}

function openExportICS() {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SmartSchedule//EN",
    "CALSCALE:GREGORIAN",
  ];
  for (const ev of state.data?.events || []) {
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${ev.id}@smart-schedule`);
    lines.push(`DTSTART:${ev.start_at.replace("T", "T")}`);
    lines.push(`DTEND:${ev.end_at.replace("T", "T")}`);
    lines.push(`SUMMARY:${escapeHtml(ev.title)}`);
    if (ev.location) lines.push(`LOCATION:${escapeHtml(ev.location)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  const blob = new Blob([lines.join("\n")], { type: "text/calendar" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `smart-schedule-${today()}.ics`;
  a.click();
  URL.revokeObjectURL(url);
  toast("已下载 .ics 日历", { type: "ok" });
}

function resetAll() {
  confirmDialog({
    title: "重置为初始数据",
    message: "将清空本机全部日程、待办、设置与 AI 配置，恢复初始状态。此操作不可撤销。",
    okText: "确认重置",
    danger: true,
  })
    .then((ok) => {
      if (!ok) return;
      resetLocal();
      window.__rerender();
      toast("已恢复初始数据", { type: "ok" });
    });
}

/* ------------------------------ updates ------------------------------ */

function openUpdateSheet() {
  const sheet = openSheet({
    title: "检查更新",
    key: "update",
    body: `<div class="card"><div class="row" style="border:0"><div class="grow">
        <div class="title">正在检查…</div><div class="meta">从 GitHub Releases 获取最新版本</div></div></div></div>`,
  });
  checkAppVersion().then((info) => {
    if (!sheet) return;
    const shellVersion = appVersion();
    const inApp = !!shellVersion;
    if (!info) {
      sheet.body.innerHTML = `<div class="notice danger">${icon("warning", 15)}<span>无法连接 GitHub 获取版本信息，请检查网络。</span></div>
        ${inApp ? `<button class="btn primary block" style="margin-top:12px" data-native>重试更新</button>` : ""}`;
      sheet.el.querySelector("[data-native]")?.addEventListener("click", () => {
        requestNativeUpdate();
        sheet.close();
      });
      return;
    }
    const latest = info.version_name || "";
    const notes = info.notes || "";
    const newer = !inApp || versionCodeOf(latest) > versionCodeOf(shellVersion);
    const sys = inApp ? systemSettingsStatus() || {} : {};
    sheet.body.innerHTML = `
      <div class="card">
        <div class="row" style="border:0">
          <div class="grow"><div class="title">最新版本 ${escapeHtml(latest)}</div>
            <div class="meta">${info.published_at ? escapeHtml(info.published_at.replace("T", " ").slice(0, 16)) : "已发布"}${info.size ? ` · ${(info.size / 1024).toFixed(0)} KB` : ""}</div></div>
          ${inApp ? `<span class="pill ${newer ? "info" : "ok"}">${newer ? "可更新" : "已最新"}</span>` : `<span class="pill info">网页版</span>`}
        </div>
        ${notes ? `<div class="hr"></div><div class="tiny" style="line-height:1.65;color:var(--ink-2);max-height:150px;overflow:auto">${escapeHtml(notes)}</div>` : ""}
      </div>
      ${inApp
        ? `<button class="btn primary block" style="margin-top:12px" data-native>${newer ? "下载并安装更新" : "重新检查"}</button>
           ${sys.installPackages === false
             ? `<button class="btn ghost block" style="margin-top:8px" data-install>开启「安装未知应用」权限</button>`
             : ""}
           <p class="tiny muted" style="margin-top:10px;line-height:1.6">更新包来自 GitHub Releases，下载完成后会调用系统安装器。小米 / OPPO / vivo 需要在系统设置里允许本应用安装应用。</p>`
        : `<div class="notice info" style="margin-top:12px">${icon("info", 15)}<span>网页版始终使用最新版本，无需手动更新。安装 Android 应用后可在此检查更新。</span></div>
           <a class="btn ghost block" style="margin-top:10px;text-align:center" href="https://github.com/Miku10/SmartSchedule/releases" target="_blank" rel="noopener">在 GitHub 查看发布</a>`}
    `;
    sheet.el.querySelector("[data-install]")?.addEventListener("click", () => {
      openSettingPage("install");
    });
    sheet.el.querySelector("[data-native]")?.addEventListener("click", () => {
      requestNativeUpdate();
      sheet.close();
      toast("正在检查并下载更新");
    });
  });
}
