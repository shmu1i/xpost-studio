package studio.xpost.style

import androidx.compose.ui.graphics.Color
import studio.xpost.model.Post
import kotlin.math.abs

/** What the auto-styler knows about the content (cheap to compute before layout). */
data class ContentShape(
    val textChars: Int,
    val hasMedia: Boolean,
    /** width / height of the first media item, if any. */
    val mediaRatio: Float?,
    val quoteLevels: Int,
    val chainPosts: Int,
    val isArticle: Boolean,
    val lang: String?,
) {
    val isShortText: Boolean get() = !hasMedia && !isArticle && quoteLevels == 0 && chainPosts == 0 && textChars <= 200
    val isLong: Boolean get() = isArticle || textChars > 1200 || chainPosts >= 3

    companion object {
        fun of(post: Post, chainPosts: Int): ContentShape = ContentShape(
            textChars = post.text.length,
            hasMedia = post.media.isNotEmpty() || post.card?.image != null,
            mediaRatio = post.media.firstOrNull()?.ratio,
            quoteLevels = post.quoteLevels,
            chainPosts = chainPosts,
            isArticle = post.article != null,
            lang = post.lang,
        )
    }
}

/**
 * Deterministic "zero configuration" styling: (post, palette, variation) -> look + layout.
 * Variation 0 is the default; Shuffle increments it.
 */
object AutoStyle {
    /** Pleasant fallback hues (OKLCH degrees) for posts without colorful images. */
    private val FALLBACK_HUES = listOf(255f, 230f, 290f, 330f, 25f, 60f, 150f, 195f)

