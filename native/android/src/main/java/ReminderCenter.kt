package app.timeflow.mobilehost

import android.Manifest
import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.UserManager
import android.os.SystemClock
import java.util.UUID
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest

class ReminderCenter(
    private val context: Context,
    private val channelId: String = CHANNEL,
    private val unlocked: () -> Boolean = {
        Build.VERSION.SDK_INT < 24 || context.getSystemService(UserManager::class.java).isUserUnlocked
    }
) {
    companion object {
        private val lock = Any()
        private val scheduled = mutableMapOf<String, String>()
        const val CHANNEL = "timeflow-reminders"
        const val GROUP = "lifelog-reminders"
        const val ACTION = "app.timeflow.REMINDER_ACTION"
        const val WINDOW_MS = 60_000L
        private val session = UUID.randomUUID().toString()
        fun reminderId(item: JSONObject): String = "timeflow." + MessageDigest.getInstance("SHA-256")
            .digest((item.getString("key") + ":" + item.getLong("due")).toByteArray())
            .joinToString("") { "%02x".format(it) }
    }
    private val alarm = context.getSystemService(AlarmManager::class.java)
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val deviceDirectory = (if (Build.VERSION.SDK_INT >= 24) context.createDeviceProtectedStorageContext() else context).noBackupFilesDir
    private val store = ReminderStore(deviceDirectory, {
        // Application/receiver contexts keep the default CE storage. This lambda is
        // evaluated only after UserManager reports that credential storage is open.
        context.noBackupFilesDir
    }, unlocked)
    private val diagnostics = ReminderDiagnostics(deviceDirectory)
    fun notificationAllowed() = manager.areNotificationsEnabled() &&
        (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
        manager.getNotificationChannel(channelId)?.importance != NotificationManager.IMPORTANCE_NONE
    fun exactAllowed() = Build.VERSION.SDK_INT < 31 || alarm.canScheduleExactAlarms()
    fun status() = JSONObject().put("supported", true).put("authorized", notificationAllowed() && exactAllowed()).put("exactAllowed", exactAllowed())
    fun enhanced(): Boolean = synchronized(lock) { store.load().optBoolean("enhanced") }
    fun setEnhanced(value: Boolean): Boolean = synchronized(lock) {
        check(unlocked())
        store.saveIndex(store.load().put("enhanced", value))
        if (!value) finishStrong(all = true)
        EnhancedReminderService.refresh(context)
        value
    }
    fun mode(): String = synchronized(lock) { store.load().getString("mode") }
    fun setMode(value: String): String = synchronized(lock) {
        require(value in listOf("standard", "precise"))
        check(unlocked())
        val root = store.load().put("mode", value)
        store.saveIndex(root)
        diagnostics.record("mode", value)
        restore("mode")
        value
    }
    fun diagnosticReport(): JSONObject = synchronized(lock) {
        val channel = manager.getNotificationChannel(channelId)
        // Read-only, public API metadata. Channel HIGH is not proof of a banner:
        // vendor app-level policy and system presentation controls can still limit it.
        val presentation = JSONObject()
            .put("appImportance", manager.importance)
            .put("channelImportance", channel?.importance ?: JSONObject.NULL)
            .put("channelHasSound", channel?.let { it.sound != null } ?: JSONObject.NULL)
            .put("channelVibrates", channel?.shouldVibrate() ?: JSONObject.NULL)
            .put("interruptionFilter", manager.currentInterruptionFilter)
            .put("activeReminderCount", manager.activeNotifications.count { it.notification.channelId == channelId })
            .put("bannerAllowed", JSONObject.NULL) // No cross-vendor public API for this setting.
        JSONObject().put("schema", 1).put("mode", mode()).put("enhanced", enhanced()).put("unlocked", unlocked())
            .put("notificationAllowed", notificationAllowed()).put("exactAllowed", exactAllowed())
            .put("presentation", presentation)
            .put("events", diagnostics.read())
    }
    fun recordFailure(source: String, error: Exception) = synchronized(lock) {
        diagnostics.record("failure", source, error = error)
    }
    private fun channel() { manager.createNotificationChannel(NotificationChannel(channelId, "LifeLog", NotificationManager.IMPORTANCE_HIGH)) }
    private fun pending(id: String) = PendingIntent.getBroadcast(context, 0,
        Intent(context, ReminderReceiver::class.java).setAction("app.timeflow.REMIND").setData(Uri.parse("timeflow-reminder:///$id")),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    private fun open(id: String, complete: Boolean = false): PendingIntent {
        // Before first unlock, PackageManager hides our CE-backed launcher. The
        // explicit target may still be stored in a PendingIntent; Android gates
        // starting that activity on unlock when the user taps the notification.
        val intent = context.packageManager.getLaunchIntentForPackage(context.packageName)
            ?: Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                .setPackage(context.packageName)
                .setComponent(ComponentName(context.packageName, "${context.packageName}.MainActivity"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        intent.putExtra("timeflow-open-reminders", true).setData(Uri.parse("timeflow-reminder:///$id/${if (complete) "complete" else "open"}"))
        if (complete) intent.putExtra("timeflow-complete-reminder", id)
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    private fun schedule(id: String, due: Long, mode: String, force: Boolean = false) {
        if (!force && scheduled[id] == mode) return
        if (mode == "precise") alarm.setAlarmClock(AlarmManager.AlarmClockInfo(due, open(id)), pending(id))
        else alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, due, pending(id))
        scheduled[id] = mode
        diagnostics.record("scheduled", mode, id, due)
    }
    fun reconcile(payload: JSONObject): JSONObject = synchronized(lock) {
        check(unlocked())
        val desired = payload.getJSONArray("items"); val retained = payload.getJSONArray("retain")
        require(desired.length() <= 60 && retained.length() <= 10000)
        val previous = store.load(); val oldItems = previous.getJSONObject("items")
        // The renderer must durably consume native actions before reconciling an
        // older receipt snapshot. A concurrent notification tap cannot be undone.
        if ((previous.optJSONArray("actions")?.length() ?: 0) > 0)
            return@synchronized status().put("pendingActions", true)
        val workspaceId = payload.optString("workspaceId")
        val details = store.details(previous)
        val full = JSONObject(); val accepted = JSONArray(); val now = System.currentTimeMillis()
        val seen = HashSet<String>()
        for (i in 0 until desired.length()) {
            val item = desired.getJSONObject(i)
            require(item.getString("key").isNotEmpty() && seen.add(item.getString("key")) && item.getLong("due") > 0)
            if (item.getLong("due") > now) {
                val id = reminderId(item)
                val next = JSONObject(item.toString()).put("workspaceId", workspaceId)
                val old = oldItems.optJSONObject(id)
                next.put("delivered", old?.optBoolean("delivered") ?: false)
                if (old != null) for (field in listOf("snoozedUntil", "dismissed", "strongUntil", "strongSession"))
                    if (old.has(field)) next.put(field, old.get(field))
                full.put(id, next)
            }
        }
        for (i in 0 until retained.length()) {
            val item = retained.getJSONObject(i); val id = reminderId(item)
            if (oldItems.has(id)) {
                val value = JSONObject(details.getJSONObject(id).toString())
                val old = oldItems.getJSONObject(id)
                old.keys().forEach { value.put(it, old.get(it)) }
                full.put(id, value)
            }
        }
        val allowed = notificationAllowed() && exactAllowed()
        val next = store.replace(previous, if (allowed) full else JSONObject())
        val nextItems = next.getJSONObject("items")
        oldItems.keys().forEach { id ->
            if (!nextItems.has(id)) {
                alarm.cancel(pending(id)); scheduled.remove(id); manager.cancel(id, 1)
                diagnostics.record("cancelled", "reconcile", id)
            }
        }
        var failed = false
        nextItems.keys().forEach { id ->
            val item = nextItems.getJSONObject(id)
            if (item.getLong("due") > now) {
                try {
                    if (!item.optBoolean("delivered")) schedule(id, item.getLong("due"), next.getString("mode"))
                    accepted.put(full.getJSONObject(id).getString("key"))
                } catch (e: Exception) { failed = true; diagnostics.record("failure", "schedule", id, item.getLong("due"), e) }
            }
        }
        EnhancedReminderService.refresh(context)
        status().put("accepted", accepted).also { if (failed) it.put("error", "notification.unavailable") }
    }
    private fun actionIntent(id: String, kind: String): PendingIntent = PendingIntent.getBroadcast(context, 0,
        Intent(context, ReminderReceiver::class.java).setAction(ACTION)
            .setData(Uri.parse("timeflow-action:///$id/$kind")).putExtra("id", id).putExtra("kind", kind),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    private fun show(id: String, title: String, body: String, onlyAlertOnce: Boolean = true,
                     detail: JSONObject? = null, deadline: Long = 0) {
        check(notificationAllowed()); channel()
        val builder = NotificationCompat.Builder(context, channelId).setSmallIcon(R.drawable.ic_timeflow_notification)
            .setContentTitle(title).setContentText(body).setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(open(id)).setAutoCancel(true).setOnlyAlertOnce(onlyAlertOnce)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        if (detail != null && detail.optString("workspaceId").isNotEmpty()) {
            builder.addAction(0, context.getString(R.string.reminder_ack), actionIntent(id, "dismiss"))
                .addAction(0, context.getString(R.string.reminder_snooze), actionIntent(id, "snooze"))
                .setDeleteIntent(actionIntent(id, "dismiss"))
            if (detail.optString("taskId").isNotEmpty())
                builder.addAction(0, context.getString(R.string.reminder_complete), open(id, true))
        }
        // The service timeout is internal, not a countdown for the user’s event.
        if (deadline > 0) builder.setGroup(GROUP)
        manager.notify(id, 1, builder.build())
    }
    private fun present(id: String, root: JSONObject, deadline: Long = 0) {
        var detail: JSONObject? = null
        if (unlocked()) try { detail = store.details(root).optJSONObject(id) }
        catch (e: Exception) { diagnostics.record("failure", "payload", id, error = e) }
        show(id, detail?.optString("title") ?: context.getString(R.string.reminder_locked_title),
            detail?.optString("body") ?: context.getString(R.string.reminder_locked_body), detail = detail, deadline = deadline)
    }
    fun summary(count: Int): Notification {
        channel()
        return NotificationCompat.Builder(context, channelId).setSmallIcon(R.drawable.ic_timeflow_notification)
            .setContentTitle(context.getString(R.string.reminder_enhanced_title))
            .setContentText(context.resources.getQuantityString(R.plurals.reminder_enhanced_body, count, count))
            .setContentIntent(open("summary")).setGroup(GROUP).setGroupSummary(true)
            .setSilent(true).setOngoing(true).setOnlyAlertOnce(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).build()
    }
    /** A durable outbox in the same atomic DE index as the delivery state. Only
     * opaque reminder IDs/action times are stored before unlock; text stays CE. */
    fun act(id: String, kind: String): Boolean = synchronized(lock) {
        require(kind in listOf("dismiss", "snooze", "complete"))
        if (!unlocked()) return@synchronized false
        val root = store.load(); val item = root.getJSONObject("items").optJSONObject(id) ?: return@synchronized false
        if (!item.optBoolean("delivered") || item.optBoolean("dismissed")) return@synchronized false
        val detail = store.details(root).optJSONObject(id) ?: return@synchronized false
        if (detail.optString("workspaceId").isEmpty() || (kind == "complete" && detail.optString("taskId").isEmpty())) return@synchronized false
        if (kind == "snooze" && (!notificationAllowed() || !exactAllowed())) return@synchronized false
        val events = root.optJSONArray("actions") ?: JSONArray()
        check(events.length() < 10000)
        val event = JSONObject().put("id", UUID.randomUUID().toString()).put("reminderId", id)
            .put("kind", kind).put("at", System.currentTimeMillis()).put("due", item.getLong("due"))
        if (kind == "snooze") {
            val due = System.currentTimeMillis() + 10 * 60_000
            event.put("snoozedUntil", due); item.put("snoozedUntil", due).put("delivered", false)
        } else item.put("dismissed", true)
        item.remove("strongUntil"); item.remove("strongSession")
        events.put(event); root.put("actions", events); store.saveIndex(root)
        alarm.cancel(pending(id)); scheduled.remove(id); manager.cancel(id, 1)
        EnhancedReminderService.refresh(context)
        if (kind == "snooze") {
            schedule(id, item.getLong("snoozedUntil"), root.getString("mode"), true)
            event.put("scheduled", true); store.saveIndex(root)
        }
        diagnostics.record("action", kind, id)
        true
    }
    fun actions(): JSONArray = synchronized(lock) {
        check(unlocked()); val root = store.load(); val details = store.details(root)
        val events = root.optJSONArray("actions") ?: JSONArray(); val result = JSONArray()
        for (i in 0 until events.length()) {
            val e = events.getJSONObject(i); val detail = details.getJSONObject(e.getString("reminderId"))
            result.put(JSONObject(e.toString()).put("scheduled", e.optBoolean("scheduled") ||
                (e.getString("kind") == "snooze" && root.getJSONObject("items").getJSONObject(e.getString("reminderId")).optBoolean("delivered")))
                .put("key", detail.getString("key"))
                .put("workspaceId", detail.optString("workspaceId")).put("taskId", detail.optString("taskId")))
        }
        result
    }
    fun acknowledge(ids: JSONArray) = synchronized(lock) {
        check(unlocked()); require(ids.length() <= 10000)
        val accepted = (0 until ids.length()).map { ids.getString(it) }.toSet()
        val root = store.load(); val events = root.optJSONArray("actions") ?: JSONArray(); val remaining = JSONArray()
        for (i in 0 until events.length()) if (events.getJSONObject(i).getString("id") !in accepted) remaining.put(events.getJSONObject(i))
        store.saveIndex(root.put("actions", remaining))
    }
    fun strongItems(): Map<String, Long> = synchronized(lock) {
        val root = store.load()
        if (!root.optBoolean("enhanced") || !unlocked() || !notificationAllowed() || !exactAllowed()) return@synchronized emptyMap()
        val items = root.getJSONObject("items")
        items.keys().asSequence().mapNotNull { id ->
            val item = items.getJSONObject(id)
            if (!item.optBoolean("dismissed") && item.optString("strongSession") == session &&
                item.optLong("strongUntil") > SystemClock.elapsedRealtime()) id to item.getLong("strongUntil") else null
        }.toMap()
    }
    fun presentStrong() = synchronized(lock) {
        val root = store.load()
        strongItems().forEach { (id, deadline) -> present(id, root, deadline) }
    }
    fun finishStrong(all: Boolean = false) = synchronized(lock) {
        val root = store.load(); val items = root.getJSONObject("items"); val finished = mutableListOf<String>()
        items.keys().forEach { id ->
            val item = items.getJSONObject(id)
            if (item.has("strongUntil") && (all || item.optString("strongSession") != session ||
                    item.optLong("strongUntil") <= SystemClock.elapsedRealtime())) {
                item.remove("strongUntil"); item.remove("strongSession"); finished.add(id)
            }
        }
        if (finished.isNotEmpty()) {
            store.saveIndex(root)
            // Only update an existing card; never repost one removed by the user or OS.
            val visible = manager.activeNotifications.mapNotNull { it.tag }.toSet()
            for (id in finished) if (id in visible && !items.getJSONObject(id).optBoolean("dismissed") && notificationAllowed()) present(id, root)
        }
    }
    fun sendTest(title: String, body: String) {
        // An explicit test may alert again while replacing its existing card.
        // Scheduled reminders retain their one-alert/reboot de-duplication behavior.
        show("timeflow.test", title, body, onlyAlertOnce = false)
    }
    fun deliver(id: String, source: String = "alarm") = synchronized(lock) {
        val root = store.load(); val item = root.getJSONObject("items").optJSONObject(id) ?: return@synchronized
        scheduled.remove(id)
        val due = item.optLong("snoozedUntil", item.getLong("due"))
        diagnostics.record("received", source, id, due)
        if (item.optBoolean("delivered") || item.optBoolean("dismissed")) return@synchronized
        if (!notificationAllowed()) { diagnostics.record("blocked", source, id, due); return@synchronized }
        if (due > System.currentTimeMillis()) {
            schedule(id, due, root.getString("mode"), true)
            return@synchronized
        }
        val strong = root.optBoolean("enhanced") && unlocked() && exactAllowed() && source == "alarm"
        item.put("delivered", true)
        if (strong) item.put("strongUntil", SystemClock.elapsedRealtime() + WINDOW_MS).put("strongSession", session)
        // Ordinary notifications are posted before the delivered commit, preserving
        // the existing retry behavior if NotificationManager rejects the request.
        present(id, root)
        store.saveIndex(root)
        if (strong) {
            try { context.startForegroundService(Intent(context, EnhancedReminderService::class.java)) }
            catch (e: Exception) {
                diagnostics.record("failure", "enhanced_start", id, due, e)
                item.remove("strongUntil"); item.remove("strongSession"); store.saveIndex(root)
                present(id, root)
            }
        }
        diagnostics.record("submitted", source, id, due)
    }
    fun restore(source: String = "restore") = synchronized(lock) {
        diagnostics.record("restore", source)
        val root = store.load()
        if (!notificationAllowed() || !exactAllowed()) {
            diagnostics.record("blocked", source)
            return@synchronized
        }
        val items = root.getJSONObject("items"); val now = System.currentTimeMillis()
        var failure: Exception? = null
        items.keys().forEach { id ->
            val item = items.getJSONObject(id)
            if (!item.optBoolean("delivered") && !item.optBoolean("dismissed")) {
                try {
                    val due = item.optLong("snoozedUntil", item.getLong("due"))
                    if (due > now) schedule(id, due, root.getString("mode"), true)
                    else deliver(id, source)
                } catch (e: Exception) { failure = e; diagnostics.record("failure", source, id, item.getLong("due"), e) }
            }
        }
        failure?.let { throw it }
    }
}
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == EnhancedReminderService.EXPIRE) { EnhancedReminderService.refresh(context); return }
        if (intent.action == ReminderCenter.ACTION) {
            try { ReminderCenter(context).act(intent.getStringExtra("id") ?: "", intent.getStringExtra("kind") ?: "") }
            catch (e: Exception) { ReminderCenter(context).recordFailure("action", e) }
            return
        }
        val source = when (intent.action) {
            "app.timeflow.REMIND" -> "alarm"
            Intent.ACTION_LOCKED_BOOT_COMPLETED -> "locked_boot"
            Intent.ACTION_BOOT_COMPLETED -> "boot"
            Intent.ACTION_MY_PACKAGE_REPLACED -> "upgrade"
            Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED -> "clock"
            AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED -> "permission"
            else -> return
        }
        val result = goAsync()
        Thread {
            var center: ReminderCenter? = null
            try {
                center = ReminderCenter(context)
                if (source == "alarm") intent.data?.lastPathSegment?.let { center.deliver(it) }
                else center.restore(source)
            } catch (e: Exception) {
                if (center != null) center.recordFailure(source, e)
                else android.util.Log.e("LifeLogReminder", "Receiver initialization failed: ${e.javaClass.simpleName}")
            }
            finally { result.finish() }
        }.start()
    }
}
