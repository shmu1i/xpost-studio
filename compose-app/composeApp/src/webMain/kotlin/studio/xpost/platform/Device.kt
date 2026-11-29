@file:OptIn(ExperimentalWasmJsInterop::class)

package studio.xpost.platform

import kotlinx.coroutines.suspendCancellableCoroutine
import org.khronos.webgl.Int8Array
import kotlin.coroutines.resume

/**
 * The visitor's operating system: "mac", "windows", "android", "ios", "linux", "chromeos" or "other".
 * User-Agent Client Hints first (Chromium), then the UA string (Safari, Firefox). iPadOS reports a
 * Mac UA, so touch + "Macintosh" counts as iOS.
 */
fun detectOs(): String = js(
    """(function () {
        if (window.__xpsOs) return window.__xpsOs;
        var ua = navigator.userAgent || '';
        var byUa = (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) ? 'ios'
            : /Android/i.test(ua) ? 'android' : /CrOS/.test(ua) ? 'chromeos' : /Mac OS X|Macintosh/.test(ua) ? 'mac'
            : /Windows/.test(ua) ? 'windows' : /Linux|X11|FreeBSD|OpenBSD/.test(ua) ? 'linux' : 'other';
        var h = ((navigator.userAgentData && navigator.userAgentData.platform) || '').toLowerCase();
        var byHint = h === 'android' ? 'android' : h === 'ios' ? 'ios' : h === 'macos' ? 'mac' : h === 'windows' ? 'windows'
            : (h === 'chrome os' || h === 'chromeos') ? 'chromeos' : h === 'linux' ? 'linux' : '';
        // A "Linux" hint with a non-Linux UA string means the UA was overridden (devtools, tests): trust the UA.
        if (!byHint || (byHint === 'linux' && byUa !== 'linux')) return byUa;
        return byHint;
    })()"""
)

/**
 * The OS accent color as "#rrggbb", or null when the browser does not expose a real one. Reads the
 * CSS system color AccentColor (on an element with accent-color: auto). Browsers that hide the OS
 * value return a fixed default (Chromium #0075FF, Firefox #0060DF); Safari always returns a static
 * blue, so it is ignored. Real values: installed web apps in desktop Chrome/Edge (Windows, ChromeOS)
 * and Firefox on Linux / macOS / Android. Chrome on Android does not expose Material You colors.
 */
fun systemAccent(): String? = js(
    """(function () {
        try {
            var o = new URLSearchParams(location.search).get('accent');
            if (o && /^[0-9a-f]{6}$/i.test(o)) return '#' + o.toLowerCase();
            if (!window.CSS || !CSS.supports('color', 'AccentColor')) return null;
            var ua = navigator.userAgent;
            if (/Safari\//.test(ua) && !/Chrome|Chromium|CriOS|Edg|Firefox|FxiOS/.test(ua)) return null;
            var el = document.createElement('span');
            el.style.cssText = 'position:absolute;visibility:hidden;accent-color:auto;color:AccentColor';
            document.body.appendChild(el);
            var c = getComputedStyle(el).color; el.remove();
            var m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c); if (!m) return null;
            var hex = '#' + [m[1], m[2], m[3]].map(function (v) { return (+v).toString(16).padStart(2, '0'); }).join('');
            if (hex === '#0075ff' || hex === '#0060df' || hex === '#000000' || hex === '#ffffff') return null;
            return hex;
        } catch (e) { return null; }
    })()"""
)

/** Sets the document's color scheme for the active app theme. `only` stops Chromium/Brave auto-dark from re-darkening it. */
fun setColorScheme(dark: Boolean): Unit = js(
    """{ var v = dark ? 'only dark' : 'only light'; document.documentElement.style.colorScheme = v;
        var m = document.querySelector('meta[name=color-scheme]'); if (m) m.setAttribute('content', v);
        document.documentElement.className = dark ? 'dark' : 'light'; }"""
)

private fun pickFileJs(accept: String, ok: (Int8Array?) -> Unit): Unit = js(
    """{
        var el = document.createElement('input'); el.type = 'file'; el.accept = accept; el.style.display = 'none';
        var done = false;
        el.addEventListener('change', function () {
            done = true; var f = el.files && el.files[0]; el.remove();
            if (!f) { ok(null); return; }
            f.arrayBuffer().then(function (b) { ok(new Int8Array(b)); }, function () { ok(null); });
        });
        document.body.appendChild(el); el.click();
    }"""
)

/** Opens the system file picker; null when nothing was picked. */
suspend fun pickFile(accept: String = "image/*"): ByteArray? = suspendCancellableCoroutine { c ->
    pickFileJs(accept) { a -> c.resume(a?.toKotlinBytes()) }
}

/** Local date-time "YYYY-MM-DDTHH:MM" (for an <input type=datetime-local>) of epoch [ms]. */
fun toLocalInput(ms: Double): String = js(
    """(function () { var d = new Date(ms); function p(n) { return String(n).padStart(2, '0'); }
        return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()); })()"""
)

/** Parses a datetime-local value as local time; NaN when invalid. */
fun fromLocalInput(s: String): Double = js("(function () { var t = new Date(s).getTime(); return isNaN(t) ? NaN : t; })()")
