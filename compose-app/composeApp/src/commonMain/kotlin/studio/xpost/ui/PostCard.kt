package studio.xpost.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import studio.xpost.model.Post
import studio.xpost.text.toParagraphs

/** Resolves an image URL to a painter. On screen this is Coil; in export it is a map of pre-decoded bitmaps. */
fun interface ImageSource {
    @Composable
    fun painter(url: String?): Painter?
}

@Immutable
data class CardStyle(
    val cardWidth: Dp = 600.dp,
    val framePadding: Dp = 46.dp,
    val fontSizeSp: Float = 20f,
    val background: Brush = Brush.linearGradient(listOf(Color(0xFF2E3A59), Color(0xFF6E4C8F), Color(0xFFE08A6B))),
    val surface: Color = Color.White,
    val foreground: Color = Color(0xFF0F1419),
    val secondary: Color = Color(0xFF536471),
    val accent: Color = Color(0xFF1D9BF0),
    val divider: Color = Color(0xFFEFF3F4),
    val radius: Dp = 16.dp,
) {
    /** Full exported width in dp (= CSS px): the card plus the backdrop padding on both sides. */
    val frameWidth: Dp get() = cardWidth + framePadding * 2
}

/** The exportable frame: backdrop + card. Its size in dp is exactly the image size at scale 1. */
@Composable
fun PostFrame(post: Post, style: CardStyle, fontFamily: FontFamily, images: ImageSource, modifier: Modifier = Modifier) {
    Box(modifier.width(style.frameWidth).background(style.background).padding(style.framePadding)) {
        PostCard(post, style, fontFamily, images)
    }
}

@Composable
fun PostCard(post: Post, s: CardStyle, fontFamily: FontFamily, images: ImageSource) {
    val base = TextStyle(
        fontFamily = fontFamily,
        fontSize = s.fontSizeSp.sp,
        lineHeight = 1.4.em,
        color = s.foreground,
        lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
    )
    val small = base.copy(fontSize = (s.fontSizeSp * 0.8f).sp, color = s.secondary, lineHeight = 1.3.em)
    val paragraphs = remember(post.segments, s.accent) { toParagraphs(post.segments, s.accent) }

    Column(
        Modifier.width(s.cardWidth).clip(RoundedCornerShape(s.radius)).background(s.surface)
            .padding(start = (s.fontSizeSp * 1.25f).dp, end = (s.fontSizeSp * 1.25f).dp, top = (s.fontSizeSp * 1.2f).dp, bottom = (s.fontSizeSp * 0.9f).dp),
    ) {
        // Header: avatar, name + badge, handle, X logo
        Row(verticalAlignment = Alignment.CenterVertically) {
            val av = (s.fontSizeSp * 2.4f).dp
            Box(Modifier.size(av).clip(CircleShape).background(Color(0x40808080))) {
                images.painter(post.author.avatar)?.let { Image(it, null, Modifier.size(av), contentScale = ContentScale.Crop) }
            }
            Spacer(Modifier.width((s.fontSizeSp * 0.6f).dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    androidx.compose.material3.Text(
                        post.author.name, style = base.copy(fontSize = (s.fontSizeSp * 0.85f).sp, fontWeight = FontWeight.Bold, lineHeight = 1.3.em),
                        maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false),
                    )
                    CardIcons.badge(post.author.verified)?.let {
                        Spacer(Modifier.width(3.dp))
                        Icon(it, (s.fontSizeSp * 0.95f).dp, tint = null)
                    }
                }
                androidx.compose.material3.Text("@" + post.author.handle, style = small.copy(fontSize = (s.fontSizeSp * 0.85f).sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Icon(CardIcons.XLogo, (s.fontSizeSp * 1.35f).dp, tint = s.foreground, modifier = Modifier.align(Alignment.Top))
        }

        // Body: one Text per paragraph, each with its own base direction. No height cap, ever.
        if (paragraphs.isNotEmpty()) {
            Spacer(Modifier.height((s.fontSizeSp * 0.7f).dp))
            for (p in paragraphs) {
                if (p.blank) Spacer(Modifier.height((s.fontSizeSp * 1.4f).dp))
                else androidx.compose.material3.Text(p.text, style = base.copy(textDirection = p.direction), modifier = Modifier.fillMaxWidth())
            }
        }

        // First photo only in the spike
        post.media.firstOrNull()?.let { m ->
            Spacer(Modifier.height((s.fontSizeSp * 0.75f).dp))
            val ratio = if (m.width != null && m.height != null && m.height > 0) (m.width.toFloat() / m.height).coerceIn(0.5f, 3f) else 16f / 9f
            Box(Modifier.fillMaxWidth().aspectRatio(ratio).clip(RoundedCornerShape(s.fontSizeSp.dp * 0.8f)).background(s.divider)) {
                images.painter(m.url)?.let { Image(it, null, Modifier.fillMaxWidth().aspectRatio(ratio), contentScale = ContentScale.Crop) }
            }
        }

        // Date + views
        val footer = buildList {
            post.createdAt?.let { add(formatDate(it)) }
            post.metrics.views?.let { add("${compact(it)} Views") }
        }.joinToString(" · ")
        if (footer.isNotEmpty()) {
            Spacer(Modifier.height((s.fontSizeSp * 0.9f).dp))
            androidx.compose.material3.Text(footer, style = small)
        }

        // Metrics row
        Spacer(Modifier.height((s.fontSizeSp * 0.75f).dp))
        Box(Modifier.fillMaxWidth().height(1.dp).background(s.divider))
        Spacer(Modifier.height((s.fontSizeSp * 0.7f).dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Metric(CardIcons.Reply, post.metrics.replies, small, s)
            Metric(CardIcons.Repost, post.metrics.reposts, small, s)
            Metric(CardIcons.Like, post.metrics.likes, small, s)
            Metric(CardIcons.Bookmark, post.metrics.bookmarks, small, s)
        }
    }
}

@Composable
private fun Metric(icon: ImageVector, value: Long?, style: TextStyle, s: CardStyle) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, (s.fontSizeSp * 1.2f).dp, tint = s.secondary)
        Spacer(Modifier.width((s.fontSizeSp * 0.3f).dp))
        androidx.compose.material3.Text(value?.let(::compact) ?: "", style = style)
    }
}

