package app.timeflow.mobile

import android.widget.FrameLayout
import androidx.core.graphics.Insets
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.timeflow.mobilehost.MobileInsets
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class MobileInsetsTest {
    @Test fun keyboardAndCutoutUseMaximumInsetAndClearOnDismissal() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.runOnMainSync {
            val view = FrameLayout(instrumentation.targetContext)
            val bars = WindowInsetsCompat.Type.systemBars()
            val ime = WindowInsetsCompat.Type.ime()
            val cutout = WindowInsetsCompat.Type.displayCutout()
            val visible = WindowInsetsCompat.Builder()
                .setInsets(bars, Insets.of(0, 30, 0, 24))
                .setInsets(cutout, Insets.of(40, 0, 0, 0))
                .setInsets(ime, Insets.of(0, 0, 0, 320)).build()
            val forwarded = MobileInsets.apply(view, visible)
            assertEquals(320, view.paddingBottom)
            assertEquals(30, view.paddingTop)
            assertEquals(40, view.paddingLeft)
            assertEquals(Insets.NONE, forwarded.getInsets(bars or ime or cutout))
            val hidden = WindowInsetsCompat.Builder().setInsets(bars, Insets.of(0, 30, 0, 24)).build()
            MobileInsets.apply(view, hidden)
            assertEquals(24, view.paddingBottom)
            assertEquals(0, view.paddingLeft)
        }
    }
}
