package studio.xpost.ui.card

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import studio.xpost.model.Post
import studio.xpost.style.WindowKind
import studio.xpost.style.luminance
import studio.xpost.style.mix

/*
 * Window frames drawn around the card: generic shapes only (no real logos or trademarked artwork).
 * Heights are fixed in dp so the content origin is known without measuring (annotations rely on it),
 * and everything scales with the export density like the rest of the card.
 */

/** Chrome height above / below the post content, in dp. */
fun chromeTop(kind: WindowKind): Float = when (kind) {
    WindowKind.None -> 0f
    WindowKind.Mac -> 40f
    WindowKind.Ios -> 50f
    WindowKind.Android -> 84f
    WindowKind.Windows -> 80f
    WindowKind.Linux -> 72f
}

fun chromeBottom(kind: WindowKind): Float = when (kind) {
    WindowKind.Ios -> 104f
    WindowKind.Android -> 22f
    WindowKind.Linux -> 34f
    else -> 0f
}

/** Corner radius (dp) of the window, or null to use the look's card radius. */
fun windowRadius(kind: WindowKind): Float? = when (kind) {
    WindowKind.None -> null
    WindowKind.Mac -> 12f
    WindowKind.Ios -> 44f
    WindowKind.Android -> 30f
    WindowKind.Windows -> 8f
    WindowKind.Linux -> 12f
}

/** Monospace family for terminal-ish details (null = the card font). */
val LocalMonoFont = androidx.compose.runtime.staticCompositionLocalOf<FontFamily?> { null }

private class Chrome(env: CardEnv) {
    val surface = env.c.surface
    val dark = surface.copy(alpha = 1f).luminance() < 0.35f
    val text = env.c.text
    val muted = env.c.secondary
    /** Bar color: a touch darker (light cards) or lighter (dark cards) than the card. */
    val bar = mix(surface, if (dark) Color.White else Color(0xFF6B7280), if (dark) 0.07f else 0.10f)
    val field = mix(surface, if (dark) Color.White else Color(0xFF6B7280), if (dark) 0.13f else 0.17f)
    val line = env.c.divider
    val font = env.font
}

private fun urlOf(post: Post, scheme: Boolean = false): String {
    val draft = post.id.startsWith("draft-")
    val base = if (draft) "x.com/${post.author.handle}" else "x.com/${post.author.handle}/status/${post.id}"
    return if (scheme) "https://$base" else base
}

@Composable
private fun ChromeText(text: String, ch: Chrome, size: Float, color: Color = ch.text, weight: FontWeight? = null, modifier: Modifier = Modifier, family: FontFamily? = null, align: TextAlign? = null) {
    BasicText(
        text, modifier = modifier, maxLines = 1, overflow = TextOverflow.Ellipsis,
        style = TextStyle(fontFamily = family ?: ch.font, fontSize = size.sp, color = color, fontWeight = weight, lineHeight = (size * 1.2f).sp, textAlign = align ?: TextAlign.Unspecified),
    )
}

@Composable
private fun Glyph(w: Dp, h: Dp, draw: DrawScope.() -> Unit) = Canvas(Modifier.size(w, h), onDraw = draw)

@Composable
fun WindowTop(kind: WindowKind, post: Post) {
    if (kind == WindowKind.None) return
    val env = LocalCard.current
    val ch = Chrome(env)
    val h = chromeTop(kind).dp
    val cuts = LocalCuts.current
    Box(Modifier.fillMaxWidth().height(h).atomic(cuts)) {
        when (kind) {
            WindowKind.Mac -> MacTop(ch, post)
            WindowKind.Ios -> IosTop(ch)
            WindowKind.Android -> AndroidTop(ch, post)
            WindowKind.Windows -> EdgeTop(ch, post)
            WindowKind.Linux -> LinuxTop(ch, post)
            WindowKind.None -> {}
        }
    }
}

@Composable
fun WindowBottom(kind: WindowKind, post: Post) {
    val h = chromeBottom(kind)
    if (h == 0f) return
    val env = LocalCard.current
    val ch = Chrome(env)
    Box(Modifier.fillMaxWidth().height(h.dp).atomic(LocalCuts.current)) {
        when (kind) {
            WindowKind.Ios -> IosBottom(ch, post)
            WindowKind.Android -> GestureBar(ch, Modifier.align(Alignment.Center))
            WindowKind.Linux -> LinuxBottom(ch)
            else -> {}
        }
    }
}

// ------------------------------------------------------------------------------------- macOS

