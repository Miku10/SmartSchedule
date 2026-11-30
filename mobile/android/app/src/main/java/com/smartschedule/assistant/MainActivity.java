package com.smartschedule.assistant;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JsResult;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Single WebView host.
 *
 * <p>The UI ships inside the APK (assets/www) and is served from a loopback
 * socket, so the app opens instantly and works with no network. Only data calls
 * go out, through the same loopback origin, which proxies /api to the server.
 */
public class MainActivity extends Activity {

    static MainActivity instance;

    private WebView web;
    private LinearLayout errorView;
    private static final int REQ_NOTIFICATIONS = 101;
    private static final int REQ_CALENDAR = 102;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        instance = this;

        App.get().startLocalServer();

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#f4f6fb"));

        web = new WebView(this);
        web.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        // 小米 / OPPO / vivo 的“深色模式”会强制反转网页配色，把界面变成一片黑。
        if (Build.VERSION.SDK_INT >= 33) {
            s.setAlgorithmicDarkeningAllowed(false);
        } else if (Build.VERSION.SDK_INT >= 29) {
            s.setForceDark(WebSettings.FORCE_DARK_OFF);
        }
        s.setUserAgentString(s.getUserAgentString() + " SmartScheduleApp/" + App.get().versionName());

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, android.webkit.WebResourceRequest request) {
                Uri uri = request.getUrl();
                String host = uri.getHost() == null ? "" : uri.getHost();
                if ("127.0.0.1".equals(host) || "localhost".equals(host)) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                errorView.setVisibility(View.GONE);
                web.setVisibility(View.VISIBLE);
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton("知道了", new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface dialog, int which) {
                                result.confirm();
                            }
                        })
                        .setOnCancelListener(new DialogInterface.OnCancelListener() {
                            @Override
                            public void onCancel(DialogInterface dialog) {
                                result.cancel();
                            }
                        })
                        .show();
                return true;
            }
        });

        web.addJavascriptInterface(new NativeBridge(this), "SmartScheduleNative");

        errorView = buildErrorView();
        errorView.setVisibility(View.GONE);

        root.addView(web);
        root.addView(errorView);
        setContentView(root);

        requestNotificationPermission();
        loadApp();
        checkForUpdate(false);
    }

    private void loadApp() {
        if (App.get().localPort() > 0) {
            web.loadUrl(App.get().localOrigin());
        } else {
            // Loopback failed (very unusual): fall back to the remote origin so
            // the app still works, just without the bundled shell.
            web.loadUrl(App.get().serverUrl());
        }
    }

    private LinearLayout buildErrorView() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(android.view.Gravity.CENTER);
        box.setPadding(48, 48, 48, 48);
        box.setBackgroundColor(Color.parseColor("#f4f6fb"));
        box.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        TextView title = new TextView(this);
        title.setText("界面加载失败");
        title.setTextSize(18);
        title.setTextColor(Color.parseColor("#0f172a"));
        title.setGravity(android.view.Gravity.CENTER);

        TextView hint = new TextView(this);
        hint.setText("请重新打开应用，或在设置中修改服务器地址。");
        hint.setTextSize(13);
        hint.setTextColor(Color.parseColor("#4d5a70"));
        hint.setGravity(android.view.Gravity.CENTER);
        hint.setPadding(0, 16, 0, 32);

        Button retry = new Button(this);
        retry.setText("重试");
        retry.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                errorView.setVisibility(View.GONE);
                web.setVisibility(View.VISIBLE);
                loadApp();
            }
        });

        Button settings = new Button(this);
        settings.setText("服务器设置");
        settings.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                startActivity(new Intent(MainActivity.this, SettingsActivity.class));
            }
        });

        box.addView(title);
        box.addView(hint);
        box.addView(retry);
        box.addView(settings);
        return box;
    }

    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFICATIONS);
            }
        }
    }

    /** Requests calendar read/write permission; returns true if already granted. */
    void requestCalendarPermission() {
        if (DeviceCalendar.hasPermission(this)) {
            return;
        }
        requestPermissions(new String[]{Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR}, REQ_CALENDAR);
    }

    /**
     * Opens the system screen a Chinese OEM hides behind its own settings app.
     * Each vendor renames these pages, so try the dedicated intents first and
     * always fall back to the app details page.
     */
    void openSystemSetting(String which) {
        String pkg = getPackageName();
        try {
            if ("exactAlarm".equals(which) && Build.VERSION.SDK_INT >= 31) {
                Intent intent = new Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                        Uri.parse("package:" + pkg));
                startActivity(intent);
                return;
            }
            if ("battery".equals(which)) {
                // MIUI / ColorOS / FuntouchOS each ship their own power manager.
                String[][] vendorIntents = {
                        {"miui.intent.action.OP_AUTO_START", "com.miui.securitycenter"},
                        {"miui.intent.action.APP_PERM_EDITOR", "com.miui.securitycenter"},
                        {"com.coloros.safecenter.permission.startup.StartupAppListActivity", "com.coloros.safecenter"},
                        {"com.oppo.safe.permission.startup.StartupAppListActivity", "com.oppo.safe"},
                        {"com.vivo.permissionmanager.activity.BgStartUpManagerActivity", "com.vivo.permissionmanager"},
                        {"com.iqoo.secure.ui.phoneoptimize.BgStartUpManager", "com.iqoo.secure"},
                        {"com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity", "com.huawei.systemmanager"},
                };
                for (String[] entry : vendorIntents) {
                    try {
                        Intent intent = new Intent(entry[0]);
                        intent.setClassName(entry[1], entry[0]);
                        intent.putExtra("package_name", pkg);
                        intent.putExtra("pkg_name", pkg);
                        startActivity(intent);
                        return;
                    } catch (Exception ignored) {
                    }
                }
                if (Build.VERSION.SDK_INT >= 23) {
                    Intent intent = new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                            Uri.parse("package:" + pkg));
                    try {
                        startActivity(intent);
                        return;
                    } catch (Exception ignored) {
                    }
                }
                startActivity(new Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                return;
            }
            if ("install".equals(which) && Build.VERSION.SDK_INT >= 26) {
                startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + pkg)));
                return;
            }
            if ("notifications".equals(which) && Build.VERSION.SDK_INT >= 26) {
                Intent intent = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, pkg);
                startActivity(intent);
                return;
            }
        } catch (Exception ignored) {
        }
        try {
            Intent intent = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getPackageName()));
            startActivity(intent);
        } catch (Exception exc) {
            toast("无法打开系统设置");
        }
    }

    /** Opens this app's notification channel so the user can raise its importance. */
    void openNotificationChannel() {
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                Intent intent = new Intent(android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS);
                intent.putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
                intent.putExtra(android.provider.Settings.EXTRA_CHANNEL_ID, ReminderReceiver.CHANNEL_ID);
                startActivity(intent);
                return;
            }
        } catch (Exception ignored) {
        }
        openSystemSetting("notifications");
    }

    // ------------------------------------------------------------- updates

    /** Checks GitHub Releases and offers an upgrade when a newer APK exists. */
    void checkForUpdate(boolean manual) {
        final boolean userAsked = manual;
        new Thread(new Runnable() {
            @Override
            public void run() {
                final UpdateSource.Release release = UpdateSource.latest(App.get().updateRepo());
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        handleVersionResult(release, userAsked);
                    }
                });
            }
        }, "version-check").start();
    }

    private void handleVersionResult(UpdateSource.Release release, boolean manual) {
        if (release == null) {
            if (manual) {
                toast("无法获取更新信息，请检查网络或更新源设置");
            }
            return;
        }
        int current = App.get().versionCode();
        if (!UpdateSource.isNewer(release, current, App.get().versionName())) {
            if (manual) {
                toast("已是最新版本 " + App.get().versionName());
            }
            return;
        }

        String message = "发现新版本 " + release.versionName
                + "（当前 " + App.get().versionName() + "）";
        if (release.notes != null && !release.notes.trim().isEmpty()) {
            String notes = release.notes.trim();
            message += "\n\n" + (notes.length() > 400 ? notes.substring(0, 400) + "…" : notes);
        }
        message += "\n\n来源：GitHub · " + App.get().updateRepo();

        final String apkUrl = release.apkUrl;
        new AlertDialog.Builder(this)
                .setTitle("可更新")
                .setMessage(message)
                .setPositiveButton("立即更新", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        downloadAndInstall(apkUrl);
                    }
                })
                .setNegativeButton("稍后", null)
                .show();
    }

    private void downloadAndInstall(String apkUrl) {
        if (apkUrl == null || apkUrl.isEmpty()) {
            toast("服务器未提供安装包地址");
            return;
        }
        String absolute = apkUrl.startsWith("http") ? apkUrl : App.get().serverUrl() + apkUrl.replaceFirst("^/", "");
        try {
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(absolute));
            request.setTitle("智能日程助手");
            request.setDescription("正在下载新版本");
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, "smart-schedule-update.apk");
            request.setMimeType("application/vnd.android.package-archive");
            final long id = dm.enqueue(request);

            BroadcastReceiver receiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    if (intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1) != id) {
                        return;
                    }
                    try {
                        unregisterReceiver(this);
                    } catch (Exception ignored) {
                    }
                    Uri uri = ((DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE)).getUriForDownloadedFile(id);
                    if (uri == null) {
                        toast("下载失败");
                        return;
                    }
                    Intent install = new Intent(Intent.ACTION_VIEW);
                    install.setDataAndType(uri, "application/vnd.android.package-archive");
                    install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(install);
                }
            };
            registerReceiver(receiver, new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE));
            toast("开始下载更新");
        } catch (Exception exc) {
            toast("下载失败：" + exc.getMessage());
        }
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null && web.getUrl() == null) {
            loadApp();
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && web != null && web.canGoBack()) {
            web.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        if (instance == this) {
            instance = null;
        }
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_CALENDAR) {
            return;
        }
        boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        // Notify the web layer so it can refresh the calendar immediately.
        if (web != null) {
            web.post(() -> web.evaluateJavascript(
                    "window.__onCalendarPermission(" + granted + ")",
                    null));
        }
    }
}
