package app.timeflow.mobilehost

import android.app.Activity
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Only display data and opaque action tokens leave the app. Commands are
 * resolved from private storage, then applied by the shared workspace transaction. */
class HabitCards(private val context: Context, private val store: QuickEntryStore) {
    companion object {
        fun commands(view: JSONObject, previous: JSONObject): JSONObject {
            val result = JSONObject()
            val habits = view.optJSONObject("habits") ?: return result
            val rows = habits.optJSONArray("rows") ?: return result
            for (i in 0 until minOf(rows.length(), 64)) {
                val row = rows.getJSONObject(i)
                for (undo in listOf(false, true)) {
                    if (if (undo) row.optString("undoId").let { it.isEmpty() || it == "null" } else row.optBoolean("blocked")) continue
                    val request = JSONObject().put("workspaceId", view.getString("workspaceId"))
                        .put("habitId", row.getString("id")).put("habitUpdatedAt", row.getString("updatedAt"))
                        .put("kind", if (undo) "habit-undo" else row.getString("action"))
                        .put("expectedStart", row.opt("expectedStart"))
                        .put("entryId", row.opt("entryId")).put("undoId", if (undo) row.opt("undoId") else JSONObject.NULL)
                        .put("timeZone", habits.getString("timeZone")).put("date", habits.getString("date"))
                        .put("value", row.optDouble("value"))
                    val same = previous.keys().asSequence().firstOrNull { previous.getJSONObject(it).toString() == request.toString() }
                    result.put(same ?: UUID.randomUUID().toString(), request)
                }
            }
            return result
        }
    }
    private fun color(value: String) = runCatching { Color.parseColor(value) }.getOrDefault(Color.rgb(91,95,239))
    fun rows(single: Boolean, widgetId: Int): List<JSONObject> {
        val all = store.view()?.optJSONObject("habits")?.optJSONArray("rows") ?: JSONArray()
        val rows = (0 until all.length()).map { all.getJSONObject(it) }
        val selected = store.selected(widgetId)
        return (if (selected == null) rows else selected.mapNotNull { id -> rows.find { it.optString("id") == id } }).take(if(single) 1 else 3)
    }
    fun render(single: Boolean, widgetId: Int, action: (String) -> PendingIntent, all: PendingIntent): RemoteViews {
        val habits = store.view()?.optJSONObject("habits")
        val rows = rows(single, widgetId)
        val result = RemoteViews(context.packageName, if(single) R.layout.lifelog_habit_widget else R.layout.lifelog_habits_widget)
        result.setTextViewText(R.id.habit_heading, habits?.optJSONObject("labels")?.optString("title")?.takeIf { it.isNotEmpty() } ?: context.getString(if(single) R.string.widget_habit_name else R.string.widget_habits_name))
        result.setOnClickPendingIntent(R.id.habit_heading, all)
        result.setOnClickPendingIntent(R.id.habit_empty, all)
        result.setViewVisibility(R.id.habit_empty, if(rows.isEmpty()) View.VISIBLE else View.GONE)
        val config = Intent(context, HabitWidgetConfigure::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
            .setData(android.net.Uri.parse("lifelog-widget://configure/$widgetId"))
        result.setOnClickPendingIntent(R.id.habit_config, PendingIntent.getActivity(context,widgetId,config,PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
        if(single) result.setViewVisibility(R.id.habit_color1,if(rows.isEmpty()) View.GONE else View.VISIBLE)
        val rowIds = intArrayOf(R.id.habit_row1,R.id.habit_row2,R.id.habit_row3)
        val names = intArrayOf(if(single) R.id.habit_heading else R.id.habit_name1,R.id.habit_name2,R.id.habit_name3)
        val progress = intArrayOf(R.id.habit_progress1,R.id.habit_progress2,R.id.habit_progress3)
        val buttons = intArrayOf(R.id.habit_action1,R.id.habit_action2,R.id.habit_action3)
        val dots = intArrayOf(R.id.habit_color1,R.id.habit_color2,R.id.habit_color3)
        for(i in 0 until if(single) 1 else 3) {
            val row = rows.getOrNull(i)
            result.setViewVisibility(rowIds[i],if(row==null) View.GONE else View.VISIBLE)
            if(row==null) continue
            result.setTextViewText(names[i],row.optString("name"))
            result.setOnClickPendingIntent(names[i],all)
            result.setTextViewText(progress[i],row.optString("status").takeIf { row.optBoolean("blocked") && it.isNotEmpty() } ?: row.optString("progress"))
            result.setTextColor(dots[i],color(row.optString("color")))
            result.setTextViewText(buttons[i],row.optString("actionLabel"))
            val token = store.habitToken(row)
            result.setBoolean(buttons[i],"setEnabled",token!=null)
            result.setOnClickPendingIntent(buttons[i],token?.let(action))
            result.setContentDescription(buttons[i],row.optString("name")+" · "+row.optString("actionLabel"))
            if(single) {
                val value = row.optDouble("value",0.0); val target=row.optDouble("target",1.0)
                result.setTextViewText(R.id.habit_value, if(value%1==0.0) value.toLong().toString() else value.toString())
                result.setTextViewText(R.id.habit_unit,row.optString("unit"))
                result.setProgressBar(R.id.habit_bar,100,if(target>0) (value/target*100).toInt().coerceIn(0,100) else 0,false)
            }
        }
        val undo = rows.filter { store.habitToken(it,true)!=null }.maxByOrNull { it.optString("undoAt") }
        result.setViewVisibility(R.id.habit_undo,if(undo==null) View.INVISIBLE else View.VISIBLE)
        result.setOnClickPendingIntent(R.id.habit_undo,undo?.let { store.habitToken(it,true)?.let(action) })
        result.setContentDescription(R.id.habit_undo,context.getString(R.string.widget_habit_undo)+" · "+(undo?.optString("name") ?: ""))
        return result
    }
}

/** Native configuration stays local to each widget and survives resize/restart. */
class HabitWidgetConfigure : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setResult(RESULT_CANCELED)
        val id=intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,AppWidgetManager.INVALID_APPWIDGET_ID)
        val info=AppWidgetManager.getInstance(this).getAppWidgetInfo(id)
        if(id==AppWidgetManager.INVALID_APPWIDGET_ID || info?.provider?.packageName!=packageName || info.provider.className !in listOf(HabitWidget::class.java.name,HabitsWidget::class.java.name)) { finish();return }
        val single=info.provider.className==HabitWidget::class.java.name
        val store=QuickEntryStore(this);val data=store.view()?.optJSONObject("habits")?.optJSONArray("rows") ?: JSONArray()
        val rows=(0 until data.length()).map { data.getJSONObject(it) }
        val selected=(savedInstanceState?.getStringArrayList("selected") ?: store.selected(id) ?: rows.take(if(single)1 else 3).map{it.getString("id")}).toMutableList()
        val workspace=store.view()?.optString("workspaceId")
        fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()
        val root=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL;setPadding(dp(24),dp(32),dp(24),dp(24));setBackgroundColor(getColor(R.color.card_bg)) }
        fun label(text: String)=TextView(this).apply { this.text=text;textSize=18f;setTextColor(getColor(R.color.card_title));setPadding(dp(8),dp(12),dp(8),dp(12)) }
        root.addView(label(getString(if(single) R.string.widget_habit_name else R.string.widget_habits_name)))
        root.addView(label(getString(if(single) R.string.widget_habit_choose_one else R.string.widget_habit_choose_three)))
        val list=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL }
        val boxes=mutableListOf<CheckBox>()
        for(row in rows) {
            val key=row.getString("id")
            val check=CheckBox(this).apply { text=row.getString("name");isChecked=selected.contains(key);setPadding(dp(8),dp(8),dp(8),dp(8)) }
            boxes.add(check);list.addView(check)
            check.setOnCheckedChangeListener { _,checked ->
                if(checked) {
                    if(single) { selected.clear();boxes.filter{it!=check}.forEach{it.isChecked=false} }
                    if(selected.size >= if(single)1 else 3) { check.isChecked=false;return@setOnCheckedChangeListener }
                    if(!selected.contains(key)) selected.add(key)
                } else selected.remove(key)
            }
        }
        if(rows.isEmpty()) list.addView(label(getString(R.string.widget_habit_empty)))
        root.addView(ScrollView(this).apply { addView(list) },LinearLayout.LayoutParams(-1,0,1f))
        root.addView(Button(this).apply { text=getString(R.string.widget_habit_save);setOnClickListener {
            if(store.view()?.optString("workspaceId")!=workspace) { finish();return@setOnClickListener }
            store.select(id,selected);QuickEntry(this@HabitWidgetConfigure).update()
            setResult(RESULT_OK,Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,id));finish()
        } })
        selection=selected;setContentView(root)
    }
    private var selection= mutableListOf<String>()
    override fun onSaveInstanceState(state: Bundle) { state.putStringArrayList("selected",ArrayList(selection));super.onSaveInstanceState(state) }
}