@Composable
private fun MacTop(ch: Chrome, post: Post) {
    Box(Modifier.fillMaxWidth().fillMaxHeight().background(ch.bar)) {
        Canvas(Modifier.fillMaxWidth().fillMaxHeight()) {
            val r = 6.dp.toPx()
            val cy = size.height / 2
            listOf(Color(0xFFFF5F57), Color(0xFFFEBC2E), Color(0xFF28C840)).forEachIndexed { i, c ->
                val ctr = Offset((20 + i * 20).dp.toPx(), cy)
                drawCircle(c, r, ctr)
                drawCircle(Color.Black.copy(alpha = 0.12f), r - 0.25.dp.toPx(), ctr, style = Stroke(0.5.dp.toPx()))
            }
            drawLine(ch.line, Offset(0f, size.height - 0.5f), Offset(size.width, size.height - 0.5f), 1.dp.toPx())
        }
        Row(Modifier.align(Alignment.Center).padding(horizontal = 84.dp), verticalAlignment = Alignment.CenterVertically) {
            Glyph(9.dp, 11.dp) { lockGlyph(ch.muted) }
            Spacer(Modifier.width(6.dp))
            ChromeText(urlOf(post), ch, 13f, ch.muted, FontWeight.Medium)
        }
    }
}

// ----------------------------------------------------------------------------------- phones

@Composable
private fun StatusBar(ch: Chrome, modifier: Modifier, island: Boolean) {
    Box(modifier.fillMaxWidth()) {
        ChromeText("9:41", ch, 15f, ch.text, FontWeight.Bold, Modifier.align(Alignment.CenterStart).padding(start = if (island) 34.dp else 22.dp))
        if (island) Box(Modifier.align(Alignment.Center).size(118.dp, 32.dp).clip(RoundedCornerShape(16.dp)).background(Color.Black))
        Row(Modifier.align(Alignment.CenterEnd).padding(end = if (island) 28.dp else 18.dp), verticalAlignment = Alignment.CenterVertically) {
            Glyph(18.dp, 12.dp) { signalGlyph(ch.text) }
            Spacer(Modifier.width(5.dp))
            Glyph(16.dp, 12.dp) { wifiGlyph(ch.text) }
            Spacer(Modifier.width(5.dp))
            Glyph(26.dp, 12.dp) { batteryGlyph(ch.text) }
        }
    }
}

@Composable
private fun IosTop(ch: Chrome) {
    StatusBar(ch, Modifier.fillMaxHeight().padding(top = 6.dp), island = true)
}

@Composable
private fun IosBottom(ch: Chrome, post: Post) {
    Column(Modifier.fillMaxWidth().fillMaxHeight().background(ch.bar).padding(top = 8.dp)) {
        // Address pill: "AA" | lock + domain | reload.
        Row(Modifier.padding(horizontal = 14.dp).fillMaxWidth().height(42.dp).clip(RoundedCornerShape(14.dp)).background(ch.field).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            ChromeText("AA", ch, 14f, ch.text, FontWeight.Medium)
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                Glyph(9.dp, 11.dp) { lockGlyph(ch.text) }
                Spacer(Modifier.width(5.dp))
                ChromeText("x.com", ch, 16f, ch.text)
            }
            Glyph(16.dp, 16.dp) { reloadGlyph(ch.text) }
        }
        Row(Modifier.fillMaxWidth().height(40.dp).padding(horizontal = 30.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            val tint = Color(0xFF0A84FF).let { if (ch.dark) it else Color(0xFF007AFF) }
            Glyph(20.dp, 20.dp) { chevron(tint, left = true) }
            Glyph(20.dp, 20.dp) { chevron(ch.muted.copy(alpha = 0.5f), left = false) }
            Glyph(20.dp, 20.dp) { shareGlyph(tint) }
            Glyph(20.dp, 20.dp) { bookGlyph(tint) }
            Glyph(20.dp, 20.dp) { tabsGlyph(tint) }
        }
        Box(Modifier.fillMaxWidth().weight(1f)) { GestureBar(ch, Modifier.align(Alignment.Center), 134.dp) }
    }
}

@Composable
private fun GestureBar(ch: Chrome, modifier: Modifier, w: Dp = 108.dp) {
    Box(modifier.size(w, 5.dp).clip(RoundedCornerShape(3.dp)).background(ch.text.copy(alpha = 0.85f)))
}

