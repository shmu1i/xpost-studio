@file:OptIn(ExperimentalWasmJsInterop::class)

package studio.xpost.export

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.use
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import org.jetbrains.skia.Bitmap
import org.jetbrains.skia.ColorType
import org.jetbrains.skia.Image
import studio.xpost.platform.nowMs
import studio.xpost.platform.toJsBytes
import studio.xpost.ui.card.CardEnv
import studio.xpost.ui.card.CutCollector
import studio.xpost.ui.card.DateFormatter
import studio.xpost.ui.card.LocalCuts
import studio.xpost.ui.card.LocalDates
import studio.xpost.ui.card.PostFrame
import studio.xpost.ui.card.RenderDoc
import studio.xpost.ui.card.SplitPage
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

enum class Format(val ext: String, val mime: String, val label: String) {
    Png("png", "image/png", "PNG"),
    Jpeg("jpg", "image/jpeg", "JPEG"),
    Webp("webp", "image/webp", "WebP"),
}

/** Size of the frame at 1x (dp) plus the forbidden cut spans, from a layout pass at the target scale. */
class Measured(
    val widthPx: Int,
    val heightPx: Int,
    val scale: Float,
    val cardTopPx: Float,
    val cardHeightPx: Float,
    val forbidden: List<Pair<Float, Float>>,
) {
    val widthDp: Float get() = widthPx / scale
    val heightDp: Float get() = heightPx / scale
}

class RenderInputs(
    val doc: RenderDoc,
    val env: CardEnv,
    val resolver: FontFamily.Resolver,
    val dates: DateFormatter,
)

class Encoded(val handle: Int, val width: Int, val height: Int, val bytes: Int, val watermarked: Boolean, val wmError: String)

/** Platform limits on output size (pixels), chosen before rendering so nothing runs out of memory. */
object ScalePlanner {
    fun maxPixels(ios: Boolean, memGb: Double): Double = when {
        ios -> 36e6
        memGb <= 2 -> 30e6
        memGb <= 4 -> 60e6
        else -> 120e6
    }

    fun maxSide(format: Format): Int = when (format) {
        Format.Webp -> 16383
        Format.Jpeg -> 65500
        Format.Png -> 100000
    }

    /** Largest scale <= [wanted] that fits the platform's pixel budget and the format's side limit. */
    fun plan(widthDp: Float, heightDp: Float, wanted: Float, format: Format, ios: Boolean, memGb: Double): Float {
        val budget = maxPixels(ios, memGb)
        var s = wanted
        s = min(s, sqrt(budget / (widthDp * heightDp)).toFloat())
        s = min(s, maxSide(format) / max(widthDp, heightDp))
        return (floor(s * 100f) / 100f).coerceAtLeast(0.25f)
    }
}

@OptIn(ExperimentalComposeUiApi::class)
object Exporter {
    /** Lays the frame out at [scale] (fonts and line breaks exactly as in the final image) and collects safe cut lines. */
    fun measure(inp: RenderInputs, scale: Float): Measured {
        val cuts = CutCollector()
        val size = IntArray(2)
        val content: @Composable () -> Unit = {
            Provide(inp, cuts) { Offset(0, size) { PostFrame(inp.doc, inp.env) } }
        }
        ImageComposeScene(16, 16, Density(scale, 1f), content = content).use { it.render() }
        return Measured(size[0], size[1], scale, cuts.cardTop, cuts.cardHeight, cuts.forbidden())
    }

    @Composable
    private fun Provide(inp: RenderInputs, cuts: CutCollector?, backdrop: studio.xpost.style.BackdropPainter? = null, cull: Int? = null, content: @Composable () -> Unit) {
        CompositionLocalProvider(
            studio.xpost.ui.card.LocalCullHeight provides cull,
            studio.xpost.style.LocalBackdropPainter provides backdrop,
            LocalFontFamilyResolver provides inp.resolver,
            LocalDates provides inp.dates,
            LocalCuts provides cuts,
            content = content,
        )
    }

    /** Measures the child without constraints, records its size, and places it [y] px up. */
    @Composable
    private fun Offset(y: Int, size: IntArray, content: @Composable () -> Unit) {
        Layout(content) { m, c ->
            val p = m[0].measure(Constraints())
            size[0] = p.width; size[1] = p.height
            layout(c.maxWidth, c.maxHeight) { p.place(0, -y) }
        }
    }

    /** Strip height: a multiple of [align] (watermark tiles, JPEG MCUs) close to ~2.5 Mpx per strip. */
    fun stripHeight(widthPx: Int, align: Int): Int {
        val a = lcm(16, align)
        val target = (2_500_000 / max(1, widthPx)).coerceIn(a, 4096)
        return max(a, (target / a) * a)
    }

