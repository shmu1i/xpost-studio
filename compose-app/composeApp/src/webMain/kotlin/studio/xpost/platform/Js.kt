@file:OptIn(ExperimentalWasmJsInterop::class)

package studio.xpost.platform

import kotlinx.coroutines.suspendCancellableCoroutine
import org.khronos.webgl.Int8Array
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

// Browser interop shared by the wasmJs target and the js (compatibility) target: js("...") bodies
// work in both. Promises are bridged with callbacks so no target-specific Promise API is needed.

fun queryParam(name: String): String? = js("new URLSearchParams(location.search).get(name)")

fun locationPath(): String = js("location.pathname")

fun replaceUrl(url: String): Unit = js("history.replaceState(null, '', url)")

fun pushUrl(url: String): Unit = js("history.pushState(null, '', url)")

fun onPopState(cb: () -> Unit): Unit = js("window.addEventListener('popstate', function () { cb(); })")

fun storageGet(key: String): String? = js("(function () { try { return localStorage.getItem(key); } catch (e) { return null; } })()")

fun storageSet(key: String, value: String?): Unit = js("{ try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch (e) {} }")

/** Publishes a value on `window.__xps` for automated tests (and humans in devtools). */
fun report(key: String, value: String): Unit = js("{ if (!window.__xps) window.__xps = {}; window.__xps[key] = value; }")

fun reportNum(key: String, value: Double): Unit = js("{ if (!window.__xps) window.__xps = {}; window.__xps[key] = value; }")

fun nowMs(): Double = js("performance.now()")

fun epochMs(): Double = js("Date.now()")

fun takeCommand(): String? = js("(function () { var c = window.__xpsCmd; window.__xpsCmd = null; return c == null ? null : c; })()")

fun prefersDark(): Boolean = js("!!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches)")

fun onPrefersDarkChange(cb: (Boolean) -> Unit): Unit = js("{ if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function (e) { cb(e.matches); }); }")

fun setThemeColor(color: String, dark: Boolean): Unit = js(
    """{ var m = document.querySelector('meta[name=theme-color]'); if (m) m.setAttribute('content', color);
        document.documentElement.style.background = color; if (document.body) document.body.style.background = color; }"""
)

fun vibrate(ms: Int): Unit = js("{ try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }")

fun isIos(): Boolean = js("/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)")

fun isTouch(): Boolean = js("('ontouchstart' in window) || navigator.maxTouchPoints > 0")

fun deviceMemoryGb(): Double = js("(navigator.deviceMemory || 4)")

fun viewportWidth(): Int = js("Math.round(window.innerWidth)")

fun viewportHeight(): Int = js("Math.round(window.innerHeight)")

fun browserLang(): String? = js("(navigator.language || null)")

fun timeZone(): String? = js("(function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch (e) { return null; } })()")

/** Minutes east of UTC at [ms] in the viewer's zone. */
fun tzOffsetMinutes(ms: Double): Int = js("-new Date(ms).getTimezoneOffset()")

fun currentYear(): Int = js("new Date().getFullYear()")

fun randomId(len: Int): String = js(
    """(function () { var a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'; var b = new Uint8Array(len);
        crypto.getRandomValues(b); var s = ''; for (var i = 0; i < len; i++) s += a[b[i] & 63]; return s; })()"""
)

fun removeBootSplash(): Unit = js("{ var l = document.getElementById('boot'); if (l) { l.classList.add('gone'); setTimeout(function () { l.remove(); }, 260); } }")

fun openUrl(url: String): Unit = js("window.open(url, '_blank', 'noopener')")

/** Hands a mailto: link to the mail app (no empty tab). */
fun openMailto(url: String): Unit = js("{ var a = document.createElement('a'); a.href = url; document.body.appendChild(a); a.click(); a.remove(); }")

/** The host the app is served from (e.g. "example.org" or "localhost:8090"). */
fun locationHost(): String = js("location.host")

fun encodeUriComponent(s: String): String = js("encodeURIComponent(s)")

// ---------------------------------------------------------------------------------- fetch

private fun fetchTextJs(url: String, method: String, body: String?, ok: (Int, String) -> Unit, err: (String) -> Unit): Unit = js(
    """{
        var opts = { method: method, headers: {} };
        if (body != null) { opts.body = body; opts.headers['Content-Type'] = 'application/json'; }
        fetch(url, opts).then(function (r) { return r.text().then(function (t) { ok(r.status, t); }); })
            .catch(function (e) { err(String(e && e.message || e)); });
    }"""
)

class HttpText(val status: Int, val body: String)

suspend fun fetchText(url: String, method: String = "GET", body: String? = null): HttpText = suspendCancellableCoroutine { c ->
    fetchTextJs(url, method, body, { s, t -> c.resume(HttpText(s, t)) }, { e -> c.resumeWithException(RuntimeException(e)) })
}

private fun fetchBytesJs(url: String, ok: (Int8Array) -> Unit, err: (String) -> Unit): Unit = js(
    """{
        fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
            .then(function (b) { ok(new Int8Array(b)); }).catch(function (e) { err(String(e && e.message || e)); });
    }"""
)

suspend fun fetchBytes(url: String): ByteArray = suspendCancellableCoroutine { c ->
    fetchBytesJs(url, { a -> c.resume(a.toKotlinBytes()) }, { e -> c.resumeWithException(RuntimeException(e)) })
}

/** The JSON that index.html started fetching before the app loaded (same request key), if any. */
private fun prefetchedJs(key: String, ok: (String?) -> Unit): Unit = js(
    """{
        var p = window.__xpsPrefetch;
        if (!p || p.key !== key) { ok(null); return; }
        window.__xpsPrefetch = null;
        p.text.then(function (t) { ok(t); }, function () { ok(null); });
    }"""
)

suspend fun takePrefetched(key: String): String? = suspendCancellableCoroutine { c -> prefetchedJs(key) { c.resume(it) } }

// ------------------------------------------------------------------------------ clipboard

private fun readClipboardJs(ok: (String?) -> Unit): Unit = js(
    """{ try { navigator.clipboard.readText().then(function (t) { ok(t); }, function () { ok(null); }); } catch (e) { ok(null); } }"""
)

suspend fun readClipboard(): String? = suspendCancellableCoroutine { c -> readClipboardJs { c.resume(it) } }

fun canReadClipboard(): Boolean = js("!!(navigator.clipboard && navigator.clipboard.readText)")

// ----------------------------------------------------------------------------------- misc

/** Copies Kotlin bytes into a JS typed array (a copy on Wasm; a cast on JS, where ByteArray is an Int8Array). */
expect fun ByteArray.toJsBytes(): Int8Array

expect fun Int8Array.toKotlinBytes(): ByteArray

/** Hashed URL of a bundled resource (from the build's asset map), or null in dev builds. */
fun assetUrl(path: String): String? = js("(window.__xpsAssets && window.__xpsAssets[path]) || null")
