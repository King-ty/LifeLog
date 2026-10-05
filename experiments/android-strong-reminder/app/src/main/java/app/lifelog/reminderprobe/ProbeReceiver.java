package app.lifelog.reminderprobe;

import android.content.*;
import android.os.SystemClock;

public class ProbeReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        String id = i.getStringExtra("id");
        try {
            if (Probe.DUE.equals(i.getAction())) {
                Window w = Probe.read(c);
                if (!w.accepts(id, "waiting") || System.currentTimeMillis() < w.due) { Probe.event(c, "stale_alarm_ignored", id); return; }
                Probe.event(c, "alarm_received", id);
                c.startForegroundService(new Intent(c, ReminderService.class).putExtra("id", id));
            } else if (Probe.DONE.equals(i.getAction()) || Probe.SNOOZE.equals(i.getAction()) || Probe.EXPIRE.equals(i.getAction())) {
                Probe.finish(c, i.getAction(), id);
            }
        } catch (RuntimeException e) { Probe.event(c, "receiver_error_" + e.getClass().getSimpleName(), id); }
    }
}
