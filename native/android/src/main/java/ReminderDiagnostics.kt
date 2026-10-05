package app.timeflow.mobilehost

import android.util.AtomicFile
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Bounded, device-local timing evidence. Never records notification text or errors' messages. */
class ReminderDiagnostics(directory: File) {
    private val file = AtomicFile(File(directory, "reminder-diagnostics-v1.json"))
    fun read(): JSONArray = try {
        JSONArray(file.openRead().bufferedReader().use { it.readText() })
    } catch (_: Exception) { JSONArray() }
    fun record(event: String, source: String, id: String? = null, due: Long? = null, error: Exception? = null) {
        val row = JSONObject().put("at", System.currentTimeMillis()).put("event", event).put("source", source)
        if (id != null && Regex("timeflow\\.[a-f0-9]{64}").matches(id)) row.put("id", id)
        if (due != null) row.put("due", due)
        if (error != null) row.put("error", error.javaClass.simpleName)
        Log.i("LifeLogReminder", row.toString())
        try {
            val old = read(); val next = JSONArray()
            for (i in maxOf(0, old.length() - 95) until old.length()) next.put(old.getJSONObject(i))
            next.put(row)
            file.baseFile.parentFile?.mkdirs()
            val stream = file.startWrite()
            try { stream.write(next.toString().toByteArray(Charsets.UTF_8)); file.finishWrite(stream) }
            catch (e: Exception) { file.failWrite(stream); throw e }
        } catch (_: Exception) { /* Diagnostics must not prevent a notification. */ }
    }
}
