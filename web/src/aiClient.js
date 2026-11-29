/* Direct client-side calls to user-configured AI providers.
 *
 * Supports four API formats, all called straight from the browser with the
 * user's own key — no server involvement:
 *   openai    : POST {base}/chat/completions
 *   anthropic : POST {base}/messages
 *   gemini    : POST {base}/v1beta/models/{model}:generateContent
 *   ollama    : POST {base}/api/chat
 */

const FORMAT_HINTS = {
  openai: "适用于 OpenAI、DeepSeek、通义、Moonshot、GLM 及任何 OpenAI 兼容中转站。",
  anthropic: "Claude 系列。接口地址填 https://api.anthropic.com，模型如 claude-sonnet-4-5。",
  gemini: "Google 官方接口。接口地址填 https://generativelanguage.googleapis.com。",
  ollama: "本地 Ollama 默认 http://127.0.0.1:11434，先运行 ollama pull 拉取模型。",
};

export function formatHint(fmt) {
  return FORMAT_HINTS[fmt] || "";
}

/** Build the request endpoint for a format, honouring a trailing resource path. */
export function providerEndpoint(baseUrl, suffix, fmt = "openai") {
  let base = (baseUrl || "").replace(/\/+$/, "");
  const known = ["/chat/completions", "/messages", "/generateContent", "/api/chat", "/models"];
  for (const k of known) {
    if (base.toLowerCase().endsWith(k)) base = base.slice(0, -k.length);
    break;
  }
  if (fmt === "gemini") {
    return base + suffix;
  }
  if (fmt === "ollama") {
    return base + suffix;
  }
  if (base.endsWith("/v1") || /\/v\d+$/.test(base)) return base + suffix;
  return base + "/v1" + suffix;
}

/** Test connectivity for a provider; returns { ok, message, latency_ms, model_count }. */
export async function testProvider(provider) {
  const start = Date.now();
  const fmt = provider.provider_type || "openai";
  const key = provider.api_key || "";
  const timeout = 20000;
  try {
    if (fmt === "anthropic") {
      const res = await fetchWithTimeout(providerEndpoint(provider.base_url, "/messages", fmt), {
        method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
        body: JSON.stringify({ model: provider.model, messages: [{ role: "user", content: "回复 OK" }], max_tokens: 8 }),
        timeout,
      });
      return { ok: res.ok, message: res.ok ? "连接成功，模型可用" : `连接失败（HTTP ${res.status}）`, latency_ms: Date.now() - start };
    }
    if (fmt === "gemini") {
      const res = await fetchWithTimeout(
        providerEndpoint(provider.base_url, `/models/${provider.model}:generateContent`, fmt),
        {
          method: "POST",
          headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ parts: [{ text: "回复 OK" }] }] }),
          timeout,
        },
      );
      return { ok: res.ok, message: res.ok ? "连接成功，模型可用" : `连接失败（HTTP ${res.status}）`, latency_ms: Date.now() - start };
    }
    if (fmt === "ollama") {
      const res = await fetchWithTimeout(providerEndpoint(provider.base_url, "/api/tags", fmt), { method: "GET", timeout });
      let count = null;
      if (res.ok) {
        try {
          count = (await res.json()).models?.length ?? null;
        } catch {
          /* ignore */
        }
      }
      return { ok: res.ok, message: res.ok ? "连接成功" : `连接失败（HTTP ${res.status}）`, latency_ms: Date.now() - start, model_count: count };
    }
    // openai-compatible
    let res = await fetchWithTimeout(providerEndpoint(provider.base_url, "/models", fmt), {
      method: "GET",
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      timeout,
    });
    if (res.ok) {
      let count = null;
      try {
        count = (await res.json()).data?.length ?? null;
      } catch {
        /* ignore */
      }
      return { ok: true, message: "连接成功，密钥有效", latency_ms: Date.now() - start, model_count: count };
    }
    res = await fetchWithTimeout(
      providerEndpoint(provider.base_url, "/chat/completions", fmt),
      {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: provider.model, messages: [{ role: "user", content: "回复 OK" }], max_tokens: 8 }),
        timeout,
      },
    );
    if (res.ok) {
      return { ok: true, message: "连接成功，模型可用", latency_ms: Date.now() - start };
    }
    return { ok: false, message: `连接失败（HTTP ${res.status}）`, latency_ms: Date.now() - start };
  } catch (err) {
    return { ok: false, message: `网络错误：${err.name}`, latency_ms: Date.now() - start };
  }
}

