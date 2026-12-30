package app.timeflow.mobilehost

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.ActivityResult
import androidx.appcompat.app.AppCompatActivity
import app.tauri.annotation.*
import app.tauri.plugin.*
import org.json.JSONObject

@InvokeArg
class OperationArgs { var operation: String = ""; var payload: String = "{}" }

@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications")])
class TimeFlowPlugin(private val activity: Activity) : Plugin(activity) {
    private var view: WebView? = null
    private val widgetSaved = object : android.content.BroadcastReceiver() {
        override fun onReceive(context: android.content.Context, intent: Intent) {
            emit(if (intent.getBooleanExtra("review", false)) "timeflow-quick-entry" else "timeflow-changed")
        }
    }
    private var fileBusy = false
    private var exportContents: String? = null
    private var archiveFile: java.io.File? = null
    private var openRequested = false
    private val vault = CredentialVault(activity)
    private val network = activity.getSystemService(ConnectivityManager::class.java)
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private val reminders = ReminderCenter(activity)
    private val quickEntry = QuickEntry(activity)
    private val fileWork = java.util.concurrent.Executors.newSingleThreadExecutor()

    private fun emit(name: String, detail: String = "null") {
        activity.runOnUiThread { view?.evaluateJavascript("window.dispatchEvent(new CustomEvent(${JSONObject.quote(name)},{detail:$detail}))", null) }
    }
    private fun online(): Boolean = network.activeNetwork != null
    override fun load(webView: WebView) {
        view = webView
        androidx.core.content.ContextCompat.registerReceiver(activity, widgetSaved,
            android.content.IntentFilter(activity.packageName+".WIDGET_SAVED"), androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED)
        WidgetActionRunner.drain(activity.applicationContext)
        (activity as AppCompatActivity).onBackPressedDispatcher.addCallback(activity, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { emit("timeflow-back") }
        })
        networkCallback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { emit("timeflow-network", online().toString()) }
            override fun onLost(network: Network) { emit("timeflow-network", online().toString()) }
        }.also { network.registerDefaultNetworkCallback(it) }
        onNewIntent(activity.intent)
    }
    override fun onPause() { emit("pagehide") }
    override fun onResume() { WidgetActionRunner.drain(activity.applicationContext); emit("pageshow"); emit("timeflow-network", online().toString()) }
    override fun onNewIntent(intent: Intent) {
        val accepted = runCatching { quickEntry.store.accept(intent) }.getOrDefault(false)
        if (accepted) {
            // Mailbox is durable before notifying JS. Do not process the same
            // Activity launch again on recreation; retries use the mailbox.
            intent.action = Intent.ACTION_MAIN
            emit("timeflow-quick-entry")
        } else if (intent.action == "app.timeflow.HABIT_WIDGET") {
            intent.action = Intent.ACTION_MAIN
            runCatching { quickEntry.store.accept(Intent("app.timeflow.HABITS")) }
            activity.runOnUiThread { android.widget.Toast.makeText(activity, R.string.widget_habit_stale, android.widget.Toast.LENGTH_LONG).show() }
            emit("timeflow-quick-entry")
        }
        intent.getStringExtra("timeflow-complete-reminder")?.let { id ->
            try { reminders.act(id, "complete") }
            catch (e: Exception) { reminders.recordFailure("complete", e) }
            intent.removeExtra("timeflow-complete-reminder")
        }
        if (intent.getBooleanExtra("timeflow-open-reminders", false)) {
            openRequested = true
            intent.removeExtra("timeflow-open-reminders")
            emit("timeflow-open-reminders")
        }
    }
    override fun onDestroy(activity: AppCompatActivity) {
        networkCallback?.let { network.unregisterNetworkCallback(it) }
        activity.unregisterReceiver(widgetSaved)
        networkCallback = null; view = null
        // Finish a document already being written instead of truncating it.
        fileWork.shutdown()
    }
    private fun resolve(invoke: Invoke, result: JSONObject = JSONObject()) { invoke.resolve(JSObject(result.toString())) }
    @Command
    fun perform(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(OperationArgs::class.java)
            val payload = JSONObject(args.payload)
            when (args.operation) {
                "credentialRead" -> resolve(invoke, JSONObject().put("value", vault.read() ?: JSONObject.NULL))
                "credentialWrite" -> { vault.write(payload.getJSONObject("value")); resolve(invoke) }
                "network" -> resolve(invoke, JSONObject().put("value", online()))
                "background" -> { activity.moveTaskToBack(true); resolve(invoke) }
                "takeOpen" -> { val value = openRequested; openRequested = false; resolve(invoke, JSONObject().put("value", value)) }
                "widgetPublish" -> { quickEntry.publish(payload.getJSONObject("view")); resolve(invoke) }
                "widgetPeek" -> resolve(invoke, JSONObject().put("value", quickEntry.store.peek(false) ?: JSONObject.NULL))
                "widgetAck" -> { quickEntry.store.acknowledge(payload.getString("id")); resolve(invoke) }
                "widgetPin" -> resolve(invoke, JSONObject().put("value", quickEntry.pin(payload.optString("kind", "timer"))))
                "status" -> resolve(invoke, reminders.status())
                "reminderMode" -> resolve(invoke, JSONObject().put("value",
                    if (payload.has("value")) reminders.setMode(payload.getString("value")) else reminders.mode()))
                "reminderEnhanced" -> resolve(invoke, JSONObject().put("value",
                    if (payload.has("value")) reminders.setEnhanced(payload.getBoolean("value")) else reminders.enhanced()))
                "reminderActions" -> resolve(invoke, JSONObject().put("actions", reminders.actions()))
                "reminderActionsAck" -> { reminders.acknowledge(payload.getJSONArray("ids")); resolve(invoke) }
                "reminderDiagnostics" -> resolve(invoke, reminders.diagnosticReport())
                "notificationSettings" -> { ReminderSettings.open(activity); resolve(invoke) }
                "authorize" -> {
                    if (Build.VERSION.SDK_INT >= 33 && activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                        requestPermissionForAlias("notifications", invoke, "permissionResult")
                    } else if (!reminders.notificationAllowed()) {
                        // The runtime grant alone does not re-enable a blocked channel.
                        // This explicit button opens system settings; a declined runtime
                        // permission callback still just reports the user's decision.
                        ReminderSettings.open(activity)
                        resolve(invoke, reminders.status())
                    } else authorizeAlarm(invoke)
                }
                "send" -> { reminders.sendTest(payload.getString("title"), payload.getString("body")); resolve(invoke) }
                "reconcile" -> resolve(invoke, reminders.reconcile(payload))
                "exportFile", "importFile" -> {
                    if (fileBusy) { invoke.reject("file.operation"); return }; fileBusy = true
                    val saving = args.operation == "exportFile"
                    val archive = payload.optString("archivePath").takeIf { it.isNotBlank() }?.let { path ->
                        val file = java.io.File(path).canonicalFile
                        if (file.parentFile?.name != "zip-staging" || !file.path.startsWith(activity.cacheDir.canonicalPath + java.io.File.separator) || !file.isFile) {
                            fileBusy = false; invoke.reject("file.operation"); return
                        }
                        file
                    }
                    archiveFile = archive
                    exportContents = if (saving) payload.getString("contents") else null
                    val intent = Intent(if (saving) Intent.ACTION_CREATE_DOCUMENT else Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                    intent.type = if (archive != null) "application/zip" else if (saving && payload.getString("name").endsWith(".txt")) "text/plain" else if (saving && payload.getString("name").endsWith(".csv")) "text/csv" else "application/json"
                    if (saving) intent.putExtra(Intent.EXTRA_TITLE, payload.getString("name"))
                    else { intent.type = "*/*"; intent.putExtra(Intent.EXTRA_MIME_TYPES, if (archive != null) arrayOf("application/zip", "application/x-zip-compressed", "application/octet-stream") else arrayOf("application/json", "text/plain", "application/octet-stream")) }
                    try { startActivityForResult(invoke, intent, "fileResult") }
                    catch (e: Exception) { fileBusy = false; archiveFile = null; exportContents = null; throw e }
                }
                else -> invoke.reject("mobile.operation")
            }
        } catch (e: Exception) {
            // Keep the JS contract stable, but never swallow the native cause.
            android.util.Log.w("LifeLog", "mobile operation failed", e)
            invoke.reject("mobile.operation")
        }
    }
    @PermissionCallback
    fun permissionResult(invoke: Invoke) { authorizeAlarm(invoke) }
    private fun authorizeAlarm(invoke: Invoke) {
        try {
            if (reminders.notificationAllowed() && !reminders.exactAllowed() && Build.VERSION.SDK_INT >= 31) {
                activity.startActivity(Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:${activity.packageName}")))
            }
            resolve(invoke, reminders.status())
        } catch (_: Exception) { invoke.reject("notification.unavailable") }
    }
    @ActivityCallback
    fun fileResult(invoke: Invoke, result: ActivityResult) {
        val contents = exportContents; exportContents = null
        val archive = archiveFile; archiveFile = null
        if (result.resultCode != Activity.RESULT_OK) {
            fileBusy = false
            if (contents != null) invoke.reject("file.cancelled")
            else resolve(invoke, JSONObject().put("value", JSONObject.NULL))
            return
        }
        // Activity callbacks run on the UI thread. A cloud document provider or
        // a large backup must not freeze navigation while reading/writing bytes.
        try {
            fileWork.execute {
                val response = try {
                    val uri = result.data?.data ?: error("No document")
                    if (archive != null) {
                        DocumentIO.transferArchive(activity.contentResolver, uri, archive, contents != null)
                        JSONObject().put("value", "zip")
                    } else if (contents != null) {
                        DocumentIO.write(activity.contentResolver, uri, contents)
                        JSONObject()
                    } else {
                        JSONObject().put("value", DocumentIO.read(activity.contentResolver, uri))
                    }
                } catch (_: Exception) { null }
                activity.runOnUiThread {
                    // Release before settling the promise: a follow-up export may start
                    // immediately after the first one completes.
                    fileBusy = false
                    if (response == null) invoke.reject("file.operation") else resolve(invoke, response)
                }
            }
        } catch (_: java.util.concurrent.RejectedExecutionException) {
            fileBusy = false; invoke.reject("file.operation")
        }
    }
}
