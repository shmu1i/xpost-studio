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
        val incoming = queryParam("id") ?: queryParam("url") ?: queryParam("text") ?: queryParam("title")
        val id = incoming?.let(::parsePostId)
        if (id != null) app.open(id, push = false) else if (incoming != null) { app.input = incoming; app.inputError = "That doesn't look like a link to a post." }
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

    XpsTheme(app.dark, f.card) {
        val bg = MaterialTheme.colorScheme.surface
        LaunchedEffect(app.dark) { setThemeColor(bg.hex(), app.dark) }
        androidx.compose.runtime.CompositionLocalProvider(LocalDates provides viewerDates) {
            Box(Modifier.fillMaxSize().background(bg).safeDrawingPadding()) {
                val onEditor = app.session.currentId != null
                AnimatedContent(onEditor, transitionSpec = { fadeIn(tween(180)) togetherWith fadeOut(tween(120)) }, label = "screen") { editor ->
                    if (editor) EditorScreen(app) else HomeScreen(app)
                }
                Sheets(app)
                FullViewer(app)
                app.snackbar?.let { msg ->
                    LaunchedEffect(msg) { delay(2600); if (app.snackbar == msg) app.snackbar = null }
                    Snackbar(Modifier.align(Alignment.BottomCenter).padding(16.dp)) { Text(msg) }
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
                    "variation" -> app.variation = parts[1].toInt()
                    "theme" -> app.updatePrefs { it.copy(theme = parts[1].takeIf { t -> t != "auto" }) }
                    "prefs" -> app.updatePrefs { studio.xpost.data.json.decodeFromString(studio.xpost.data.Prefs.serializer(), cmd.substringAfter(':')) }
                    "sheet" -> app.sheet = SheetKind.valueOf(parts[1])
                    "tab" -> { app.sheet = SheetKind.Customize; app.customizeTab = parts[1].toInt() }
                    "home" -> app.goHome()
                }
                report("cmdDone", cmd)
            } catch (e: Throwable) {
                report("cmdError", "$cmd: ${e.message}")
            }
        }
        delay(80)
    }
}
