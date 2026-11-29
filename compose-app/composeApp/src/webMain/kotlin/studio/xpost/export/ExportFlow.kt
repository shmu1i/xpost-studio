@file:OptIn(ExperimentalWasmJsInterop::class)

package studio.xpost.export

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import studio.xpost.data.parsePostId
import studio.xpost.platform.browserLang
import studio.xpost.platform.currentYear
import studio.xpost.platform.deviceMemoryGb
import studio.xpost.platform.isIos
import studio.xpost.platform.isTouch
import studio.xpost.platform.nowMs
import studio.xpost.platform.randomId
import studio.xpost.platform.report
import studio.xpost.platform.timeZone
import studio.xpost.platform.tzOffsetMinutes
import studio.xpost.platform.viewportHeight
import studio.xpost.platform.viewportWidth
import studio.xpost.ui.AppState
import studio.xpost.ui.SheetKind
import studio.xpost.ui.card.OffsetDates
import studio.xpost.ui.card.RenderDoc
import studio.xpost.ui.card.CardEnv
import studio.xpost.watermark.Watermark
import kotlin.coroutines.resume
import kotlin.math.roundToInt

enum class Purpose { Save, Copy, Download }

/** A finished export kept as Blob handle(s) in JS. */
class ExportResult(
    val handles: List<Int>,
    val zipHandle: Int?,
    val width: Int,
    val height: Int,
    val format: Format,
    val scale: Float,
    val requestedScale: Float,
    val bytes: Long,
    val stamp: String,
    val exportId: String,
    val local: Boolean,
    val watermarked: Boolean,
    val pages: Int,
    val timings: Map<String, Double>,
    /** Top-left of the post content (below any window chrome) in the first image, px. */
    val contentX: Int = 0,
    val contentY: Int = 0,
)

val viewerDates = OffsetDates({ tzOffsetMinutes(it.toDouble()) }, currentYear())

class ExportFlow(private val app: AppState) {
    var busy by mutableStateOf(false)
        private set
    var progress by mutableFloatStateOf(0f)
        private set
    var label by mutableStateOf("")
        private set
    var last by mutableStateOf<ExportResult?>(null)
        private set
    var error by mutableStateOf<String?>(null)

    val defaultScale: Float get() = if (isTouch()) 2f else 3f

    /** Pixel size of the export at [scale] for the current doc (fast: one layout pass at 1x). */
    fun previewSize(doc: RenderDoc, env: CardEnv, scale: Float): Pair<Int, Int> {
        val m = Exporter.measure(inputs(doc, env), 1f)
        return (m.widthDp * scale).roundToInt() to (m.heightDp * scale).roundToInt()
    }

    private fun inputs(doc: RenderDoc, env: CardEnv) = RenderInputs(doc, env, app.resolver, viewerDates)

