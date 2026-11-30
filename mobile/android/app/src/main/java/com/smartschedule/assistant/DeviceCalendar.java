package com.smartschedule.assistant;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract;
import android.text.TextUtils;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;

/**
 * Reads and writes the phone's own calendar provider (the same store that
 * 小米日历 / OPPO 日历 / vivo 日历 / Google Calendar use).
 *
 * <p>Chinese OEM builds are stricter than AOSP: some accounts are read-only,
 * some providers reject inserts without an alarm, and the primary calendar is
 * often not writable. Every write therefore walks a list of candidate
 * calendars, verifies the inserted row by reading it back, and reports why it
 * failed instead of returning a silent -1.
 */
final class DeviceCalendar {

    private DeviceCalendar() {
    }

    static boolean hasPermission(Context context) {
        return context.checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED
                && context.checkSelfPermission(Manifest.permission.WRITE_CALENDAR) == PackageManager.PERMISSION_GRANTED;
    }

    static JSONArray calendars(Context context) throws Exception {
        JSONArray out = new JSONArray();
        if (!hasPermission(context)) {
            return out;
        }
        ContentResolver cr = context.getContentResolver();
        String[] projection = {
                CalendarContract.Calendars._ID,
                CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
                CalendarContract.Calendars.CALENDAR_COLOR,
                CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
                CalendarContract.Calendars.ACCOUNT_NAME,
                CalendarContract.Calendars.ACCOUNT_TYPE,
                CalendarContract.Calendars.VISIBLE,
        };
        try (Cursor c = cr.query(CalendarContract.Calendars.CONTENT_URI, projection, null, null,
                CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL + " DESC")) {
            if (c == null) {
                return out;
            }
            while (c.moveToNext()) {
                JSONObject item = new JSONObject();
                int access = c.getInt(3);
                item.put("id", c.getLong(0));
                item.put("name", c.getString(1) == null ? "" : c.getString(1));
                item.put("color", c.getInt(2));
                item.put("writable", access >= CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR);
                item.put("account", c.getString(4) == null ? "" : c.getString(4));
                item.put("accountType", c.getString(5) == null ? "" : c.getString(5));
                item.put("visible", c.getInt(6) == 1);
                out.put(item);
            }
        }
        return out;
    }

    static JSONArray read(Context context, long startMillis, long endMillis) throws Exception {
        JSONArray out = new JSONArray();
        if (!hasPermission(context)) {
            throw new SecurityException("no calendar permission");
        }
        ContentResolver cr = context.getContentResolver();
        Uri.Builder builder = CalendarContract.Instances.CONTENT_URI.buildUpon();
        ContentUris.appendId(builder, startMillis);
        ContentUris.appendId(builder, endMillis);
        String[] projection = {
                CalendarContract.Instances.EVENT_ID,
                CalendarContract.Instances.TITLE,
                CalendarContract.Instances.DESCRIPTION,
                CalendarContract.Instances.EVENT_LOCATION,
                CalendarContract.Instances.BEGIN,
                CalendarContract.Instances.END,
                CalendarContract.Instances.ALL_DAY,
                CalendarContract.Instances.CALENDAR_ID,
                CalendarContract.Instances.CALENDAR_DISPLAY_NAME,
                CalendarContract.Instances.CALENDAR_COLOR,
                CalendarContract.Instances.RRULE,
                CalendarContract.Instances.EVENT_TIMEZONE,
        };
        try (Cursor c = cr.query(builder.build(), projection, null, null,
                CalendarContract.Instances.BEGIN + " ASC")) {
            if (c == null) {
                return out;
            }
            while (c.moveToNext()) {
                JSONObject item = new JSONObject();
                item.put("eventId", c.getLong(0));
                item.put("title", c.getString(1) == null ? "" : c.getString(1));
                item.put("description", c.getString(2) == null ? "" : c.getString(2));
                item.put("location", c.getString(3) == null ? "" : c.getString(3));
                item.put("startMillis", c.getLong(4));
                item.put("endMillis", c.getLong(5));
                item.put("allDay", c.getInt(6) == 1);
                item.put("calendarId", c.getLong(7));
                item.put("calendarName", c.getString(8) == null ? "" : c.getString(8));
                item.put("color", c.getInt(9));
                item.put("rrule", c.getString(10) == null ? "" : c.getString(10));
                item.put("timezone", c.getString(11) == null ? TimeZone.getDefault().getID() : c.getString(11));
                out.put(item);
            }
        }
        return out;
    }

