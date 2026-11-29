package studio.xpost.ui.card

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.jetbrains.skia.FilterBlurMode
import org.jetbrains.skia.MaskFilter
import org.jetbrains.skia.Paint
import org.jetbrains.skia.RRect
import studio.xpost.style.Look
import studio.xpost.style.SizeMode
import studio.xpost.style.Tone
import studio.xpost.style.LocalBackdropPainter
import studio.xpost.style.paintBackdrop
import studio.xpost.style.shadowDirection
import kotlin.math.max
import kotlin.math.roundToInt

/** Space around the card, in dp, when the user has not set one. Scales with the content's size. */
fun autoPadding(cardW: Float, cardH: Float): Float {
    val r = cardH / cardW
    val f = when {
        r < 0.7f -> 0.12f
        r < 1.6f -> 0.1f
        r < 3f -> 0.085f
        else -> 0.07f
    }
    return (cardW * f).coerceIn(30f, 72f)
}

/** Frame size (dp) for a card of the given size (dp). */
fun frameSize(mode: SizeMode, cardW: Float, cardH: Float, pad: Float): Pair<Float, Float> {
    val w0 = cardW + 2 * pad
    val h0 = cardH + 2 * pad
    val ratio = mode.ratio
    if (ratio == null) {
        // Auto: short content gets a square or 4:5 canvas with generous room; tall content fits exactly (never cropped).
        val hw = h0 / w0
        return when {
            hw < 0.78f -> w0 to w0
            hw <= 1.25f -> w0 to w0 * 1.25f
            else -> w0 to h0
        }
    }
    val w = max(w0, h0 * ratio)
    return w to w / ratio
}

/** Where the post content sits inside the last laid-out frame (px), for mapping touches in the drawing editor. */
class FrameGeom {
    var contentX = 0f
    var contentY = 0f
    var width = 0
    var height = 0
}

/** Card content with the window chrome (if any) above and below it. */
@Composable
fun WindowedContent(doc: RenderDoc) {
    val env = LocalCard.current
    val w = env.layout.window
    if (w == studio.xpost.style.WindowKind.None) { PostCardContent(doc); return }
    androidx.compose.foundation.layout.Column {
        WindowTop(w, doc.post)
        PostCardContent(doc)
        WindowBottom(w, doc.post)
    }
}

@Composable
fun PostFrame(doc: RenderDoc, env: CardEnv, modifier: Modifier = Modifier, guides: Boolean = false, geom: FrameGeom? = null) {
    val cuts = LocalCuts.current
    val lay = env.layout
    ProvideCard(env) {
        androidx.compose.runtime.CompositionLocalProvider(LocalMonoFont provides env.mono) {
            Layout(
                content = {
                    BackdropBox(env)
                    Box(
                        if (!lay.transformed) Modifier else Modifier.graphicsLayer {
                            scaleX = lay.zoom; scaleY = lay.zoom
                            rotationZ = lay.rotate; rotationX = lay.tiltX; rotationY = lay.tiltY
                            cameraDistance = 14f * density * lay.cardWidth / 60f
                        },
                    ) {
                        val originY = with(androidx.compose.ui.platform.LocalDensity.current) { chromeTop(lay.window).dp.toPx() }
                        AnnotatedGroup(doc.annotations, env.font, 0f, originY, guides) {
                            CardSurface(env) { WindowedContent(doc) }
                        }
                    }
                },
                modifier = modifier,
            ) { measurables, constraints ->
                val cardW = lay.cardWidth.dp.roundToPx()
                val card = measurables[1].measure(Constraints.fixedWidth(cardW))
                val dpPx = 1.dp.toPx()
                val pad = lay.padding ?: autoPadding(cardW / dpPx, card.height / dpPx)
                // Bounding box of the transformed card, so the picture grows instead of cutting anything off.
                var bw = cardW.toFloat(); var bh = card.height.toFloat()
                if (lay.transformed) {
                    val rad = lay.rotate * kotlin.math.PI.toFloat() / 180f
                    val cos = kotlin.math.abs(kotlin.math.cos(rad)); val sin = kotlin.math.abs(kotlin.math.sin(rad))
                    val tilt = 1f + 0.35f * (kotlin.math.abs(kotlin.math.sin(lay.tiltX * kotlin.math.PI.toFloat() / 180f)) + kotlin.math.abs(kotlin.math.sin(lay.tiltY * kotlin.math.PI.toFloat() / 180f)))
                    val w0 = (cardW * cos + card.height * sin) * lay.zoom * tilt
                    val h0 = (cardW * sin + card.height * cos) * lay.zoom * tilt
                    bw = w0; bh = h0
                }
                val (fw, fh) = frameSize(lay.size, bw / dpPx, bh / dpPx, pad)
                val w = (fw * dpPx).roundToInt()
                val h = (fh * dpPx).roundToInt()
                val bg = measurables[0].measure(Constraints.fixed(w, h))
                layout(w, h) {
                    bg.place(0, 0)
                    val x = (w - cardW) / 2
                    val y = (h - card.height) / 2
                    cuts?.cardTop = y.toFloat()
                    cuts?.cardHeight = card.height.toFloat()
                    geom?.let { it.contentX = x.toFloat(); it.contentY = y + chromeTop(lay.window) * dpPx; it.width = w; it.height = h }
                    card.place(x, y)
                }
            }
        }
    }
}

