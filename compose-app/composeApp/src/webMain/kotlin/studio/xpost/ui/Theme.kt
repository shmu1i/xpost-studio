package studio.xpost.ui

import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily

// Placeholder palette for the spike (original; the rewrite designs its own set).
private val Spike = lightColorScheme(
    primary = Color(0xFF3B5BA9),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFD9E2FF),
    secondaryContainer = Color(0xFFE3DDF4),
    surface = Color(0xFFFBF8FF),
    surfaceContainer = Color(0xFFEFEDF6),
)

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
fun XpsTheme(family: FontFamily?, content: @Composable () -> Unit) {
    MaterialExpressiveTheme(
        colorScheme = Spike,
        motionScheme = MotionScheme.expressive(),
        typography = if (family != null) Typography().withFamily(family) else Typography(),
        content = content,
    )
}
