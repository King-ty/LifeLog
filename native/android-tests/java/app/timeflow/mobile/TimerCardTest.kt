package app.timeflow.mobile

import android.content.Intent
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.timeflow.mobilehost.QuickEntry
import app.timeflow.mobilehost.QuickEntryStore
import app.timeflow.mobilehost.R
import java.time.Instant
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class TimerCardTest {
    private val clock = Instant.now().minusSeconds(3600)
    private val workspace = "synthetic-workspace"
    private fun action(index: Int, delay: Long = 0) = JSONObject()
        .put("kind", "stop").put("workspaceId", workspace).put("entryId", "item-$index")
        .put("expectedStart", clock.plusSeconds(delay + index * 300L).toString())

    private fun view(order: List<Int> = listOf(0, 1, 2, 3), delay: Long = 0): JSONObject {
        val rows = JSONArray()
        val commands = JSONArray()
        order.forEachIndexed { slot, i ->
            val action = action(i, delay)
            commands.put(action)
            rows.put(JSONObject().put("title", "Session $i").put("device", if (i == 1) "Tablet" else "Here")
                .put("command", slot).put("pinned", i == 0).put("blocked", i == 3)
                .put("startedAt", action.getString("expectedStart")))
        }
        commands.put(JSONObject().put("kind", "start").put("workspaceId", workspace)
            .put("expectedIdle", false).put("templateId", "synthetic-template").put("expectedRevision", 10))
        return JSONObject().put("workspaceId", workspace).put("entryId", "item-" + order.first())
            .put("timers", JSONObject().put("rows", rows).put("commands", commands)
                .put("remaining", JSONArray((0..4).map { (6 - it).toString() + " more" }))
                .put("start", JSONObject().put("title", "Walk").put("command", 4)))
    }

    @Test fun immutableTargetsSurviveReorderAndReviewKeepsTheOriginalTap() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "timers-test-" + UUID.randomUUID()
        val store = QuickEntryStore(context, name)
        try {
            store.publish(view())
            val key = store.timerToken(action(1))!!
            val tap = Intent("app.timeflow.WIDGET").setData(Uri.parse("lifelog-widget://action/$key"))
            val start = store.timerToken(view().getJSONObject("timers").getJSONArray("commands").getJSONObject(4))!!
            store.publish(view(listOf(1, 3, 2, 0)))
            assertEquals(key, store.token())
            assertTrue(store.accept(tap, 1000, true))
            assertTrue(store.accept(tap, 2000, true))
            val item = store.peek(true)!!
            assertEquals("item-1", item.getString("entryId"))
            assertEquals(action(1).getString("expectedStart"), item.getString("expectedStart"))
            store.review(key)
            assertNull(store.peek(true))
            assertEquals("1970-01-01T00:00:01Z", QuickEntryStore(context, name).peek(false)!!.getString("at"))
            store.acknowledge(key)
            assertNull(store.peek())
            store.publish(view(delay = 1))
            assertFalse(store.accept(tap))
            assertNull(store.timerToken(action(1)))
            assertTrue(store.accept(Intent("app.timeflow.WIDGET").setData(Uri.parse("lifelog-widget://action/$start"))))
            assertEquals("synthetic-template", store.peek()!!.getString("templateId"))
            assertFalse(store.peek()!!.getBoolean("expectedIdle"))
        } finally { context.getSharedPreferences(name, 0).edit().clear().commit() }
    }

    @Test fun timersFitEachSizeAndExposeOnlyVisibleActions() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val prefs = context.getSharedPreferences("lifelog-widget", 0)
        val old = prefs.all.mapValues { it.value as String }
        try {
            val quick = QuickEntry(context)
            quick.store.publish(view())
            instrumentation.runOnMainSync {
                val density = context.resources.displayMetrics.density
                for ((limit, w, h) in listOf(Triple(1, 175, 150), Triple(2, 280, 150), Triple(4, 310, 248))) {
                    val root = quick.timerViews(limit).apply(context, FrameLayout(context))
                    val width = (w * density).toInt()
                    val height = (h * density).toInt()
                    root.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
                    root.layout(0, 0, width, height)
                    val rows = root.findViewById<ViewGroup>(R.id.timer_rows)
                    assertEquals(limit, rows.childCount)
                    assertTrue("Clipped rows at $w x $h", rows.getChildAt(limit - 1).bottom <= rows.height + 1)
                    assertEquals((6 - limit).toString() + " more", root.findViewById<TextView>(R.id.timer_overflow).text)
                    assertTrue(rows.getChildAt(0).findViewById<TextView>(R.id.timer_title).text.startsWith("★"))
                    if (limit > 1) assertEquals("Tablet", rows.getChildAt(1).findViewById<TextView>(R.id.timer_device).text)
                    assertEquals("+ Walk", root.findViewById<TextView>(R.id.timer_add).text)
                    val bitmap = android.graphics.Bitmap.createBitmap(width, height, android.graphics.Bitmap.Config.ARGB_8888)
                    root.draw(android.graphics.Canvas(bitmap))
                    java.io.File(context.cacheDir, "synthetic-timers-$limit.png").outputStream().use {
                        bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
                    }
                }
            }
        } finally {
            val edit = prefs.edit().clear()
            old.forEach { (k, v) -> edit.putString(k, v) }
            edit.commit()
        }
    }
}
