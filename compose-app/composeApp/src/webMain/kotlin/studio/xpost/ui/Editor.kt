package studio.xpost.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material3.ContainedLoadingIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearWavyProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.ToggleButton
import androidx.compose.material3.ToggleButtonDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import studio.xpost.export.Purpose
import studio.xpost.platform.nowMs
import studio.xpost.platform.vibrate
import studio.xpost.style.SizeMode
import studio.xpost.style.Themes
import studio.xpost.style.backdropBrush
import studio.xpost.ui.card.CardEnv
import studio.xpost.ui.card.PostFrame
import studio.xpost.ui.card.RenderDoc
import kotlin.math.min
import kotlin.math.roundToInt

@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun EditorScreen(app: AppState) {
    val cs = MaterialTheme.colorScheme
    val s = app.session
    Column(Modifier.fillMaxSize().background(cs.surface)) {
        TopAppBar(
            title = { Text(s.post?.let { "@" + (app.edits?.handle ?: it.author.handle) } ?: if (s.error != null) "Couldn't open this post" else "Loading…", maxLines = 1, overflow = TextOverflow.Ellipsis) },
            navigationIcon = { IconButton(onClick = { app.goHome() }) { Icon(AppIcons.Back, "Back") } },
            actions = {
                if (s.response != null) TextButton(onClick = { app.sheet = SheetKind.WhatToShow }) {
                    Icon(AppIcons.Eye, null, Modifier.size(20.dp)); Spacer(Modifier.width(6.dp)); Text("What to show")
                }
                ThemeToggle(app)
            },
            colors = TopAppBarDefaults.topAppBarColors(
                containerColor = cs.surface, titleContentColor = cs.onSurface, navigationIconContentColor = cs.onSurface, actionIconContentColor = cs.onSurfaceVariant,
            ),
        )
        val r = s.response
        when {
            s.error != null && r == null -> ErrorState(app, s.error!!)
            r == null -> LoadingState()
            else -> {
                val doc = app.doc()!!
                val env = app.env(doc)
                val (fw, fh) = remember(doc, env.look, env.layout) { app.export.previewSize(doc, env, 1f) }
                Notices(app)
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        val heavy = fh > 3000
                        if (heavy && app.export.busy) {
                            // Very tall previews are expensive to redraw; while saving, show a light stand-in so the
                            // progress stays smooth (the frame would otherwise be redrawn on every progress update).
                            SavingPlaceholder(fw, fh)
                        } else Crossfade(env.look to env.layout, animationSpec = tween(if (heavy) 0 else 220), label = "look") { (look, layout) ->
                            FitPreview(doc, env.copy(look = look, layout = layout), Modifier.clip(RoundedCornerShape(6.dp)).clickable { app.viewerOpen = true }.semantics { contentDescription = "Preview — tap to view full size" })
                        }
                        Spacer(Modifier.height(8.dp))
                        Text("Tap the picture to see it full size", style = MaterialTheme.typography.labelMedium, color = cs.onSurfaceVariant)
                    }
                }
                BasicPanel(app, doc, fh.toFloat() / fw)
            }
        }
    }
}

