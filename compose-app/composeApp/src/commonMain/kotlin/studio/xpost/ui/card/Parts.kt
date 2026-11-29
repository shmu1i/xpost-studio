package studio.xpost.ui.card

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import studio.xpost.model.LinkCard
import studio.xpost.model.MediaItem
import studio.xpost.model.MediaType
import studio.xpost.model.Poll
import studio.xpost.model.Post
import studio.xpost.style.mix
import studio.xpost.text.directionOf
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.roundToInt

/** Lighter pbs variant (max 2048px) for display and export; `orig` can be 4K. */
fun mediaUrl(url: String): String = url.replace("name=orig", "name=large")

// ------------------------------------------------------------------------------------- media

@Composable
internal fun MediaGrid(media: List<MediaItem>, compact: Boolean, radius: Dp? = null, sensitive: Boolean = false) {
    val env = LocalCard.current
    val items = media.take(4)
    // More than 4: the last tile says how many more there are (X shows 4 too).
    val more = media.size - items.size
    val blur = sensitive && env.show.blurSensitive
    val r = radius ?: env.e(if (compact) 0.7f else 0.8f)
    val gap = 2.dp
    val outer = Modifier.fillMaxWidth().clip(RoundedCornerShape(r)).border(1.dp, env.c.divider, RoundedCornerShape(r)).atomic(LocalCuts.current)
    when (items.size) {
        1 -> {
            // Natural aspect, limited to sensible extremes (as X does).
            val ratio = items[0].ratio.coerceIn(0.8f, 3.2f)
            Tile(items[0], outer.aspectRatio(ratio), compact, blur = blur)
        }
        2 -> Row(outer.aspectRatio(16f / 9f), horizontalArrangement = Arrangement.spacedBy(gap)) {
            items.forEach { Tile(it, Modifier.weight(1f).fillMaxHeight(), true, blur = blur) }
        }
        3 -> Row(outer.aspectRatio(16f / 9f), horizontalArrangement = Arrangement.spacedBy(gap)) {
            Tile(items[0], Modifier.weight(1f).fillMaxHeight(), true, blur = blur)
            Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(gap)) {
                Tile(items[1], Modifier.weight(1f).fillMaxWidth(), true, blur = blur)
                Tile(items[2], Modifier.weight(1f).fillMaxWidth(), true, blur = blur)
            }
        }
        else -> Column(outer.aspectRatio(16f / 9f), verticalArrangement = Arrangement.spacedBy(gap)) {
            for (row in 0..1) Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                Tile(items[row * 2], Modifier.weight(1f).fillMaxHeight(), true, blur = blur)
                Tile(items[row * 2 + 1], Modifier.weight(1f).fillMaxHeight(), true, more = if (row == 1) more else 0, blur = blur)
            }
        }
    }
    if (blur) {
        Spacer(Modifier.height(env.e(0.3f)))
        BasicText("Media marked sensitive by X (blurred)", style = env.sized(0.72f, env.c.secondary), modifier = Modifier.atomic(LocalCuts.current))
    }
}

@Composable
private fun Tile(item: MediaItem, modifier: Modifier, small: Boolean, more: Int = 0, blur: Boolean = false) {
    val env = LocalCard.current
    val bmp = env.images.bitmap(mediaUrl(item.url))
    Box(modifier.cullOffscreen(LocalCullHeight.current).clipToBounds().background(mix(env.c.surface.copy(alpha = 1f), env.c.secondary, 0.18f))) {
        if (bmp != null) Image(
            BitmapPainter(bmp, filterQuality = FilterQuality.High), null,
            Modifier.fillMaxSize().then(if (blur) Modifier.blur(env.e(1.6f), androidx.compose.ui.draw.BlurredEdgeTreatment.Rectangle) else Modifier),
            contentScale = ContentScale.Crop,
        )
        if (more > 0) {
            Box(Modifier.fillMaxSize().background(Color(0x99000000)), contentAlignment = Alignment.Center) {
                BasicText("+$more", style = env.sized(1.6f, Color.White, FontWeight.Bold))
            }
        } else if (item.type != MediaType.Photo && env.show.playBadge && !blur) VideoBadges(item, small)
    }
}

