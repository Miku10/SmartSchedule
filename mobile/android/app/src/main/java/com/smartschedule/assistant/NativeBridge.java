package com.smartschedule.assistant;

import android.content.Context;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Small JS bridge. Only two things need native help:
 *   1. exact local reminders (web timers die when the app is backgrounded)
 *   2. reading/writing the phone's system calendar (browsers have no such API)
 */
public class NativeBridge {

    private final Context context;

    public NativeBridge(Context context) {
        this.context = context;
    }

    @JavascriptInterface
    public String platform() {
        return "android";
    }

    @JavascriptInterface
    public String appVersion() {
        return App.get().versionName();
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

    /** scheduleReminder(timestampMs, title, body, id) */
    @JavascriptInterface
    public boolean scheduleReminder(long triggerAtMillis, String title, String body, int id) {
        if (triggerAtMillis <= System.currentTimeMillis()) {
            return false;
        }
        ReminderReceiver.schedule(context, triggerAtMillis, title, body, id);
        return true;
    }

    @JavascriptInterface
    public void cancelReminder(int id) {
        ReminderReceiver.cancel(context, id);
    }

    /** Returns a JSON array of the device calendar events in a window. */
    @JavascriptInterface
    public String readCalendar(long startMillis, long endMillis) {
        try {
            return DeviceCalendar.read(context, startMillis, endMillis).toString();
        } catch (SecurityException exc) {
            JSONObject err = new JSONObject();
            try {
                err.put("error", "permission_denied");
                err.put("message", "未授予日历权限");
            } catch (Exception ignored) {
            }
            return "[" + err.toString() + "]";
        } catch (Exception exc) {
            JSONObject err = new JSONObject();
            try {
                err.put("error", "read_failed");
                err.put("message", String.valueOf(exc.getMessage()));
            } catch (Exception ignored) {
            }
            return "[" + err.toString() + "]";
        }
    }

    /** Writes one event into the phone's calendar; returns the new event id or -1. */
    @JavascriptInterface
    public long writeCalendar(String title, String description, String location,
                              long startMillis, long endMillis, boolean allDay, int reminderMinutes) {
        try {
            return DeviceCalendar.write(context, title, description, location,
                    startMillis, endMillis, allDay, reminderMinutes);
        } catch (SecurityException exc) {
            return -2;
        } catch (Exception exc) {
            return -1;
        }
    }

    @JavascriptInterface
    public boolean hasCalendarPermission() {
        return DeviceCalendar.hasPermission(context);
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
}
