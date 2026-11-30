package com.smartschedule.assistant;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Re-arms pending reminders whenever Android forgets them: after a reboot, and
 * after the APK is replaced by an update (小米 / OPPO / vivo 都会在升级后清掉闹钟).
 */
public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (action == null) {
            return;
        }
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
                || "android.intent.action.QUICKBOOT_POWERON".equals(action)
                || "com.htc.intent.action.QUICKBOOT_POWERON".equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            ReminderReceiver.ensureChannel(context);
            ReminderReceiver.rearmAll(context);
        }
    }
}