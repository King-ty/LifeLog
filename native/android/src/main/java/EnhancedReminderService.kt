package app.timeflow.mobilehost

import android.app.*
import android.content.*
import android.content.pm.ServiceInfo
import android.os.*

/** One bounded foreground window shared by all currently due reminders. No
 * worker, polling, restart or wake lock exists between reminder windows. */
class EnhancedReminderService : Service() {
    companion object {
        const val NOTIFICATION = 174102
        const val EXPIRE = "app.timeflow.ENHANCED_EXPIRE"
        @Volatile private var running = false
        fun refresh(context: Context) {
            if (running) try { context.startService(Intent(context, EnhancedReminderService::class.java)) }
            catch (e: Exception) { ReminderCenter(context).recordFailure("enhanced_refresh", e) }
        }
        private fun expiry(context: Context) = PendingIntent.getBroadcast(context, 0,
            Intent(context, ReminderReceiver::class.java).setAction(EXPIRE),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    private val handler = Handler(Looper.getMainLooper())
    private var latestStartId = 0
    private var wakeLock: PowerManager.WakeLock? = null
    private lateinit var center: ReminderCenter
    private val refreshWindow = Runnable { updateWindow() }
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onCreate() { super.onCreate(); center = ReminderCenter(this); running = true }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        latestStartId = startId
        updateWindow()
        return START_NOT_STICKY
    }
    private fun updateWindow() {
        try {
            center.finishStrong()
            val active = center.strongItems()
            if (active.isEmpty()) { stopSelf(latestStartId); return }
            val summary = center.summary(active.size)
            if (Build.VERSION.SDK_INT >= 34) startForeground(NOTIFICATION, summary, ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED)
            else startForeground(NOTIFICATION, summary)
            val now = SystemClock.elapsedRealtime()
            val remaining = (active.values.maxOrNull()!! - now).coerceIn(1, ReminderCenter.WINDOW_MS)
            val next = active.values.minOrNull()!!
            if (wakeLock?.isHeld == true) wakeLock?.release()
            wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LifeLog:enhanced-reminder").also {
                it.acquire(remaining + 2000)
            }
            handler.removeCallbacks(refreshWindow)
            handler.postDelayed(refreshWindow, (next - now).coerceAtLeast(1))
            getSystemService(AlarmManager::class.java).setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, next, expiry(this))
            center.presentStrong()
        } catch (e: Exception) {
            center.recordFailure("enhanced_service", e)
            stopSelf(latestStartId)
        }
    }
    override fun onDestroy() {
        running = false
        handler.removeCallbacksAndMessages(null)
        getSystemService(AlarmManager::class.java).cancel(expiry(this))
        if (wakeLock?.isHeld == true) wakeLock?.release()
        try { center.finishStrong(all = true) }
        catch (e: Exception) { center.recordFailure("enhanced_finish", e) }
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }
    override fun onTimeout(startId: Int, fgsType: Int) { stopSelf() }
}
