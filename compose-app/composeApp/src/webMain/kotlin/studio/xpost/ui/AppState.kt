package studio.xpost.ui

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.font.FontFamily
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import studio.xpost.data.Api
import studio.xpost.data.ImageStore
import studio.xpost.data.Prefs
import studio.xpost.data.Recent
import studio.xpost.data.Recents
import studio.xpost.data.Session
import studio.xpost.data.buildDoc
import studio.xpost.data.effectiveLayout
import studio.xpost.data.effectiveLook
import studio.xpost.data.parsePostId
import studio.xpost.data.shapeOf
import studio.xpost.export.ExportFlow
import studio.xpost.platform.pushUrl
import studio.xpost.platform.queryParam
import studio.xpost.platform.replaceUrl
import studio.xpost.style.PaletteInfo
import studio.xpost.ui.card.CardEnv
import studio.xpost.ui.card.RenderDoc

enum class SheetKind { None, Customize, WhatToShow, Ready, About }

@Stable
class AppState(val scope: CoroutineScope, val font: FontFamily, val resolver: FontFamily.Resolver) {
    val api = Api(queryParam("api") ?: "")
    val images = ImageStore(api)
    val session = Session(api, images)
    val export = ExportFlow(this)

    var prefs by mutableStateOf(Prefs.load())
        private set
    var variation by mutableIntStateOf(0)
    var input by mutableStateOf("")
    var inputError by mutableStateOf<String?>(null)
    var recents by mutableStateOf(Recents.load())
    var sheet by mutableStateOf(SheetKind.None)
    var customizeTab by mutableIntStateOf(0)
    var viewerOpen by mutableStateOf(false)
    var snackbar by mutableStateOf<String?>(null)
    var systemDark by mutableStateOf(false)
    var pressedAt by mutableFloatStateOf(0f)
    private var openJob: Job? = null

    val dark: Boolean get() = when (prefs.appTheme) { "dark" -> true; "light" -> false; else -> systemDark }

    fun updatePrefs(f: (Prefs) -> Prefs) {
        prefs = f(prefs)
        Prefs.save(prefs)
    }

    /** Opens a post from pasted/shared text. Returns false (and sets [inputError]) when no id is found. */
    fun submit(text: String = input): Boolean {
        val id = parsePostId(text)
        if (id == null) {
            inputError = if (text.isBlank()) "Paste a link to a post on X first." else "That doesn't look like a link to a post. It should look like x.com/name/status/123…"
            return false
        }
        inputError = null
        open(id, push = true)
        return true
    }

    fun open(id: String, push: Boolean) {
        if (push) pushUrl("?id=$id") else replaceUrl("?id=$id")
        variation = 0
        openJob?.cancel()
        openJob = scope.launch {
            session.open(id)
            session.post?.let { recents = Recents.add(it) }
        }
    }

    fun goHome(push: Boolean = true) {
        openJob?.cancel()
        session.clear()
        sheet = SheetKind.None
        if (push) pushUrl("./") else replaceUrl("./")
    }

    fun removeRecent(id: String) { recents = Recents.remove(id) }

    // ------------------------------------------------------------------------------ derived

    fun doc(): RenderDoc? {
        val r = session.response ?: return null
        return buildDoc(r, prefs.show, session.embedded)
    }

    fun env(doc: RenderDoc): CardEnv {
        val shape = shapeOf(doc)
        val palette = session.palette ?: PaletteInfo(emptyList())
        val look = effectiveLook(doc.post, shape, palette, variation, prefs)
        return CardEnv(look, effectiveLayout(shape, prefs), prefs.show, font, images)
    }

    /** Env for a style thumbnail: [themeId] null = Auto. */
    fun envFor(doc: RenderDoc, themeId: String?): CardEnv {
        val shape = shapeOf(doc)
        val palette = session.palette ?: PaletteInfo(emptyList())
        val p = prefs.resetLook().copy(theme = themeId)
        return CardEnv(effectiveLook(doc.post, shape, palette, if (themeId == null) variation else 0, p), effectiveLayout(shape, p), prefs.show, font, images)
    }

    fun shuffle() {
        variation++
        if (prefs.theme != null || prefs.wallpaper != null || prefs.solid != null || prefs.gradient != null) updatePrefs { it.copy(theme = null, wallpaper = null, solid = null, gradient = null) }
    }

    fun recentsList(): List<Recent> = recents
}
