package studio.xpost.ui.card

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import studio.xpost.model.Post
import studio.xpost.model.ThreadItem
import studio.xpost.style.CardColors
import studio.xpost.style.Layout
import studio.xpost.style.Look
import studio.xpost.style.Show
import studio.xpost.style.mix
import studio.xpost.text.directionOf
import studio.xpost.text.cleanText
import studio.xpost.text.toParagraphs

/** Resolves an image URL to a decoded bitmap (null while loading or on failure). Preview and export use the same bitmaps. */
fun interface ImageSource {
    fun bitmap(url: String): ImageBitmap?
}

/** Everything the card draws. Lists are already filtered by [Show]. */
@Immutable
data class RenderDoc(
    val post: Post,
    val ancestors: List<ThreadItem> = emptyList(),
    /** Thread mode: entries in order (the focal post included); null = single post. */
    val thread: List<ThreadItem>? = null,
    /** Posts embedded in an article, by id. */
    val embedded: Map<String, Post> = emptyMap(),
    /** Drawings on top of the picture (content coordinates, see [Ann]). */
    val annotations: List<Ann> = emptyList(),
)

@Immutable
class CardEnv(
    val look: Look,
    val layout: Layout,
    val show: Show,
    val font: FontFamily,
    val images: ImageSource,
    /** Monospace family (terminal frame), when loaded. */
    val mono: FontFamily? = null,
) {
    fun copy(look: Look = this.look, layout: Layout = this.layout, show: Show = this.show) = CardEnv(look, layout, show, font, images, mono)

    val c: CardColors get() = look.colors
    val fs: Float get() = layout.fontSize
    /** 1em in dp. */
    val em: Dp get() = layout.fontSize.dp
    fun e(f: Float): Dp = (layout.fontSize * f).dp

    val body = TextStyle(
        fontFamily = font, fontSize = layout.fontSize.sp, lineHeight = 1.42.em, color = look.colors.text,
        lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
    )
    fun sized(f: Float, color: Color = look.colors.text, weight: FontWeight? = null, lh: Float = 1.35f) =
        body.copy(fontSize = (layout.fontSize * f).sp, color = color, fontWeight = weight, lineHeight = lh.em)
}

val LocalCard = staticCompositionLocalOf<CardEnv> { error("No CardEnv") }

/** The card's content (no backdrop, no outer padding): chain/thread, post, footer. */
@Composable
fun PostCardContent(doc: RenderDoc) {
    val env = LocalCard.current
    val cuts = LocalCuts.current
    Column(Modifier.fillMaxWidth().padding(start = env.e(1.2f), end = env.e(1.2f), top = env.e(1.15f), bottom = env.e(0.95f))) {
        val thread = doc.thread
        if (thread != null && thread.size > 1) {
            thread.forEachIndexed { i, item ->
                ChainEntry(item, connectAbove = i > 0, connectBelow = i < thread.lastIndex, doc = doc)
            }
            Footer(doc.post, Modifier.atomic(cuts))
            return@Column
        }
        doc.ancestors.forEachIndexed { i, item ->
            ChainEntry(item, connectAbove = i > 0, connectBelow = true, doc = doc)
        }
        MainPost(doc.post, doc, hasParent = doc.ancestors.isNotEmpty())
    }
}

