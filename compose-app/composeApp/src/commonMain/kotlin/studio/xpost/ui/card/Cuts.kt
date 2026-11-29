package studio.xpost.ui.card

import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.text.TextLayoutResult

/**
 * Collects vertical spans that must not be cut (text lines, images, headers...) while the card
 * is laid out for a split export. Coordinates are px relative to the card's top edge.
 */
class CutCollector {
    private val spans = mutableMapOf<Any, List<Pair<Float, Float>>>()
    var cardTop: Float = 0f
    var cardHeight: Float = 0f

    fun put(key: Any, list: List<Pair<Float, Float>>) { spans[key] = list }

    /** Merged forbidden intervals, sorted. */
    fun forbidden(): List<Pair<Float, Float>> {
        val all = spans.values.flatten().map { (a, b) -> (a - cardTop) to (b - cardTop) }.sortedBy { it.first }
        val out = ArrayList<Pair<Float, Float>>()
        for (s in all) {
            val last = out.lastOrNull()
            if (last != null && s.first <= last.second) out[out.lastIndex] = last.first to maxOf(last.second, s.second)
            else out += s
        }
        return out
    }
}

val LocalCuts = compositionLocalOf<CutCollector?> { null }

/** Marks this element as indivisible for split export. */
fun Modifier.atomic(c: CutCollector?): Modifier = if (c == null) this else onGloballyPositioned { coords ->
    val top = coords.positionInRoot().y
    c.put(coords.keyOf(), listOf(top to top + coords.size.height))
}

/** Reports every line of a laid-out text as indivisible. */
fun Modifier.textLines(c: CutCollector?, layout: () -> TextLayoutResult?): Modifier = if (c == null) this else onGloballyPositioned { coords ->
    val r = layout() ?: return@onGloballyPositioned
    val top = coords.positionInRoot().y
    c.put(coords.keyOf(), (0 until r.lineCount).map { top + r.getLineTop(it) to top + r.getLineBottom(it) })
}

private fun LayoutCoordinates.keyOf(): Any = this
