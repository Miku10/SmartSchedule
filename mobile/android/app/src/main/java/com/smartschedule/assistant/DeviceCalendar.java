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

import java.util.TimeZone;

/**
 * Reads and writes the phone's own calendar provider, which is what "系统日历"
 * means on Android (the same store Google Calendar / 华为日历 / 小米日历 use).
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
                CalendarContract.Calendars.IS_PRIMARY,
        };
        try (Cursor c = cr.query(CalendarContract.Calendars.CONTENT_URI, projection, null, null, null)) {
            if (c == null) {
                return out;
            }
            while (c.moveToNext()) {
                JSONObject item = new JSONObject();
                item.put("id", c.getLong(0));
                item.put("name", c.getString(1));
                item.put("color", c.getInt(2));
                item.put("writable", c.getInt(3) >= CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR);
                item.put("account", c.getString(4) == null ? "" : c.getString(4));
                item.put("primary", c.getInt(5) == 1);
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

    static long write(Context context, String title, String description, String location,
                      long startMillis, long endMillis, boolean allDay, int reminderMinutes) {
        if (!hasPermission(context)) {
            throw new SecurityException("no calendar permission");
        }
        ContentResolver cr = context.getContentResolver();
        long calendarId = primaryWritableCalendar(context);
        if (calendarId <= 0) {
            return -1;
        }
        ContentValues values = new ContentValues();
        values.put(CalendarContract.Events.CALENDAR_ID, calendarId);
        values.put(CalendarContract.Events.TITLE, title);
        values.put(CalendarContract.Events.DESCRIPTION, description == null ? "" : description);
        values.put(CalendarContract.Events.EVENT_LOCATION, location == null ? "" : location);
        values.put(CalendarContract.Events.DTSTART, startMillis);
        values.put(CalendarContract.Events.DTEND, endMillis);
        values.put(CalendarContract.Events.ALL_DAY, allDay ? 1 : 0);
        values.put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().getID());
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

    /** Updates an existing system-calendar event. Returns true on success. */
    static boolean update(Context context, long eventId, String title, String description, String location,
                          long startMillis, long endMillis, boolean allDay, int reminderMinutes) {
        if (!hasPermission(context)) {
            throw new SecurityException("no calendar permission");
        }
        ContentResolver cr = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(CalendarContract.Events.TITLE, title);
        values.put(CalendarContract.Events.DESCRIPTION, description == null ? "" : description);
        values.put(CalendarContract.Events.EVENT_LOCATION, location == null ? "" : location);
        values.put(CalendarContract.Events.DTSTART, startMillis);
        values.put(CalendarContract.Events.DTEND, endMillis);
        values.put(CalendarContract.Events.ALL_DAY, allDay ? 1 : 0);
        values.put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().getID());
        Uri uri = Uri.withAppendedPath(CalendarContract.Events.CONTENT_URI, String.valueOf(eventId));
        int rows = cr.update(uri, values, null);
        if (rows == 0) {
            return false;
        }
        if (reminderMinutes >= 0) {
            // clear old reminders then add one
            ContentValues clear = new ContentValues();
            clear.putNull(CalendarContract.Reminders.MINUTES);
            cr.update(
                    Uri.withAppendedPath(CalendarContract.Reminders.CONTENT_URI, String.valueOf(eventId)),
                    clear, null, null);
            ContentValues reminder = new ContentValues();
            reminder.put(CalendarContract.Reminders.EVENT_ID, eventId);
            reminder.put(CalendarContract.Reminders.MINUTES, reminderMinutes);
            reminder.put(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT);
            try {
                cr.insert(CalendarContract.Reminders.CONTENT_URI, reminder);
            } catch (Exception ignored) {
            }
        }
        return true;
    }

    /** Deletes an event from the system calendar. Returns true on success. */
    static boolean delete(Context context, long eventId) {
        if (!hasPermission(context)) {
            throw new SecurityException("no calendar permission");
        }
        ContentResolver cr = context.getContentResolver();
        Uri uri = Uri.withAppendedPath(CalendarContract.Events.CONTENT_URI, String.valueOf(eventId));
        int rows = cr.delete(uri, null, null);
        return rows > 0;
    }

    private static long primaryWritableCalendar(Context context) {
        ContentResolver cr = context.getContentResolver();
        String[] projection = {
                CalendarContract.Calendars._ID,
                CalendarContract.Calendars.IS_PRIMARY,
                CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
        };
        String selection = CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL + ">=?";
        String[] args = {String.valueOf(CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR)};
        String order = CalendarContract.Calendars.IS_PRIMARY + " DESC";
        try (Cursor c = cr.query(CalendarContract.Calendars.CONTENT_URI, projection, selection, args, order)) {
            if (c != null && c.moveToFirst()) {
                return c.getLong(0);
            }
        } catch (Exception ignored) {
        }
        return -1;
    }

    static boolean isBlank(String value) {
        return TextUtils.isEmpty(value);
    }
}
