package app.timeflow.mobile

import androidx.core.content.FileProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.timeflow.mobilehost.DocumentIO
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.charset.CharacterCodingException
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class NativeDocumentTest {
    @Test fun providerRoundtripPreservesUnicodeAndShorterExportsTruncateOldBytes() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val file = File(context.cacheDir, "document-test-${UUID.randomUUID()}.json")
        file.writeText("old longer data that must not remain after replacing the document")
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        try {
            val text = "{\"说明\":\"离线恢复 🌊\"}\n"
            DocumentIO.write(context.contentResolver, uri, text)
            assertEquals(text, DocumentIO.read(context.contentResolver, uri))
            assertArrayEquals(text.toByteArray(Charsets.UTF_8), file.readBytes())
            DocumentIO.write(context.contentResolver, uri, "{}")
            assertEquals("{}", DocumentIO.read(context.contentResolver, uri))
            assertEquals(2L, file.length())
        } finally { file.delete() }
    }

    @Test fun malformedOrOversizedImportsFailWithoutChangingTheSourceDocument() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val file = File(context.cacheDir, "document-invalid-${UUID.randomUUID()}.json")
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        try {
            val malformed = byteArrayOf(0x7b, 0x22, 0xe4.toByte(), 0xb8.toByte())
            file.writeBytes(malformed)
            try {
                DocumentIO.read(context.contentResolver, uri)
                fail("A truncated UTF-8 character must not be silently replaced")
            } catch (_: CharacterCodingException) { }
            assertArrayEquals(malformed, file.readBytes())
            file.writeText("123456789")
            try {
                DocumentIO.read(context.contentResolver, uri, maxBytes = 8)
                fail("The byte bound must hold even without trusting provider metadata")
            } catch (_: IllegalStateException) { }
            assertEquals("123456789", file.readText())
            assertEquals("123456789", DocumentIO.read(context.contentResolver, uri, maxBytes = 9))
        } finally { file.delete() }
    }
}
