@file:OptIn(ExperimentalWasmJsInterop::class)

package studio.xpost.export

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.text.font.FontFamily
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import studio.xpost.data.DEFAULT_CAPTION
import studio.xpost.data.fillCaption
import studio.xpost.data.isDraft
import studio.xpost.data.parsePostId
import studio.xpost.fonts.FontLoader
import studio.xpost.platform.browserLang
import studio.xpost.platform.currentYear
import studio.xpost.platform.deviceMemoryGb
import studio.xpost.platform.encodeUriComponent
import studio.xpost.platform.isIos
import studio.xpost.platform.isTouch
import studio.xpost.platform.locationHost
import studio.xpost.platform.nowMs
import studio.xpost.platform.randomId
import studio.xpost.platform.report
import studio.xpost.platform.reportNum
import studio.xpost.platform.timeZone
import studio.xpost.platform.tzOffsetMinutes
import studio.xpost.platform.viewportHeight
import studio.xpost.platform.viewportWidth
import studio.xpost.style.Layout
import studio.xpost.style.Look
import studio.xpost.style.Show
import studio.xpost.ui.AppState
import studio.xpost.ui.SheetKind
import studio.xpost.ui.card.CardEnv
import studio.xpost.ui.card.OffsetDates
import studio.xpost.ui.card.RenderDoc
import studio.xpost.watermark.Watermark
import kotlin.coroutines.resume
import kotlin.math.roundToInt

enum class Purpose { Save, Copy, Download, Share }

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

/** Everything the pixels of an export depend on: an equal key means an identical picture. */
data class RenderKey(
    val doc: RenderDoc,
    val look: Look,
    val layout: Layout,
    val show: Show,
    val font: FontFamily,
    val mono: FontFamily?,
    val scale: Float,
    val split: Boolean,
    /** [studio.xpost.data.ImageStore.version]: an image that arrives later changes the picture. */
    val images: Int,
    /** [FontLoader.version]: a font (card font, emoji, symbols) that arrives later changes the picture. */
    val fonts: Int,
)

/**
 * A picture rendered ahead of time: its raw pixels sit in the encoder worker (one held render per
 * page). It carries no export id, watermark or metadata yet and nothing has been logged; those are
 * added per user action by [ExportFlow.run] (see [Encoder.finalize]).
 */
class Prepared(val key: RenderKey, val m: Measured, val plan: SplitPlan?, val holds: List<Int>, val timings: Map<String, Double>)

