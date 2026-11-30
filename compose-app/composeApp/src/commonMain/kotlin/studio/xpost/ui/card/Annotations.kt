package studio.xpost.ui.card

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import studio.xpost.style.luminance
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/** Drawing tools. Coordinates of every annotation are dp relative to the post content's top-left corner. */
@Serializable
enum class AnnKind { Pen, Highlighter, Arrow, Rect, Ellipse, Text, Step, Blur, Sticker }

/**
 * One annotation. [pts] holds x,y pairs: a polyline (pen, highlighter), two corners (arrow, rect,
 * ellipse, blur) or one anchor (text, step, sticker — anchor = centre for steps/stickers, top-left for text).
 */
@Immutable
@Serializable
data class Ann(
    val id: Int,
    val kind: AnnKind,
    val pts: List<Float>,
    val color: Long = 0xFFE5484DL,
    /** Stroke width (dp) or, for text/steps/stickers, the font size (sp). */
    val size: Float = 4f,
    val text: String = "",
) {
    val color0: Color get() = Color(color.toInt())

    /** Bounds in content dp. */
    fun bounds(measure: (Ann) -> Size = ::roughSize): Rect {
        if (kind == AnnKind.Text || kind == AnnKind.Step || kind == AnnKind.Sticker) {
            val s = measure(this)
            return if (kind == AnnKind.Text) Rect(pts[0], pts[1], pts[0] + s.width, pts[1] + s.height)
            else Rect(pts[0] - s.width / 2, pts[1] - s.height / 2, pts[0] + s.width / 2, pts[1] + s.height / 2)
        }
        var x0 = Float.MAX_VALUE; var y0 = Float.MAX_VALUE; var x1 = -Float.MAX_VALUE; var y1 = -Float.MAX_VALUE
        var i = 0
        while (i + 1 < pts.size) { x0 = min(x0, pts[i]); x1 = max(x1, pts[i]); y0 = min(y0, pts[i + 1]); y1 = max(y1, pts[i + 1]); i += 2 }
        val pad = if (kind == AnnKind.Blur) 0f else size / 2
        return Rect(x0 - pad, y0 - pad, x1 + pad, y1 + pad)
    }

    fun moved(dx: Float, dy: Float) = copy(pts = pts.mapIndexed { i, v -> if (i % 2 == 0) v + dx else v + dy })

    /** Scales around ([ox],[oy]) by ([sx],[sy]); point-anchored kinds scale their size instead. */
    fun scaled(ox: Float, oy: Float, sx: Float, sy: Float): Ann = when (kind) {
        AnnKind.Text, AnnKind.Step, AnnKind.Sticker -> copy(size = (size * max(sx, sy)).coerceIn(6f, 400f))
        else -> copy(pts = pts.mapIndexed { i, v -> if (i % 2 == 0) ox + (v - ox) * sx else oy + (v - oy) * sy })
    }

    companion object {
        /** Approximate size when no text measurer is at hand. */
        fun roughSize(a: Ann): Size = when (a.kind) {
            AnnKind.Text -> {
                val lines = a.text.split('\n')
                Size(max(a.size, lines.maxOf { it.length } * a.size * 0.56f), lines.size * a.size * 1.25f)
            }
            AnnKind.Step -> Size(a.size * 1.9f, a.size * 1.9f)
            else -> Size(a.size * 1.25f, a.size * 1.25f)
        }
    }
}

/** Hit test in content dp with [tol] dp tolerance. */
fun Ann.hit(x: Float, y: Float, tol: Float, measure: (Ann) -> Size = Ann::roughSize): Boolean {
    val b = bounds(measure)
    return when (kind) {
        AnnKind.Pen, AnnKind.Highlighter -> {
            var i = 0
            val t = tol + size / 2
            if (pts.size == 2) return hypot(pts[0] - x, pts[1] - y) <= t
            while (i + 3 < pts.size) {
                if (segDist(x, y, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]) <= t) return true
                i += 2
            }
            false
        }
        AnnKind.Arrow -> segDist(x, y, pts[0], pts[1], pts[2], pts[3]) <= tol + size
        AnnKind.Rect, AnnKind.Ellipse -> b.inflate(tol).contains(Offset(x, y)) && !b.deflate(tol + size * 2).let { it.width > 0 && it.height > 0 && it.contains(Offset(x, y)) }
        else -> b.inflate(tol).contains(Offset(x, y))
    }
}

/** Like [hit] but anywhere inside closed shapes counts (used by the select tool). */
fun Ann.hitArea(x: Float, y: Float, tol: Float, measure: (Ann) -> Size = Ann::roughSize): Boolean = when (kind) {
    AnnKind.Rect, AnnKind.Ellipse, AnnKind.Blur -> bounds(measure).inflate(tol).contains(Offset(x, y))
    else -> hit(x, y, tol, measure)
}

