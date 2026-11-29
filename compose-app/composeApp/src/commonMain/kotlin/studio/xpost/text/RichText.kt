package studio.xpost.text

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.withStyle
import studio.xpost.model.Segment
import studio.xpost.model.SegmentKind

/** One rendered line of the post body: its own text and its own base direction. */
data class Paragraph(val text: AnnotatedString, val direction: TextDirection, val blank: Boolean)

private const val FSI = '⁨' // First Strong Isolate
private const val PDI = '⁩' // Pop Directional Isolate

private fun isRtl(cp: Int) = cp in 0x0590..0x08FF || cp in 0xFB1D..0xFDFF || cp in 0xFE70..0xFEFF
private fun isLetter(cp: Int): Boolean =
    if (cp < 0x10000) cp.toChar().isLetter() else false // astral letters are rare in posts; treat as neutral

/** Direction of the first strong character, or null when there is none. */
fun firstStrong(s: String): TextDirection? {
    var i = 0
    while (i < s.length) {
        val cp = codePointAt(s, i)
        if (isRtl(cp)) return TextDirection.Rtl
        if (isLetter(cp)) return TextDirection.Ltr
        i += if (cp >= 0x10000) 2 else 1
    }
    return null
}

internal fun codePointAt(s: String, i: Int): Int {
    val c = s[i]
    if (c.isHighSurrogate() && i + 1 < s.length && s[i + 1].isLowSurrogate()) {
        return ((c.code - 0xD800) shl 10) + (s[i + 1].code - 0xDC00) + 0x10000
    }
    return c.code
}

private class Piece(val seg: Segment, val text: String)

/**
 * Split segments into paragraphs on "\n" so each one gets its own direction, like
 * `dir="auto"` per line in the DOM renderer. Direction comes from plain text only:
 * mentions / hashtags / links are Latin and would otherwise flip a Hebrew line that
 * starts with "@user" to LTR. Entity-only lines inherit the post's direction.
 * Entities are wrapped in FSI…PDI so "@jack" stays "@jack" inside RTL text.
 */
fun toParagraphs(segments: List<Segment>, accent: Color, fallback: TextDirection? = null): List<Paragraph> {
    val paras = mutableListOf(mutableListOf<Piece>())
    for (seg in segments) {
        cleanText(seg.text).split('\n').forEachIndexed { i, part ->
            if (i > 0) paras.add(mutableListOf())
            if (part.isNotEmpty()) paras.last().add(Piece(seg, part))
        }
    }
    val plain = segments.filter { it.kind == SegmentKind.Text }.joinToString("") { it.text }
    val base = firstStrong(plain) ?: firstStrong(segments.joinToString("") { it.text }) ?: fallback ?: TextDirection.Ltr
    return paras.map { pieces ->
        val dir = firstStrong(pieces.filter { it.seg.kind == SegmentKind.Text }.joinToString("") { it.text }) ?: base
        val text = buildAnnotatedString {
            for (p in pieces) {
                val style = SpanStyle(
                    fontWeight = if (p.seg.bold) FontWeight.Bold else null,
                    fontStyle = if (p.seg.italic) FontStyle.Italic else null,
                    color = if (p.seg.kind == SegmentKind.Text) Color.Unspecified else accent,
                    textDecoration = if (p.seg.strikethrough) TextDecoration.LineThrough else null,
                )
                withStyle(style) {
                    if (p.seg.kind == SegmentKind.Text) append(p.text) else { append(FSI); append(p.text); append(PDI) }
                }
            }
        }
        Paragraph(text, dir, pieces.isEmpty())
    }
}

/** All code points in a string (used to decide which emoji font chunks to fetch). */
fun codePoints(s: String): Sequence<Int> = sequence {
    var i = 0
    while (i < s.length) {
        val cp = codePointAt(s, i)
        yield(cp)
        i += if (cp >= 0x10000) 2 else 1
    }
}

/** Base direction of a plain string (first strong character), defaulting to LTR. */
fun directionOf(s: String, fallback: TextDirection = TextDirection.Ltr): TextDirection = firstStrong(s) ?: fallback

/** Drops control characters that fonts draw as boxes (keeps newlines and tabs, and bidi/joiner marks). */
fun cleanText(s: String): String =
    if (s.none { (it < ' ' && it != '\n' && it != '\t') || it in '\u007F'..'\u009F' }) s
    else s.filter { !((it < ' ' && it != '\n' && it != '\t') || it in '\u007F'..'\u009F') }