@Composable
private fun MainPost(post: Post, doc: RenderDoc, hasParent: Boolean) {
    val env = LocalCard.current
    val cuts = LocalCuts.current
    post.repostedBy?.let { by ->
        // "<name> reposted", like X shows above a repost.
        Row(Modifier.atomic(cuts).padding(start = env.e(1.35f), bottom = env.e(0.45f)), verticalAlignment = Alignment.CenterVertically) {
            Icon(CardIcons.Repost, env.e(0.95f), env.c.secondary)
            Spacer(Modifier.width(env.e(0.4f)))
            BasicText("${cleanText(by.name)} reposted", style = env.sized(0.8f, env.c.secondary, FontWeight.Bold).copy(textDirection = directionOf(by.name)), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
    Row(Modifier.atomic(cuts), verticalAlignment = Alignment.CenterVertically) {
        Avatar(post.author.avatar, post.author.name, env.e(2.55f), square = post.author.verified == studio.xpost.model.VerifiedKind.Gold)
        Spacer(Modifier.width(env.e(0.65f)))
        Column(Modifier.weight(1f)) {
            NameLine(post, env.sized(0.9f, weight = FontWeight.Bold, lh = 1.3f))
            BasicText("@" + post.author.handle, style = env.sized(0.85f, env.c.secondary, lh = 1.3f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (env.show.xLogo) Icon(CardIcons.XLogo, env.e(1.3f), env.c.text, Modifier.align(Alignment.Top).padding(top = env.e(0.1f)))
    }
    val replyTo = post.replyingTo?.handle
    if (replyTo != null && !hasParent) {
        Spacer(Modifier.height(env.e(0.55f)))
        BasicText(
            AnnotatedString.Builder().apply {
                append("Replying to ")
                pushStyle(androidx.compose.ui.text.SpanStyle(color = env.c.accent)); append("@$replyTo"); pop()
            }.toAnnotatedString(),
            style = env.sized(0.82f, env.c.secondary), modifier = Modifier.atomic(cuts),
        )
    }
    PostBody(post, doc, level = 0)
    Footer(post, Modifier)
}

/** Text, media, poll, link card, quotes, note — shared by the main post and chain entries. */
@Composable
internal fun PostBody(post: Post, doc: RenderDoc, level: Int, textScale: Float = 1f) {
    val env = LocalCard.current
    val article = post.article
    if (post.segments.isNotEmpty()) {
        Spacer(Modifier.height(env.e(if (level == 0) 0.7f else 0.2f)))
        RichParagraphs(post.segments, env.body.copy(fontSize = (env.fs * textScale).sp))
    }
    if (post.truncated || post.possiblyTruncated) IncompleteNote(if (post.truncated) "Text is incomplete (only a shortened copy was available)" else "Text may be incomplete")
    if (article != null) ArticleView(article, doc)
    if (env.show.media && post.media.isNotEmpty()) {
        Spacer(Modifier.height(env.e(0.75f)))
        MediaGrid(post.media, compact = level > 0, sensitive = post.sensitive)
    }
    post.poll?.let { PollView(it) }
    if (env.show.media && post.card != null && post.media.isEmpty()) LinkCardView(post.card)
    if (env.show.quotes) QuoteSlot(post, level + 1, doc)
    post.communityNote?.let { CommunityNote(it) }
}

@Composable
internal fun RichParagraphs(segments: List<studio.xpost.model.Segment>, style: TextStyle, fallback: TextDirection? = null) {
    val env = LocalCard.current
    val paragraphs = remember(segments, env.c.accent) { toParagraphs(segments, env.c.accent, fallback) }
    val lineH = with(style) { (fontSize.value * 1.42f) }
    for (p in paragraphs) {
        if (p.blank) Spacer(Modifier.height((lineH * 0.6f).dp))
        else CardText(p.text, style.copy(textDirection = p.direction), Modifier.fillMaxWidth())
    }
}

/** BasicText that registers its lines with the split-export collector. */
@Composable
internal fun CardText(text: AnnotatedString, style: TextStyle, modifier: Modifier = Modifier, maxLines: Int = Int.MAX_VALUE) {
    val cuts = LocalCuts.current
    val holder = remember { arrayOfNulls<TextLayoutResult>(1) }
    BasicText(
        text, style = style, maxLines = maxLines, overflow = if (maxLines == Int.MAX_VALUE) TextOverflow.Clip else TextOverflow.Ellipsis,
        onTextLayout = { holder[0] = it },
        modifier = modifier.textLines(cuts) { holder[0] }.cullOffscreen(LocalCullHeight.current),
    )
}

@Composable
internal fun CardText(text: String, style: TextStyle, modifier: Modifier = Modifier) =
    CardText(AnnotatedString(text), style.copy(textDirection = directionOf(text)), modifier)

@Composable
internal fun IncompleteNote(text: String) {
    val env = LocalCard.current
    Spacer(Modifier.height(env.e(0.4f)))
    Row(Modifier.atomic(LocalCuts.current), verticalAlignment = Alignment.CenterVertically) {
        BasicText("⚠ $text", style = env.sized(0.75f, env.c.secondary).copy(fontStyle = FontStyle.Italic))
    }
}

@Composable
internal fun NameLine(post: Post, style: TextStyle, trailing: String? = null, trailingStyle: TextStyle? = null) {
    val env = LocalCard.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        BasicText(
            cleanText(post.author.name), style = style.copy(textDirection = directionOf(post.author.name)), maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
        if (env.show.verified) CardIcons.badge(post.author.verified)?.let {
            Spacer(Modifier.width((style.fontSize.value * 0.22f).dp))
            Icon(it, (style.fontSize.value * 1.1f).dp, null)
        }
        if (trailing != null && trailingStyle != null) {
            Spacer(Modifier.width((style.fontSize.value * 0.3f).dp))
            BasicText(trailing, style = trailingStyle, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        }
    }
}

@Composable
internal fun Avatar(url: String?, name: String, size: Dp, square: Boolean = false) {
    val env = LocalCard.current
    val bmp = url?.let { env.images.bitmap(it) }
    // Business (gold badge) accounts have rounded-square avatars on X.
    Box(Modifier.size(size).clip(if (square) RoundedCornerShape(size * 0.2f) else CircleShape).background(mix(env.c.surface.copy(alpha = 1f), env.c.secondary, 0.25f)), contentAlignment = Alignment.Center) {
        if (bmp != null) Image(BitmapPainter(bmp, filterQuality = FilterQuality.High), null, Modifier.size(size), contentScale = ContentScale.Crop)
        else BasicText(name.trim().take(1).uppercase(), style = env.sized(size.value / env.fs * 0.42f, env.c.text, FontWeight.Bold))
    }
}

/** A post in the reply chain or thread: avatar column with connector lines. */
@Composable
private fun ChainEntry(item: ThreadItem, connectAbove: Boolean, connectBelow: Boolean, doc: RenderDoc) {
    val env = LocalCard.current
    val cuts = LocalCuts.current
    val av = env.e(2.35f)
    val lineColor = env.c.divider
    val gap = env.e(0.3f)
    Row(
        Modifier.fillMaxWidth().drawBehind {
            val x = av.toPx() / 2
            val w = (env.fs * 0.11f).dp.toPx().coerceAtLeast(1f)
            if (connectAbove) drawLine(lineColor, Offset(x, 0f), Offset(x, gap.toPx() * 0.5f), w)
            if (connectBelow) drawLine(lineColor, Offset(x, gap.toPx() * 0.5f + av.toPx() + gap.toPx()), Offset(x, size.height), w)
        }.padding(top = gap * 0.5f),
    ) {
        Column(Modifier.width(av)) { Avatar(item.post?.author?.avatar, item.post?.author?.name ?: "?", av, square = item.post?.author?.verified == studio.xpost.model.VerifiedKind.Gold) }
        Spacer(Modifier.width(env.e(0.65f)))
        Column(Modifier.weight(1f).padding(bottom = env.e(if (connectBelow) 1.0f else 0.5f))) {
            val p = item.post
            if (p == null) {
                Spacer(Modifier.height(env.e(0.55f)))
                CardText(item.unavailableReason ?: "This post is unavailable.", env.sized(0.88f, env.c.secondary).copy(fontStyle = FontStyle.Italic))
            } else {
                val dates = LocalDates.current
                Box(Modifier.atomic(cuts)) {
                    NameLine(
                        p, env.sized(0.88f, weight = FontWeight.Bold, lh = 1.3f),
                        trailing = "@${p.author.handle}" + (if (env.show.date && p.createdAt != null) " · " + dates.short(p.createdAt) else ""),
                        trailingStyle = env.sized(0.85f, env.c.secondary, lh = 1.3f),
                    )
                }
                PostBody(p, doc, level = 1, textScale = 0.96f)
            }
        }
    }
}

@Composable
private fun Footer(post: Post, modifier: Modifier) {
    val env = LocalCard.current
    val s: Show = env.show
    val cuts = LocalCuts.current
    val dates = LocalDates.current
    val small = env.sized(0.8f, env.c.secondary)
    val date = if (s.date) post.createdAt?.let { dates.full(it) } else null
    val views = if (s.views) post.metrics.views else null
    if (date != null || views != null) {
        Spacer(Modifier.height(env.e(0.9f)))
        BasicText(
            AnnotatedString.Builder().apply {
                if (date != null) append(date)
                if (date != null && views != null) append(" · ")
                if (views != null) {
                    pushStyle(androidx.compose.ui.text.SpanStyle(color = env.c.text, fontWeight = FontWeight.Bold)); append(compact(views)); pop()
                    append(if (views == 1L) " View" else " Views")
                }
            }.toAnnotatedString(),
            style = small, modifier = modifier.atomic(cuts),
        )
    }
    if (s.anyMetric) {
        Spacer(Modifier.height(env.e(0.75f)))
        Box(Modifier.fillMaxWidth().height(1.dp).background(env.c.divider))
        Spacer(Modifier.height(env.e(0.7f)))
        Row(Modifier.fillMaxWidth().atomic(cuts), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            if (s.replies) Metric(CardIcons.Reply, post.metrics.replies)
            if (s.reposts) Metric(CardIcons.Repost, post.metrics.reposts)
            if (s.likes) Metric(CardIcons.Like, post.metrics.likes)
            if (s.bookmarks) Metric(CardIcons.Bookmark, post.metrics.bookmarks)
        }
    }
}

@Composable
private fun Metric(icon: ImageVector, value: Long?) {
    val env = LocalCard.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, env.e(1.15f), env.c.secondary)
        Spacer(Modifier.width(env.e(0.32f)))
        BasicText(value?.let(::compact) ?: "–", style = env.sized(0.8f, env.c.secondary))
    }
}

@Composable
internal fun Icon(v: ImageVector, size: Dp, tint: Color?, modifier: Modifier = Modifier) {
    Image(rememberVectorPainter(v), null, modifier.size(size), colorFilter = tint?.let { ColorFilter.tint(it) })
}

/** Provides [CardEnv] and renders the card content. */
@Composable
fun ProvideCard(env: CardEnv, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalCard provides env, content = content)
}

internal fun Modifier.cardBorder(env: CardEnv, radius: Dp): Modifier =
    border(1.dp, env.c.divider, RoundedCornerShape(radius))

internal fun Modifier.maxW(d: Dp) = widthIn(max = d)
