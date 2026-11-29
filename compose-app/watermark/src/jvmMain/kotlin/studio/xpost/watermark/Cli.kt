package studio.xpost.watermark

import java.awt.image.BufferedImage
import java.io.File
import java.util.Locale
import javax.imageio.ImageIO
import kotlin.math.abs
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.system.exitProcess

/**
 * Watermark CLI (JVM).
 *
 *   embed <in> <out.png> <exportId> <scale> [stripRows]   embed (optionally strip by strip)
 *   decode <image>...                                     decode PNG / JPEG / WebP (WebP via ImageMagick)
 *   bench [megapixels]                                    embed throughput
 *   robustness <outDir> <scale>=<image>...                 embed + re-encode/resize/crop + decode table
 *   visual <in> <outDir> <scale> [fx fy]                   diff image + 1:1 original/marked crop at (fx, fy)
 */
fun main(args: Array<String>) {
    if (System.getenv("WM_DEBUG") != null) {
        val t0 = System.nanoTime()
        Detector.debug = { System.err.println("[${(System.nanoTime() - t0) / 1_000_000} ms] $it") }
    }
    if (args.isEmpty()) { System.err.println("usage: embed|decode|bench|robustness|visual ..."); exitProcess(2) }
    when (args[0]) {
        "embed" -> {
            val img = Rgba.load(File(args[1]))
            val scale = args[4].toFloat()
            val strip = args.getOrNull(5)?.toInt()
            val t0 = System.nanoTime()
            embedImage(img, args[3], scale, strip)
            val ms = (System.nanoTime() - t0) / 1e6
            img.savePng(File(args[2]))
            println("embedded ${args[3]} cellPx=${Watermark.cellPxFor(scale)} ${img.w}x${img.h} in ${"%.1f".format(ms)} ms")
        }
        "decode" -> for (p in args.drop(1)) {
            val img = Rgba.load(File(p))
            val t0 = System.nanoTime()
            val r = Watermark.decode(img.px, img.w, img.h)
            println("$p ${img.w}x${img.h} -> ${r ?: "none"} (${(System.nanoTime() - t0) / 1_000_000} ms)")
        }
        "bench" -> bench(args.getOrNull(1)?.toDouble() ?: 10.0)
        "robustness" -> robustness(File(args[1]), args.drop(2))
        "visual" -> visual(File(args[1]), File(args[2]), args[3].toFloat(), args.getOrNull(4)?.toFloat() ?: 0.5f, args.getOrNull(5)?.toFloat() ?: 0.5f)
        else -> { System.err.println("unknown command ${args[0]}"); exitProcess(2) }
    }
}

/** Cell size for experiments: WM_CELL_MULT / WM_CELL_MIN override Watermark.cellPxFor. */
fun cellFor(scale: Float): Int {
    val mult = System.getenv("WM_CELL_MULT")?.toFloat() ?: return Watermark.cellPxFor(scale)
    return max(System.getenv("WM_CELL_MIN")?.toInt() ?: 3, Math.round(scale * mult))
}

fun embedImage(img: Rgba, id: String, scale: Float, stripRows: Int? = null) {
    val c = cellFor(scale)
    if (stripRows == null) { Watermark.embed(img.px, img.w, img.h, 0, img.h, id, c); return }
    val align = Watermark.stripAlign(c)
    val rows = max(align, stripRows / align * align)
    var y = 0
    while (y < img.h) {
        val h = min(rows, img.h - y)
        val strip = img.px.copyOfRange(y * img.w * 4, (y + h) * img.w * 4)
        Watermark.embed(strip, img.w, h, y, img.h, id, c)
        strip.copyInto(img.px, y * img.w * 4)
        y += h
    }
}

class Rgba(val w: Int, val h: Int, val px: ByteArray) {
    fun copy() = Rgba(w, h, px.copyOf())