    private fun lcm(a: Int, b: Int): Int { var x = a; var y = b; while (y != 0) { val t = x % y; x = y; y = t }; return a / x * b }

    /**
     * Renders [content] (a frame or split page of widthPx x heightPx) in strips into the encoder
     * worker. Yields to the browser between strips so the UI stays responsive.
     */
    suspend fun renderToEncoder(
        inp: RenderInputs,
        scale: Float,
        widthPx: Int,
        heightPx: Int,
        format: Format,
        quality: Float,
        meta: Metadata,
        watermark: WatermarkSpec?,
        fileName: String,
        onProgress: (Float) -> Unit,
        content: @Composable () -> Unit,
    ): Encoded {
        val stripH = stripHeight(widthPx, watermark?.align ?: 16)
        val job = Encoder.begin(format, widthPx, heightPx, quality, meta, watermark, fileName)
        renderStrips(inp, scale, widthPx, heightPx, stripH, job, onProgress, 1, content)
        val e0 = nowMs()
        return Encoder.end(job).also { Stats.finish += nowMs() - e0 }
    }

    /**
     * Renders like [renderToEncoder], but the worker only keeps the raw pixels (no watermark, no
     * encoding; see [Encoder.finalize]). Strips are aligned to [align] (the watermark cell rows of the
     * scale) so the watermark can be embedded later. Returns the held render's id; cancellation
     * (a background pre-render overtaken by a change) frees it.
     */
    suspend fun renderToHold(
        inp: RenderInputs,
        scale: Float,
        widthPx: Int,
        heightPx: Int,
        align: Int,
        pauseMs: Long,
        onProgress: (Float) -> Unit,
        content: @Composable () -> Unit,
    ): Int {
        val job = Encoder.beginHold(widthPx, heightPx)
        try {
            renderStrips(inp, scale, widthPx, heightPx, stripHeight(widthPx, align), job, onProgress, pauseMs, content)
            Encoder.end(job)
            return job
        } catch (e: Throwable) {
            Encoder.drop(job)
            throw e
        }
    }

    /** Renders [content] strip by strip into worker job [job]. Yields [pauseMs] between strips so the UI stays responsive. */
    private suspend fun renderStrips(
        inp: RenderInputs,
        scale: Float,
        widthPx: Int,
        heightPx: Int,
        stripH: Int,
        job: Int,
        onProgress: (Float) -> Unit,
        pauseMs: Long,
        content: @Composable () -> Unit,
    ) {
        val yState = mutableIntStateOf(0)
        val size = IntArray(2)
        var y = 0
        var t = 0L
        val sceneH = min(stripH, heightPx)
        GlBackdrop.deviceWidth = widthPx
        GlBackdrop.deviceHeight = sceneH
        ImageComposeScene(widthPx, sceneH, Density(scale, 1f), content = {
            Provide(inp, null, GlBackdrop, sceneH) {
                Layout(content) { m, c ->
                    val p = m[0].measure(Constraints())
                    size[0] = p.width; size[1] = p.height
                    layout(c.maxWidth, c.maxHeight) { p.place(0, -yState.intValue) }
                }
            }
        }).use { scene ->
            val l0 = nowMs()
            while (y < heightPx) {
                yState.intValue = y
                val h = min(stripH, heightPx - y)
                t += 16_000_000L
                val r0 = nowMs()
                val img = scene.render(t)
                val r1 = nowMs()
                Encoder.strip(job, img, widthPx, h, y)
                img.close()
                Stats.render += r1 - r0
                Stats.handoff += nowMs() - r1
                Stats.strips++
                y += h
                onProgress(y.toFloat() / heightPx)
                val d0 = nowMs()
                delay(pauseMs) // let the browser paint and handle input between strips
                Stats.yielded += nowMs() - d0
            }
            Stats.loop += nowMs() - l0
        }
    }
}

/** Main-thread time spent per export phase (reset by the caller). */
object Stats {
    var render = 0.0
    var handoff = 0.0
    var gl = 0.0
    var loop = 0.0
    var yielded = 0.0
    var finish = 0.0
    var strips = 0
    fun reset() { render = 0.0; handoff = 0.0; gl = 0.0; loop = 0.0; yielded = 0.0; finish = 0.0; strips = 0 }
}

class WatermarkSpec(val exportId: String, val cellPx: Int, val align: Int)

class Metadata(val text: List<Pair<String, String>>, val xmp: String)

/** Kotlin side of bridge.js / encoder-worker.js. */
internal object Encoder {
    class Job(val id: Int, val ready: Boolean)

