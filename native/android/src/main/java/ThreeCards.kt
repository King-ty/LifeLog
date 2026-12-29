package app.timeflow.mobilehost

import android.app.PendingIntent
import android.content.Context
import android.graphics.*
import android.os.Build
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject

/** Bounded display snapshots only. All writes run in the application's existing transaction. */
class ThreeCards(private val context: Context, private val view: JSONObject?,
    private val action: PendingIntent, private val navigate: (String) -> PendingIntent) {
    // A new root identity makes launchers inflate the captioned structure instead
    // of reapplying text updates onto an older, cached responsive card.
    private fun remoteViews(layout: Int): RemoteViews = if (Build.VERSION.SDK_INT >= 31)
        RemoteViews(context.packageName, layout, R.id.widget_captioned_root)
    else RemoteViews(context.packageName, layout)
    private fun color(value: String?) = runCatching { Color.parseColor(value) }.getOrDefault(Color.rgb(91, 95, 239))
    private fun label(labels: JSONObject?, key: String, fallback: Int) = labels?.optString(key)?.takeIf { it.isNotBlank() } ?: context.getString(fallback)
    private fun RemoteViews.text(id: Int, value: String?) { setTextViewText(id, value ?: "") }
    private fun RemoteViews.go(id: Int, name: String) { setOnClickPendingIntent(id, navigate(name)) }
    private fun ring(rows: JSONArray): Bitmap {
        val bitmap = Bitmap.createBitmap(288, 288, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 28f; color = context.getColor(R.color.card_track) }
        val bounds = RectF(18f, 18f, 270f, 270f)
        canvas.drawArc(bounds, -90f, 360f, false, paint)
        var angle = -90f
        for (i in 0 until minOf(4, rows.length())) {
            val row = rows.getJSONObject(i)
            val fraction = row.optDouble("fraction", 0.0).takeIf { it.isFinite() } ?: 0.0
            val sweep = (fraction.coerceIn(0.0, 1.0) * 360).toFloat()
            paint.color = color(row.optString("color"))
            val gap = if (rows.length() > 1) minOf(1.15f, sweep / 4) else 0f
            canvas.drawArc(bounds, angle + gap, (sweep - gap * 2).coerceAtLeast(0f), false, paint); angle += sweep
        }
        return bitmap
    }
    fun combined(compact: Boolean): RemoteViews {
        val stats = view?.optJSONObject("statistics")
        val labels = view?.optJSONObject("labels")
        val rows = stats?.optJSONArray("rows") ?: JSONArray()
        val running = !view?.optString("entryId").isNullOrBlank() && view?.optString("entryId") != "null"
        return remoteViews(if (compact) R.layout.lifelog_record_widget_compact else R.layout.lifelog_record_widget).apply {
            text(R.id.card_total, stats?.optString("totalText") ?: "—")
            text(R.id.card_unit, label(stats?.optJSONObject("labels"), "unit", R.string.widget_stats_unit))
            text(R.id.card_empty, label(stats?.optJSONObject("labels"), "empty", R.string.widget_stats_empty))
            setViewVisibility(R.id.card_empty, if (rows.length() == 0) View.VISIBLE else View.GONE)
            val lines = intArrayOf(R.id.card_line1,R.id.card_line2,R.id.card_line3,R.id.card_line4)
            val names = intArrayOf(R.id.card_name1,R.id.card_name2,R.id.card_name3,R.id.card_name4)
            val dots = intArrayOf(R.id.card_dot1,R.id.card_dot2,R.id.card_dot3,R.id.card_dot4)
            lines.forEachIndexed { i,id ->
                val row = rows.optJSONObject(i)
                setViewVisibility(id, if (row == null) View.GONE else View.VISIBLE)
                text(names[i],row?.optString("name"))
                setTextColor(dots[i],color(row?.optString("color")))
                setContentDescription(id, listOfNotNull(row?.optString("name"),row?.optString("duration")).joinToString(" · "))
            }
            setImageViewBitmap(R.id.card_ring,ring(rows))
            setContentDescription(R.id.card_stats, listOfNotNull(stats?.optString("totalText"),stats?.optString("updated"),stats?.optString("timeZone")).joinToString(" · "))
            val bound = view?.optJSONObject("timers")?.optJSONObject("start")?.optString("title")
            val actionLabel = bound ?: label(labels, if (running) "stop" else "start", if (running) R.string.widget_stop else R.string.widget_start)
            text(R.id.card_action, if (compact && bound == null) label(labels, if (running) "shortStop" else "shortStart",if(running) R.string.widget_stop_short else R.string.widget_start_short) else actionLabel)
            setContentDescription(R.id.card_action,actionLabel)
            setImageViewResource(R.id.card_action_icon, if (running) R.drawable.card_stop else R.drawable.card_play)
            text(R.id.card_manual,label(labels,"manual",R.string.widget_manual))
            setOnClickPendingIntent(R.id.card_action_button,action)
            go(R.id.card_manual_button,"app.timeflow.MANUAL"); go(R.id.card_stats,"app.timeflow.STATISTICS")
        }
    }
    fun agenda(): RemoteViews {
        val agenda = view?.optJSONObject("agenda")
        val labels = agenda?.optJSONObject("labels")
        val rows = agenda?.optJSONArray("rows") ?: JSONArray()
        return remoteViews(R.layout.lifelog_agenda_widget).apply {
            text(R.id.agenda_heading,label(labels,"title",R.string.widget_agenda_title))
            text(R.id.agenda_date,agenda?.optString("dateText"))
            text(R.id.agenda_empty,label(labels,"empty",R.string.widget_agenda_empty))
            setViewVisibility(R.id.agenda_empty,if(rows.length()==0) View.VISIBLE else View.GONE)
            setViewVisibility(R.id.agenda_rows,if(rows.length()==0) View.GONE else View.VISIBLE)
            val lines=intArrayOf(R.id.agenda_row1,R.id.agenda_row2)
            val titles=intArrayOf(R.id.agenda_title1,R.id.agenda_title2)
            val times=intArrayOf(R.id.agenda_time1,R.id.agenda_time2)
            val badges=intArrayOf(R.id.agenda_badge1,R.id.agenda_badge2)
            val dots=intArrayOf(R.id.agenda_color1,R.id.agenda_color2)
            lines.forEachIndexed { i,id ->
                val row=rows.optJSONObject(i)
                setViewVisibility(id,if(row==null) View.GONE else View.VISIBLE)
                text(titles[i],row?.optString("title")); text(times[i],row?.optString("time")); text(badges[i],row?.optString("badge"))
                val bar = Bitmap.createBitmap(9, 60, Bitmap.Config.ARGB_8888)
                Canvas(bar).drawRoundRect(0f, 0f, 9f, 60f, 4.5f, 4.5f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = color(row?.optString("color")) })
                setImageViewBitmap(dots[i],bar)
                setViewVisibility(badges[i],if(row?.optString("badge").isNullOrBlank()) View.GONE else View.VISIBLE)
                go(id,"app.timeflow.CALENDAR")
            }
            text(R.id.agenda_remaining,agenda?.optString("remaining"))
            text(R.id.agenda_calendar,label(labels,"calendar",R.string.widget_calendar).removeSuffix(" ›") + " ›")
            text(R.id.agenda_new_plan,label(labels,"newPlan",R.string.widget_new_plan))
            text(R.id.agenda_new_task,label(labels,"newTask",R.string.widget_new_task))
            go(R.id.agenda_body,"app.timeflow.CALENDAR"); go(R.id.agenda_calendar,"app.timeflow.CALENDAR")
            go(R.id.agenda_new_plan_button,"app.timeflow.NEW_PLAN"); go(R.id.agenda_new_task_button,"app.timeflow.NEW_TASK")
        }
    }
    fun note(): RemoteViews {
        val note=view?.optJSONObject("latestNote")
        val labels=note?.optJSONObject("labels")
        return remoteViews(R.layout.lifelog_note_widget).apply {
            text(R.id.note_heading,label(labels,"title",R.string.widget_note_title))
            text(R.id.note_excerpt,note?.optString("text")?.takeIf{it.isNotBlank()} ?: label(labels,"empty",R.string.widget_note_empty))
            text(R.id.note_date,note?.optString("timestamp"))
            text(R.id.note_write,label(labels,"write",R.string.widget_note_write))
            go(R.id.note_excerpt,"app.timeflow.NOTES"); go(R.id.note_write_button,"app.timeflow.NOTE")
        }
    }
}
