package app.lifelog.reminderprobe;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;

public class ReminderService extends Service {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wakeLock;
    private String token = "";
    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String id = intent == null ? "" : intent.getStringExtra("id");
        Window old = Probe.read(this);
        if (old.accepts(id, "active") && id.equals(token)) { Probe.event(this, "duplicate_start_ignored", id); return START_NOT_STICKY; }
        Window w = old.activate(id, System.currentTimeMillis(), SystemClock.elapsedRealtime());
        if (w == old || !Probe.exact(this) || !Probe.allowed(this)) { stopSelf(startId); return START_NOT_STICKY; }
        token = id;
        try {
            Probe.channel(this);
            if (Build.VERSION.SDK_INT >= 34) startForeground(Probe.NOTIFICATION, Probe.notification(this, w, false), ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED);
            else startForeground(Probe.NOTIFICATION, Probe.notification(this, w, false));
            Probe.save(this, w);
            // Only during the visible 60 s interaction window. A timed partial
            // lock lets the elapsed-time deadline run while the display sleeps.
            wakeLock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LifeLogProbe:reminder-window");
            wakeLock.acquire(w.remaining(SystemClock.elapsedRealtime()) + 2000);
            handler.postDelayed(() -> Probe.finish(this, Probe.EXPIRE, token), w.remaining(SystemClock.elapsedRealtime()));
            Probe.alarm(this).setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, w.deadline, Probe.action(this, Probe.EXPIRE, token));
            Probe.event(this, "foreground_started", token);
        } catch (RuntimeException e) {
            Probe.save(this, new Window(w.id, "error", w.due, w.start, w.deadline));
            Probe.event(this, "service_error_" + e.getClass().getSimpleName(), token); stopSelf(startId);
        }
        return START_NOT_STICKY;
    }
    @Override public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        Probe.alarm(this).cancel(Probe.action(this, Probe.EXPIRE, token));
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        Window w = Probe.read(this);
        if (w.id.equals(token) && w.phase.equals("timed_out")) {
            stopForeground(STOP_FOREGROUND_DETACH);
            if (Probe.allowed(this)) Probe.manager(this).notify(Probe.NOTIFICATION, Probe.notification(this, w, true));
        } else stopForeground(STOP_FOREGROUND_REMOVE);
        Probe.event(this, "service_destroyed", token);
        super.onDestroy();
    }
    @Override public void onTimeout(int startId, int fgsType) { Probe.clear(this); }
}