@Composable
private fun BoxScope.VideoBadges(item: MediaItem, small: Boolean) {
    val env = LocalCard.current
    val d = env.e(if (small) 2.0f else 2.8f)
    if (item.type == MediaType.Video) {
        Box(Modifier.align(Alignment.Center).size(d).clip(CircleShape).background(Color(0xCC0F1419)).border((d.value / 22f).dp, Color(0xE6FFFFFF), CircleShape).drawBehind {
            val s = size.minDimension
            val p = Path().apply {
                moveTo(s * 0.40f, s * 0.30f); lineTo(s * 0.72f, s * 0.50f); lineTo(s * 0.40f, s * 0.70f); close()
            }
            drawPath(p, Color.White)
        })
    }
    val label = when {
        item.type == MediaType.Gif -> "GIF"
        item.durationMs != null -> duration(item.durationMs)
        else -> null
    }
    if (label != null) {
        BasicText(
            label, style = env.sized(if (small) 0.6f else 0.68f, Color.White, FontWeight.Bold),
            modifier = Modifier.align(Alignment.BottomStart).padding(env.e(0.5f)).clip(RoundedCornerShape(env.e(0.3f))).background(Color(0xBF000000)).padding(horizontal = env.e(0.35f), vertical = env.e(0.05f)),
        )
    }
}

// -------------------------------------------------------------------------------------- poll

@Composable
internal fun PollView(poll: Poll) {
    val env = LocalCard.current
    val max = poll.choices.maxOfOrNull { it.percentage } ?: 0.0
    Spacer(Modifier.height(env.e(0.75f)))
    Column(verticalArrangement = Arrangement.spacedBy(env.e(0.35f))) {
        for (c in poll.choices) {
            val win = c.percentage == max && max > 0
            val pct = (c.percentage * 10).roundToInt() / 10.0
            val st = env.sized(0.85f, weight = if (win) FontWeight.Bold else null)
            Box(Modifier.fillMaxWidth().atomic(LocalCuts.current)) {
                Box(Modifier.matchParentSize().drawBehind {
                    val w = size.width * (max(c.percentage, 1.2) / 100.0).toFloat()
                    drawRoundRect(if (win) env.c.accent.copy(alpha = 0.35f) else env.c.secondary.copy(alpha = 0.2f), size = size.copy(width = w), cornerRadius = CornerRadius(env.e(0.3f).toPx()))
                })
                Row(Modifier.fillMaxWidth().padding(horizontal = env.e(0.6f), vertical = env.e(0.3f)), verticalAlignment = Alignment.CenterVertically) {
                    BasicText(c.label, style = st.copy(textDirection = directionOf(c.label)), modifier = Modifier.weight(1f))
                    BasicText("${if (pct % 1.0 == 0.0) pct.toInt().toString() else pct.toString()}%", style = st)
                }
            }
        }
        val meta = listOfNotNull(poll.totalVotes?.let { "${grouped(it)} votes" }, poll.status).joinToString(" · ")
        if (meta.isNotEmpty()) BasicText(meta, style = env.sized(0.78f, env.c.secondary))
    }
}

// --------------------------------------------------------------------------------- link card

