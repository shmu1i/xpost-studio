package studio.xpost.watermark

import java.awt.image.BufferedImage
import java.io.File
import java.util.Locale
import java.util.concurrent.Callable
import java.util.concurrent.Executors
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
 *
 * Experiment overrides (env): WM_CELLS=1:4,2:8 (cell px per scale), WM_AMP=dark,bright,texture[,bumpFloor],
 * WM_NORETRY=1 (decoder without payload retries), WM_DEBUG=1 (decoder trace); robustness also reads
 * WM_VARIANTS, WM_THREADS, WM_KEEP, WM_NOEMBED.
 */
fun main(args: Array<String>) {
    if (System.getenv("WM_NORETRY") != null) Detector.retry = false
    System.getenv("WM_AMP")?.split(",")?.map { it.toFloat() }?.let { a -> // dark,bright,texture[,bumpFloor]
        Watermark.AMP_DARK = a[0]; Watermark.AMP_BRIGHT = a[1]; Watermark.AMP_TEXTURE = a[2]
        if (a.size > 3) Watermark.BUMP_FLOOR = a[3]
    }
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
    System.getenv("WM_CELLS")?.let { spec -> // e.g. 1:5,2:7,3:9,4.5:12
        for (kv in spec.split(",")) { val (k, v) = kv.split(":"); if (k.toFloat() == scale) return v.toInt() }
    }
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
private val ALL_VARIANTS: List<Pair<String, List<String>>> = listOf(
    "png" to emptyList(),
    "jpeg-q90" to listOf("-quality", "90"),
    "jpeg-q85" to listOf("-quality", "85"),
    "jpeg-q70" to listOf("-quality", "70"),
    "resize50" to listOf("-resize", "50%"),
    "crop20-center" to listOf("-gravity", "center", "-crop", "80%x80%+0+0", "+repage"),
    "crop20-corner" to listOf("-gravity", "southeast", "-crop", "80%x80%+0+0", "+repage"),
    "resize50+q85" to listOf("-resize", "50%", "-quality", "85"),
    "resize66+q85" to listOf("-resize", "66%", "-quality", "85"),
    "crop20+resize50+q70" to listOf("-gravity", "northwest", "-crop", "80%x80%+0+0", "+repage", "-resize", "50%", "-quality", "70"),
    "resize75+q80" to listOf("-resize", "75%", "-quality", "80"),
    "webp-q80" to listOf("-quality", "80"),
    "resize50+webp-q80" to listOf("-resize", "50%", "-quality", "80"),
)

/** WM_VARIANTS=name,name limits the table (png is always first when present). */
private val VARIANTS: List<Pair<String, List<String>>> = System.getenv("WM_VARIANTS")?.split(",")?.map { n ->
    ALL_VARIANTS.firstOrNull { it.first == n } ?: error("unknown variant $n")
} ?: ALL_VARIANTS

private fun extFor(name: String) = when {
    name.contains("webp") -> "webp"
    name.contains("q") -> "jpg"
    else -> "png"
}

/**
 * Embeds into each image (scale=path), applies every variant with ImageMagick and decodes.
 * Images run in parallel (WM_THREADS). WM_KEEP=1 keeps the variant files. WM_NOEMBED=1 skips
 * embedding (the inputs are already marked, e.g. by an older version; ids are then not checked).
 */
private fun robustness(outDir: File, specs: List<String>) {
    outDir.mkdirs()
    val ids = listOf("nkK7GGeOg7WR", "LLjqt9Bq8xTi", "Zz09_-AbCdEf", "q1w2e3r4t5y6")
    val keep = System.getenv("WM_KEEP") != null
    val noEmbed = System.getenv("WM_NOEMBED") != null
    class Row(val name: String, val scale: Float, val psnr: Double, val maxD: Int, val ok: BooleanArray, val cells: List<String>)
    val pool = Executors.newFixedThreadPool(System.getenv("WM_THREADS")?.toInt() ?: max(1, Runtime.getRuntime().availableProcessors() / 2))
    val futures = specs.mapIndexed { n, spec ->
        pool.submit(Callable {
            val (sc, path) = spec.split("=", limit = 2)
            val scale = sc.toFloat()
            val orig = Rgba.load(File(path))
            val img = orig.copy()
            val id = ids[n % ids.size]
            if (!noEmbed) embedImage(img, id, scale, 512)
            val (p, md) = psnr(orig, img)
            val base = File(outDir, "${File(path).nameWithoutExtension}-s$scale")
            val marked = File("$base-marked.png")
            img.savePng(marked)
            val cells = ArrayList<String>()
            val ok = BooleanArray(VARIANTS.size)
            for ((vi, v) in VARIANTS.withIndex()) {
                val f = File("$base-${v.first}.${extFor(v.first)}")
                try {
                    if (v.first == "png") marked.copyTo(f, overwrite = true) else magick(marked.path, *v.second.toTypedArray(), f.path)
                } catch (e: Exception) {
                    System.err.println("ERR $f: ${e.message}"); cells += "ERR"; continue
                }
                val t = try { Rgba.load(f) } catch (e: Exception) {
                    try { Rgba.load(f) } catch (e2: Exception) { System.err.println("ERR $f: ${e2.message}"); cells += "ERR"; continue } // ImageMagick hiccup: retry once
                }
                val r = Watermark.decode(t.px, t.w, t.h)
                ok[vi] = if (noEmbed) r != null else r?.exportId == id
                if (r != null && !ok[vi]) println("  !! WRONG ID ${r.exportId} for $f")
                cells += if (ok[vi]) String.format(Locale.ROOT, "OK%.2f", r!!.confidence) else "FAIL"
                if (!keep && v.first != "png") f.delete()
            }
            if (!keep) marked.delete()
            Row(File(path).name, scale, p, md, ok, cells)
        })
    }
    println(String.format(Locale.ROOT, "%-34s %5s %4s %6s %4s | %s", "image", "scale", "cell", "PSNR", "maxD", VARIANTS.joinToString(" ") { it.first }))
    val rows = futures.map { f ->
        f.get().also { r ->
            println(String.format(Locale.ROOT, "%-34s %5.1f %4d %6.2f %4d | %s", r.name.take(34), r.scale, cellFor(r.scale), r.psnr, r.maxD, r.cells.joinToString(" ")))
        }
    }
    pool.shutdown()
    // Summary: pass counts per variant and scale.
    val scales = rows.map { it.scale }.distinct().sorted()
    println()
    println(String.format(Locale.ROOT, "%-20s %s %7s", "variant", scales.joinToString(" ") { String.format(Locale.ROOT, "%7s", "${it}x") }, "total"))
    for ((vi, v) in VARIANTS.withIndex()) {
        val per = scales.map { s -> rows.filter { it.scale == s }.let { rs -> "${rs.count { it.ok[vi] }}/${rs.size}" } }
        println(String.format(Locale.ROOT, "%-20s %s %7s", v.first, per.joinToString(" ") { String.format(Locale.ROOT, "%7s", it) }, "${rows.count { it.ok[vi] }}/${rows.size}"))
    }
    val all = rows.sumOf { r -> r.ok.count { it } }
    println("TOTAL ${all}/${rows.size * VARIANTS.size}   PSNR ${"%.2f".format(rows.minOf { it.psnr })}..${"%.2f".format(rows.maxOf { it.psnr })} dB (median ${"%.2f".format(rows.map { it.psnr }.sorted()[rows.size / 2])}), maxD ${rows.maxOf { it.maxD }}")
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