@Composable
private fun LoadingState() {
    val cs = MaterialTheme.colorScheme
    Column(Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        @OptIn(ExperimentalMaterial3ExpressiveApi::class)
        ContainedLoadingIndicator(Modifier.size(72.dp))
        Spacer(Modifier.height(16.dp))
        Text("Designing your picture…", style = MaterialTheme.typography.titleMedium)
        // A few light lines while the post loads (rotating, never blocking).
        val lines = remember { listOf("Fetching the full post and its images", "Reading every word (no cutting corners)", "Picking colors that go with the avatar", "Counting the likes. All of them.") }
        var i by remember { mutableIntStateOf(0) }
        LaunchedEffect(Unit) { while (true) { kotlinx.coroutines.delay(1800); i = (i + 1) % lines.size } }
        Crossfade(lines[i], label = "loading-line") { Text(it, style = MaterialTheme.typography.bodyMedium, color = cs.onSurfaceVariant) }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun ErrorState(app: AppState, msg: String) {
    val cs = MaterialTheme.colorScheme
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().padding(28.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Icon(AppIcons.Warning, null, tint = cs.error, modifier = Modifier.size(40.dp))
        Spacer(Modifier.height(12.dp))
        Text(msg, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        Spacer(Modifier.height(20.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            OutlinedButton(onClick = { app.goHome() }, shapes = ButtonDefaults.shapes()) { Text("Try another link") }
            Button(onClick = { val id = app.session.currentId; if (id != null) { app.session.clear(); app.open(id, push = false) } }, shapes = ButtonDefaults.shapes()) { Text("Try again") }
        }
    }
}

/** Truncation warnings, API notes, and the "more quotes" action. */
@Composable
private fun Notices(app: AppState) {
    val r = app.session.response ?: return
    val cs = MaterialTheme.colorScheme
    val scope = rememberCoroutineScope()
    val post = r.post ?: return
    val lines = buildList {
        if (r.truncated) add("The text of this post is incomplete — only a shortened copy was available. The picture marks where it stops.")
        else if (r.possiblyTruncated) add("The text of this post may be incomplete (loaded from a backup source).")
        if (r.articleTruncated) add("Only the article's preview could be loaded, not its full text.")
        r.warnings.filter { w -> (!w.contains("TRUNCATED", true) || !r.truncated) && !(r.latestVersionId != null && w.contains("version", true)) }.forEach { add(it) }
    }.distinct()
    val moreQuotes = r.quoteTruncatedAtDepth != null && r.quoteDepth < 10 && app.prefs.show.quotes
    val latest = r.latestVersionId?.takeIf { it != post.id }
    if (lines.isEmpty() && !moreQuotes && latest == null) return
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (l in lines.take(3)) {
            Surface(color = cs.errorContainer, shape = RoundedCornerShape(14.dp)) {
                Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(AppIcons.Warning, null, tint = cs.onErrorContainer, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(l, style = MaterialTheme.typography.bodySmall, color = cs.onErrorContainer)
                }
            }
        }
        if (latest != null) {
            Surface(color = cs.secondaryContainer, shape = RoundedCornerShape(14.dp)) {
                Row(Modifier.padding(start = 12.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("This is an older version of an edited post.", style = MaterialTheme.typography.bodySmall, color = cs.onSecondaryContainer, modifier = Modifier.weight(1f))
                    TextButton(onClick = { app.open(latest, push = true) }) { Text("Show the latest") }
                }
            }
        }
        if (moreQuotes) {
            Surface(color = cs.secondaryContainer, shape = RoundedCornerShape(14.dp)) {
                Row(Modifier.padding(start = 12.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("This post quotes more posts than shown.", style = MaterialTheme.typography.bodySmall, color = cs.onSecondaryContainer, modifier = Modifier.weight(1f))
                    TextButton(onClick = { scope.launch { app.session.loadAllQuotes() } }, enabled = !app.session.loadingMoreQuotes) {
                        Text(if (app.session.loadingMoreQuotes) "Loading…" else "Show all quotes")
                    }
                }
            }
        }
    }
}

@Composable
private fun SavingPlaceholder(w: Int, h: Int) {
    val cs = MaterialTheme.colorScheme
    Box(
        Modifier.fillMaxWidth().aspectRatioSafe(w.toFloat() / h).clip(RoundedCornerShape(12.dp)).background(cs.surfaceContainerHigh),
        contentAlignment = Alignment.TopCenter,
    ) {
        Text("Saving your picture…", style = MaterialTheme.typography.titleMedium, color = cs.onSurfaceVariant, modifier = Modifier.padding(top = 48.dp))
    }
}

private fun Modifier.aspectRatioSafe(r: Float) = aspectRatio(r.coerceAtLeast(0.01f))

/** The frame laid out at its real size (dp) and scaled down to fit the available width. */
@Composable
fun FitPreview(doc: RenderDoc, env: CardEnv, modifier: Modifier = Modifier, maxScale: Float = 1f) {
    Layout(content = { PostFrame(doc, env) }, modifier = modifier) { m, c ->
        val p = m[0].measure(Constraints())
        val s = if (c.hasBoundedWidth) min(maxScale, c.maxWidth.toFloat() / p.width) else 1f
        layout((p.width * s).roundToInt(), (p.height * s).roundToInt()) {
            p.placeWithLayer(0, 0) { scaleX = s; scaleY = s; transformOrigin = TransformOrigin(0f, 0f) }
        }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun BasicPanel(app: AppState, doc: RenderDoc, tallness: Float) {
    val cs = MaterialTheme.colorScheme
    val scope = rememberCoroutineScope()
    val ex = app.export
    Surface(color = cs.surfaceContainerLow, shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp), tonalElevation = 2.dp) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(top = 14.dp, bottom = 12.dp)) {
            StyleStrip(app, doc)
            Spacer(Modifier.height(12.dp))
            SizeChooser(app, Modifier.padding(horizontal = 16.dp))
            TallHint(app, tallness)
            Spacer(Modifier.height(12.dp))
            // Customize | Copy | Share | Save: three compact tool buttons (icon over label) and Save as the
            // wide primary action, so the row fits a 360 px phone without crowding.
            val pct = "${(ex.progress * 100).roundToInt()}%"
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                ToolButton(AppIcons.Tune, "Customize", Modifier.weight(1.15f), outlined = true) { vibrate(8); app.sheet = SheetKind.Customize }
                ToolButton(AppIcons.Copy, if (ex.purpose == Purpose.Copy) pct else "Copy", Modifier.weight(0.95f), enabled = !ex.busy || ex.purpose == Purpose.Copy, description = "Copy picture") {
                    vibrate(10)
                    if (!ex.busy) {
                        ex.startCopy { res -> if (res.startsWith("error") || res == "unsupported") app.snackbar = "Couldn't copy here — use Save instead" }
                        scope.launch { ex.run(Purpose.Copy) }
                    }
                }
                ToolButton(AppIcons.ShareRound, if (ex.purpose == Purpose.Share) pct else "Share", Modifier.weight(0.95f), enabled = !ex.busy || ex.purpose == Purpose.Share, description = "Share picture") {
                    vibrate(10)
                    ex.shareTap(nowMs())
                }
                Button(
                    onClick = {
                        vibrate(12)
                        val tap = nowMs()
                        if (!ex.busy) scope.launch { ex.run(Purpose.Save, tap) }
                    },
                    modifier = Modifier.weight(1.35f).height(56.dp).semantics { contentDescription = "Save picture" }, shapes = ButtonDefaults.shapes(),
                    enabled = !ex.busy || ex.purpose == Purpose.Save || ex.purpose == Purpose.Download,
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 10.dp),
                ) {
                    if (ex.busy && (ex.purpose == Purpose.Save || ex.purpose == Purpose.Download)) Text(pct, style = MaterialTheme.typography.titleMedium)
                    else { Icon(AppIcons.Save, null, Modifier.size(22.dp)); Spacer(Modifier.width(6.dp)); Text("Save", style = MaterialTheme.typography.titleMedium, maxLines = 1) }
                }
            }
            AnimatedVisibility(ex.busy) {
                Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp)) {
                    LinearWavyProgressIndicator(progress = { ex.progress }, modifier = Modifier.fillMaxWidth())
                    Spacer(Modifier.height(4.dp))
                    Text(ex.label, style = MaterialTheme.typography.labelMedium, color = cs.onSurfaceVariant)
                }
            }
        }
    }
}

