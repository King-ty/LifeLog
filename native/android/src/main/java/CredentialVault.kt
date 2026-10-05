package app.timeflow.mobilehost

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

// The encrypted file lives outside automatic Android backups. The AES key never
// leaves Android Keystore, so a copied file cannot become a plaintext fallback.
class CredentialVault(context: Context, private val alias: String = "timeflow.github.v1") {
    private val credentials = AtomicFile(File(context.noBackupFilesDir, "github-credentials.aes"))
    private val vaultLock = Any()
    private fun key(create: Boolean): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        check(create) { "Missing vault key" }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true).build())
        }.generateKey()
    }
    fun read(): JSONObject? = synchronized(vaultLock) {
        if (!credentials.baseFile.exists()) return@synchronized null
        val envelope = JSONObject(credentials.openRead().bufferedReader().use { it.readText() })
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, Base64.decode(envelope.getString("iv"), Base64.NO_WRAP)))
        cipher.updateAAD("timeflow.github.v1".toByteArray())
        JSONObject(String(cipher.doFinal(Base64.decode(envelope.getString("data"), Base64.NO_WRAP)), Charsets.UTF_8))
    }
    fun write(value: JSONObject) = synchronized(vaultLock) {
        if (!value.optBoolean("remembered") || value.optString("token").isEmpty()) {
            credentials.delete()
            check(!credentials.baseFile.exists())
            return@synchronized
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key(true)); cipher.updateAAD("timeflow.github.v1".toByteArray())
        val envelope = JSONObject().put("iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
            .put("data", Base64.encodeToString(cipher.doFinal(value.toString().toByteArray(Charsets.UTF_8)), Base64.NO_WRAP))
        val stream = credentials.startWrite()
        try { stream.write(envelope.toString().toByteArray()); credentials.finishWrite(stream) }
        catch (e: Exception) { credentials.failWrite(stream); throw e }
    }
}
