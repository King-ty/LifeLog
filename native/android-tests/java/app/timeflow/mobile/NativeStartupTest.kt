package app.timeflow.mobile

import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.timeflow.mobilehost.LifeLogApplication
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class NativeStartupTest {
    @Test fun libraryCanLoadBeforeTheFirstActivityOnAnArm64Emulator() {
        assertTrue(Build.HARDWARE == "ranchu" && Build.SUPPORTED_ABIS.first() == "arm64-v8a")
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        assertTrue(context.applicationContext is LifeLogApplication)
        System.loadLibrary("timeflow_desktop")
    }
}
