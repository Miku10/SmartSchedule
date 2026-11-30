package com.smartschedule.assistant;

import android.app.AlarmManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.OutputStreamWriter;
import java.io.Writer;

/**
 * Small JS bridge. Only two things need native help:
 *   1. exact local reminders (web timers die when the app is backgrounded)
 *   2. reading/writing the phone's system calendar (browsers have no such API)
 *
 * <p>It also owns a plain JSON file with all personal data, so an app update
 * (or a changed loopback port, which changes the WebView origin and therefore
 * its localStorage) can never wipe the user's schedule.
 */
public class NativeBridge {

    private static final String STORE_FILE = "smart-schedule-store.json";
    static final String PREFS = "smart_schedule_prefs";
    static final String KEY_CALENDAR_ID = "device_calendar_id";

    private final Context context;

    public NativeBridge(Context context) {
        this.context = context;
    }

    /* ------------------------------ app info ------------------------------ */

    @JavascriptInterface
    public String platform() {
        return "android";
    }

    @JavascriptInterface
    public String appVersion() {
        return App.get().versionName();
    }

    /** Device maker/model, so the UI can give OEM-specific hints. */
    @JavascriptInterface
    public String deviceInfo() {
        JSONObject out = new JSONObject();
        try {
            out.put("maker", Build.MANUFACTURER == null ? "" : Build.MANUFACTURER);
            out.put("brand", Build.BRAND == null ? "" : Build.BRAND);
            out.put("model", Build.MODEL == null ? "" : Build.MODEL);
            out.put("sdk", Build.VERSION.SDK_INT);
            out.put("release", Build.VERSION.RELEASE == null ? "" : Build.VERSION.RELEASE);
        } catch (Exception ignored) {
        }
        return out.toString();
    }