@Composable
internal fun LinkCardView(card: LinkCard) {
    val env = LocalCard.current
    val r = env.e(0.8f)
    Spacer(Modifier.height(env.e(0.75f)))
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(r)).border(1.dp, env.c.divider, RoundedCornerShape(r))) {
        card.image?.let { img ->
            val ratio = if (img.width != null && img.height != null && img.height > 0) (img.width.toFloat() / img.height).coerceIn(1f, 2.4f) else 1.91f
            val bmp = env.images.bitmap(img.url)
            Box(Modifier.fillMaxWidth().aspectRatio(ratio).background(mix(env.c.surface.copy(alpha = 1f), env.c.secondary, 0.15f)).atomic(LocalCuts.current)) {
                if (bmp != null) Image(BitmapPainter(bmp, filterQuality = FilterQuality.High), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(env.c.divider))
        }
        Column(Modifier.padding(horizontal = env.e(0.8f), vertical = env.e(0.6f))) {
            card.domain?.let { BasicText(it, style = env.sized(0.75f, env.c.secondary), maxLines = 1, overflow = TextOverflow.Ellipsis) }
            card.title?.let { CardText(it, env.sized(0.85f)) }
            card.description?.let { CardText(it, env.sized(0.78f, env.c.secondary)) }
        }
    }
}

// -------------------------------------------------------------------------------------- note

@Composable
internal fun CommunityNote(text: String) {
    val env = LocalCard.current
    val r = env.e(0.8f)
    Spacer(Modifier.height(env.e(0.75f)))
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(r)).border(1.dp, env.c.divider, RoundedCornerShape(r))) {
        Row(Modifier.padding(horizontal = env.e(0.8f), vertical = env.e(0.5f)).atomic(LocalCuts.current), verticalAlignment = Alignment.CenterVertically) {
            Icon(CardIcons.People, env.e(1.1f), env.c.text)
            Spacer(Modifier.width(env.e(0.4f)))
            BasicText("Readers added context", style = env.sized(0.8f, weight = FontWeight.Bold))
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(env.c.divider))
        Box(Modifier.padding(horizontal = env.e(0.8f), vertical = env.e(0.55f))) { CardText(text, env.sized(0.85f, lh = 1.4f)) }
    }
}

// ------------------------------------------------------------------------------------ quotes

/**
 * Nested quotes to any depth. Padding and type shrink per level down to a floor, and the
 * horizontal inset stops growing after a few levels (deeper levels hang on a left rail instead
 * of another full box), so 5-10 levels still leave a readable column.
 */
@Composable
internal fun QuoteSlot(post: Post, level: Int, doc: RenderDoc) {
    val env = LocalCard.current
    if (level > env.show.quoteDepth) return
    val q = post.quote
    when {
        q != null -> QuoteCard(q, level, doc)
        post.quoteUnavailableReason != null -> UnavailableQuote(post.quoteUnavailableReason, level)
    }
}

private const val FULL_BOX_LEVELS = 3