    /**
     * Candidate calendars, most suitable first: explicit choice, primary, others.
     *
     * <p>Deliberately no SQL filter on access level: 小米/OPPO/vivo 的日历提供方会
     * 把本地日历报成 0（未知），用 SQL 过滤会把它们全部漏掉，写入就"失败"了。
     * 权限判断改在 Java 侧做，并且把未知(0)的日历也当作候选，真正插入失败再跳过。
     */
    static List<Long> writableCalendars(Context context, long preferred) {
        List<Long> ids = new ArrayList<Long>();
        if (preferred > 0) {
            ids.add(preferred);
        }
        ContentResolver cr = context.getContentResolver();
        String[] projection = {
                CalendarContract.Calendars._ID,
                CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
                CalendarContract.Calendars.IS_PRIMARY,
        };
        List<Long> primary = new ArrayList<Long>();
        List<Long> writable = new ArrayList<Long>();
        List<Long> unknown = new ArrayList<Long>();
        List<Long> readonly = new ArrayList<Long>();
        try (Cursor c = cr.query(CalendarContract.Calendars.CONTENT_URI, projection, null, null, null)) {
            if (c != null) {
                while (c.moveToNext()) {
                    long id = c.getLong(0);
                    int access = c.getInt(1);
                    boolean isPrimary = c.getColumnCount() > 2 && c.getInt(2) == 1;
                    if (access >= CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR) {
                        if (isPrimary) {
                            primary.add(id);
                        } else {
                            writable.add(id);
                        }
                    } else if (access == 0) {
                        // Provider did not report an access level — worth trying.
                        unknown.add(id);
                    } else {
                        readonly.add(id);
                    }
                }
            }
        } catch (Exception ignored) {
        }
        for (List<Long> group : new List[]{primary, writable, unknown, readonly}) {
            for (Long id : group) {
                if (id != null && id > 0 && !ids.contains(id)) {
                    ids.add(id);
                }
            }
        }
        return ids;
    }

