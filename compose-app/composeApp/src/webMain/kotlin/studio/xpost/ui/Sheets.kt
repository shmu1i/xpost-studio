package studio.xpost.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.PrimaryScrollableTabRow
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.ToggleButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.launch
import studio.xpost.data.DEFAULT_CAPTION
import studio.xpost.data.argb
import studio.xpost.export.Format
import studio.xpost.export.Purpose
import studio.xpost.export.webpSupported
import studio.xpost.platform.vibrate
import studio.xpost.style.Show
import studio.xpost.style.SizeMode
import studio.xpost.style.Themes
import studio.xpost.style.Tone
import studio.xpost.style.Wallpapers
import studio.xpost.style.lch
import studio.xpost.ui.card.CardEnv
import studio.xpost.ui.card.RenderDoc
import kotlin.math.roundToInt

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Sheets(app: AppState) {
    if (app.sheet == SheetKind.None) return
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = app.sheet != SheetKind.Customize)
    ModalBottomSheet(onDismissRequest = { app.sheet = SheetKind.None }, sheetState = state, containerColor = MaterialTheme.colorScheme.surfaceContainerLow, contentColor = MaterialTheme.colorScheme.onSurface) {
        when (app.sheet) {
            SheetKind.Customize -> CustomizeSheet(app)
            SheetKind.WhatToShow -> WhatToShowSheet(app)
            SheetKind.Ready -> ReadySheet(app)
            SheetKind.About -> AboutSheet(app)
            SheetKind.ShareTargets -> ShareTargetsSheet(app)
            SheetKind.None -> {}
        }
    }
}

// ------------------------------------------------------------------------------ what to show

