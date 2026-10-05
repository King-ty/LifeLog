package app.lifelog.reminderprobe;

import android.content.*;

/** Debug APK only; caller must hold the signature-level DUMP permission. */
public class ControlReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        try {
            String command = i.getStringExtra("command");
            if ("schedule".equals(command)) Probe.schedule(c, i.getLongExtra("delay", 15_000));
            else if ("clear".equals(command)) Probe.clear(c);
            else if ("done".equals(command) || "snooze".equals(command)) {
                Probe.event(c, "host_pending_intent_" + command, Probe.read(c).id);
                Probe.action(c, command, Probe.read(c).id).send();
            } else throw new IllegalArgumentException("unknown_command");
            setResultCode(1); setResultData("ok");
        } catch (Exception e) { Probe.event(c, "control_error_" + e.getClass().getSimpleName(), ""); setResultCode(0); setResultData(e.getClass().getSimpleName()); }
    }
}
