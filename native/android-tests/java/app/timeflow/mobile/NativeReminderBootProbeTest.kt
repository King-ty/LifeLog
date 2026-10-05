package app.timeflow.mobile

import android.app.NotificationManager
import android.os.Bundle
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.timeflow.mobilehost.ReminderCenter
import app.timeflow.mobilehost.R
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Explicit two-phase probe, ONLY for a disposable emulator. Seed, reboot with
 * an emulator-only PIN, wait past due without unlocking, then unlock and check.
 * Regular instrumentation runs skip this probe; no real device can run it. */
@RunWith(AndroidJUnit4::class)
class NativeReminderBootProbeTest {
    @Test fun bootProbe() {
        val phase = InstrumentationRegistry.getArguments().getString("lifelogDirectBootProbe")
        assumeTrue(phase == "seed" || phase == "check")
        assertTrue("Never run this probe on a physical phone", isReminderTestEmulator())
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val center = ReminderCenter(context)
        val empty = JSONObject().put("items", JSONArray()).put("retain", JSONArray())
        if (phase == "seed") {
            instrumentation.uiAutomation.grantRuntimePermission(context.packageName, android.Manifest.permission.POST_NOTIFICATIONS)
            instrumentation.uiAutomation.executeShellCommand("appops set ${context.packageName} SCHEDULE_EXACT_ALARM allow").use { descriptor ->
                android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor).use { it.readBytes() }
            }
            center.reconcile(empty)
            center.setMode("precise")
            val due = System.currentTimeMillis() + 120000
            val item = JSONObject().put("key", "qa-direct-boot-probe").put("due", due)
                .put("title", "Private boot probe title").put("body", "Private boot probe body")
            assertEquals(1, center.reconcile(JSONObject().put("items", JSONArray().put(item)).put("retain", JSONArray()))
                .getJSONArray("accepted").length())
            instrumentation.sendStatus(0, Bundle().apply { putString("stream", "QA alarm due=$due id=${ReminderCenter.reminderId(item)}\n") })
        } else {
            val events = center.diagnosticReport().getJSONArray("events")
            val rows = (0 until events.length()).map { events.getJSONObject(it) }
            val lockedBoot = rows.last { it.optString("event") == "restore" && it.optString("source") == "locked_boot" }
            val submissions = rows.filter { it.optString("event") == "submitted" && it.getLong("at") >= lockedBoot.getLong("at") }
            assertEquals("Boot and unlock must not duplicate the reminder", 1, submissions.size)
            val submitted = submissions.single()
            val delay = submitted.getLong("at") - submitted.getLong("due")
            assertTrue("The emulator must deliver within 5 seconds, actual=$delay", delay in 0..5000)
            val notification = context.getSystemService(NotificationManager::class.java).activeNotifications.single { it.tag == submitted.getString("id") }
            assertEquals(context.getString(R.string.reminder_locked_title), notification.notification.extras.getString("android.title"))
            assertEquals(context.getString(R.string.reminder_locked_body), notification.notification.extras.getString("android.text"))
            center.restore("boot")
            assertEquals(notification.postTime, context.getSystemService(NotificationManager::class.java).activeNotifications.single { it.tag == notification.tag }.postTime)
            instrumentation.sendStatus(0, Bundle().apply { putString("stream", "QA Direct Boot delay=${delay}ms; generic text; no duplicate after unlock\n") })
            center.reconcile(empty)
            center.setMode("standard")
        }
    }
}