@Composable
private fun Icon(v: ImageVector, size: Dp, tint: Color?, modifier: Modifier = Modifier) {
    Image(rememberVectorPainter(v), null, modifier.size(size), colorFilter = tint?.let { ColorFilter.tint(it) })
}

fun compact(n: Long): String = when {
    n >= 1_000_000_000 -> trim1(n / 1e9) + "B"
    n >= 1_000_000 -> trim1(n / 1e6) + "M"
    n >= 10_000 -> trim1(n / 1e3) + "K"
    n >= 1_000 -> trim1(n / 1e3) + "K"
    else -> n.toString()
}

private fun trim1(d: Double): String {
    val t = (d * 10).toLong()
    return if (t % 10 == 0L) (t / 10).toString() else "${t / 10}.${t % 10}"
}

private val MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

/** UTC date formatting without a datetime dependency (spike-only; the real app should use the viewer's zone). */
fun formatDate(ms: Long): String {
    val days = ms.floorDiv(86_400_000L)
    val secOfDay = ms.mod(86_400_000L) / 1000
    // Civil-from-days (H. Hinnant)
    val z = days + 719468
    val era = z.floorDiv(146097L)
    val doe = z - era * 146097
    val yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365
    val doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
    val mp = (5 * doy + 2) / 153
    val d = doy - (153 * mp + 2) / 5 + 1
    val m = if (mp < 10) mp + 3 else mp - 9
    val y = yoe + era * 400 + if (m <= 2) 1 else 0
    val h = secOfDay / 3600
    val min = (secOfDay / 60) % 60
    val h12 = if (h % 12 == 0L) 12 else h % 12
    val ampm = if (h < 12) "AM" else "PM"
    return "$h12:${min.toString().padStart(2, '0')} $ampm · ${MONTHS[(m - 1).toInt()]} $d, $y"
}
