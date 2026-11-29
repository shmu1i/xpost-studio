package studio.xpost.data

import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withTimeoutOrNull
import org.jetbrains.skia.Bitmap
import org.jetbrains.skia.Canvas
import org.jetbrains.skia.ColorAlphaType
import org.jetbrains.skia.ColorType
import org.jetbrains.skia.Image
import org.jetbrains.skia.ImageInfo
import org.jetbrains.skia.Paint
import org.jetbrains.skia.Rect
import org.jetbrains.skia.SamplingMode
import studio.xpost.platform.fetchBytes
import studio.xpost.style.PaletteExtractor
import studio.xpost.style.PaletteInfo
import studio.xpost.ui.card.ImageSource

/**
 * Loads images through the same-origin media proxy and decodes them with Skia once. The decoded
 * bitmaps feed both the live preview and the export, so both always show the same pixels.
 */
class ImageStore(private val api: Api) : ImageSource {
    private val ready = mutableStateMapOf<String, ImageBitmap>()
    private val skia = mutableMapOf<String, Image>()
    private val pending = mutableMapOf<String, CompletableDeferred<Image?>>()

    override fun bitmap(url: String): ImageBitmap? = ready[url]

    suspend fun load(url: String): Image? {
        skia[url]?.let { return it }
        pending[url]?.let { return it.await() }
        val d = CompletableDeferred<Image?>()
        pending[url] = d
        val img = try {
            val bytes = fetchBytes(api.media(url))
            Image.makeFromEncoded(bytes)
        } catch (e: Throwable) { null }
        if (img != null) {
            skia[url] = img
            ready[url] = img.toComposeImageBitmap()
        }
        pending.remove(url)
        d.complete(img)
        return img
    }

    /** Loads all [urls] concurrently; waits at most [timeoutMs] (missing images just stay blank). */
    suspend fun loadAll(urls: Collection<String>, timeoutMs: Long = 15_000) {
        withTimeoutOrNull(timeoutMs) { coroutineScope { urls.distinct().map { async { load(it) } }.awaitAll() } }
    }

    fun isLoaded(url: String) = skia.containsKey(url)

    /** Dominant colors of an already loaded image, from a 48x48 downscale. */
    fun palette(url: String): PaletteInfo? {
        val img = skia[url] ?: return null
        val n = 48
        val bmp = Bitmap()
        bmp.allocPixels(ImageInfo(n, n, ColorType.RGBA_8888, ColorAlphaType.UNPREMUL))
        val canvas = Canvas(bmp)
        canvas.drawImageRect(img, Rect.makeWH(img.width.toFloat(), img.height.toFloat()), Rect.makeWH(n.toFloat(), n.toFloat()), SamplingMode.LINEAR, Paint(), true)
        val px = bmp.readPixels() ?: return null
        bmp.close()
        return PaletteInfo(PaletteExtractor.extract(px, n, n))
    }
}