private class PrepTask(val key: RenderKey, val result: CompletableDeferred<Prepared?>) {
    lateinit var job: Job
    var progress by mutableFloatStateOf(0f)
    /** A user action is waiting for this render: settings changes must not cancel it. */
    var pinned = false
    var failed = false
}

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
    /** What the running export is for (its button shows the progress). */
    var purpose by mutableStateOf<Purpose?>(null)
        private set
    /** What the "ready" sheet's main button does (Save: save or share the file; Share: share it with the caption). */
    var readyFor by mutableStateOf(Purpose.Save)

    val defaultScale: Float get() = if (isTouch()) 2f else 3f

    // Background pre-render: at most one held picture (the current settings) plus one render in flight.
    private var prepared: Prepared? = null
    private var task: PrepTask? = null
    /** One offscreen render at a time (GlBackdrop and Stats are shared). */
    private val renderLock = Mutex()
    private var copyToast: String? = null

    /** Pixel size of the export at [scale] for the current doc (fast: one layout pass at 1x). */
    fun previewSize(doc: RenderDoc, env: CardEnv, scale: Float): Pair<Int, Int> {
        val m = Exporter.measure(inputs(doc, env), 1f)
        return (m.widthDp * scale).roundToInt() to (m.heightDp * scale).roundToInt()
    }

    private fun inputs(doc: RenderDoc, env: CardEnv) = RenderInputs(doc, env, app.resolver, viewerDates)

    private fun keyOf(doc: RenderDoc, env: CardEnv, scale: Float, split: Boolean) =
        RenderKey(doc, env.look, env.layout, env.show, env.font, env.mono, scale, split, app.images.version, FontLoader.version)

    /** Images or fonts arrived since [key] was taken: pixels rendered for it may be a mix of before and after. */
    private fun stale(key: RenderKey) = key.images != app.images.version || key.fonts != FontLoader.version

    private fun envFor(doc: RenderDoc, split: Boolean): CardEnv = app.env(doc).let { e -> if (split) e.copy(layout = e.layout.flat()) else e }

    /** Largest picture kept raw for a pre-render (4 bytes per pixel in the worker); bigger ones are rendered on demand. */
    private fun holdBudget(): Double {
        val mem = deviceMemoryGb()
        return when { isIos() -> 16e6; mem <= 2 -> 12e6; mem <= 4 -> 24e6; else -> 40e6 }
    }

    // ------------------------------------------------------------------------ pre-render

    /**
     * Keeps a pre-render of the current picture ready, so Share (and Save / Copy) need no render
     * after the tap: watches everything the picture depends on, waits until it has been still for a
     * moment, then renders in the background. A change cancels the render in flight and starts over.
     * Nothing is logged here: the export row is created per user action in [run].
     */
    suspend fun keepPrepared() {
        snapshotFlow {
            if (app.session.response == null || app.drawing) null
            else app.doc()?.let { doc ->
                val split = app.prefs.split ?: false
                // Read every input of the key here so a change restarts the wait.
                Triple(keyOf(doc, envFor(doc, split), app.prefs.scale ?: defaultScale, split), app.prefs.exportFormat, doc)
            }
        }.collectLatest { s ->
            if (s == null) { forgetPrepared(); return@collectLatest }
            // Something changed: a render of the old state is wasted work (unless a tap is waiting for it).
            task?.takeIf { !it.pinned }?.job?.cancel()
            while (true) {
                delay(PRERENDER_DEBOUNCE_MS)
                while (busy) delay(250)
                // The fonts the picture needs come first (loading one bumps FontLoader.version, which
                // restarts this wait with the new key).
                app.ensureFonts()
                val doc = s.third
                val split = s.first.split
                val env = envFor(doc, split)
                val inp = inputs(doc, env)
                val m1 = Exporter.measure(inp, 1f)
                val scale = ScalePlanner.plan(m1.widthDp, m1.heightDp, s.first.scale, s.second, isIos(), deviceMemoryGb())
                val key = keyOf(doc, env, scale, split)
                if (prepared?.key == key) return@collectLatest
                if (m1.widthDp * m1.heightDp * scale * scale > holdBudget()) { forgetPrepared(); report("prerender", "skipped"); return@collectLatest }
                val t = start(key, inp, m1, background = true)
                // Done, or failed (no retry loop). Null otherwise means an export of other settings went
                // first and cancelled it: render again once that is over.
                if (t.result.await() != null || t.failed) return@collectLatest
            }
        }
    }

    private fun forgetPrepared() {
        task?.job?.cancel(); task = null
        prepared?.holds?.forEach(Encoder::drop); prepared = null
        report("prerender", "idle")
    }

    /** Starts (or joins) the render of [key] into held pixels. */
    private fun start(key: RenderKey, inp: RenderInputs, m1: Measured, background: Boolean): PrepTask {
        task?.let { if (it.key == key && it.job.isActive) return it; it.job.cancel() }
        // The held picture is for older settings: free it now rather than holding two.
        prepared?.let { if (it.key != key) { it.holds.forEach(Encoder::drop); prepared = null } }
        val t = PrepTask(key, CompletableDeferred())
        t.job = app.scope.launch(start = CoroutineStart.LAZY) {
            try {
                report("prerender", "rendering")
                val p = renderLock.withLock { renderHeld(key, inp, m1, if (background) 8L else 1L) { t.progress = it } }
                prepared = p
                t.result.complete(p)
                report("prerender", "ready")
                reportNum("prerenderMs", p.timings["render"] ?: 0.0)
            } catch (e: CancellationException) {
                t.result.complete(null)
                throw e
            } catch (e: Throwable) {
                t.failed = true
                t.result.complete(null)
                report("prerender", "error: ${e.message}")
                if (e.message?.startsWith("ink check") == true) report("inkCheck", "prerender: ${e.message}")
            }
        }
        task = t
        t.job.start()
        return t
    }

    private suspend fun renderHeld(key: RenderKey, inp: RenderInputs, m1: Measured, pauseMs: Long, onProgress: (Float) -> Unit): Prepared {
        inp.doc.annotations.filter { it.text.isNotEmpty() }.joinToString(" ") { it.text }.takeIf { it.isNotEmpty() }?.let { app.session.ensureGlyphs(it) }
        val t0 = nowMs()
        val scale = key.scale
        val m = Exporter.measure(inp, scale)
        val plan = if (key.split) Splitter.plan(m, inp.env.layout.padding ?: 40f, null, m1.widthDp * 1.25f) else null
        val align = Watermark.stripAlign(Watermark.cellPxFor(scale))
        val holds = mutableListOf<Held>()
        Stats.reset()
        try {
            if (plan == null) {
                holds += Exporter.renderToHold(inp, scale, m.widthPx, m.heightPx, align, pauseMs, onProgress) { studio.xpost.ui.card.PostFrame(inp.doc, inp.env) }
            } else {
                val n = plan.slices.size
                for (i in 0 until n) holds += Exporter.renderToHold(inp, scale, plan.pageWidthPx, plan.pageHeightPx[i], align, pauseMs, { onProgress((i + it) / n) }) {
                    SplitPageContent(inp, m, plan, i)
                }
            }
            // Never keep a picture that may be incomplete: Save / Share / Copy then render it again.
            if (stale(key)) throw IllegalStateException("fonts or images arrived during the render")
            holds.firstOrNull { !it.ink.ok }?.let { throw IllegalStateException("ink check: ${it.ink}") }
        } catch (e: Throwable) {
            holds.forEach { Encoder.drop(it.job) }
            throw e
        }
        val t = mapOf("render" to nowMs() - t0, "mainRender" to Stats.render, "mainHandoff" to Stats.handoff, "gpuBackdrop" to Stats.gl, "loop" to Stats.loop, "yielded" to Stats.yielded, "strips" to Stats.strips.toDouble(),
            "inkChecked" to holds.sumOf { it.ink.checked }.toDouble(), "inkMissing" to 0.0, "safeRetry" to 0.0)
        return Prepared(key, m, plan, holds.map { it.job }, t)
    }

    // ---------------------------------------------------------------------------- export

    /**
     * One user action (save / share / copy / download): fingerprints (one `POST /api/exports`, so one
     * log row), then watermarks and encodes, then delivers according to [purpose]. Uses the
     * background pre-render when it matches (or joins it while it runs); otherwise renders now.
     */
    suspend fun run(purpose: Purpose, tapAt: Double = nowMs(), forceSplit: Boolean? = null, formatOverride: Format? = null, scaleOverride: Float? = null): ExportResult? {
        if (busy) return null
        busy = true; this.purpose = purpose; progress = 0f; error = null; label = "Getting ready…"
        try {
            // Fonts and emoji the picture needs must be in before it is drawn.
            app.ensureFonts()
            app.doc()?.annotations?.filter { it.text.isNotEmpty() }?.joinToString(" ") { it.text }?.let { app.session.ensureGlyphs(it) }
            val doc = app.doc() ?: return null
            val prefs = app.prefs
            val split0 = forceSplit ?: prefs.split ?: false
            val env = envFor(doc, split0)
            val format = formatOverride ?: if (purpose == Purpose.Copy) Format.Png else prefs.exportFormat
            val wanted = scaleOverride ?: prefs.scale ?: defaultScale
            val t = mutableMapOf<String, Double>()
            val t0 = nowMs()
            val inp = inputs(doc, env)
            val m1 = Exporter.measure(inp, 1f)
            val scale = ScalePlanner.plan(m1.widthDp, m1.heightDp, wanted, format, isIos(), deviceMemoryGb())
            val key = keyOf(doc, env, scale, split0)

            // 1. Pixels: the pre-render of exactly this picture, if there is one (still running: wait for it).
            var pre = prepared?.takeIf { it.key == key }
            if (pre == null) {
                val running = task?.takeIf { it.key == key && it.job.isActive }
                if (running != null) {
                    running.pinned = true
                    label = "Rendering…"
                    pre = coroutineScope {
                        val watch = launch { snapshotFlow { running.progress }.collect { progress = it * 0.9f } }
                        running.result.await().also { watch.cancel() }
                    }
                } else task?.job?.cancel() // a background render of other settings: this one goes first
            }
            val m = pre?.m ?: Exporter.measure(inp, scale)
            t["measure"] = nowMs() - t0
            val split = split0
            val plan = if (pre != null) pre.plan else if (split) Splitter.plan(m, env.layout.padding ?: 40f, null, m1.widthDp * 1.25f) else null

            // 2. Fingerprint: server stamp, or a local id when offline / rate limited. Exactly one per action.
            label = if (pre != null) "Finishing…" else "Getting ready…"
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

            val draft = isDraft(doc.post.id)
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
            val n = plan?.slices?.size ?: 1
            val digits = maxOf(2, n.toString().length)
            fun name(i: Int) = if (plan == null) "$base.${format.ext}" else "$base-${(i + 1).toString().padStart(digits, '0')}of${n.toString().padStart(digits, '0')}.${format.ext}"
            fun pageW() = plan?.pageWidthPx ?: m.widthPx
            fun pageH(i: Int) = plan?.pageHeightPx?.get(i) ?: m.heightPx
            val handles = mutableListOf<Int>()
            var watermarked = true
            var bytes = 0L
            val t2 = nowMs()
            if (pre != null) {
                // 3a. Watermark + encode the held pixels (the render happened before the tap).
                pre.timings.forEach { (k, v) -> t[k] = v }
                t["prepared"] = 1.0
                for (i in 0 until n) {
                    if (n > 1) label = "Page ${i + 1} of $n…"
                    val e = Encoder.finalize(pre.holds[i], format, pageW(), pageH(i), prefs.quality, meta, wm, name(i))
                    handles += e.handle; watermarked = watermarked && e.watermarked; bytes += e.bytes
                    progress = 0.9f + 0.07f * (i + 1) / n
                }
                t["render+encode"] = nowMs() - t2
                t["encoderFinish"] = nowMs() - t2
            } else {
                // 3b. Render now, streaming strips into the encoder (stamp and watermark already known).
                t["prepared"] = 0.0
                renderLock.withLock {
                    Stats.reset()
                    var checked = 0; var missing = 0; var retries = 0
                    for (i in 0 until n) {
                        label = if (plan == null) "Rendering…" else "Page ${i + 1} of $n…"
                        suspend fun render(safe: Boolean) = Exporter.renderToEncoder(inp, scale, pageW(), pageH(i), format, prefs.quality, meta, wm, name(i), { progress = (i + it) / n * 0.97f }, safe) {
                            if (plan == null) studio.xpost.ui.card.PostFrame(inp.doc, inp.env) else SplitPageContent(inp, m, plan, i)
                        }
                        var e = render(safe = false)
                        // The full text, always: a picture with a blank text line (or drawn while a font or
                        // image arrived) is thrown away and drawn again the safe way (no culling, new scene).
                        if (!e.ink.ok || stale(key)) {
                            report("inkCheck", "retry page ${i + 1}: ${if (stale(key)) "fonts or images arrived" else e.ink.toString()}")
                            dropBlob(e.handle)
                            retries++
                            e = render(safe = true)
                            if (!e.ink.ok) report("inkCheck", "still blank after the safe render, page ${i + 1}: ${e.ink}")
                        }
                        checked += e.ink.checked; missing += e.ink.missing
                        handles += e.handle; watermarked = watermarked && e.watermarked; bytes += e.bytes
                    }
                    t["inkChecked"] = checked.toDouble()
                    t["inkMissing"] = missing.toDouble()
                    t["safeRetry"] = retries.toDouble()
                    t["render+encode"] = nowMs() - t2
                    t["mainRender"] = Stats.render
                    t["mainHandoff"] = Stats.handoff
                    t["gpuBackdrop"] = Stats.gl
                    t["loop"] = Stats.loop
                    t["yielded"] = Stats.yielded
                    t["encoderFinish"] = Stats.finish
                    t["strips"] = Stats.strips.toDouble()
                }
            }
            val zip = if (plan != null && (purpose == Purpose.Download || !canShareFiles())) zip(handles, "$base-pages.zip") else null
            t["total"] = nowMs() - t0
            progress = 1f
            val cx = ((m.widthPx - env.layout.cardWidth * scale) / 2).roundToInt()
            val cy = (m.cardTopPx + studio.xpost.ui.card.chromeTop(env.layout.window) * scale).roundToInt()
            val result = ExportResult(handles, zip, m.widthPx, if (plan != null) plan.pageHeightPx.max() else m.heightPx, format, scale, wanted, bytes, stamp, exportId, local, watermarked, n, t, cx, cy)
            // Only the latest picture is kept (as Blobs in JS); older ones would pile up in memory.
            last?.let { prev -> (prev.handles + listOfNotNull(prev.zipHandle)).forEach { dropBlob(it) } }
            last = result
            reportResult(result)
            deliver(result, purpose, tapAt)
            return result
        } catch (e: CancellationException) {
            if (purpose == Purpose.Copy) copyCancel()
            throw e
        } catch (e: Throwable) {
            error = e.message ?: "Saving failed."
            app.snackbar = error
            report("exportState", "error: ${e.message}")
            if (purpose == Purpose.Copy) copyCancel()
            return null
        } finally {
            busy = false; label = ""; this.purpose = null; copyToast = null
        }
    }

    private suspend fun deliver(r: ExportResult, purpose: Purpose, tapAt: Double) {
        when (purpose) {
            Purpose.Copy -> { copyResolve(r.handles.first()); app.snackbar = copyToast ?: "Copied — paste it anywhere" }
            Purpose.Download -> download(r)
            Purpose.Save -> {
                // Sharing needs a recent tap; if rendering took long, ask for one more tap in the "ready" sheet.
                if (canShareFiles() && nowMs() - tapAt < GESTURE_MS) {
                    when (share(r)) {
                        "ok" -> app.snackbar = "Saved"
                        "cancel" -> {}
                        "denied" -> ready(Purpose.Save)
                        else -> download(r)
                    }
                } else if (canShareFiles()) ready(Purpose.Save)
                else download(r)
            }
            Purpose.Share -> {
                if (canShareFiles() && nowMs() - tapAt < GESTURE_MS) shareDone(shareWithCaption(r), fromReady = false)
                else if (canShareFiles()) ready(Purpose.Share)
                else app.sheet = SheetKind.ShareTargets
            }
        }
    }

    private fun ready(p: Purpose) { readyFor = p; app.sheet = SheetKind.Ready }

    fun download(r: ExportResult) {
        if (r.zipHandle != null) downloadJs(r.zipHandle) else r.handles.forEach { downloadJs(it) }
        app.snackbar = if (r.pages > 1) "Downloaded ${r.pages} pages" else "Downloaded"
    }

    suspend fun share(r: ExportResult): String = suspendCancellableCoroutine { c ->
        shareJs(r.handles.joinToString(","), shareTitle()) { c.resume(it) }
    }

    // ----------------------------------------------------------------------------- share

    /** Title for share sheets ("Post by @handle"). */
    fun shareTitle(): String = "Post by @" + handle()

    private fun handle(): String = app.edits?.handle?.takeIf { it.isNotBlank() } ?: app.session.post?.author?.handle ?: ""

    /** The post on X, or null for a post made by hand. */
    fun postUrl(): String? {
        val p = app.session.post ?: return null
        return if (isDraft(p.id)) null else "https://x.com/${p.author.handle}/status/${p.id}"
    }

    /** The site the app runs on, from the page's own address. */
    fun siteUrl(): String = "https://" + locationHost()

    /** The share caption from the user's template (Customize → Export), with the runtime host. */
    fun caption(): String = fillCaption(app.prefs.caption ?: DEFAULT_CAPTION, handle(), postUrl() ?: "", locationHost())

    /** The link a link-only target (Facebook, LinkedIn…) gets: the post, or the site for a hand-made post. */
    private fun link(): String = postUrl() ?: siteUrl()

    /** Caption minus the line that is exactly [link] (for targets that take the link separately). */
    private fun captionWithout(link: String): String = caption().lines().filter { it.trim() != link }.joinToString("\n").trim()

    /** Public share URLs for the fallback sheet (browsers without a share menu for files). */
    fun shareTargets(): List<Pair<String, String>> {
        val text = caption()
        val link = link()
        val e = ::encodeUriComponent
        return listOf(
            "X" to "https://x.com/intent/post?text=${e(text)}",
            "WhatsApp" to "https://wa.me/?text=${e(text)}",
            "Telegram" to "https://t.me/share/url?url=${e(link)}&text=${e(captionWithout(link))}",
            "Facebook" to "https://www.facebook.com/sharer/sharer.php?u=${e(link)}",
            "LinkedIn" to "https://www.linkedin.com/sharing/share-offsite/?url=${e(link)}",
            "Reddit" to "https://www.reddit.com/submit?url=${e(link)}&title=${e(shareTitle())}",
            "Email" to "mailto:?subject=${e(shareTitle())}&body=${e(text)}",
        )
    }

    /** Native share of the picture with the caption (the caption also goes to the clipboard). */
    suspend fun shareWithCaption(r: ExportResult): String = suspendCancellableCoroutine { c ->
        shareFilesJs(r.handles.joinToString(","), shareTitle(), caption()) { c.resume(it) }
    }

    /** Handles the outcome of a native share. Cancelling is silent. */
    fun shareDone(res: String, fromReady: Boolean) {
        report("shareResult", res)
        when {
            res == "ok-copied" -> { if (fromReady) app.sheet = SheetKind.None; app.snackbar = "Caption copied — paste it if the app doesn't add it" }
            res == "ok" -> { if (fromReady) app.sheet = SheetKind.None; app.snackbar = "Shared" }
            res == "cancel" -> {}
            res == "denied" && !fromReady -> ready(Purpose.Share)
            res == "unsupported" -> app.sheet = SheetKind.ShareTargets
            else -> app.snackbar = "Couldn't open the share menu. Try Save or Copy instead."
        }
    }

    /**
     * The Share button. Must be called inside the tap: the share call needs the tap's user activation.
     * - Files can be shared: export (instant when pre-rendered) and open the system share sheet.
     * - Only text can be shared: share caption + link right away, and copy the picture to paste in.
     * - No share menu at all (e.g. desktop Firefox, Linux): our own sheet of share links.
     */
    fun shareTap(tapAt: Double) {
        if (busy) return
        when {
            canShareFiles() -> app.scope.launch { run(Purpose.Share, tapAt) }
            hasShareJs() -> {
                val link = postUrl() ?: siteUrl()
                val withLink = caption().lines().any { it.trim() == link }
                var copyOk = true
                startCopy { res -> if (res.startsWith("error") || res == "unsupported") copyOk = false }
                shareTextJs(shareTitle(), if (withLink) captionWithout(link) else caption(), if (withLink) link else null) { res ->
                    report("shareResult", res)
                    if (res.startsWith("error")) app.snackbar = "Couldn't open the share menu. Try Save or Copy instead."
                }
                copyToast = "Picture copied too — paste it into your post"
                app.scope.launch {
                    run(Purpose.Copy)
                    if (!copyOk) app.snackbar = "Couldn't copy the picture here — use Save, then attach it"
                }
            }
            else -> app.sheet = SheetKind.ShareTargets
        }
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

    private companion object {
        /** Quiet time after the last change before pre-rendering. */
        const val PRERENDER_DEBOUNCE_MS = 700L
        /** Chrome's user activation lasts ~5 s; past this, ask for a fresh tap. */
        const val GESTURE_MS = 4500.0
    }
}

