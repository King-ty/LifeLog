package app.timeflow.mobile

import android.content.Context
import android.content.ContextWrapper
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.timeflow.mobilehost.CredentialVault
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.KeyStore
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class NativeStorageTest {
    @Test fun encryptedCredentialsSurviveReopenAndRejectTamperingWithoutPlaintextFallback() {
        val base = InstrumentationRegistry.getInstrumentation().targetContext
        val directory = File(base.cacheDir, "vault-test-" + UUID.randomUUID()).apply { mkdirs() }
        val context = object : ContextWrapper(base) { override fun getNoBackupFilesDir() = directory }
        val alias = "timeflow.test." + UUID.randomUUID()
        try {
            val vault = CredentialVault(context, alias)
            assertNull(vault.read())
            val value = JSONObject().put("token", "synthetic-keystore-test-token").put("remembered", true)
                .put("key", "github:qa/repo:qa").put("generation", "test-generation")
            vault.write(value)
            val file = File(directory, "github-credentials.aes")
            assertFalse(file.readText().contains("synthetic-keystore-test-token"))
            assertEquals(value.toString(), CredentialVault(context, alias).read()!!.toString())
            val good = file.readText()
            val envelope = JSONObject(good)
            val ciphertext = android.util.Base64.decode(envelope.getString("data"), android.util.Base64.NO_WRAP)
            ciphertext[0] = (ciphertext[0].toInt() xor 1).toByte()
            file.writeText(envelope.put("data", android.util.Base64.encodeToString(ciphertext, android.util.Base64.NO_WRAP)).toString())
            try { vault.read(); fail("Tampered ciphertext must fail closed") } catch (_: java.security.GeneralSecurityException) { }
            file.writeText(good)
            assertEquals("synthetic-keystore-test-token", vault.read()!!.getString("token"))
            vault.write(JSONObject().put("remembered", false).put("token", ""))
            assertNull(CredentialVault(context, alias).read())
            assertFalse(file.exists())
        } finally {
            directory.deleteRecursively()
            KeyStore.getInstance("AndroidKeyStore").apply { load(null); deleteEntry(alias) }
        }
    }
}
