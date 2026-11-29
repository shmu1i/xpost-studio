@file:OptIn(ExperimentalWasmJsInterop::class)

package studio.xpost.platform

import org.khronos.webgl.Int8Array

// Shared by the wasmJs target and the js (compatibility fallback) target: js("...") bodies work in both.

fun queryParam(name: String): String? = js("new URLSearchParams(location.search).get(name)")

/** Publishes a value on `window.__xps` so Playwright (and humans in devtools) can read spike results. */
fun report(key: String, value: String): Unit = js("{ if (!window.__xps) window.__xps = {}; window.__xps[key] = value; }")

fun reportNum(key: String, value: Double): Unit = js("{ if (!window.__xps) window.__xps = {}; window.__xps[key] = value; }")

fun nowMs(): Double = js("performance.now()")

fun takeCommand(): String? = js("(function () { var c = window.__xpsCmd; window.__xpsCmd = null; return c == null ? null : c; })()")

fun randomUuid(): String = js("(crypto.randomUUID ? crypto.randomUUID() : String(Date.now()))")

fun jsHeapUsed(): Double = js("(performance.memory ? performance.memory.usedJSHeapSize : -1)")

fun downloadBytes(bytes: Int8Array, name: String, mime: String): Unit = js(
    """{
        var blob = new Blob([bytes], { type: mime });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
    }"""
)

fun removeBootSplash(): Unit = js("{ var l = document.getElementById('boot'); if (l) l.remove(); }")

/** Copies Kotlin bytes into a JS typed array (a copy on Wasm; a no-op cast on JS, where ByteArray is an Int8Array). */
expect fun ByteArray.toJsBytes(): Int8Array
