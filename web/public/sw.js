/* Offline shell cache. API responses are never cached (they are live data). */
const CACHE = "smart-schedule-v1";
const SHELL = ["/", "/manifest.webmanifest", "/icons/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // GitHub update proxy: the SW's fetch is not subject to CORS, so it can
  // follow the /releases/latest redirect and parse tag + APK link from HTML.
  // The page calls this instead of hitting the API (which rate-limits).
  if (url.pathname === "/github-update/latest") {
    event.respondWith(handleGitHubUpdate(url.searchParams.get("repo") || "Miku10/SmartSchedule"));
    return;
  }

  if (event.request.method !== "GET" || url.pathname.startsWith("/api/")) return;
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((resp) => {
          const copy = resp.clone();
          caches.open(CACHE).then((c) => c.put("/", copy)).catch(() => {});
          return resp;
        })
        .catch(() => caches.match("/").then((r) => r || Response.error())),
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((hit) => {
      if (hit) return hit;
      return fetch(event.request)
        .then((resp) => {
          if (resp.ok && (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/"))) {
            const copy = resp.clone();
            caches.open(CACHE).then((c) => c.put(event.request, copy)).catch(() => {});
          }
          return resp;
        })
        .catch(() => hit || Response.error());
    }),
  );
});

async function handleGitHubUpdate(repo) {
  try {
    const resp = await fetch(`https://github.com/${repo}/releases/latest`, { redirect: "follow" });
    if (!resp.ok || !resp.url) return jsonResponse({ error: "releases_not_found" }, 404);
    const html = await resp.text();
    const tagMatch = resp.url.match(/releases\/tag\/(v[\d.]+)/i);
    if (!tagMatch) return jsonResponse({ error: "tag_not_found" }, 404);
    const version = tagMatch[1].replace(/^v/i, "");
    const apkMatch = html.match(/href="([^"]+\/releases\/download\/[^"]+\.apk[^"]*)"/i);
    if (!apkMatch) return jsonResponse({ error: "no_apk_asset" }, 404);
    const nums = version.split(/[.\-+]/).slice(0, 3);
    const code = (nums[0] || "0") * 10000 + (nums[1] || "0") * 100 + (nums[2] || "0");
    return jsonResponse({
      version_name: version,
      version_code: Number(code),
      apk_url: apkMatch[1],
      source: "github-html",
    });
  } catch {
    return jsonResponse({ error: "network_error" }, 502);
  }
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
