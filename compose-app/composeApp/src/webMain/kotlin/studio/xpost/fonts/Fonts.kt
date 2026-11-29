package studio.xpost.fonts

import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.platform.Font
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import studio.xpost.platform.nowMs
import studio.xpost.platform.reportNum
import studio.xpost.res.Res
import studio.xpost.text.codePoints

/**
 * Fonts are bundled (never fetched from a third-party CDN) so the on-screen card and the
 * exported PNG render identically. Skia on wasm cannot see the OS fonts at all.
 *
 *  - Inter (Latin subset, Regular + Bold) is the card's primary family.
 *  - Noto Sans Hebrew (Regular + Bold) is registered as a *fallback* via Resolver.preload(),
 *    which is how Compose for Web resolves glyphs missing from the primary family.
 *  - Noto Color Emoji (COLRv1) is split into 11 unicode-range chunks; only the chunks whose
 *    code points occur in the post are fetched, after first paint.
 */
class AppFonts(val card: FontFamily)

object FontLoader {
    private val loadedChunks = mutableSetOf<Int>()

    suspend fun loadBase(resolver: FontFamily.Resolver): AppFonts = coroutineScope {
        val t0 = nowMs()
        val files = listOf("inter_regular", "inter_bold", "noto_sans_hebrew_regular", "noto_sans_hebrew_bold")
        val bytes = files.map { f -> async { Res.readBytes("files/fonts/$f.ttf") } }.awaitAll()
        val inter = FontFamily(
            Font("inter-400", bytes[0], FontWeight.Normal),
            Font("inter-700", bytes[1], FontWeight.Bold),
        )
        val hebrew = FontFamily(
            Font("noto-hebrew-400", bytes[2], FontWeight.Normal),
            Font("noto-hebrew-700", bytes[3], FontWeight.Bold),
        )
        resolver.preload(inter)
        resolver.preload(hebrew)
        reportNum("fontsBaseMs", nowMs() - t0)
        AppFonts(inter)
    }

    /** Indices of emoji chunks needed to render [text]. */
    fun chunksFor(text: String): Set<Int> {
        val out = mutableSetOf<Int>()
        val cps = codePoints(text).toList()
        for ((i, cp) in cps.withIndex()) {
            if (cp < 0x2000) {
                // '#', '*', digits, ©, ® are text by default; only emoji when followed by VS16 / keycap.
                val next = cps.getOrNull(i + 1)
                if (next != 0xFE0F && next != 0x20E3) continue
            }
            for ((ci, ranges) in EMOJI_CHUNK_RANGES.withIndex()) {
                var k = 0
                while (k < ranges.size) {
                    if (cp >= ranges[k] && cp <= ranges[k + 1]) { out += ci; break }
                    k += 2
                }
            }
        }
        return out
    }

    private const val MATH = -1 // pseudo-chunk: Mathematical Alphanumeric Symbols (𝕏, 𝐛𝐨𝐥𝐝 "fonts" people paste into posts)

    /**
     * Fetches and registers (as fallback) the emoji chunks / symbol fonts [text] needs, BEFORE the
     * text is drawn: any glyph still unresolved at draw time makes Compose 1.12 fetch a Noto font
     * from fonts.gstatic.com on its own. Returns the chunks newly loaded.
     */
    suspend fun ensureEmoji(resolver: FontFamily.Resolver, text: String): Set<Int> = coroutineScope {
        val wanted = chunksFor(text) + (if (codePoints(text).any { it in 0x1D400..0x1D7FF }) setOf(MATH) else emptySet())
        val need = wanted - loadedChunks
        if (need.isEmpty()) return@coroutineScope emptySet()
        val t0 = nowMs()
        need.map { i -> async { i to Res.readBytes(if (i == MATH) "files/fonts/noto_sans_math_alnum.ttf" else "files/emoji/emoji_$i.ttf") } }.awaitAll().forEach { (i, b) ->
            resolver.preload(FontFamily(Font(if (i == MATH) "noto-math" else "noto-emoji-$i", b)))
            loadedChunks += i
        }
        reportNum("fontsEmojiMs", nowMs() - t0)
        need
    }
}
