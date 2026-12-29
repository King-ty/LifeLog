package app.timeflow.mobilehost

import android.app.PendingIntent
import android.content.Context
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import java.time.Instant

/** Each visible action is bound to one issued command. The launcher updates
 * chronometers itself. No periodic broadcasts or background service. */
class TimerCards(
    private val context: Context,
    private val view: JSONObject,
    private val store: QuickEntryStore,
    private val toggle: (String) -> PendingIntent,
    private val navigate: (String) -> PendingIntent,
) {
    private val timers = view.getJSONObject("timers")
    private val open = navigate("app.timeflow.TIMERS")

    private fun key(item: JSONObject?) = item?.let {
        timers.getJSONArray("commands").optJSONObject(it.optInt("command", -1))?.let(store::timerToken)
    }

    private fun row(item: JSONObject, small: Boolean) =
        RemoteViews(context.packageName, R.layout.lifelog_running_timer).apply {
            val title = item.getString("title")
            val device = item.getString("device")
            setTextViewText(R.id.timer_title, if (item.optBoolean("pinned")) "★ $title" else title)
            setTextViewText(R.id.timer_device, device)
            setViewVisibility(R.id.timer_device, if (device.isEmpty()) View.GONE else View.VISIBLE)
            val clock = if (small) R.id.timer_compact_clock else R.id.timer_clock
            setViewVisibility(R.id.timer_clock, if (small) View.GONE else View.VISIBLE)
            setViewVisibility(R.id.timer_compact_clock, if (small) View.VISIBLE else View.GONE)
            val elapsed = System.currentTimeMillis() - Instant.parse(item.getString("startedAt")).toEpochMilli()
            if (elapsed < 0) setTextViewText(clock, "—")
            else setChronometer(clock, SystemClock.elapsedRealtime() - elapsed, null, true)
            val token = key(item)?.takeUnless { item.optBoolean("blocked") }
            val label = if (token == null) context.getString(R.string.widget_timer_open)
                else view.optJSONObject("labels")?.optString("shortStop")?.takeIf { it.isNotBlank() }
                    ?: context.getString(R.string.widget_stop_short)
            setTextViewText(R.id.timer_stop, label)
            if (token == null) {
                setInt(R.id.timer_stop, "setBackgroundResource", R.drawable.card_secondary)
                setTextColor(R.id.timer_stop, context.getColor(R.color.card_accent))
            }
            setContentDescription(R.id.timer_stop, listOf(label, title, device).filter { it.isNotEmpty() }.joinToString(" · "))
            setOnClickPendingIntent(R.id.timer_row, open)
            setOnClickPendingIntent(R.id.timer_stop, token?.let(toggle) ?: open)
        }

    fun render(limit: Int) = RemoteViews(context.packageName, R.layout.lifelog_running_timers).apply {
        val rows = timers.getJSONArray("rows")
        val count = minOf(limit, rows.length())
        val remaining = timers.getJSONArray("remaining").optString(count)
        setTextViewText(R.id.timer_overflow, remaining.ifEmpty { context.getString(R.string.widget_timer_title) })
        setOnClickPendingIntent(R.id.timer_overflow, open)
        setOnClickPendingIntent(R.id.timer_stats, navigate("app.timeflow.STATISTICS"))
        setOnClickPendingIntent(R.id.timer_manual, navigate("app.timeflow.MANUAL"))
        val start = timers.optJSONObject("start")
        val token = key(start)
        setViewVisibility(R.id.timer_add, if (token == null) View.GONE else View.VISIBLE)
        if (token != null) {
            setTextViewText(R.id.timer_add, "+ " + start!!.getString("title"))
            setOnClickPendingIntent(R.id.timer_add, toggle(token))
        }
        setViewVisibility(R.id.timer_stats, if (limit == 1) View.GONE else View.VISIBLE)
        setViewVisibility(R.id.timer_manual, if (limit == 1 && token != null) View.GONE else View.VISIBLE)
        removeAllViews(R.id.timer_rows)
        for (i in 0 until count) addView(R.id.timer_rows, row(rows.getJSONObject(i), limit == 1))
    }
}
