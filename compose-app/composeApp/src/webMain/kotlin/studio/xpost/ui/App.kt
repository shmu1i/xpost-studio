package studio.xpost.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Snackbar
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import studio.xpost.data.parsePostId
import studio.xpost.export.Format
import studio.xpost.export.Purpose
import studio.xpost.export.viewerDates
import studio.xpost.fonts.AppFonts
import studio.xpost.fonts.FontLoader
import studio.xpost.platform.nowMs
import studio.xpost.platform.onPopState
import studio.xpost.platform.onPrefersDarkChange
import studio.xpost.platform.prefersDark
import studio.xpost.platform.queryParam
import studio.xpost.platform.removeBootSplash
import studio.xpost.platform.report
import studio.xpost.platform.reportNum
import studio.xpost.platform.setThemeColor
import studio.xpost.platform.takeCommand
import studio.xpost.style.hex
import studio.xpost.ui.card.LocalDates

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun App() {
    val resolver = LocalFontFamilyResolver.current
    val scope = rememberCoroutineScope()
    var fonts by remember { mutableStateOf<AppFonts?>(null) }
    LaunchedEffect(Unit) {
        withFrameNanos { }
        reportNum("firstFrameMs", nowMs())
        fonts = FontLoader.loadBase(resolver)
        reportNum("fontsReadyMs", nowMs())
    }
    val f = fonts
    if (f == null) {
        Box(Modifier.fillMaxSize().background(appBackground(prefersDark())), contentAlignment = Alignment.Center) { }
        return
    }
    val app = remember { AppState(scope, f.card, resolver) }
    LaunchedEffect(Unit) {
        app.systemDark = prefersDark()
        onPrefersDarkChange { app.systemDark = it }
        app.session.ensureGlyphs = { FontLoader.ensureGlyphs(resolver, it) }
        // Deep links: ?id=, ?url=, and the share target (?text= / ?url= / ?title=).
        val incoming = listOf("id", "url", "text", "title").firstNotNullOfOrNull { k -> queryParam(k)?.takeIf { it.isNotBlank() } }
        val id = incoming?.let(::parsePostId)
        // Some apps share "text" plus a separate "url": look for a post link in all of them.
        val all = listOf("id", "url", "text", "title").mapNotNull { queryParam(it) }.joinToString(" ")
        val found = id ?: parsePostId(all)
        if (found != null) app.open(found, push = false) else if (incoming != null) { app.input = incoming; app.inputError = studio.xpost.data.whyNotAPost(incoming) ?: "That doesn't look like a link to a post." }
        onPopState {
            val pid = queryParam("id")?.let(::parsePostId)
            if (pid == null) app.goHome(push = false) else app.open(pid, push = false)
        }
        withFrameNanos { }
        removeBootSplash()
        reportNum("appReadyMs", nowMs())
    }
    LaunchedEffect(Unit) {
        snapshotFlow { app.session.response?.post?.id to app.session.palette }.collect { (pid, _) ->
            if (pid != null) { withFrameNanos { }; reportNum("cardShownMs", nowMs()); report("postId", pid) }
        }
    }
    LaunchedEffect(Unit) { automation(app) }
    // Background pre-render of the current picture (Share / Save / Copy start from it).
    LaunchedEffect(Unit) { app.export.keepPrepared() }

    LaunchedEffect(app.prefs.font, app.prefs.window) { app.ensureFonts() }
    // A small, one-time joke for Windows visitors when the Edge-style frame shows up.
    val onEditor0 = app.session.response != null
    val window = studio.xpost.style.WindowKind.of(app.prefs.window) ?: app.deviceWindow
    LaunchedEffect(onEditor0, window) {
        if (onEditor0 && window == studio.xpost.style.WindowKind.Windows && studio.xpost.platform.storageGet("xps:edge-joke") == null) {
            delay(900)
            studio.xpost.platform.storageSet("xps:edge-joke", "1")
            app.snackbar = "Edge? Bold choice."
        }
    }
    XpsTheme(app.dark, f.card, app.accent) {
        val bg = MaterialTheme.colorScheme.surface
        val scheme = MaterialTheme.colorScheme
        androidx.compose.runtime.SideEffect { lastScheme = scheme }
        LaunchedEffect(app.dark) { setThemeColor(bg.hex(), app.dark); studio.xpost.platform.setColorScheme(app.dark) }
        androidx.compose.runtime.CompositionLocalProvider(LocalDates provides viewerDates) {
            // A Surface (not a plain Box) so LocalContentColor is onSurface for everything inside.
            androidx.compose.material3.Surface(Modifier.fillMaxSize(), color = bg, contentColor = MaterialTheme.colorScheme.onSurface) {
            Box(Modifier.fillMaxSize().safeDrawingPadding()) {
                val onEditor = app.session.currentId != null
                AnimatedContent(
                    onEditor,
                    transitionSpec = {
                        (fadeIn(tween(220)) + androidx.compose.animation.scaleIn(androidx.compose.animation.core.spring(dampingRatio = 0.8f, stiffness = 380f), initialScale = 0.96f)) togetherWith
                            (fadeOut(tween(120)) + androidx.compose.animation.scaleOut(tween(160), targetScale = 1.02f))
                    },
                    label = "screen",
                ) { editor ->
                    if (editor) EditorScreen(app) else HomeScreen(app)
                }
                Sheets(app)
                FullViewer(app)
                if (app.drawing) DrawScreen(app)
                app.snackbar?.let { msg ->
                    LaunchedEffect(msg) { delay(2600); if (app.snackbar == msg) app.snackbar = null }
                    Snackbar(Modifier.align(Alignment.BottomCenter).padding(16.dp)) { Text(msg) }
                }
            }
            }
        }
    }
}

