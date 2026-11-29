package studio.xpost.watermark

import kotlin.math.PI
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

data class WatermarkResult(val exportId: String, val confidence: Double, val cellPx: Int)

/**
 * Invisible, tiled spread-spectrum watermark in luminance (format "XS1").
 *
 * The image is divided into square cells of [cellPxFor] device px on an absolute grid. Every cell
 * gets a small luminance offset of +a or -a (a smooth bump, the same delta on R, G and B so hue is
 * unchanged), following a 32 x 32-cell tile that repeats over the whole image. The amplitude `a`
 * depends only on the cell's own pixels (brightness and texture), so embedding is local and strips
 * give byte-identical results. See [Detector] for how the decoder recovers scale and offset.
 */
object Watermark {
    // Luminance amplitudes in 8-bit code values (peak of the bump). Kept low: the eye is most
    // sensitive on flat areas, and darks get less than brights (sRGB code values are perceptually
    // coarser near black). Texture (text, photos) masks a larger amplitude.
    private const val AMP_DARK = 0.7f
    private const val AMP_BRIGHT = 0.9f
    private const val AMP_TEXTURE = 3.2f

    /** Cell size in device px for an export at `scale` (CSS px -> device px): about 2.5 CSS px. */
    fun cellPxFor(scale: Float): Int = max(3, (scale * 2.5f).roundToInt())

    /** Strip starts (and heights of all strips but the last) must be multiples of this. */
    fun stripAlign(cellPx: Int): Int = cellPx

    /**
     * Embeds `exportId` in place into RGBA8888 (non-premultiplied, row-major) pixels of a strip
     * covering rows [y0, y0 + height) of a `width` x `fullHeight` image.
     */
    fun embed(rgba: ByteArray, width: Int, height: Int, y0: Int, fullHeight: Int, exportId: String, cellPx: Int) {
        require(cellPx >= 1) { "cellPx must be >= 1" }
        require(rgba.size >= width * height * 4) { "rgba too small for ${width}x$height" }
        require(y0 % stripAlign(cellPx) == 0) { "y0 must be a multiple of ${stripAlign(cellPx)}" }
        require(y0 + height <= fullHeight) { "strip exceeds fullHeight" }
        require(height % cellPx == 0 || y0 + height == fullHeight) { "only the last strip may end inside a cell" }
        val tile = Tile.values(Codec.encode(exportId))
        val c = cellPx
        val n = Tile.N
        // Smooth in-cell profile: softer cell edges are less visible and survive JPEG better.
        val bump = FloatArray(c) { p -> if (c < 3) 1f else 0.45f + 0.55f * sin(PI * (p + 0.5) / c).toFloat() }

        var cy0 = y0
        while (cy0 < y0 + height) {
            val rows = min(c, y0 + height - cy0)
            val tRow = ((cy0 / c) % n) * n
            var cx0 = 0
            while (cx0 < width) {
                val cols = min(c, width - cx0)
                // Cell statistics (only this cell's pixels).
                var mn = 255
                var mx = 0
                var sum = 0
                var cnt = 0
                for (r in 0 until rows) {
                    var i = ((cy0 - y0 + r) * width + cx0) * 4
                    for (k in 0 until cols) {
                        if (rgba[i + 3].toInt() != 0) {
                            val y = luma(rgba, i)
                            if (y < mn) mn = y
                            if (y > mx) mx = y
                            sum += y
                            cnt++
                        }
                        i += 4
                    }
                }
                if (cnt > 0) {
                    val mean = sum.toFloat() / cnt
                    val act = (mx - mn).toFloat()
                    val bright = ((mean - 24f) / 100f).coerceIn(0f, 1f)
                    val amp = AMP_DARK + (AMP_BRIGHT - AMP_DARK) * bright + AMP_TEXTURE * (act / 64f).coerceIn(0f, 1f)
                    // Flat cells near white/black: shift the swing inside [0, 255] instead of clipping half of it.
                    var off = 0f
                    if (act < 24f) {
                        if (mx + amp > 255f) off = 255f - amp - mx
                        else if (mn - amp < 0f) off = amp - mn
                    }
                    val v = tile[tRow + (cx0 / c) % n].toFloat() * amp
                    for (r in 0 until rows) {
                        var i = ((cy0 - y0 + r) * width + cx0) * 4
                        val br = bump[r]
                        for (k in 0 until cols) {
                            if (rgba[i + 3].toInt() != 0) {
                                val d = floor(off + v * br * bump[k] + 0.5f).toInt()
                                if (d != 0) {
                                    rgba[i] = clamp8((rgba[i].toInt() and 0xFF) + d)
                                    rgba[i + 1] = clamp8((rgba[i + 1].toInt() and 0xFF) + d)
                                    rgba[i + 2] = clamp8((rgba[i + 2].toInt() and 0xFF) + d)
                                }
                            }
                            i += 4
                        }
                    }
                }
                cx0 += c
            }
            cy0 += c
        }
    }

    /** Searches for a watermark; null when nothing trustworthy (CRC-verified) is found. */
    fun decode(rgba: ByteArray, width: Int, height: Int): WatermarkResult? = Detector.decode(rgba, width, height)

    internal fun luma(rgba: ByteArray, i: Int): Int =
        (77 * (rgba[i].toInt() and 0xFF) + 150 * (rgba[i + 1].toInt() and 0xFF) + 29 * (rgba[i + 2].toInt() and 0xFF) + 128) shr 8

    private fun clamp8(v: Int): Byte = (if (v < 0) 0 else if (v > 255) 255 else v).toByte()
}