    /** Renders, fingerprints and encodes; then saves/shares/copies according to [purpose]. */
    suspend fun run(purpose: Purpose, tapAt: Double = nowMs(), forceSplit: Boolean? = null, formatOverride: Format? = null, scaleOverride: Float? = null): ExportResult? {
        if (busy) return null
        // Fonts and emoji the picture needs must be in before it is drawn.
        app.ensureFonts()
        app.doc()?.annotations?.filter { it.text.isNotEmpty() }?.joinToString(" ") { it.text }?.let { app.session.ensureGlyphs(it) }
        val doc = app.doc() ?: return null
        val prefs = app.prefs
        val split0 = forceSplit ?: prefs.split ?: false
        val env = app.env(doc).let { e -> if (split0) e.copy(layout = e.layout.flat()) else e }
        val format = formatOverride ?: if (purpose == Purpose.Copy) Format.Png else prefs.exportFormat
        val wanted = scaleOverride ?: prefs.scale ?: defaultScale
        busy = true; progress = 0f; error = null; label = "Getting ready…"
        val t = mutableMapOf<String, Double>()
        val t0 = nowMs()
        try {
            val inp = inputs(doc, env)
            val m1 = Exporter.measure(inp, 1f)
            val scale = ScalePlanner.plan(m1.widthDp, m1.heightDp, wanted, format, isIos(), deviceMemoryGb())
            val m = Exporter.measure(inp, scale)
            t["measure"] = nowMs() - t0
            val split = split0
            val plan = if (split) Splitter.plan(m, env.layout.padding ?: 40f, null, m1.widthDp * 1.25f) else null

            // 1. Fingerprint: server stamp, or a local id when offline / rate limited.
            label = "Getting ready…"
            val t1 = nowMs()
            val body = buildString {
                append("{\"postId\":").append(doc.post.id.takeIf { parsePostId(it) == it }?.let { jsonStr(it) } ?: "null")
                append(",\"format\":").append(jsonStr(format.ext.let { if (it == "jpg") "jpeg" else it } + if (plan != null) "-split" else ""))
                append(",\"scale\":").append(scale)
                append(",\"width\":").append(m.widthPx).append(",\"height\":").append(m.heightPx)
                append(",\"theme\":").append(jsonStr(env.look.name))
                append(",\"client\":{\"lang\":").append(browserLang()?.let(::jsonStr) ?: "null")
                append(",\"tz\":").append(timeZone()?.let(::jsonStr) ?: "null")
                append(",\"viewport\":{\"width\":").append(viewportWidth()).append(",\"height\":").append(viewportHeight()).append("}}}")
            }
            val res = withTimeoutOrNull(4000) { app.api.createExport(body) }
            val local = res == null
            val exportId = res?.exportId ?: randomId(12)
            val stamp = res?.stamp ?: "XSL-$exportId"
            t["stamp"] = nowMs() - t1

            val draft = studio.xpost.data.isDraft(doc.post.id)
            val source = if (draft) "XPost Studio (post made by hand)" else "x.com/${doc.post.author.handle}/status/${doc.post.id}"
            val edited = app.edits?.isEmpty == false
            val meta = Metadata(
                listOf(
                    "Software" to "XPost Studio",
                    "XPS-Stamp" to stamp,
                    "XPS-ExportId" to exportId,
                    "Source" to source,
                    "Title" to "${doc.post.author.name} on X",
                ) + (if (local) listOf("XPS-Local" to "true") else emptyList()) +
                    (if (edited && !draft) listOf("XPS-Edited" to "true") else emptyList()) +
                    (if (doc.annotations.isNotEmpty()) listOf("XPS-Annotated" to "true") else emptyList()),
                xmp(stamp, exportId, source),
            )
            val cell = Watermark.cellPxFor(scale)
            val wm = WatermarkSpec(exportId, cell, Watermark.stripAlign(cell))
            val base = "${doc.post.author.handle}-${doc.post.id}"
            val handles = mutableListOf<Int>()
            var watermarked = true
            var bytes = 0L
            val t2 = nowMs()
            Stats.reset()
            if (plan == null) {
                label = "Rendering…"
                val e = Exporter.renderToEncoder(inp, scale, m.widthPx, m.heightPx, format, prefs.quality, meta, wm, "$base.${format.ext}", { progress = it * 0.97f }) {
                    studio.xpost.ui.card.PostFrame(inp.doc, inp.env)
                }
                handles += e.handle; watermarked = e.watermarked; bytes += e.bytes
            } else {
                val n = plan.slices.size
                val digits = maxOf(2, n.toString().length)
                for (i in 0 until n) {
                    label = "Page ${i + 1} of $n…"
                    val name = "$base-${(i + 1).toString().padStart(digits, '0')}of${n.toString().padStart(digits, '0')}.${format.ext}"
                    val e = Exporter.renderToEncoder(inp, scale, plan.pageWidthPx, plan.pageHeightPx[i], format, prefs.quality, meta, wm, name, { progress = (i + it) / n * 0.97f }) {
                        SplitPageContent(inp, m, plan, i)
                    }
                    handles += e.handle; watermarked = watermarked && e.watermarked; bytes += e.bytes
                }
            }
            t["render+encode"] = nowMs() - t2
            t["mainRender"] = Stats.render
            t["mainHandoff"] = Stats.handoff
            t["gpuBackdrop"] = Stats.gl
            t["loop"] = Stats.loop
            t["yielded"] = Stats.yielded
            t["encoderFinish"] = Stats.finish
            t["strips"] = Stats.strips.toDouble()
            val zip = if (plan != null && (purpose == Purpose.Download || !canShareFiles())) zip(handles, "$base-pages.zip") else null
            t["total"] = nowMs() - t0
            progress = 1f
            val cx = ((m.widthPx - env.layout.cardWidth * scale) / 2).roundToInt()
            val cy = (m.cardTopPx + studio.xpost.ui.card.chromeTop(env.layout.window) * scale).roundToInt()
            val result = ExportResult(handles, zip, m.widthPx, if (plan != null) plan.pageHeightPx.max() else m.heightPx, format, scale, wanted, bytes, stamp, exportId, local, watermarked, plan?.slices?.size ?: 1, t, cx, cy)
            // Only the latest picture is kept (as Blobs in JS); older ones would pile up in memory.
            last?.let { prev -> (prev.handles + listOfNotNull(prev.zipHandle)).forEach { dropBlob(it) } }
            last = result
            reportResult(result)
            deliver(result, purpose, tapAt)
            return result
        } catch (e: Throwable) {
            error = e.message ?: "Saving failed."
            app.snackbar = error
            report("exportState", "error: ${e.message}")
            if (purpose == Purpose.Copy) copyCancel()
            return null
        } finally {
            busy = false; label = ""
        }
    }

