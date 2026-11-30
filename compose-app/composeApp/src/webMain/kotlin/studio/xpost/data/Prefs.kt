package studio.xpost.data

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import kotlinx.serialization.Serializable
import studio.xpost.export.Format
import studio.xpost.model.Post
import studio.xpost.platform.storageGet
import studio.xpost.platform.storageSet
import studio.xpost.style.AutoStyle
import studio.xpost.style.Backdrop
import studio.xpost.style.ContentShape
import studio.xpost.style.Layout
import studio.xpost.style.Look
import studio.xpost.style.Mood
import studio.xpost.style.PaletteInfo
import studio.xpost.style.Rng
import studio.xpost.style.Show
import studio.xpost.style.SizeMode
import studio.xpost.style.Themes
import studio.xpost.style.Tone
import studio.xpost.style.Wallpapers
import studio.xpost.style.WindowKind
import studio.xpost.style.averageColor
import studio.xpost.style.hashString
import studio.xpost.style.toLch

/** User choices that persist across posts. Every look field is an override on top of Auto (null = automatic). */
@Serializable
data class Prefs(
    val theme: String? = null,
    val wallpaper: String? = null,
    val solid: Long? = null,
    val gradient: List<Long>? = null,
    val tone: Tone? = null,
    val radius: Float? = null,
    val shadow: Float? = null,
    val grain: Float? = null,
    val vignette: Float? = null,
    val border: Float? = null,
    val fontSize: Float? = null,
    val cardWidth: Float? = null,
    val padding: Float? = null,
    /** Window frame id (see WindowKind); null = match the visitor's device. */
    val window: String? = null,
    val zoom: Float? = null,
    val rotate: Float? = null,
    val tiltX: Float? = null,
    val tiltY: Float? = null,
    /** Card font id (see CardFonts); null = automatic. */
    val font: String? = null,
    val size: SizeMode = SizeMode.Auto,
    val show: Show = Show(),
    val format: String = "png",
    /** null = default for the device (2x on phones, 3x on desktop). */
    val scale: Float? = null,
    val quality: Float = 0.92f,
    /** null = suggest automatically for very tall images. */
    val split: Boolean? = null,
    val appTheme: String = "system",
    /** Share caption template ({handle}, {url}, {domain}); null = [DEFAULT_CAPTION]. */
    val caption: String? = null,
) {
    val isAuto: Boolean get() = theme == null && wallpaper == null && solid == null && gradient == null && tone == null && radius == null &&
        shadow == null && grain == null && vignette == null && border == null && fontSize == null && cardWidth == null && padding == null && size == SizeMode.Auto &&
        window == null && zoom == null && rotate == null && tiltX == null && tiltY == null && font == null

    val exportFormat: Format get() = Format.entries.firstOrNull { it.ext == format || it.name.lowercase() == format } ?: Format.Png

    /** Clears every look/size override (content toggles and export settings stay). */
    fun resetLook() = copy(theme = null, wallpaper = null, solid = null, gradient = null, tone = null, radius = null, shadow = null,
        grain = null, vignette = null, border = null, fontSize = null, cardWidth = null, padding = null, size = SizeMode.Auto,
        window = null, zoom = null, rotate = null, tiltX = null, tiltY = null, font = null)

    companion object {
        private const val KEY = "xps:prefs:v1"
        fun load(): Prefs = storageGet(KEY)?.let { runCatching { json.decodeFromString(serializer(), it) }.getOrNull() } ?: Prefs()
        fun save(p: Prefs) = storageSet(KEY, json.encodeToString(serializer(), p))
    }
}

/** Default share caption: who posted it and where it was clipped, then the post's link and the site's. */
const val DEFAULT_CAPTION = "Post by @{handle} · clipped with {domain}\n{url}\nhttps://{domain}"

/**
 * Fills a caption template. [url] is empty for posts made by hand; lines left empty by a
 * placeholder are dropped. [domain] is the host the app is served from (never hardcoded).
 */
