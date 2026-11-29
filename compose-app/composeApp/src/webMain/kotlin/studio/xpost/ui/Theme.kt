package studio.xpost.ui

import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import studio.xpost.style.ensureContrast
import studio.xpost.style.lch
import studio.xpost.style.toLch

// App chrome palette: a calm indigo-blue with soft neutral surfaces (original).
private val Light = lightColorScheme(
    primary = Color(0xFF3B57A6), onPrimary = Color.White,
    primaryContainer = Color(0xFFDCE2FF), onPrimaryContainer = Color(0xFF0F1D4D),
    secondary = Color(0xFF5A5D72), onSecondary = Color.White,
    secondaryContainer = Color(0xFFE0E1F9), onSecondaryContainer = Color(0xFF171A2C),
    tertiary = Color(0xFF7A536B), onTertiary = Color.White,
    tertiaryContainer = Color(0xFFFFD8EE), onTertiaryContainer = Color(0xFF2F1126),
    background = Color(0xFFFAF9FD), onBackground = Color(0xFF1B1B1F),
    surface = Color(0xFFFAF9FD), onSurface = Color(0xFF1B1B1F),
    surfaceVariant = Color(0xFFE3E2EC), onSurfaceVariant = Color(0xFF46464F),
    surfaceContainerLowest = Color.White, surfaceContainerLow = Color(0xFFF4F3F8),
    surfaceContainer = Color(0xFFEEEDF3), surfaceContainerHigh = Color(0xFFE8E7ED), surfaceContainerHighest = Color(0xFFE2E1E7),
    outline = Color(0xFF777680), outlineVariant = Color(0xFFC7C5D0),
    error = Color(0xFFB3261E), onError = Color.White, errorContainer = Color(0xFFF9DEDC), onErrorContainer = Color(0xFF410E0B),
    inverseSurface = Color(0xFF303034), inverseOnSurface = Color(0xFFF2F0F7), inversePrimary = Color(0xFFB5C4FF),
)

private val Dark = darkColorScheme(
    primary = Color(0xFFB5C4FF), onPrimary = Color(0xFF1B2D6B),
    primaryContainer = Color(0xFF324483), onPrimaryContainer = Color(0xFFDCE2FF),
    secondary = Color(0xFFC3C5DD), onSecondary = Color(0xFF2C2F42),
    secondaryContainer = Color(0xFF434659), onSecondaryContainer = Color(0xFFE0E1F9),
    tertiary = Color(0xFFE9B9D5), onTertiary = Color(0xFF46263B),
    tertiaryContainer = Color(0xFF5F3C52), onTertiaryContainer = Color(0xFFFFD8EE),
    background = Color(0xFF121317), onBackground = Color(0xFFE4E2E8),
    surface = Color(0xFF121317), onSurface = Color(0xFFE4E2E8),
    surfaceVariant = Color(0xFF46464F), onSurfaceVariant = Color(0xFFC7C5D0),
    surfaceContainerLowest = Color(0xFF0D0E12), surfaceContainerLow = Color(0xFF1A1B20),
    surfaceContainer = Color(0xFF1F1F24), surfaceContainerHigh = Color(0xFF292A2F), surfaceContainerHighest = Color(0xFF34343A),
    outline = Color(0xFF91909A), outlineVariant = Color(0xFF46464F),
    error = Color(0xFFF2B8B5), onError = Color(0xFF601410), errorContainer = Color(0xFF8C1D18), onErrorContainer = Color(0xFFF9DEDC),
    inverseSurface = Color(0xFFE4E2E8), inverseOnSurface = Color(0xFF303034), inversePrimary = Color(0xFF3B57A6),
)

fun appBackground(dark: Boolean): Color = if (dark) Dark.surface else Light.surface

/** HCT-like tone (0..100, CIELAB L*) -> OKLab lightness. */
private fun tone(t: Float) = (t + 16f) / 116f

/**
 * The app scheme with its accent families re-derived from [seed] (the OS accent color, when the
 * browser exposes it). Surfaces stay neutral; every on-color is checked for 4.5:1 contrast.
 */
fun seededScheme(seed: Color, dark: Boolean): androidx.compose.material3.ColorScheme {
    val h = seed.toLch().h
    val c = seed.toLch().c.coerceIn(0.06f, 0.16f)
    fun t(tt: Float, hue: Float = h, chroma: Float = c) = lch(tone(tt), chroma, hue)
    fun on(fg: Color, bg: Color) = ensureContrast(fg, bg, 4.5f)
    val base = if (dark) Dark else Light
    return if (!dark) {
        val p = t(40f); val pc = t(90f, chroma = c * 0.45f)
        val s = t(40f, chroma = c * 0.3f); val sc = t(90f, chroma = c * 0.18f)
        val te = t(40f, h + 60f, c * 0.6f); val tc = t(90f, h + 60f, c * 0.3f)
        base.copy(
            primary = p, onPrimary = on(Color.White, p), primaryContainer = pc, onPrimaryContainer = on(t(10f), pc),
            secondary = s, onSecondary = on(Color.White, s), secondaryContainer = sc, onSecondaryContainer = on(t(10f, chroma = c * 0.3f), sc),
            tertiary = te, onTertiary = on(Color.White, te), tertiaryContainer = tc, onTertiaryContainer = on(t(10f, h + 60f, c * 0.5f), tc),
            surfaceTint = p, inversePrimary = t(80f, chroma = c * 0.7f),
        )
    } else {
        val p = t(80f, chroma = c * 0.7f); val pc = t(30f)
        val s = t(80f, chroma = c * 0.25f); val sc = t(30f, chroma = c * 0.25f)
        val te = t(80f, h + 60f, c * 0.45f); val tc = t(30f, h + 60f, c * 0.5f)
        base.copy(
            primary = p, onPrimary = on(t(20f), p), primaryContainer = pc, onPrimaryContainer = on(t(90f, chroma = c * 0.45f), pc),
            secondary = s, onSecondary = on(t(20f, chroma = c * 0.3f), s), secondaryContainer = sc, onSecondaryContainer = on(t(90f, chroma = c * 0.2f), sc),
            tertiary = te, onTertiary = on(t(20f, h + 60f, c * 0.4f), te), tertiaryContainer = tc, onTertiaryContainer = on(t(90f, h + 60f, c * 0.3f), tc),
            surfaceTint = p, inversePrimary = t(40f),
        )
    }
}

private fun Typography.withFamily(f: FontFamily): Typography {
    fun TextStyle.f() = copy(fontFamily = f)
    return copy(
        displayLarge.f(), displayMedium.f(), displaySmall.f(), headlineLarge.f(), headlineMedium.f(), headlineSmall.f(),
        titleLarge.f(), titleMedium.f(), titleSmall.f(), bodyLarge.f(), bodyMedium.f(), bodySmall.f(),
        labelLarge.f(), labelMedium.f(), labelSmall.f(),
    )
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun XpsTheme(dark: Boolean, family: FontFamily?, seed: Color? = null, content: @Composable () -> Unit) {
    val scheme = androidx.compose.runtime.remember(dark, seed) { if (seed != null) seededScheme(seed, dark) else if (dark) Dark else Light }
    MaterialExpressiveTheme(
        colorScheme = scheme,
        motionScheme = MotionScheme.expressive(),
        typography = if (family != null) Typography().withFamily(family) else Typography(),
    ) {
        // Text without an explicit color takes LocalContentColor, which defaults to black: set it from the scheme.
        androidx.compose.runtime.CompositionLocalProvider(androidx.compose.material3.LocalContentColor provides scheme.onSurface, content = content)
    }
}