@Composable
private fun QuoteCard(post: Post, level: Int, doc: RenderDoc) {
    val env = LocalCard.current
    val cuts = LocalCuts.current
    val dates = LocalDates.current
    val scale = (0.92f * 0.96f.pow(level - 1)).coerceAtLeast(0.8f)
    val pad = env.e((0.75f * 0.85f.pow(level - 1)).coerceAtLeast(0.45f))
    val r = env.e((0.8f * 0.9f.pow(level - 1)).coerceAtLeast(0.5f))
    Spacer(Modifier.height(env.e(0.7f * scale)))
    val box = if (level <= FULL_BOX_LEVELS) {
        Modifier.fillMaxWidth().clip(RoundedCornerShape(r)).border(1.dp, env.c.divider, RoundedCornerShape(r)).padding(horizontal = pad, vertical = pad * 0.85f)
    } else {
        // Rail: a thin accent line on the start edge, minimal inset.
        val rail = env.c.divider
        Modifier.fillMaxWidth().drawBehind {
            drawRoundRect(rail, size = size.copy(width = (env.fs * 0.14f).dp.toPx()), cornerRadius = CornerRadius(2.dp.toPx()))
        }.padding(start = env.e(0.6f), top = env.e(0.15f), bottom = env.e(0.15f))
    }
    Column(box) {
        Row(Modifier.atomic(cuts), verticalAlignment = Alignment.CenterVertically) {
            Avatar(post.author.avatar, post.author.name, env.e(1.35f * scale), square = post.author.verified == studio.xpost.model.VerifiedKind.Gold)
            Spacer(Modifier.width(env.e(0.4f)))
            NameLine(
                post, env.sized(0.86f * scale, weight = FontWeight.Bold, lh = 1.3f),
                trailing = "@${post.author.handle}" + (if (env.show.date && post.createdAt != null) " · " + dates.short(post.createdAt) else ""),
                trailingStyle = env.sized(0.84f * scale, env.c.secondary, lh = 1.3f),
            )
        }
        if (post.segments.isNotEmpty()) {
            Spacer(Modifier.height(env.e(0.3f)))
            RichParagraphs(post.segments, env.body.copy(fontSize = (env.fs * scale).sp))
        }
        if (post.truncated || post.possiblyTruncated) IncompleteNote(if (post.truncated) "Quoted text is incomplete" else "Quoted text may be incomplete")
        if (post.article != null) {
            Spacer(Modifier.height(env.e(0.3f)))
            CardText(post.article.title, env.sized(scale, weight = FontWeight.Bold))
            if (post.article.previewText.isNotBlank()) CardText(post.article.previewText, env.sized(0.88f * scale, env.c.secondary))
        }
        if (env.show.media && post.media.isNotEmpty()) {
            Spacer(Modifier.height(env.e(0.6f)))
            MediaGrid(post.media, compact = true, radius = r * 0.85f, sensitive = post.sensitive)
        }
        post.poll?.let { PollView(it) }
        if (env.show.media && post.card != null && post.media.isEmpty()) LinkCardView(post.card)
        QuoteSlot(post, level + 1, doc)
    }
}

@Composable
private fun UnavailableQuote(reason: String, level: Int) {
    val env = LocalCard.current
    val r = env.e(0.8f)
    Spacer(Modifier.height(env.e(0.7f)))
    Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(r)).background(env.c.divider.copy(alpha = 0.5f)).padding(env.e(0.75f)).atomic(LocalCuts.current)) {
        CardText(reason, env.sized(0.85f, env.c.secondary).copy(fontStyle = FontStyle.Italic))
    }
}

/** Small post card embedded in an article. */
@Composable
internal fun EmbeddedPost(post: Post?, id: String) {
    val env = LocalCard.current
    val r = env.e(0.8f)
    Spacer(Modifier.height(env.e(0.6f)))
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(r)).border(1.dp, env.c.divider, RoundedCornerShape(r)).padding(env.e(0.75f))) {
        if (post == null) {
            CardText("Embedded post · x.com/i/status/$id", env.sized(0.85f, env.c.secondary))
        } else {
            val dates = LocalDates.current
            Row(Modifier.atomic(LocalCuts.current), verticalAlignment = Alignment.CenterVertically) {
                Avatar(post.author.avatar, post.author.name, env.e(1.3f), square = post.author.verified == studio.xpost.model.VerifiedKind.Gold)
                Spacer(Modifier.width(env.e(0.4f)))
                NameLine(
                    post, env.sized(0.82f, weight = FontWeight.Bold, lh = 1.3f),
                    trailing = "@${post.author.handle}" + (post.createdAt?.let { " · " + dates.short(it) } ?: ""),
                    trailingStyle = env.sized(0.8f, env.c.secondary, lh = 1.3f),
                )
            }
            if (post.segments.isNotEmpty()) {
                Spacer(Modifier.height(env.e(0.25f)))
                RichParagraphs(post.segments, env.body.copy(fontSize = (env.fs * 0.9f).sp))
            }
            if (env.show.media && post.media.isNotEmpty()) {
                Spacer(Modifier.height(env.e(0.5f)))
                MediaGrid(post.media, compact = true, sensitive = post.sensitive)
            }
        }
    }
}
