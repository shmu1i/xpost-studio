package studio.xpost.data

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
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
    /** Bumped whenever an image arrives (state: a background pre-render restarts with the new pixels). */
    var version by androidx.compose.runtime.mutableIntStateOf(0)
        private set

    override fun bitmap(url: String): ImageBitmap? = ready[url]

    suspend fun load(url: String): Image? {
        skia[url]?.let { return it }
        pending[url]?.let { return it.await() }
        val d = CompletableDeferred<Image?>()
        pending[url] = d
        val img = try {
            val bytes = if (url.startsWith("local:")) localBytes(url) ?: error("missing") else fetchBytes(api.media(url))
            Image.makeFromEncoded(bytes)
        } catch (e: Throwable) { null }
        if (img != null) {
            skia[url] = img
            ready[url] = img.toComposeImageBitmap()
            version++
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

    /**
     * Forgets every decoded image not in [keep] (the current post's images and the recents' avatars),
     * so memory stays flat over many posts in one tab. Native memory is released a few seconds later,
     * once nothing on screen can still be drawing the old bitmaps.
     */
    fun retainOnly(keep: Set<String>, scope: kotlinx.coroutines.CoroutineScope) {
        val drop = skia.keys.filter { it !in keep && !it.startsWith("local:") }
        if (drop.isEmpty()) return
        val imgs = drop.mapNotNull { skia.remove(it) }
        drop.forEach { ready.remove(it) }
        scope.launch { kotlinx.coroutines.delay(8_000); imgs.forEach { runCatching { it.close() } } }
    }

    /**
     * Stores a picked image (an avatar) on this device: center-cropped to a [size] px square PNG in
     * localStorage, so it survives reloads and never leaves the browser. Returns its "local:" key.
     */
    @OptIn(kotlin.io.encoding.ExperimentalEncodingApi::class)
    fun putLocal(bytes: ByteArray, size: Int = 256): String? {
        val src = runCatching { Image.makeFromEncoded(bytes) }.getOrNull() ?: return null
        val side = minOf(src.width, src.height)
        val n = minOf(size, side)
        val surface = org.jetbrains.skia.Surface.makeRasterN32Premul(n, n)
        surface.canvas.drawImageRect(
            src, Rect.makeXYWH(((src.width - side) / 2).toFloat(), ((src.height - side) / 2).toFloat(), side.toFloat(), side.toFloat()),
            Rect.makeWH(n.toFloat(), n.toFloat()), SamplingMode.LINEAR, Paint(), true,
        )
        val img = surface.makeImageSnapshot()
        val png = img.encodeToData(org.jetbrains.skia.EncodedImageFormat.PNG)?.bytes ?: return null
        val key = "local:" + studio.xpost.platform.randomId(10)
        studio.xpost.platform.storageSet("xps:img:$key", kotlin.io.encoding.Base64.encode(png))
        skia[key] = img
        ready[key] = img.toComposeImageBitmap()
        version++
        return key
    }

    @OptIn(kotlin.io.encoding.ExperimentalEncodingApi::class)
    private fun localBytes(key: String): ByteArray? =
        studio.xpost.platform.storageGet("xps:img:$key")?.let { runCatching { kotlin.io.encoding.Base64.decode(it) }.getOrNull() }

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

