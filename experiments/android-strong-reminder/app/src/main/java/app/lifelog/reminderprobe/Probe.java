package app.lifelog.reminderprobe;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.util.Log;
import org.json.JSONObject;
import java.io.*;
import java.util.UUID;

final class Probe {
    static final String CHANNEL = "strong-probe", DUE = "due", EXPIRE = "expire", DONE = "done", SNOOZE = "snooze";
    static final int NOTIFICATION = 71;
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("probe", Context.MODE_PRIVATE); }
    static Window read(Context c) {
        SharedPreferences p = prefs(c);
        return new Window(p.getString("id", ""), p.getString("phase", "idle"), p.getLong("due", 0), p.getLong("start", 0), p.getLong("deadline", 0));
    }
    static void save(Context c, Window w) {
        if (!prefs(c).edit().putString("id", w.id).putString("phase", w.phase).putLong("due", w.due)
            .putLong("start", w.start).putLong("deadline", w.deadline).commit()) throw new IllegalStateException("state_write_failed");
    }
    static synchronized void event(Context c, String name, String id) {
        try {
            JSONObject o = new JSONObject().put("event", name).put("id", id).put("wall", System.currentTimeMillis())
                .put("elapsed", SystemClock.elapsedRealtime()).put("pid", android.os.Process.myPid());
            File file = new File(c.getFilesDir(), "events.jsonl");
            if (file.length() > 64 * 1024) { try (FileOutputStream f = new FileOutputStream(file)) { f.write(new byte[0]); } }
            try (FileOutputStream f = new FileOutputStream(file, true)) { f.write((o + "\n").getBytes(java.nio.charset.StandardCharsets.UTF_8)); }
            Window w = read(c);
            JSONObject state = new JSONObject().put("id", w.id).put("phase", w.phase).put("due", w.due)
                .put("start", w.start).put("deadline", w.deadline).put("exact", exact(c)).put("notifications", allowed(c));
            android.util.AtomicFile snapshot = new android.util.AtomicFile(new File(c.getFilesDir(), "state.json"));
            FileOutputStream stream = snapshot.startWrite();
            try { stream.write(state.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8)); snapshot.finishWrite(stream); }
            catch (Exception e) { snapshot.failWrite(stream); throw e; }
            Log.i("LifeLogReminderProbe", o.toString());
        } catch (Exception e) { Log.e("LifeLogReminderProbe", "diagnostic_write_failed"); }
    }
    static NotificationManager manager(Context c) { return c.getSystemService(NotificationManager.class); }
    static AlarmManager alarm(Context c) { return c.getSystemService(AlarmManager.class); }
    static void channel(Context c) {
        NotificationChannel ch = new NotificationChannel(CHANNEL, c.getString(R.string.app_name), NotificationManager.IMPORTANCE_HIGH);
        // Visual prototype: no looping audio, vibration, full-screen intent or screen wake.
        ch.setSound(null, null); ch.enableVibration(false); manager(c).createNotificationChannel(ch);
    }
    static boolean exact(Context c) { return Build.VERSION.SDK_INT < 31 || alarm(c).canScheduleExactAlarms(); }
    static boolean allowed(Context c) {
        NotificationChannel ch = manager(c).getNotificationChannel(CHANNEL);
        return manager(c).areNotificationsEnabled() && (ch == null || ch.getImportance() != 0);
    }
    static PendingIntent action(Context c, String action, String id) {
        Intent i = new Intent(c, ProbeReceiver.class).setAction(action).setData(Uri.parse("lifelog-probe:///" + action + "/" + id)).putExtra("id", id);
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    static PendingIntent open(Context c) {
        return PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    static void cancelAlarms(Context c, String id) {
        if (id.isEmpty()) return;
        alarm(c).cancel(action(c, DUE, id)); alarm(c).cancel(action(c, EXPIRE, id));
    }
    static void schedule(Context c, long delay) {
        if (delay < 3000 || delay > 60_000) throw new IllegalArgumentException("delay_out_of_range");
        if (!exact(c) || !allowed(c)) throw new IllegalStateException("permission_required");
        Window old = read(c);
        if (old.phase.equals("waiting") || old.phase.equals("active")) throw new IllegalStateException("test_already_pending");
        scheduleNew(c, delay);
    }
    private static void scheduleNew(Context c, long delay) {
        Window next = Window.waiting(UUID.randomUUID().toString(), System.currentTimeMillis() + delay);
        save(c, next);
        try { alarm(c).setAlarmClock(new AlarmManager.AlarmClockInfo(next.due, open(c)), action(c, DUE, next.id)); }
        catch (RuntimeException e) { save(c, new Window(next.id, "error", next.due, 0, 0)); throw e; }
        event(c, "scheduled", next.id);
    }
    static void finish(Context c, String action, String id) {
        Window w = read(c);
        if (!w.accepts(id, "active")) { event(c, "stale_action_ignored", id); return; }
        if (action.equals(EXPIRE) && w.remaining(SystemClock.elapsedRealtime()) > 0) return;
        if (action.equals(SNOOZE) && (!exact(c) || !allowed(c))) { event(c, "snooze_permission_denied", id); return; }
        String result = action.equals(EXPIRE) ? "timed_out" : action.equals(SNOOZE) ? "snoozed" : "done";
        save(c, w.finish(id, result)); cancelAlarms(c, id); event(c, result, id);
        c.stopService(new Intent(c, ReminderService.class));
        if (!action.equals(EXPIRE)) manager(c).cancel(NOTIFICATION);
        if (action.equals(SNOOZE)) scheduleNew(c, 60_000);
    }
    static void clear(Context c) {
        Window w = read(c);
        save(c, new Window(w.id, "cancelled", w.due, w.start, w.deadline)); cancelAlarms(c, w.id);
        c.stopService(new Intent(c, ReminderService.class)); manager(c).cancel(NOTIFICATION); event(c, "cleared", w.id);
    }
    static Notification notification(Context c, Window w, boolean expired) {
        Notification.Builder b = new Notification.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_probe)
            .setContentTitle(c.getString(R.string.title)).setContentText(c.getString(expired ? R.string.missed : R.string.body))
            .setContentIntent(open(c)).setVisibility(Notification.VISIBILITY_PRIVATE).setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_REMINDER).setOngoing(!expired).setAutoCancel(expired);
        if (!expired) b.setWhen(System.currentTimeMillis() + w.remaining(SystemClock.elapsedRealtime()))
            .setUsesChronometer(true).setChronometerCountDown(true)
            .addAction(new Notification.Action.Builder(null, c.getString(R.string.done), action(c, DONE, w.id)).build())
            .addAction(new Notification.Action.Builder(null, c.getString(R.string.snooze), action(c, SNOOZE, w.id)).build());
        if (!expired && Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.build();
    }
}
