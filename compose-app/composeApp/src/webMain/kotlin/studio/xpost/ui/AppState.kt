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
import studio.xpost.ui.card.Ann
import studio.xpost.data.PostEdits
import studio.xpost.data.EditStore
import studio.xpost.data.AnnStore
import studio.xpost.data.Drafts
import studio.xpost.data.isDraft
import studio.xpost.data.edited
import studio.xpost.data.deviceWindowFor
import studio.xpost.fonts.CardFont
import studio.xpost.fonts.FontLoader
import studio.xpost.style.WindowKind
import studio.xpost.style.toLch

enum class SheetKind { None, Customize, WhatToShow, Ready, About, ShareTargets }

/** Customize tabs, in order. */
enum class Tab(val label: String) { Look("Look"), Background("Background"), Card("Card"), Frame("Frame"), Content("Text & content"), Size("Size & angle"), Edit("Edit post"), Export("Export") }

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

    /** Visitor's OS and the matching window frame ("Match my device"). */
    val os: String = studio.xpost.platform.detectOs()
    val deviceWindow: WindowKind = deviceWindowFor(os)
    /** OS accent color when the browser exposes a real one (see systemAccent). */
    val accent: androidx.compose.ui.graphics.Color? = studio.xpost.platform.systemAccent()?.let { hexColor(it) }
    private val deviceHue: Float? = accent?.toLch()?.takeIf { it.c > 0.04f }?.h

    /** Full-screen drawing editor. */
    var drawing by mutableStateOf(false)
    /** The user's edits of the current post (or the whole content of a blank one). */
    var edits by mutableStateOf<PostEdits?>(null)
        private set
    /** Drawings on the current post. */
    var annotations by mutableStateOf<List<Ann>>(emptyList())
        private set
    /** Loaded optional fonts (state, so the card recomposes when one arrives). */
    var cardFamily by mutableStateOf<FontFamily?>(null)
    var monoFamily by mutableStateOf<FontFamily?>(null)

    val dark: Boolean get() = when (prefs.appTheme) { "dark" -> true; "light" -> false; else -> systemDark }

    fun updateEdits(f: (PostEdits) -> PostEdits) {
        val id = session.currentId ?: return
        val e = f(edits ?: PostEdits())
        edits = e
        EditStore.put(id, e)
    }

    fun clearEdits() {
        val id = session.currentId ?: return
        edits = if (isDraft(id)) Drafts.starter() else null
        EditStore.put(id, edits)
    }

    fun setAnnotations(list: List<Ann>) {
        annotations = list
        session.currentId?.let { AnnStore.put(it, list) }
    }

    /** Starts a blank post (no link needed). */
    fun newDraft() {
        val id = Drafts.newId()
        EditStore.put(id, Drafts.starter())
        open(id, push = true)
    }

    fun updatePrefs(f: (Prefs) -> Prefs) {
        prefs = f(prefs)
        Prefs.save(prefs)
    }

    /** Opens a post from pasted/shared text. Returns false (and sets [inputError]) when no id is found. */
    fun submit(text: String = input): Boolean {
        val id = parsePostId(text)
        if (id == null) {
            inputError = if (text.isBlank()) "Paste a link to a post on X first." else studio.xpost.data.whyNotAPost(text) ?: "That doesn't look like a link to a post. It should look like x.com/name/status/123…"
            return false
        }
        inputError = null
        input = "" // the field is empty again when the user comes back
        open(id, push = true)
        return true
    }

    fun open(id: String, push: Boolean) {
        if (push) pushUrl("?id=$id") else replaceUrl("?id=$id")
        variation = 0
        openJob?.cancel()
        edits = EditStore.get(id) ?: if (isDraft(id)) Drafts.starter() else null
        annotations = AnnStore.get(id)
        openJob = scope.launch {
            if (isDraft(id)) session.openDraft(id, edits?.avatar) else {
                session.open(id)
                edits?.avatar?.let { images.load(it) }
            }
            session.post?.let { recents = Recents.add(it.edited(edits)) }
            session.response?.let { r ->
                val embeds = session.embedded.values.flatMap { p -> listOfNotNull(p.author.avatar) + p.media.map { studio.xpost.ui.card.mediaUrl(it.url) } }
                images.retainOnly((Session.imageUrls(r) + embeds + recents.mapNotNull { it.avatar } + listOfNotNull(edits?.avatar)).toSet(), scope)
            }
        }
    }

    fun goHome(push: Boolean = true) {
        openJob?.cancel()
        session.clear()
        images.retainOnly(recents.mapNotNull { it.avatar }.toSet(), scope)
        sheet = SheetKind.None
        if (push) pushUrl("./") else replaceUrl("./")
    }

    fun removeRecent(id: String) { recents = Recents.remove(id) }

    // ------------------------------------------------------------------------------ derived

    fun doc(): RenderDoc? {
        val r = session.response ?: return null
        return buildDoc(r, prefs.show, session.embedded, edits, annotations)
    }

    /** The card font for the current choice (the base font until an optional one has loaded). */
    private fun family(): FontFamily = if (CardFont.of(prefs.font) != null && CardFont.of(prefs.font) != CardFont.Inter) cardFamily ?: font else font

    fun env(doc: RenderDoc): CardEnv {
        val shape = shapeOf(doc)
        val palette = session.palette ?: PaletteInfo(emptyList())
        val look = effectiveLook(doc.post, shape, palette, variation, prefs, deviceHue)
        return CardEnv(look, effectiveLayout(shape, prefs, deviceWindow), prefs.show, family(), images, monoFamily)
    }

    /** Env for a style thumbnail: [themeId] null = Auto. */
    fun envFor(doc: RenderDoc, themeId: String?): CardEnv {
        val shape = shapeOf(doc)
        val palette = session.palette ?: PaletteInfo(emptyList())
        val p = prefs.resetLook().copy(theme = themeId)
        return CardEnv(effectiveLook(doc.post, shape, palette, if (themeId == null) variation else 0, p, deviceHue), effectiveLayout(shape, p, deviceWindow), prefs.show, font, images)
    }

    /** Loads the fonts the current settings need (card font, monospace for the terminal frame). */
    suspend fun ensureFonts() {
        val f = CardFont.of(prefs.font)
        cardFamily = if (f != null && f != CardFont.Inter) FontLoader.cardFont(resolver, f) else null
        val needMono = f == CardFont.Mono || (WindowKind.of(prefs.window) ?: deviceWindow) == WindowKind.Linux
        if (needMono && monoFamily == null) monoFamily = FontLoader.cardFont(resolver, CardFont.Mono)
    }

    fun shuffle() {
        variation++
        if (prefs.theme != null || prefs.wallpaper != null || prefs.solid != null || prefs.gradient != null) updatePrefs { it.copy(theme = null, wallpaper = null, solid = null, gradient = null) }
    }

    fun recentsList(): List<Recent> = recents
}

/** "#rrggbb" -> Color. */
fun hexColor(h: String): androidx.compose.ui.graphics.Color =
    androidx.compose.ui.graphics.Color(0xFF000000L or h.removePrefix("#").toLong(16))
