package app.timeflow.mobilehost

import android.app.Application
import android.os.Build
import android.system.Os

class LifeLogApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // Some ARM64 SDK images advertise SVE2 but fault on the SVE instruction
        // used during OpenSSL initialization. Set the process-local override
        // before either the activity or a cold widget loads the native library.
        if (Build.HARDWARE == "ranchu" &&
            Build.SUPPORTED_ABIS.firstOrNull() == "arm64-v8a" &&
            (Build.MODEL.startsWith("sdk_") || Build.MODEL.startsWith("Android SDK"))
        ) {
            Os.setenv("OPENSSL_armcap", "0", false)
        }
    }
}