    /** Triggers the shell's own update check (download + install prompt). */
    @JavascriptInterface
    public void checkForUpdate() {
        final MainActivity activity = MainActivity.instance;
        if (activity != null) {
            activity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    activity.checkForUpdate(true);
                }
            });
        }
    }

    /* ------------------------------ reminders ------------------------------ */

    /** scheduleReminder(timestampMs, title, body, id) */
    @JavascriptInterface
    public boolean scheduleReminder(long triggerAtMillis, String title, String body, int id) {
        if (triggerAtMillis <= System.currentTimeMillis()) {
            return false;
        }
        return ReminderReceiver.schedule(context, triggerAtMillis, title, body, id);
    }

    /** Same as scheduleReminder but reports whether an exact alarm was possible. */
    @JavascriptInterface
    public String scheduleReminderEx(long triggerAtMillis, String title, String body, int id) {
        JSONObject out = new JSONObject();
        try {
            boolean future = triggerAtMillis > System.currentTimeMillis();
            boolean ok = future && ReminderReceiver.schedule(context, triggerAtMillis, title, body, id);
            out.put("ok", ok);
            out.put("exact", ReminderReceiver.canScheduleExact(context));
            out.put("notifications", ReminderReceiver.notificationsEnabled(context));
            out.put("pending", ReminderReceiver.pendingCount(context));
        } catch (Exception exc) {
            try {
                out.put("ok", false);
            } catch (Exception ignored) {
            }
        }
        return out.toString();
    }

    /** Reminder health: what the UI needs to explain a silent reminder. */
    @JavascriptInterface
    public String reminderStatus() {
        JSONObject out = new JSONObject();
        try {
            out.put("notifications", ReminderReceiver.notificationsEnabled(context));
            out.put("exactAlarm", ReminderReceiver.canScheduleExact(context));
            out.put("pending", ReminderReceiver.pendingCount(context));
            out.put("channel", ReminderReceiver.CHANNEL_ID);
            out.put("channelImportance", ReminderReceiver.channelImportance(context));
        } catch (Exception ignored) {
        }
        return out.toString();
    }

    /** Posts a normal system notification right now (foreground reminders). */
    @JavascriptInterface
    public boolean notifyNow(String title, String body, int id) {
        try {
            ReminderReceiver.show(context, id == 0 ? (int) (System.currentTimeMillis() % 100000) : id,
                    title == null ? "日程提醒" : title, body == null ? "" : body);
            return ReminderReceiver.notificationsEnabled(context);
        } catch (Exception exc) {
            return false;
        }
    }

    /** Opens this app's notification channel page, where 小米/OPPO/vivo set importance. */
    @JavascriptInterface
    public String openNotificationChannel() {
        JSONObject out = new JSONObject();
        try {
            final MainActivity activity = MainActivity.instance;
            if (activity == null) {
                out.put("ok", false);
                return out.toString();
            }
            activity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    activity.openNotificationChannel();
                }
            });
            out.put("ok", true);
            out.put("channel", ReminderReceiver.CHANNEL_ID);
        } catch (Exception exc) {
            try {
                out.put("ok", false);
            } catch (Exception ignored) {
            }
        }
        return out.toString();
    }

    /** Fires a notification in 5 seconds so the user can verify reminders work. */
    @JavascriptInterface
    public String testReminder() {
        JSONObject out = new JSONObject();
        try {
            long at = System.currentTimeMillis() + 5000;
            int id = 990001;
            boolean ok = ReminderReceiver.schedule(context, at, "提醒测试", "看到这条通知，说明提醒功能正常", id);
            out.put("ok", ok);
            out.put("exact", ReminderReceiver.canScheduleExact(context));
            out.put("notifications", ReminderReceiver.notificationsEnabled(context));
        } catch (Exception exc) {
            try {
                out.put("ok", false);
            } catch (Exception ignored) {
            }
        }
        return out.toString();
    }

    /** Re-arms all stored reminders; returns how many are pending now. */
    @JavascriptInterface
    public String rearmReminders() {
        JSONObject out = new JSONObject();
        try {
            int armed = ReminderReceiver.rearmAll(context);
            out.put("ok", true);
            out.put("armed", armed);
            out.put("pending", ReminderReceiver.pendingCount(context));
        } catch (Exception exc) {
            try {
                out.put("ok", false);
            } catch (Exception ignored) {
            }
        }
        return out.toString();
    }

    @JavascriptInterface
    public void cancelReminder(int id) {
        ReminderReceiver.cancel(context, id);
    }

    /* --------------------------- device calendar --------------------------- */

    /** Returns a JSON array of the device calendar events in a window. */
    @JavascriptInterface
    public String readCalendar(long startMillis, long endMillis) {
        try {
            return DeviceCalendar.read(context, startMillis, endMillis).toString();
        } catch (SecurityException exc) {
            return errorArray("permission_denied", "未授予日历权限");
        } catch (Exception exc) {
            return errorArray("read_failed", "读取手机日历失败：" + exc.getMessage());
        }
    }

    private String errorArray(String code, String message) {
        JSONObject err = new JSONObject();
        try {
            err.put("error", code);
            err.put("message", message);
        } catch (Exception ignored) {
        }
        return "[" + err.toString() + "]";
    }

    /**
     * Writes an event. Payload: {title, description, location, start, end,
     * allDay, reminderMinutes, calendarId}. Returns {ok, eventId, calendarId,
     * calendarName} or {ok:false, error, message}.
     */
    @JavascriptInterface
    public String writeCalendar(String payloadJson) {
        try {
            JSONObject in = new JSONObject(payloadJson == null ? "{}" : payloadJson);
            JSONObject result = DeviceCalendar.writeEvent(
                    context,
                    in.optLong("calendarId", preferredCalendarId()),
                    in.optString("title", ""),
                    in.optString("description", ""),
                    in.optString("location", ""),
                    in.optLong("start", 0),
                    in.optLong("end", 0),
                    in.optBoolean("allDay", false),
                    in.has("reminderMinutes") ? in.optInt("reminderMinutes", 10) : 10);
            if (result.optBoolean("ok")) {
                setPreferredCalendarId(result.optLong("calendarId", 0));
            }
            return result.toString();
        } catch (Exception exc) {
            return failure("write_failed", String.valueOf(exc.getMessage()));
        }
    }

    /** Updates a system-calendar event. Same payload as writeCalendar + eventId. */
    @JavascriptInterface
    public String updateCalendar(String payloadJson) {
        try {
            JSONObject in = new JSONObject(payloadJson == null ? "{}" : payloadJson);
            JSONObject result = DeviceCalendar.updateEvent(
                    context,
                    in.optLong("eventId", 0),
                    in.optString("title", ""),
                    in.optString("description", ""),
                    in.optString("location", ""),
                    in.optLong("start", 0),
                    in.optLong("end", 0),
                    in.optBoolean("allDay", false),
                    in.has("reminderMinutes") ? in.optInt("reminderMinutes", 10) : 10);
            return result.toString();
        } catch (Exception exc) {
            return failure("update_failed", String.valueOf(exc.getMessage()));
        }
    }

    /** Deletes a system-calendar event. */
    @JavascriptInterface
    public String deleteCalendar(long eventId) {
        try {
            return DeviceCalendar.deleteEvent(context, eventId).toString();
        } catch (Exception exc) {
            return failure("delete_failed", String.valueOf(exc.getMessage()));
        }
    }

    private String failure(String code, String message) {
        JSONObject out = new JSONObject();
        try {
            out.put("ok", false);
            out.put("error", code);
            out.put("message", message);
        } catch (Exception ignored) {
        }
        return out.toString();
    }

    @JavascriptInterface
    public String deviceCalendars() {
        try {
            JSONArray list = DeviceCalendar.calendars(context);
            return list.toString();
        } catch (Exception exc) {
            return "[]";
        }
    }

    /**
     * Everything needed to explain "同步系统日历失败": permission state, the
     * calendars the provider exposes, and how many of them look writable.
     */
    @JavascriptInterface
    public String diagnoseCalendar() {
        JSONObject out = new JSONObject();
        try {
            out.put("read", context.checkSelfPermission(android.Manifest.permission.READ_CALENDAR)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED);
            out.put("write", context.checkSelfPermission(android.Manifest.permission.WRITE_CALENDAR)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED);
            JSONArray all = DeviceCalendar.calendars(context);
            out.put("calendars", all);
            int writable = 0;
            for (int i = 0; i < all.length(); i += 1) {
                JSONObject cal = all.optJSONObject(i);
                if (cal != null && cal.optBoolean("writable")) {
                    writable += 1;
                }
            }
            out.put("total", all.length());
            out.put("writable", writable);
            out.put("preferred", preferredCalendarId());
            out.put("provider", Build.MANUFACTURER + " " + Build.MODEL + " / Android " + Build.VERSION.SDK_INT);
        } catch (Exception exc) {
            try {
                out.put("error", String.valueOf(exc.getMessage()));
            } catch (Exception ignored) {
            }
        }
        return out.toString();
    }

    /**
     * Writes a short test event two minutes from now and reports exactly what
     * happened, so the user can verify calendar sync without guessing.
     */
    @JavascriptInterface
    public String writeTestEvent() {
        try {
            long start = System.currentTimeMillis() + 2 * 60 * 1000L;
            JSONObject in = new JSONObject();
            in.put("title", "智能日程助手 · 写入测试");
            in.put("description", "这条日程由应用自动创建，用于验证系统日历写入是否正常，可以删除。");
            in.put("start", start);
            in.put("end", start + 5 * 60 * 1000L);
            in.put("allDay", false);
            in.put("reminderMinutes", 0);
            in.put("calendarId", preferredCalendarId());
            return writeCalendar(in.toString());
        } catch (Exception exc) {
            return failure("test_failed", String.valueOf(exc.getMessage()));
        }
    }

    @JavascriptInterface
    public boolean hasCalendarPermission() {
        return DeviceCalendar.hasPermission(context);
    }

    /**
     * Requests calendar read/write permission through the system dialog.
     * Returns immediately with the current state; the result is pushed back
     * through window.__onCalendarPermission when the dialog closes.
     */
    @JavascriptInterface
    public boolean requestCalendarPermission() {
        if (DeviceCalendar.hasPermission(context)) {
            return true;
        }
        final MainActivity activity = MainActivity.instance;
        if (activity != null) {
            activity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    activity.requestCalendarPermission();
                }
            });
        }
        return false;
    }

    /** Preferred calendar chosen by the user (0 = pick automatically). */
    @JavascriptInterface
    public long preferredCalendar() {
        return preferredCalendarId();
    }

    @JavascriptInterface
    public boolean setPreferredCalendar(long calendarId) {
        setPreferredCalendarId(calendarId);
        return true;
    }

    private long preferredCalendarId() {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(KEY_CALENDAR_ID, 0);
    }

    private void setPreferredCalendarId(long id) {
        if (id <= 0) {
            return;
        }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putLong(KEY_CALENDAR_ID, id).apply();
    }

    /* ------------------------- system capability ------------------------- */

    /** Which system switches still block reminders / calendar sync. */
    @JavascriptInterface
    public String systemStatus() {
        JSONObject out = new JSONObject();
        try {
            out.put("calendarRead", context.checkSelfPermission(android.Manifest.permission.READ_CALENDAR)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED);
            out.put("calendarWrite", context.checkSelfPermission(android.Manifest.permission.WRITE_CALENDAR)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED);
            boolean exact = true;
            if (Build.VERSION.SDK_INT >= 31) {
                AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
                exact = am == null || am.canScheduleExactAlarms();
            }
            out.put("exactAlarm", exact);
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            out.put("batteryUnrestricted", pm != null && pm.isIgnoringBatteryOptimizations(context.getPackageName()));
            out.put("notifications", notificationsEnabled());
            boolean canInstall = true;
            if (Build.VERSION.SDK_INT >= 26) {
                canInstall = context.getPackageManager().canRequestPackageInstalls();
            }
            out.put("installPackages", canInstall);
        } catch (Exception ignored) {
        }
        return out.toString();
    }

    private boolean notificationsEnabled() {
        try {
            android.app.NotificationManager nm =
                    (android.app.NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            return nm != null && nm.areNotificationsEnabled();
        } catch (Exception exc) {
            return true;
        }
    }

    /**
     * Opens one system screen: "exactAlarm" | "battery" | "install" |
     * "notifications" | "app". Best effort across 小米 / OPPO / vivo / 华为 / 三星.
     */
    @JavascriptInterface
    public boolean openSystemSetting(String which) {
        final MainActivity activity = MainActivity.instance;
        if (activity == null) {
            return false;
        }
        final String key = which == null ? "app" : which;
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                activity.openSystemSetting(key);
            }
        });
        return true;
    }

    /* ------------------------------ data store ------------------------------ */

    /** Reads the persisted data file; empty string when nothing is stored yet. */
    @JavascriptInterface
    public String readStore() {
        File file = new File(context.getFilesDir(), STORE_FILE);
        if (!file.isFile()) {
            return "";
        }
        FileInputStream in = null;
        try {
            in = new FileInputStream(file);
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int read;
            while ((read = in.read(chunk)) > 0) {
                buffer.write(chunk, 0, read);
            }
            return new String(buffer.toByteArray(), "UTF-8");
        } catch (Exception exc) {
            return "";
        } finally {
            if (in != null) {
                try {
                    in.close();
                } catch (Exception ignored) {
                }
            }
        }
    }

    /** Writes the data file atomically (temp file + rename). */
    @JavascriptInterface
    public boolean writeStore(String json) {
        if (json == null) {
            return false;
        }
        File target = new File(context.getFilesDir(), STORE_FILE);
        File temp = new File(context.getFilesDir(), STORE_FILE + ".tmp");
        Writer writer = null;
        try {
            writer = new OutputStreamWriter(new FileOutputStream(temp), "UTF-8");
            writer.write(json);
            writer.flush();
            writer.close();
            writer = null;
            if (target.exists() && !target.delete()) {
                return false;
            }
            return temp.renameTo(target);
        } catch (Exception exc) {
            return false;
        } finally {
            if (writer != null) {
                try {
                    writer.close();
                } catch (Exception ignored) {
                }
            }
        }
    }

    /** Where the data file lives, for diagnostics in the profile screen. */
    @JavascriptInterface
    public String storePath() {
        return new File(context.getFilesDir(), STORE_FILE).getAbsolutePath();
    }
}