fun fillCaption(template: String, handle: String, url: String, domain: String): String =
    template.lines().mapNotNull { line ->
        val hadPlaceholder = "{" in line
        val out = line.replace("{handle}", handle).replace("{url}", url).replace("{domain}", domain).trimEnd()
        if (out.isBlank() && hadPlaceholder) null else out
    }.joinToString("\n").trim()

fun Color.argb(): Long = toArgb().toLong() and 0xFFFFFFFFL
fun colorOf(argb: Long): Color = Color(argb.toInt())

/** Look for this post: theme or Auto, then the user's overrides. */
fun effectiveLook(post: Post, shape: ContentShape, palette: PaletteInfo, variation: Int, p: Prefs, deviceHue: Float? = null): Look {
    val auto = AutoStyle.look(post.id, shape, palette, variation, deviceHue)
    var look = p.theme?.let { Themes.get(it)?.build((hashString(post.id) ushr 9) + variation * 17) } ?: auto
    val hue = (look.backdrop as? Backdrop.Wall)?.palette?.colors?.getOrNull(1)?.toLch()?.h ?: look.colors.accent.toLch().h
    when {
        p.solid != null -> look = look.copy(backdrop = Backdrop.Solid(colorOf(p.solid)), name = "custom")
        p.gradient != null && p.gradient.size >= 2 -> look = look.copy(backdrop = Backdrop.Gradient(p.gradient.map(::colorOf), 135f), name = "custom")
        p.wallpaper != null -> {
            val w = Wallpapers.get(p.wallpaper)
            val cur = look.backdrop as? Backdrop.Wall
            val curMood = if (cur?.palette?.dark == true) Mood.Dark else Mood.Light
            val palette = if (cur != null && curMood in w.moods) cur.palette
            else AutoStyle.makePalette(w.moods.first(), hue, palette, Rng(hashString(post.id) + variation), w)
            look = look.copy(backdrop = Backdrop.Wall(w.id, palette, cur?.seed ?: (hashString(post.id) ushr 7)), grain = w.defaultGrain, vignette = w.defaultVignette, name = "custom")
        }
    }
    val tone = p.tone
    if (tone != null && tone != look.tone) {
        look = look.copy(tone = tone, colors = AutoStyle.cardColors(tone, look.colors.accent, hue, look.backdrop.averageColor()), border = if (tone == Tone.Glass) 0.55f else look.border)
    }
    p.radius?.let { look = look.copy(radius = it) }
    p.shadow?.let { look = look.copy(shadow = it) }
    p.grain?.let { look = look.copy(grain = it) }
    p.vignette?.let { look = look.copy(vignette = it) }
    p.border?.let { look = look.copy(border = it) }
    return look
}

fun effectiveLayout(shape: ContentShape, p: Prefs, deviceWindow: WindowKind = WindowKind.None): Layout {
    val auto = AutoStyle.layout(shape)
    return Layout(
        size = p.size,
        cardWidth = p.cardWidth ?: auto.cardWidth,
        fontSize = p.fontSize ?: auto.fontSize,
        padding = p.padding,
        window = WindowKind.of(p.window) ?: deviceWindow,
        zoom = p.zoom ?: 1f,
        rotate = p.rotate ?: 0f,
        tiltX = p.tiltX ?: 0f,
        tiltY = p.tiltY ?: 0f,
    )
}

/** The window frame that matches the visitor's OS ("Match my device"). */
fun deviceWindowFor(os: String): WindowKind = when (os) {
    "mac" -> WindowKind.Mac
    "ios" -> WindowKind.Ios
    "android" -> WindowKind.Android
    "windows" -> WindowKind.Windows
    "linux", "chromeos" -> WindowKind.Linux
    else -> WindowKind.Mac
}

fun osLabel(os: String): String = when (os) {
    "mac" -> "Mac"; "ios" -> "iPhone"; "android" -> "Android"; "windows" -> "Windows"; "linux" -> "Linux"; "chromeos" -> "ChromeOS"; else -> "your device"
}