@Composable
private fun WhatToShowSheet(app: AppState) {
    val r = app.session.response
    val s = app.prefs.show
    fun set(f: (Show) -> Show) = app.updatePrefs { it.copy(show = f(it.show)) }
    SheetColumn("What to show") {
        ToggleRow("Likes and views", s.likes && s.views) { v -> set { it.copy(likes = v, views = v) } }
        ToggleRow("Replies, reposts and bookmarks", s.replies && s.reposts && s.bookmarks) { v -> set { it.copy(replies = v, reposts = v, bookmarks = v) } }
        ToggleRow("Date and time", s.date) { v -> set { it.copy(date = v) } }
        ToggleRow("Photos and videos", s.media) { v -> set { it.copy(media = v) } }
        if (r?.post?.sensitive == true || r?.post?.quote?.sensitive == true) ToggleRow("Blur sensitive photos (marked by X)", s.blurSensitive) { v -> set { it.copy(blurSensitive = v) } }
        if (r?.post?.quote != null || r?.post?.quoteUnavailableReason != null) ToggleRow("Quoted posts", s.quotes) { v -> set { it.copy(quotes = v) } }
        if (r != null && r.ancestors.isNotEmpty()) ToggleRow("The conversation above (${r.ancestors.size} ${if (r.ancestors.size == 1) "post" else "posts"})", s.ancestors && !s.thread) { v -> set { it.copy(ancestors = v) } }
        val threadSize = r?.thread?.items?.size ?: 0
        if (threadSize > 1) ToggleRow("The whole thread ($threadSize posts)", s.thread) { v -> set { it.copy(thread = v) } }
        Spacer(Modifier.height(8.dp))
        Text("More choices are under Customize → Text & content.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

// --------------------------------------------------------------------------------- customize


@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CustomizeSheet(app: AppState) {
    val doc = app.doc() ?: return
    val cs = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Customize", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            TextButton(onClick = { vibrate(8); app.sheet = SheetKind.None; app.drawing = true }) {
                Icon(AppIcons.Pen, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("Draw")
            }
            TextButton(onClick = { vibrate(8); app.variation = 0; app.updatePrefs { it.resetLook() } }, enabled = !app.prefs.isAuto || app.variation != 0) {
                Icon(AppIcons.Reset, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("Reset to auto")
            }
        }
        PrimaryScrollableTabRow(selectedTabIndex = app.customizeTab, edgePadding = 12.dp, containerColor = cs.surfaceContainerLow) {
            Tab.entries.forEachIndexed { i, t -> Tab(selected = app.customizeTab == i, onClick = { app.customizeTab = i }, text = { Text(t.label) }) }
        }
        Column(Modifier.fillMaxWidth().heightIn(max = 520.dp).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 16.dp)) {
            when (Tab.entries[app.customizeTab.coerceIn(0, Tab.entries.lastIndex)]) {
                Tab.Look -> LookTab(app, doc)
                Tab.Background -> BackgroundTab(app, doc)
                Tab.Card -> CardTab(app)
                Tab.Frame -> FrameTab(app)
                Tab.Content -> ContentTab(app)
                Tab.Size -> SizeTab(app)
                Tab.Edit -> EditTab(app)
                Tab.Export -> ExportTab(app, doc)
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LookTab(app: AppState, doc: RenderDoc) {
    Label("Styles")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        StyleThumb(app.envFor(doc, null), "Auto", app.prefs.theme == null && app.prefs.wallpaper == null && app.prefs.solid == null && app.prefs.gradient == null) {
            app.updatePrefs { it.copy(theme = null, wallpaper = null, solid = null, gradient = null, tone = null) }
        }
        for (t in Themes.all) StyleThumb(app.envFor(doc, t.id), t.name, app.prefs.theme == t.id && app.prefs.wallpaper == null && app.prefs.solid == null && app.prefs.gradient == null) {
            app.updatePrefs { it.copy(theme = t.id, wallpaper = null, solid = null, gradient = null, tone = null) }
        }
    }
    Spacer(Modifier.height(16.dp))
    FilledTonalButton(onClick = { vibrate(10); app.shuffle() }, shapes = ButtonDefaults.shapes()) {
        Icon(AppIcons.Shuffle, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Shuffle — try another design")
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BackgroundTab(app: AppState, doc: RenderDoc) {
    var cat by remember { mutableStateOf<String?>(null) }
    val env = app.env(doc)
    Label("Patterns")
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip(selected = cat == null, onClick = { cat = null }, label = { Text("All") })
        for (c in Wallpapers.categories) FilterChip(selected = cat == c, onClick = { cat = c }, label = { Text(c) })
    }
    Spacer(Modifier.height(12.dp))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        for (w in Wallpapers.all.filter { cat == null || it.category == cat }) {
            val p = app.prefs.copy(wallpaper = w.id, solid = null, gradient = null)
            val look = studio.xpost.data.effectiveLook(doc.post, studio.xpost.data.shapeOf(doc), app.session.palette ?: studio.xpost.style.PaletteInfo(emptyList()), app.variation, p)
            StyleThumb(env.copy(look = look), w.name, app.prefs.wallpaper == w.id) {
                vibrate(6); app.updatePrefs { it.copy(wallpaper = w.id, solid = null, gradient = null) }
            }
        }
    }
    Spacer(Modifier.height(18.dp))
    Label("Plain colors")
    val solids = listOf(lch(0.97f, 0.01f, 90f), lch(0.93f, 0.03f, 250f), lch(0.9f, 0.05f, 160f), lch(0.88f, 0.06f, 30f), lch(0.85f, 0.07f, 320f), lch(0.35f, 0.08f, 260f), lch(0.2f, 0.02f, 250f), lch(0.12f, 0.005f, 0f))
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        for (c in solids) Swatch(listOf(c), app.prefs.solid == c.argb()) { app.updatePrefs { it.copy(solid = c.argb(), gradient = null, wallpaper = null) } }
    }
    Spacer(Modifier.height(14.dp))
    Label("Gradients")
    val grads = listOf(
        listOf(lch(0.9f, 0.06f, 250f), lch(0.88f, 0.07f, 320f)), listOf(lch(0.92f, 0.06f, 80f), lch(0.82f, 0.09f, 30f)),
        listOf(lch(0.88f, 0.07f, 170f), lch(0.85f, 0.07f, 230f)), listOf(lch(0.3f, 0.09f, 280f), lch(0.2f, 0.05f, 230f)),
        listOf(lch(0.45f, 0.12f, 20f), lch(0.25f, 0.08f, 330f)), listOf(lch(0.95f, 0.01f, 250f), lch(0.88f, 0.02f, 250f)),
    )
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        for (g in grads) Swatch(g, app.prefs.gradient == g.map { it.argb() }) { app.updatePrefs { it.copy(gradient = g.map { c -> c.argb() }, solid = null, wallpaper = null) } }
    }
    Spacer(Modifier.height(18.dp))
    SliderRow("Texture", app.prefs.grain ?: env.look.grain, 0f..1f) { v -> app.updatePrefs { it.copy(grain = v) } }
    SliderRow("Darker edges", app.prefs.vignette ?: env.look.vignette, 0f..1f) { v -> app.updatePrefs { it.copy(vignette = v) } }
}

@Composable
private fun Swatch(colors: List<Color>, selected: Boolean, onClick: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    Box(
        Modifier.size(44.dp).clip(CircleShape).background(androidx.compose.ui.graphics.Brush.linearGradient(if (colors.size == 1) colors + colors else colors))
            .border(if (selected) 3.dp else 1.dp, if (selected) cs.primary else cs.outlineVariant, CircleShape).clickable(onClick = onClick),
    )
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun CardTab(app: AppState) {
    val doc = app.doc() ?: return
    val env = app.env(doc)
    Label("Card color")
    Connected(Tone.entries.map { it.label }, Tone.entries.indexOf(env.look.tone)) { i -> app.updatePrefs { it.copy(tone = Tone.entries[i]) } }
    Spacer(Modifier.height(18.dp))
    SliderRow("Rounded corners", app.prefs.radius ?: env.look.radius, 0f..40f, format = { "${it.roundToInt()}" }) { v -> app.updatePrefs { it.copy(radius = v) } }
    SliderRow("Shadow", app.prefs.shadow ?: env.look.shadow, 0f..1f) { v -> app.updatePrefs { it.copy(shadow = v) } }
    SliderRow("Outline", app.prefs.border ?: env.look.border, 0f..1f) { v -> app.updatePrefs { it.copy(border = v) } }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ContentTab(app: AppState) {
    val doc = app.doc() ?: return
    val env = app.env(doc)
    val r = app.session.response
    val s = app.prefs.show
    fun set(f: (Show) -> Show) = app.updatePrefs { it.copy(show = f(it.show)) }
    Label("Font")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (f in studio.xpost.fonts.CardFont.entries) {
            val sel = (studio.xpost.fonts.CardFont.of(app.prefs.font) ?: studio.xpost.fonts.CardFont.Inter) == f
            FilterChip(selected = sel, onClick = { vibrate(6); app.updatePrefs { it.copy(font = if (f == studio.xpost.fonts.CardFont.Inter) null else f.id) } }, label = { Text(f.label) })
        }
    }
    Text("Rounded and Classic serif include Hebrew letters; the others use a matching Hebrew font.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp, bottom = 8.dp))
    SliderRow("Text size", app.prefs.fontSize ?: env.layout.fontSize, 14f..30f, format = { "${it.roundToInt()}" }) { v -> app.updatePrefs { it.copy(fontSize = v) } }
    SliderRow("Card width", app.prefs.cardWidth ?: env.layout.cardWidth, 380f..760f, format = { "${it.roundToInt()}" }) { v -> app.updatePrefs { it.copy(cardWidth = v) } }
    HorizontalDivider(Modifier.padding(vertical = 8.dp))
    Label("Numbers")
    ToggleRow("Likes", s.likes) { v -> set { it.copy(likes = v) } }
    ToggleRow("Views", s.views) { v -> set { it.copy(views = v) } }
    ToggleRow("Replies", s.replies) { v -> set { it.copy(replies = v) } }
    ToggleRow("Reposts", s.reposts) { v -> set { it.copy(reposts = v) } }
    ToggleRow("Bookmarks", s.bookmarks) { v -> set { it.copy(bookmarks = v) } }
    ToggleRow("Date and time", s.date) { v -> set { it.copy(date = v) } }
    HorizontalDivider(Modifier.padding(vertical = 8.dp))
    Label("Post")
    ToggleRow("Photos and videos", s.media) { v -> set { it.copy(media = v) } }
    ToggleRow("Play button on videos", s.playBadge) { v -> set { it.copy(playBadge = v) } }
    ToggleRow("X logo", s.xLogo) { v -> set { it.copy(xLogo = v) } }
    ToggleRow("Verified badge", s.verified) { v -> set { it.copy(verified = v) } }
    ToggleRow("Quoted posts", s.quotes) { v -> set { it.copy(quotes = v) } }
    if (s.quotes && (r?.post?.quoteLevels ?: 0) > 1) Stepper("Quote levels shown", s.quoteDepth.coerceAtMost(r?.post?.quoteLevels ?: 10), 1, r?.post?.quoteLevels ?: 10) { v -> set { it.copy(quoteDepth = v) } }
    if (r != null && r.ancestors.isNotEmpty()) {
        HorizontalDivider(Modifier.padding(vertical = 8.dp))
        Label("Conversation")
        ToggleRow("Show the posts it replies to", s.ancestors) { v -> set { it.copy(ancestors = v) } }
        if (s.ancestors) Stepper("How many", s.ancestorCount.coerceAtMost(r.ancestors.size), 1, r.ancestors.size) { v -> set { it.copy(ancestorCount = v) } }
    }
    val items = r?.thread?.items.orEmpty()
    if (items.size > 1) {
        HorizontalDivider(Modifier.padding(vertical = 8.dp))
        Label("Thread")
        ToggleRow("Show the whole thread (${items.size} posts)", s.thread) { v -> set { it.copy(thread = v) } }
        if (s.thread) for ((i, item) in items.withIndex()) {
            val focal = item.id == r?.post?.id
            val text = item.post?.text?.replace('\n', ' ')?.take(60) ?: (item.unavailableReason ?: "Unavailable")
            ToggleRow("${i + 1}. $text", item.id !in s.threadExcluded || focal, enabled = !focal) { v ->
                set { it.copy(threadExcluded = if (v) it.threadExcluded - item.id else it.threadExcluded + item.id) }
            }
        }
    }
}

private val ALL_SIZES = listOf(SizeMode.Auto, SizeMode.Square, SizeMode.Portrait, SizeMode.Story, SizeMode.Wide, SizeMode.Banner)
private fun sizeLabel(m: SizeMode) = when (m) { SizeMode.Auto -> "Auto"; SizeMode.Square -> "Square 1:1"; SizeMode.Portrait -> "Portrait 4:5"; SizeMode.Story -> "Story 9:16"; SizeMode.Wide -> "Wide 16:9"; SizeMode.Banner -> "Banner 3:1" }

@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun SizeTab(app: AppState) {
    Label("Shape")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (m in ALL_SIZES) FilterChip(selected = app.prefs.size == m, onClick = { app.updatePrefs { it.copy(size = m) } }, label = { Text(sizeLabel(m)) })
    }
    Text("Auto fits the post: short posts get a square or portrait picture, long ones grow as tall as needed. Nothing is ever cut off.",
        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 8.dp))
    Spacer(Modifier.height(16.dp))
    val auto = app.prefs.padding == null
    ToggleRow("Automatic space around the card", auto) { v -> app.updatePrefs { it.copy(padding = if (v) null else 48f) } }
    if (!auto) SliderRow("Space around the card", app.prefs.padding ?: 48f, 12f..120f, format = { "${it.roundToInt()}" }) { v -> app.updatePrefs { it.copy(padding = v) } }
    HorizontalDivider(Modifier.padding(vertical = 10.dp))
    Label("Angle and zoom")
    SliderRow("Zoom", app.prefs.zoom ?: 1f, 0.5f..2f, format = { "${(it * 100).roundToInt()}%" }) { v -> app.updatePrefs { it.copy(zoom = v.snap(1f, 0.04f)) } }
    SliderRow("Rotate", app.prefs.rotate ?: 0f, -45f..45f, format = { "${it.roundToInt()}°" }) { v -> app.updatePrefs { it.copy(rotate = v.snap(0f, 1.5f)) } }
    SliderRow("Tilt forward / back", app.prefs.tiltX ?: 0f, -30f..30f, format = { "${it.roundToInt()}°" }) { v -> app.updatePrefs { it.copy(tiltX = v.snap(0f, 1.5f)) } }
    SliderRow("Tilt left / right", app.prefs.tiltY ?: 0f, -30f..30f, format = { "${it.roundToInt()}°" }) { v -> app.updatePrefs { it.copy(tiltY = v.snap(0f, 1.5f)) } }
    val bent = app.prefs.zoom != null || app.prefs.rotate != null || app.prefs.tiltX != null || app.prefs.tiltY != null
    TextButton(onClick = { app.updatePrefs { it.copy(zoom = null, rotate = null, tiltX = null, tiltY = null) } }, enabled = bent) { Text("Straighten") }
    Text("The picture grows so a turned card is never cut off. Pages of a split picture stay straight.",
        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

/** Snaps to [to] when within [eps] (sliders: easy to get back to exactly straight / 100%). */
private fun Float.snap(to: Float, eps: Float) = if (kotlin.math.abs(this - to) < eps) to else this

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FrameTab(app: AppState) {
    val cur = studio.xpost.style.WindowKind.of(app.prefs.window)
    Label("Window around the post")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip(selected = cur == null, onClick = { vibrate(6); app.updatePrefs { it.copy(window = null) } },
            label = { Text("Match my device (${app.deviceWindow.label})") }, leadingIcon = { Icon(AppIcons.Sparkle, null, Modifier.size(16.dp)) })
        for (k in studio.xpost.style.WindowKind.entries) {
            FilterChip(selected = cur == k, onClick = { vibrate(6); app.updatePrefs { it.copy(window = k.id) } }, label = { Text(k.label) })
        }
    }
    Spacer(Modifier.height(10.dp))
    Text(
        "Match my device picks a frame for the device you're using now (${studio.xpost.data.osLabel(app.os)}). The frame is part of the saved picture.",
        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun ExportTab(app: AppState, doc: RenderDoc) {
    val ex = app.export
    val formats = Format.entries.filter { it != Format.Webp || webpSupported() }
    Label("File type")
    Connected(formats.map { it.label }, formats.indexOf(app.prefs.exportFormat).coerceAtLeast(0)) { i -> app.updatePrefs { it.copy(format = formats[i].ext) } }
    Text(
        when (app.prefs.exportFormat) { Format.Png -> "Sharpest. Best for text."; Format.Jpeg -> "Smaller file, good for photos."; Format.Webp -> "Small and sharp; not every app opens it." },
        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 6.dp),
    )
    Spacer(Modifier.height(16.dp))
    Label("Resolution")
    val scales = listOf(1f, 2f, 3f, 4.5f)
    val cur = app.prefs.scale ?: ex.defaultScale
    Connected(scales.map { if (it == 4.5f) "4.5×" else "${it.roundToInt()}×" }, scales.indexOf(cur).coerceAtLeast(0)) { i -> app.updatePrefs { it.copy(scale = scales[i]) } }
    val env = app.env(doc)
    val (w, h) = remember(doc, env.look, env.layout, cur) { ex.previewSize(doc, env, cur) }
    Text("$w × $h pixels", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 6.dp))
    if (app.prefs.exportFormat == Format.Jpeg) SliderRow("Quality", app.prefs.quality, 0.6f..1f, format = { "${(it * 100).roundToInt()}" }) { v -> app.updatePrefs { it.copy(quality = v) } }
    Spacer(Modifier.height(12.dp))
    ToggleRow("Split into pages (numbered pictures, never cutting a line)", app.prefs.split == true) { v -> app.updatePrefs { it.copy(split = v) } }
    Spacer(Modifier.height(12.dp))
    Field(app, "Share caption", app.prefs.caption ?: DEFAULT_CAPTION, "Text sent along with the picture", "textarea", 128.dp) { v ->
        app.updatePrefs { it.copy(caption = v.takeIf { t -> t != DEFAULT_CAPTION }) }
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("{handle}, {url} and {domain} are filled in.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
        TextButton(onClick = { vibrate(6); app.updatePrefs { it.copy(caption = null) } }, enabled = app.prefs.caption != null) { Text("Reset") }
    }
    Spacer(Modifier.height(12.dp))
    val scope = rememberCoroutineScope()
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        OutlinedButton(onClick = { scope.launch { ex.run(Purpose.Download) } }, enabled = !ex.busy, shapes = ButtonDefaults.shapes()) {
            Icon(AppIcons.Download, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Download file")
        }
        OutlinedButton(onClick = { app.sheet = SheetKind.None; app.drawing = true }, shapes = ButtonDefaults.shapes()) {
            Icon(AppIcons.Pen, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Draw on it")
        }
    }
}

// ---------------------------------------------------------------------------------- ready

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun ReadySheet(app: AppState) {
    val r = app.export.last ?: return
    val scope = rememberCoroutineScope()
    SheetColumn("Your picture is ready") {
        val mb = (r.bytes / 1024.0 / 1024.0 * 10).roundToInt() / 10.0
        Text(
            "${r.width} × ${r.height} · ${r.format.label} · $mb MB" + (if (r.pages > 1) " · ${r.pages} pages" else "") +
                (if (r.scale < r.requestedScale) " · reduced to ${r.scale}× to fit this device" else ""),
            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(16.dp))
        // A fresh tap: the share call gets a new user activation (the one from the first tap may have expired).
        if (app.export.readyFor == Purpose.Share) Button(
            onClick = { vibrate(12); scope.launch { app.export.shareDone(app.export.shareWithCaption(r), fromReady = true) } },
            modifier = Modifier.fillMaxWidth().height(56.dp).semantics { contentDescription = "Ready — tap to share" }, shapes = ButtonDefaults.shapes(),
        ) { Icon(AppIcons.ShareRound, null, Modifier.size(20.dp)); Spacer(Modifier.width(8.dp)); Text("Ready — tap to share", style = MaterialTheme.typography.titleMedium) }
        else Button(
            onClick = { vibrate(12); scope.launch { val res = app.export.share(r); if (res == "ok") { app.sheet = SheetKind.None; app.snackbar = "Saved" } else if (res == "unsupported") app.export.download(r) } },
            modifier = Modifier.fillMaxWidth().height(56.dp), shapes = ButtonDefaults.shapes(),
        ) { Icon(AppIcons.Share, null, Modifier.size(20.dp)); Spacer(Modifier.width(8.dp)); Text("Save or share", style = MaterialTheme.typography.titleMedium) }
        Spacer(Modifier.height(10.dp))
        OutlinedButton(onClick = { app.export.download(r); app.sheet = SheetKind.None }, modifier = Modifier.fillMaxWidth().height(52.dp), shapes = ButtonDefaults.shapes()) {
            Icon(AppIcons.Download, null, Modifier.size(20.dp)); Spacer(Modifier.width(8.dp)); Text("Download")
        }
        Spacer(Modifier.height(4.dp))
        TextButton(onClick = { app.sheet = SheetKind.None; app.drawing = true }, modifier = Modifier.fillMaxWidth()) {
            Icon(AppIcons.Pen, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Draw on it first (arrows, highlights, blur…)")
        }
    }
}

// ------------------------------------------------------------------------- share targets

/** Share links for browsers without a share menu for files (desktop Firefox, Linux…). */
@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun ShareTargetsSheet(app: AppState) {
    val ex = app.export
    val cs = MaterialTheme.colorScheme
    val targets = remember(app.prefs.caption, app.session.post, app.edits) { ex.shareTargets() }
    androidx.compose.runtime.LaunchedEffect(targets) {
        studio.xpost.platform.report("shareTargets", targets.joinToString(",", "{", "}") { (n, u) -> "${studio.xpost.export.jsonStr(n)}:${studio.xpost.export.jsonStr(u)}" })
    }
    SheetColumn("Share") {
        Text("No share menu in this browser, so we made one by hand.", style = MaterialTheme.typography.bodyMedium, color = cs.onSurfaceVariant)
        Spacer(Modifier.height(14.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for ((name, url) in targets) FilledTonalButton(
                onClick = { vibrate(6); openShareTarget(url) }, shapes = ButtonDefaults.shapes(),
                modifier = Modifier.semantics { contentDescription = "Share to $name" },
            ) {
                if (name == "Email") { Icon(AppIcons.Mail, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)) }
                Text(name)
            }
        }
        Spacer(Modifier.height(18.dp))
        Text("The picture isn't attached for you: copy or download it, then add it to your post.", style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Button(
                onClick = {
                    vibrate(10)
                    if (!ex.busy) {
                        ex.startCopy { res -> if (res.startsWith("error") || res == "unsupported") app.snackbar = "Couldn't copy here — use Download instead" }
                        app.scope.launch { ex.run(Purpose.Copy) }
                    }
                },
                enabled = !ex.busy, shapes = ButtonDefaults.shapes(),
            ) { Icon(AppIcons.Copy, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Copy image") }
            OutlinedButton(onClick = { vibrate(8); if (!ex.busy) app.scope.launch { ex.run(Purpose.Download) } }, enabled = !ex.busy, shapes = ButtonDefaults.shapes()) {
                Icon(AppIcons.Download, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Download")
            }
        }
        if (ex.busy) {
            Spacer(Modifier.height(10.dp))
            androidx.compose.material3.LinearWavyProgressIndicator(progress = { ex.progress }, modifier = Modifier.fillMaxWidth())
        }
    }
}

/** Opens a share URL in a new tab without giving it a handle on this page; mail links go to the mail app. */
fun openShareTarget(url: String) = if (url.startsWith("mailto:")) studio.xpost.platform.openMailto(url) else studio.xpost.platform.openUrl(url)

// ---------------------------------------------------------------------------------- about

@Composable
private fun AboutSheet(app: AppState) {
    val cs = MaterialTheme.colorScheme
    SheetColumn("About XPost Studio") {
        Text("Turn posts from X into clean, shareable pictures — with the full text, always.", style = MaterialTheme.typography.bodyLarge)
        Spacer(Modifier.height(16.dp))
        Text("Privacy", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(4.dp))
        Text(
            "Every saved picture is logged: we record your IP address, country and device (browser), along with which post you saved. " +
                "Pictures carry a small label in their file data and an invisible watermark with an export code, so we can tell where a picture came from.",
            style = MaterialTheme.typography.bodyMedium, color = cs.onSurfaceVariant,
        )
        Spacer(Modifier.height(16.dp))
        Text("Posts and media belong to their authors. Not affiliated with X Corp.", style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
        Spacer(Modifier.height(4.dp))
        Text("Emoji graphics: Twemoji © Twitter, Inc. and contributors (CC-BY 4.0). Fonts: Inter, Noto, Rubik, Frank Ruhl Libre and JetBrains Mono (SIL Open Font License).",
            style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
        Spacer(Modifier.height(16.dp))
        Text("Open source", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(4.dp))
        Text("XPost Studio is free software (AGPL-3.0). Read the code, report a bug, or give it a star if it saved you a screenshot or two.",
            style = MaterialTheme.typography.bodyMedium, color = cs.onSurfaceVariant)
        Spacer(Modifier.height(8.dp))
        FilledTonalButton(onClick = { studio.xpost.platform.openUrl(GITHUB) }, shapes = ButtonDefaults.shapes()) {
            Icon(AppIcons.Star, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Star it on GitHub")
        }
        Row {
            TextButton(onClick = { studio.xpost.platform.openUrl("$GITHUB/blob/main/LICENSE") }) { Text("License (AGPL-3.0)") }
            TextButton(onClick = { studio.xpost.platform.openUrl("$GITHUB/blob/main/COMMERCIAL-LICENSE.md") }) { Text("Commercial license") }
        }
        TextButton(onClick = { studio.xpost.platform.openUrl("classic/") }) { Text("Open the classic editor") }
    }
}

// --------------------------------------------------------------------------------- viewer

@Composable
fun FullViewer(app: AppState) {
    if (!app.viewerOpen) return
    val doc = app.doc() ?: return
    val env = app.env(doc)
    Dialog(onDismissRequest = { app.viewerOpen = false }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        var scale by remember { mutableFloatStateOf(1f) }
        var offset by remember { mutableStateOf(Offset.Zero) }
        val st = rememberTransformableState { z, pan, _ -> scale = (scale * z).coerceIn(0.5f, 6f); offset += pan }
        Box(Modifier.fillMaxSize().background(Color(0xF20B0C10)).transformable(st)) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.graphicsLayer { scaleX = scale; scaleY = scale; translationX = offset.x; translationY = offset.y }) {
                    FitPreview(doc, env)
                }
            }
            IconButton(onClick = { app.viewerOpen = false }, modifier = Modifier.align(Alignment.TopEnd).padding(8.dp).clip(CircleShape).background(Color(0x66000000))) {
                Icon(AppIcons.Close, "Close", tint = Color.White)
            }
            Text("Pinch to zoom", color = Color(0xCCFFFFFF), style = MaterialTheme.typography.labelMedium, modifier = Modifier.align(Alignment.BottomCenter).padding(16.dp))
        }
    }
}

// ------------------------------------------------------------------------------- primitives

@Composable
private fun SheetColumn(title: String, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 28.dp)) {
        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(12.dp))
        content()
    }
}

@Composable
internal fun Label(t: String) {
    Text(t, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(bottom = 8.dp))
}

@Composable
fun ToggleRow(label: String, checked: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(enabled = enabled) { vibrate(6); onChange(!checked) }.padding(vertical = 6.dp)
            .semantics { contentDescription = label },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f), color = if (enabled) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.width(12.dp))
        Switch(checked = checked, onCheckedChange = { vibrate(6); onChange(it) }, enabled = enabled)
    }
}

@Composable
internal fun SliderRow(label: String, value: Float, range: ClosedFloatingPointRange<Float>, format: (Float) -> String = { "${(it * 100).roundToInt()}%" }, onChange: (Float) -> Unit) {
    var v by remember(value) { mutableFloatStateOf(value) }
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Row {
            Text(label, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            Text(format(if (range.endInclusive <= 1f) (v - range.start) / (range.endInclusive - range.start) else v), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Slider(value = v, onValueChange = { v = it }, onValueChangeFinished = { onChange(v) }, valueRange = range, modifier = Modifier.semantics { contentDescription = label })
    }
}

@Composable
private fun Stepper(label: String, value: Int, min: Int, max: Int, onChange: (Int) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
        OutlinedButton(onClick = { if (value > min) onChange(value - 1) }, enabled = value > min, modifier = Modifier.size(44.dp), contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp)) { Text("−") }
        Text("$value", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(horizontal = 14.dp))
        OutlinedButton(onClick = { if (value < max) onChange(value + 1) }, enabled = value < max, modifier = Modifier.size(44.dp), contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp)) { Text("+") }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun Connected(options: List<String>, selected: Int, onSelect: (Int) -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween)) {
        options.forEachIndexed { i, label ->
            ToggleButton(
                checked = i == selected, onCheckedChange = { vibrate(6); onSelect(i) }, modifier = Modifier.weight(1f).semantics { contentDescription = label },
                shapes = when (i) {
                    0 -> ButtonGroupDefaults.connectedLeadingButtonShapes()
                    options.lastIndex -> ButtonGroupDefaults.connectedTrailingButtonShapes()
                    else -> ButtonGroupDefaults.connectedMiddleButtonShapes()
                },
            ) { Text(label, maxLines = 1) }
        }
    }
}


const val GITHUB = "https://github.com/shmu1i/xpost-studio"