/** A compact 56 dp action: icon over a short label (outlined for Customize, tonal otherwise). */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun ToolButton(icon: ImageVector, label: String, modifier: Modifier, outlined: Boolean = false, enabled: Boolean = true, description: String = label, onClick: () -> Unit) {
    val mod = modifier.height(56.dp).semantics { contentDescription = description }
    val pad = androidx.compose.foundation.layout.PaddingValues(horizontal = 2.dp)
    val content: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit = {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(icon, null, Modifier.size(20.dp))
            Spacer(Modifier.height(2.dp))
            Text(label, style = MaterialTheme.typography.labelMedium, maxLines = 1, softWrap = false, overflow = TextOverflow.Clip)
        }
    }
    if (outlined) OutlinedButton(onClick = onClick, modifier = mod, enabled = enabled, shapes = ButtonDefaults.shapes(), contentPadding = pad, content = content)
    else FilledTonalButton(onClick = onClick, modifier = mod, enabled = enabled, shapes = ButtonDefaults.shapes(), contentPadding = pad, content = content)
}

@Composable
private fun TallHint(app: AppState, tallness: Float) {
    val cs = MaterialTheme.colorScheme
    if (tallness <= 3f) return
    val on = app.prefs.split == true
    Spacer(Modifier.height(10.dp))
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp).clip(RoundedCornerShape(14.dp)).background(cs.tertiaryContainer)
        .clickable { app.updatePrefs { it.copy(split = !on) } }.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(
            if (on) "Saving as several pages (easier to scroll through)" else "This one is tall. Save it as several pages?",
            style = MaterialTheme.typography.bodySmall, color = cs.onTertiaryContainer, modifier = Modifier.weight(1f),
        )
        androidx.compose.material3.Switch(checked = on, onCheckedChange = { v -> app.updatePrefs { it.copy(split = v) } })
    }
}

