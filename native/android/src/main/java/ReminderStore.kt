package app.timeflow.mobilehost

import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.util.UUID

/** Caller holds ReminderCenter.lock. The DE index is the single commit point;
 * private text is an immutable CE generation, never a second mutable queue. */
class ReminderStore(
    deviceDirectory: File,
    private val privateDirectory: () -> File,
    private val unlocked: () -> Boolean,
    private val checkpoint: (String) -> Unit = {}
) {
    private val index = AtomicFile(File(deviceDirectory, "reminder-index-v1.json"))
    private val generationPattern = Regex("[a-f0-9-]{36}")
    private fun exists(file: AtomicFile) = file.baseFile.exists() || File(file.baseFile.path + ".bak").exists()
    private fun read(file: AtomicFile) = JSONObject(file.openRead().bufferedReader().use { it.readText() })
    private fun write(file: AtomicFile, value: JSONObject) {
        file.baseFile.parentFile?.mkdirs()
        val stream = file.startWrite()
        try { stream.write(value.toString().toByteArray(Charsets.UTF_8)); file.finishWrite(stream) }
        catch (e: Exception) { file.failWrite(stream); throw e }
    }
    private fun empty() = JSONObject().put("schema", 1).put("mode", "standard").put("generation", "").put("items", JSONObject())
    fun load(): JSONObject {
        if (exists(index)) return read(index).also {
            require(it.getInt("schema") == 1)
            require(it.getString("mode") in listOf("standard", "precise"))
            require(it.getString("generation").isEmpty() || generationPattern.matches(it.getString("generation")))
            it.getJSONObject("items")
        }
        if (unlocked()) {
            val legacy = AtomicFile(File(privateDirectory(), "reminder-queue.json"))
            if (exists(legacy)) {
                val result = replace(empty(), read(legacy))
                legacy.delete() // Only after the new index is durable.
                return result
            }
        }
        return empty()
    }
    fun details(root: JSONObject): JSONObject {
        check(unlocked()) { "Credential storage is locked" }
        val generation = root.getString("generation")
        if (generation.isEmpty()) return JSONObject()
        require(generationPattern.matches(generation))
        return read(AtomicFile(File(privateDirectory(), "reminder-payloads/$generation.json")))
    }
    fun saveIndex(root: JSONObject) { write(index, root) }
    fun replace(previous: JSONObject, fullItems: JSONObject): JSONObject {
        check(unlocked())
        val items = JSONObject(); val payload = JSONObject()
        fullItems.keys().forEach { id ->
            require(Regex("timeflow\\.[a-f0-9]{64}").matches(id))
            val item = fullItems.getJSONObject(id)
            val due = item.getLong("due"); require(due > 0)
            val indexItem = JSONObject().put("due", due).put("delivered", item.optBoolean("delivered"))
            for (field in listOf("snoozedUntil", "dismissed", "strongUntil", "strongSession"))
                if (item.has(field)) indexItem.put(field, item.get(field))
            items.put(id, indexItem)
            payload.put(id, JSONObject().put("key", item.getString("key"))
                .put("title", item.getString("title")).put("body", item.getString("body"))
                .put("workspaceId", item.optString("workspaceId")).put("taskId", item.optString("taskId")))
        }
        if (items.toString() == previous.getJSONObject("items").toString() &&
            payload.toString() == details(previous).toString()) return previous
        val generation = UUID.randomUUID().toString()
        val directory = File(privateDirectory(), "reminder-payloads")
        write(AtomicFile(File(directory, "$generation.json")), payload)
        checkpoint("payload-written")
        val next = JSONObject(previous.toString()).put("schema", 1).put("mode", previous.getString("mode"))
            .put("generation", generation).put("items", items)
        saveIndex(next)
        checkpoint("index-committed")
        // Failure to collect orphan generations cannot roll back an acknowledged queue.
        directory.listFiles()?.filter { it.name.endsWith(".json") &&
            generationPattern.matches(it.name.removeSuffix(".json")) && it.name != "$generation.json" }
            ?.forEach { it.delete() }
        return next
    }
}
