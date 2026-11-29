package studio.xpost.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import studio.xpost.platform.rememberHtmlInput
import studio.xpost.platform.report
import studio.xpost.platform.vibrate
import studio.xpost.ui.card.ANN_COLORS
import studio.xpost.ui.card.Ann
import studio.xpost.ui.card.AnnKind
import studio.xpost.ui.card.FrameGeom
import studio.xpost.ui.card.PostFrame
import studio.xpost.ui.card.annMeasurer
import studio.xpost.ui.card.hit
import studio.xpost.ui.card.hitArea
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

enum class Tool(val label: String, val icon: ImageVector, val kind: AnnKind?) {
    Select("Select", AppIcons.Hand, null),
    Pen("Pen", AppIcons.Pen, AnnKind.Pen),
    Highlighter("Highlight", AppIcons.Marker, AnnKind.Highlighter),
    Arrow("Arrow", AppIcons.ArrowTool, AnnKind.Arrow),
    Rect("Box", AppIcons.Box, AnnKind.Rect),
    Ellipse("Circle", AppIcons.Oval, AnnKind.Ellipse),
    Text("Text", AppIcons.TextTool, AnnKind.Text),
    Step("Steps", AppIcons.Steps, AnnKind.Step),
    Blur("Blur", AppIcons.BlurTool, AnnKind.Blur),
    Sticker("Sticker", AppIcons.Sticker, AnnKind.Sticker),
    Eraser("Eraser", AppIcons.Eraser, null),
}

private val STICKERS = listOf("👍", "🔥", "😂", "❤️", "👀", "💯", "🎉", "🤔", "😮", "👏", "⭐", "✅", "❌", "⚠️", "👉", "🙏")
private val WIDTHS = listOf(3f, 5f, 9f)

/** Drawing state with undo/redo. Every change is saved to the app right away (nothing to lose on close). */
private class DrawState(val app: AppState) {
    var anns by mutableStateOf(app.annotations)
    val undo = mutableStateListOf<List<Ann>>()
    val redo = mutableStateListOf<List<Ann>>()
    var tool by mutableStateOf(Tool.Pen)
    var color by mutableStateOf(ANN_COLORS[0])
    var widthIdx by mutableIntStateOf(1)
    var sticker by mutableStateOf(STICKERS[0])
    var selected by mutableStateOf<Int?>(null)
    var editingText by mutableStateOf<Int?>(null)
    /** The shape being drawn right now (not in [anns] yet). */
    var live by mutableStateOf<Ann?>(null)
    private var nextId = (app.annotations.maxOfOrNull { it.id } ?: 0) + 1

    fun id() = nextId++

    fun commit(list: List<Ann>, before: List<Ann> = anns) {
        if (list == before) return
        undo.add(before); redo.clear()
        anns = list
        app.setAnnotations(list)
        report("annCount", list.size.toString())
    }

    /** Replaces without a new undo step (live edits inside one gesture or while typing). */
    fun replace(list: List<Ann>) { anns = list; app.setAnnotations(list) }

    fun undo() { if (undo.isEmpty()) return; redo.add(anns); anns = undo.removeAt(undo.lastIndex); selected = null; app.setAnnotations(anns) }
    fun redo() { if (redo.isEmpty()) return; undo.add(anns); anns = redo.removeAt(redo.lastIndex); selected = null; app.setAnnotations(anns) }
    fun update(id: Int, f: (Ann) -> Ann) = anns.map { if (it.id == id) f(it) else it }
}