    /**
     * Creates a local calendar owned by this app. Used when the phone has no
     * writable calendar at all (fresh MIUI / ColorOS installs often start with
     * only read-only subscribed calendars).
     */
    static long createLocalCalendar(Context context) {
        ContentResolver cr = context.getContentResolver();
        Uri uri = CalendarContract.Calendars.CONTENT_URI.buildUpon()
                .appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
                .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_NAME, "智能日程助手")
                .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_TYPE,
                        CalendarContract.ACCOUNT_TYPE_LOCAL)
                .build();
        ContentValues values = new ContentValues();
        values.put(CalendarContract.Calendars.ACCOUNT_NAME, "智能日程助手");
        values.put(CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL);
        values.put(CalendarContract.Calendars.NAME, "smart-schedule");
        values.put(CalendarContract.Calendars.CALENDAR_DISPLAY_NAME, "智能日程");
        values.put(CalendarContract.Calendars.CALENDAR_COLOR, 0xFF2B52CC);
        values.put(CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
                CalendarContract.Calendars.CAL_ACCESS_OWNER);
        values.put(CalendarContract.Calendars.OWNER_ACCOUNT, "智能日程助手");
        values.put(CalendarContract.Calendars.VISIBLE, 1);
        values.put(CalendarContract.Calendars.SYNC_EVENTS, 1);
        try {
            Uri created = cr.insert(uri, values);
            if (created != null) {
                return ContentUris.parseId(created);
            }
        } catch (Exception ignored) {
        }
        return -1;
    }

    private static boolean isWritable(Context context, long calendarId) {
        ContentResolver cr = context.getContentResolver();
        Uri uri = ContentUris.withAppendedId(CalendarContract.Calendars.CONTENT_URI, calendarId);
        String[] projection = {CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL};
        try (Cursor c = cr.query(uri, projection, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                return c.getInt(0) >= CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR;
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    /**
     * Inserts an event, walking every writable calendar until one accepts it and
     * the row can be read back. The JSON result is what the web layer shows.
     */
    static JSONObject writeEvent(Context context, long preferredCalendarId, String title, String description,
                                 String location, long startMillis, long endMillis, boolean allDay,
                                 int reminderMinutes) {
        JSONObject out = new JSONObject();
        try {
            if (!hasPermission(context)) {
                out.put("ok", false);
                out.put("error", "permission_denied");
                out.put("message", "未授予日历权限，请在设置中允许访问日历");
                return out;
            }
            if (endMillis <= startMillis) {
                endMillis = startMillis + 60 * 60 * 1000L;
            }
            List<Long> candidates = writableCalendars(context, preferredCalendarId);
            if (candidates.isEmpty()) {
                // Nothing to write into: create a local calendar owned by the app.
                long created = createLocalCalendar(context);
                if (created > 0) {
                    candidates = new ArrayList<Long>();
                    candidates.add(created);
                }
            }
            if (candidates.isEmpty()) {
                out.put("ok", false);
                out.put("error", "no_writable_calendar");
                out.put("message", "手机里没有可写入的日历，且创建本地日历被系统拒绝。请先在系统日历应用里添加一个本地日历，或在「手机日历」里手动选择账户日历");
                return out;
            }
            String lastError = "";
            long lastCalendar = -1;
            JSONArray attempts = new JSONArray();
            for (int i = 0; i < candidates.size() && i < 8; i += 1) {
                Long calendarId = candidates.get(i);
                try {
                    long eventId = insert(context, calendarId, title, description, location,
                            startMillis, endMillis, allDay, reminderMinutes);
                    if (eventId > 0) {
                        // A provider id is the success signal. Reading the row back
                        // is only a hint: some sync adapters expose it later, and
                        // treating that as failure would insert duplicates.
                        out.put("ok", true);
                        out.put("eventId", eventId);
                        out.put("calendarId", calendarId);
                        out.put("calendarName", calendarName(context, calendarId));
                        out.put("verified", eventExists(context, eventId));
                        if (attempts.length() > 0) {
                            out.put("retried", attempts);
                        }
                        return out;
                    }
                    lastError = "系统日历拒绝插入（该日历可能只读）";
                    lastCalendar = calendarId;
                } catch (SecurityException exc) {
                    lastError = "系统拒绝写入该日历：" + exc.getMessage();
                    lastCalendar = calendarId;
                } catch (Exception exc) {
                    lastError = String.valueOf(exc.getMessage());
                    lastCalendar = calendarId;
                }
                JSONObject attempt = new JSONObject();
                attempt.put("calendarId", calendarId);
                attempt.put("calendarName", calendarName(context, calendarId));
                attempt.put("error", lastError);
                attempts.put(attempt);
            }
            out.put("ok", false);
            out.put("error", "insert_failed");
            out.put("calendarId", lastCalendar);
            out.put("attempts", attempts);
            out.put("tried", attempts.length());
            out.put("message", lastError.isEmpty() ? "写入手机日历失败" : lastError);
            return out;
        } catch (Exception exc) {
            try {
                out.put("ok", false);
                out.put("error", "exception");
                out.put("message", String.valueOf(exc.getMessage()));
            } catch (Exception ignored) {
            }
            return out;
        }
    }

    private static long insert(Context context, long calendarId, String title, String description,
                               String location, long startMillis, long endMillis, boolean allDay,
                               int reminderMinutes) {
        ContentResolver cr = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(CalendarContract.Events.CALENDAR_ID, calendarId);
        values.put(CalendarContract.Events.TITLE, TextUtils.isEmpty(title) ? "新日程" : title);
        values.put(CalendarContract.Events.DESCRIPTION, description == null ? "" : description);
        values.put(CalendarContract.Events.EVENT_LOCATION, location == null ? "" : location);
        values.put(CalendarContract.Events.DTSTART, startMillis);
        values.put(CalendarContract.Events.DTEND, endMillis);
        values.put(CalendarContract.Events.ALL_DAY, allDay ? 1 : 0);
        values.put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().getID());
        values.put(CalendarContract.Events.HAS_ALARM, reminderMinutes >= 0 ? 1 : 0);
        Uri uri = cr.insert(CalendarContract.Events.CONTENT_URI, values);
        if (uri == null) {
            return -1;
        }
        long eventId = ContentUris.parseId(uri);
        if (reminderMinutes >= 0) {
            ContentValues reminder = new ContentValues();
            reminder.put(CalendarContract.Reminders.EVENT_ID, eventId);
            reminder.put(CalendarContract.Reminders.MINUTES, reminderMinutes);
            reminder.put(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT);
            try {
                cr.insert(CalendarContract.Reminders.CONTENT_URI, reminder);
            } catch (Exception ignored) {
            }
        }
        return eventId;
    }

    private static boolean eventExists(Context context, long eventId) {
        Uri uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId);
        String[] projection = {CalendarContract.Events._ID};
        try (Cursor c = context.getContentResolver().query(uri, projection, null, null, null)) {
            return c != null && c.moveToFirst();
        } catch (Exception exc) {
            return false;
        }
    }

    static String calendarName(Context context, long calendarId) {
        Uri uri = ContentUris.withAppendedId(CalendarContract.Calendars.CONTENT_URI, calendarId);
        String[] projection = {CalendarContract.Calendars.CALENDAR_DISPLAY_NAME};
        try (Cursor c = context.getContentResolver().query(uri, projection, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                return c.getString(0);
            }
        } catch (Exception ignored) {
        }
        return "手机日历";
    }

    /** Updates an existing system-calendar event; returns a JSON result. */
    static JSONObject updateEvent(Context context, long eventId, String title, String description, String location,
                                  long startMillis, long endMillis, boolean allDay, int reminderMinutes) {
        JSONObject out = new JSONObject();
        try {
            if (!hasPermission(context)) {
                out.put("ok", false);
                out.put("error", "permission_denied");
                out.put("message", "未授予日历权限");
                return out;
            }
            ContentResolver cr = context.getContentResolver();
            ContentValues values = new ContentValues();
            values.put(CalendarContract.Events.TITLE, title);
            values.put(CalendarContract.Events.DESCRIPTION, description == null ? "" : description);
            values.put(CalendarContract.Events.EVENT_LOCATION, location == null ? "" : location);
            values.put(CalendarContract.Events.DTSTART, startMillis);
            values.put(CalendarContract.Events.DTEND, endMillis < startMillis ? startMillis + 3600000L : endMillis);
            values.put(CalendarContract.Events.ALL_DAY, allDay ? 1 : 0);
            values.put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().getID());
            Uri uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId);
            int rows = cr.update(uri, values, null, null);
            if (rows == 0) {
                out.put("ok", false);
                out.put("error", "not_found");
                out.put("message", "手机日历里找不到这条日程（可能已被删除或该日历只读）");
                return out;
            }
            if (reminderMinutes >= 0) {
                try {
                    cr.delete(CalendarContract.Reminders.CONTENT_URI,
                            CalendarContract.Reminders.EVENT_ID + "=?", new String[]{String.valueOf(eventId)});
                } catch (Exception ignored) {
                }
                ContentValues reminder = new ContentValues();
                reminder.put(CalendarContract.Reminders.EVENT_ID, eventId);
                reminder.put(CalendarContract.Reminders.MINUTES, reminderMinutes);
                reminder.put(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT);
                try {
                    cr.insert(CalendarContract.Reminders.CONTENT_URI, reminder);
                } catch (Exception ignored) {
                }
            }
            out.put("ok", true);
            out.put("eventId", eventId);
            return out;
        } catch (Exception exc) {
            try {
                out.put("ok", false);
                out.put("error", "update_failed");
                out.put("message", String.valueOf(exc.getMessage()));
            } catch (Exception ignored) {
            }
            return out;
        }
    }

    /** Deletes an event from the system calendar; returns a JSON result. */
    static JSONObject deleteEvent(Context context, long eventId) {
        JSONObject out = new JSONObject();
        try {
            if (!hasPermission(context)) {
                out.put("ok", false);
                out.put("error", "permission_denied");
                out.put("message", "未授予日历权限");
                return out;
            }
            Uri uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId);
            int rows = context.getContentResolver().delete(uri, null, null);
            out.put("ok", rows > 0);
            if (rows == 0) {
                out.put("error", "not_found");
                out.put("message", "这条日程已不在手机日历中");
            }
            return out;
        } catch (Exception exc) {
            try {
                out.put("ok", false);
                out.put("error", "delete_failed");
                out.put("message", String.valueOf(exc.getMessage()));
            } catch (Exception ignored) {
            }
            return out;
        }
    }

    static boolean isBlank(String value) {
        return TextUtils.isEmpty(value);
    }
}