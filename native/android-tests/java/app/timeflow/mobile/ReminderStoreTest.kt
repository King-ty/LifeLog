package app.timeflow.mobile

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.timeflow.mobilehost.ReminderCenter
import app.timeflow.mobilehost.ReminderStore
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class ReminderStoreTest {
    private fun isolated(work: (File, File) -> Unit) {
        val directory = File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, "reminder-store-" + UUID.randomUUID())
        val de = File(directory, "device").apply { mkdirs() }
        val ce = File(directory, "credential").apply { mkdirs() }
        try { work(de, ce) } finally { directory.deleteRecursively() }
    }
    private fun item(name: String, due: Long = 2000000000000) = JSONObject().put("key", "secret-key-$name")
        .put("title", "private-title-$name").put("body", "private-body-$name").put("due", due)
    private fun queue(item: JSONObject) = JSONObject().put(ReminderCenter.reminderId(item), item)

    @Test fun legacyMigrationSeparatesPrivateTextAndLockedRestoreNeverReadsCredentialStorage() = isolated { de, ce ->
        val row = item("legacy"); val id = ReminderCenter.reminderId(row)
        File(ce, "reminder-queue.json").writeText(queue(row).toString())
        val store = ReminderStore(de, { ce }, { true })
        val root = store.load()
        assertEquals(row.getLong("due"), root.getJSONObject("items").getJSONObject(id).getLong("due"))
        assertEquals(row.getString("title"), store.details(root).getJSONObject(id).getString("title"))
        assertFalse(File(ce, "reminder-queue.json").exists())
        val disk = File(de, "reminder-index-v1.json").readText()
        assertFalse(disk.contains("private-")); assertFalse(disk.contains("secret-key"))
        val locked = ReminderStore(de, { error("Must not access CE before unlock") }, { false })
        val pending = locked.load()
        pending.getJSONObject("items").getJSONObject(id).put("delivered", true)
        locked.saveIndex(pending)
        assertTrue(store.load().getJSONObject("items").getJSONObject(id).getBoolean("delivered"))
        assertEquals(row.getString("body"), store.details(store.load()).getJSONObject(id).getString("body"))
    }
    @Test fun interruptedPreparationKeepsOldGenerationAndCommittedReplacementRemovesOldIds() = isolated { de, ce ->
        val store = ReminderStore(de, { ce }, { true })
        val a = item("a"); val b = item("b")
        val first = store.replace(store.load(), queue(a))
        val interrupted = ReminderStore(de, { ce }, { true }) { stage -> if (stage == "payload-written") error("Simulated crash") }
        try { interrupted.replace(first, queue(b)); fail("Should stop before commit") } catch (_: IllegalStateException) { }
        val reopened = store.load()
        assertTrue(reopened.getJSONObject("items").has(ReminderCenter.reminderId(a)))
        assertEquals("private-title-a", store.details(reopened).getJSONObject(ReminderCenter.reminderId(a)).getString("title"))
        val committed = store.replace(reopened, queue(b))
        assertFalse(committed.getJSONObject("items").has(ReminderCenter.reminderId(a)))
        assertEquals(1, File(ce, "reminder-payloads").listFiles()!!.size)
        assertEquals(0, store.replace(committed, JSONObject()).getJSONObject("items").length())
        assertEquals(0, ReminderStore(de, { error("CE locked") }, { false }).load().getJSONObject("items").length())
    }
    @Test fun interruptedLegacyMigrationDoesNotDeleteTheOnlyQueue() = isolated { de, ce ->
        val original = queue(item("migration")).toString()
        val legacy = File(ce, "reminder-queue.json").apply { writeText(original) }
        val store = ReminderStore(de, { ce }, { true }) { error("Before commit") }
        try { store.load(); fail("Expected migration interruption") } catch (_: IllegalStateException) { }
        assertEquals(original, legacy.readText())
        assertEquals(1, ReminderStore(de, { ce }, { true }).load().getJSONObject("items").length())
    }
    @Test fun unchangedReconciliationDoesNotRewritePayloadAndCorruptionDoesNotResetState() = isolated { de, ce ->
        val store = ReminderStore(de, { ce }, { true })
        val root = store.replace(store.load(), queue(item("stable")))
        val again = store.replace(root, queue(item("stable")))
        assertEquals(root.getString("generation"), again.getString("generation"))
        val index = File(de, "reminder-index-v1.json")
        index.writeText("broken")
        try { store.load(); fail("Corrupt index must be visible") } catch (_: org.json.JSONException) { }
        assertEquals("broken", index.readText())
    }
    @Test fun crashAfterCommitUsesNewPayloadAndNeverRestoresTheOldGeneration() = isolated { de, ce ->
        val store = ReminderStore(de, { ce }, { true })
        val previous = store.replace(store.load(), queue(item("old")))
        val next = item("new")
        val interrupted = ReminderStore(de, { ce }, { true }) { if (it == "index-committed") error("After commit") }
        try { interrupted.replace(previous, queue(next)); fail("Expected interrupted cleanup") } catch (_: IllegalStateException) { }
        val recovered = store.load()
        assertEquals(1, recovered.getJSONObject("items").length())
        assertTrue(recovered.getJSONObject("items").has(ReminderCenter.reminderId(next)))
        assertEquals("private-body-new", store.details(recovered).getJSONObject(ReminderCenter.reminderId(next)).getString("body"))
    }
}
