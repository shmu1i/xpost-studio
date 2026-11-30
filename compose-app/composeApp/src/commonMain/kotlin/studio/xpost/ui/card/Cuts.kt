package studio.xpost.ui.card

import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.invalidateDraw
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.requireLayoutCoordinates
import androidx.compose.ui.platform.InspectorInfo
import androidx.compose.ui.text.TextLayoutResult

/**
 * Collects vertical spans that must not be cut (text lines, images, headers...) while the card
 * is laid out for a split export. Coordinates are px relative to the card's top edge.
 */
class CutCollector {
    private val spans = mutableMapOf<Any, List<Pair<Float, Float>>>()
    var cardTop: Float = 0f
    var cardHeight: Float = 0f

    /**
     * Also record where every text line and annotation lands (root px), for the export's ink check:
     * see [lineRects]. Off for the cut collection of a split plan.
     */
    var collectLines: Boolean = false
    private val lines = mutableMapOf<Any, List<Rect>>()
    private val masks = mutableMapOf<Any, List<Rect>>()

    fun put(key: Any, list: List<Pair<Float, Float>>) { spans[key] = list }
    fun putLines(key: Any, list: List<Rect>) { lines[key] = list }
    fun putMasks(key: Any, list: List<Rect>) { masks[key] = list }

    /**
     * Text lines (root px, as last positioned) that must show ink in the picture: lines covered by an
     * annotation (a blur, an arrow, a sticker...) are left out, since they may legitimately be hidden.
     */
    fun lineRects(): List<Rect> {
        val m = masks.values.flatten()
        return lines.values.flatten().filter { l -> m.none { it.overlaps(l) } }
    }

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

/** Reports every line of a laid-out text as indivisible (and, with [CutCollector.collectLines], where its ink must be). */
fun Modifier.textLines(c: CutCollector?, layout: () -> TextLayoutResult?): Modifier = if (c == null) this else onGloballyPositioned { coords ->
    val r = layout() ?: return@onGloballyPositioned
    val top = coords.positionInRoot().y
    c.put(coords.keyOf(), (0 until r.lineCount).map { top + r.getLineTop(it) to top + r.getLineBottom(it) })
    if (c.collectLines) {
        val root = coords.findRootCoordinates()
        // Visible part of the text (clipping parents such as a split page's slice cut lines off).
        val shown = root.localBoundingBoxOf(coords, clipBounds = true)
        val out = ArrayList<Rect>(r.lineCount)
        for (i in 0 until r.lineCount) {
            // Lines without a visible character (only spaces) have no ink to look for.
            if (r.getLineEnd(i, visibleEnd = true) <= r.getLineStart(i)) continue
            val box = mapBox(root, coords, Rect(r.getLineLeft(i), r.getLineTop(i), r.getLineRight(i), r.getLineBottom(i)))
            val vis = box.intersect(shown)
            if (box.width < 1f || vis.height < box.height * 0.9f || vis.width < 1f) continue
            out += vis
        }
        c.putLines(coords.keyOf(), out)
    }
}

/** Reports areas (local px of the annotated content) that annotations draw over. */
fun Modifier.annotationMasks(c: CutCollector?, rects: () -> List<Rect>): Modifier = if (c == null || !c.collectLines) this else onGloballyPositioned { coords ->
    val root = coords.findRootCoordinates()
    c.putMasks(coords.keyOf(), rects().map { mapBox(root, coords, it) })
}

/** Bounding box in [root] of [r] (local to [coords]); follows rotation, zoom and tilt. */
private fun mapBox(root: LayoutCoordinates, coords: LayoutCoordinates, r: Rect): Rect {
    val ps = listOf(Offset(r.left, r.top), Offset(r.right, r.top), Offset(r.left, r.bottom), Offset(r.right, r.bottom)).map { root.localPositionOf(coords, it) }
    return Rect(ps.minOf { it.x }, ps.minOf { it.y }, ps.maxOf { it.x }, ps.maxOf { it.y })
}

private fun LayoutCoordinates.keyOf(): Any = this

/**
 * The strip being drawn when an export renders the picture in horizontal strips (null on screen).
 * [top] is the strip's offset in the picture: content is placed [top] px up for each strip.
 */
class StripWindow(val height: Int) {
    val top = mutableIntStateOf(0)
}

val LocalStrip = androidx.compose.runtime.staticCompositionLocalOf<StripWindow?> { null }

/**
 * Long content skips drawing nodes that are entirely outside the current strip (Compose itself
 * draws every node, and a 50k px article would otherwise be re-drawn for every strip).
 *
 * The test uses the node's layout position in the scene, never the canvas matrix: a node inside a
 * graphics layer (the card's rounded clip) is recorded into the layer's own picture, where the
 * canvas matrix is relative to the layer, and the layer is re-played for later strips without
 * being drawn again. Reading [StripWindow.top] here makes every new strip invalidate the draw (and
 * the layer around it), so the decision is made again for each strip.
 */
fun Modifier.cullOffscreen(strip: StripWindow?): Modifier = if (strip == null) this else this then CullElement(strip)

private class CullElement(val strip: StripWindow) : ModifierNodeElement<CullNode>() {
    override fun create() = CullNode(strip)
    override fun update(node: CullNode) { node.strip = strip; node.invalidateDraw() }
    override fun equals(other: Any?) = other is CullElement && other.strip === strip
    override fun hashCode() = strip.hashCode()
    override fun InspectorInfo.inspectableProperties() { name = "cullOffscreen" }
}

/**
 * Test hook (e2e command "fault:cull"): cull the way this used to (canvas matrix, without reading the
 * strip), which leaves text blank in long exports, to prove the export's ink check and safe re-render.
 */
var cullFaultForTests = false

private class CullNode(var strip: StripWindow) : Modifier.Node(), DrawModifierNode {
    override fun ContentDrawScope.draw() {
        if (cullFaultForTests) {
            val m = drawContext.canvas.nativeCanvas.localToDeviceAsMatrix33.mat
            if (m[5] + size.height * m[4] >= -2f && m[5] <= strip.height + 2f) drawContent()
            return
        }
        strip.top.intValue // observed: the next strip re-runs this
        val c = requireLayoutCoordinates()
        val b = c.findRootCoordinates().localBoundingBoxOf(c, clipBounds = false)
        // Generous margin: glyph overhang, antialiasing, shadows just outside the bounds.
        val m = 64f
        if (b.bottom >= -m && b.top <= strip.height + m) drawContent()
    }
}
