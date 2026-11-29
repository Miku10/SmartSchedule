/* Local-first persistence.
 *
 * Personal data (events, tasks, settings, AI providers, profile) is stored in
 * localStorage so the app works with NO server at all. The server is only
 * used for shared data (family workspaces, members, invite codes) and
 * optionally to back up personal data.
 */

const KEY = "ssa.v1";

/** Cached personal data, restored when the server is unreachable. */
export function loadLocal() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Persist the personal parts of a state snapshot. Shared-only parts are skipped. */
export function saveLocal(data) {
  if (!data) return;
  const personal = {
    events: data.events || [],
    tasks: data.tasks || [],
    settings: data.settings || {},
    providers: (data.providers || []).map((p) => ({ ...p, api_key: p.api_key || "" })),
    connections: data.connections || [],
    user: data.user,
    calendars: data.calendars || [],
    saved_at: new Date().toISOString(),
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(personal));
  } catch {
    /* quota exceeded: drop the heaviest field and retry once */
    try {
      personal.events = personal.events.slice(0, 300);
      localStorage.setItem(KEY, JSON.stringify(personal));
    } catch {
      /* give up quietly */
    }
  }
}

/**
 * Build an offline-capable state shape from the local cache. Missing fields
 * are filled with the same defaults the server uses, so views keep working.
 */
export function localState() {
  const c = loadLocal() || {};
  const saved = c.saved_at ? new Date(c.saved_at) : null;
  return {
    version: "local",
    server_time: new Date().toISOString(),
    today: new Date().toISOString().slice(0, 10),
    user: c.user || { id: "local", name: c.settings?.user_name || "我", email: c.settings?.user_email || "", initial: (c.settings?.user_name || "我").slice(0, 1) },
    account: null,
    signed_in: false,
    settings: c.settings || {},
    workspaces: [
      { id: "ws_personal", name: "个人", type: "personal", color: "#2b52cc", is_owner: true, members: [] },
      ...(c.workspaces_extra || []),
    ],
    calendars: c.calendars?.length
      ? c.calendars
      : [{ id: "cal_personal", workspace_id: "ws_personal", name: "我的日历", color: "#2b52cc", source: "app", readonly: 0, visible: 1 }],
    events: c.events || [],
    tasks: c.tasks || [],
    providers: c.providers || [],
    connections: c.connections || [],
    official: { removed: true },
    stats: { events_7d: (c.events || []).filter((e) => e.start_at >= new Date().toISOString().slice(0, 10)).length },
    notifications: c.notifications || [],
    offline_cache: saved ? saved.toISOString() : null,
  };
}

/** Merge freshly-fetched shared data (workspaces/members) into local personal data. */
export function mergeState(local, server) {
  const base = localState();
  base.workspaces = server.workspaces?.length ? server.workspaces : base.workspaces;
  base.calendars = server.calendars?.length ? server.calendars : base.calendars;
  base.account = server.account;
  base.signed_in = !!server.signed_in;
  base.notifications = server.notifications || base.notifications;
  base.stats = server.stats || base.stats;
  base.settings = { ...base.settings, ...(server.settings || {}) };
  // Personal events/tasks always come from local storage (the source of truth).
  base.events = base.events?.length ? base.events : server.events || [];
  base.tasks = base.tasks?.length ? base.tasks : server.tasks || [];
  base.providers = base.providers?.length ? base.providers : server.providers || [];
  base.connections = base.connections?.length ? base.connections : server.connections || [];
  base.offline_cache = null;
  return base;
}