    fun toImage(): BufferedImage {
        val bi = BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB)
        val row = IntArray(w)
        for (y in 0 until h) {
            for (x in 0 until w) {
                val i = (y * w + x) * 4
                row[x] = ((px[i + 3].toInt() and 0xFF) shl 24) or ((px[i].toInt() and 0xFF) shl 16) or ((px[i + 1].toInt() and 0xFF) shl 8) or (px[i + 2].toInt() and 0xFF)
            }
            bi.setRGB(0, y, w, 1, row, 0, w)
        }
        return bi
    }

    fun savePng(f: File) { f.parentFile?.mkdirs(); ImageIO.write(toImage(), "png", f) }

    companion object {
        fun load(f: File): Rgba {
            val src = if (f.name.lowercase().endsWith(".webp")) {
                val tmp = File.createTempFile("xpswm", ".png")
                magick(f.path, tmp.path)
                ImageIO.read(tmp).also { tmp.delete() }
            } else ImageIO.read(f)
            requireNotNull(src) { "cannot read $f" }
            val w = src.width
            val h = src.height
            val px = ByteArray(w * h * 4)
            val row = IntArray(w)
            for (y in 0 until h) {
                src.getRGB(0, y, w, 1, row, 0, w)
                for (x in 0 until w) {
                    val v = row[x]
                    val i = (y * w + x) * 4
                    px[i] = (v ushr 16).toByte(); px[i + 1] = (v ushr 8).toByte(); px[i + 2] = v.toByte(); px[i + 3] = (v ushr 24).toByte()
                }
            }
            return Rgba(w, h, px)
        }
    }
}

fun magick(vararg a: String) {
    val p = ProcessBuilder(listOf("convert") + a).redirectErrorStream(true).start()
    val out = p.inputStream.readBytes().decodeToString()
    check(p.waitFor() == 0) { "convert ${a.joinToString(" ")} failed: $out" }
}

private fun bench(mpx: Double) {
    val w = 2076
    val h = (mpx * 1e6 / w).toInt()
    val img = Rgba(w, h, ByteArray(w * h * 4) { i -> if (i % 4 == 3) -1 else ((i / 4 % 997) * 7).toByte() })
    for (scale in listOf(1f, 2f, 3f, 4.5f)) {
        repeat(2) { embedImage(img, "AAAAAAAAAAAA", scale, 512) } // warm-up
        val t0 = System.nanoTime()
        embedImage(img, "nkK7GGeOg7WR", scale, 512)
        val ms = (System.nanoTime() - t0) / 1e6
        println("scale $scale cellPx=${Watermark.cellPxFor(scale)}: ${w}x$h (${"%.1f".format(w * h / 1e6)} Mpx) in ${"%.0f".format(ms)} ms = ${"%.1f".format(ms / (w * h / 1e6))} ms/Mpx")
    }
}

private fun psnr(a: Rgba, b: Rgba): Pair<Double, Int> {
    var se = 0.0
    var mx = 0
    var n = 0
    for (i in a.px.indices) {
        if (i % 4 == 3) continue
        val d = (a.px[i].toInt() and 0xFF) - (b.px[i].toInt() and 0xFF)
        se += d * d; n++
        mx = max(mx, abs(d))
    }
    return (if (se == 0.0) 99.0 else 10 * log10(255.0 * 255.0 / (se / n))) to mx
}

/** Variants: name -> ImageMagick args applied to the marked PNG. */
private val VARIANTS: List<Pair<String, List<String>>> = listOf(
    "png" to emptyList(),
    "jpeg-q85" to listOf("-quality", "85"),
    "jpeg-q70" to listOf("-quality", "70"),
    "resize50" to listOf("-resize", "50%"),
    "crop20-center" to listOf("-gravity", "center", "-crop", "80%x80%+0+0", "+repage"),
    "crop20-corner" to listOf("-gravity", "southeast", "-crop", "80%x80%+0+0", "+repage"),
    "resize50+q85" to listOf("-resize", "50%", "-quality", "85"),
    "crop20+resize50+q70" to listOf("-gravity", "northwest", "-crop", "80%x80%+0+0", "+repage", "-resize", "50%", "-quality", "70"),
    "resize75+q80" to listOf("-resize", "75%", "-quality", "80"),
    "webp-q80" to listOf("-quality", "80"),
)

private fun extFor(name: String) = when {
    name.startsWith("webp") -> "webp"
    name.contains("q") -> "jpg"
    else -> "png"
}