/** Test hook: Playwright drives tool choices through window.__xpsCmd = "drawTool:<Tool>". */
private var drawHook: ((String) -> Unit)? = null
fun drawCommand(arg: String) { drawHook?.invoke(arg) }

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun DrawScreen(app: AppState) {
    val doc0 = app.doc() ?: run { app.drawing = false; return }
    val cs = MaterialTheme.colorScheme
    val st = remember { DrawState(app) }
    val scope = rememberCoroutineScope()
    DisposableEffect(Unit) {
        drawHook = { a -> runCatching { st.tool = Tool.valueOf(a); st.selected = null } }
        report("drawing", "on")
        onDispose { drawHook = null; report("drawing", "off") }
    }
    val env0 = app.env(doc0)
    // Drawing happens on the straight picture; zoom / rotation / tilt are applied afterwards.
    val env = env0.copy(layout = env0.layout.flat())
    val doc = doc0.copy(annotations = st.anns + listOfNotNull(st.live))
    val density = LocalDensity.current.density
    val tm = rememberTextMeasurer()
    val measure = remember(env.font, density) { annMeasurer(tm, env.font, density) }
    val geom = remember { FrameGeom() }
    val scale = remember { FloatArray(1) { 1f } }

    Box(Modifier.fillMaxSize().background(cs.surfaceContainerLowest).clickable(enabled = false) {}) {
        Column(Modifier.fillMaxSize()) {
            // Top bar.
            Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { app.drawing = false }) { Icon(AppIcons.Back, "Close drawing") }
                Text("Draw", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                IconButton(onClick = { vibrate(6); st.undo() }, enabled = st.undo.isNotEmpty()) { Icon(AppIcons.Undo, "Undo") }
                IconButton(onClick = { vibrate(6); st.redo() }, enabled = st.redo.isNotEmpty()) { Icon(AppIcons.Redo, "Redo") }
                Button(onClick = { vibrate(10); app.drawing = false }, shapes = ButtonDefaults.shapes(), modifier = Modifier.padding(end = 8.dp)) { Text("Done") }
            }
            // Canvas.
            BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
                val maxW = constraints.maxWidth.toFloat()
                val maxH = constraints.maxHeight.toFloat()
                val scroll = rememberScrollState()
                Column(Modifier.fillMaxSize().verticalScroll(scroll).padding(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Layout(
                        content = { PostFrame(doc, env, guides = true, geom = geom) },
                        modifier = Modifier.semantics { contentDescription = "Drawing canvas" }.pointerInput(st.tool, density) {
                            awaitEachGesture {
                                val down = awaitFirstDown()
                                fun toContent(p: Offset): Offset {
                                    val s = scale[0]
                                    return Offset((p.x / s - geom.contentX) / density, (p.y / s - geom.contentY) / density)
                                }
                                val start = toContent(down.position)
                                val before = st.anns
                                val tool = st.tool
                                val tol = 10f / scale[0]
                                when (tool) {
                                    Tool.Select -> {
                                        val sel = st.selected?.let { id -> st.anns.firstOrNull { it.id == id } }
                                        val handle = sel?.bounds(measure)?.let { b -> hypot(start.x - b.right, start.y - b.bottom) < 18f / scale[0] }
                                        val target = if (handle == true) sel else st.anns.lastOrNull { it.hitArea(start.x, start.y, tol, measure) }
                                        if (target == null) { st.selected = null; return@awaitEachGesture } // not consumed: lets the page scroll
                                        st.selected = target.id
                                        down.consume()
                                        val b0 = target.bounds(measure)
                                        var last = start
                                        while (true) {
                                            val ev = awaitPointerEvent()
                                            val ch = ev.changes.firstOrNull { it.id == down.id } ?: break
                                            if (!ch.pressed) break
                                            val p = toContent(ch.position)
                                            if (handle == true) {
                                                val sx = max(0.1f, (p.x - b0.left) / max(1f, b0.width)); val sy = max(0.1f, (p.y - b0.top) / max(1f, b0.height))
                                                st.replace(before.map { if (it.id == target.id) target.scaled(b0.left, b0.top, sx, sy) else it })
                                            } else {
                                                st.replace(st.update(target.id) { it.moved(p.x - last.x, p.y - last.y) })
                                                last = p
                                            }
                                            ch.consume()
                                        }
                                        st.commit(st.anns, before)
                                    }
                                    Tool.Eraser -> {
                                        down.consume()
                                        var cur = st.anns.filterNot { it.hit(start.x, start.y, tol, measure) }
                                        st.replace(cur)
                                        while (true) {
                                            val ev = awaitPointerEvent()
                                            val ch = ev.changes.firstOrNull { it.id == down.id } ?: break
                                            if (!ch.pressed) break
                                            val p = toContent(ch.position)
                                            cur = cur.filterNot { it.hit(p.x, p.y, tol, measure) }
                                            st.replace(cur)
                                            ch.consume()
                                        }
                                        st.commit(cur, before)
                                    }
                                    Tool.Text, Tool.Step, Tool.Sticker -> {
                                        down.consume()
                                        var moved = false
                                        while (true) {
                                            val ev = awaitPointerEvent()
                                            val ch = ev.changes.firstOrNull { it.id == down.id } ?: break
                                            if (abs(ch.positionChange().x) + abs(ch.positionChange().y) > 0f) moved = true
                                            if (!ch.pressed) break
                                        }
                                        val existing = st.anns.lastOrNull { it.kind == tool.kind && it.hitArea(start.x, start.y, tol, measure) }
                                        if (tool == Tool.Text && existing != null) { st.selected = existing.id; st.editingText = existing.id; return@awaitEachGesture }
                                        if (moved && tool != Tool.Text) return@awaitEachGesture
                                        val a = when (tool) {
                                            Tool.Text -> Ann(st.id(), AnnKind.Text, listOf(start.x, start.y - 12f), st.color, 22f + st.widthIdx * 6f, "")
                                            Tool.Step -> Ann(st.id(), AnnKind.Step, listOf(start.x, start.y), st.color, 13f + st.widthIdx * 3f, "${st.anns.count { it.kind == AnnKind.Step } + 1}")
                                            else -> Ann(st.id(), AnnKind.Sticker, listOf(start.x, start.y), st.color, 30f + st.widthIdx * 12f, st.sticker)
                                        }
                                        if (tool == Tool.Sticker) scope.launch { app.session.ensureGlyphs(st.sticker) }
                                        st.commit(st.anns + a)
                                        st.selected = a.id
                                        if (tool == Tool.Text) st.editingText = a.id
                                    }
                                    else -> {
                                        // Strokes and shapes.
                                        down.consume()
                                        val kind = tool.kind!!
                                        val w = if (kind == AnnKind.Highlighter) WIDTHS[st.widthIdx] * 3.2f else WIDTHS[st.widthIdx]
                                        var a = Ann(st.id(), kind, listOf(start.x, start.y) + if (kind == AnnKind.Pen || kind == AnnKind.Highlighter) emptyList() else listOf(start.x, start.y), st.color, w)
                                        st.live = a
                                        while (true) {
                                            val ev = awaitPointerEvent()
                                            val ch = ev.changes.firstOrNull { it.id == down.id } ?: break
                                            if (!ch.pressed) break
                                            val p = toContent(ch.position)
                                            a = if (kind == AnnKind.Pen || kind == AnnKind.Highlighter) {
                                                val lx = a.pts[a.pts.size - 2]; val ly = a.pts[a.pts.size - 1]
                                                if (hypot(p.x - lx, p.y - ly) * scale[0] * density < 2.5f) a else a.copy(pts = a.pts + listOf(p.x, p.y))
                                            } else a.copy(pts = listOf(a.pts[0], a.pts[1], p.x, p.y))
                                            st.live = a
                                            ch.consume()
                                        }
                                        st.live = null
                                        val big = when (kind) {
                                            AnnKind.Pen, AnnKind.Highlighter -> true
                                            else -> hypot(a.pts[2] - a.pts[0], a.pts[3] - a.pts[1]) > 6f
                                        }
                                        if (big) { st.commit(st.anns + a); st.selected = null }
                                    }
                                }
                            }
                        }.drawWithContent {
                            drawContent()
                            // Selection box with a resize handle (bottom-right).
                            val sel = st.selected?.let { id -> st.anns.firstOrNull { it.id == id } } ?: return@drawWithContent
                            val s = scale[0]
                            val b = sel.bounds(measure)
                            val l = (geom.contentX + b.left * density) * s; val t = (geom.contentY + b.top * density) * s
                            val r = (geom.contentX + b.right * density) * s; val btm = (geom.contentY + b.bottom * density) * s
                            drawRect(Color(0xFF3E63DD), Offset(l - 4, t - 4), androidx.compose.ui.geometry.Size(r - l + 8, btm - t + 8), style = Stroke(1.5f * density, pathEffect = PathEffect.dashPathEffect(floatArrayOf(5f * density, 4f * density))))
                            drawCircle(Color.White, 7f * density, Offset(r + 4, btm + 4))
                            drawCircle(Color(0xFF3E63DD), 7f * density, Offset(r + 4, btm + 4), style = Stroke(2f * density))
                        },
                    ) { m, c ->
                        val p = m[0].measure(Constraints())
                        val availW = maxW - 24 * density
                        val availH = maxH - 24 * density
                        // Fit the width; also fit the height unless the picture is very tall (then it scrolls).
                        var s = min(1.6f, availW / p.width)
                        if (p.height * s > availH && p.height * (availW / p.width) < availH * 1.8f) s = availH / p.height
                        scale[0] = s
                        layout((p.width * s).roundToInt(), (p.height * s).roundToInt()) {
                            p.placeWithLayer(0, 0) { scaleX = s; scaleY = s; transformOrigin = TransformOrigin(0f, 0f) }
                        }
                    }
                }
            }
            // Tools.
            Surface(color = cs.surfaceContainerLow, shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)) {
                Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(vertical = 10.dp)) {
                    val editing = st.editingText?.let { id -> st.anns.firstOrNull { it.id == id } }
                    if (editing != null) TextEntry(app, st, editing)
                    else if (st.selected != null) SelectionBar(st)
                    else OptionsBar(st)
                    Spacer(Modifier.height(8.dp))
                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        for (t in Tool.entries) ToolButton(t, st.tool == t) { vibrate(6); st.tool = t; st.selected = null; st.editingText = null }
                    }
                }
            }
        }
    }
}

