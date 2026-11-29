package studio.xpost.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material3.ContainedLoadingIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalFloatingToolbar
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.ToggleButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.flow.first
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asComposeImageBitmap
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.compose.LocalPlatformContext
import coil3.compose.rememberAsyncImagePainter
import coil3.compose.setSingletonImageLoaderFactory
import coil3.network.ktor3.KtorNetworkFetcherFactory
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.toBitmap
import coil3.SingletonImageLoader
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.yield
import studio.xpost.platform.toJsBytes
import studio.xpost.data.Api
import studio.xpost.data.parsePostId
import studio.xpost.export.exportPng
import studio.xpost.fonts.AppFonts
import studio.xpost.fonts.FontLoader
import studio.xpost.model.Post
import studio.xpost.model.Segment
import studio.xpost.platform.downloadBytes
import studio.xpost.platform.jsHeapUsed
import studio.xpost.platform.nowMs
import studio.xpost.platform.queryParam
import studio.xpost.platform.randomUuid
import studio.xpost.platform.removeBootSplash
import studio.xpost.platform.report
import studio.xpost.platform.reportNum
import studio.xpost.platform.takeCommand
import kotlin.math.min
import kotlin.math.roundToInt

private val api = Api(queryParam("api") ?: studio.xpost.data.DEFAULT_API_BASE)

