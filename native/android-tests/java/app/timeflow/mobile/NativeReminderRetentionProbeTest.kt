package app.timeflow.mobile

import android.Manifest
import android.os.Bundle
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.timeflow.mobilehost.ReminderCenter
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Host-driven probe: seed, end the process, await the real alarm, end the
 * receiver process, inspect retention, then clean up. Not a force-stop test.
 * Skipped by normal test runs and refused on physical devices. */
@RunWith(AndroidJUnit4::class)
class NativeReminderRetentionProbeTest {
    @Test fun retentionProbe() {
        val phase = InstrumentationRegistry.getArguments().getString("lifelogRetentionProbe")
        assumeTrue(phase == "seed" || phase == "cleanup")
        assertTrue("Never run retention probes on a physical phone", isReminderTestEmulator())
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val center = ReminderCenter(context)
        val empty = JSONObject().put("items", JSONArray()).put("retain", JSONArray())
        center.reconcile(empty)
        center.setMode("standard")
        if (phase == "cleanup") return
        instrumentation.uiAutomation.grantRuntimePermission(context.packageName, Manifest.permission.POST_NOTIFICATIONS)
        instrumentation.uiAutomation.executeShellCommand("appops set ${context.packageName} SCHEDULE_EXACT_ALARM allow").use { descriptor ->
            android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor).use { it.readBytes() }
        }
        center.setMode("precise")
        val due = System.currentTimeMillis() + 15000
        val item = JSONObject().put("key", "qa-retention-probe").put("due", due)
            .put("title", "LifeLog synthetic retention probe").put("body", "Disposable emulator only")
        val result = center.reconcile(JSONObject().put("items", JSONArray().put(item)).put("retain", JSONArray()))
        assertEquals(1, result.getJSONArray("accepted").length())
        val evidence = JSONObject().put("due", due).put("id", ReminderCenter.reminderId(item))
        instrumentation.sendStatus(0, Bundle().apply { putString("stream", "RETENTION_PROBE $evidence\n") })
    }
}
