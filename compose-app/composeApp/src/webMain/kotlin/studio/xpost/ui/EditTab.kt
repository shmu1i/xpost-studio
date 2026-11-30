package studio.xpost.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import studio.xpost.data.edited
import studio.xpost.data.isDraft
import studio.xpost.model.VerifiedKind
import studio.xpost.platform.fromLocalInput
import studio.xpost.platform.pickFile
import studio.xpost.platform.rememberHtmlInput
import studio.xpost.platform.toLocalInput
import studio.xpost.platform.vibrate
import studio.xpost.text.parseCount

/** "Edit post": text, author, date, numbers and photo. Native inputs (HtmlInput) handle RTL text and IMEs. */
@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
internal fun EditTab(app: AppState) {
    val orig = app.session.post ?: return
    val e = app.edits
    val post = orig.edited(e)
    val cs = MaterialTheme.colorScheme
    val scope = rememberCoroutineScope()
    val draft = isDraft(orig.id)
    Text(
        if (draft) "This post is made by hand. Write anything you like." else "Fix a typo or fill in what X didn't send. Changes only affect your picture; the file notes that it was edited.",
        style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant,
    )
    Spacer(Modifier.height(12.dp))
    Field(app, "Post text", e?.text ?: orig.text, "What's happening?", "textarea", 168.dp) { v -> app.updateEdits { it.copy(text = v) } }
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.weight(1f)) { Field(app, "Name", e?.name ?: orig.author.name, "Name", "text") { v -> app.updateEdits { it.copy(name = v) } } }
        Box(Modifier.weight(1f)) { Field(app, "Handle", "@" + (e?.handle ?: orig.author.handle), "@handle", "text") { v -> app.updateEdits { it.copy(handle = v.trim().removePrefix("@").replace(" ", "")) } } }
    }
    Field(app, "Date and time", post.createdAt?.let { toLocalInput(it.toDouble()) } ?: "", "", "datetime-local") { v ->
        val t = fromLocalInput(v)
        if (!t.isNaN()) app.updateEdits { it.copy(date = t.toLong()) }
    }
    Label("Numbers")
    val m = post.metrics
    val counts = listOf(
        Triple("Replies", m.replies) { n: Long -> app.updateEdits { it.copy(replies = n) } },
        Triple("Reposts", m.reposts) { n: Long -> app.updateEdits { it.copy(reposts = n) } },
        Triple("Likes", m.likes) { n: Long -> app.updateEdits { it.copy(likes = n) } },
        Triple("Bookmarks", m.bookmarks) { n: Long -> app.updateEdits { it.copy(bookmarks = n) } },
        Triple("Views", m.views) { n: Long -> app.updateEdits { it.copy(views = n) } },
    )
    for (row in counts.chunked(2)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            for ((label, v, set) in row) Box(Modifier.weight(1f)) {
                Field(app, label, v?.toString() ?: "", "e.g. 1.2K", "count") { s -> parseCount(s)?.takeIf { it >= 0 }?.let(set) }
            }
            if (row.size == 1) Spacer(Modifier.weight(1f))
        }
    }
    Label("Photo")
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        FilledTonalButton(onClick = {
            scope.launch {
                val bytes = pickFile("image/*") ?: return@launch
                val key = app.images.putLocal(bytes)
                if (key == null) { app.snackbar = "Couldn't read that picture"; return@launch }
                app.updateEdits { it.copy(avatar = key) }
                app.session.recomputePalette(orig.edited(app.edits))
            }
        }, shapes = ButtonDefaults.shapes()) { Icon(AppIcons.Photo, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Choose photo") }
        if (e?.avatar != null && !draft) TextButton(onClick = { app.updateEdits { it.copy(avatar = null) }; app.session.recomputePalette(orig.edited(app.edits)) }) { Text("Use the original") }
    }
    Spacer(Modifier.height(10.dp))
    Label("Badge")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for ((k, label) in listOf(VerifiedKind.None to "None", VerifiedKind.Blue to "Blue", VerifiedKind.Gold to "Gold", VerifiedKind.Grey to "Grey")) {
            FilterChip(selected = post.author.verified == k, onClick = { vibrate(6); app.updateEdits { it.copy(verified = k) } }, label = { Text(label) })
        }
    }
    Spacer(Modifier.height(14.dp))
    OutlinedButton(onClick = { vibrate(8); app.clearEdits() }, enabled = e != null && (!draft || e != studio.xpost.data.Drafts.starter().copy(date = e.date)), shapes = ButtonDefaults.shapes()) {
        Icon(AppIcons.Reset, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text(if (draft) "Start over" else "Restore the original post")
    }
}

/** A labelled native text field drawn as an M3-style box. */
@Composable
internal fun Field(app: AppState, label: String, value: String, placeholder: String, kind: String, height: Dp = 52.dp, onChange: (String) -> Unit) {
    val cs = MaterialTheme.colorScheme
    var focused by remember { mutableStateOf(false) }
    // The field owns its text while focused (the model may normalise it, e.g. the handle).
    var local by remember(label) { mutableStateOf(value) }
    if (!focused && local != value) local = value
    val (mod, _) = rememberHtmlInput(
        value = local, onValueChange = { local = it; onChange(it) }, onSubmit = {}, placeholder = placeholder,
        textColor = cs.onSurface, placeholderColor = cs.onSurfaceVariant.copy(alpha = 0.8f), fontSizeSp = 16f,
        visible = app.sheet == SheetKind.Customize && !app.drawing, onFocusChange = { focused = it }, kind = kind, label = label, background = cs.surfaceContainerHighest, cornerRadiusDp = 10f,
    )
    Column(Modifier.fillMaxWidth().padding(bottom = 10.dp)) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = if (focused) cs.primary else cs.onSurfaceVariant, modifier = Modifier.padding(start = 4.dp, bottom = 4.dp))
        Surface(
            shape = RoundedCornerShape(14.dp), color = cs.surfaceContainerHighest,
            modifier = Modifier.fillMaxWidth().height(height).border(if (focused) 2.dp else 1.dp, if (focused) cs.primary else cs.outlineVariant, RoundedCornerShape(14.dp)),
        ) {
            Box(Modifier.fillMaxWidth().height(height).padding(horizontal = if (kind == "textarea") 2.dp else 10.dp, vertical = if (kind == "textarea") 2.dp else 0.dp).then(mod).semantics { contentDescription = label })
        }
    }
}
