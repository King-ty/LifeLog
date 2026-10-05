package app.timeflow.mobile

import android.app.NotificationManager
import android.app.NotificationChannel
import android.app.AlarmManager
import android.app.Notification
import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.timeflow.mobilehost.ReminderCenter
import app.timeflow.mobilehost.ReminderStore
import app.timeflow.mobilehost.ReminderSettings
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.Before
import org.junit.After
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID

internal fun isReminderTestEmulator() = Build.HARDWARE == "ranchu" &&
    (Build.MODEL.startsWith("sdk_") || Build.MODEL.startsWith("Android SDK"))

// Run ONLY in the disposable TimeFlow QA emulator, with notification and exact
// alarm permissions enabled. Never attach this suite to a user's app data.
@RunWith(AndroidJUnit4::class)
class NativeReminderTest {
    private fun empty() = JSONObject().put("items", JSONArray()).put("retain", JSONArray())
    @Before fun isolatedEmulatorOnly() {
        assertTrue("Never run native reminder tests on a physical phone", isReminderTestEmulator())
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        instrumentation.uiAutomation.grantRuntimePermission(context.packageName, android.Manifest.permission.POST_NOTIFICATIONS)
        instrumentation.uiAutomation.executeShellCommand("appops set ${context.packageName} SCHEDULE_EXACT_ALARM allow").use { descriptor ->
            android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor).use { it.readBytes() }
        }
        ReminderCenter(context).reconcile(empty())
        ReminderCenter(context).setMode("standard")
    }
    @After fun clearSyntheticQueue() {
        if (!isReminderTestEmulator()) return
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        ReminderCenter(context).reconcile(empty())
        ReminderCenter(context).setMode("standard")
    }
    @Test fun aBlockedChannelIsNotReportedAsAuthorizedEvenWithTheRuntimeGrant() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        instrumentation.uiAutomation.grantRuntimePermission(context.packageName, android.Manifest.permission.POST_NOTIFICATIONS)
        val manager = context.getSystemService(NotificationManager::class.java)
        assertTrue(manager.areNotificationsEnabled())
        val blocked = "timeflow.qa.blocked." + UUID.randomUUID()
        val allowed = "timeflow.qa.allowed." + UUID.randomUUID()
        try {
            manager.createNotificationChannel(NotificationChannel(blocked, "QA blocked", NotificationManager.IMPORTANCE_NONE))
            manager.createNotificationChannel(NotificationChannel(allowed, "QA allowed", NotificationManager.IMPORTANCE_DEFAULT))
            assertFalse(ReminderCenter(context, blocked).notificationAllowed())
            assertFalse(ReminderCenter(context, blocked).status().getBoolean("authorized"))
            assertTrue(ReminderCenter(context, allowed).notificationAllowed())
        } finally {
            manager.deleteNotificationChannel(blocked)
            manager.deleteNotificationChannel(allowed)
        }
    }

    @Test fun explicitTestCanAlertAgainWithoutDuplicatingItsPrivateClearableCard() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val manager = context.getSystemService(NotificationManager::class.java)
        val channel = "timeflow.qa.presentation." + UUID.randomUUID()
        val tag = "timeflow.test"
        try {
            ReminderCenter(context, channel).sendTest("Synthetic presentation test", "Synthetic body")
            val postedDeadline = System.currentTimeMillis() + 3000
            while (manager.activeNotifications.none { it.tag == tag } && System.currentTimeMillis() < postedDeadline) Thread.sleep(50)
            val active = manager.activeNotifications.single { it.tag == tag }
            assertTrue(active.isClearable)
            assertEquals(Notification.VISIBILITY_PRIVATE, active.notification.visibility)
            assertTrue(active.notification.flags and Notification.FLAG_AUTO_CANCEL != 0)
            assertEquals(0, active.notification.flags and Notification.FLAG_ONLY_ALERT_ONCE)
            assertEquals(context.packageName, active.notification.contentIntent.creatorPackage)
            assertFalse(active.notification.extras.containsKey("appPackage"))
            assertEquals("Synthetic presentation test", active.notification.extras.getString("android.title"))
            assertEquals("Synthetic body", active.notification.extras.getString("android.text"))
            val report = ReminderCenter(context, channel).diagnosticReport()
            assertFalse(report.toString().contains("Synthetic"))
            val presentation = report.getJSONObject("presentation")
            assertEquals(NotificationManager.IMPORTANCE_HIGH, presentation.getInt("channelImportance"))
            assertTrue(presentation.isNull("bannerAllowed"))
            assertEquals(1, presentation.getInt("activeReminderCount"))
            ReminderCenter(context, channel).sendTest("Another synthetic test", "A second explicit request")
            val updatedDeadline = System.currentTimeMillis() + 3000
            while (manager.activeNotifications.singleOrNull { it.tag == tag }?.notification?.extras?.getString("android.title") != "Another synthetic test" && System.currentTimeMillis() < updatedDeadline) Thread.sleep(50)
            val updated = manager.activeNotifications.single { it.tag == tag }
            assertEquals("Another synthetic test", updated.notification.extras.getString("android.title"))
            assertEquals(0, updated.notification.flags and Notification.FLAG_ONLY_ALERT_ONCE)
            manager.cancel(tag, 1)
            val cancelledDeadline = System.currentTimeMillis() + 3000
            while (manager.activeNotifications.any { it.tag == tag } && System.currentTimeMillis() < cancelledDeadline) Thread.sleep(50)
            assertFalse(manager.activeNotifications.any { it.tag == tag })
        } finally {
            manager.cancel(tag, 1)
            manager.deleteNotificationChannel(channel)
        }
    }

    @Test fun systemSettingsOpenWithoutChangingNotificationAuthorization() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val before = ReminderCenter(context).notificationAllowed()
        try {
            ReminderSettings.open(context)
            val deadline = System.currentTimeMillis() + 5000
            while (instrumentation.uiAutomation.rootInActiveWindow?.packageName?.toString() != "com.android.settings" && System.currentTimeMillis() < deadline) Thread.sleep(100)
            assertEquals("com.android.settings", instrumentation.uiAutomation.rootInActiveWindow?.packageName?.toString())
            assertEquals(before, ReminderCenter(context).notificationAllowed())
        } finally {
            instrumentation.uiAutomation.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_BACK)
        }
    }

    @Test fun alarmIsDeliveredByTheOperatingSystemAndThenCancelled() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val queue = File(context.noBackupFilesDir, "reminder-queue.json")
        val original = if (queue.exists()) queue.readBytes() else null
        assertTrue("This test requires an empty isolated reminder queue", original == null || JSONObject(String(original)).length() == 0)
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        automation.grantRuntimePermission(context.packageName, android.Manifest.permission.POST_NOTIFICATIONS)
        automation.executeShellCommand("appops set ${context.packageName} SCHEDULE_EXACT_ALARM allow").use { descriptor ->
            android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor).use { it.readBytes() }
        }
        val center = ReminderCenter(context)
        assertTrue("Enable QA notification permission first", center.notificationAllowed())
        assertTrue("Enable QA exact alarm permission first", center.exactAllowed())
        val key = "qa-alarm-" + UUID.randomUUID()
        val due = System.currentTimeMillis() + 4000
        val item = JSONObject().put("key", key).put("due", due).put("title", key).put("body", "Synthetic native alarm test")
        val empty = JSONObject().put("items", JSONArray()).put("retain", JSONArray())
        val manager = context.getSystemService(NotificationManager::class.java)
        try {
            val result = center.reconcile(JSONObject().put("items", JSONArray().put(item)).put("retain", JSONArray()))
            assertEquals(key, result.getJSONArray("accepted").getString(0))
            val deadline = System.currentTimeMillis() + 12000
            while (System.currentTimeMillis() < deadline && manager.activeNotifications.none { it.notification.extras.getString("android.title") == key }) Thread.sleep(100)
            assertTrue("The OS alarm receiver should deliver a visible notification", manager.activeNotifications.any { it.notification.extras.getString("android.title") == key })
            val retained = center.reconcile(JSONObject().put("items", JSONArray()).put("retain", JSONArray().put(JSONObject().put("key", key).put("due", due))))
            assertEquals(0, retained.getJSONArray("accepted").length())
            assertTrue(manager.activeNotifications.any { it.notification.extras.getString("android.title") == key })
            center.reconcile(empty)
            assertFalse(manager.activeNotifications.any { it.notification.extras.getString("android.title") == key })
        } finally {
            center.reconcile(empty)
            if (original == null) queue.delete() else queue.writeBytes(original)
        }
    }

    @Test fun preciseAlarmIsReplacedOnEditRemovedOnCancelAndModeSurvivesReopen() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val center = ReminderCenter(context)
        val alarms = context.getSystemService(AlarmManager::class.java)
        val due = System.currentTimeMillis() + 120000
        val item = JSONObject().put("key", "qa-precise").put("due", due).put("title", "Private QA title").put("body", "Private QA body")
        center.setMode("precise")
        assertEquals("precise", ReminderCenter(context).mode())
        center.reconcile(JSONObject().put("items", JSONArray().put(item)).put("retain", JSONArray()))
        assertEquals(due, alarms.nextAlarmClock.triggerTime)
        val oldId = ReminderCenter.reminderId(item)
        item.put("due", due + 60000)
        center.reconcile(JSONObject().put("items", JSONArray().put(item)).put("retain", JSONArray()))
        assertEquals(due + 60000, alarms.nextAlarmClock.triggerTime)
        center.deliver(oldId) // A stale PendingIntent cannot revive a cancelled reminder.
        assertFalse(context.getSystemService(NotificationManager::class.java).activeNotifications.any { it.tag == oldId })
        center.setMode("standard")
        assertNull(alarms.nextAlarmClock)
        center.setMode("precise")
        assertEquals(due + 60000, alarms.nextAlarmClock.triggerTime)
        center.reconcile(empty())
        center.restore("boot")
        assertNull(alarms.nextAlarmClock)
        val report = center.diagnosticReport().toString()
        assertFalse(report.contains("Private QA")); assertFalse(report.contains("qa-precise"))
        assertTrue(center.diagnosticReport().getJSONArray("events").length() <= 96)
    }

    @Test fun preciseAlarmActuallyFiresThroughTheSystemReceiver() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val center = ReminderCenter(context)
        center.setMode("precise")
        val item = JSONObject().put("key", "qa-precise-delivery").put("due", System.currentTimeMillis() + 4000)
            .put("title", "QA precise delivery").put("body", "Synthetic reminder")
        val id = ReminderCenter.reminderId(item)
        center.reconcile(JSONObject().put("items", JSONArray().put(item)).put("retain", JSONArray()))
        val manager = context.getSystemService(NotificationManager::class.java)
        val deadline = System.currentTimeMillis() + 12000
        while (System.currentTimeMillis() < deadline && manager.activeNotifications.none { it.tag == id }) Thread.sleep(100)
        assertTrue("AlarmClock PendingIntent must reach our receiver", manager.activeNotifications.any { it.tag == id })
        assertTrue(manager.activeNotifications.single { it.tag == id }.notification.flags and Notification.FLAG_ONLY_ALERT_ONCE != 0)
        val events = center.diagnosticReport().getJSONArray("events")
        assertTrue((0 until events.length()).any {
            val row = events.getJSONObject(it)
            row.optString("id") == id && row.optString("event") == "submitted" && row.optString("source") == "alarm"
        })
    }

    @Test fun lockedBootPostsGenericOnceAndUnlockDoesNotPostAgain() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val de = context.createDeviceProtectedStorageContext().noBackupFilesDir
        val store = ReminderStore(de, { context.noBackupFilesDir }, { true })
        val item = JSONObject().put("key", "qa-locked").put("due", System.currentTimeMillis() - 1000)
            .put("title", "Private locked title").put("body", "Private locked body")
        val id = ReminderCenter.reminderId(item)
        store.replace(store.load(), JSONObject().put(id, item))
        val locked = ReminderCenter(context, ReminderCenter.CHANNEL) { false }
        locked.restore("locked_boot")
        val manager = context.getSystemService(NotificationManager::class.java)
        val first = manager.activeNotifications.first { it.tag == id }
        assertFalse(first.notification.extras.getString("android.title")!!.contains("Private"))
        assertFalse(first.notification.extras.getString("android.text")!!.contains("Private"))
        ReminderCenter(context).restore("boot")
        locked.restore("locked_boot")
        val second = manager.activeNotifications.first { it.tag == id }
        assertEquals(first.postTime, second.postTime)
        assertEquals(1, manager.activeNotifications.count { it.tag == id })
    }
}
