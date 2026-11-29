@file:OptIn(ExperimentalWasmJsInterop::class)

package studio.xpost.export

import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import org.jetbrains.skia.Bitmap
import org.jetbrains.skia.ColorAlphaType
import org.jetbrains.skia.ColorType
import org.jetbrains.skia.Image
import org.jetbrains.skia.ImageInfo
import studio.xpost.style.BackdropPainter
import studio.xpost.style.ShaderSpec
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/**
 * Export-time backdrop renderer: runs the same wallpaper program on the GPU (WebGL2, translated
 * from SkSL in bridge.js) for exactly the region being drawn, and writes the pixels straight into
 * a Skia bitmap. Skia's CPU interpreter needs ~30 µs per pixel for these shaders; the GPU needs
 * a few ms per strip. Returns false (brush fallback) when WebGL2 is unavailable.
 */
object GlBackdrop : BackdropPainter {
    /** Size of the device surface being rendered (the current strip scene). */
    var deviceWidth = 0
    var deviceHeight = 0

    override fun paint(scope: DrawScope, spec: ShaderSpec): Boolean = with(scope) {
        var ok = false
        drawIntoCanvas { canvas ->
            val nc = canvas.nativeCanvas
            // Only translation is expected here (density is applied in dp->px, not as a canvas scale).
            val m = nc.localToDeviceAsMatrix33.mat
            if (m[0] != 1f || m[4] != 1f || m[1] != 0f || m[3] != 0f) return@drawIntoCanvas
            val tx = m[2]; val ty = m[5]
            val x0 = max(0f, floor(-tx)).toInt()
            val y0 = max(0f, floor(-ty)).toInt()
            val x1 = min(size.width, ceil(-tx + deviceWidth)).toInt()
            val y1 = min(size.height, ceil(-ty + deviceHeight)).toInt()
            if (x1 <= x0 || y1 <= y0) { ok = true; return@drawIntoCanvas }
            val w = x1 - x0
            val h = y1 - y0
            val bmp = Bitmap()
            bmp.allocPixels(ImageInfo(w, h, ColorType.RGBA_8888, ColorAlphaType.OPAQUE))
            val pm = bmp.peekPixels() ?: run { bmp.close(); return@drawIntoCanvas }
            val uniforms = spec.uniforms(size.width, size.height).joinToString(",", "[", "]") { (k, v) -> "[\"$k\",[${v.joinToString(",")}]]" }
            val g0 = studio.xpost.platform.nowMs()
            ok = glRender(spec.key, spec.source, uniforms, x0, y0, w, h, pm.addr, pm.rowBytes)
            Stats.gl += studio.xpost.platform.nowMs() - g0
            pm.close()
            if (ok) {
                bmp.notifyPixelsChanged()
                val img = Image.makeFromBitmap(bmp)
                nc.drawImage(img, x0.toFloat(), y0.toFloat())
                img.close()
            }
            bmp.close()
        }
        ok
    }
}

private fun glRender(key: String, source: String, uniforms: String, x: Int, y: Int, w: Int, h: Int, ptr: Int, rowBytes: Int): Boolean =
    js("window.XPS.glRender(key, source, uniforms, x, y, w, h, ptr, rowBytes)")