/** Lays the child out at [contentWidth] and scales it down to fit the available width (mobile preview). */
fun Modifier.scaleToFitWidth(contentWidth: Dp): Modifier = layout { measurable, constraints ->
    val cw = contentWidth.roundToPx()
    val placeable = measurable.measure(Constraints.fixedWidth(cw))
    val s = if (constraints.hasBoundedWidth) min(1f, constraints.maxWidth.toFloat() / cw) else 1f
    layout((cw * s).roundToInt(), (placeable.height * s).roundToInt()) {
        placeable.placeWithLayer(0, 0) {
            scaleX = s; scaleY = s; transformOrigin = TransformOrigin(0f, 0f)
        }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class, ExperimentalMaterial3Api::class)
@Composable
fun App() {
    setSingletonImageLoaderFactory { ctx ->
        ImageLoader.Builder(ctx).components { add(KtorNetworkFetcherFactory()) }.build()
    }
    val resolver = LocalFontFamilyResolver.current
    val platformContext = LocalPlatformContext.current
    val scope = rememberCoroutineScope()

    var fonts by remember { mutableStateOf<AppFonts?>(null) }
    var input by remember { mutableStateOf(queryParam("id") ?: "") }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var post by remember { mutableStateOf<Post?>(null) }
    var meta by remember { mutableStateOf("") }
    var scale by remember { mutableStateOf(3f) }
    var exporting by remember { mutableStateOf(false) }
    var exportStatus by remember { mutableStateOf("") }
    val style = remember { CardStyle() }

    LaunchedEffect(Unit) {
        withFrameNanos { }
        reportNum("firstFrameMs", nowMs())
        removeBootSplash()
        fonts = FontLoader.loadBase(resolver)
        withFrameNanos { }
        reportNum("fontsReadyMs", nowMs())
    }

    suspend fun load(raw: String) {
        val id = parsePostId(raw) ?: run { error = "Paste an x.com post link or id"; return }
        loading = true; error = null
        val t0 = nowMs()
        try {
            val r = api.tweet(id)
            val p = r.post
            if (!r.ok || p == null) { error = r.error ?: "Could not load post"; return }
            reportNum("fetchMs", nowMs() - t0)
            // Emoji/symbol fonts are fetched lazily (never in the app shell), only the chunks this post
            // needs, and before the card is drawn so no glyph is ever unresolved (see FontLoader).
            snapshotFlow { fonts }.first { it != null }
            val loaded = FontLoader.ensureEmoji(resolver, p.author.name + p.text)
            report("emojiChunks", loaded.joinToString(","))
            reportNum("emojiReadyMs", nowMs())
            post = p
            meta = "Source: ${r.source} · ${p.text.length} chars" + if (r.truncated) " · TRUNCATED" else ""
            withFrameNanos { }
            reportNum("cardShownMs", nowMs())
            report("postId", p.id)
        } catch (e: Throwable) {
            error = e.message ?: e.toString()
        } finally {
            loading = false
        }
    }

    suspend fun loadBitmaps(p: Post): Map<String, ImageBitmap> = coroutineScope {
        val urls = listOfNotNull(p.author.avatar, p.media.firstOrNull()?.url).distinct()
        val loader = SingletonImageLoader.get(platformContext)
        urls.map { u ->
            async {
                val res = loader.execute(ImageRequest.Builder(platformContext).data(api.media(u)).build())
                (res as? SuccessResult)?.let { u to it.image.toBitmap().asComposeImageBitmap() }
            }
        }.awaitAll().filterNotNull().toMap()
    }

    suspend fun export(p: Post, scale: Float, repeat: Int = 1, download: Boolean = true) {
        val f = fonts ?: return
        exporting = true
        exportStatus = "Rendering…"
        report("exportState", "running")
        withFrameNanos { } // let the loading indicator paint before the blocking render
        yield()
        try {
            val t0 = nowMs()
            FontLoader.ensureEmoji(resolver, p.author.name + p.text)
            val bitmaps = loadBitmaps(p)
            val target = if (repeat <= 1) p else p.copy(segments = List(repeat) { p.segments + Segment(studio.xpost.model.SegmentKind.Text, "\n\n") }.flatten())
            val exportId = randomUuid()
            val heapBefore = jsHeapUsed()
            val r = exportPng(
                target, style, f.card, resolver, bitmaps, scale,
                metadata = listOf("Software" to "XPost Studio", "ExportId" to exportId, "Source" to p.url, "Title" to "${p.author.name} on X"),
            )
            val t1 = nowMs()
            val name = "${p.author.handle}-${p.id}-${scale}x.png"
            if (download) downloadBytes(r.png.toJsBytes(), name, "image/png")
            val t2 = nowMs()
            val summary = "${r.width}×${r.height} · ${(r.png.size / 1024.0 / 1024.0 * 10).roundToInt() / 10.0} MB · ${(t2 - t0).roundToInt()} ms"
            exportStatus = summary
            report(
                "export",
                """{"scale":$scale,"repeat":$repeat,"width":${r.width},"height":${r.height},"bytes":${r.png.size},"layoutMs":${r.layoutMs},"renderMs":${r.renderMs},"encodeMs":${r.encodeMs},"metaMs":${r.metaMs},"downloadMs":${t2 - t1},"totalMs":${t2 - t0},"exportId":"$exportId","heapBefore":$heapBefore,"heapAfter":${jsHeapUsed()},"file":"$name"}""",
            )
            report("exportState", "done")
        } catch (e: Throwable) {
            exportStatus = "Export failed: ${e.message ?: e}"
            report("exportState", "error: ${e.message ?: e}")
        } finally {
            exporting = false
        }
    }

    // Automation hook: Playwright sets window.__xpsCmd = "load:<id>" | "export:<scale>[:<repeat>[:nodl]]".
    LaunchedEffect(Unit) {
        if (input.isNotBlank()) load(input)
        while (true) {
            takeCommand()?.let { cmd ->
                val parts = cmd.split(':')
                when (parts[0]) {
                    "load" -> { input = parts[1]; load(parts[1]) }
                    "fixture" -> { val fx = mixedFixture(); FontLoader.ensureEmoji(resolver, fx.author.name + fx.text).also { report("emojiChunks", it.joinToString(",")) }; post = fx; meta = "Fixture · ${fx.text.length} chars"; withFrameNanos { }; report("fixtureReady", "1") }
                    "export" -> post?.let { export(it, parts[1].toFloat(), parts.getOrNull(2)?.toInt() ?: 1, parts.getOrNull(3) != "nodl") }
                }
            }
            delay(100)
        }
    }

    val scroll = rememberScrollState()
    LaunchedEffect(Unit) { snapshotFlow { input }.collect { report("input", it) } }
    LaunchedEffect(Unit) { snapshotFlow { scroll.value }.collect { reportNum("scrollY", it.toDouble()) } }

    val f = fonts
    XpsTheme(f?.card) {
        if (f == null) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { LoadingIndicator() }
            return@XpsTheme
        }
        Scaffold(topBar = { TopAppBar(title = { Text("XPost Studio") }) }) { pad ->
            Box(Modifier.fillMaxSize().padding(pad)) {
                Column(
                    Modifier.fillMaxSize().verticalScroll(scroll).padding(horizontal = 16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Spacer(Modifier.height(8.dp))
                    Row(Modifier.fillMaxWidth().widthIn(max = 720.dp), verticalAlignment = Alignment.CenterVertically) {
                        OutlinedTextField(
                            value = input,
                            onValueChange = { input = it },
                            label = { Text("Post link") },
                            placeholder = { Text("https://x.com/…/status/…") },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
                            keyboardActions = KeyboardActions(onGo = { scope.launch { load(input) } }),
                            modifier = Modifier.weight(1f).semantics { contentDescription = "Post link" },
                        )
                        Spacer(Modifier.size(8.dp))
                        Button(onClick = { scope.launch { load(input) } }, enabled = !loading, shapes = androidx.compose.material3.ButtonDefaults.shapes()) {
                            Text("Load")
                        }
                    }
                    if (loading) { Spacer(Modifier.height(16.dp)); ContainedLoadingIndicator() }
                    error?.let { Spacer(Modifier.height(12.dp)); Text(it, color = MaterialTheme.colorScheme.error) }
                    post?.let { p ->
                        Spacer(Modifier.height(8.dp))
                        Text(meta, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Spacer(Modifier.height(12.dp))
                        val coilImages = ImageSource { url -> url?.let { rememberAsyncImagePainter(api.media(it)) } }
                        SelectionContainer {
                            PostFrame(p, style, f.card, coilImages, Modifier.scaleToFitWidth(style.frameWidth))
                        }
                        Spacer(Modifier.height(120.dp)) // room for the floating toolbar
                    }
                }

                if (post != null) {
                    HorizontalFloatingToolbar(
                        expanded = true,
                        modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 16.dp),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp),
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween)) {
                            val opts = listOf(1.5f, 3f)
                            opts.forEachIndexed { i, v ->
                                ToggleButton(
                                    checked = scale == v,
                                    onCheckedChange = { scale = v },
                                    shapes = when (i) {
                                        0 -> ButtonGroupDefaults.connectedLeadingButtonShapes()
                                        opts.lastIndex -> ButtonGroupDefaults.connectedTrailingButtonShapes()
                                        else -> ButtonGroupDefaults.connectedMiddleButtonShapes()
                                    },
                                ) { Text(if (v == 1.5f) "1.5×" else "3×") }
                            }
                        }
                        Spacer(Modifier.size(8.dp))
                        if (exporting) LoadingIndicator(Modifier.size(40.dp))
                        else FilledTonalButton(onClick = { post?.let { p -> scope.launch { export(p, scale) } } }) { Text("Export PNG") }
                    }
                    if (exportStatus.isNotEmpty()) {
                        Text(
                            exportStatus,
                            style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 4.dp),
                        )
                    }
                }
            }
        }
    }
}