/** Test hooks: Playwright sets window.__xpsCmd; results are published on window.__xps. */
private suspend fun automation(app: AppState) {
    while (true) {
        val cmd = takeCommand()
        if (cmd != null) {
            val parts = cmd.split(':')
            try {
                when (parts[0]) {
                    "load" -> app.open(parts[1], push = false)
                    "export" -> {
                        val fmt = Format.entries.first { it.ext == parts[1] || it.name.lowercase() == parts[1] }
                        val split = parts.getOrNull(3)?.let { it == "split" }
                        report("exportState", "running")
                        app.export.run(Purpose.Download, forceSplit = split, formatOverride = fmt, scaleOverride = parts[2].toFloat())
                    }
                    "share" -> app.export.shareTap(nowMs())
                    "shareTarget" -> openShareTarget(app.export.shareTargets().first { it.first == parts[1] }.second)
                    "variation" -> app.variation = parts[1].toInt()
                    "theme" -> app.updatePrefs { it.copy(theme = parts[1].takeIf { t -> t != "auto" }) }
                    "prefs" -> app.updatePrefs { studio.xpost.data.json.decodeFromString(studio.xpost.data.Prefs.serializer(), cmd.substringAfter(':')) }
                    "sheet" -> app.sheet = SheetKind.valueOf(parts[1])
                    "tab" -> { app.sheet = SheetKind.Customize; app.customizeTab = parts[1].toIntOrNull() ?: Tab.valueOf(parts[1]).ordinal }
                    "edits" -> { val e = studio.xpost.data.json.decodeFromString(studio.xpost.data.PostEdits.serializer(), cmd.substringAfter(':')); app.updateEdits { e } }
                    "clearEdits" -> app.clearEdits()
                    "draft" -> app.newDraft()
                    "submit" -> { app.goHome(); app.input = cmd.substringAfter(':'); app.submit() }
                    "ann" -> app.setAnnotations(studio.xpost.data.json.decodeFromString(kotlinx.serialization.builtins.ListSerializer(studio.xpost.ui.card.Ann.serializer()), cmd.substringAfter(':')))
                    "draw" -> { app.sheet = SheetKind.None; app.drawing = parts[1] == "on" }
                    "drawTool" -> drawCommand(cmd.substringAfter(':'))
                    "fonts" -> app.ensureFonts()
                    "fault" -> studio.xpost.ui.card.cullFaultForTests = parts.getOrNull(1) == "cull"
                    "contrast" -> report("contrast", lastScheme?.let(::contrastAudit) ?: "null")
                    "env" -> report("env", "{\"os\":\"${app.os}\",\"sheet\":\"${app.sheet}\",\"readyFor\":\"${app.export.readyFor}\",\"window\":\"${app.doc()?.let { app.env(it).layout.window.id }}\",\"accent\":${app.accent?.let { "\"" + it.hex() + "\"" } ?: "null"},\"dark\":${app.dark},\"snackbar\":${app.snackbar?.let { studio.xpost.export.jsonStr(it) } ?: "null"},\"text\":${studio.xpost.export.jsonStr(app.doc()?.post?.text?.take(80) ?: "")},\"name\":${studio.xpost.export.jsonStr(app.doc()?.post?.author?.name ?: "")},\"likes\":${app.doc()?.post?.metrics?.likes},\"anns\":${app.annotations.size},\"font\":\"${app.prefs.font}\",\"cardFont\":${app.cardFamily != null},\"mono\":${app.monoFamily != null},\"error\":${app.session.error?.let { studio.xpost.export.jsonStr(it) } ?: "null"},\"inputError\":${app.inputError?.let { studio.xpost.export.jsonStr(it) } ?: "null"},\"media\":${app.session.post?.media?.size},\"sensitive\":${app.session.post?.sensitive},\"repostedBy\":${app.session.post?.repostedBy?.let { studio.xpost.export.jsonStr(it.name) } ?: "null"},\"latest\":${app.session.response?.latestVersionId?.let { "\"" + it + "\"" } ?: "null"},\"current\":${app.session.currentId?.let { "\"" + it + "\"" } ?: "null"}}")
                    "home" -> app.goHome()
                    "quotes" -> app.session.loadAllQuotes()
                    "show" -> app.updatePrefs { it.copy(show = studio.xpost.data.json.decodeFromString(studio.xpost.style.Show.serializer(), cmd.substringAfter(':'))) }
                    "reset" -> { app.variation = 0; app.updatePrefs { studio.xpost.data.Prefs() } }
                    "state" -> report("state", "{\"quoteDepth\":${app.session.response?.quoteDepth},\"quoteLevels\":${app.session.post?.quoteLevels},\"truncAt\":${app.session.response?.quoteTruncatedAtDepth},\"look\":\"${app.doc()?.let { app.env(it).look.name }}\",\"wall\":\"${app.doc()?.let { (app.env(it).look.backdrop as? studio.xpost.style.Backdrop.Wall)?.id }}\",\"tone\":\"${app.doc()?.let { app.env(it).look.tone }}\",\"contrast\":${app.doc()?.let { studio.xpost.style.AutoStyle.bodyContrast(app.env(it).look) }}}")
                }
                report("cmdDone", cmd)
            } catch (e: Throwable) {
                report("cmdError", "$cmd: ${e.message}")
            }
        }
        delay(80)
    }
}

