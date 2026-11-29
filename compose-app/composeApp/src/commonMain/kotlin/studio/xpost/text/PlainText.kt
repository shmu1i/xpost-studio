package studio.xpost.text

import studio.xpost.model.Segment
import studio.xpost.model.SegmentKind

private val ENTITY = Regex("""(https?://\S+|\b[a-z0-9-]+\.(?:com|net|org|io|dev|app|co|me|ly|gg|tv|il)(?:/\S*)?)|(@[A-Za-z0-9_]{1,15})|(#[\p{L}\p{N}_]+)|(\$[A-Za-z]{1,6}\b)""", RegexOption.IGNORE_CASE)

/** Segments for text typed by the user: links, @mentions, #hashtags and $cashtags get the accent color like on X. */
fun segmentsOf(text: String): List<Segment> {
    val out = ArrayList<Segment>()
    var last = 0
    for (m in ENTITY.findAll(text)) {
        if (m.range.first > last) out += Segment(SegmentKind.Text, text.substring(last, m.range.first))
        val t = m.value.trimEnd('.', ',', ')', '!', '?', ':', ';')
        val kind = when {
            m.groups[1] != null -> SegmentKind.Url
            m.groups[2] != null -> SegmentKind.Mention
            m.groups[3] != null -> SegmentKind.Hashtag
            else -> SegmentKind.Cashtag
        }
        out += Segment(kind, t)
        last = m.range.first + t.length
    }
    if (last < text.length) out += Segment(SegmentKind.Text, text.substring(last))
    return out
}

/** Parses counts like "1234", "1,234", "12.5K", "3M"; null for blank, -1 for invalid. */
fun parseCount(s: String): Long? {
    val t = s.trim().replace(",", "").replace(" ", "")
    if (t.isEmpty()) return null
    val mult = when (t.last().uppercaseChar()) { 'K' -> 1_000.0; 'M' -> 1_000_000.0; 'B' -> 1_000_000_000.0; else -> 1.0 }
    val num = (if (mult != 1.0) t.dropLast(1) else t).toDoubleOrNull() ?: return -1
    if (num < 0) return -1
    return (num * mult).toLong()
}
