package app.timeflow.mobilehost

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.util.SizeF
import android.os.Bundle
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.TimeZone
import java.util.UUID

/** A display cache and durable command mailbox, not a second workspace store.
 * Only IDs issued by this app can create a timer command through the exported
 * launch Activity. Ordinary shortcut intents can only navigate. */
class QuickEntryStore(context: Context, name: String = "lifelog-widget") {
    private val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)
    companion object {
        private val lock = Any()
        private val navigation = mapOf("app.timeflow.QUICK" to "quick", "app.timeflow.TIMERS" to "timers", "app.timeflow.NOTE" to "note",
            "app.timeflow.STATISTICS" to "statistics", "app.timeflow.MANUAL" to "manual",
            "app.timeflow.CALENDAR" to "calendar", "app.timeflow.NEW_PLAN" to "new-plan",
            "app.timeflow.NEW_TASK" to "new-task", "app.timeflow.NOTES" to "notes", "app.timeflow.HABITS" to "habits")
    }
    fun view(): JSONObject? = synchronized(lock) { prefs.getString("view", null)?.let { JSONObject(it) } }
    private fun actions() = JSONObject(prefs.getString("timerActions", "{}")!!)
    private fun lookup(map: JSONObject, command: JSONObject): String? =
        map.keys().asSequence().firstOrNull { map.getJSONObject(it).toString() == command.toString() }

    // Match a displayed command, not a row index that may now refer to another
    // timer. A concurrent publish either preserves its UUID or revokes it.
    fun timerToken(command: JSONObject): String? = synchronized(lock) { lookup(actions(), command) }
    fun primary(display: JSONObject?): String? = synchronized(lock) {
        if (display?.toString() == view()?.toString()) token() else null
    }
    fun publish(view: JSONObject) = synchronized(lock) {
        val previous = this.view()
        if (previous != null && previous.optString("workspaceId") == view.optString("workspaceId") &&
            previous.has("revision") && view.has("revision") && previous.optLong("revision") > view.optLong("revision")) return@synchronized
        if (previous?.toString() == view.toString()) return@synchronized
        val sameTarget = previous?.optString("workspaceId") == view.getString("workspaceId") &&
            previous?.optString("entryId") == view.optString("entryId") &&
            previous?.optString("startedAt") == view.optString("startedAt") && previous?.has("timers") == false
        val old = actions()
        val next = JSONObject()
        val commands = view.optJSONObject("timers")?.optJSONArray("commands")
        var token = if (sameTarget) prefs.getString("token", null) else null
        if (commands != null) {
            token = null
            for (i in 0 until commands.length()) {
                val command = commands.getJSONObject(i)
                if (command.optString("workspaceId") != view.getString("workspaceId") ||
                    command.optString("kind") !in listOf("start", "stop")) continue
                val key = lookup(old, command) ?: UUID.randomUUID().toString()
                if (i == 0) token = key
                next.put(key, command)
            }
        }
        check(prefs.edit().putString("view", view.toString())
            .putString("timerActions", next.toString())
            .putString("habitActions", HabitCards.commands(view, JSONObject(prefs.getString("habitActions", "{}")!!)).toString())
            .putString("token", token ?: UUID.randomUUID().toString()).commit())
    }
    fun habitToken(row: JSONObject, undo: Boolean = false): String? = synchronized(lock) {
        val actions = JSONObject(prefs.getString("habitActions", "{}")!!)
        actions.keys().asSequence().firstOrNull { key ->
            val r = actions.getJSONObject(key)
            r.optString("habitId") == row.optString("id") && r.optString("kind") == (if (undo) "habit-undo" else row.optString("action"))
        }
    }
    fun selected(widgetId: Int): List<String>? = synchronized(lock) {
        prefs.getString("selection-$widgetId", null)?.let { raw ->
            val selection = JSONObject(raw)
            if (selection.optString("workspaceId") != view()?.optString("workspaceId")) emptyList()
            else { val ids = selection.getJSONArray("ids"); (0 until ids.length()).map { ids.getString(it) } }
        }
    }
    fun select(widgetId: Int, ids: List<String>) = synchronized(lock) {
        check(prefs.edit().putString("selection-$widgetId", JSONObject().put("workspaceId", view()?.optString("workspaceId"))
            .put("ids", JSONArray(ids.distinct().take(3))).toString()).commit())
    }
    fun removeSelection(widgetId: Int) = synchronized(lock) { check(prefs.edit().remove("selection-$widgetId").commit()) }
    fun token(): String? = synchronized(lock) { prefs.getString("token", null) }
    fun accept(intent: Intent, now: Long = System.currentTimeMillis(), background: Boolean = false): Boolean = synchronized(lock) {
        val action = intent.action ?: return@synchronized false
        val request = when (action) {
            in navigation -> JSONObject().put("id", UUID.randomUUID().toString()).put("kind", navigation.getValue(action))
            "app.timeflow.HABIT_WIDGET" -> {
                val token = intent.data?.takeIf { it.scheme == "lifelog-widget" && it.host == "habit" }?.lastPathSegment ?: return@synchronized false
                val command = JSONObject(prefs.getString("habitActions", "{}")!!).optJSONObject(token) ?: return@synchronized false
                // Old cards cannot silently check in on a different local day.
                val date = java.time.Instant.ofEpochMilli(now).atZone(java.time.ZoneId.of(command.getString("timeZone"))).toLocalDate().toString()
                if (date != command.getString("date")) return@synchronized false
                JSONObject(command.toString()).put("id", token)
            }
            "app.timeflow.WIDGET" -> {
                val key = intent.data?.lastPathSegment ?: return@synchronized false
                if (intent.data?.toString() != "lifelog-widget://action/$key") return@synchronized false
                val view = view() ?: return@synchronized false
                if (view.has("timers")) {
                    val command = actions().optJSONObject(key) ?: return@synchronized false
                    if (command.getString("workspaceId") != view.getString("workspaceId")) return@synchronized false
                    command.put("id", key)
                } else {
                    if (key != token()) return@synchronized false
                    val entry = view.optString("entryId").takeIf { it.isNotEmpty() && it != "null" }
                    JSONObject().put("id", key).put("workspaceId", view.getString("workspaceId"))
                        .put("kind", if (entry == null) "start" else "stop")
                        .put("entryId", entry ?: JSONObject.NULL)
                        .put("expectedStart", view.opt("startedAt"))
                }
            }
            else -> return@synchronized false
        }
        val queue = JSONArray(prefs.getString("pending", "[]"))
        for (i in 0 until queue.length()) if (queue.getJSONObject(i).getString("id") == request.getString("id")) return@synchronized true
        // Bounded durable queue; background worker and UI use the same receipts.
        if (queue.length() >= 8) return@synchronized false
        if (background) request.put("background", true)
        request.put("at", Instant.ofEpochMilli(now).toString())
        if (!request.has("timeZone")) request.put("timeZone", TimeZone.getDefault().id)
        queue.put(request)
        check(prefs.edit().putString("pending", queue.toString()).commit())
        true
    }
    fun peek(background: Boolean? = null): JSONObject? = synchronized(lock) {
        val queue = JSONArray(prefs.getString("pending", "[]"))
        (0 until queue.length()).map { queue.getJSONObject(it) }.firstOrNull {
            background == null || it.optBoolean("background") == background
        }
    }
    fun review(id: String) = synchronized(lock) {
        val queue = JSONArray(prefs.getString("pending", "[]"))
        for (i in 0 until queue.length()) {
            val row = queue.getJSONObject(i)
            if (row.getString("id") == id) row.remove("background")
        }
        check(prefs.edit().putString("pending", queue.toString()).commit())
    }
    fun acknowledge(id: String) = synchronized(lock) {
        val queue = JSONArray(prefs.getString("pending", "[]"))
        val remaining = JSONArray()
        for (i in 0 until queue.length()) {
            val item = queue.getJSONObject(i)
            if (item.getString("id") != id) remaining.put(item)
        }
        check(prefs.edit().putString("pending", remaining.toString()).commit())
    }
}