@Composable
private fun ToolButton(t: Tool, selected: Boolean, onClick: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    Column(
        Modifier.width(60.dp).clip(RoundedCornerShape(16.dp)).background(if (selected) cs.secondaryContainer else Color.Transparent)
            .clickable(onClick = onClick).padding(vertical = 6.dp).semantics { contentDescription = "Tool ${t.label}" + if (selected) " (selected)" else "" },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(t.icon, null, tint = if (selected) cs.onSecondaryContainer else cs.onSurfaceVariant, modifier = Modifier.size(24.dp))
        Spacer(Modifier.height(2.dp))
        Text(t.label, style = MaterialTheme.typography.labelSmall, color = if (selected) cs.onSecondaryContainer else cs.onSurfaceVariant, maxLines = 1)
    }
}

@Composable
private fun OptionsBar(st: DrawState) {
    val cs = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        when (st.tool) {
            Tool.Sticker -> for (e in STICKERS) Box(
                Modifier.size(40.dp).clip(CircleShape).background(if (st.sticker == e) cs.secondaryContainer else Color.Transparent).clickable { st.sticker = e },
                contentAlignment = Alignment.Center,
            ) { Text(e, style = MaterialTheme.typography.titleLarge) }
            Tool.Select -> Text("Tap a drawing to move it; drag the round handle to resize. Drag empty space to scroll.", style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
            Tool.Eraser -> Text("Rub over a drawing to remove it.", style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
            Tool.Blur -> Text("Drag over names, faces or numbers. The saved picture is really blurred there.", style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
            else -> {
                for (c in ANN_COLORS) Box(
                    Modifier.size(32.dp).clip(CircleShape).background(Color(c.toInt()))
                        .border(if (st.color == c) 3.dp else 1.dp, if (st.color == c) cs.primary else cs.outlineVariant, CircleShape)
                        .clickable { st.color = c }.semantics { contentDescription = "Color ${ANN_COLORS.indexOf(c) + 1}" },
                )
                Spacer(Modifier.width(6.dp))
                for ((i, w) in WIDTHS.withIndex()) Box(
                    Modifier.size(36.dp).clip(CircleShape).background(if (st.widthIdx == i) cs.secondaryContainer else Color.Transparent).clickable { st.widthIdx = i },
                    contentAlignment = Alignment.Center,
                ) { Box(Modifier.size((w * 1.6f).dp).clip(CircleShape).background(cs.onSurface)) }
            }
        }
    }
}

@Composable
private fun SelectionBar(st: DrawState) {
    val sel = st.anns.firstOrNull { it.id == st.selected } ?: run { st.selected = null; return }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (sel.kind == AnnKind.Text) TextButton(onClick = { st.editingText = sel.id }) { Text("Edit text") }
        if (sel.kind != AnnKind.Blur && sel.kind != AnnKind.Sticker) for (c in ANN_COLORS.take(5)) Box(
            Modifier.size(28.dp).clip(CircleShape).background(Color(c.toInt())).clickable { st.commit(st.update(sel.id) { it.copy(color = c) }) },
        )
        Spacer(Modifier.weight(1f))
        TextButton(onClick = { vibrate(8); st.commit(st.anns.filter { it.id != sel.id }); st.selected = null }) {
            Icon(AppIcons.Trash, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("Delete")
        }
    }
}

@Composable
private fun TextEntry(app: AppState, st: DrawState, a: Ann) {
    val cs = MaterialTheme.colorScheme
    val before = remember(a.id) { st.anns }
    val (mod, handle) = rememberHtmlInput(
        value = a.text, onValueChange = { v -> st.replace(st.update(a.id) { it.copy(text = v) }) },
        onSubmit = { finishText(st, a.id, before) }, placeholder = "Type here…", textColor = cs.onSurface,
        placeholderColor = cs.onSurfaceVariant.copy(alpha = 0.8f), fontSizeSp = 17f, visible = true, kind = "text", label = "Text on the picture", background = cs.surfaceContainerHighest, cornerRadiusDp = 12f,
    )
    androidx.compose.runtime.LaunchedEffect(a.id) { kotlinx.coroutines.delay(60); handle.focus() }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        Surface(shape = RoundedCornerShape(16.dp), color = cs.surfaceContainerHighest, modifier = Modifier.weight(1f).height(48.dp).border(2.dp, cs.primary, RoundedCornerShape(16.dp))) {
            Box(Modifier.fillMaxWidth().height(48.dp).padding(horizontal = 10.dp).then(mod))
        }
        Spacer(Modifier.width(8.dp))
        Button(onClick = { finishText(st, a.id, before) }, shapes = ButtonDefaults.shapes()) { Text("OK") }
    }
}

private fun finishText(st: DrawState, id: Int, before: List<Ann>) {
    st.editingText = null
    val a = st.anns.firstOrNull { it.id == id }
    val list = if (a != null && a.text.isBlank()) st.anns.filter { it.id != id } else st.anns
    st.anns = before
    st.commit(list, before)
}
