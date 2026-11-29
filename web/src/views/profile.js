/* Profile / settings: account, calendar connections, AI services, notifications,
   privacy, region, workspaces, data export & reset. */

import { icon } from "../icons.js";
import {
  escapeHtml,
  fmtDateCN,
  fmtTime,
  toast,
  today,
  api,
  darken,
  ymd,
  parseDate,
} from "../utils.js";
import {
  connections,
  deviceCalendarReady,
  deviceCalendars,
  loadState,
  nativeAvailable,
  notifications,
  official,
  providers,
  refreshDeviceCalendar,
  saveSettings,
  settings,
  state,
  unreadCount,
  workspaces,
  workspace,
} from "../store.js";
import { busyButton, confirmDialog, field, openSheet, readForm, switchRow } from "../ui.js";
import { appVersion, checkAppVersion, requestNativeUpdate, versionCodeOf } from "../native.js";
import {
  openAccountSheet,
  openLoginForm,
  openOfficialGate,
  openLocalProfile,
  signedIn,
} from "./account.js";

const PROVIDER_PRESETS = [
  { name: "OpenAI", base_url: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { name: "DeepSeek", base_url: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  { name: "通义千问", base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus" },
  { name: "自定义", base_url: "", model: "" },
];

export function renderProfile() {
  const s = settings();
  const user = state.data?.user || {};
  const stats = state.data?.stats || {};
  const officialInfo = official();
  const conns = connections();
  const provs = providers();
  const unread = unreadCount();

  return `
    <div class="card" style="display:flex;align-items:center;gap:14px">
      <button class="avatar lg" data-act="profile" style="background-color:${escapeHtml(s.avatar_color || "#2b52cc")};background-image:none;border:0;padding:0;cursor:pointer" aria-label="编辑个人信息">${escapeHtml(user.initial || "满")}</button>
      <div style="flex:1;min-width:0">
        <div class="hstack" style="gap:6px">
          <div style="font-size:18px;font-weight:700;letter-spacing:-0.02em">${escapeHtml(user.name || "")}</div>
          <span class="pill ${state.data?.signed_in ? "ok" : ""}">${state.data?.signed_in ? "已登录" : "本机资料"}</span>
        </div>
        <div class="tiny muted">${escapeHtml(user.email || "未填写邮箱")} · ${escapeHtml(s.region === "CN" ? "中国大陆" : s.region)}</div>
        <div class="hstack" style="margin-top:6px;gap:6px">
          <span class="pill info">${icon("flame", 11)} 连续 ${stats.streak_days || 0} 天</span>
          <span class="pill">${stats.week_completed || 0} 项本周完成</span>
        </div>
      </div>
      <button class="icon-btn ghost" data-notifications aria-label="通知" style="position:relative">
        ${icon("bell", 19)}${unread ? `<span class="badge-dot"></span>` : ""}
      </button>
    </div>

    <div class="section">
      <div class="section-head"><h2>账号</h2></div>
      <div class="card" style="padding:6px 14px">
        <div class="row tap" data-act="profile">
          <span class="avatar" style="background:${escapeHtml(s.avatar_color || "#2b52cc")};width:30px;height:30px;font-size:12px">${escapeHtml(user.initial || "满")}</span>
          <div class="grow">
            <div class="title">个人信息</div>
            <div class="meta">${state.data?.signed_in ? "昵称、邮箱（账号资料）" : "昵称、邮箱、头像颜色 · 仅保存在本机"}</div>
          </div>
          ${icon("chevron", 16, "chev")}
        </div>
        <div class="row tap" data-act="account">
          <span class="avatar" style="background:${state.data?.signed_in ? "#0f766e" : "#94a3b8"};width:30px;height:30px;font-size:12px">${icon("user", 15)}</span>
          <div class="grow">
            <div class="title">${state.data?.signed_in ? "账号与登录" : "登录 / 注册"}</div>
            <div class="meta">${state.data?.signed_in ? "已登录 · 官方 AI 仍需服务端授权" : "免登录使用；官方 AI 能力需要登录"}</div>
          </div>
          ${icon("chevron", 16, "chev")}
        </div>
      </div>
    </div>

    <div class="section">
      <div class="section-head"><h2>日历连接</h2><button class="more" data-act="connections">管理</button></div>
      <div class="card" style="padding:6px 14px">
        ${conns
          .map(
            (c) => `<div class="row tap" data-conn="${c.id}">
              <span class="avatar" style="background:${connColor(c.provider)};width:30px;height:30px;font-size:12px">${connIcon(c.provider)}</span>
              <div class="grow">
                <div class="title">${escapeHtml(c.account_label)}</div>
                <div class="meta">${statusLabel(c)}${c.last_sync_at ? ` · 上次同步 ${escapeHtml(c.last_sync_at.replace("T", " ").slice(5, 16))}` : ""}</div>
              </div>
              <span class="pill ${c.status === "connected" ? "ok" : c.status === "error" ? "high" : ""}">${statusShort(c.status)}</span>
            </div>`,
          )
          .join("")}
      </div>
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
        <div class="row tap" data-act="official">
          <span class="avatar" style="background:#cbd5e1;width:30px;height:30px;font-size:12px">${icon("cloud", 15)}</span>
          <div class="grow">
            <div class="title">官方 AI 服务</div>
            <div class="meta">${state.data?.signed_in ? "已登录 · 官方未授权" : "需要登录后才能使用"}</div>
          </div>
          <span class="pill">${state.data?.signed_in ? "未授权" : "需登录"}</span>
        </div>
      </div>
    </div>

    <div class="section">
      <div class="section-head"><h2>空间与成员</h2></div>
      <div class="card" style="padding:6px 14px">
        ${workspaces()
          .map(
            (w) => `<div class="row tap" data-ws-info="${w.id}">
              <span style="width:10px;height:10px;border-radius:3px;background:${w.color}"></span>
              <div class="grow"><div class="title">${escapeHtml(w.name)}空间</div>
                <div class="meta">${w.type === "personal" ? "仅自己可见" : `${w.members?.length || 0} 位成员 · ${roleLabel(w.members?.[0]?.role)}`}</div>
              </div>
              <div class="avatar-stack">${(w.members || []).slice(0, 3).map((m) => `<span class="avatar" style="background:${darken(m.color, 0.3)}">${escapeHtml(m.initial)}</span>`).join("")}</div>
            </div>`,
          )
          .join("")}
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
          <div class="grow"><div class="title">工作时间与排程偏好</div><div class="meta">${s.work_start} – ${s.work_end} · 最晚 ${s.latest_end} · 每日上限 ${Math.round((s.max_daily_minutes || 360) / 60)} 小时</div></div>
          ${icon("chevron", 16, "chev")}
        </div>
      </div>
    </div>

    <div class="section">
      <div class="section-head"><h2>数据</h2></div>
      <div class="card" style="padding:6px 14px">
        <div class="row tap" data-act="export">
          <div class="grow"><div class="title">导出数据</div><div class="meta">JSON 全量备份</div></div>
          ${icon("download", 16, "chev")}
        </div>
        <div class="row tap" data-act="export-ics">
          <div class="grow"><div class="title">导出日历（.ics）</div><div class="meta">可导入系统日历或其他日历应用</div></div>
          ${icon("download", 16, "chev")}
        </div>
        <div class="row tap" data-act="import-ics">
          <div class="grow"><div class="title">导入 / 订阅 ICS</div><div class="meta">只读导入第三方日历</div></div>
          ${icon("upload", 16, "chev")}
        </div>
        <div class="row tap" data-act="reset">
          <div class="grow"><div class="title" style="color:#b42318">重置为初始数据</div><div class="meta">恢复到首次使用时的示例内容，此操作不可撤销</div></div>
          ${icon("chevron", 16, "chev")}
        </div>
      </div>
    </div>

    <div class="section">
      <div class="card" style="background:var(--surface-2);box-shadow:none">
        <div class="hstack"><span style="color:var(--muted)">${icon("shield", 16)}</span>
          <span class="tiny muted" style="line-height:1.6">API Key 使用 Fernet 加密保存在服务端，不会明文写入日志或返回给页面。官方 AI 在未获得服务端授权前始终保持关闭。</span>
        </div>
      </div>
      <div class="card" style="padding:6px 14px;margin-top:12px">
        <div class="row tap" data-act="check-update">
          <span class="avatar" style="background:#334155;width:30px;height:30px;font-size:12px">${icon("download", 15)}</span>
          <div class="grow">
            <div class="title">检查更新</div>
            <div class="meta" data-update-meta>${appVersion() ? `当前版本 ${escapeHtml(appVersion())}` : "网页版 · 始终为最新"}</div>
          </div>
          ${icon("chevron", 16, "chev")}
        </div>
      </div>
      <p class="tiny muted center" style="margin:14px 0 6px">智能日程助手 v${escapeHtml(appVersion() || state.data?.version || "1.0.0")}</p>
    </div>
  `;
}

function connColor(provider) {
  return { google: "#9b1c12", outlook: "#0b4f8a", device: "#0f172a", ics: "#8a4b00" }[provider] || "#475569";
}
function connIcon(provider) {
  return { google: "G", outlook: "O", device: "本", ics: "ICS" }[provider] || "?";
}
function statusLabel(c) {
  if (c.status === "connected") return `已连接 · ${modeLabel(c.sync_mode)}`;
  if (c.status === "error") return c.last_error || "同步失败";
  if (c.status === "available") return c.provider === "device" ? "可导出 / 导入 ICS" : "可订阅只读 ICS";
  return "未连接";
}
function statusShort(status) {
  return { connected: "已连接", available: "可用", error: "异常", disconnected: "未连接" }[status] || status;
}
function modeLabel(mode) {
  return { two_way: "双向同步", read_only: "只读", export: "导出", write_only: "仅写入" }[mode] || mode;
}
function roleLabel(role) {
  return { owner: "所有者", admin: "管理员", editor: "编辑者", member: "成员", viewer: "查看者" }[role] || "成员";
}
function regionLabel(region) {
  return { CN: "中国大陆", TW: "台湾", HK: "香港", MO: "澳门", OTHER: "其他地区" }[region] || region;
}

export function bindProfile(root) {
  root.querySelectorAll("[data-notifications]").forEach((b) => b.addEventListener("click", () => openNotifications()));
  root.querySelector('[data-act="connections"]')?.addEventListener("click", openConnections);
  root.querySelectorAll("[data-conn]").forEach((el) => el.addEventListener("click", () => openConnectionDetail(el.dataset.conn)));
  root.querySelectorAll('[data-act="ai-settings"]').forEach((el) => el.addEventListener("click", openAISettings));
  root.querySelector('[data-act="official"]')?.addEventListener("click", openOfficialGate);
  root.querySelectorAll('[data-act="profile"]').forEach((el) => el.addEventListener("click", () => (signedIn() ? openAccountSheet() : openLocalProfile())));
  root.querySelector('[data-act="account"]')?.addEventListener("click", openAccountSheet);
  root.querySelector('[data-act="check-update"]')?.addEventListener("click", openUpdateSheet);
  root.querySelectorAll("[data-ws-info]").forEach((el) => el.addEventListener("click", () => openWorkspaceInfo(el.dataset.wsInfo)));
  root.querySelector('[data-act="region"]')?.addEventListener("click", openRegion);
  root.querySelector('[data-act="notify"]')?.addEventListener("click", openNotificationsSettings);
  root.querySelector('[data-act="privacy"]')?.addEventListener("click", openPrivacy);
  root.querySelector('[data-act="work-hours"]')?.addEventListener("click", openWorkHours);
  root.querySelector('[data-act="export"]')?.addEventListener("click", () => {
    window.location.href = "/api/export";
    toast("正在下载数据备份");
  });
  root.querySelector('[data-act="export-ics"]')?.addEventListener("click", () => {
    window.location.href = "/api/ics/export";
    toast("正在下载 .ics 日历");
  });
  root.querySelector('[data-act="import-ics"]')?.addEventListener("click", openICSImport);
  root.querySelector('[data-act="reset"]')?.addEventListener("click", async () => {
    const ok = await confirmDialog({
      title: "重置为初始数据",
      message: "将删除当前所有日程、待办和 AI 配置，恢复为初始示例数据。此操作不可撤销。",
      okText: "确认重置",
      danger: true,
    });
    if (!ok) return;
    try {
      await api("/api/demo/reset", { method: "POST", body: { confirm: "RESET" } });
      await loadState();
      toast("已恢复初始数据", { type: "ok" });
    } catch (err) {
      toast(err.message, { type: "err" });
    }
  });
}

/* --------------------------- notifications --------------------------- */

export function openNotifications() {
  const items = notifications();
  openSheet({
    title: "通知",
    key: "notifications",
    body: items.length
      ? `<div class="card" style="padding:4px 14px">${items
          .map(
            (n) => `<div class="row" style="align-items:flex-start">
              <span style="width:8px;height:8px;border-radius:50%;margin-top:7px;background:${n.read_at ? "#d5dbe7" : "var(--brand)"}"></span>
              <div class="grow"><div class="title" style="font-size:14px">${escapeHtml(n.title)}</div>
                <div class="meta">${escapeHtml(n.body || "")}</div>
                <div class="tiny muted" style="margin-top:3px">${escapeHtml((n.created_at || "").replace("T", " ").slice(5, 16))}</div></div>
            </div>`,
          )
          .join("")}</div>`
      : `<div class="empty"><div class="ico">${icon("bell", 24)}</div><p>还没有通知</p></div>`,
    foot: items.length ? `<button class="btn ghost" data-readall>全部标为已读</button>` : "",
    onMount(apiSheet) {
      apiSheet.el.querySelector("[data-readall]")?.addEventListener("click", async () => {
        try {
          await api("/api/notifications/read-all", { method: "POST" });
          await loadState({ silent: true });
          apiSheet.close();
          window.__rerender();
          toast("已全部标记为已读");
        } catch (err) {
          toast(err.message, { type: "err" });
        }
      });
    },
  });
}

/* --------------------------- connections --------------------------- */

function openConnections() {
  const conns = connections();
  openSheet({
    title: "日历连接",
    body: `
      <div class="notice info" style="margin-bottom:12px">${icon("info", 15)}<span>设备日历与云端账户分开展示。应用不会保存第三方账号密码，也不会伪造授权状态。</span></div>
      <div class="card" style="padding:6px 14px">
        ${conns
          .map(
            (c) => `<div class="row tap" data-conn="${c.id}">
              <span class="avatar" style="background:${connColor(c.provider)};width:30px;height:30px;font-size:12px">${connIcon(c.provider)}</span>
              <div class="grow"><div class="title">${escapeHtml(c.account_label)}</div><div class="meta">${statusLabel(c)}</div></div>
              <span class="pill ${c.status === "connected" ? "ok" : ""}">${statusShort(c.status)}</span>
            </div>`,
          )
          .join("")}
      </div>
      <div class="section"><div class="section-head"><h2>双通道去重</h2></div>
        <div class="card"><div class="tiny" style="line-height:1.7;color:var(--ink-2)">Android 上的 Google 日历可能同时通过系统日历和 Google API 暴露。若同时开启两条通道，请指定一个主同步通道，避免重复写入。</div>
        <div class="switch-row" style="margin-top:8px"><div class="grow"><div class="title">自动检测重复来源</div><div class="meta">按账户 / 日历 / 事件 ID 匹配，不依赖标题</div></div><span class="pill ok">已开启</span></div></div>
      </div>
    `,
    onMount(apiSheet) {
      apiSheet.el.querySelectorAll("[data-conn]").forEach((el) =>
        el.addEventListener("click", () => {
          apiSheet.close();
          openConnectionDetail(el.dataset.conn);
        }),
      );
    },
  });
}

function openConnectionDetail(id) {
  const conn = connections().find((c) => c.id === id);
  if (!conn) return;
  const isDevice = conn.provider === "device";
  const isICS = conn.provider === "ics";
  const oauth = conn.provider === "google" || conn.provider === "outlook";
  openSheet({
    title: conn.account_label,
    body: `
      <div class="card">
        <div class="row" style="border:0"><div class="grow"><div class="title">连接状态</div><div class="meta">${statusLabel(conn)}</div></div>
          <span class="pill ${conn.status === "connected" ? "ok" : ""}">${statusShort(conn.status)}</span></div>
        <div class="row"><div class="grow"><div class="title">同步模式</div><div class="meta">${modeLabel(conn.sync_mode)}</div></div></div>
        ${conn.scopes?.length ? `<div class="row"><div class="grow"><div class="title">授权范围</div><div class="meta">${conn.scopes.map(escapeHtml).join("、")}</div></div></div>` : ""}
        ${conn.last_error ? `<div class="notice danger" style="margin:10px 0">${icon("warning", 15)}<span>${escapeHtml(conn.last_error)}</span></div>` : ""}
      </div>
      ${
        isICS
          ? `<div class="section"><div class="field"><label>订阅地址（.ics）</label>
              <input class="input" name="url" placeholder="https://example.com/calendar.ics" value="${escapeHtml(conn.config?.url || "")}" />
              <p class="tiny muted" style="margin-top:6px">仅支持 http/https 公网地址，导入后为只读。</p></div>
              <button class="btn primary block" data-sync>保存并同步</button></div>`
          : isDevice
            ? `<div class="section" data-device-panel>
                <div class="card" style="text-align:center;padding:26px 16px" data-device-loading>
                  <span class="spin" style="border-color:#dfe4ee;border-top-color:var(--brand)"></span>
                  <p class="tiny muted" style="margin-top:8px">正在检测系统日历服务…</p>
                </div>
              </div>`
            : `<div class="section">
                <div class="field"><label>OAuth Client ID</label><input class="input" name="client_id" placeholder="由你的 OAuth 应用提供" /></div>
                ${conn.provider === "outlook" ? `<div class="field"><label>云环境</label><select class="select" name="cloud"><option value="global">全球云（Global）</option><option value="21v">21Vianet 中国云</option></select></div>` : ""}
                <div class="notice">${icon("warning", 15)}<span>OAuth 需要服务端配置客户端密钥与回调地址。应用不接收账号密码，也不会假装连接成功。</span></div>
                <button class="btn primary block" style="margin-top:12px" data-oauth>开始授权</button>
              </div>`
      }
      ${conn.status !== "disconnected" && !isDevice ? `<button class="btn danger block" style="margin-top:16px" data-disconnect>断开连接并清除缓存</button>` : ""}
    `,
    onMount(apiSheet) {
      if (isDevice) {
        mountSystemCalendarPanel(apiSheet);
        return;
      }
      apiSheet.el.querySelector("[data-sync]")?.addEventListener("click", async (e) => {
        const url = apiSheet.el.querySelector('[name="url"]')?.value.trim();
        if (!url) {
          toast("请填写订阅地址", { type: "err" });
          return;
        }
        const restore = busyButton(e.currentTarget, "同步中");
        try {
          const res = await api(`/api/connections/${conn.id}/sync`, { method: "POST", body: { url } });
          await api(`/api/connections/${conn.id}`, { method: "PATCH", body: { config: { url }, status: "connected" } });
          await loadState();
          apiSheet.close();
          toast(`同步完成：新增 ${res.created}，更新 ${res.updated}`, { type: "ok" });
        } catch (err) {
          restore();
          toast(err.message, { type: "err" });
        }
      });
      apiSheet.el.querySelector("[data-oauth]")?.addEventListener("click", async (e) => {
        const clientId = apiSheet.el.querySelector('[name="client_id"]')?.value.trim();
        if (!clientId) {
          toast("请先填写 Client ID", { type: "err" });
          return;
        }
        try {
          await api("/api/connections/oauth/start", { method: "POST", body: { provider: conn.provider, client_id: clientId } });
          toast("授权流程已发起");
        } catch (err) {
          toast(err.message, { type: "err" });
        }
      });
      apiSheet.el.querySelector("[data-disconnect]")?.addEventListener("click", async () => {
        const ok = await confirmDialog({ title: "断开连接", message: "将撤销本地授权信息并清除缓存的日历数据，确定继续？", okText: "断开", danger: true });
        if (!ok) return;
        try {
          await api(`/api/connections/${conn.id}/disconnect`, { method: "POST" });
          await loadState();
          apiSheet.close();
          window.__rerender();
          toast("已断开连接", { type: "ok" });
        } catch (err) {
          toast(err.message, { type: "err" });
        }
      });
      apiSheet.el.querySelector("[data-export]")?.addEventListener("click", () => {
        window.location.href = "/api/ics/export";
      });
      apiSheet.el.querySelector("[data-import]")?.addEventListener("click", () => {
        apiSheet.close();
        openICSImport();
      });
    },
  });
}

function mountSystemCalendarPanel(apiSheet) {
  const host = apiSheet.el.querySelector("[data-device-panel]");
  if (!host) return;

  // Inside the packaged app the phone's own calendar is reachable directly.
  if (nativeAvailable()) {
    mountPhoneCalendarPanel(host, apiSheet);
    return;
  }
  mountServerCalendarPanel(apiSheet);
}

function mountPhoneCalendarPanel(host, apiSheet) {
  const render = () => {
    const ready = deviceCalendarReady();
    const calendars = ready ? deviceCalendars() : [];
    const count = (state.deviceEvents || []).length;
    host.innerHTML = `
      <div class="card">
        <div class="row" style="border:0">
          <span class="avatar" style="background:#0f766e;width:34px;height:34px;font-size:13px">${icon("calendar", 17)}</span>
          <div class="grow">
            <div class="title">手机系统日历</div>
            <div class="meta">${ready ? `已授权 · 读取到 ${count} 个日程` : "需要日历读写权限"}</div>
          </div>
          <span class="pill ${ready ? "ok" : ""}">${ready ? "已连接" : "未授权"}</span>
        </div>
        ${ready && calendars.length ? `<div class="row"><div class="grow"><div class="title">可写入的日历</div>
          <div class="meta">${calendars.filter((c) => c.writable).map((c) => escapeHtml(c.name)).join("、") || "没有可写日历"}</div></div></div>` : ""}
        ${state.deviceCalendarError ? `<div class="notice danger" style="margin:10px 0">${icon("warning", 15)}<span>${escapeHtml(state.deviceCalendarError)}</span></div>` : ""}
      </div>
      ${
        ready
          ? `<div class="btn-row" style="margin-top:12px">
               <button class="btn ghost" data-dev-sync>重新读取</button>
               <button class="btn ghost" data-export>导出 .ics</button>
             </div>
             <p class="tiny muted" style="margin-top:10px;line-height:1.6">新建日程时把「日历」选为「手机日历」，会直接写入系统日历；系统日历里的日程也会显示在时间线上。</p>`
          : `<div class="notice info" style="margin-top:12px">${icon("info", 15)}<span>首次使用需要授予日历读写权限。授权后本应用可以读取并写入你手机上的系统日历。</span></div>
             <button class="btn primary block" style="margin-top:12px" data-dev-request>授权并读取</button>`
      }
    `;

    host.querySelector("[data-dev-request]")?.addEventListener("click", () => {
      // Re-requesting goes through the native layer; if it still fails the
      // user must grant the permission in system settings.
      refreshDeviceCalendar({ silent: false });
      render();
      if (!deviceCalendarReady()) {
        toast("请在系统设置中允许本应用访问日历", { duration: 5000 });
      }
    });
    host.querySelector("[data-dev-sync]")?.addEventListener("click", () => {
      refreshDeviceCalendar({ silent: false });
      render();
      window.__rerender();
      toast(`已读取 ${(state.deviceEvents || []).length} 个日程`, { type: "ok" });
    });
    host.querySelector("[data-export]")?.addEventListener("click", () => {
      window.location.href = "/api/ics/export";
    });
  };
  render();
}

function mountServerCalendarPanel(apiSheet) {
  const host = apiSheet.el.querySelector("[data-device-panel]");
  if (!host) return;

  // Inside the packaged app the phone's own calendar is reachable directly.
  if (nativeAvailable()) {
    mountPhoneCalendarPanel(host, apiSheet);
    return;
  }

  const render = (status) => {
    const sources = status.sources || [];
    const connected = status.connected;
    const chosen = status.source_uid;
    host.innerHTML = `
      <div class="card">
        <div class="row" style="border:0">
          <span class="avatar" style="background:#0f766e;width:34px;height:34px;font-size:13px">${icon("calendar", 17)}</span>
          <div class="grow">
            <div class="title">系统日历（Evolution）</div>
            <div class="meta">${status.available ? "系统日历服务在线" : escapeHtml(status.error || "系统日历不可用")}</div>
          </div>
          <span class="pill ${connected ? "ok" : ""}">${connected ? "已连接" : "未连接"}</span>
        </div>
        ${connected ? `<div class="row"><div class="grow"><div class="title">当前日历</div><div class="meta">${escapeHtml(status.account_label || chosen || "系统日历")}</div></div></div>
          <div class="row"><div class="grow"><div class="title">同步方式</div><div class="meta">双向：读取系统日历 + 写入新日程</div></div></div>
          <div class="row"><div class="grow"><div class="title">上次同步</div><div class="meta">${status.last_sync_at ? escapeHtml(status.last_sync_at.replace("T", " ")) : "尚未同步"}</div></div></div>` : ""}
      </div>
      ${
        status.available
          ? connected
            ? `<div class="btn-row" style="margin-top:12px"><button class="btn ghost" data-sys-sync>立即同步</button><button class="btn danger" data-sys-disconnect>断开</button></div>
               <p class="tiny muted" style="margin-top:10px;line-height:1.6">新建日程时选择「系统日历」，会直接写入 Evolution 系统日历；在系统日历里新增/修改的事件，同步后也会出现在 APP 中。</p>`
            : `<div class="field" style="margin-top:14px"><label>选择要连接的日历</label>
                 <select class="select" name="source_uid">${sources.map((s) => `<option value="${escapeHtml(s.uid)}">${escapeHtml(s.name)}${s.writable ? "" : "（只读）"}</option>`).join("")}</select></div>
               <button class="btn primary block" data-sys-connect>连接并同步</button>`
          : `<div class="notice danger" style="margin-top:12px">${icon("warning", 15)}<span>${escapeHtml(status.error || "系统日历不可用")}</span></div>
             <div class="btn-row" style="margin-top:12px"><button class="btn ghost" data-export>导出 .ics</button><button class="btn primary" data-import>导入 .ics</button></div>`
      }
    `;

    host.querySelector("[data-sys-connect]")?.addEventListener("click", async (e) => {
      const select = host.querySelector('[name="source_uid"]');
      const restore = busyButton(e.currentTarget, "连接中");
      try {
        const res = await api("/api/system-calendar/connect", { method: "POST", body: { source_uid: select?.value } });
        await loadState();
        toast(`已连接「${res.source_name}」，读取 ${res.total} 个事件`, { type: "ok" });
        const status2 = await api("/api/system-calendar/status");
        render(status2);
      } catch (err) {
        restore();
        toast(err.message, { type: "err" });
      }
    });
    host.querySelector("[data-sys-sync]")?.addEventListener("click", async (e) => {
      const restore = busyButton(e.currentTarget, "同步中");
      try {
        const res = await api("/api/system-calendar/sync", { method: "POST" });
        await loadState();
        toast(`同步完成：新增 ${res.created}，更新 ${res.updated}，移除 ${res.removed}`, { type: "ok" });
        const status2 = await api("/api/system-calendar/status");
        render(status2);
      } catch (err) {
        restore();
        toast(err.message, { type: "err" });
      }
    });
    host.querySelector("[data-sys-disconnect]")?.addEventListener("click", async () => {
      const ok = await confirmDialog({ title: "断开系统日历", message: "只会断开连接，不会删除系统日历中的事件。", okText: "断开", danger: true });
      if (!ok) return;
      try {
        await api("/api/system-calendar/disconnect", { method: "POST" });
        await loadState();
        const status2 = await api("/api/system-calendar/status");
        render(status2);
        toast("已断开系统日历");
      } catch (err) {
        toast(err.message, { type: "err" });
      }
    });
    host.querySelector("[data-export]")?.addEventListener("click", () => { window.location.href = "/api/ics/export"; });
    host.querySelector("[data-import]")?.addEventListener("click", () => { apiSheet.close(); openICSImport(); });
  };

  api("/api/system-calendar/status")
    .then(render)
    .catch((err) => {
      host.innerHTML = `<div class="notice danger">${icon("warning", 15)}<span>${escapeHtml(err.message)}</span></div>`;
    });
}

function openICSImport() {
  openSheet({
    title: "导入 / 订阅 ICS",
    body: `
      <div class="field"><label>订阅地址</label><input class="input" name="url" placeholder="https://example.com/calendar.ics" /></div>
      <div class="field"><label>或上传 .ics 文件</label><input class="input" type="file" name="file" accept=".ics,text/calendar" /></div>
      <div class="field"><label>日历名称</label><input class="input" name="name" placeholder="例如：公司假期日历" /></div>
      <div class="notice info">${icon("info", 15)}<span>导入的日历为只读，不会写回来源。</span></div>
    `,
    foot: `<button class="btn ghost" data-cancel>取消</button><button class="btn primary" data-go>导入</button>`,
    onMount(apiSheet) {
      apiSheet.el.querySelector("[data-cancel]").addEventListener("click", () => apiSheet.close());
      apiSheet.el.querySelector("[data-go]").addEventListener("click", async (e) => {
        const form = readForm(apiSheet.el);
        const fileInput = apiSheet.el.querySelector('[name="file"]');
        const file = fileInput.files?.[0];
        if (!file && !form.url) {
          toast("请填写订阅地址或选择文件", { type: "err" });
          return;
        }
        const restore = busyButton(e.currentTarget, "导入中");
        try {
          let res;
          if (file) {
            const fd = new FormData();
            fd.append("file", file);
            fd.append("name", form.name || file.name.replace(/\.ics$/i, ""));
            res = await api("/api/ics/import", { method: "POST", form: fd });
          } else {
            res = await api("/api/ics/import", { method: "POST", body: { url: form.url, name: form.name || "ICS 订阅" } });
          }
          await loadState();
          apiSheet.close();
          toast(`导入完成：新增 ${res.created}，更新 ${res.updated}`, { type: "ok" });
        } catch (err) {
          restore();
          toast(err.message, { type: "err" });
        }
      });
    },
  });
}

/* --------------------------- AI settings --------------------------- */

function openAISettings() {
  const provs = providers();
  const officialInfo = official();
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
                    <div class="tiny muted" style="margin-top:2px">密钥 ${p.has_key ? escapeHtml(p.key_hint) : "未填写"}${p.last_test_at ? ` · 最近测试 ${p.last_test_ok ? "成功" : "失败"}` : ""}</div>
                  </div>
                  ${icon("chevron", 16, "chev")}
                </div>`,
              )
              .join("")}</div>`
          : `<div class="card"><div class="empty" style="padding:18px"><p><strong style="display:block;color:var(--ink-2);margin-bottom:4px">还没有配置自定义 AI</strong>未配置时使用内置本地排程引擎，基础日程与提醒不受影响。</p></div></div>`
      }
      <div class="section"><div class="section-head"><h2>官方 AI 服务</h2></div>
        <div class="card">
          <div class="hstack"><span style="width:34px;height:34px;border-radius:10px;background:#eef2f7;display:grid;place-items:center;color:#94a3b8">${icon("cloud", 18)}</span>
            <div class="grow"><div style="font-size:14px;font-weight:600">官方未提供该功能</div>
              <div class="tiny muted">未获得服务端授权（${escapeHtml(officialInfo.reason || "")}）</div></div>
          </div>
          <div class="hr"></div>
          ${officialInfo.features.map((f) => `<div class="row" style="padding:8px 0"><div class="grow"><div class="title" style="font-size:13.5px">${escapeHtml(f.name)}</div><div class="meta">${escapeHtml(f.message)}</div></div><span class="pill">未授权</span></div>`).join("")}
          <p class="tiny muted" style="margin-top:8px;line-height:1.6">官方能力按功能粒度授权，客户端无法通过本地缓存或修改配置启用。自定义 AI 服务商不受此开关影响。</p>
        </div>
      </div>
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
  openSheet({
    title: isEdit ? "编辑 AI 服务商" : "添加 AI 服务商",
    body: `
      ${!isEdit ? `<div class="field"><label>快速选择</label><div class="chips">${PROVIDER_PRESETS.map((p, i) => `<button class="chip ${i === 0 ? "active" : ""}" data-preset="${i}">${p.name}</button>`).join("")}</div></div>` : ""}
      ${field({ label: "名称", name: "name", value: provider?.name || preset.name, placeholder: "例如：我的 OpenAI" })}
      ${field({ label: "接口地址（Base URL）", name: "base_url", value: provider?.base_url || preset.base_url, placeholder: "https://api.openai.com/v1" })}
      ${field({ label: "模型名称", name: "model", value: provider?.model || preset.model, placeholder: "gpt-4o-mini" })}
      <div class="field"><label>API Key</label>
        <input class="input" type="password" name="api_key" placeholder="${isEdit && provider.has_key ? `已保存 ${escapeHtml(provider.key_hint)}，留空则不修改` : "sk-..."}" autocomplete="off" />
        <p class="tiny muted" style="margin-top:6px">密钥使用 Fernet 加密保存，界面仅显示掩码，日志不记录密钥。</p>
      </div>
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
      root.querySelectorAll("[data-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const p = PROVIDER_PRESETS[Number(btn.dataset.preset)];
          root.querySelectorAll("[data-preset]").forEach((b) => b.classList.toggle("active", b === btn));
          root.querySelector('[name="name"]').value = p.name;
          root.querySelector('[name="base_url"]').value = p.base_url;
          root.querySelector('[name="model"]').value = p.model;
        });
      });
      root.querySelector('[data-act="save"]')?.addEventListener("click", async (e) => {
        const form = readForm(root);
        if (!form.base_url || !form.model) {
          toast("请填写接口地址与模型名称", { type: "err" });
          return;
        }
        const restore = busyButton(e.currentTarget, "保存中");
        try {
          const payload = { ...form, is_default: defaultOn };
          if (isEdit) {
            if (!payload.api_key) delete payload.api_key;
            await api(`/api/providers/${provider.id}`, { method: "PATCH", body: payload });
          } else {
            await api("/api/providers", { method: "POST", body: payload });
          }
          await loadState();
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
          const res = await api(`/api/providers/${provider.id}/test`, { method: "POST" });
          box.innerHTML = `<div class="notice ${res.ok ? "ok" : "danger"}" style="margin-top:8px">${icon(res.ok ? "check" : "warning", 15)}<span>${escapeHtml(res.message)} · ${res.latency_ms}ms</span></div>`;
        } catch (err) {
          box.innerHTML = `<div class="notice danger" style="margin-top:8px">${icon("warning", 15)}<span>${escapeHtml(err.message)}</span></div>`;
        } finally {
          restore();
        }
      });
      root.querySelector('[data-act="delete"]')?.addEventListener("click", async () => {
        const ok = await confirmDialog({ title: "删除配置", message: `确定删除「${provider.name}」？保存的密钥也会一并删除。`, okText: "删除", danger: true });
        if (!ok) return;
        try {
          await api(`/api/providers/${provider.id}`, { method: "DELETE" });
          await loadState();
          apiSheet.close();
          window.__rerender();
          toast("已删除");
        } catch (err) {
          toast(err.message, { type: "err" });
        }
      });
    },
  });
}

/* --------------------------- updates --------------------------- */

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
           <p class="tiny muted" style="margin-top:10px;line-height:1.6">更新包来自 GitHub Releases，下载完成后会调用系统安装器，请允许「安装未知应用」。</p>`
        : `<div class="notice info" style="margin-top:12px">${icon("info", 15)}<span>网页版始终使用服务器上的最新版本，无需手动更新。安装 Android 应用后可在此检查更新。</span></div>
           <a class="btn ghost block" style="margin-top:10px;text-align:center" href="https://github.com/Miku10/SmartSchedule/releases" target="_blank" rel="noopener">在 GitHub 查看发布</a>`}
    `;
    sheet.el.querySelector("[data-native]")?.addEventListener("click", () => {
      requestNativeUpdate();
      sheet.close();
      toast("正在检查并下载更新");
    });
  });
}

/* --------------------------- workspaces --------------------------- */

function openWorkspaceInfo(id) {
  const ws = workspace(id);
  openSheet({
    title: `${ws.name}空间`,
    body: `
      <div class="card">
        <div class="hstack"><span class="avatar" style="background:${darken(ws.color, 0.3)}">${escapeHtml(ws.name.slice(0, 1))}</span>
          <div class="grow"><div class="title">${escapeHtml(ws.name)}空间</div>
            <div class="meta">${ws.type === "personal" ? "单用户 · 默认私有" : `${ws.members?.length || 0} 位成员`}</div></div>
          <span class="pill">${ws.type === "personal" ? "私有" : ws.type === "family" ? "家庭共享" : "团队协作"}</span>
        </div>
      </div>
      <div class="section"><div class="section-head"><h2>成员与角色</h2></div>
        <div class="card" style="padding:6px 14px">
          ${(ws.members || [])
            .map(
              (m) => `<div class="row"><span class="avatar" style="background:${darken(m.color, 0.3)};width:30px;height:30px;font-size:12px">${escapeHtml(m.initial)}</span>
                <div class="grow"><div class="title" style="font-size:14px">${escapeHtml(m.name)}</div><div class="meta">${roleLabel(m.role)}</div></div>
                ${m.role === "owner" ? `<span class="pill">所有者</span>` : ""}</div>`,
            )
            .join("")}
        </div>
      </div>
      <div class="section"><div class="section-head"><h2>权限说明</h2></div>
        <div class="card"><div class="tiny" style="line-height:1.75;color:var(--ink-2)">
          ${ws.type === "personal" ? "个人空间默认只有本人可见、可编辑。其他空间的成员无法查看这里的任何事件。" : ""}
          ${ws.type === "family" ? "家庭空间支持管理员、编辑者、查看者三种角色。事件可单独设为私密，默认不向其他成员公开个人日历。" : ""}
          ${ws.type === "work" ? "工作空间支持所有者、管理员、成员、只读角色。会议忙闲可用于冲突检查，但不会向成员泄露私人事件标题。" : ""}
        </div></div>
      </div>
    `,
  });
}

/* --------------------------- preferences --------------------------- */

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
      apiSheet.el.querySelector("[data-save]").addEventListener("click", async () => {
        const form = readForm(apiSheet.el);
        try {
          await saveSettings({ ...form, week_start: Number(form.week_start), show_lunar: lunar });
          apiSheet.close();
          window.__rerender();
          toast("已保存", { type: "ok" });
        } catch (err) {
          toast(err.message, { type: "err" });
        }
      });
    },
  });
}

function openNotificationsSettings() {
  const s = settings();
  openSheet({
    title: "通知与提醒",
    body: `
      ${switchRow({ id: "notify_enabled", title: "允许通知", meta: "日程与待办提醒", on: s.notify_enabled })}
      ${switchRow({ id: "notify_sound", title: "提示音", meta: "提醒时播放提示音", on: s.notify_sound })}
      ${field({ label: "默认提前提醒", name: "notify_lead_minutes", value: String(s.notify_lead_minutes), options: [
        { value: "0", label: "准时" }, { value: "5", label: "5 分钟" }, { value: "10", label: "10 分钟" },
        { value: "15", label: "15 分钟" }, { value: "30", label: "30 分钟" }, { value: "60", label: "1 小时" }] })}
      <div class="notice info">${icon("info", 15)}<span>提醒可靠性取决于系统通知权限与省电策略。关闭通知或强制省电后，提醒可能无法送达。</span></div>
      <div class="card" style="margin-top:12px"><div class="hstack"><span>${icon("bell", 16)}</span><div class="grow"><div class="title" style="font-size:13.5px">浏览器通知</div><div class="meta">${typeof Notification !== "undefined" ? `当前状态：${Notification.permission}` : "当前环境不支持"}</div></div>
      <button class="btn sm ghost" data-ask>申请权限</button></div></div>
    `,
    foot: `<button class="btn ghost" data-cancel>取消</button><button class="btn primary" data-save>保存</button>`,
    onMount(apiSheet) {
      const flags = { notify_enabled: s.notify_enabled, notify_sound: s.notify_sound };
      apiSheet.el.querySelectorAll("[data-switch]").forEach((sw) => {
        sw.addEventListener("click", () => {
          flags[sw.dataset.switch] = !flags[sw.dataset.switch];
          sw.classList.toggle("on", flags[sw.dataset.switch]);
        });
      });
      apiSheet.el.querySelector("[data-ask]")?.addEventListener("click", async () => {
        if (typeof Notification === "undefined") {
          toast("当前浏览器不支持通知");
          return;
        }
        const perm = await Notification.requestPermission();
        toast(perm === "granted" ? "通知已开启" : "未获得通知权限", { type: perm === "granted" ? "ok" : "" });
      });
      apiSheet.el.querySelector("[data-cancel]").addEventListener("click", () => apiSheet.close());
      apiSheet.el.querySelector("[data-save]").addEventListener("click", async () => {
        const form = readForm(apiSheet.el);
        try {
          await saveSettings({ ...flags, notify_lead_minutes: Number(form.notify_lead_minutes) });
          apiSheet.close();
          window.__rerender();
          toast("已保存", { type: "ok" });
        } catch (err) {
          toast(err.message, { type: "err" });
        }
      });
    },
  });
}

function openPrivacy() {
  const s = settings();
  openSheet({
    title: "隐私与 AI 数据",
    body: `
      ${switchRow({ id: "ai_privacy_mode", title: "仅发送忙闲信息", meta: "AI 只看到“忙碌 / 空闲”，不发送标题和备注", on: s.ai_privacy_mode })}
      ${switchRow({ id: "ai_send_titles", title: "发送事件标题", meta: "关闭后 AI 只使用时间范围", on: s.ai_send_titles })}
      ${switchRow({ id: "ai_send_notes", title: "发送备注与地点", meta: "最小上下文原则，默认关闭", on: s.ai_send_notes })}
      <div class="card" style="margin-top:12px"><div class="tiny" style="line-height:1.75;color:var(--ink-2)">
        <strong style="display:block;margin-bottom:4px">数据流向</strong>
        使用自定义 AI 服务商时，提示词与排程上下文会直接发送给你配置的服务商。官方 AI 在未授权前不会发起任何调用。密钥加密保存在服务端，不会回传到浏览器。
      </div></div>
    `,
    foot: `<button class="btn ghost" data-cancel>取消</button><button class="btn primary" data-save>保存</button>`,
    onMount(apiSheet) {
      const flags = { ai_privacy_mode: s.ai_privacy_mode, ai_send_titles: s.ai_send_titles, ai_send_notes: s.ai_send_notes };
      apiSheet.el.querySelectorAll("[data-switch]").forEach((sw) => {
        sw.addEventListener("click", () => {
          flags[sw.dataset.switch] = !flags[sw.dataset.switch];
          sw.classList.toggle("on", flags[sw.dataset.switch]);
        });
      });
      apiSheet.el.querySelector("[data-cancel]").addEventListener("click", () => apiSheet.close());
      apiSheet.el.querySelector("[data-save]").addEventListener("click", async () => {
        try {
          await saveSettings(flags);
          apiSheet.close();
          window.__rerender();
          toast("已保存", { type: "ok" });
        } catch (err) {
          toast(err.message, { type: "err" });
        }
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
        <div class="field"><label>工作开始</label><input class="input" type="time" name="work_start" value="${s.work_start}" /></div>
        <div class="field"><label>工作结束</label><input class="input" type="time" name="work_end" value="${s.work_end}" /></div>
      </div>
      <div class="field-row">
        <div class="field"><label>午休开始</label><input class="input" type="time" name="lunch_start" value="${s.lunch_start}" /></div>
        <div class="field"><label>午休结束</label><input class="input" type="time" name="lunch_end" value="${s.lunch_end}" /></div>
      </div>
      <div class="field-row">
        <div class="field"><label>最晚结束</label><input class="input" type="time" name="latest_end" value="${s.latest_end}" /></div>
        <div class="field"><label>缓冲（分钟）</label><input class="input" type="number" min="0" max="60" step="5" name="buffer_minutes" value="${s.buffer_minutes}" /></div>
      </div>
      <div class="field"><label>每日最多安排（分钟）</label><input class="input" type="number" min="60" max="720" step="30" name="max_daily_minutes" value="${s.max_daily_minutes}" /></div>
      ${switchRow({ id: "ai_avoid_lunch", title: "避开午休", meta: "工作日 12:00–13:30 不安排任务", on: s.ai_avoid_lunch })}
      ${switchRow({ id: "weekend_planning", title: "周末也可排程", meta: "关闭后 AI 只在工作日安排", on: s.weekend_planning })}
    `,
    foot: `<button class="btn ghost" data-cancel>取消</button><button class="btn primary" data-save>保存</button>`,
    onMount(apiSheet) {
      const flags = { ai_avoid_lunch: s.ai_avoid_lunch, weekend_planning: s.weekend_planning };
      apiSheet.el.querySelectorAll("[data-switch]").forEach((sw) => {
        sw.addEventListener("click", () => {
          flags[sw.dataset.switch] = !flags[sw.dataset.switch];
          sw.classList.toggle("on", flags[sw.dataset.switch]);
        });
      });
      apiSheet.el.querySelector("[data-cancel]").addEventListener("click", () => apiSheet.close());
      apiSheet.el.querySelector("[data-save]").addEventListener("click", async () => {
        const form = readForm(apiSheet.el);
        try {
          await saveSettings({
            ...flags,
            work_start: form.work_start,
            work_end: form.work_end,
            lunch_start: form.lunch_start,
            lunch_end: form.lunch_end,
            latest_end: form.latest_end,
            buffer_minutes: Number(form.buffer_minutes),
            max_daily_minutes: Number(form.max_daily_minutes),
          });
          apiSheet.close();
          window.__rerender();
          toast("已保存", { type: "ok" });
        } catch (err) {
          toast(err.message, { type: "err" });
        }
      });
    },
  });
}
