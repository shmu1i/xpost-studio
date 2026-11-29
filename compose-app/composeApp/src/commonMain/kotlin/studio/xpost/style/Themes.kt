package studio.xpost.style

import androidx.compose.ui.graphics.Color

/** A named, fixed look. The palette does not depend on the post (unlike Auto). */
class Theme(val id: String, val name: String, val build: (seed: Int) -> Look)

object Themes {
    private fun wall(id: String, dark: Boolean, c0: Color, c1: Color, c2: Color, c3: Color, c4: Color) = Backdrop.Wall(id, WallPalette(listOf(c0, c1, c2, c3, c4), dark), 0)

    private fun light(name: String, backdrop: Backdrop, accent: Color, grain: Float = 0.12f, vignette: Float = 0f, radius: Float = 22f, shadow: Float = 0.5f, hue: Float = 250f) = Look(
        name = name, backdrop = backdrop, tone = Tone.Light, colors = CardColors.light(accent).copy(surface = lch(0.995f, 0.004f, hue)),
        radius = radius, shadow = shadow, shadowTint = lch(0.22f, 0.04f, hue), grain = grain, vignette = vignette,
    )

    private fun dark(name: String, backdrop: Backdrop, accent: Color, surface: Color, grain: Float = 0.12f, vignette: Float = 0.2f, radius: Float = 22f, border: Float = 0.5f) = Look(
        name = name, backdrop = backdrop, tone = Tone.Dark, colors = CardColors.dark(accent, surface),
        radius = radius, border = border, shadow = 0.75f, softness = 0.7f, shadowTint = Color.Black, grain = grain, vignette = vignette,
    )

    private fun glass(name: String, backdrop: Backdrop, accent: Color, grain: Float = 0.12f, vignette: Float = 0.25f): Look {
        val avg = backdrop.averageColor()
        return Look(name = name, backdrop = backdrop, tone = Tone.Glass, colors = AutoStyle.cardColors(Tone.Glass, accent, 0f, avg),
            radius = 26f, border = 0.55f, shadow = 0.3f, softness = 0.8f, shadowTint = Color.Black, grain = grain, vignette = vignette)
    }

    val all: List<Theme> = listOf(
        Theme("lagoon", "Lagoon") { s ->
            light("lagoon", wall("mesh-soft", false, lch(0.94f, 0.03f, 200f), lch(0.84f, 0.08f, 190f), lch(0.88f, 0.07f, 225f), lch(0.86f, 0.07f, 160f), lch(0.92f, 0.04f, 205f)).copy(seed = s), lch(0.5f, 0.12f, 220f), hue = 200f)
        },
        Theme("peach", "Peach") { s ->
            light("peach", wall("blobs-soft", false, lch(0.95f, 0.025f, 60f), lch(0.86f, 0.08f, 40f), lch(0.88f, 0.07f, 15f), lch(0.9f, 0.07f, 75f), lch(0.92f, 0.04f, 350f)).copy(seed = s), lch(0.5f, 0.14f, 30f), hue = 50f)
        },
        Theme("paper", "Paper") { s ->
            light("paper", wall("paper-cream", false, lch(0.965f, 0.014f, 85f), lch(0.92f, 0.035f, 70f), lch(0.93f, 0.03f, 40f), lch(0.92f, 0.03f, 110f), lch(0.94f, 0.02f, 90f)).copy(seed = s), lch(0.45f, 0.1f, 50f), grain = 0.25f, hue = 80f)
        },
        Theme("dune", "Dune") { s ->
            light("dune", wall("waves-dune", false, lch(0.94f, 0.03f, 75f), lch(0.88f, 0.05f, 65f), lch(0.82f, 0.07f, 55f), lch(0.76f, 0.08f, 45f), lch(0.7f, 0.09f, 35f)).copy(seed = s), lch(0.48f, 0.12f, 45f), grain = 0.18f, hue = 60f)
        },
        Theme("lilac", "Lilac") { s ->
            light("lilac", wall("mesh-soft", false, lch(0.94f, 0.03f, 300f), lch(0.85f, 0.08f, 310f), lch(0.88f, 0.07f, 270f), lch(0.86f, 0.08f, 340f), lch(0.92f, 0.04f, 290f)).copy(seed = s + 3), lch(0.5f, 0.15f, 300f), hue = 300f)
        },
        Theme("sage", "Sage") { s ->
            light("sage", wall("geo-dots", false, lch(0.95f, 0.03f, 165f), lch(0.82f, 0.08f, 160f), lch(0.85f, 0.07f, 185f), lch(0.88f, 0.05f, 140f), lch(0.9f, 0.04f, 170f)).copy(seed = s), lch(0.48f, 0.1f, 170f), hue = 165f)
        },
        Theme("snow", "Snow") { _ ->
            light("snow", Backdrop.Gradient(listOf(lch(0.97f, 0.006f, 250f), lch(0.93f, 0.012f, 250f)), 90f), lch(0.5f, 0.13f, 250f), grain = 0.08f, shadow = 0.4f)
        },
        Theme("nightfall", "Nightfall") { s ->
            dark("nightfall", wall("night-stars", true, lch(0.15f, 0.04f, 265f), lch(0.24f, 0.06f, 280f), lch(0.55f, 0.12f, 285f), lch(0.6f, 0.12f, 240f), lch(0.5f, 0.12f, 310f)).copy(seed = s), lch(0.75f, 0.11f, 250f), lch(0.19f, 0.025f, 265f))
        },
        Theme("aurora", "Aurora") { s ->
            glass("aurora", wall("aurora-night", true, lch(0.14f, 0.03f, 230f), lch(0.2f, 0.05f, 250f), lch(0.66f, 0.15f, 160f), lch(0.62f, 0.14f, 200f), lch(0.55f, 0.15f, 300f)).copy(seed = s), lch(0.8f, 0.1f, 170f))
        },
        Theme("cinder", "Cinder") { s ->
            dark("cinder", wall("grain-dusk", true, lch(0.2f, 0.05f, 20f), lch(0.32f, 0.1f, 35f), lch(0.45f, 0.13f, 50f), lch(0.5f, 0.12f, 10f), lch(0.4f, 0.1f, 340f)).copy(seed = s), lch(0.78f, 0.12f, 55f), lch(0.18f, 0.02f, 30f), grain = 0.4f)
        },
        Theme("graphite", "Graphite") { s ->
            dark("graphite", wall("waves-tide", true, lch(0.2f, 0.01f, 250f), lch(0.24f, 0.012f, 250f), lch(0.28f, 0.014f, 250f), lch(0.32f, 0.016f, 250f), lch(0.36f, 0.018f, 250f)).copy(seed = s), lch(0.78f, 0.09f, 230f), lch(0.16f, 0.01f, 250f), grain = 0.16f, vignette = 0.3f)
        },
        Theme("ink", "Ink") { _ ->
            dark("ink", Backdrop.Solid(lch(0.13f, 0.01f, 260f)), lch(0.78f, 0.1f, 240f), lch(0.18f, 0.012f, 260f), grain = 0.1f, vignette = 0.35f, border = 0.6f)
        },
    )

    private val byId = all.associateBy { it.id }
    fun get(id: String): Theme? = byId[id]

    /** Themes shown in the one-row strip on the main screen (after "Auto"). */
    val quick: List<String> = listOf("lagoon", "peach", "paper", "nightfall", "aurora", "dune", "ink")
}
