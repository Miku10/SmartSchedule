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

    /** Updates an existing system-calendar event; returns true on success. */
    @JavascriptInterface
    public boolean updateCalendar(long eventId, String title, String description, String location,
                                   long startMillis, long endMillis, boolean allDay, int reminderMinutes) {
        try {
            return DeviceCalendar.update(context, eventId, title, description, location,
                    startMillis, endMillis, allDay, reminderMinutes);
        } catch (SecurityException exc) {
            return false;
        } catch (Exception exc) {
            return false;
        }
    }

    /** Deletes an event from the system calendar; returns true on success. */
    @JavascriptInterface
    public boolean deleteCalendar(long eventId) {
        try {
            return DeviceCalendar.delete(context, eventId);
        } catch (SecurityException exc) {
            return false;
        } catch (Exception exc) {
            return false;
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