fun canShareFiles(): Boolean = js("window.XPS.canShareFiles()")
fun webpSupported(): Boolean = js("(function () { try { var c = document.createElement('canvas'); c.width = c.height = 1; return c.toDataURL('image/webp').indexOf('data:image/webp') === 0; } catch (e) { return false; } })()")
private fun downloadJs(h: Int): Unit = js("window.XPS.download(h)")
private fun dropBlob(h: Int): Unit = js("window.XPS.drop(h)")
private fun shareJs(handles: String, title: String, cb: (String) -> Unit): Unit = js("window.XPS.share(handles, title, cb)")
private fun shareFilesJs(handles: String, title: String, text: String, cb: (String) -> Unit): Unit = js("window.XPS.shareFiles(handles, title, text, cb)")
private fun shareTextJs(title: String, text: String, url: String?, cb: (String) -> Unit): Unit = js("window.XPS.shareText(title, text, url, cb)")
private fun hasShareJs(): Boolean = js("window.XPS.hasShare()")
private fun copyBeginJs(cb: (String) -> Unit): Unit = js("window.XPS.copyBegin(cb)")
private fun copyResolve(h: Int): Unit = js("window.XPS.copyResolve(h)")
private fun copyCancel(): Unit = js("window.XPS.copyCancel()")
private fun zipJs(handles: String, name: String, cb: (Int) -> Unit): Unit = js("window.XPS.zip(handles, name, cb)")
