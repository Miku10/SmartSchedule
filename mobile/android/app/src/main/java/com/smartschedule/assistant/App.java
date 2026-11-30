package com.smartschedule.assistant;

import android.app.Application;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;

/**
 * Holds the server base URL so the WebView shell, reminders and settings all
 * read the same value. Defaults to the deployment the app ships against.
 */
public class App extends Application {

    public static final String PREFS = "smart_schedule_prefs";
    public static final String KEY_SERVER = "server_url";
    public static final String KEY_REPO = "update_repo";
    public static final String DEFAULT_SERVER = "http://192.168.66.130/";

    private static App instance;
    private LocalServer localServer;
    private int localPort;

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        // Create the reminder channel up front and re-arm anything Android
        // dropped (force-stop, ROM cleanup, reboot) so reminders keep working.
        ReminderReceiver.ensureChannel(this);
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    ReminderReceiver.rearmAll(App.this);
                } catch (Exception ignored) {
                }
            }
        }, "rearm-reminders").start();
    }

    public static App get() {
        return instance;
    }

    public SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    /** Base URL, always ending with a slash. */
    public String serverUrl() {
        String value = prefs().getString(KEY_SERVER, DEFAULT_SERVER);
        if (value == null || value.trim().isEmpty()) {
            value = DEFAULT_SERVER;
        }
        value = value.trim();
        if (!value.startsWith("http://") && !value.startsWith("https://")) {
            value = "http://" + value;
        }
        if (!value.endsWith("/")) {
            value = value + "/";
        }
        return value;
    }

    public void setServerUrl(String value) {
        prefs().edit().putString(KEY_SERVER, value).apply();
    }

    public String apiBase() {
        return serverUrl() + "api/";
    }

    /** GitHub repository ("owner/name") that publishes app updates. */
    public String updateRepo() {
        String value = prefs().getString(KEY_REPO, UpdateSource.DEFAULT_REPO);
        if (value == null || value.trim().isEmpty()) {
            return UpdateSource.DEFAULT_REPO;
        }
        String normalized = UpdateSource.normalizeRepo(value);
        return normalized.isEmpty() ? UpdateSource.DEFAULT_REPO : normalized;
    }

    public void setUpdateRepo(String value) {
        prefs().edit().putString(KEY_REPO, value == null ? "" : value.trim()).apply();
    }

    /** Local origin that serves the bundled UI and proxies /api. */
    public String localOrigin() {
        return "http://127.0.0.1:" + localPort + "/";
    }

    public int localPort() {
        return localPort;
    }

    public void startLocalServer() {
        if (localServer != null) {
            return;
        }
        LocalServer server = new LocalServer(this);
        try {
            localPort = server.start();
            localServer = server;
        } catch (Exception exc) {
            localServer = null;
            localPort = 0;
        }
    }

    public void stopLocalServer() {
        if (localServer != null) {
            localServer.stop();
            localServer = null;
        }
    }

    public int versionCode() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            return info.versionCode;
        } catch (PackageManager.NameNotFoundException exc) {
            return 0;
        }
    }

    public String versionName() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            return info.versionName == null ? "1.0.0" : info.versionName;
        } catch (PackageManager.NameNotFoundException exc) {
            return "1.0.0";
        }
    }
}