@Composable
private fun AndroidTop(ch: Chrome, post: Post) {
    Column(Modifier.fillMaxWidth().fillMaxHeight().background(ch.bar)) {
        StatusBar(ch, Modifier.height(28.dp), island = false)
        Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) { Glyph(20.dp, 20.dp) { homeGlyph(ch.text) } }
            Row(Modifier.weight(1f).height(42.dp).clip(RoundedCornerShape(21.dp)).background(ch.field).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Glyph(16.dp, 16.dp) { tuneGlyph(ch.text) }
                Spacer(Modifier.width(10.dp))
                ChromeText(urlOf(post), ch, 15f, ch.text, modifier = Modifier.weight(1f))
            }
            Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) {
                // The tab counter; at 100+ tabs the real thing gives up and shows a smiley.
                Box(Modifier.size(19.dp).clip(RoundedCornerShape(4.dp)).background(ch.text), contentAlignment = Alignment.Center) {
                    Box(Modifier.size(15.dp).clip(RoundedCornerShape(3.dp)).background(ch.bar), contentAlignment = Alignment.Center) {
                        ChromeText(":D", ch, 8.5f, ch.text, FontWeight.Bold)
                    }
                }
            }
            Box(Modifier.size(28.dp), contentAlignment = Alignment.Center) { Glyph(4.dp, 18.dp) { dotsVertical(ch.text) } }
        }
    }
}

// ------------------------------------------------------------------------------- Windows/Edge

@Composable
private fun EdgeTop(ch: Chrome, post: Post) {
    val strip = mix(ch.bar, if (ch.dark) Color.Black else Color(0xFF6B7280), if (ch.dark) 0.35f else 0.12f)
    Column(Modifier.fillMaxWidth().fillMaxHeight()) {
        Row(Modifier.fillMaxWidth().height(38.dp).background(strip), verticalAlignment = Alignment.Bottom) {
            Box(Modifier.size(38.dp), contentAlignment = Alignment.Center) { Glyph(16.dp, 16.dp) { tabsGlyph(ch.muted) } }
            // Active tab.
            Row(Modifier.width(188.dp).height(32.dp).clip(RoundedCornerShape(topStart = 8.dp, topEnd = 8.dp)).background(ch.bar).padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(CardIcons.XLogo, 13.dp, ch.text)
                Spacer(Modifier.width(8.dp))
                ChromeText("${post.author.name} on X", ch, 12f, ch.text, modifier = Modifier.weight(1f))
                Glyph(10.dp, 10.dp) { cross(ch.muted, 1.2f) }
            }
            // An inactive tab with a very relatable search.
            Row(Modifier.width(170.dp).height(32.dp).padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Glyph(13.dp, 13.dp) { searchGlyph(ch.muted) }
                Spacer(Modifier.width(8.dp))
                ChromeText("how to change default browser", ch, 12f, ch.muted, modifier = Modifier.weight(1f))
            }
            Box(Modifier.size(30.dp, 32.dp), contentAlignment = Alignment.Center) { Glyph(12.dp, 12.dp) { plus(ch.muted) } }
            Spacer(Modifier.weight(1f))
            Row(Modifier.height(38.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(40.dp, 38.dp), contentAlignment = Alignment.Center) { Glyph(10.dp, 10.dp) { drawLine(ch.text, Offset(0f, size.height / 2), Offset(size.width, size.height / 2), 1.dp.toPx()) } }
                Box(Modifier.size(40.dp, 38.dp), contentAlignment = Alignment.Center) { Glyph(10.dp, 10.dp) { drawRect(ch.text, style = Stroke(1.dp.toPx())) } }
                Box(Modifier.size(40.dp, 38.dp), contentAlignment = Alignment.Center) { Glyph(10.dp, 10.dp) { cross(ch.text, 1f) } }
            }
        }
        Row(Modifier.fillMaxWidth().height(42.dp).background(ch.bar).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(30.dp), contentAlignment = Alignment.Center) { Glyph(16.dp, 16.dp) { arrowLeft(ch.text) } }
            Box(Modifier.size(30.dp), contentAlignment = Alignment.Center) { Glyph(16.dp, 16.dp) { reloadGlyph(ch.text) } }
            Spacer(Modifier.width(6.dp))
            Row(Modifier.weight(1f).height(30.dp).clip(RoundedCornerShape(15.dp)).background(ch.field).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Glyph(9.dp, 11.dp) { lockGlyph(ch.muted) }
                Spacer(Modifier.width(8.dp))
                ChromeText(urlOf(post, scheme = true), ch, 12.5f, ch.text, modifier = Modifier.weight(1f))
                Glyph(14.dp, 14.dp) { starGlyph(ch.muted) }
            }
            Spacer(Modifier.width(8.dp))
            Box(Modifier.size(30.dp), contentAlignment = Alignment.Center) { Glyph(20.dp, 20.dp) { swirlGlyph() } }
            Box(Modifier.size(30.dp), contentAlignment = Alignment.Center) { Glyph(16.dp, 4.dp) { dotsHorizontal(ch.text) } }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(ch.line))
    }
}