    /**
     * [deviceHue]: hue of the visitor's OS accent color, when the browser exposes it; used instead of
     * the seeded fallback hue for posts without colorful images (default variation only).
     */
    fun look(postId: String, shape: ContentShape, palette: PaletteInfo, variation: Int, deviceHue: Float? = null): Look {
        val rng = Rng(hashString(postId) * 31 + variation * 7919)
        // 1. Mood (light / vivid / dark), biased by the images' overall lightness.
        val l = palette.avgLightness
        val moodWeights = when {
            palette.swatches.isEmpty() -> listOf(Mood.Light to 0.5f, Mood.Vivid to 0.25f, Mood.Dark to 0.25f)
            l < 0.38f -> listOf(Mood.Dark to 0.55f, Mood.Vivid to 0.25f, Mood.Light to 0.2f)
            l > 0.72f -> listOf(Mood.Light to 0.6f, Mood.Vivid to 0.25f, Mood.Dark to 0.15f)
            palette.isGray -> listOf(Mood.Light to 0.45f, Mood.Dark to 0.4f, Mood.Vivid to 0.15f)
            else -> listOf(Mood.Light to 0.4f, Mood.Vivid to 0.35f, Mood.Dark to 0.25f)
        }
        // Variation 0 takes the most likely mood so the first impression is the "safest" one.
        val mood = if (variation == 0) moodWeights.maxBy { it.second }.first else rng.weighted(moodWeights)

        // 2. Hue: the images' most characterful color, else a seeded pleasant hue.
        val seededHue = deviceHue?.takeIf { variation == 0 } ?: FALLBACK_HUES[((hashString(postId + (shape.lang ?: "")) ushr 3) + variation) % FALLBACK_HUES.size]
        val baseHue = palette.accent?.lab?.hue ?: seededHue
        val hue = if (variation == 0) baseHue else (baseHue + rng.pick(listOf(0f, 0f, 25f, -25f, 40f, 160f))) % 360f

        // 3. Wallpaper matching the mood; calm ones first for the default variation.
        val candidates = Wallpapers.all.filter { mood in it.moods }
        val wall = if (variation == 0) {
            val calm = candidates.filter { it.energy == "calm" }.ifEmpty { candidates }
            calm[((hashString(postId) ushr 5) % calm.size)]
        } else rng.pick(candidates)

        val wallPalette = makePalette(mood, pleasantHue(mood, hue), palette, rng, wall)
        val backdrop = Backdrop.Wall(wall.id, wallPalette, (hashString(postId) ushr 7) + variation * 131)

        // 4. Card tone, checked for contrast against the backdrop.
        val avg = backdrop.averageColor()
        val toneWeights = when (mood) {
            Mood.Light -> listOf(Tone.Light to 0.85f, Tone.Dark to 0.15f)
            Mood.Vivid -> listOf(Tone.Light to 0.6f, Tone.Dark to 0.3f, Tone.Glass to 0.1f)
            Mood.Dark -> listOf(Tone.Dark to 0.5f, Tone.Glass to 0.3f, Tone.Light to 0.2f)
        }
        var tone = if (variation == 0) toneWeights.maxBy { it.second }.first else rng.weighted(toneWeights)
        if (tone == Tone.Glass && !glassReadable(wallPalette)) tone = Tone.Dark

        val accentSeed = palette.accent?.color ?: lch(0.6f, 0.14f, hue)
        val colors = cardColors(tone, accentSeed, hue, avg)

        // 5. Shape and shading.
        val radius = if (variation == 0) 22f else rng.pick(listOf(16f, 20f, 24f, 28f))
        val darkBackdrop = wallPalette.dark
        val shadow = when {
            tone == Tone.Glass -> 0.3f
            darkBackdrop -> 0.75f
            else -> 0.5f
        }
        val shadowTint = if (darkBackdrop) Color(0xFF000000) else lch(0.22f, 0.04f, hue)
        val border = when {
            tone == Tone.Glass -> 0.55f
            tone == Tone.Dark && darkBackdrop -> 0.5f
            tone == Tone.Light && !darkBackdrop && contrast(colors.surface, avg) < 1.25f -> 0.4f
            else -> 0f
        }
        val light = if (variation == 0) -105f else rng.pick(listOf(-90f, -110f, -70f, -125f))
        return Look(
            name = "auto",
            backdrop = backdrop,
            tone = tone,
            colors = colors,
            radius = radius,
            border = border,
            shadow = shadow,
            softness = if (darkBackdrop) 0.7f else 0.6f,
            lightAngle = light,
            shadowTint = shadowTint,
            grain = wall.defaultGrain,
            vignette = wall.defaultVignette,
        )
    }

    /** Layout defaults: text size and card width follow the content's shape. */
    fun layout(shape: ContentShape): Layout = when {
        shape.isShortText && shape.textChars <= 90 -> Layout(cardWidth = 520f, fontSize = 24f)
        shape.isShortText -> Layout(cardWidth = 540f, fontSize = 22f)
        shape.isArticle -> Layout(cardWidth = 600f, fontSize = 18f)
        shape.isLong -> Layout(cardWidth = 580f, fontSize = 18.5f)
        shape.hasMedia && (shape.mediaRatio ?: 1f) > 1.4f -> Layout(cardWidth = 580f, fontSize = 20f)
        else -> Layout(cardWidth = 540f, fontSize = 20f)
    }

    /** Dark olive/khaki and light chartreuse read as muddy or sickly; nudge those hues to warmer or cooler neighbours. */
    fun pleasantHue(mood: Mood, h: Float): Float = when {
        mood == Mood.Dark && h in 55f..135f -> if (h < 95f) 35f else 175f
        mood == Mood.Vivid && h in 85f..125f -> if (h < 105f) 70f else 145f
        else -> h
    }

