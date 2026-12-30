package app.timeflow.mobile

import android.content.Intent
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.timeflow.mobilehost.QuickEntry
import app.timeflow.mobilehost.R
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

/** One-shot isolated emulator fixture from check-android-habit-widgets seed-timers. */
@RunWith(AndroidJUnit4::class)
class TimerBackgroundTest {
    @Test fun remoteStopThenParallelTemplateKeepsPinnedTimerAndReviewsShortStop() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        require(context.packageName == "app.timeflow.mobile.habitwidgetqa65")
        require(android.os.Build.FINGERPRINT.contains("generic") || android.os.Build.MODEL.lowercase().contains("sdk"))
        val dir = File(context.applicationInfo.dataDir)
        val workspace = File(dir, "workspace")
        require(JSONObject(File(workspace, "manifest.json").readText()).getString("name") == "LifeLog Timer Widget QA")
        require(JSONObject(File(workspace, ".timeflow-local/state.json").readText()).isNull("remote"))
        val quick = QuickEntry(context)
        val store = quick.store
        store.publish(JSONObject(File(dir, "synthetic-widget.json").readText()))
        fun timers() = store.view()!!.getJSONObject("timers")
        fun row(i: Int) = timers().getJSONArray("rows").getJSONObject(i)
        val local = row(0).getString("id")
        val remote = row(1).getString("id")
        assertTrue(row(0).getBoolean("pinned"))
        assertTrue(row(1).getBoolean("remote"))
        val old = store.timerToken(timers().getJSONArray("commands").getJSONObject(1))!!
        fun click(index: Int?) = instrumentation.runOnMainSync {
            val root = quick.timerViews(2).apply(context, FrameLayout(context))
            val button = if (index == null) root.findViewById<View>(R.id.timer_add)
                else root.findViewById<ViewGroup>(R.id.timer_rows).getChildAt(index).findViewById(R.id.timer_stop)
            assertTrue(button.performClick())
        }
        fun until(label: String, check: () -> Boolean) {
            val deadline = System.currentTimeMillis() + 20000
            while (System.currentTimeMillis() < deadline) {
                if (store.peek(true) == null && check()) return
                Thread.sleep(100)
            }
            fail(label)
        }
        click(1)
        until("targeted remote stop") { timers().getInt("total") == 1 }
        assertEquals(local, row(0).getString("id"))
        assertFalse(store.accept(Intent("app.timeflow.WIDGET").setData(Uri.parse("lifelog-widget://action/$old"))))
        val entries = File(workspace, "entries").walkTopDown().filter { it.extension == "json" }.toList()
        fun body(id: String): JSONObject = entries.flatMap { file ->
            val day = JSONArray(file.readText())
            (0 until day.length()).map { day.getJSONObject(it) }
        }.single { it.getString("id") == id }
        assertTrue(body(local).isNull("endedAt"))
        assertFalse(body(remote).isNull("endedAt"))
        click(null)
        until("parallel template") { timers().getInt("total") == 2 }
        assertEquals(local, row(0).getString("id"))
        assertEquals("Template walk", row(1).getString("title"))
        val item = row(1)
        click(1)
        until("short stop handed to foreground") { store.peek(false)?.optString("entryId") == item.getString("id") }
        assertEquals(item.getString("startedAt"), store.peek(false)!!.getString("expectedStart"))
        assertEquals(2, timers().getInt("total"))
        assertTrue(body(local).isNull("endedAt"))
    }
}
