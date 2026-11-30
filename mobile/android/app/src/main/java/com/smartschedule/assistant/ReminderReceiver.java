package com.smartschedule.assistant;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.PowerManager;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Local reminder delivery. The web app calls the JS bridge to schedule an exact
 * alarm; this receiver posts the notification even when the app is closed.
 *
 * <p>Alarms do not survive a reboot and Chinese ROMs clear them when the app is
 * force-stopped, so every pending reminder is also mirrored into
 * SharedPreferences and re-armed on boot, on app start and after an update.
 */
public class ReminderReceiver extends BroadcastReceiver {

    public static final String CHANNEL_ID = "smart_schedule_reminders";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_BODY = "body";
    public static final String EXTRA_ID = "id";

    private static final String PREFS = "smart_schedule_prefs";
    private static final String KEY_LIST = "pending_reminders";

    @Override
    public void onReceive(Context context, Intent intent) {
        String title = intent.getStringExtra(EXTRA_TITLE);
        String body = intent.getStringExtra(EXTRA_BODY);
        int id = intent.getIntExtra(EXTRA_ID, (int) (System.currentTimeMillis() % 100000));
        if (title == null || title.isEmpty()) {
            title = "日程提醒";
        }
        show(context, id, title, body);
        forget(context, id);
    }

    static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "日程提醒", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("日程与待办的本地提醒");
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[]{0, 260, 160, 260});
        channel.enableLights(true);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setBypassDnd(false);
        channel.setShowBadge(true);
        try {
            android.media.AudioAttributes audio = new android.media.AudioAttributes.Builder()
                    .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
            channel.setSound(android.provider.Settings.System.DEFAULT_NOTIFICATION_URI, audio);
        } catch (Exception ignored) {
        }
        nm.createNotificationChannel(channel);
    }

    /** Channel importance: 0 = user turned the channel off, 4 = high (heads-up). */
    static int channelImportance(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return 4;
        }
        try {
            NotificationManager nm = context.getSystemService(NotificationManager.class);
            if (nm == null) {
                return 0;
            }
            NotificationChannel channel = nm.getNotificationChannel(CHANNEL_ID);
            if (channel == null) {
                return 0;
            }
            return channel.getImportance();
        } catch (Exception exc) {
            return 0;
        }
    }

    static void show(Context context, int id, String title, String body) {
        ensureChannel(context);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) {
            return;
        }
        Intent open = new Intent(context, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pi = PendingIntent.getActivity(context, id, open, flags);

        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder = new Notification.Builder(context, CHANNEL_ID);
        } else {
            builder = new Notification.Builder(context);
            builder.setPriority(Notification.PRIORITY_HIGH);
        }
        builder.setContentTitle(title)
                .setContentText(body == null ? "" : body)
                .setSmallIcon(android.R.drawable.ic_popup_reminder)
                .setAutoCancel(true)
                .setContentIntent(pi)
                .setWhen(System.currentTimeMillis())
                .setCategory(Notification.CATEGORY_REMINDER)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setDefaults(Notification.DEFAULT_ALL)
                .setStyle(new Notification.BigTextStyle().bigText(body == null ? "" : body));

        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        boolean interactive = pm != null && pm.isInteractive();
        if (!interactive) {
            builder.setDefaults(Notification.DEFAULT_ALL);
        }
        // Heads-up needs a high-importance channel; when the user lowered it we
        // still post, but the UI warns them.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setPriority(Notification.PRIORITY_MAX);
        }

        try {
            nm.notify(id, builder.build());
        } catch (SecurityException ignored) {
            // POST_NOTIFICATIONS denied on Android 13+: nothing we can do here,
            // the UI reports the missing permission.
        }
    }

    /** Schedules one reminder and remembers it so it can be re-armed later. */
    static boolean schedule(Context context, long triggerAtMillis, String title, String body, int id) {
        boolean ok = arm(context, triggerAtMillis, title, body, id);
        if (ok) {
            remember(context, id, triggerAtMillis, title, body);
        }
        return ok;
    }

    private static boolean arm(Context context, long triggerAtMillis, String title, String body, int id) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) {
            return false;
        }
        Intent intent = new Intent(context, ReminderReceiver.class);
        intent.putExtra(EXTRA_TITLE, title);
        intent.putExtra(EXTRA_BODY, body);
        intent.putExtra(EXTRA_ID, id);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pi = PendingIntent.getBroadcast(context, id, intent, flags);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pi);
            } else {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pi);
            }
            return true;
        } catch (SecurityException exc) {
            try {
                am.set(AlarmManager.RTC_WAKEUP, triggerAtMillis, pi);
                return true;
            } catch (Exception ignored) {
                return false;
            }
        } catch (Exception exc) {
            return false;
        }
    }

    static void cancel(Context context, int id) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            Intent intent = new Intent(context, ReminderReceiver.class);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pi = PendingIntent.getBroadcast(context, id, intent, flags);
            am.cancel(pi);
            pi.cancel();
        }
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.cancel(id);
        }
        forget(context, id);
    }

    /** Re-arms every stored reminder that is still in the future. */
    static int rearmAll(Context context) {
        ensureChannel(context);
        long now = System.currentTimeMillis();
        int armed = 0;
        JSONArray list = list(context);
        JSONArray keep = new JSONArray();
        for (int i = 0; i < list.length(); i += 1) {
            JSONObject item = list.optJSONObject(i);
            if (item == null) {
                continue;
            }
            long at = item.optLong("at", 0);
            if (at <= now + 1000) {
                continue;
            }
            String title = item.optString("title", "日程提醒");
            String body = item.optString("body", "");
            int id = item.optInt("id", 0);
            if (arm(context, at, title, body, id)) {
                armed += 1;
                keep.put(item);
            }
        }
        save(context, keep);
        return armed;
    }

    /* ------------------------------ storage ------------------------------ */

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static synchronized JSONArray list(Context context) {
        try {
            return new JSONArray(prefs(context).getString(KEY_LIST, "[]"));
        } catch (Exception exc) {
            return new JSONArray();
        }
    }

    private static void save(Context context, JSONArray items) {
        prefs(context).edit().putString(KEY_LIST, items.toString()).apply();
    }

    private static synchronized void remember(Context context, int id, long at, String title, String body) {
        JSONArray existing = list(context);
        JSONArray out = new JSONArray();
        for (int i = 0; i < existing.length(); i += 1) {
            JSONObject item = existing.optJSONObject(i);
            if (item != null && item.optInt("id", 0) != id) {
                out.put(item);
            }
        }
        try {
            JSONObject item = new JSONObject();
            item.put("id", id);
            item.put("at", at);
            item.put("title", title == null ? "" : title);
            item.put("body", body == null ? "" : body);
            out.put(item);
        } catch (Exception ignored) {
        }
        save(context, out);
    }

    private static synchronized void forget(Context context, int id) {
        JSONArray existing = list(context);
        JSONArray out = new JSONArray();
        for (int i = 0; i < existing.length(); i += 1) {
            JSONObject item = existing.optJSONObject(i);
            if (item != null && item.optInt("id", 0) != id) {
                out.put(item);
            }
        }
        save(context, out);
    }

    static int pendingCount(Context context) {
        return list(context).length();
    }

    /** Can this device actually deliver an exact reminder right now? */
    static boolean canScheduleExact(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return true;
        }
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        return am == null || am.canScheduleExactAlarms();
    }

    static boolean notificationsEnabled(Context context) {
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            return nm != null && nm.areNotificationsEnabled();
        } catch (Exception exc) {
            return true;
        }
    }
}