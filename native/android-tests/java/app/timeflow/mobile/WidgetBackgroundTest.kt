package app.timeflow.mobile

import android.app.Activity
import android.app.Application
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.timeflow.mobilehost.QuickEntry
import app.timeflow.mobilehost.R as HostR
import app.timeflow.mobilehost.QuickEntryStore
import app.timeflow.mobilehost.WidgetActionReceiver
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Only the existing emulator-only fixture; never runs against the daily app. */
@RunWith(AndroidJUnit4::class)
class WidgetBackgroundTest {
    @Test fun actionsCommitWithoutStartingAnyActivity() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        require(context.packageName == "app.timeflow.mobile.habitwidgetqa65")
        require(android.os.Build.FINGERPRINT.contains("generic") || android.os.Build.MODEL.lowercase().contains("sdk"))
        val root = File(context.applicationInfo.dataDir,"workspace")
        require(JSONObject(File(root,"manifest.json").readText()).getString("name")=="LifeLog Habit Widget QA")
        require(JSONObject(File(root,".timeflow-local/state.json").readText()).isNull("remote"))
        val store = QuickEntryStore(context)
        var activities = 0
        val app = context.applicationContext as Application
        val observer = object : Application.ActivityLifecycleCallbacks {
            override fun onActivityCreated(a:Activity,b:Bundle?) { activities++ }
            override fun onActivityStarted(a:Activity) { activities++ }
            override fun onActivityResumed(a:Activity) { activities++ }
            override fun onActivityPaused(a:Activity) {}
            override fun onActivityStopped(a:Activity) {}
            override fun onActivitySaveInstanceState(a:Activity,b:Bundle) {}
            override fun onActivityDestroyed(a:Activity) {}
        }
        app.registerActivityLifecycleCallbacks(observer)
        fun row(kind:String):JSONObject {
            val snapshot = checkNotNull(store.view()) {
                "Run check-android-habit-widgets.mjs with ready before starting the background test"
            }
            val rows=snapshot.getJSONObject("habits").getJSONArray("rows")
            return (0 until rows.length()).map{rows.getJSONObject(it)}.first{it.getString("kind")==kind}
        }
        fun until(check:()->Boolean) {
            val end=System.currentTimeMillis()+12000
            while(System.currentTimeMillis()<end) { if(check()) return;Thread.sleep(100) }
            assertTrue("Background worker did not converge",check())
        }
        fun tap(token:String, habit:Boolean=true) {
            context.sendBroadcast(Intent(context,WidgetActionReceiver::class.java).setAction(if(habit)"app.timeflow.HABIT_WIDGET" else "app.timeflow.WIDGET")
                .setData(Uri.parse("lifelog-widget://${if(habit)"habit" else "action"}/$token")))
        }
        try {
            val initial=row("quantity").getDouble("value")
            val first=store.habitToken(row("quantity"))!!
            tap(first);tap(first)
            until { row("quantity").getDouble("value")==initial+250 && store.peek(true)==null }
            Thread.sleep(300)
            assertEquals(initial+250,row("quantity").getDouble("value"),0.001)
            tap(store.habitToken(row("quantity"),true)!!)
            until { row("quantity").getDouble("value")==initial && store.peek(true)==null }
            if(row("check").optBoolean("blocked") && store.habitToken(row("check"),true)!=null) {
                tap(store.habitToken(row("check"),true)!!);until{!row("check").optBoolean("blocked")}
            }
            tap(store.habitToken(row("check"))!!)
            until { row("check").optBoolean("complete") && store.peek(true)==null }
            tap(store.habitToken(row("check"),true)!!)
            until { !row("check").optBoolean("complete") && store.peek(true)==null }
            tap(store.habitToken(row("duration"))!!)
            until { row("duration").getString("action")=="habit-stop" && store.peek(true)==null }
            // Simulate a tap at the minute boundary using the durable mailbox.
            // The published timestamp is the start from the first tap.
            val habitStop = store.habitToken(row("duration"))!!
            val stopIntent = Intent("app.timeflow.HABIT_WIDGET").setData(Uri.parse("lifelog-widget://habit/$habitStop"))
            val began = java.time.Instant.parse(store.view()!!.getString("startedAt")).toEpochMilli()
            assertTrue(store.accept(stopIntent, began + 60000, true))
            tap(habitStop)
            until { row("duration").getString("action")=="habit-start" && store.peek(true)==null }
            tap(store.token()!!,false)
            until { !store.view()!!.isNull("entryId") && store.peek(true)==null }
            val short = store.token()!!
            tap(short, false)
            until { store.peek(false)?.optString("id") == short && store.peek(true) == null }
            assertEquals(store.view()!!.getString("entryId"), store.peek(false)!!.getString("entryId"))
            store.acknowledge(short) // Explicitly continue, then make a valid stop.
            val start = java.time.Instant.parse(store.view()!!.getString("startedAt")).toEpochMilli()
            val intent = Intent("app.timeflow.WIDGET").setData(Uri.parse("lifelog-widget://action/$short"))
            assertTrue(store.accept(intent, start + 60000, true))
            tap(short, false)
            until { store.view()!!.isNull("entryId") && store.peek(true)==null }
            assertEquals("A widget mutation must never create or foreground an Activity",0,activities)
            // These are the actual card PendingIntents, not just direct broadcasts.
            InstrumentationRegistry.getInstrumentation().runOnMainSync {
                val remote=QuickEntry(context).habitViews(false)
                val view=remote.apply(context,android.widget.FrameLayout(context))
                view.findViewById<android.view.View>(HostR.id.habit_action1).performClick()
            }
            until { row("quantity").getDouble("value")==initial+250 && store.peek(true)==null }
            assertEquals(0,activities)
            tap(store.habitToken(row("quantity"),true)!!)
            until { row("quantity").getDouble("value")==initial && store.peek(true)==null }
        } finally { app.unregisterActivityLifecycleCallbacks(observer) }
    }
}