/** Stress fixture for text rendering: bidi, bold in both scripts, emoji sequences, isolates. */
internal fun mixedFixture(): Post {
    fun t(x: String, bold: Boolean = false) = Segment(studio.xpost.model.SegmentKind.Text, x, bold = bold)
    fun m(x: String) = Segment(studio.xpost.model.SegmentKind.Mention, x, "https://x.com/" + x.drop(1))
    fun u(x: String) = Segment(studio.xpost.model.SegmentKind.Url, x, "https://" + x)
    fun h(x: String) = Segment(studio.xpost.model.SegmentKind.Hashtag, x, "https://x.com/hashtag/" + x.drop(1))
    val segs = listOf(
        t("שלום עולם! זהו פוסט בדיקה עם "), t("טקסט מודגש", bold = true), t(" ו־English words בתוך משפט עברי.\n"),
        m("@jack"), t(" כתב על "), h("#Compose"), t(" ועל גרסה 1.12.2 (בטא?) — "), u("kotlinlang.org/docs"), t("\n\n"),
        t("Mixed line: the word "), t("שלום", bold = true), t(" means peace, and 123 stays LTR.\n"),
        t("Emoji: 😀 😂 🥹 ❤️ 👍🏽 🚀 🇮🇱 🇺🇸 👨‍👩‍👧‍👦 🏳️‍🌈 1️⃣ ©️ ✅ 🔥🔥🔥\n"),
        t("Bold English: ", bold = false), t("This sentence is bold.", bold = true), t(" This one is not.\n\n"),
        t("סוף הפוסט 🎉 END-OF-POST"),
    )
    val text = segs.joinToString("") { it.text }
    return Post(
        id = "fixture", url = "https://x.com/example/status/1", text = text, segments = segs,
        author = studio.xpost.model.Author("בודק Tester ✨", "tester", null, studio.xpost.model.VerifiedKind.Blue),
        createdAt = 1795964425000, metrics = studio.xpost.model.Metrics(12, 345, 6, 7890, 12, 1234567),
    )
}
