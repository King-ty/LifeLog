package app.timeflow.mobilehost

import android.view.View
import androidx.core.graphics.Insets
import androidx.core.view.WindowInsetsCompat

object MobileInsets {
    fun apply(view: View, insets: WindowInsetsCompat): WindowInsetsCompat {
        val types = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
        val safe = insets.getInsets(types)
        view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
        // Preserve dispatch (including keyboard dismissal) for newer WebViews,
        // without letting them apply the same safe-area padding a second time.
        return WindowInsetsCompat.Builder(insets).setInsets(types, Insets.NONE).build()
    }
}