/** Card background, border and shadow around [content]. [topRound]/[bottomRound] = false for split-page edges. */
@Composable
internal fun CardSurface(env: CardEnv, topRound: Boolean = true, bottomRound: Boolean = true, content: @Composable () -> Unit) {
    val r = windowRadius(env.layout.window)?.dp ?: env.layout.fontSize.let { (env.look.radius * it / 19f).dp }
    val shape = RoundedCornerShape(if (topRound) r else 0.dp, if (topRound) r else 0.dp, if (bottomRound) r else 0.dp, if (bottomRound) r else 0.dp)
    val look = env.look
    // Outline: 1 dp up to the default strength, then thicker.
    val bw = if (look.border <= 0.6f) 1.dp else (1f + (look.border - 0.6f) / 0.4f * 3f).dp
    Box(
        Modifier
            .drawBehind { drawCardShadow(look, shape) }
            .clip(shape)
            .background(look.colors.surface)
            .then(if (look.tone == Tone.Glass) Modifier.drawBehind { drawGlassSheen() } else Modifier)
            .then(if (look.border > 0f) Modifier.border(bw, look.colors.border.copy(alpha = (look.colors.border.alpha * look.border * 1.6f).coerceAtMost(1f)), shape) else Modifier),
    ) { content() }
}

private fun DrawScope.drawGlassSheen() {
    drawRect(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.06f), Color.Transparent), 0f, size.height.coerceAtMost(600.dp.toPx())))
}

/** Two-layer soft shadow (contact + ambient), offset away from the light, drawn only outside the card. */
private fun DrawScope.drawCardShadow(look: Look, shape: Shape) {
    if (look.shadow <= 0.01f) return
    val outline = shape.createOutline(size, layoutDirection, this)
    val path = Path().apply { addOutline(outline) }
    val dir = shadowDirection(look.lightAngle)
    val r = (shape as? RoundedCornerShape)?.topStart?.toPx(size, this) ?: 0f
    val soft = 0.5f + look.softness
    clipPath(path, ClipOp.Difference) {
        drawIntoCanvas { canvas ->
            fun layer(offset: Float, sigma: Float, alpha: Float) {
                val p = Paint().apply {
                    color = look.shadowTint.copy(alpha = (alpha * look.shadow).coerceIn(0f, 1f)).toArgb()
                    maskFilter = MaskFilter.makeBlur(FilterBlurMode.NORMAL, sigma)
                    isAntiAlias = true
                }
                val o = Offset(dir.x * offset, dir.y * offset)
                canvas.nativeCanvas.drawRRect(RRect.makeXYWH(o.x, o.y, size.width, size.height, r), p)
            }
            layer(3.dp.toPx() * soft, 4.dp.toPx() * soft, 0.22f)
            layer(14.dp.toPx() * soft, 20.dp.toPx() * soft, 0.28f)
            layer(30.dp.toPx() * soft, 42.dp.toPx() * soft, 0.16f)
        }
    }
}