private fun segDist(px: Float, py: Float, x1: Float, y1: Float, x2: Float, y2: Float): Float {
    val dx = x2 - x1; val dy = y2 - y1
    val l2 = dx * dx + dy * dy
    val t = if (l2 == 0f) 0f else (((px - x1) * dx + (py - y1) * dy) / l2).coerceIn(0f, 1f)
    return hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

/** Annotation colors offered by the drawing tools. */
val ANN_COLORS = listOf(0xFFE5484DL, 0xFFF5A524L, 0xFF30A46CL, 0xFF3E63DDL, 0xFF8E4EC6L, 0xFF111111L, 0xFFFFFFFFL)

/** Step badges: white or black number, whichever reads better on [c]. */
private fun onColor(c: Color) = if (c.luminance() > 0.45f) Color(0xFF111111) else Color.White

fun annStyle(a: Ann, family: FontFamily): TextStyle = when (a.kind) {
    AnnKind.Step -> TextStyle(fontFamily = family, fontSize = a.size.sp, fontWeight = FontWeight.Bold, color = onColor(a.color0))
    AnnKind.Sticker -> TextStyle(fontFamily = family, fontSize = a.size.sp)
    else -> TextStyle(fontFamily = family, fontSize = a.size.sp, fontWeight = FontWeight.Bold, color = a.color0, textDirection = TextDirection.Content, lineHeight = (a.size * 1.25f).sp)
}

/** Measures text-like annotations in dp. */
fun annMeasurer(tm: TextMeasurer, family: FontFamily, density: Float): (Ann) -> Size = { a ->
    when (a.kind) {
        AnnKind.Text, AnnKind.Sticker -> {
            val r = tm.measure(if (a.kind == AnnKind.Text) a.text.ifEmpty { " " } else a.text, annStyle(a, family))
            Size(r.size.width / density + (if (a.kind == AnnKind.Text) a.size * 0.3f else 0f), r.size.height / density)
        }
        AnnKind.Step -> Size(a.size * 1.9f, a.size * 1.9f)
        else -> Ann.roughSize(a)
    }
}

/** Draws the vector annotations (everything but blur) with the content origin at (0,0). */
fun DrawScope.drawAnnotations(anns: List<Ann>, tm: TextMeasurer, family: FontFamily) {
    val d = density
    for (a in anns) {
        val c = a.color0
        val w = a.size * d
        val p = a.pts
        when (a.kind) {
            AnnKind.Pen, AnnKind.Highlighter -> {
                val alpha = if (a.kind == AnnKind.Highlighter) 0.38f else 1f
                if (p.size == 2) { drawCircle(c.copy(alpha = alpha), w / 2, Offset(p[0] * d, p[1] * d)); continue }
                val path = Path()
                path.moveTo(p[0] * d, p[1] * d)
                var i = 2
                // Quadratic smoothing through midpoints.
                while (i + 3 < p.size) {
                    val mx = (p[i] + p[i + 2]) / 2 * d; val my = (p[i + 1] + p[i + 3]) / 2 * d
                    path.quadraticTo(p[i] * d, p[i + 1] * d, mx, my)
                    i += 2
                }
                path.lineTo(p[p.size - 2] * d, p[p.size - 1] * d)
                drawPath(
                    path, c.copy(alpha = alpha),
                    style = Stroke(w, cap = if (a.kind == AnnKind.Highlighter) StrokeCap.Square else StrokeCap.Round, join = StrokeJoin.Round),
                    blendMode = if (a.kind == AnnKind.Highlighter) BlendMode.Multiply else BlendMode.SrcOver,
                )
            }
            AnnKind.Arrow -> {
                val s = Offset(p[0] * d, p[1] * d); val e = Offset(p[2] * d, p[3] * d)
                val ang = atan2(e.y - s.y, e.x - s.x)
                val head = (w * 3.2f).coerceAtLeast(10f * d)
                val len = hypot(e.x - s.x, e.y - s.y)
                val shaft = if (len > head) e - Offset(cos(ang) * head * 0.6f, sin(ang) * head * 0.6f) else e
                drawLine(c, s, shaft, w, StrokeCap.Round)
                val path = Path().apply {
                    moveTo(e.x, e.y)
                    lineTo(e.x - cos(ang - 0.45f) * head, e.y - sin(ang - 0.45f) * head)
                    lineTo(e.x - cos(ang + 0.45f) * head, e.y - sin(ang + 0.45f) * head)
                    close()
                }
                drawPath(path, c)
            }
            AnnKind.Rect -> {
                val r = rectOf(p, d)
                drawRoundRect(c, r.topLeft, r.size, androidx.compose.ui.geometry.CornerRadius(w * 1.2f), style = Stroke(w, join = StrokeJoin.Round))
            }
            AnnKind.Ellipse -> {
                val r = rectOf(p, d)
                drawOval(c, r.topLeft, r.size, style = Stroke(w))
            }
            AnnKind.Text -> {
                val st = annStyle(a, family)
                // A soft outline keeps text readable on any background.
                val outline = if (c.luminance() > 0.5f) Color(0x99000000) else Color(0xCCFFFFFF)
                val tl = Offset(p[0] * d, p[1] * d)
                val r = tm.measure(a.text.ifEmpty { " " }, st)
                drawText(r, color = outline, topLeft = tl, drawStyle = Stroke(a.size * d * 0.18f, join = StrokeJoin.Round))
                drawText(r, topLeft = tl)
            }
            AnnKind.Step -> {
                val r = a.size * d * 0.95f
                val ctr = Offset(p[0] * d, p[1] * d)
                drawCircle(Color(0x33000000), r + 1.5f * d, ctr + Offset(0f, d))
                drawCircle(c, r, ctr)
                drawCircle(Color.White.copy(alpha = 0.9f), r, ctr, style = Stroke(max(1f, r * 0.12f)))
                val t = tm.measure(a.text, annStyle(a, family))
                drawText(t, topLeft = ctr - Offset(t.size.width / 2f, t.size.height / 2f))
            }
            AnnKind.Sticker -> {
                val t = tm.measure(a.text, annStyle(a, family))
                drawText(t, topLeft = Offset(p[0] * d - t.size.width / 2f, p[1] * d - t.size.height / 2f))
            }
            AnnKind.Blur -> {}
        }
    }
}

/** Dashed outline of blur regions, shown only while drawing (blur itself is in [AnnotatedGroup]). */
fun DrawScope.drawBlurGuides(anns: List<Ann>) {
    val d = density
    for (a in anns) if (a.kind == AnnKind.Blur) {
        val r = rectOf(a.pts, d)
        drawRect(Color(0xAAFFFFFF), r.topLeft, r.size, style = Stroke(1.5f * d, pathEffect = PathEffect.dashPathEffect(floatArrayOf(6f * d, 4f * d))))
        drawRect(Color(0x66000000), r.topLeft - Offset(d, d), Size(r.width + 2 * d, r.height + 2 * d), style = Stroke(1f * d, pathEffect = PathEffect.dashPathEffect(floatArrayOf(6f * d, 4f * d))))
    }
}

internal fun rectOf(p: List<Float>, d: Float) = Rect(min(p[0], p[2]) * d, min(p[1], p[3]) * d, max(p[0], p[2]) * d, max(p[1], p[3]) * d)

/**
 * The card with its annotations: the card is drawn once with the blur regions cut out, once more per
 * blur region (blurred, clipped to it), then the vector annotations on top. The blurred copies are real
 * pixels of the picture, so blurred text cannot be read in the export. [originX]/[originY]: position
 * (px) of the content origin inside the card. [card] must be safe to compose several times.
 */
@Composable
fun AnnotatedGroup(anns: List<Ann>, family: FontFamily, originX: Float, originY: Float, guides: Boolean = false, card: @Composable () -> Unit) {
    val blurs = anns.filter { it.kind == AnnKind.Blur && abs(it.pts[2] - it.pts[0]) > 1f && abs(it.pts[3] - it.pts[1]) > 1f }
    val vectors = anns.filter { it.kind != AnnKind.Blur }
    if (blurs.isEmpty() && vectors.isEmpty() && !guides) { card(); return }
    val tm = rememberTextMeasurer()
    val d = androidx.compose.ui.platform.LocalDensity.current.density
    Layout(
        // The export's ink check skips text under annotations (it may be blurred or covered on purpose).
        modifier = Modifier.annotationMasks(LocalCuts.current) {
            anns.map { a -> a.bounds().inflate(12f).let { Rect(it.left * d + originX, it.top * d + originY, it.right * d + originX, it.bottom * d + originY) } }
        },
        content = {
            Box(
                if (blurs.isEmpty()) Modifier else Modifier.drawWithContent {
                    val path = Path()
                    for (b in blurs) path.addRect(rectOf(b.pts, density).translate(Offset(originX, originY)))
                    clipPath(path, ClipOp.Difference) { this@drawWithContent.drawContent() }
                },
            ) { card() }
            for (b in blurs) {
                Box(
                    Modifier.drawWithContent {
                        val r = rectOf(b.pts, density).translate(Offset(originX, originY))
                        clipRect(r.left, r.top, r.right, r.bottom) { this@drawWithContent.drawContent() }
                    }.graphicsLayer {
                        val r = (14f * density).coerceAtLeast(4f)
                        renderEffect = BlurEffect(r, r, TileMode.Decal)
                    },
                ) {
                    // No culling / cut collection inside copies: the blur needs pixels just outside the strip.
                    CompositionLocalProvider(LocalStrip provides null, LocalCuts provides null) { card() }
                }
            }
            Box(Modifier.drawWithContent {
                drawContent()
                translate(originX, originY) {
                    if (guides) drawBlurGuides(blurs)
                    drawAnnotations(vectors, tm, family)
                }
            })
        },
    ) { m, c ->
        val main = m[0].measure(c)
        val copies = blurs.indices.map { i -> m[1 + i].measure(c) }
        val overlay = m[1 + blurs.size].measure(Constraints.fixed(main.width, main.height))
        layout(main.width, main.height) {
            main.place(0, 0)
            for (pl in copies) pl.place(0, 0)
            overlay.place(0, 0)
        }
    }
}