private fun robustness(outDir: File, specs: List<String>) {
    outDir.mkdirs()
    val ids = listOf("nkK7GGeOg7WR", "LLjqt9Bq8xTi", "Zz09_-AbCdEf", "q1w2e3r4t5y6")
    println(String.format(Locale.ROOT, "%-44s %5s %4s %7s %5s | %s", "image", "scale", "cell", "PSNR", "maxD", VARIANTS.joinToString(" ") { it.first }))
    val totals = IntArray(VARIANTS.size)
    var rows = 0
    for ((n, spec) in specs.withIndex()) {
        val (sc, path) = spec.split("=", limit = 2)
        val scale = sc.toFloat()
        val orig = Rgba.load(File(path))
        val img = orig.copy()
        val id = ids[n % ids.size]
        embedImage(img, id, scale, 512)
        val (p, md) = psnr(orig, img)
        val base = File(outDir, "${File(path).nameWithoutExtension}-s$scale")
        val marked = File("$base-marked.png")
        img.savePng(marked)
        val cells = ArrayList<String>()
        for ((vi, v) in VARIANTS.withIndex()) {
            val f = File("$base-${v.first}.${extFor(v.first)}")
            try {
                if (v.first == "png") marked.copyTo(f, overwrite = true) else magick(marked.path, *v.second.toTypedArray(), f.path)
            } catch (e: Exception) {
                cells += "ERR"; continue
            }
            val t = Rgba.load(f)
            val r = Watermark.decode(t.px, t.w, t.h)
            val ok = r?.exportId == id
            if (r != null && !ok) println("  !! WRONG ID ${r.exportId} for $f")
            if (ok) totals[vi]++
            cells += if (ok) String.format(Locale.ROOT, "OK%.2f", r!!.confidence) else "FAIL"
            if (v.first != "png") f.delete()
        }
        rows++
        println(String.format(Locale.ROOT, "%-44s %5.1f %4d %7.2f %5d | %s", File(path).name.take(44), scale, cellFor(scale), p, md, cells.joinToString(" ")))
    }
    println("passed: " + VARIANTS.mapIndexed { i, v -> "${v.first} ${totals[i]}/$rows" }.joinToString(", "))
}

private fun visual(inFile: File, outDir: File, scale: Float, fx: Float, fy: Float) {
    outDir.mkdirs()
    val orig = Rgba.load(inFile)
    val img = orig.copy()
    embedImage(img, "nkK7GGeOg7WR", scale, 512)
    val (p, md) = psnr(orig, img)
    // Amplified difference: 128 + 20 * delta(luma).
    val diff = Rgba(img.w, img.h, ByteArray(img.px.size))
    for (i in 0 until img.w * img.h) {
        val d = Watermark.luma(img.px, i * 4) - Watermark.luma(orig.px, i * 4)
        val v = (128 + 20 * d).coerceIn(0, 255).toByte()
        diff.px[i * 4] = v; diff.px[i * 4 + 1] = v; diff.px[i * 4 + 2] = v; diff.px[i * 4 + 3] = -1
    }
    val name = inFile.nameWithoutExtension
    diff.savePng(File(outDir, "$name-diff-x20.png"))
    img.savePng(File(outDir, "$name-marked.png"))
    // Side by side 1:1 crop (400 x 300) around (fx, fy), original | marked.
    val cw = min(400, img.w)
    val ch = min(300, img.h)
    val cx = ((img.w - cw) * fx).toInt()
    val cy = ((img.h - ch) * fy).toInt()
    val side = Rgba(cw * 2 + 8, ch, ByteArray((cw * 2 + 8) * ch * 4) { if (it % 4 == 3) -1 else 0 })
    for (y in 0 until ch) for (x in 0 until cw) for (k in 0 until 4) {
        side.px[(y * side.w + x) * 4 + k] = orig.px[((cy + y) * img.w + cx + x) * 4 + k]
        side.px[(y * side.w + cw + 8 + x) * 4 + k] = img.px[((cy + y) * img.w + cx + x) * 4 + k]
    }
    side.savePng(File(outDir, "$name-orig-vs-marked.png"))
    println("$name: PSNR ${"%.2f".format(p)} dB, max delta $md -> ${outDir.path}")
}
