package com.smartschedule.assistant;

import android.content.Context;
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

    private final Context context;

    public NativeBridge(Context context) {
        this.context = context;
    }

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
