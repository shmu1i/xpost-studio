package studio.xpost.export

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.Density
import androidx.compose.ui.use
import org.jetbrains.skia.EncodedImageFormat
import studio.xpost.model.Post
import studio.xpost.platform.nowMs
import studio.xpost.ui.CardStyle
import studio.xpost.ui.ImageSource
import studio.xpost.ui.PostFrame
import kotlin.math.ceil

class ExportResult(
    val png: ByteArray,
    val width: Int,
    val height: Int,
    val layoutMs: Double,
    val renderMs: Double,
    val encodeMs: Double,
    val metaMs: Double,
)

/**
 * Renders [PostFrame] in its own offscreen [ImageComposeScene] (a CPU raster Skia surface,
 * independent of the on-screen WebGL canvas and of browser <canvas> size limits), then
 * encodes to PNG with Skia and adds tEXt/iTXt metadata.
 *
 * Two passes: a 1px-tall scene measures the unconstrained content height at the target
 * density, then a scene of exactly that size renders it.
 */
@OptIn(ExperimentalComposeUiApi::class)
fun exportPng(
    post: Post,
    style: CardStyle,
    fontFamily: FontFamily,
    resolver: FontFamily.Resolver,
    bitmaps: Map<String, ImageBitmap>,
    scale: Float,
    metadata: List<Pair<String, String>>,
): ExportResult {
    val density = Density(scale)
    val width = ceil(style.frameWidth.value * scale).toInt()
    val images = ImageSource { url -> url?.let { bitmaps[it] }?.let { BitmapPainter(it) } }
    val content: @Composable () -> Unit = {
        CompositionLocalProvider(LocalFontFamilyResolver provides resolver) {
            PostFrame(post, style, fontFamily, images)
        }
    }
    val t0 = nowMs()
    val height = ImageComposeScene(width, 1, density, content = content).use { it.calculateContentSize().height }
    val t1 = nowMs()
    val image = ImageComposeScene(width, height, density, content = content).use { it.render() }
    val t2 = nowMs()
    val encoded = image.encodeToData(EncodedImageFormat.PNG) ?: error("PNG encoding failed")
    val raw = encoded.bytes
    encoded.close()
    image.close()
    val t3 = nowMs()
    val chunks = metadata.map { (k, v) -> if (v.all { it.code < 128 }) Png.tEXt(k, v) else Png.iTXt(k, v) }
    val png = Png.insertAfterIhdr(raw, chunks)
    val t4 = nowMs()
    return ExportResult(png, width, height, t1 - t0, t2 - t1, t3 - t2, t4 - t3)
}