// ------------------------------------------------------------------------------- split pages

/** One page of a split export: the card slice [sliceTop, sliceBottom) (px of the full card) on the backdrop. */
@Composable
fun SplitPage(
    doc: RenderDoc,
    env: CardEnv,
    cardHeightPx: Int,
    sliceTop: Int,
    sliceBottom: Int,
    pageWidthPx: Int,
    pageHeightPx: Int,
    padPx: Int,
    index: Int,
    count: Int,
) {
    ProvideCard(env) { androidx.compose.runtime.CompositionLocalProvider(LocalMonoFont provides env.mono) {
        Layout(
            content = {
                BackdropBox(env)
                val originY = with(androidx.compose.ui.platform.LocalDensity.current) { chromeTop(env.layout.window).dp.toPx() } - sliceTop
                AnnotatedGroup(doc.annotations, env.font, 0f, originY) {
                    CardSurface(env, topRound = sliceTop == 0, bottomRound = sliceBottom >= cardHeightPx) {
                        Layout(content = { WindowedContent(doc) }, modifier = Modifier.clipToBounds()) { m, c ->
                            val p = m[0].measure(Constraints(minWidth = c.maxWidth, maxWidth = c.maxWidth))
                            layout(c.maxWidth, sliceBottom - sliceTop) { p.place(0, -sliceTop) }
                        }
                    }
                }
                PageBadge(env, "${index + 1} / $count")
            },
        ) { measurables, _ ->
            val cardW = env.layout.cardWidth.dp.roundToPx()
            val bg = measurables[0].measure(Constraints.fixed(pageWidthPx, pageHeightPx))
            val card = measurables[1].measure(Constraints.fixedWidth(cardW))
            val badge = measurables[2].measure(Constraints())
            layout(pageWidthPx, pageHeightPx) {
                bg.place(0, 0)
                val x = (pageWidthPx - cardW) / 2
                val y = if (sliceTop == 0) padPx else if (sliceBottom >= cardHeightPx) pageHeightPx - padPx - card.height else (pageHeightPx - card.height) / 2
                card.place(x, y)
                badge.place(pageWidthPx - badge.width - (padPx * 0.45f).roundToInt(), pageHeightPx - badge.height - (padPx * 0.3f).roundToInt())
            }
        }
    } }
}

@Composable
private fun PageBadge(env: CardEnv, text: String) {
    val dark = env.look.backdrop.let { it is studio.xpost.style.Backdrop.Wall && it.palette.dark } || env.look.tone == Tone.Dark
    BasicText(
        text,
        style = env.sized(0.62f, if (dark) Color(0xE6FFFFFF) else Color(0xCC1A1D21)),
        modifier = Modifier.clip(RoundedCornerShape(50)).background(if (dark) Color(0x33000000) else Color(0x40FFFFFF)).padding(horizontal = env.e(0.5f), vertical = env.e(0.12f)),
    )
}

@Composable
private fun BackdropBox(env: CardEnv) {
    val painter = LocalBackdropPainter.current
    Box(Modifier.drawBehind { paintBackdrop(env.look.backdrop, env.look, painter) })
}

/** Card corner radius in dp for the given look/font size. */
fun cardRadius(env: CardEnv): Dp = (env.look.radius * env.layout.fontSize / 19f).dp
