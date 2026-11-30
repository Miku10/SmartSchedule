package com.smartschedule.assistant;

import android.content.Context;
import android.content.res.AssetManager;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Tiny loopback HTTP server.
 *
 * <p>Two jobs, both inside one origin so the web app needs no CORS and keeps its
 * cookies:
 * <ul>
 *   <li>serve the bundled web build from {@code assets/www} (works with no network)</li>
 *   <li>reverse-proxy {@code /api/*} to the configured server</li>
 * </ul>
 *
 * <p>A {@code file://} page cannot call {@code /api/} and a {@code shouldInterceptRequest}
 * hook cannot read POST bodies, so a real loopback socket is the simplest correct
 * way to get an offline shell plus a working API.
 */
final class LocalServer {

    private static final String ASSET_ROOT = "www";
    private static final Map<String, String> MIME = new HashMap<String, String>();

    static {
        MIME.put("html", "text/html; charset=utf-8");
        MIME.put("js", "application/javascript; charset=utf-8");
        MIME.put("mjs", "application/javascript; charset=utf-8");
        MIME.put("css", "text/css; charset=utf-8");
        MIME.put("json", "application/json; charset=utf-8");
        MIME.put("webmanifest", "application/manifest+json; charset=utf-8");
        MIME.put("svg", "image/svg+xml");
        MIME.put("png", "image/png");
        MIME.put("jpg", "image/jpeg");
        MIME.put("jpeg", "image/jpeg");
        MIME.put("webp", "image/webp");
        MIME.put("ico", "image/x-icon");
        MIME.put("woff", "font/woff");
        MIME.put("woff2", "font/woff2");
        MIME.put("ttf", "font/ttf");
        MIME.put("map", "application/json; charset=utf-8");
        MIME.put("txt", "text/plain; charset=utf-8");
    }

    private final Context context;
    private final AssetManager assets;
    private ServerSocket socket;
    private Thread acceptor;
    private volatile boolean running;

    /**
     * The WebView keys localStorage by origin, so the port must stay the same
     * across launches and app updates — otherwise every upgrade looks like a
     * fresh install and the user's data disappears. A short ladder of fixed
     * ports keeps that stable; the random port is only the last resort.
     */
    private static final int[] PORTS = {47821, 47822, 47823, 47824, 0};

    LocalServer(Context context) {
        this.context = context.getApplicationContext();
        this.assets = this.context.getAssets();
    }

    /** Binds to 127.0.0.1 on a stable port and starts accepting connections. */
    int start() throws IOException {
        IOException last = null;
        for (int port : PORTS) {
            try {
                socket = new ServerSocket(port, 50, InetAddress.getByName("127.0.0.1"));
                last = null;
                break;
            } catch (IOException exc) {
                last = exc;
            }
        }
        if (socket == null) {
            throw last == null ? new IOException("no loopback port") : last;
        }
        running = true;
        acceptor = new Thread(new Runnable() {
            @Override
            public void run() {
                acceptLoop();
            }
        }, "local-server");
        acceptor.setDaemon(true);
        acceptor.start();
        return socket.getLocalPort();
    }

    void stop() {
        running = false;
        try {
            if (socket != null) {
                socket.close();
            }
        } catch (IOException ignored) {
        }
        socket = null;
    }

    private void acceptLoop() {
        while (running) {
            try {
                final Socket client = socket.accept();
                Thread worker = new Thread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            handle(client);
                        } catch (Exception ignored) {
                        } finally {
                            try {
                                client.close();
                            } catch (IOException ignored) {
                            }
                        }
                    }
                }, "local-conn");
                worker.setDaemon(true);
                worker.start();
            } catch (IOException exc) {
                if (running) {
                    // Transient accept failure: keep serving.
                    continue;
                }
                return;
            }
        }
    }

    private void handle(Socket client) throws IOException {
        InputStream in = new BufferedInputStream(client.getInputStream());
        OutputStream out = client.getOutputStream();

        String requestLine = readLine(in);
        if (requestLine == null || requestLine.isEmpty()) {
            return;
        }
        String[] parts = requestLine.split(" ");
        if (parts.length < 2) {
            writeEmpty(out, 400);
            return;
        }
        String method = parts[0];
        String target = parts[1];

        Map<String, String> headers = new HashMap<String, String>();
        String line;
        while ((line = readLine(in)) != null && !line.isEmpty()) {
            int idx = line.indexOf(':');
            if (idx > 0) {
                headers.put(line.substring(0, idx).trim().toLowerCase(Locale.US), line.substring(idx + 1).trim());
            }
        }

        byte[] body = new byte[0];
        String lengthHeader = headers.get("content-length");
        if (lengthHeader != null) {
            int length;
            try {
                length = Integer.parseInt(lengthHeader.trim());
            } catch (NumberFormatException exc) {
                length = 0;
            }
            if (length > 0) {
                body = readFully(in, length);
            }
        }

        String path = target;
        int q = path.indexOf('?');
        String query = "";
        if (q >= 0) {
            query = path.substring(q);
            path = path.substring(0, q);
        }

        if (path.startsWith("/api/") || path.equals("/api")) {
            proxy(method, target, headers, body, out);
            return;
        }
        serveAsset(path, out);
    }

    // ---------------------------------------------------------------- assets

    private void serveAsset(String path, OutputStream out) throws IOException {
        String clean = path;
        if (clean.isEmpty() || clean.equals("/")) {
            clean = "/index.html";
        }
        String assetPath = ASSET_ROOT + clean;
        byte[] data = readAsset(assetPath);
        if (data == null) {
            // Single-page app: unknown paths fall back to the shell so a deep
            // link still boots instead of showing a blank page.
            data = readAsset(ASSET_ROOT + "/index.html");
            assetPath = "/index.html";
        }
        if (data == null) {
            writeEmpty(out, 404);
            return;
        }
        String mime = mimeFor(assetPath);
        StringBuilder head = new StringBuilder();
        head.append("HTTP/1.1 200 OK\r\n");
        head.append("Content-Type: ").append(mime).append("\r\n");
        head.append("Content-Length: ").append(data.length).append("\r\n");
        head.append("Cache-Control: ").append(assetPath.endsWith("index.html") ? "no-cache" : "max-age=86400").append("\r\n");
        head.append("Connection: close\r\n\r\n");
        out.write(head.toString().getBytes("UTF-8"));
        out.write(data);
        out.flush();
    }

    private byte[] readAsset(String assetPath) {
        InputStream input = null;
        try {
            input = assets.open(assetPath);
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int read;
            while ((read = input.read(chunk)) > 0) {
                buffer.write(chunk, 0, read);
            }
            return buffer.toByteArray();
        } catch (IOException exc) {
            return null;
        } finally {
            if (input != null) {
                try {
                    input.close();
                } catch (IOException ignored) {
                }
            }
        }
    }

    private String mimeFor(String assetPath) {
        int dot = assetPath.lastIndexOf('.');
        String ext = dot >= 0 ? assetPath.substring(dot + 1).toLowerCase(Locale.US) : "";
        String mime = MIME.get(ext);
        return mime == null ? "application/octet-stream" : mime;
    }

    // ----------------------------------------------------------------- proxy

    private void proxy(String method, String target, Map<String, String> headers,
                       byte[] body, OutputStream out) throws IOException {
        String base = App.get().serverUrl();
        String urlText = base.endsWith("/") ? base.substring(0, base.length() - 1) + target : base + target;

        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlText).openConnection();
            conn.setRequestMethod(method);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setInstanceFollowRedirects(false);

            String contentType = headers.get("content-type");
            if (contentType != null) {
                conn.setRequestProperty("Content-Type", contentType);
            }
            String accept = headers.get("accept");
            conn.setRequestProperty("Accept", accept == null ? "application/json" : accept);
            String cookie = headers.get("cookie");
            if (cookie != null) {
                conn.setRequestProperty("Cookie", cookie);
            }
            String authorization = headers.get("authorization");
            if (authorization != null) {
                conn.setRequestProperty("Authorization", authorization);
            }

            if (body.length > 0 && !"GET".equals(method) && !"HEAD".equals(method)) {
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(body.length);
                OutputStream req = conn.getOutputStream();
                req.write(body);
                req.flush();
                req.close();
            }

            int status = conn.getResponseCode();
            InputStream responseBody = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            if (responseBody != null) {
                byte[] chunk = new byte[8192];
                int read;
                while ((read = responseBody.read(chunk)) > 0) {
                    buffer.write(chunk, 0, read);
                }
                responseBody.close();
            }
            byte[] data = buffer.toByteArray();

            StringBuilder head = new StringBuilder();
            head.append("HTTP/1.1 ").append(status).append(" ").append(statusText(status)).append("\r\n");
            String responseType = conn.getHeaderField("Content-Type");
            head.append("Content-Type: ").append(responseType == null ? "application/json; charset=utf-8" : responseType).append("\r\n");
            head.append("Content-Length: ").append(data.length).append("\r\n");
            head.append("Cache-Control: no-store\r\n");
            for (Map.Entry<String, java.util.List<String>> entry : conn.getHeaderFields().entrySet()) {
                String name = entry.getKey();
                if (name == null) {
                    continue;
                }
                String lower = name.toLowerCase(Locale.US);
                if (lower.equals("set-cookie")) {
                    for (String value : entry.getValue()) {
                        head.append("Set-Cookie: ").append(value).append("\r\n");
                    }
                }
            }
            head.append("Connection: close\r\n\r\n");
            out.write(head.toString().getBytes("UTF-8"));
            out.write(data);
            out.flush();
        } catch (IOException exc) {
            byte[] payload = "{\"error\":\"无法连接日程服务，请检查网络或服务器地址\"}".getBytes("UTF-8");
            StringBuilder head = new StringBuilder();
            head.append("HTTP/1.1 502 Bad Gateway\r\n");
            head.append("Content-Type: application/json; charset=utf-8\r\n");
            head.append("Content-Length: ").append(payload.length).append("\r\n");
            head.append("Connection: close\r\n\r\n");
            out.write(head.toString().getBytes("UTF-8"));
            out.write(payload);
            out.flush();
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private String statusText(int status) {
        switch (status) {
            case 200: return "OK";
            case 201: return "Created";
            case 204: return "No Content";
            case 400: return "Bad Request";
            case 401: return "Unauthorized";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 409: return "Conflict";
            case 500: return "Internal Server Error";
            default: return "OK";
        }
    }

    // ------------------------------------------------------------------ io

    private void writeEmpty(OutputStream out, int status) throws IOException {
        String head = "HTTP/1.1 " + status + " " + statusText(status) + "\r\n"
                + "Content-Type: text/plain; charset=utf-8\r\n"
                + "Content-Length: 0\r\n"
                + "Connection: close\r\n\r\n";
        out.write(head.getBytes("UTF-8"));
        out.flush();
    }

    private String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') {
                break;
            }
            if (c != '\r') {
                buffer.write(c);
            }
        }
        if (c == -1 && buffer.size() == 0) {
            return null;
        }
        return new String(buffer.toByteArray(), "UTF-8");
    }

    private byte[] readFully(InputStream in, int length) throws IOException {
        byte[] data = new byte[length];
        int offset = 0;
        while (offset < length) {
            int read = in.read(data, offset, length - offset);
            if (read <= 0) {
                break;
            }
            offset += read;
        }
        if (offset == length) {
            return data;
        }
        byte[] trimmed = new byte[offset];
        System.arraycopy(data, 0, trimmed, 0, offset);
        return trimmed;
    }
}