    private suspend fun deliver(r: ExportResult, purpose: Purpose, tapAt: Double) {
        when (purpose) {
            Purpose.Copy -> { copyResolve(r.handles.first()); app.snackbar = "Copied — paste it anywhere" }
            Purpose.Download -> download(r)
            Purpose.Save -> {
                // Sharing needs a recent tap; if rendering took long, ask for one more tap in the "ready" sheet.
                if (canShareFiles() && nowMs() - tapAt < 4500) {
                    when (share(r)) {
                        "ok" -> app.snackbar = "Saved"
                        "cancel" -> {}
                        "denied" -> app.sheet = SheetKind.Ready
                        else -> download(r)
                    }
                } else if (canShareFiles()) app.sheet = SheetKind.Ready
                else download(r)
            }
        }
    }

    fun download(r: ExportResult) {
        if (r.zipHandle != null) downloadJs(r.zipHandle) else r.handles.forEach { downloadJs(it) }
        app.snackbar = if (r.pages > 1) "Downloaded ${r.pages} pages" else "Downloaded"
    }

    suspend fun share(r: ExportResult): String = suspendCancellableCoroutine { c ->
        shareJs(r.handles.joinToString(","), "Post by @" + (app.session.post?.author?.handle ?: "")) { c.resume(it) }
    }

    /** Copy must start inside the tap (ClipboardItem with a pending promise), then the export resolves it. */
    fun startCopy(onResult: (String) -> Unit) = copyBeginJs(onResult)

    private suspend fun zip(handles: List<Int>, name: String): Int = suspendCancellableCoroutine { c -> zipJs(handles.joinToString(","), name) { c.resume(it) } }

    private fun reportResult(r: ExportResult) {
        report(
            "export",
            "{\"handles\":[${r.handles.joinToString(",")}],\"zip\":${r.zipHandle ?: "null"},\"width\":${r.width},\"height\":${r.height},\"format\":\"${r.format.ext}\"," +
                "\"scale\":${r.scale},\"requested\":${r.requestedScale},\"bytes\":${r.bytes},\"stamp\":${jsonStr(r.stamp)},\"exportId\":${jsonStr(r.exportId)}," +
                "\"local\":${r.local},\"watermarked\":${r.watermarked},\"pages\":${r.pages},\"contentX\":${r.contentX},\"contentY\":${r.contentY},\"timings\":{${r.timings.entries.joinToString(",") { "\"${it.key}\":${it.value.roundToInt()}" }}}}",
        )
        report("exportState", "done")
    }

    private fun xmp(stamp: String, id: String, source: String): String {
        fun esc(s: String) = s.replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;")
        return "<?xpacket begin=\"﻿\" id=\"W5M0MpCehiHzreSzNTczkc9d\"?>" +
            "<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">" +
            "<rdf:Description rdf:about=\"\" xmlns:xps=\"https://ns.xpost.studio/1.0/\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:xmp=\"http://ns.adobe.com/xap/1.0/\"" +
            " xps:Stamp=\"${esc(stamp)}\" xps:ExportId=\"${esc(id)}\" xps:Source=\"${esc(source)}\" xps:Software=\"XPost Studio\" xmp:CreatorTool=\"XPost Studio\">" +
            "<dc:source>${esc(source)}</dc:source></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end=\"r\"?>"
    }
}

fun canShareFiles(): Boolean = js("window.XPS.canShareFiles()")
fun webpSupported(): Boolean = js("(function () { try { var c = document.createElement('canvas'); c.width = c.height = 1; return c.toDataURL('image/webp').indexOf('data:image/webp') === 0; } catch (e) { return false; } })()")
private fun downloadJs(h: Int): Unit = js("window.XPS.download(h)")
private fun dropBlob(h: Int): Unit = js("window.XPS.drop(h)")
private fun shareJs(handles: String, title: String, cb: (String) -> Unit): Unit = js("window.XPS.share(handles, title, cb)")
private fun copyBeginJs(cb: (String) -> Unit): Unit = js("window.XPS.copyBegin(cb)")
private fun copyResolve(h: Int): Unit = js("window.XPS.copyResolve(h)")
private fun copyCancel(): Unit = js("window.XPS.copyCancel()")
private fun zipJs(handles: String, name: String, cb: (Int) -> Unit): Unit = js("window.XPS.zip(handles, name, cb)")