// ------------------------------------------------------------------------------------- Linux

@Composable
private fun LinuxTop(ch: Chrome, post: Post) {
    val mono = LocalMonoFont.current
    Column(Modifier.fillMaxWidth().fillMaxHeight()) {
        Box(Modifier.fillMaxWidth().height(42.dp).background(ch.bar)) {
            Row(Modifier.align(Alignment.CenterStart).padding(start = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Glyph(16.dp, 16.dp) { plus(ch.muted) }
            }
            ChromeText("you@desktop: ~/x.com/${post.author.handle}", ch, 13f, ch.text, FontWeight.Bold, Modifier.align(Alignment.Center).padding(horizontal = 70.dp))
            Row(Modifier.align(Alignment.CenterEnd).padding(end = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(24.dp).clip(RoundedCornerShape(12.dp)).background(ch.field), contentAlignment = Alignment.Center) { Glyph(8.dp, 8.dp) { drawLine(ch.text, Offset(0f, size.height / 2), Offset(size.width, size.height / 2), 1.4.dp.toPx(), StrokeCap.Round) } }
                Spacer(Modifier.width(8.dp))
                Box(Modifier.size(24.dp).clip(RoundedCornerShape(12.dp)).background(ch.field), contentAlignment = Alignment.Center) { Glyph(8.dp, 8.dp) { cross(ch.text, 1.4f) } }
            }
        }
        Row(Modifier.fillMaxWidth().height(30.dp).padding(horizontal = 16.dp).padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            val green = if (ch.dark) Color(0xFF7EE787) else Color(0xFF1A7F37)
            ChromeText("$ ", ch, 13f, green, FontWeight.Bold, family = mono)
            ChromeText("xpost render ${urlOf(post)}", ch, 13f, ch.muted, family = mono, modifier = Modifier.weight(1f))
        }
    }
}

@Composable
private fun LinuxBottom(ch: Chrome) {
    val mono = LocalMonoFont.current
    Row(Modifier.fillMaxWidth().fillMaxHeight().padding(horizontal = 16.dp).padding(bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        val green = if (ch.dark) Color(0xFF7EE787) else Color(0xFF1A7F37)
        ChromeText("$ ", ch, 13f, green, FontWeight.Bold, family = mono)
        Box(Modifier.size(8.dp, 15.dp).background(ch.text.copy(alpha = 0.8f)))
    }
}

// ------------------------------------------------------------------------------------ glyphs

private fun DrawScope.lockGlyph(c: Color) {
    val w = size.width; val h = size.height
    drawRoundRect(c, Offset(0f, h * 0.42f), Size(w, h * 0.58f), CornerRadius(w * 0.15f))
    drawArc(c, 180f, 180f, false, Offset(w * 0.18f, h * 0.05f), Size(w * 0.64f, h * 0.7f), style = Stroke(w * 0.16f))
}

private fun DrawScope.signalGlyph(c: Color) {
    val bw = size.width / 5.5f
    for (i in 0 until 4) {
        val bh = size.height * (0.35f + i * 0.217f)
        drawRoundRect(c, Offset(i * bw * 1.45f, size.height - bh), Size(bw, bh), CornerRadius(bw * 0.3f))
    }
}

private fun DrawScope.wifiGlyph(c: Color) {
    val w = size.width; val h = size.height
    for (i in 0 until 3) {
        val r = h * (0.35f + i * 0.33f)
        drawArc(c, 225f, 90f, false, Offset(w / 2 - r, h - r), Size(r * 2, r * 2), style = Stroke(h * 0.16f, cap = StrokeCap.Round))
    }
    drawCircle(c, h * 0.11f, Offset(w / 2, h * 0.9f))
}

private fun DrawScope.batteryGlyph(c: Color) {
    val w = size.width; val h = size.height
    drawRoundRect(c.copy(alpha = 0.45f), Offset(0f, 0f), Size(w * 0.9f, h), CornerRadius(h * 0.3f), style = Stroke(h * 0.1f))
    drawRoundRect(c, Offset(h * 0.18f, h * 0.18f), Size(w * 0.9f * 0.78f - h * 0.18f, h * 0.64f), CornerRadius(h * 0.15f))
    drawRoundRect(c.copy(alpha = 0.45f), Offset(w * 0.93f, h * 0.32f), Size(w * 0.07f, h * 0.36f), CornerRadius(h * 0.1f))
}

private fun DrawScope.homeGlyph(c: Color) {
    val w = size.width; val h = size.height; val s = w * 0.09f
    val p = Path().apply { moveTo(w * 0.12f, h * 0.45f); lineTo(w * 0.5f, h * 0.12f); lineTo(w * 0.88f, h * 0.45f); moveTo(w * 0.22f, h * 0.38f); lineTo(w * 0.22f, h * 0.88f); lineTo(w * 0.78f, h * 0.88f); lineTo(w * 0.78f, h * 0.38f) }
    drawPath(p, c, style = Stroke(s, cap = StrokeCap.Round, join = androidx.compose.ui.graphics.StrokeJoin.Round))
}

private fun DrawScope.tuneGlyph(c: Color) {
    val w = size.width; val h = size.height; val s = w * 0.11f
    drawLine(c, Offset(w * 0.08f, h * 0.3f), Offset(w * 0.92f, h * 0.3f), s, StrokeCap.Round)
    drawLine(c, Offset(w * 0.08f, h * 0.7f), Offset(w * 0.92f, h * 0.7f), s, StrokeCap.Round)
    drawCircle(c, w * 0.13f, Offset(w * 0.32f, h * 0.3f))
    drawCircle(c, w * 0.13f, Offset(w * 0.68f, h * 0.7f))
}

private fun DrawScope.dotsVertical(c: Color) { for (i in 0 until 3) drawCircle(c, size.width / 2, Offset(size.width / 2, size.height * (0.15f + i * 0.35f))) }
private fun DrawScope.dotsHorizontal(c: Color) { for (i in 0 until 3) drawCircle(c, size.height / 2, Offset(size.width * (0.15f + i * 0.35f), size.height / 2)) }

private fun DrawScope.cross(c: Color, wDp: Float) {
    val s = wDp.dp.toPx()
    drawLine(c, Offset(0f, 0f), Offset(size.width, size.height), s, StrokeCap.Round)
    drawLine(c, Offset(size.width, 0f), Offset(0f, size.height), s, StrokeCap.Round)
}

private fun DrawScope.plus(c: Color) {
    val s = 1.3.dp.toPx()
    drawLine(c, Offset(size.width / 2, 0f), Offset(size.width / 2, size.height), s, StrokeCap.Round)
    drawLine(c, Offset(0f, size.height / 2), Offset(size.width, size.height / 2), s, StrokeCap.Round)
}

private fun DrawScope.arrowLeft(c: Color) {
    val w = size.width; val h = size.height; val s = 1.5.dp.toPx()
    drawLine(c, Offset(w * 0.12f, h / 2), Offset(w * 0.9f, h / 2), s, StrokeCap.Round)
    drawLine(c, Offset(w * 0.12f, h / 2), Offset(w * 0.45f, h * 0.17f), s, StrokeCap.Round)
    drawLine(c, Offset(w * 0.12f, h / 2), Offset(w * 0.45f, h * 0.83f), s, StrokeCap.Round)
}

private fun DrawScope.reloadGlyph(c: Color) {
    val w = size.width; val s = 1.5.dp.toPx()
    drawArc(c, -60f, 300f, false, Offset(w * 0.12f, w * 0.12f), Size(w * 0.76f, w * 0.76f), style = Stroke(s, cap = StrokeCap.Round))
    val tip = Offset(w * 0.5f + w * 0.38f * 0.5f, w * 0.5f - w * 0.38f * 0.866f)
    drawLine(c, tip, tip + Offset(w * 0.02f, w * 0.26f), s, StrokeCap.Round)
    drawLine(c, tip, tip + Offset(-w * 0.25f, w * 0.02f), s, StrokeCap.Round)
}

private fun DrawScope.starGlyph(c: Color) {
    val w = size.width; val h = size.height
    val p = Path()
    for (i in 0 until 10) {
        val r = if (i % 2 == 0) w * 0.48f else w * 0.2f
        val a = -kotlin.math.PI / 2 + i * kotlin.math.PI / 5
        val x = w / 2 + r * kotlin.math.cos(a).toFloat(); val y = h / 2 + 0.04f * h + r * kotlin.math.sin(a).toFloat()
        if (i == 0) p.moveTo(x, y) else p.lineTo(x, y)
    }
    p.close()
    drawPath(p, c, style = Stroke(1.2.dp.toPx(), join = androidx.compose.ui.graphics.StrokeJoin.Round))
}

private fun DrawScope.searchGlyph(c: Color) {
    val w = size.width; val s = 1.3.dp.toPx()
    drawCircle(c, w * 0.32f, Offset(w * 0.42f, w * 0.42f), style = Stroke(s))
    drawLine(c, Offset(w * 0.66f, w * 0.66f), Offset(w * 0.95f, w * 0.95f), s, StrokeCap.Round)
}

private fun DrawScope.chevron(c: Color, left: Boolean) {
    val w = size.width; val h = size.height; val s = 2.dp.toPx()
    val x0 = if (left) w * 0.65f else w * 0.35f; val x1 = if (left) w * 0.3f else w * 0.7f
    drawLine(c, Offset(x0, h * 0.15f), Offset(x1, h * 0.5f), s, StrokeCap.Round)
    drawLine(c, Offset(x1, h * 0.5f), Offset(x0, h * 0.85f), s, StrokeCap.Round)
}

private fun DrawScope.shareGlyph(c: Color) {
    val w = size.width; val h = size.height; val s = 1.6.dp.toPx()
    drawLine(c, Offset(w / 2, h * 0.05f), Offset(w / 2, h * 0.62f), s, StrokeCap.Round)
    drawLine(c, Offset(w / 2, h * 0.05f), Offset(w * 0.3f, h * 0.25f), s, StrokeCap.Round)
    drawLine(c, Offset(w / 2, h * 0.05f), Offset(w * 0.7f, h * 0.25f), s, StrokeCap.Round)
    val p = Path().apply { moveTo(w * 0.35f, h * 0.38f); lineTo(w * 0.15f, h * 0.38f); lineTo(w * 0.15f, h * 0.95f); lineTo(w * 0.85f, h * 0.95f); lineTo(w * 0.85f, h * 0.38f); lineTo(w * 0.65f, h * 0.38f) }
    drawPath(p, c, style = Stroke(s, cap = StrokeCap.Round, join = androidx.compose.ui.graphics.StrokeJoin.Round))
}

private fun DrawScope.bookGlyph(c: Color) {
    val w = size.width; val h = size.height; val s = 1.6.dp.toPx()
    val p = Path().apply {
        moveTo(w / 2, h * 0.25f); quadraticTo(w * 0.3f, h * 0.12f, w * 0.05f, h * 0.2f); lineTo(w * 0.05f, h * 0.85f); quadraticTo(w * 0.3f, h * 0.77f, w / 2, h * 0.9f)
        quadraticTo(w * 0.7f, h * 0.77f, w * 0.95f, h * 0.85f); lineTo(w * 0.95f, h * 0.2f); quadraticTo(w * 0.7f, h * 0.12f, w / 2, h * 0.25f); lineTo(w / 2, h * 0.9f)
    }
    drawPath(p, c, style = Stroke(s, join = androidx.compose.ui.graphics.StrokeJoin.Round))
}

private fun DrawScope.tabsGlyph(c: Color) {
    val w = size.width; val h = size.height; val s = 1.5.dp.toPx()
    drawRoundRect(c, Offset(w * 0.05f, h * 0.25f), Size(w * 0.68f, h * 0.7f), CornerRadius(w * 0.12f), style = Stroke(s))
    drawRoundRect(c, Offset(w * 0.27f, h * 0.05f), Size(w * 0.68f, h * 0.7f), CornerRadius(w * 0.12f), style = Stroke(s))
}

/** A generic wave-swirl "e" mark (original drawing, not a logo). */
private fun DrawScope.swirlGlyph() {
    val w = size.width
    val ring = Brush.sweepGradient(listOf(Color(0xFF2BC0A4), Color(0xFF1F8FD8), Color(0xFF2A55D3), Color(0xFF52D17C), Color(0xFF2BC0A4)), Offset(w / 2, w / 2))
    drawArc(ring, 150f, 300f, false, Offset(w * 0.14f, w * 0.14f), Size(w * 0.72f, w * 0.72f), style = Stroke(w * 0.2f, cap = StrokeCap.Round))
    drawLine(Color(0xFF1F8FD8), Offset(w * 0.3f, w * 0.52f), Offset(w * 0.78f, w * 0.52f), w * 0.14f, StrokeCap.Round)
}