/** Ask the provider to produce a scheduling plan. Returns parsed plan or null. */
export async function requestPlanFromProvider(provider, prompt, constraints, events, localPlan) {
  const fmt = provider.provider_type || "openai";
  const key = provider.api_key || "";
  const temperature = provider.temperature ?? 0.3;
  const maxTokens = provider.max_tokens ?? 1200;
  const timeout = Math.min(90, provider.timeout || 45) * 1000;

  const busy = (localPlan._context_events || [])
    .slice(0, 40)
    .map((e) => `- ${e.start_at} ~ ${e.end_at} ${e.title}`)
    .join("\n");
  const taskLines = (localPlan.parsed?.tasks || [])
    .map((t) => `- ${t.title}，${t.duration_minutes} 分钟，优先级${t.priority}，日期 ${t.date || "未指定"}，截止 ${t.deadline || "无"}`)
    .join("\n");

  const system =
    "你是一个严谨的中文日程排程助手。只输出 JSON，不要输出 Markdown。" +
    "你只能建议，不得声称已写入日历。必须遵守固定日程、截止时间、午休和最晚结束时间，" +
    "不要编造空闲时间；排不下的任务放入 unscheduled 并说明原因。";
  const user = [
    `当前时间：${formatNow()}（Asia/Shanghai）`,
    `用户需求：${prompt}`,
    `排程范围：${constraints.range_start} 至 ${constraints.range_end}`,
    `工作时段：${constraints.work_start || "09:00"} - ${constraints.work_end || "18:30"}；最晚结束：${constraints.latest_end || "21:30"}`,
    "已有日程：",
    busy || "（无）",
    "识别出的任务：",
    taskLines || "（由你从需求中识别）",
    "可用工作空间 ID：ws_personal（个人）",
    "输出 JSON 结构：",
    '{"summary":"一句话说明","blocks":[{"title":"任务名","start_at":"YYYY-MM-DDTHH:MM","end_at":"YYYY-MM-DDTHH:MM","workspace_id":"ws_personal","priority":"high|normal|low","reason":"安排理由，40字内","status":"recommended"}],"unscheduled":[{"title":"任务名","reason":"原因"}],"conflicts":[{"title":"任务名","detail":"冲突说明"}]}',
    "时间必须落在排程范围内，且不能与已有日程重叠。每个任务块不超过 120 分钟。",
  ].join("\n");

  let text = "";
  if (fmt === "anthropic") {
    const res = await fetchWithTimeout(providerEndpoint(provider.base_url, "/messages", fmt), {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
      body: JSON.stringify({
        model: provider.model,
        system,
        messages: [{ role: "user", content: user }],
        max_tokens: maxTokens,
        temperature,
      }),
      timeout,
    });
    if (!res.ok) throw new Error(`服务商返回 HTTP ${res.status}${await errorDetail(res)}`);
    const data = await res.json();
    text = (data.content || [])
      .filter((p) => p.type === "text")
      .map((p) => p.text)
      .join("");
  } else if (fmt === "gemini") {
    const res = await fetchWithTimeout(
      providerEndpoint(provider.base_url, `/models/${provider.model}:generateContent`, fmt),
      {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { temperature, maxOutputTokens: maxTokens },
        }),
        timeout,
      },
    );
    if (!res.ok) throw new Error(`服务商返回 HTTP ${res.status}${await errorDetail(res)}`);
    const data = await res.json();
    text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
  } else if (fmt === "ollama") {
    const res = await fetchWithTimeout(providerEndpoint(provider.base_url, "/api/chat", fmt), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: provider.model,
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        stream: false,
        options: temperature ? { temperature } : undefined,
      }),
      timeout,
    });
    if (!res.ok) throw new Error(`服务商返回 HTTP ${res.status}${await errorDetail(res)}`);
    const data = await res.json();
    text = data.message?.content || "";
  } else {
    const res = await fetchWithTimeout(providerEndpoint(provider.base_url, "/chat/completions", fmt), {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: provider.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        temperature,
        max_tokens: maxTokens,
      }),
      timeout,
    });
    if (!res.ok) throw new Error(`服务商返回 HTTP ${res.status}${await errorDetail(res)}`);
    const data = await res.json();
    text = data.choices?.[0]?.message?.content || "";
  }

  const parsed = extractJson(text);
  parsed.source = "byok";
  parsed.model = provider.model;
  parsed.provider_name = provider.name;
  return parsed;
}

/* ------------------------------ helpers ------------------------------ */

function formatNow() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function extractJson(text) {
  let t = String(text || "").trim();
  if (t.startsWith("```")) {
    t = t.replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
  }
  const lo = t.indexOf("{");
  const hi = t.lastIndexOf("}");
  if (lo < 0 || hi <= lo) throw new Error("模型没有返回可解析的 JSON");
  return JSON.parse(t.slice(lo, hi + 1));
}

async function errorDetail(res) {
  try {
    const data = await res.json();
    const err = data.error;
    if (err && typeof err === "object") return `：${err.message || ""}`;
    if (typeof err === "string") return `：${err}`;
    if (data.message) return `：${data.message}`;
  } catch {
    /* non-JSON body */
  }
  return "";
}

function fetchWithTimeout(url, opts) {
  const { timeout, ...rest } = opts;
  return fetch(url, rest);
}