/** Auto + quick themes as live mini previews, plus Shuffle. */
@Composable
fun StyleStrip(app: AppState, doc: RenderDoc) {
    val cs = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        ShuffleTile(app)
        val autoSelected = app.prefs.theme == null && app.prefs.isAutoBackdrop()
        StyleThumb(app.envFor(doc, null), "Auto", autoSelected) { vibrate(8); app.updatePrefs { it.copy(theme = null, wallpaper = null, solid = null, gradient = null, tone = null) } }
        for (id in Themes.quick) {
            val t = Themes.get(id) ?: continue
            StyleThumb(app.envFor(doc, id), t.name, app.prefs.theme == id && app.prefs.isAutoBackdrop()) {
                vibrate(8); app.updatePrefs { it.copy(theme = id, wallpaper = null, solid = null, gradient = null, tone = null) }
            }
        }
        Spacer(Modifier.width(4.dp))
    }
}

private fun studio.xpost.data.Prefs.isAutoBackdrop() = wallpaper == null && solid == null && gradient == null && tone == null

@Composable
private fun ShuffleTile(app: AppState) {
    val cs = MaterialTheme.colorScheme
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.width(64.dp)) {
        val src = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
        val pressed by src.collectIsPressedAsState()
        val sc by animateFloatAsState(if (pressed) 0.88f else 1f, spring(dampingRatio = 0.45f, stiffness = 600f), label = "shuffle-press")
        Box(
            Modifier.size(64.dp, 80.dp).graphicsLayer { scaleX = sc; scaleY = sc }.clip(RoundedCornerShape(16.dp)).background(cs.secondaryContainer)
                .clickable(src, androidx.compose.foundation.LocalIndication.current) { vibrate(10); app.shuffle() }.semantics { contentDescription = "Shuffle style" },
            contentAlignment = Alignment.Center,
        ) { Icon(AppIcons.Shuffle, null, tint = cs.onSecondaryContainer, modifier = Modifier.size(28.dp)) }
        Spacer(Modifier.height(4.dp))
        Text("Shuffle", style = MaterialTheme.typography.labelMedium, maxLines = 1)
    }
}

