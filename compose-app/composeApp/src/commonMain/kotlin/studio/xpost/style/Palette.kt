package studio.xpost.style

import androidx.compose.ui.graphics.Color
import kotlin.math.max
import kotlin.math.sqrt

/** One extracted color and its share of the sampled pixels. */
data class Swatch(val color: Color, val weight: Float) {
    val lab: Lab = color.toLab()
}

/**
 * Dominant colors of a small RGBA sample (e.g. 48x48), via k-means in OKLab.
 * Deterministic: initial centers come from a farthest-point pass seeded at the most common
 * lightness, not from random draws.
 */
object PaletteExtractor {
    fun extract(rgba: ByteArray, width: Int, height: Int, k: Int = 5): List<Swatch> {
        val pts = ArrayList<Lab>(width * height)
        var i = 0
        while (i + 3 < rgba.size) {
            val a = rgba[i + 3].toInt() and 0xFF
            if (a > 200) pts += rgbToLab((rgba[i].toInt() and 0xFF) / 255f, (rgba[i + 1].toInt() and 0xFF) / 255f, (rgba[i + 2].toInt() and 0xFF) / 255f)
            i += 4
        }
        return kmeans(pts, k)
    }

    fun kmeans(pts: List<Lab>, k0: Int): List<Swatch> {
        if (pts.isEmpty()) return emptyList()
        val k = minOf(k0, pts.size)
        fun d2(p: Lab, q: Lab): Float { val dl = p.l - q.l; val da = p.a - q.a; val db = p.b - q.b; return dl * dl + da * da + db * db }
        // Farthest-point init from the mean.
        var mean = Lab(pts.sumOf { it.l.toDouble() }.toFloat() / pts.size, pts.sumOf { it.a.toDouble() }.toFloat() / pts.size, pts.sumOf { it.b.toDouble() }.toFloat() / pts.size)
        val centers = mutableListOf(pts.minBy { d2(it, mean) })
        while (centers.size < k) centers += pts.maxBy { p -> centers.minOf { d2(p, it) } }
        val assign = IntArray(pts.size)
        repeat(12) {
            for ((pi, p) in pts.withIndex()) {
                var best = 0; var bd = Float.MAX_VALUE
                for ((ci, c) in centers.withIndex()) { val d = d2(p, c); if (d < bd) { bd = d; best = ci } }
                assign[pi] = best
            }
            for (ci in centers.indices) {
                var l = 0f; var a = 0f; var b = 0f; var n = 0
                for ((pi, p) in pts.withIndex()) if (assign[pi] == ci) { l += p.l; a += p.a; b += p.b; n++ }
                if (n > 0) centers[ci] = Lab(l / n, a / n, b / n)
            }
        }
        val counts = IntArray(k)
        for (a in assign) counts[a]++
        mean = Lab(0f, 0f, 0f)
        return centers.indices.filter { counts[it] > 0 }
            .map { Swatch(centers[it].toColor(), counts[it].toFloat() / pts.size) }
            .sortedByDescending { it.weight }
    }
}

/** Summary used by the auto-styler. */
data class PaletteInfo(val swatches: List<Swatch>) {
    /** The most "characterful" color: weight boosted by chroma, ignoring near-white/black. */
    val accent: Swatch? = swatches
        .filter { it.lab.l in 0.18f..0.94f && it.lab.chroma > 0.035f }
        .maxByOrNull { it.weight * (0.3f + it.lab.chroma * 8f) }
    val avgLightness: Float = swatches.sumOf { (it.lab.l * it.weight).toDouble() }.toFloat() / max(0.001f, swatches.sumOf { it.weight.toDouble() }.toFloat())
    val colorfulness: Float = sqrt(swatches.sumOf { (it.lab.chroma * it.lab.chroma * it.weight).toDouble() }.toFloat())
    val isGray: Boolean get() = accent == null || colorfulness < 0.03f

    companion object {
        fun merge(vararg parts: Pair<PaletteInfo?, Float>): PaletteInfo {
            val all = parts.flatMap { (p, w) -> p?.swatches?.map { it.copy(weight = it.weight * w) } ?: emptyList() }
            return PaletteInfo(all.sortedByDescending { it.weight })
        }
        /** X's own article cover palette (largest first). */
        fun fromSwatches(list: List<studio.xpost.model.ColorSwatch>): PaletteInfo =
            PaletteInfo(list.map { Swatch(Color(it.r / 255f, it.g / 255f, it.b / 255f), (it.percentage / 100.0).toFloat()) })
    }
}
