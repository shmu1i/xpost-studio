package studio.xpost.ui.card

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import studio.xpost.model.Article
import studio.xpost.model.ArticleBlockType as T
import studio.xpost.model.ArticleMedia
import studio.xpost.model.Segment
import studio.xpost.model.SegmentKind
import studio.xpost.style.mix
import studio.xpost.text.directionOf

/** List markers: ordered items are numbered client-side per depth; any other block resets the counters. */
internal fun articleNumbers(article: Article): IntArray {
    val out = IntArray(article.blocks.size)
    val counters = IntArray(8)
    for ((i, b) in article.blocks.withIndex()) {
        val d = b.depth.coerceIn(0, 7)
        when (b.type) {
            T.OrderedListItem -> { counters[d]++; for (k in d + 1 until 8) counters[k] = 0; out[i] = counters[d] }
            T.UnorderedListItem -> for (k in d + 1 until 8) counters[k] = 0
            else -> counters.fill(0)
        }
    }
    return out
}

@Composable
internal fun ArticleView(article: Article, doc: RenderDoc) {
    val env = LocalCard.current
    val cuts = LocalCuts.current
    val numbers = articleNumbers(article)
    val dir = directionOf(article.title + " " + article.blocks.firstOrNull { it.text.isNotBlank() }?.text.orEmpty())
    article.coverImage?.let {
        Spacer(Modifier.height(env.e(0.8f)))
        ArticleImage(it)
    }
    Spacer(Modifier.height(env.e(0.85f)))
    CardText(article.title, env.sized(1.45f, weight = FontWeight.Bold, lh = 1.22f))
    if (article.truncated) {
        if (article.previewText.isNotBlank()) {
            Spacer(Modifier.height(env.e(0.5f)))
            CardText(article.previewText, env.body)
        }
        IncompleteNote("Only the article preview was available; the full text could not be loaded")
        return
    }
    for ((i, b) in article.blocks.withIndex()) {
        when (b.type) {
            T.Heading1, T.Heading2, T.Heading3 -> {
                val f = when (b.type) { T.Heading1 -> 1.32f; T.Heading2 -> 1.18f; else -> 1.06f }
                Spacer(Modifier.height(env.e(0.9f)))
                RichParagraphs(b.segments.ifEmpty { listOf(Segment(SegmentKind.Text, b.text)) }, env.body.copy(fontSize = (env.fs * f).sp, fontWeight = FontWeight.Bold, lineHeight = 1.25.em), dir)
            }
            T.Paragraph -> {
                Spacer(Modifier.height(env.e(0.6f)))
                if (b.segments.isEmpty() && b.text.isBlank()) Spacer(Modifier.height(env.e(0.4f)))
                else RichParagraphs(b.segments.ifEmpty { listOf(Segment(SegmentKind.Text, b.text)) }, env.body, dir)
            }
            T.Blockquote -> {
                Spacer(Modifier.height(env.e(0.6f)))
                val rail = env.c.accent.copy(alpha = 0.6f)
                Box(Modifier.fillMaxWidth().drawBehind {
                    drawRoundRect(rail, size = size.copy(width = (env.fs * 0.18f).dp.toPx()), cornerRadius = CornerRadius(2.dp.toPx()))
                }.padding(start = env.e(0.9f))) {
                    RichParagraphs(b.segments.ifEmpty { listOf(Segment(SegmentKind.Text, b.text)) }, env.body.copy(fontStyle = FontStyle.Italic, color = mix(env.c.text, env.c.secondary, 0.35f)), dir)
                }
            }
            T.UnorderedListItem, T.OrderedListItem -> {
                Spacer(Modifier.height(env.e(0.3f)))
                val marker = if (b.type == T.OrderedListItem) "${numbers[i]}." else if (b.depth % 2 == 0) "•" else "◦"
                Row(Modifier.padding(start = env.e(0.4f + 1.2f * b.depth.coerceAtMost(4)))) {
                    BasicText(marker, style = env.body.copy(textDirection = dir), modifier = Modifier.width(env.e(1.5f)))
                    Column(Modifier.weight(1f)) { RichParagraphs(b.segments.ifEmpty { listOf(Segment(SegmentKind.Text, b.text)) }, env.body, dir) }
                }
            }
            T.CodeBlock -> {
                Spacer(Modifier.height(env.e(0.6f)))
                Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(env.e(0.5f))).background(env.c.divider.copy(alpha = 0.6f)).padding(env.e(0.7f))) {
                    CardText(b.text, env.sized(0.85f, lh = 1.45f).copy(textDirection = TextDirection.Ltr))
                }
            }
            T.Media -> for (m in b.media) {
                Spacer(Modifier.height(env.e(0.8f)))
                ArticleImage(m)
                b.caption?.takeIf { it.isNotBlank() }?.let {
                    Spacer(Modifier.height(env.e(0.3f)))
                    CardText(it, env.sized(0.78f, env.c.secondary))
                }
            }
            T.Post -> b.postId?.let { EmbeddedPost(doc.embedded[it], it) }
            T.Divider -> {
                Spacer(Modifier.height(env.e(1f)))
                Box(Modifier.fillMaxWidth().height(1.dp).background(env.c.divider).atomic(cuts))
                Spacer(Modifier.height(env.e(0.4f)))
            }
        }
    }
}

@Composable
private fun ArticleImage(m: ArticleMedia) {
    val env = LocalCard.current
    val ratio = m.asMedia().ratio.coerceIn(0.6f, 3.5f)
    val bmp = env.images.bitmap(mediaUrl(m.url))
    val r = env.e(0.7f)
    Box(Modifier.fillMaxWidth().aspectRatio(ratio).cullOffscreen(LocalCullHeight.current).clip(RoundedCornerShape(r)).background(mix(env.c.surface.copy(alpha = 1f), env.c.secondary, 0.15f)).atomic(LocalCuts.current)) {
        if (bmp != null) Image(BitmapPainter(bmp, filterQuality = FilterQuality.High), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    }
}