    private fun spec(format: Format, w: Int, h: Int, quality: Float, meta: Metadata, wm: WatermarkSpec?): String = buildString {
        append("{\"format\":\"").append(if (format == Format.Jpeg) "jpeg" else format.ext).append("\",")
        append("\"width\":").append(w).append(",\"height\":").append(h).append(",\"quality\":").append(quality).append(',')
        append("\"text\":[").append(meta.text.joinToString(",") { (k, v) -> "[${jsonStr(k)},${jsonStr(v)}]" }).append("],")
        append("\"xmp\":").append(jsonStr(meta.xmp)).append(',')
        append("\"wm\":").append(if (wm == null) "null" else "{\"exportId\":${jsonStr(wm.exportId)},\"cellPx\":${wm.cellPx}}")
        append('}')
    }

    suspend fun begin(format: Format, w: Int, h: Int, quality: Float, meta: Metadata, wm: WatermarkSpec?, name: String): Int {
        val spec = spec(format, w, h, quality, meta, wm)
        return suspendCancellableCoroutine { c ->
            var id = 0
            id = encBegin(spec, name, { _ -> c.resume(id) }, { h, wmk, err -> done[id]?.invoke(h, wmk, err) }, { msg ->
                errors[id]?.invoke(msg) ?: run { if (c.isActive) c.resumeWithException(RuntimeException(msg)) }
            })
        }
    }

    /** A held job: strips are kept raw by the worker until [finalize]. */
    suspend fun beginHold(w: Int, h: Int): Int = suspendCancellableCoroutine { c ->
        var id = 0
        id = encHold(w, h, { _ -> c.resume(id) }, { hnd, wmk, err -> done[id]?.invoke(hnd, wmk, err) }, { msg ->
            errors[id]?.invoke(msg) ?: run { if (c.isActive) c.resumeWithException(RuntimeException(msg)) }
        })
    }

    /** Watermarks and encodes held render [held] (it stays held, so it can be finalized again). */
    suspend fun finalize(held: Int, format: Format, w: Int, h: Int, quality: Float, meta: Metadata, wm: WatermarkSpec?, name: String): Encoded =
        suspendCancellableCoroutine { c ->
            encFinalize(held, spec(format, w, h, quality, meta, wm), name, { hnd, wmk, err -> c.resume(Encoded(hnd, w, h, blobSize(hnd), wmk, err)) }, { msg ->
                c.resumeWithException(RuntimeException(msg))
            })
        }

    fun drop(job: Int) { done.remove(job); errors.remove(job); encDrop(job) }

    private val done = mutableMapOf<Int, (Int, Boolean, String) -> Unit>()
    private val errors = mutableMapOf<Int, (String) -> Unit>()
    private var failure: String? = null

    suspend fun strip(job: Int, img: Image, width: Int, height: Int, y: Int) {
        val pm = img.peekPixels()
        val bgra = img.colorType == ColorType.BGRA_8888
        suspendCancellableCoroutine { c ->
            errors[job] = { msg -> failure = msg; if (c.isActive) c.resumeWithException(RuntimeException(msg)) }
            if (pm != null && hasSkiaMemory()) {
                encStripFromSkia(job, pm.addr, pm.rowBytes, width, height, y, bgra) { if (c.isActive) c.resume(Unit) }
            } else {
                val bmp = Bitmap.makeFromImage(img)
                val bytes = bmp.readPixels() ?: error("Could not read pixels")
                bmp.close()
                encStripFromBytes(job, bytes.toJsBytes(), width, height, y, bmp.colorType == ColorType.BGRA_8888) { if (c.isActive) c.resume(Unit) }
            }
        }
        pm?.close()
    }

    suspend fun end(job: Int): Encoded = suspendCancellableCoroutine { c ->
        done[job] = { h, wmk, err -> done.remove(job); errors.remove(job); c.resume(Encoded(h, 0, 0, blobSize(h), wmk, err)) }
        errors[job] = { msg -> done.remove(job); errors.remove(job); c.resumeWithException(RuntimeException(msg)) }
        encEnd(job)
    }
}

internal fun jsonStr(s: String): String = buildString {
    append('"')
    for (ch in s) when {
        ch == '"' -> append("\\\"")
        ch == '\\' -> append("\\\\")
        ch == '\n' -> append("\\n")
        ch == '\r' -> append("\\r")
        ch == '\t' -> append("\\t")
        ch.code < 0x20 -> append("\\u" + ch.code.toString(16).padStart(4, '0'))
        else -> append(ch)
    }
    append('"')
}

private fun encBegin(spec: String, name: String, onReady: (Boolean) -> Unit, onDone: (Int, Boolean, String) -> Unit, onError: (String) -> Unit): Int =
    js("window.XPS.encBegin(spec, name, onReady, onDone, onError)")

private fun encStripFromSkia(id: Int, ptr: Int, rowBytes: Int, width: Int, height: Int, y: Int, bgra: Boolean, cb: () -> Unit): Unit =
    js("window.XPS.encStripFromSkia(id, ptr, rowBytes, width, height, y, bgra, cb)")

