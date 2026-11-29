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
)

fun appBackground(dark: Boolean): Color = if (dark) Dark.surface else Light.surface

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
fun XpsTheme(dark: Boolean, family: FontFamily?, content: @Composable () -> Unit) {
    MaterialExpressiveTheme(
        colorScheme = if (dark) Dark else Light,
        motionScheme = MotionScheme.expressive(),
        typography = if (family != null) Typography().withFamily(family) else Typography(),
        content = content,
    )
}