private var lastScheme: androidx.compose.material3.ColorScheme? = null

/**
 * WCAG contrast of every text-on-background pair of color roles the app chrome uses (JSON list,
 * worst first). Text roles must reach 4.5:1; the placeholder (80% onSurfaceVariant) 3:1 like large text.
 */
internal fun contrastAudit(c: androidx.compose.material3.ColorScheme): String {
    fun cr(fg: androidx.compose.ui.graphics.Color, bg: androidx.compose.ui.graphics.Color) = studio.xpost.style.contrast(studio.xpost.style.over(fg, bg), bg)
    val bgs = listOf("surface" to c.surface, "surfaceContainerLowest" to c.surfaceContainerLowest, "surfaceContainerLow" to c.surfaceContainerLow,
        "surfaceContainer" to c.surfaceContainer, "surfaceContainerHigh" to c.surfaceContainerHigh, "surfaceContainerHighest" to c.surfaceContainerHighest)
    val rows = ArrayList<Triple<String, Float, Float>>()
    for ((n, b) in bgs) {
        rows += Triple("onSurface/$n", cr(c.onSurface, b), 4.5f)
        rows += Triple("onSurfaceVariant/$n", cr(c.onSurfaceVariant, b), 4.5f)
        rows += Triple("primary/$n", cr(c.primary, b), 4.5f)
        rows += Triple("error/$n", cr(c.error, b), 4.5f)
        rows += Triple("placeholder/$n", cr(c.onSurfaceVariant.copy(alpha = 0.8f), b), 3f)
    }
    rows += Triple("onPrimary/primary", cr(c.onPrimary, c.primary), 4.5f)
    rows += Triple("onPrimaryContainer/primaryContainer", cr(c.onPrimaryContainer, c.primaryContainer), 4.5f)
    rows += Triple("onSecondaryContainer/secondaryContainer", cr(c.onSecondaryContainer, c.secondaryContainer), 4.5f)
    rows += Triple("onTertiaryContainer/tertiaryContainer", cr(c.onTertiaryContainer, c.tertiaryContainer), 4.5f)
    rows += Triple("onErrorContainer/errorContainer", cr(c.onErrorContainer, c.errorContainer), 4.5f)
    rows += Triple("inverseOnSurface/inverseSurface", cr(c.inverseOnSurface, c.inverseSurface), 4.5f)
    return rows.sortedBy { it.second / it.third }.joinToString(",", "[", "]") { (n, v, min) ->
        "{\"pair\":\"$n\",\"ratio\":${(v * 100).toInt() / 100.0},\"min\":$min,\"ok\":${v >= min}}"
    }
}
