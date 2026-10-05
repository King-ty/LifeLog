package app.timeflow.mobile

import android.app.*
import android.content.Context
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.timeflow.mobilehost.*
import org.json.*
import org.junit.*
import org.junit.Assert.*
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class NativeEnhancedReminderTest {
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private val center get() = ReminderCenter(context)
    private val manager get() = context.getSystemService(NotificationManager::class.java)
    private fun request(vararg items: JSONObject) = JSONObject().put("workspaceId", "synthetic-workspace")
        .put("items", JSONArray(items.toList())).put("retain", JSONArray())
    private fun item(key: String, due: Long = System.currentTimeMillis() + 1800) = JSONObject()
        .put("key", key).put("due", due).put("title", "Synthetic $key").put("body", "Synthetic body")
        .put("taskId", "synthetic-task-$key")
    private fun drain() { val actions = center.actions(); val ids = JSONArray()
        for (i in 0 until actions.length()) ids.put(actions.getJSONObject(i).getString("id"))
        center.acknowledge(ids)
    }
    private fun until(timeout: Long = 7000, check: () -> Boolean) {
        val end = SystemClock.elapsedRealtime() + timeout
        while (!check() && SystemClock.elapsedRealtime() < end) Thread.sleep(60)
        assertTrue("Condition not met within $timeout ms", check())
    }
    private fun card(id: String) = manager.activeNotifications.singleOrNull { it.tag == id }
    @Before fun setup() {
        assertTrue("Synthetic emulator only", isReminderTestEmulator())
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        automation.grantRuntimePermission(context.packageName, android.Manifest.permission.POST_NOTIFICATIONS)
        automation.executeShellCommand("appops set ${context.packageName} SCHEDULE_EXACT_ALARM allow").use {
            android.os.ParcelFileDescriptor.AutoCloseInputStream(it).use { stream -> stream.readBytes() }
        }
        drain(); center.reconcile(request()); center.setEnhanced(false); center.setMode("precise")
    }
    @After fun cleanup() {
        if (!isReminderTestEmulator()) return
        drain(); center.reconcile(request()); center.setEnhanced(false); center.setMode("standard")
        until { manager.activeNotifications.none { it.id == EnhancedReminderService.NOTIFICATION } }
    }
    @Test fun defaultsOffAndNotificationActionsPersistBeforeRendererAcknowledges() {
        assertFalse(center.enhanced())
        val row = item("actions"); val id = ReminderCenter.reminderId(row)
        center.reconcile(request(row)); until { card(id) != null }
        val buttons = card(id)!!.notification.actions
        assertEquals(3, buttons.size)
        buttons[0].actionIntent.send() // Actual notification PendingIntent: Got it.
        until { center.actions().length() == 1 }
        assertTrue(card(id) == null)
        val event = ReminderCenter(context).actions().getJSONObject(0)
        assertEquals("dismiss", event.getString("kind")); assertEquals("synthetic-workspace", event.getString("workspaceId"))
        assertTrue(center.reconcile(request()).getBoolean("pendingActions"))
        assertFalse(center.act(id, "complete")) // Stale completion cannot override Got it.
        center.acknowledge(JSONArray().put(event.getString("id")))
        assertFalse(center.reconcile(request()).optBoolean("pendingActions"))
    }
    @Test fun snoozeQueuesWithoutAServiceAndRestoresItsNewTimeAfterReopen() {
        center.setEnhanced(true)
        val row = item("snooze"); val id = ReminderCenter.reminderId(row)
        center.reconcile(request(row)); until { center.strongItems().containsKey(id) && manager.activeNotifications.any { it.id == EnhancedReminderService.NOTIFICATION } }
        val displayed = card(id)!!.notification
        assertFalse("Internal service lifetime must not appear as an event countdown", displayed.extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER))
        assertEquals("Synthetic body", displayed.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        assertTrue(displayed.`when` <= System.currentTimeMillis())
        card(id)!!.notification.actions[1].actionIntent.send()
        until { center.actions().length() == 1 && center.strongItems().isEmpty() }
        until { manager.activeNotifications.none { it.id == EnhancedReminderService.NOTIFICATION } }
        val event = center.actions().getJSONObject(0)
        val due = event.getLong("snoozedUntil")
        assertTrue(due > System.currentTimeMillis() + 590000)
        ReminderCenter(context).restore("boot")
        assertEquals(due, context.getSystemService(AlarmManager::class.java).nextAlarmClock.triggerTime)
        assertNull(card(id)); assertFalse(center.act(id, "snooze"))
    }
    @Test fun simultaneousRemindersKeepIndependentDeadlinesAndCancelWithoutRevivingOldActions() {
        center.setEnhanced(true)
        val due = System.currentTimeMillis() + 1800
        val a = item("parallel-a", due); val b = item("parallel-b", due)
        val aId = ReminderCenter.reminderId(a); val bId = ReminderCenter.reminderId(b)
        center.reconcile(request(a,b)); until { center.strongItems().size == 2 && card(aId) != null && card(bId) != null }
        val deadlines = center.strongItems()
        center.deliver(aId); center.deliver(bId)
        assertEquals(deadlines, center.strongItems())
        assertTrue(center.act(aId, "dismiss")); drain()
        val retain = JSONArray().put(JSONObject().put("key", b.getString("key")).put("due", due))
        center.reconcile(request().put("retain", retain))
        assertEquals(setOf(bId), center.strongItems().keys)
        assertFalse(center.act(aId, "complete"))
        center.reconcile(request())
        until { center.strongItems().isEmpty() && manager.activeNotifications.none { it.id == EnhancedReminderService.NOTIFICATION } }
        assertNull(card(bId)); center.deliver(bId); assertNull(card(bId))
    }
    @Test fun sixtySecondWindowExpiresAndTurningOffNeverMarksReminderHandled() {
        center.setEnhanced(true)
        val row = item("timeout"); val id = ReminderCenter.reminderId(row)
        center.reconcile(request(row)); until { center.strongItems().containsKey(id) }
        val deadline = center.strongItems().getValue(id)
        until(66000) { manager.activeNotifications.none { it.id == EnhancedReminderService.NOTIFICATION } && SystemClock.elapsedRealtime() >= deadline }
        assertTrue(center.strongItems().isEmpty()); assertEquals(0, center.actions().length())
        assertNotNull(card(id)); assertFalse(card(id)!!.notification.extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER))
        center.setEnhanced(false); assertFalse(ReminderCenter(context).enhanced())
    }
    @Test fun activeDisableReleasesTheWindowWithoutDismissing() {
        center.setEnhanced(true)
        val row = item("disable"); val id = ReminderCenter.reminderId(row)
        center.reconcile(request(row)); until { center.strongItems().containsKey(id) }
        center.setEnhanced(false)
        until { manager.activeNotifications.none { it.id == EnhancedReminderService.NOTIFICATION } }
        assertNotNull(card(id)); assertEquals(0, center.actions().length())
    }
}
