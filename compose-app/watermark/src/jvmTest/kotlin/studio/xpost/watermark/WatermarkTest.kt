package studio.xpost.watermark

import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class WatermarkTest {
    /** A card-like host: soft gradient backdrop, a flat light card and dark "text" (random word/letter widths, fixed line pitch). */
    private fun host(w: Int, h: Int, seed: Int = 1): ByteArray {
        val rnd = Random(seed)
        val px = ByteArray(w * h * 4)
        val ink = BooleanArray(w * h)
        val pitch = 30 * w / 600
        var ly = h / 10 + pitch
        while (ly < h - h / 10 - pitch) {
            var x = w / 10 + pitch
            val end = w - w / 10 - pitch
            while (x < end) {
                val word = rnd.nextInt(3, 10)
                repeat(word) {
                    val lw = rnd.nextInt(pitch / 6 + 1, pitch / 3 + 2)
                    val top = ly - rnd.nextInt(pitch / 3, pitch / 2 + 1)
                    for (yy in top until ly) for (xx in x until minOf(x + lw - 1, end)) ink[yy * w + xx] = true
                    x += lw
                }
                x += rnd.nextInt(pitch / 4, pitch / 2)
            }
            ly += pitch
        }
        for (y in 0 until h) for (x in 0 until w) {
            val i = (y * w + x) * 4
            val inCard = x in w / 10 until w - w / 10 && y in h / 10 until h - h / 10
            var r: Int; var g: Int; var b: Int
            if (inCard) { r = 250; g = 250; b = 252 } else { r = 40 + 120 * x / w; g = 60 + 80 * y / h; b = 160 }
            if (ink[y * w + x]) { r = 20; g = 22; b = 28 }
            px[i] = r.toByte(); px[i + 1] = g.toByte(); px[i + 2] = b.toByte(); px[i + 3] = -1
        }
        return px
    }

    @Test
    fun codecRoundTrip() {
        val id = "nkK7GGeOg7WR"
        val coded = Codec.encode(id)
        val soft = DoubleArray(coded.size) { if (coded[it] == 0) 1.0 else -1.0 }
        // Flip 25 coded bits: the convolutional code corrects them.
        val rnd = Random(3)
        repeat(25) { val k = rnd.nextInt(soft.size); soft[k] = -soft[k] }
        assertEquals(id, Codec.decode(soft)?.id)
    }

    @Test
    fun stripsAreByteIdentical() {
        val w = 701
        val h = 997
        val id = "LLjqt9Bq8xTi"
        for (scale in listOf(1f, 2f, 3f, 4.5f)) {
            val c = Watermark.cellPxFor(scale)
            val whole = host(w, h)
            Watermark.embed(whole, w, h, 0, h, id, c)
            val strips = host(w, h)
            val rows = Watermark.stripAlign(c) * 17
            var y = 0
            while (y < h) {
                val sh = minOf(rows, h - y)
                val part = strips.copyOfRange(y * w * 4, (y + sh) * w * 4)
                Watermark.embed(part, w, sh, y, h, id, c)
                part.copyInto(strips, y * w * 4)
                y += sh
            }
            assertContentEquals(whole, strips, "scale $scale")
        }
    }

    @Test
    fun roundTripAtScales() {
        for ((scale, id) in listOf(1f to "nkK7GGeOg7WR", 2f to "Zz09_-AbCdEf", 3f to "q1w2e3r4t5y6", 4.5f to "LLjqt9Bq8xTi")) {
            val w = (600 * scale).toInt()
            val h = (750 * scale).toInt()
            val px = host(w, h, seed = scale.toInt())
            Watermark.embed(px, w, h, 0, h, id, Watermark.cellPxFor(scale))
            val r = Watermark.decode(px, w, h)
            assertNotNull(r, "scale $scale")
            assertEquals(id, r.exportId)
            assertTrue(r.confidence > 0.9, "confidence ${r.confidence}")
        }
    }

    @Test
    fun cellSizes() {
        assertEquals(listOf(4, 8, 12, 16), listOf(1f, 2f, 3f, 4.5f).map { Watermark.cellPxFor(it) })
        for (s in 25..500) {
            val c = Watermark.cellPxFor(s / 100f)
            assertTrue(c >= 4 && c % 4 == 0, "scale ${s / 100f} -> $c")
        }
    }

    /** Exports made before the robustness tuning (cell max(3, round(2.5 * scale)), lower amplitudes) still decode. */
    @Test
    fun earlierXs1ExportsStillDecode() {
        val saved = floatArrayOf(Watermark.AMP_DARK, Watermark.AMP_BRIGHT, Watermark.AMP_TEXTURE)
        try {
            Watermark.AMP_DARK = 0.7f; Watermark.AMP_BRIGHT = 0.9f; Watermark.AMP_TEXTURE = 3.2f
            for ((scale, id) in listOf(1f to "q1w2e3r4t5y6", 2f to "nkK7GGeOg7WR", 3f to "Zz09_-AbCdEf")) {
                val w = (600 * scale).toInt()
                val h = (750 * scale).toInt()
                val px = host(w, h, seed = 11 + scale.toInt())
                Watermark.embed(px, w, h, 0, h, id, maxOf(3, Math.round(scale * 2.5f)))
                assertEquals(id, Watermark.decode(px, w, h)?.exportId, "scale $scale")
            }
        } finally {
            Watermark.AMP_DARK = saved[0]; Watermark.AMP_BRIGHT = saved[1]; Watermark.AMP_TEXTURE = saved[2]
        }
    }

    @Test
    fun cropAndHalfSize() {
        val w = 1200
        val h = 1500
        val id = "nkK7GGeOg7WR"
        val px = host(w, h, 7)
        Watermark.embed(px, w, h, 0, h, id, Watermark.cellPxFor(2f))
        // Crop 20% off the top-left, then box-downscale by 2.
        val cx = 240; val cy = 300
        val cw = (w - cx) / 2; val ch = (h - cy) / 2
        val out = ByteArray(cw * ch * 4)
        for (y in 0 until ch) for (x in 0 until cw) for (k in 0 until 4) {
            var s = 0
            for (dy in 0..1) for (dx in 0..1) s += px[((cy + 2 * y + dy) * w + cx + 2 * x + dx) * 4 + k].toInt() and 0xFF
            out[(y * cw + x) * 4 + k] = ((s + 2) / 4).toByte()
        }
        assertEquals(id, Watermark.decode(out, cw, ch)?.exportId)
    }

    @Test
    fun unmarkedImagesGiveNull() {
        for (seed in 1..6) {
            val w = 800; val h = 1000
            assertNull(Watermark.decode(host(w, h, seed), w, h))
            val rnd = Random(seed)
            val noise = ByteArray(w * h * 4) { if (it % 4 == 3) -1 else rnd.nextInt(256).toByte() }
            assertNull(Watermark.decode(noise, w, h))
        }
    }
}