/** A tiny picture of a look: its backdrop and a card with text lines (cheap; no real layout). */
@Composable
fun StyleThumb(env: CardEnv, label: String, selected: Boolean, w: Dp = 64.dp, h: Dp = 80.dp, onClick: () -> Unit) {
    val cs = MaterialTheme.colorScheme
    val look = env.look
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.width(w)) {
        val src = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
        val pressed by src.collectIsPressedAsState()
        // Springy: shrinks under the finger, settles slightly larger when selected.
        val sc by animateFloatAsState(if (pressed) 0.9f else if (selected) 1f else 0.95f, spring(dampingRatio = 0.45f, stiffness = 500f), label = "thumb-scale")
        val corner by androidx.compose.animation.core.animateDpAsState(if (selected) 22.dp else 16.dp, spring(dampingRatio = 0.6f), label = "thumb-corner")
        Box(
            Modifier.size(w, h).graphicsLayer { scaleX = sc; scaleY = sc }.clip(RoundedCornerShape(corner))
                .border(if (selected) 3.dp else 1.dp, if (selected) cs.primary else cs.outlineVariant, RoundedCornerShape(corner))
                .clickable(src, androidx.compose.foundation.LocalIndication.current, onClick = onClick).semantics { contentDescription = "Style $label" + if (selected) " (selected)" else "" },
        ) {
            Canvas(Modifier.fillMaxSize()) {
                // Draw the backdrop as if it were a 1080x1350 frame scaled down, so patterns read the same as the real one.
                val unit = size.width / 540f
                drawRect(backdropBrush(look.backdrop, look, unit))
                val cw = size.width * 0.72f
                val ch = size.height * 0.5f
                val o = Offset((size.width - cw) / 2, (size.height - ch) / 2)
                val r = CornerRadius(look.radius * unit * 0.9f)
                if (look.shadow > 0.05f) drawRoundRect(look.shadowTint.copy(alpha = 0.18f * look.shadow), o + Offset(0f, 2.dp.toPx()), Size(cw, ch), r)
                drawRoundRect(look.colors.surface, o, Size(cw, ch), r)
                val pad = cw * 0.12f
                drawCircle(look.colors.secondary.copy(alpha = 0.6f), cw * 0.07f, o + Offset(pad + cw * 0.07f, pad + cw * 0.07f))
                val lineH = ch * 0.07f
                for (i in 0 until 3) {
                    val lw = (cw - pad * 2) * (if (i == 2) 0.55f else 1f)
                    drawRoundRect(look.colors.text.copy(alpha = 0.75f), o + Offset(pad, pad + cw * 0.2f + i * lineH * 1.9f), Size(lw, lineH), CornerRadius(lineH / 2))
                }
                drawRoundRect(look.colors.accent, o + Offset(pad, ch - pad - lineH), Size(cw * 0.22f, lineH), CornerRadius(lineH / 2))
            }
            if (selected) Box(Modifier.align(Alignment.TopEnd).padding(4.dp).size(20.dp).clip(RoundedCornerShape(10.dp)).background(cs.primary), contentAlignment = Alignment.Center) {
                Icon(AppIcons.Check, null, tint = cs.onPrimary, modifier = Modifier.size(14.dp))
            }
        }
        Spacer(Modifier.height(4.dp))
        Text(label, style = MaterialTheme.typography.labelMedium, maxLines = 1, fontWeight = if (selected) FontWeight.Bold else null)
    }
}

private val QUICK_SIZES = listOf(SizeMode.Auto to AppIcons.Sparkle, SizeMode.Square to AppIcons.Square, SizeMode.Story to AppIcons.Story, SizeMode.Wide to AppIcons.Wide)

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun SizeChooser(app: AppState, modifier: Modifier = Modifier, options: List<Pair<SizeMode, ImageVector>> = QUICK_SIZES) {
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween)) {
        options.forEachIndexed { i, (mode, icon) ->
            ToggleButton(
                checked = app.prefs.size == mode,
                onCheckedChange = { vibrate(6); app.updatePrefs { it.copy(size = mode) } },
                modifier = Modifier.weight(1f).height(48.dp).semantics { contentDescription = "Size ${mode.label}" },
                shapes = when (i) {
                    0 -> ButtonGroupDefaults.connectedLeadingButtonShapes()
                    options.lastIndex -> ButtonGroupDefaults.connectedTrailingButtonShapes()
                    else -> ButtonGroupDefaults.connectedMiddleButtonShapes()
                },
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 4.dp),
            ) {
                if (mode == SizeMode.Auto) { Icon(icon, null, Modifier.size(16.dp)); Spacer(Modifier.width(4.dp)) }
                Text(mode.label, maxLines = 1, style = MaterialTheme.typography.labelLarge)
            }
        }
    }
}