private fun encStripFromBytes(id: Int, bytes: org.khronos.webgl.Int8Array, width: Int, height: Int, y: Int, bgra: Boolean, cb: () -> Unit): Unit =
    js("window.XPS.encStripFromBytes(id, bytes, width, height, y, bgra, cb)")

private fun encEnd(id: Int): Unit = js("window.XPS.encEnd(id)")
private fun encHold(w: Int, h: Int, onReady: (Boolean) -> Unit, onDone: (Int, Boolean, String) -> Unit, onError: (String) -> Unit): Int =
    js("window.XPS.encHold(w, h, onReady, onDone, onError)")
private fun encFinalize(src: Int, spec: String, name: String, onDone: (Int, Boolean, String) -> Unit, onError: (String) -> Unit): Unit =
    js("window.XPS.encFinalize(src, spec, name, onDone, onError)")
private fun encDrop(id: Int): Unit = js("window.XPS.encDrop(id)")
private fun hasSkiaMemory(): Boolean = js("window.XPS.hasSkiaMemory()")
internal fun blobSize(h: Int): Int = js("window.XPS.blobSize(h)")

// ------------------------------------------------------------------------------------ split

/** Pages of a split export: card slices that only end in gaps between lines/images. */
class SplitPlan(val slices: List<IntRange>, val pageWidthPx: Int, val pageHeightPx: List<Int>, val padPx: Int, val forced: Boolean)

object Splitter {
    /** Cut positions allowed (px from card top): every gap between forbidden spans. */
    fun safeCuts(forbidden: List<Pair<Float, Float>>, cardH: Float): List<Float> {
        val out = mutableListOf<Float>()
        var prevEnd = 0f
        for ((a, b) in forbidden) {
            if (a > prevEnd + 0.5f) out += (prevEnd + a) / 2f
            prevEnd = max(prevEnd, b)
        }
        if (cardH > prevEnd) out += cardH
        return out
    }

    /**
     * Greedy pagination: each page takes the farthest safe cut within [maxSlice] px. If no cut
     * fits (a single huge image), the page is cut at [maxSlice] and `forced` is reported.
     */
    fun paginate(cardH: Int, cuts: List<Float>, maxSlice: Int): Pair<List<IntRange>, Boolean> {
        val slices = mutableListOf<IntRange>()
        var top = 0
        var forced = false
        while (top < cardH) {
            if (cardH - top <= maxSlice) { slices += top until cardH; break }
            val limit = top + maxSlice
            val cut = cuts.filter { it > top + maxSlice * 0.35f && it <= limit }.maxOrNull()
            val end = if (cut != null) ceil(cut).toInt() else { forced = true; limit }
            slices += top until end
            top = end
        }
        // Avoid a tiny last page: rebalance the last two around a safe cut near their middle.
        if (slices.size >= 2) {
            val last = slices.last()
            if (last.last - last.first + 1 < maxSlice * 0.4f) {
                val a = slices[slices.size - 2].first
                val end = last.last + 1
                val mid = (a + end) / 2f
                val c = cuts.filter { it > a && it < end && it - a <= maxSlice && end - it <= maxSlice }.minByOrNull { kotlin.math.abs(it - mid) }
                if (c != null) {
                    val cut = ceil(c).toInt()
                    slices[slices.size - 2] = a until cut
                    slices[slices.size - 1] = cut until end
                }
            }
        }
        return slices to forced
    }

    fun plan(m: Measured, padDp: Float, pageRatio: Float?, maxPageHeightDp: Float): SplitPlan {
        val pad = (padDp * m.scale).roundToInt()
        val pageW = m.widthPx
        val maxSlice = if (pageRatio != null) (pageW / pageRatio).roundToInt() - pad * 2 else (maxPageHeightDp * m.scale).roundToInt() - pad * 2
        val (slices, forced) = paginate(m.cardHeightPx.roundToInt(), safeCuts(m.forbidden, m.cardHeightPx), max(200, maxSlice))
        val heights = slices.map { s -> if (pageRatio != null) (pageW / pageRatio).roundToInt() else s.last - s.first + 1 + pad * 2 }
        return SplitPlan(slices, pageW, heights, pad, forced)
    }
}

@Composable
internal fun SplitPageContent(inp: RenderInputs, m: Measured, plan: SplitPlan, i: Int) {
    val s = plan.slices[i]
    SplitPage(inp.doc, inp.env, m.cardHeightPx.roundToInt(), s.first, s.last + 1, plan.pageWidthPx, plan.pageHeightPx[i], plan.padPx, i, plan.slices.size)
}

fun nowSec(): Double = nowMs() / 1000.0
