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
    Column(Modifier.fillMaxSize().background(cs.surface).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth().widthIn(max = 560.dp).padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Logo()
            Spacer(Modifier.width(10.dp))
            Text("XPost Studio", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            ThemeToggle(app)
            IconButton(onClick = { app.sheet = SheetKind.About }) { Icon(AppIcons.Info, "About") }
        }
        Spacer(Modifier.height(36.dp))
        Column(Modifier.fillMaxWidth().widthIn(max = 560.dp)) {
            Text("Turn any post into a picture", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(8.dp))
            Text("Paste a link from X. We'll design it for you — full text, never cut off.", style = MaterialTheme.typography.bodyLarge, color = cs.onSurfaceVariant)
            Spacer(Modifier.height(24.dp))

            // The link field: Compose draws the frame, a native <input> sits inside it.
            val (inputMod, _) = rememberHtmlInput(
                value = app.input, onValueChange = { app.input = it; app.inputError = null }, onSubmit = { app.submit() },
                placeholder = "x.com/…/status/…", textColor = cs.onSurface, placeholderColor = cs.onSurfaceVariant.copy(alpha = 0.8f),
                fontSizeSp = 17f, visible = app.sheet == SheetKind.None && !app.drawing, onFocusChange = { focused = it }, background = cs.surfaceContainerHigh, cornerRadiusDp = 24f,
            )
            Surface(
                shape = RoundedCornerShape(28.dp), color = cs.surfaceContainerHigh,
                modifier = Modifier.fillMaxWidth().height(64.dp).border(if (focused) 2.dp else 1.dp, if (app.inputError != null) cs.error else if (focused) cs.primary else cs.outlineVariant, RoundedCornerShape(28.dp)),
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

            Spacer(Modifier.height(4.dp))
            TextButton(onClick = { vibrate(8); app.newDraft() }, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                Icon(AppIcons.Plus, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("No link? Start from a blank post")
            }

            if (app.recents.isNotEmpty()) {
                Spacer(Modifier.height(32.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Recent", style = MaterialTheme.typography.titleSmall, color = cs.onSurfaceVariant, modifier = Modifier.weight(1f))
                    TextButton(onClick = { studio.xpost.data.Recents.clear(); app.recents = emptyList() }) { Text("Clear") }
                }
                Spacer(Modifier.height(4.dp))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (r in app.recents) RecentRow(app, r)
                }
            } else {
                Spacer(Modifier.height(36.dp))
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

@Composable
private fun HowItWorks() {
    val cs = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Step("1", "Copy a post's link", "In X, tap Share → Copy link. Or share it straight to this app.")
        Step("2", "Paste it here", "We pick colors, size and background to match the post.")
        Step("3", "Save", "One tap to save to your photos or share it anywhere.")
    }
    Spacer(Modifier.height(12.dp))
    Text("Long posts, threads and articles are always shown in full.", style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant, textAlign = TextAlign.Start)
}

@Composable
private fun Step(n: String, title: String, body: String) {
    val cs = MaterialTheme.colorScheme
    Row(verticalAlignment = Alignment.Top) {
        Box(Modifier.size(32.dp).clip(CircleShape).background(cs.secondaryContainer), contentAlignment = Alignment.Center) {
            Text(n, color = cs.onSecondaryContainer, fontWeight = FontWeight.Bold)
        }
        Spacer(Modifier.width(12.dp))
        Column {
            Text(title, style = MaterialTheme.typography.titleSmall)
            Text(body, style = MaterialTheme.typography.bodyMedium, color = cs.onSurfaceVariant)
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

@Composable
fun ThemeToggle(app: AppState) {
    IconButton(onClick = {
        val next = if (app.dark) "light" else "dark"
        app.updatePrefs { it.copy(appTheme = next) }
    }) { Icon(if (app.dark) AppIcons.Sun else AppIcons.Moon, if (app.dark) "Light mode" else "Dark mode") }
}
