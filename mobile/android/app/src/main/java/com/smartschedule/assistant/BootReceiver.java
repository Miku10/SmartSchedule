package com.smartschedule.assistant;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Re-arms pending reminders after a reboot; Android drops all alarms on reboot.
 * The web app persists the reminder list in its own storage, so this receiver
 * simply opens the shell once so the page can re-register alarms.
 */
public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            return;
        }
        ReminderReceiver.ensureChannel(context);
    }
}
