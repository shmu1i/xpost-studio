package studio.xpost.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.animation.togetherWith
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import studio.xpost.platform.canReadClipboard
import studio.xpost.platform.readClipboard
import studio.xpost.platform.rememberHtmlInput
import studio.xpost.platform.vibrate

@OptIn(ExperimentalMaterial3ExpressiveApi::class, ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(app: AppState) {
    val scope = rememberCoroutineScope()
    val cs = MaterialTheme.colorScheme
    var focused by remember { mutableStateOf(false) }
    // Paste anywhere on the page (no field focused, no sheet open) opens the link right away.
    androidx.compose.runtime.DisposableEffect(Unit) {
        val h = studio.xpost.platform.addPasteListener { t -> if (app.sheet == SheetKind.None && !app.drawing) { app.input = t.trim(); app.submit(t) } }
        onDispose { studio.xpost.platform.removePasteListener(h) }
    }
    Column(Modifier.fillMaxSize().background(cs.surface).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Logo()
            Spacer(Modifier.width(10.dp))
            Text("XPost Studio", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            ThemeToggle(app, tonal = true)
            Spacer(Modifier.width(6.dp))
            FilledTonalIconButton(onClick = { app.sheet = SheetKind.About }, shapes = androidx.compose.material3.IconButtonDefaults.shapes()) { Icon(AppIcons.Info, "About") }
        }
        Spacer(Modifier.height(28.dp))
        Column(Modifier.widthIn(max = 640.dp).fillMaxWidth()) {
            // Pill badge.
            Surface(shape = CircleShape, color = cs.tertiaryContainer, contentColor = cs.onTertiaryContainer) {
                Row(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(AppIcons.Sparkle, null, Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Full text, never cut off", style = MaterialTheme.typography.labelLarge)
                }
            }
            Spacer(Modifier.height(14.dp))
            Text("Turn any post into a picture", style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(10.dp))
            Text("Paste a link from X. We'll design it for you.", style = MaterialTheme.typography.bodyLarge, color = cs.onSurfaceVariant)
            Spacer(Modifier.height(22.dp))

            // The link field: Compose draws the pill, a native <input> sits inside it.
            val (inputMod, _) = rememberHtmlInput(
                value = app.input,
                onValueChange = { v ->
                    val jump = v.length - app.input.length > 8
                    app.input = v; app.inputError = null
                    // Text dropped / autofilled in one go (not typed): open it like a paste.
                    if (jump && studio.xpost.data.parsePostId(v) != null) app.submit(v)
                },
                onSubmit = { app.submit() },
                placeholder = "x.com/…/status/…", textColor = cs.onSurface, placeholderColor = cs.onSurfaceVariant.copy(alpha = 0.8f),
                fontSizeSp = 17f, visible = app.sheet == SheetKind.None && !app.drawing, onFocusChange = { focused = it }, background = cs.surfaceContainerHigh, cornerRadiusDp = 24f,
                caretColor = cs.primary,
                onPaste = { t -> if (studio.xpost.data.parsePostId(t) != null) { app.input = t.trim(); app.submit(t); true } else false },
            )
            val borderW by androidx.compose.animation.core.animateDpAsState(if (focused) 2.dp else 1.dp, label = "field-border")
            val borderC by androidx.compose.animation.animateColorAsState(if (app.inputError != null) cs.error else if (focused) cs.primary else cs.outlineVariant, label = "field-color")
            val lift by androidx.compose.animation.core.animateFloatAsState(if (focused) 1.015f else 1f, androidx.compose.animation.core.spring(dampingRatio = 0.6f, stiffness = 500f), label = "field-lift")
            Surface(
                shape = CircleShape, color = cs.surfaceContainerHigh,
                modifier = Modifier.fillMaxWidth().height(64.dp).graphicsLayer { scaleX = lift; scaleY = lift }.border(borderW, borderC, CircleShape),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(start = 20.dp, end = 8.dp)) {
                    Icon(AppIcons.Link, null, tint = cs.onSurfaceVariant, modifier = Modifier.size(22.dp))
                    Spacer(Modifier.width(10.dp))
                    Box(Modifier.weight(1f).height(48.dp).then(inputMod).semantics { contentDescription = "Post link" })
                    FilledIconButton(
                        onClick = { vibrate(8); app.submit() }, modifier = Modifier.size(48.dp),
                        shapes = androidx.compose.material3.IconButtonDefaults.shapes(),
                    ) { Icon(AppIcons.Arrow, "Make picture") }
                }
            }
            app.inputError?.let {
                Spacer(Modifier.height(8.dp))
                Text(it, color = cs.error, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 8.dp))
            }
            Spacer(Modifier.height(14.dp))
            if (canReadClipboard()) {
                Button(
                    onClick = {
                        vibrate(10)
                        scope.launch {
                            val t = readClipboard()
                            if (t.isNullOrBlank()) app.inputError = "Your clipboard is empty, or the browser didn't allow pasting. Long-press the box above and choose Paste."
                            else { app.input = t.trim(); app.submit(t) }
                        }
                    },
                    modifier = Modifier.fillMaxWidth().height(60.dp), shapes = ButtonDefaults.shapes(),
                    contentPadding = ButtonDefaults.contentPaddingFor(60.dp),
                ) {
                    Icon(AppIcons.Paste, null, modifier = Modifier.size(24.dp))
                    Spacer(Modifier.width(10.dp))
                    Text("Paste link", style = MaterialTheme.typography.titleMedium)
                }
            }
            Spacer(Modifier.height(8.dp))
            Text(
                if (studio.xpost.platform.isTouch()) "Tip: a pasted link opens right away." else "Tip: just press Ctrl+V (⌘V) anywhere on this page.",
                style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant, modifier = Modifier.align(Alignment.CenterHorizontally),
            )
            TextButton(onClick = { vibrate(8); app.newDraft() }, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                Icon(AppIcons.Plus, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("No link? Start from a blank post")
            }

            if (app.recents.isNotEmpty()) {
                Spacer(Modifier.height(24.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Recent", style = MaterialTheme.typography.titleSmall, color = cs.onSurfaceVariant, modifier = Modifier.weight(1f))
                    TextButton(onClick = { studio.xpost.data.Recents.clear(); app.recents = emptyList() }) { Text("Clear") }
                }
                Spacer(Modifier.height(4.dp))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (r in app.recents) RecentRow(app, r)
                }
            } else {
                Spacer(Modifier.height(24.dp))
                HowItWorks()
            }
            Spacer(Modifier.height(36.dp))
            // Quiet footer: the project is open source.
            Row(
                Modifier.align(Alignment.CenterHorizontally).clip(RoundedCornerShape(20.dp)).clickable { studio.xpost.platform.openUrl(GITHUB) }
                    .padding(horizontal = 14.dp, vertical = 8.dp).semantics { contentDescription = "Open source on GitHub" },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(AppIcons.Star, null, tint = cs.onSurfaceVariant, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text("Open source on GitHub · star it if you like it", style = MaterialTheme.typography.labelMedium, color = cs.onSurfaceVariant)
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun RecentRow(app: AppState, r: studio.xpost.data.Recent) {
    val cs = MaterialTheme.colorScheme
    Surface(
        shape = RoundedCornerShape(20.dp), color = cs.surfaceContainerLow,
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).clickable { vibrate(8); app.open(r.id, push = true) },
    ) {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            val bmp = r.avatar?.let { app.images.bitmap(it) }
            Box(Modifier.size(44.dp).clip(CircleShape).background(cs.surfaceContainerHighest), contentAlignment = Alignment.Center) {
                if (bmp != null) Image(BitmapPainter(bmp, filterQuality = FilterQuality.High), null, Modifier.size(44.dp), contentScale = ContentScale.Crop)
                else Text(r.name.take(1).uppercase(), fontWeight = FontWeight.Bold)
            }
            androidx.compose.runtime.LaunchedEffect(r.avatar) { r.avatar?.let { app.images.load(it) } }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(r.name, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(r.snippet.ifBlank { "@" + r.handle }, style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            IconButton(onClick = { app.removeRecent(r.id) }) { Icon(AppIcons.Close, "Remove", tint = cs.onSurfaceVariant, modifier = Modifier.size(18.dp)) }
        }
    }
}

/** Three tonal cards: how it works, in one glance. */
@Composable
private fun HowItWorks() {
    val cs = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().height(androidx.compose.foundation.layout.IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Bento(AppIcons.Link, "Copy", "Share → Copy link in X", cs.primaryContainer, cs.onPrimaryContainer, Modifier.weight(1f))
        Bento(AppIcons.Paste, "Paste", "We design it to match", cs.secondaryContainer, cs.onSecondaryContainer, Modifier.weight(1f))
        Bento(AppIcons.Save, "Save", "One tap to photos", cs.tertiaryContainer, cs.onTertiaryContainer, Modifier.weight(1f))
    }
    Spacer(Modifier.height(12.dp))
    Text("Long posts, threads and articles are always shown in full.", style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant, textAlign = TextAlign.Start)
}

@Composable
private fun Bento(icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, body: String, bg: androidx.compose.ui.graphics.Color, fg: androidx.compose.ui.graphics.Color, modifier: Modifier) {
    Surface(shape = RoundedCornerShape(24.dp), color = bg, contentColor = fg, modifier = modifier.fillMaxHeight()) {
        Column(Modifier.padding(14.dp)) {
            Box(Modifier.size(36.dp).clip(RoundedCornerShape(12.dp)).background(fg.copy(alpha = 0.12f)), contentAlignment = Alignment.Center) {
                Icon(icon, null, Modifier.size(20.dp))
            }
            Spacer(Modifier.height(10.dp))
            Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(2.dp))
            Text(body, style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
fun Logo(size: androidx.compose.ui.unit.Dp = 32.dp) {
    val cs = MaterialTheme.colorScheme
    Box(Modifier.size(size).clip(RoundedCornerShape(size * 0.3f)).background(cs.primary), contentAlignment = Alignment.Center) {
        Box(Modifier.size(size * 0.58f, size * 0.44f).clip(RoundedCornerShape(size * 0.1f)).background(cs.onPrimary.copy(alpha = 0.95f)), contentAlignment = Alignment.Center) {
            Column(verticalArrangement = Arrangement.spacedBy(size * 0.06f)) {
                Box(Modifier.size(size * 0.34f, size * 0.06f).background(cs.primary))
                Box(Modifier.size(size * 0.22f, size * 0.06f).background(cs.primary))
            }
        }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun ThemeToggle(app: AppState, tonal: Boolean = false) {
    val onClick = {
        val next = if (app.dark) "light" else "dark"
        app.updatePrefs { it.copy(appTheme = next) }
    }
    val content: @Composable () -> Unit = {
        androidx.compose.animation.AnimatedContent(
            app.dark,
            transitionSpec = {
                (androidx.compose.animation.fadeIn() + androidx.compose.animation.scaleIn(initialScale = 0.6f)) togetherWith
                    (androidx.compose.animation.fadeOut() + androidx.compose.animation.scaleOut(targetScale = 0.6f))
            },
            label = "theme-icon",
        ) { d -> Icon(if (d) AppIcons.Sun else AppIcons.Moon, if (d) "Light mode" else "Dark mode") }
    }
    if (tonal) FilledTonalIconButton(onClick = onClick, shapes = androidx.compose.material3.IconButtonDefaults.shapes()) { content() }
    else IconButton(onClick = onClick) { content() }
}
