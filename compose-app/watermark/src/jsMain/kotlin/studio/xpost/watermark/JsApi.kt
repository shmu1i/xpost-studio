package studio.xpost.watermark

import org.khronos.webgl.ArrayBuffer
import org.khronos.webgl.Int8Array

// ES-module API for the admin page and the export Web Worker (no DOM access at import time).
// Pixel buffers are wrapped as Int8Array views (Kotlin/JS ByteArray), never copied.

private fun view(rgba: dynamic): ByteArray =
    Int8Array(rgba.buffer.unsafeCast<ArrayBuffer>(), rgba.byteOffset.unsafeCast<Int>(), rgba.length.unsafeCast<Int>()).unsafeCast<ByteArray>()

/** Returns null or { exportId, confidence, cellPx }. */
@JsExport
fun decodeWatermark(rgba: dynamic, width: Int, height: Int): dynamic {
    val r = Watermark.decode(view(rgba), width, height) ?: return null
    val o: dynamic = js("({})")
    o.exportId = r.exportId
    o.confidence = r.confidence
    o.cellPx = r.cellPx
    return o
}

/** Same semantics as Watermark.embed; modifies `rgba` in place. */
@JsExport
fun embedWatermark(rgba: dynamic, width: Int, height: Int, y0: Int, fullHeight: Int, exportId: String, cellPx: Int) {
    Watermark.embed(view(rgba), width, height, y0, fullHeight, exportId, cellPx)
}

@JsExport
fun cellPxFor(scale: Double): Int = Watermark.cellPxFor(scale.toFloat())

@JsExport
fun stripAlign(cellPx: Int): Int = Watermark.stripAlign(cellPx)
