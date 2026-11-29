package studio.xpost.style

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import kotlinx.serialization.Serializable

/** How the card surface is drawn. */
@Serializable
enum class Tone(val label: String) { Light("Light"), Dark("Dark"), Glass("Glass") }

/** Output shape. `ratio` is width / height; null = fit the content. */
@Serializable
enum class SizeMode(val label: String, val ratio: Float?) {
    Auto("Auto", null),
    Square("Square", 1f),
    Portrait("Portrait", 4f / 5f),
    Story("Story", 9f / 16f),
    Wide("Wide", 16f / 9f),
    Banner("Banner", 3f),
}

@Immutable
data class CardColors(
    val surface: Color,
    val text: Color,
    val secondary: Color,
    val accent: Color,
    val divider: Color,
    val border: Color,
) {
    companion object {
        fun light(accent: Color = Color(0xFF1A73C8)) = CardColors(
            surface = Color(0xFFFFFFFF), text = Color(0xFF14171A), secondary = Color(0xFF5B6670),
            accent = ensureContrast(accent, Color.White, 4.5f), divider = Color(0xFFE6EAEE), border = Color(0x1F000000),
        )
        fun dark(accent: Color = Color(0xFF6CB4F5), surface: Color = Color(0xFF16191D)) = CardColors(
            surface = surface, text = Color(0xFFECEFF2), secondary = Color(0xFF9AA4AE),
            accent = ensureContrast(accent, surface, 4.5f), divider = mix(surface, Color.White, 0.12f), border = Color(0x26FFFFFF),
        )
    }
}

/** Five backdrop colors, ordered base -> accents, plus whether the set reads as dark. */
@Immutable
data class WallPalette(val colors: List<Color>, val dark: Boolean) {
    init { require(colors.size == 5) }
    val base: Color get() = colors[0]
}

@Immutable
sealed interface Backdrop {
    /** A procedurally generated wallpaper from [Wallpapers]. */
    data class Wall(val id: String, val palette: WallPalette, val seed: Int) : Backdrop
    data class Solid(val color: Color) : Backdrop
    data class Gradient(val colors: List<Color>, val angle: Float) : Backdrop
}

/** Everything about how the post looks (never what it shows: see [Show]). */
@Immutable
data class Look(
    /** "auto", a theme id, or "custom". */
    val name: String,
    val backdrop: Backdrop,
    val tone: Tone,
    val colors: CardColors,
    /** Card corner radius in dp. */
    val radius: Float = 22f,
    /** Card border opacity, 0..1. */
    val border: Float = 0f,
    /** Shadow strength 0..1. */
    val shadow: Float = 0.5f,
    /** 0 = crisp, 1 = very soft. */
    val softness: Float = 0.6f,
    /** Direction the light comes from, degrees (0 = right, -90 = top). The shadow falls the other way. */
    val lightAngle: Float = -100f,
    val shadowTint: Color = Color(0xFF0B1020),
    /** Film grain on the background, 0..1. */
    val grain: Float = 0f,
    /** Edge darkening on the background, 0..1. */
    val vignette: Float = 0f,
)

/** Browser / OS window drawn around the card (generic shapes, no real logos). */
@Serializable
enum class WindowKind(val label: String, val id: String) {
    None("No frame", "none"),
    Mac("Mac window", "mac"),
    Ios("iPhone", "ios"),
    Android("Android phone", "android"),
    Windows("Windows", "windows"),
    Linux("Linux terminal", "linux");

    companion object {
        fun of(id: String?): WindowKind? = entries.firstOrNull { it.id == id }
    }
}

/** Size and proportions. */
@Immutable
data class Layout(
    val size: SizeMode = SizeMode.Auto,
    /** Card width in dp (= CSS px at 1x). */
    val cardWidth: Float = 540f,
    /** Body text size in sp. */
    val fontSize: Float = 19f,
    /** Space around the card in dp; null = automatic. */
    val padding: Float? = null,
    val window: WindowKind = WindowKind.None,
    /** Card scale inside the picture (the picture grows so nothing is cut off). */
    val zoom: Float = 1f,
    /** Rotation in degrees (clockwise). */
    val rotate: Float = 0f,
    /** 3D tilt in degrees around the horizontal / vertical axis. */
    val tiltX: Float = 0f,
    val tiltY: Float = 0f,
) {
    val transformed: Boolean get() = zoom != 1f || rotate != 0f || tiltX != 0f || tiltY != 0f
    fun flat() = copy(zoom = 1f, rotate = 0f, tiltX = 0f, tiltY = 0f)
}

/** What parts of the post are shown. */
@Immutable
@Serializable
data class Show(
    val date: Boolean = true,
    val likes: Boolean = true,
    val views: Boolean = true,
    val replies: Boolean = true,
    val reposts: Boolean = true,
    val bookmarks: Boolean = true,
    val media: Boolean = true,
    val playBadge: Boolean = true,
    val quotes: Boolean = true,
    /** Maximum nested quote levels drawn. */
    val quoteDepth: Int = 10,
    val ancestors: Boolean = true,
    /** Maximum reply-chain posts drawn above the post (nearest ones). */
    val ancestorCount: Int = 20,
    val thread: Boolean = false,
    val threadExcluded: Set<String> = emptySet(),
    val xLogo: Boolean = true,
    val verified: Boolean = true,
    /** Blur photos and videos that X marks as sensitive. */
    val blurSensitive: Boolean = true,
) {
    val anyMetric: Boolean get() = likes || replies || reposts || bookmarks
}