class QuickEntry(private val context: Context) {
    val store = QuickEntryStore(context)
    private val manager = AppWidgetManager.getInstance(context)
    fun launchIntent(action: String): Intent = Intent().setComponent(ComponentName(context.packageName, "app.timeflow.mobile.MainActivity"))
        .setAction(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    private fun pending(action: String, token: String? = null): PendingIntent {
        val intent = if (action == "app.timeflow.WIDGET") Intent(context, WidgetActionReceiver::class.java).setAction(action) else launchIntent(action)
        if (token != null) intent.data = Uri.parse("lifelog-widget://action/$token")
        return if (action == "app.timeflow.WIDGET") PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        else PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    private fun provider(kind: String) = ComponentName(context, when(kind) {
        "agenda" -> AgendaWidget::class.java
        "note" -> NoteWidget::class.java
        "habits" -> HabitsWidget::class.java
        "habit" -> HabitWidget::class.java
        else -> TimerWidget::class.java
    })
    fun pin(kind: String = "timer"): Boolean = manager.isRequestPinAppWidgetSupported && manager.requestPinAppWidget(provider(kind), null, null)
    fun publish(view: JSONObject) {
        store.publish(view)
        update()
        shortcuts(view.getJSONObject("labels"))
    }
    fun update() {
        // Preserve both older component identities so existing desktop cards update in place.
        for (type in listOf(TimerWidget::class.java,StatisticsWidget::class.java,AgendaWidget::class.java,NoteWidget::class.java,HabitsWidget::class.java,HabitWidget::class.java)) {
            val component=ComponentName(context,type)
            val kind=when(type) { AgendaWidget::class.java -> "agenda"; NoteWidget::class.java -> "note"; HabitsWidget::class.java -> "habits"; HabitWidget::class.java -> "habit"; else -> "timer" }
            for(id in manager.getAppWidgetIds(component)) manager.updateAppWidget(id,responsiveViews(kind,manager.getAppWidgetOptions(id),id))
        }
    }
    private fun cards(): ThreeCards {
        val view = store.view()
        val token = store.primary(view)
        return ThreeCards(context,view,if(token==null) pending("app.timeflow.QUICK") else pending("app.timeflow.WIDGET",token)) { pending(it) }
    }
    fun responsiveViews(kind: String, options: Bundle = Bundle(), widgetId: Int = 0): RemoteViews {
        if(kind=="habits" || kind=="habit") return habitViews(kind=="habit",widgetId)
        if(kind=="agenda") return cards().agenda()
        if(kind=="note") return cards().note()
        val view = store.view()
        if (view != null && (view.optJSONObject("timers")?.optJSONArray("rows")?.length() ?: 0) > 0) {
            val timers = timerCards(view)
            if (Build.VERSION.SDK_INT >= 31) return RemoteViews(mapOf(
                SizeF(175f, 145f) to timers.render(1),
                SizeF(280f, 145f) to timers.render(2),
                SizeF(280f, 248f) to timers.render(4)))
            fun size(width: String, height: String) = when {
                options.getInt(width, 300) < 280 -> 1
                options.getInt(height, 150) < 248 -> 2
                else -> 4
            }
            return RemoteViews(
                timers.render(size(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)),
                timers.render(size(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)))
        }
        // A four-column realme card has about 312dp of content width. Use its
        // actual available width, not the 330dp threshold that hid the legend.
        if(Build.VERSION.SDK_INT>=31) return RemoteViews(mapOf(SizeF(200f,150f) to remoteViews(true),SizeF(300f,150f) to remoteViews(false)))
        fun compact(width: String)=options.getInt(width,300)<300
        return RemoteViews(remoteViews(compact(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH)),remoteViews(compact(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)))
    }
    fun responsiveViews(statistics: Boolean, options: Bundle = Bundle()): RemoteViews = responsiveViews(if(statistics) "statistics" else "timer",options)
    private fun timerCards(view: JSONObject) = TimerCards(context, view, store,
        { key -> pending("app.timeflow.WIDGET", key) }, { name -> pending(name) })
    fun timerViews(limit: Int): RemoteViews {
        val view = store.view()
        return if (view != null && (view.optJSONObject("timers")?.optJSONArray("rows")?.length() ?: 0) > 0)
            timerCards(view).render(limit)
        else cards().combined(limit == 1)
    }
    fun remoteViews(compact: Boolean = false): RemoteViews = timerViews(if (compact) 1 else 2)
    fun statisticsViews(compact: Boolean = false): RemoteViews = remoteViews(compact)
    fun agendaViews(): RemoteViews = cards().agenda()
    fun noteViews(): RemoteViews = cards().note()
    fun habitViews(single: Boolean, widgetId: Int = 0): RemoteViews = HabitCards(context, store).render(single, widgetId,
        { token -> PendingIntent.getBroadcast(context, 0, Intent(context, WidgetActionReceiver::class.java).setAction("app.timeflow.HABIT_WIDGET").setData(Uri.parse("lifelog-widget://habit/$token")), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE) },
        pending("app.timeflow.HABITS"))
    private fun shortcuts(labels: JSONObject) {
        val manager = context.getSystemService(ShortcutManager::class.java)
        val shortcuts = listOf("quick" to R.drawable.ic_widget_timer, "note" to R.drawable.ic_widget_note).mapIndexed { rank, (kind, icon) ->
            ShortcutInfo.Builder(context, "lifelog-$kind")
                .setShortLabel(labels.getString(kind)).setRank(rank)
                .setIcon(Icon.createWithResource(context, icon))
                .setIntent(launchIntent(if (kind == "note") "app.timeflow.NOTE" else "app.timeflow.QUICK")).build()
        }
        // Avoid consuming the launcher's update quota for each timer edit.
        if (manager.dynamicShortcuts.map { it.id to it.shortLabel.toString() }.sortedBy { it.first } !=
            shortcuts.map { it.id to it.shortLabel.toString() }.sortedBy { it.first }) manager.dynamicShortcuts = shortcuts
    }
}

open class TimerWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) { QuickEntry(context).update() }
    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) { QuickEntry(context).update() }
    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action in listOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED)) QuickEntry(context).update()
    }
}

// Compatibility receiver for an already placed standalone statistics card.
class StatisticsWidget : TimerWidget()
class AgendaWidget : TimerWidget()
class NoteWidget : TimerWidget()
open class HabitsWidget : TimerWidget() {
    override fun onDeleted(context: Context, ids: IntArray) { ids.forEach { QuickEntryStore(context).removeSelection(it) } }
}
class HabitWidget : HabitsWidget()
