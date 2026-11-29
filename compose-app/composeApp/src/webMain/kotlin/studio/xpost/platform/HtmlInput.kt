@file:OptIn(ExperimentalWasmJsInterop::class)

package studio.xpost.platform

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import studio.xpost.style.hex

/*
 * Native text fields: a real <input> laid over the Compose canvas at the position of a Compose
 * placeholder box. The browser then handles caret (incl. RTL), selection, IME, autofill, the
 * copy/paste menu and the on-screen keyboard; Compose draws only the field's chrome around it.
 */

private fun createInputJs(kind: String, placeholder: String, label: String, onInput: (String) -> Unit, onEnter: () -> Unit, onFocus: (Boolean) -> Unit, onPaste: (String) -> Boolean): JsAny = js(
    """(function () {
        var multi = kind === 'textarea';
        var el = document.createElement(multi ? 'textarea' : 'input');
        if (kind === 'url') { el.type = 'url'; el.inputMode = 'url'; el.enterKeyHint = 'go';
            el.setAttribute('autocapitalize', 'off'); el.setAttribute('autocorrect', 'off'); el.spellcheck = false; }
        else if (kind === 'count') { el.type = 'text'; el.inputMode = 'decimal'; el.enterKeyHint = 'done'; el.spellcheck = false; }
        else if (kind === 'datetime-local') { el.type = 'datetime-local'; }
        else if (!multi) { el.type = 'text'; el.enterKeyHint = 'done'; }
        el.autocomplete = 'off';
        el.dir = 'auto'; el.placeholder = placeholder; el.className = 'xps-input';
        el.setAttribute('aria-label', label || placeholder);
        el.addEventListener('input', function () { onInput(el.value); });
        el.addEventListener('change', function () { onInput(el.value); });
        el.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !multi) { e.preventDefault(); onEnter(); el.blur(); } });
        // A pasted post link opens right away (no Enter needed).
        el.addEventListener('paste', function (e) {
            var t = e.clipboardData && e.clipboardData.getData('text');
            if (t && onPaste(t)) { e.preventDefault(); el.value = t.trim(); el.blur(); }
        });
        el.addEventListener('focus', function () { onFocus(true); });
        el.addEventListener('blur', function () { onFocus(false); });
        document.body.appendChild(el);
        return el;
    })()"""
)

private fun placeJs(el: JsAny, x: Double, y: Double, w: Double, h: Double, visible: Boolean): Unit = js(
    """{ var s = el.style; s.left = x + 'px'; s.top = y + 'px'; s.width = w + 'px'; s.height = h + 'px';
        s.visibility = visible && w > 0 ? 'visible' : 'hidden'; if (!visible && document.activeElement === el) el.blur(); }"""
)

// An opaque background (the field's own color) keeps the text readable if a browser force-darkens
// the page anyway (Chromium does with a light OS theme): the box and its text are then inverted together.
private fun styleJs(el: JsAny, color: String, placeholderColor: String, fontPx: Double, bg: String, radius: Double, caret: String): Unit = js(
    """{ el.style.caretColor = caret; el.style.color = color; el.style.fontSize = fontPx + 'px'; el.style.setProperty('--ph', placeholderColor); el.style.background = bg; el.style.borderRadius = radius + 'px'; }"""
)

private fun valueJs(el: JsAny): String = js("el.value")
private fun setValueJs(el: JsAny, v: String): Unit = js("{ if (el.value !== v) el.value = v; }")
private fun removeJs(el: JsAny): Unit = js("{ el.remove(); }")
private fun focusJs(el: JsAny): Unit = js("{ try { el.focus({ preventScroll: true }); } catch (e) {} }")
private fun selectAllJs(el: JsAny): Unit = js("{ try { el.select(); } catch (e) {} }")

class HtmlInputHandle internal constructor(internal val el: JsAny) {
    fun focus() = focusJs(el)
    fun selectAll() = selectAllJs(el)
}

/**
 * Returns a modifier for the Compose box the input should cover. The input follows the box's
 * window bounds (scrolling, insets) and hides when [visible] is false (e.g. under a sheet).
 */
@Composable
fun rememberHtmlInput(
    value: String,
    onValueChange: (String) -> Unit,
    onSubmit: () -> Unit,
    placeholder: String,
    textColor: Color,
    placeholderColor: Color,
    fontSizeSp: Float,
    visible: Boolean,
    onFocusChange: (Boolean) -> Unit = {},
    kind: String = "url",
    label: String = "",
    background: Color = Color.Transparent,
    cornerRadiusDp: Float = 0f,
    caretColor: Color = textColor,
    /** Called with pasted text; return true to take it (the field then blurs). */
    onPaste: (String) -> Boolean = { false },
): Pair<Modifier, HtmlInputHandle> {
    val change = rememberUpdatedState(onValueChange)
    val submit = rememberUpdatedState(onSubmit)
    val focus = rememberUpdatedState(onFocusChange)
    val paste = rememberUpdatedState(onPaste)
    val handle = remember { HtmlInputHandle(createInputJs(kind, placeholder, label, { change.value(it) }, { submit.value() }, { focus.value(it) }, { paste.value(it) })) }
    DisposableEffect(Unit) { onDispose { removeJs(handle.el) } }
    LaunchedEffect(value) { setValueJs(handle.el, value) }
    LaunchedEffect(textColor, placeholderColor, fontSizeSp, background, caretColor) {
        styleJs(handle.el, textColor.hex(), placeholderColor.hex(), fontSizeSp.toDouble(), if (background.alpha == 0f) "transparent" else background.hex(), cornerRadiusDp.toDouble(), caretColor.hex())
    }
    val density = LocalDensity.current.density
    val vis = rememberUpdatedState(visible)
    val bounds = remember { DoubleArray(4) }
    val clipped = remember { BooleanArray(1) }
    LaunchedEffect(visible) { placeJs(handle.el, bounds[0], bounds[1], bounds[2], bounds[3], visible && !clipped[0]) }
    val mod = Modifier.onGloballyPositioned { c ->
        val b = c.boundsInWindow()
        bounds[0] = b.left / density.toDouble(); bounds[1] = b.top / density.toDouble()
        bounds[2] = b.width / density.toDouble(); bounds[3] = b.height / density.toDouble()
        // Partly scrolled out of its container (e.g. a sheet): hide instead of floating over other UI.
        clipped[0] = b.height < c.size.height - 1f || b.width < c.size.width - 1f
        placeJs(handle.el, bounds[0], bounds[1], bounds[2], bounds[3], vis.value && !clipped[0])
    }
    return mod to handle
}

fun HtmlInputHandle.currentValue(): String = valueJs(el)

/** Paste anywhere on the page (no text field focused) -> [onText]. Returns a handle for [removePasteListener]. */
fun addPasteListener(onText: (String) -> Unit): JsAny = js(
    """(function () {
        var h = function (e) {
            var a = document.activeElement;
            if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) return;
            var t = e.clipboardData && e.clipboardData.getData('text');
            if (t) { e.preventDefault(); onText(t); }
        };
        document.addEventListener('paste', h);
        return h;
    })()"""
)

fun removePasteListener(h: JsAny): Unit = js("document.removeEventListener('paste', h)")
