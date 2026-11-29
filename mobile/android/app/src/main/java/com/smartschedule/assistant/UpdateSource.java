package com.smartschedule.assistant;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Update discovery.
 *
 * <p>Updates ship exclusively through GitHub Releases: the release tag carries
 * the version (e.g. {@code v1.2.0}) and an {@code .apk} asset carries the build.
 * The app server is deliberately not consulted, so updates keep working even
 * when the backend is unreachable or retired.
 */
final class UpdateSource {

    /** Repository that publishes releases, "owner/name". */
    static final String DEFAULT_REPO = "Miku10/SmartSchedule";

    private UpdateSource() {
    }

    /** One published release. */
    static final class Release {
        int versionCode;
        String versionName = "";
        String notes = "";
        String apkUrl = "";
        String tag = "";
        long size;
    }

    /**
     * Latest published release, or null when unreachable / no APK attached.
     * Drafts and pre-releases are skipped by the {@code /latest} endpoint.
     *
     * Tries the API first; on rate-limit or failure falls back to parsing the
     * {@code /releases/latest} HTML page, which is not subject to the
     * unauthenticated API rate limit.
     */
    static Release latest(String repo) {
        String clean = normalizeRepo(repo);
        if (clean.isEmpty()) {
            return null;
        }
        Release fromApi = fromApi(clean);
        if (fromApi != null) {
            return fromApi;
        }
        return fromHtml(clean);
    }

    static Release fromApi(String repo) {
        try {
            JSONObject json = getJson("https://api.github.com/repos/" + repo + "/releases/latest");
            if (json == null) {
                return null;
            }
            String tag = json.optString("tag_name", "");
            String version = tag.startsWith("v") || tag.startsWith("V") ? tag.substring(1) : tag;
            if (version.isEmpty()) {
                return null;
            }

            String apkUrl = "";
            long size = 0;
            JSONArray assets = json.optJSONArray("assets");
            if (assets != null) {
                for (int i = 0; i < assets.length(); i += 1) {
                    JSONObject asset = assets.optJSONObject(i);
                    if (asset == null) {
                        continue;
                    }
                    String name = asset.optString("name", "").toLowerCase();
                    if (name.endsWith(".apk")) {
                        apkUrl = asset.optString("browser_download_url", "");
                        size = asset.optLong("size", 0);
                        break;
                    }
                }
            }
            if (apkUrl.isEmpty()) {
                return null;
            }

            Release release = new Release();
            release.tag = tag;
            release.versionName = version;
            release.versionCode = versionCodeOf(version);
            release.notes = json.optString("body", "");
            release.apkUrl = apkUrl;
            release.size = size;
            return release;
        } catch (Exception exc) {
            return null;
        }
    }

    /**
     * Fallback: follow the {@code /releases/latest} redirect and parse the tag
     * and APK link from the HTML. GitHub's HTML pages are not rate-limited
     * like the unauthenticated API.
     */
    static Release fromHtml(String repo) {
        try {
            HttpURLConnection conn = (HttpURLConnection) new URL(
                    "https://github.com/" + repo + "/releases/latest").openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(15000);
            conn.setRequestProperty("User-Agent", "SmartScheduleApp");
            int status = conn.getResponseCode();
            if (status < 200 || status >= 400) {
                conn.disconnect();
                return null;
            }
            String finalUrl = conn.getURL().toString();
            InputStream in = conn.getInputStream();
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            int read;
            while ((read = in.read(chunk)) > 0) {
                buffer.write(chunk, 0, read);
            }
            in.close();
            conn.disconnect();

            String html = new String(buffer.toByteArray(), "UTF-8");
            Matcher tagMatcher = Pattern.compile("releases/tag/(v[\\d.]+)", Pattern.CASE_INSENSITIVE)
                    .matcher(finalUrl);
            if (!tagMatcher.find()) {
                return null;
            }
            String version = tagMatcher.group(1);
            if (version.startsWith("v") || version.startsWith("V")) {
                version = version.substring(1);
            }

            Matcher apkMatcher = Pattern.compile("href=\"([^\"]+/releases/download/[^\"]+\\.apk[^\"]*)\"",
                    Pattern.CASE_INSENSITIVE).matcher(html);
            if (!apkMatcher.find()) {
                return null;
            }
            String apkUrl = apkMatcher.group(1);

            Release release = new Release();
            release.tag = "v" + version;
            release.versionName = version;
            release.versionCode = versionCodeOf(version);
            release.notes = "";
            release.apkUrl = apkUrl;
            release.size = 0;
            return release;
        } catch (Exception exc) {
            return null;
        }
    }

    static String normalizeRepo(String repo) {
        if (repo == null) {
            return "";
        }
        String clean = repo.trim();
        if (clean.startsWith("https://github.com/")) {
            clean = clean.substring("https://github.com/".length());
        } else if (clean.startsWith("http://github.com/")) {
            clean = clean.substring("http://github.com/".length());
        } else if (clean.startsWith("git@github.com:")) {
            clean = clean.substring("git@github.com:".length());
        }
        clean = clean.replaceAll("/+$", "").replaceAll("\\.git$", "");
        if (clean.indexOf('/') <= 0) {
            return "";
        }
        return clean;
    }

    /** "1.2.3" -> 10203 so tags compare numerically, never as strings. */
    static int versionCodeOf(String version) {
        String[] parts = (version == null ? "" : version).split("[.\\-+]");
        int[] nums = new int[3];
        for (int i = 0; i < 3; i += 1) {
            String raw = i < parts.length ? parts[i] : "0";
            String digits = raw.replaceAll("[^0-9]", "");
            try {
                nums[i] = digits.isEmpty() ? 0 : Integer.parseInt(digits);
            } catch (NumberFormatException exc) {
                nums[i] = 0;
            }
        }
        return nums[0] * 10000 + nums[1] * 100 + nums[2];
    }

    /** True when the release is newer than what is installed. */
    static boolean isNewer(Release release, int installedCode, String installedName) {
        if (release == null) {
            return false;
        }
        int remoteName = versionCodeOf(release.versionName);
        int localName = versionCodeOf(installedName);
        if (remoteName > 0 && localName > 0) {
            return remoteName > localName;
        }
        return release.versionCode > installedCode;
    }

    private static JSONObject getJson(String urlText) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlText).openConnection();
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(15000);
        conn.setRequestProperty("Accept", "application/vnd.github+json");
        conn.setRequestProperty("User-Agent", "SmartScheduleApp");
        try {
            int status = conn.getResponseCode();
            if (status < 200 || status >= 300) {
                return null;
            }
            InputStream in = conn.getInputStream();
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            int read;
            while ((read = in.read(chunk)) > 0) {
                buffer.write(chunk, 0, read);
            }
            in.close();
            return new JSONObject(new String(buffer.toByteArray(), "UTF-8"));
        } finally {
            conn.disconnect();
        }
    }
}