    fun makePalette(mood: Mood, hue: Float, info: PaletteInfo, rng: Rng, wall: Wallpaper): WallPalette {
        // Image hues (if any) drive the accents so the backdrop matches the photo/avatar.
        val imageHues = info.swatches.filter { it.lab.chroma > 0.04f && it.lab.l in 0.15f..0.95f }.map { it.lab.hue }
        val harmony = rng.pick(listOf(listOf(30f, -30f, 15f), listOf(35f, -40f, 160f), listOf(20f, 50f, -25f)))
        fun h(i: Int): Float = pleasantHue(mood, imageHues.getOrNull(i)?.takeIf { hueDistance(it, hue) < 70f } ?: (hue + harmony[(i - 1).coerceIn(0, 2)]))
        val colors = when (mood) {
            Mood.Light -> if (wall.category == "Paper") listOf(
                lch(0.965f, 0.012f, 85f), lch(0.9f, 0.05f, hue), lch(0.92f, 0.045f, h(1)), lch(0.9f, 0.04f, h(2)), lch(0.93f, 0.03f, h(3)),
            ) else listOf(
                lch(0.95f, 0.025f, hue), lch(0.86f, 0.075f, h(1)), lch(0.89f, 0.07f, h(2)), lch(0.84f, 0.08f, h(3)), lch(0.92f, 0.05f, hue + 10f),
            )
            Mood.Vivid -> listOf(
                lch(0.72f, 0.12f, hue), lch(0.62f, 0.16f, h(1)), lch(0.78f, 0.12f, h(2)), lch(0.55f, 0.15f, h(3)), lch(0.84f, 0.08f, hue + 15f),
            )
            // Glowing accents only where the pattern is light on a dark sky (aurora, stars, grain glow);
            // shape patterns (waves, blobs, tiles) stay in quiet low-chroma darks so they never shout.
            Mood.Dark -> if (wall.category in setOf("Aurora", "Night", "Grain")) listOf(
                lch(0.17f, 0.03f, hue), lch(0.26f, 0.06f, h(1)), lch(0.62f, 0.15f, h(1)), lch(0.7f, 0.13f, h(2)), lch(0.55f, 0.14f, h(3)),
            ) else listOf(
                lch(0.17f, 0.03f, hue), lch(0.22f, 0.045f, h(1)), lch(0.27f, 0.06f, h(2)), lch(0.32f, 0.07f, h(3)), lch(0.37f, 0.075f, hue + 15f),
            )
        }
        return WallPalette(colors, dark = mood == Mood.Dark)
    }

    /** White text on dark frosted glass must reach AA against the brightest backdrop color. */
    private fun glassReadable(p: WallPalette): Boolean {
        if (!p.dark) return false
        val glass = Color(0xFF0A0D12).copy(alpha = 0.55f)
        val worst = p.colors.maxBy { it.luminance() }
        return contrast(Color(0xFFF1F3F5), over(glass, worst)) >= 4.5f
    }

    fun cardColors(tone: Tone, accent: Color, hue: Float, backdropAvg: Color): CardColors = when (tone) {
        Tone.Light -> CardColors.light(accent).copy(surface = lch(0.995f, 0.004f, hue))
        Tone.Dark -> CardColors.dark(accent, surface = lch(0.2f, 0.018f, hue))
        Tone.Glass -> {
            // Frosted dark glass: text contrast is checked against the composite in glassReadable().
            val surface = Color(0xFF0A0D12).copy(alpha = 0.55f)
            val under = over(surface, backdropAvg)
            CardColors(
                surface = surface, text = Color(0xFFF1F3F5), secondary = ensureContrast(Color(0xFFB4BCC6), under, 4.5f),
                accent = ensureContrast(accent, under, 4.5f), divider = Color(0x29FFFFFF), border = Color(0x40FFFFFF),
            )
        }
    }

    /** Checks text contrast on the card (WCAG AA = 4.5 for body text). Returns the ratio. */
    fun bodyContrast(look: Look): Float {
        val surface = if (look.colors.surface.alpha < 1f) over(look.colors.surface, look.backdrop.averageColor()) else look.colors.surface
        return contrast(look.colors.text, surface)
    }

    fun similarHue(a: Float, b: Float) = abs(a - b) < 20f
}
