package app.timeflow.mobilehost

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicBoolean

/** Loaded without creating a Tauri Activity. Uses the very same Rust Store. */
object WidgetStorage {
    init { System.loadLibrary("timeflow_desktop") }
    @JvmStatic external fun perform(root: String, input: String): String
}

/** Explicit, non-exported widget PendingIntents; no service or wake lock. */
class WidgetActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action !in listOf("app.timeflow.HABIT_WIDGET", "app.timeflow.WIDGET")) return
        val pending = goAsync()
        val ended = AtomicBoolean(false)
        val handler = Handler(Looper.getMainLooper())
        val finish = { if (ended.compareAndSet(false, true)) pending.finish() }
        // Every broadcast releases its own lease within Android's deadline,
        // even if several taps are queued behind a slow or failed transaction.
        handler.postDelayed({ finish() }, 9000)
        try {
            if (!QuickEntryStore(context).accept(intent, background = true)) {
                Toast.makeText(context, if (intent.action == "app.timeflow.WIDGET") R.string.widget_timer_stale else R.string.widget_habit_stale, Toast.LENGTH_LONG).show()
                finish()
                return
            }
            WidgetActionRunner.drain(context.applicationContext) { finish() }
        } catch (_: Exception) {
            Toast.makeText(context, R.string.widget_background_failed, Toast.LENGTH_LONG).show()
            finish()
        }
    }
}

/** One short-lived, offline WebView executes the packaged shared TS. It never
 * attaches to a window. Destroyed on success, failure, or an 8-second deadline.
 * The persistent mailbox + shared receipts recover a killed/timed-out worker. */
object WidgetActionRunner {
    private val main = Handler(Looper.getMainLooper())
    private var running = false
    private val listeners = mutableListOf<() -> Unit>()
    fun drain(context: Context, finished: () -> Unit = {}) {
        main.post {
            listeners.add(finished)
            if (!running) next(context)
        }
    }
    private fun complete() {
        running = false
        val callbacks = listeners.toList(); listeners.clear()
        callbacks.forEach { it() }
    }
    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun next(context: Context) {
        val quick = QuickEntry(context)
        val request = quick.store.peek(true)
        if (request == null) { complete(); return }
        running = true
        val active = AtomicBoolean(true)
        var web: WebView? = null
        val start = android.os.SystemClock.elapsedRealtime()
        fun close(error: String? = null, continueQueue: Boolean = true) {
            if (!active.getAndSet(false)) return
            main.post {
                web?.removeJavascriptInterface("LifeLogWidget")
                web?.destroy(); web = null
                if (error != null) Toast.makeText(context, error, Toast.LENGTH_LONG).show()
                android.util.Log.i("LifeLogWidget", "background ${if(error==null) "saved" else "failed"} in ${android.os.SystemClock.elapsedRealtime()-start}ms")
                if (continueQueue) next(context) else complete()
            }
        }
        val deadline = Runnable { close(context.getString(R.string.widget_background_failed), false) }
        main.postDelayed(deadline, 8000)
        try {
            val source = context.assets.open("lifelog-widget-worker.js").bufferedReader().use { it.readText() }
            val digest = java.security.MessageDigest.getInstance("SHA-256").digest(source.toByteArray()).joinToString("") { "%02x".format(it) }
            check(digest == context.assets.open("lifelog-widget-worker.sha256").bufferedReader().use { it.readText().trim() })
            val root = File(context.applicationInfo.dataDir, "workspace").absolutePath
            val input = JSONObject().put("request", request)
                .put("locale", quick.store.view()?.optString("locale")?.takeIf { it in listOf("en", "zh-CN") } ?: if(context.resources.configuration.locales[0].language=="zh") "zh-CN" else "en")
                .put("systemZone", TimeZone.getDefault().id)
            val bridge = object {
                @JavascriptInterface fun call(raw: String): String {
                    if (!active.get()) return JSONObject().put("error", context.getString(R.string.widget_background_failed)).toString()
                    return try {
                        val op = JSONObject(raw).getString("operation")
                        if (op == "input") JSONObject().put("value", input).toString()
                        else if (op in listOf("rule", "read", "commit", "catalog", "index", "indexPage", "select", "record")) WidgetStorage.perform(root, raw)
                        else JSONObject().put("error", "Invalid widget operation").toString()
                    } catch (_: Throwable) { JSONObject().put("error", context.getString(R.string.widget_background_failed)).toString() }
                }
                @JavascriptInterface fun finish(raw: String) {
                    if (!active.get()) return
                    try {
                        val result = JSONObject(raw)
                        val error = result.optString("error").takeIf { it.isNotEmpty() }
                        if (error == null) {
                            quick.publish(result.getJSONObject("view"))
                            quick.store.acknowledge(request.getString("id"))
                            context.sendBroadcast(Intent(context.packageName+".WIDGET_SAVED").setPackage(context.packageName))
                        } else if (result.optBoolean("review")) {
                            quick.store.review(request.getString("id"))
                            context.sendBroadcast(Intent(context.packageName+".WIDGET_SAVED").setPackage(context.packageName).putExtra("review", true))
                            main.removeCallbacks(deadline)
                            close(context.getString(R.string.widget_timer_review))
                            return
                        } else if (!result.optBoolean("retryable")) quick.store.acknowledge(request.getString("id"))
                        main.removeCallbacks(deadline)
                        close(error, error == null || !result.optBoolean("retryable"))
                    } catch (_: Throwable) { close(context.getString(R.string.widget_background_failed), false) }
                }
            }
            web = WebView(context).apply {
                settings.javaScriptEnabled = true
                settings.allowFileAccess = false
                settings.allowContentAccess = false
                settings.blockNetworkLoads = true
                settings.domStorageEnabled = false
                settings.databaseEnabled = false
                addJavascriptInterface(bridge, "LifeLogWidget")
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
                    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = WebResourceResponse("text/plain", "UTF-8", ByteArrayInputStream(ByteArray(0)))
                    override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean {
                        close(context.getString(R.string.widget_background_failed), false)
                        return true // A worker renderer failure must not crash the app.
                    }
                    override fun onPageFinished(view: WebView, url: String) {
                        if(active.get()) view.evaluateJavascript(source, null)
                    }
                }
                loadDataWithBaseURL("https://lifelog-widget.invalid/", "<!doctype html><html><head><meta charset='utf-8'></head><body></body></html>", "text/html", "UTF-8", null)
            }
        } catch (_: Throwable) { close(context.getString(R.string.widget_background_failed), false) }
    }
}
