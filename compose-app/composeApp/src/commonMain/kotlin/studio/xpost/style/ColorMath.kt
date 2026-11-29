package studio.xpost.style

import androidx.compose.ui.graphics.Color
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cbrt
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/** OKLab / OKLCH helpers (Björn Ottosson's OKLab), WCAG contrast and small color utilities. */
data class Lab(val l: Float, val a: Float, val b: Float) {
    val chroma: Float get() = sqrt(a * a + b * b)
    val hue: Float get() = ((atan2(b, a) * 180f / PI.toFloat()) + 360f) % 360f
}

data class Lch(val l: Float, val c: Float, val h: Float) {
    fun toLab(): Lab {
        val r = h * PI.toFloat() / 180f
        return Lab(l, c * cos(r), c * sin(r))
    }
    fun toColor(alpha: Float = 1f): Color = toLab().toColor(alpha)
}

private fun srgbToLinear(c: Float): Float = if (c <= 0.04045f) c / 12.92f else ((c + 0.055f) / 1.055f).pow(2.4f)
private fun linearToSrgb(c: Float): Float = if (c <= 0.0031308f) c * 12.92f else 1.055f * c.pow(1f / 2.4f) - 0.055f

fun Color.toLab(): Lab = rgbToLab(red, green, blue)

fun rgbToLab(r0: Float, g0: Float, b0: Float): Lab {
    val r = srgbToLinear(r0); val g = srgbToLinear(g0); val b = srgbToLinear(b0)
    val l = cbrt(0.4122214708f * r + 0.5363325363f * g + 0.0514459929f * b)
    val m = cbrt(0.2119034982f * r + 0.6806995451f * g + 0.1073969566f * b)
    val s = cbrt(0.0883024619f * r + 0.2817188376f * g + 0.6299787005f * b)
    return Lab(
        0.2104542553f * l + 0.7936177850f * m - 0.0040720468f * s,
        1.9779984951f * l - 2.4285922050f * m + 0.4505937099f * s,
        0.0259040371f * l + 0.7827717662f * m - 0.8086757660f * s,
    )
}

private fun labToLinear(lab: Lab): FloatArray {
    val l = (lab.l + 0.3963377774f * lab.a + 0.2158037573f * lab.b).let { it * it * it }
    val m = (lab.l - 0.1055613458f * lab.a - 0.0638541728f * lab.b).let { it * it * it }
    val s = (lab.l - 0.0894841775f * lab.a - 1.2914855480f * lab.b).let { it * it * it }
    return floatArrayOf(
        4.0767416621f * l - 3.3077115913f * m + 0.2309699292f * s,
        -1.2684380046f * l + 2.6097574011f * m - 0.3413193965f * s,
        -0.0041960863f * l - 0.7034186147f * m + 1.7076147010f * s,
    )
}

fun Lab.toColor(alpha: Float = 1f): Color {
    // Gamut-map by reducing chroma until the color fits in sRGB (keeps lightness and hue).
    var lab = this
    var lin = labToLinear(lab)
    var guard = 0
    while (lin.any { it < -0.0005f || it > 1.0005f } && guard++ < 24) {
        lab = Lab(lab.l, lab.a * 0.9f, lab.b * 0.9f)
        lin = labToLinear(lab)
    }
    fun ch(v: Float) = linearToSrgb(v.coerceIn(0f, 1f)).coerceIn(0f, 1f)
    return Color(ch(lin[0]), ch(lin[1]), ch(lin[2]), alpha)
}

fun Color.toLch(): Lch = toLab().let { Lch(it.l, it.chroma, it.hue) }

fun lch(l: Float, c: Float, h: Float, alpha: Float = 1f): Color = Lch(l, c, ((h % 360f) + 360f) % 360f).toColor(alpha)

/** WCAG 2.x relative luminance. */
fun Color.luminance(): Float = 0.2126f * srgbToLinear(red) + 0.7152f * srgbToLinear(green) + 0.0722f * srgbToLinear(blue)

fun contrast(a: Color, b: Color): Float {
    val la = a.luminance(); val lb = b.luminance()
    return (max(la, lb) + 0.05f) / (min(la, lb) + 0.05f)
}

/** Composite [top] over an opaque [bottom]. */
fun over(top: Color, bottom: Color): Color {
    val a = top.alpha
    return Color(top.red * a + bottom.red * (1 - a), top.green * a + bottom.green * (1 - a), top.blue * a + bottom.blue * (1 - a), 1f)
}

fun mix(a: Color, b: Color, t: Float): Color {
    val la = a.toLab(); val lb = b.toLab()
    return Lab(la.l + (lb.l - la.l) * t, la.a + (lb.a - la.a) * t, la.b + (lb.b - la.b) * t).toColor(a.alpha + (b.alpha - a.alpha) * t)
}

/** Moves [c]'s OKLab lightness until it reaches [target] contrast against [bg] (keeps hue, trims chroma at extremes). */
fun ensureContrast(c: Color, bg: Color, target: Float): Color {
    if (contrast(c, bg) >= target) return c
    val lch = c.toLch()
    val darker = bg.luminance() > 0.18f
    var l = lch.l
    var chroma = lch.c
    repeat(40) {
        l = if (darker) l - 0.02f else l + 0.02f
        if (l < 0.25f || l > 0.9f) chroma *= 0.92f
        val cand = Lch(l.coerceIn(0f, 1f), chroma, lch.h).toColor()
        if (contrast(cand, bg) >= target) return cand
    }
    return if (darker) Color.Black else Color.White
}

fun hueDistance(a: Float, b: Float): Float { val d = abs(a - b) % 360f; return if (d > 180f) 360f - d else d }

fun Color.hex(): String {
    fun h(v: Float) = (v * 255f + 0.5f).toInt().coerceIn(0, 255).toString(16).padStart(2, '0')
    return "#" + h(red) + h(green) + h(blue)
}
