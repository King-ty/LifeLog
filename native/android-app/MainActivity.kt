package app.timeflow.mobile

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsControllerCompat
import app.timeflow.mobilehost.MobileInsets

class MainActivity : TauriActivity() {
    override fun onNewIntent(intent: Intent) {
        // Android may restore the old task before delivering a widget tap.
        // Tauri forwards only to plugins that already exist; preserve the new
        // intent so TimeFlowPlugin.load can consume it after a cold recreation.
        setIntent(intent)
        super.onNewIntent(intent)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        val content = findViewById<View>(android.R.id.content)
        content.setBackgroundColor(android.graphics.Color.rgb(248, 249, 253))
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = true
            isAppearanceLightNavigationBars = true
        }
        // Android 16 may still ship an older WebView without CSS safe-area/IME
        // support. Resize the native container and zero only handled insets.
        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            MobileInsets.apply(view, insets)
        }
        ViewCompat.requestApplyInsets(content)
    }
}
