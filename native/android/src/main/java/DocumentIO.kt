package app.timeflow.mobilehost

import android.content.ContentResolver
import android.net.Uri
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction

/** Called on the file worker, including for slow/cloud-backed SAF providers. */
object DocumentIO {
    const val MAX_IMPORT_BYTES = 64 * 1024 * 1024

    fun read(resolver: ContentResolver, uri: Uri, maxBytes: Int = MAX_IMPORT_BYTES): String {
        require(maxBytes in 0..MAX_IMPORT_BYTES)
        val stream = resolver.openInputStream(uri) ?: error("No input")
        val bytes = stream.use { input ->
            val output = ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                check(output.size() + count <= maxBytes)
                output.write(buffer, 0, count)
            }
            output.toByteArray()
        }
        return Charsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(bytes)).toString()
    }

    fun write(resolver: ContentResolver, uri: Uri, contents: String) {
        val stream = resolver.openOutputStream(uri, "wt") ?: error("No output")
        stream.use { it.write(contents.toByteArray(Charsets.UTF_8)); it.flush() }
    }
}
