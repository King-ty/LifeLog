package app.timeflow.mobile

import android.app.*
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.timeflow.mobilehost.*
import org.json.*
import org.junit.Test
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.runner.RunWith

/** Host-driven permission-revocation probe. Android intentionally kills this
 * instrumentation process when exact-alarm access is revoked. */
@RunWith(AndroidJUnit4::class)
class NativeEnhancedRevocationProbeTest {
    @Test fun stage() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("lifelogEnhancedProbe") == "revoke")
        assertTrue(isReminderTestEmulator())
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val center = ReminderCenter(context)
        val events = center.actions(); val ids = JSONArray()
        for (i in 0 until events.length()) ids.put(events.getJSONObject(i).getString("id"))
        center.acknowledge(ids)
        center.setEnhanced(true); center.setMode("precise")
        val item = JSONObject().put("key", "synthetic-revocation").put("title", "Synthetic revocation")
            .put("body", "Synthetic probe").put("due", System.currentTimeMillis() + 2000)
        center.reconcile(JSONObject().put("workspaceId", "synthetic-workspace").put("items", JSONArray().put(item)).put("retain", JSONArray()))
        val deadline = SystemClock.elapsedRealtime() + 12000
        while (center.strongItems().isEmpty() && SystemClock.elapsedRealtime() < deadline) Thread.sleep(100)
        assertFalse(center.strongItems().isEmpty())
        // Host revokes access only after independently observing the actual FGS.
        Thread.sleep(60000)
        error("Host did not revoke exact-alarm access")
    }
}
