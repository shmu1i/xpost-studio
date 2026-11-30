package studio.xpost.fonts

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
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
 * exported image render identically. Skia on wasm cannot see the OS fonts at all.
 *
 *  - Inter (Latin subset, Regular + Bold) is the primary family for the card and the app.
 *  - Noto Sans Hebrew (Regular + Bold) is registered as a fallback via Resolver.preload().
 *  - Emoji are split into unicode-range chunks; only the chunks a post needs are fetched.
 * index.html starts downloading the base fonts in parallel with the wasm, and the build gives
 * every font file a content-hashed URL (see build-site.mjs), so repeat visits hit the cache.
 */
class AppFonts(val card: FontFamily)

/** Optional card fonts, downloaded when picked. Rubik and Frank Ruhl Libre include Hebrew; the others fall back to Noto Sans Hebrew. */
enum class CardFont(val id: String, val label: String, val file: String?) {
    Inter("inter", "Modern", null),
    Rubik("rubik", "Rounded", "rubik"),
    Serif("serif", "Classic serif", "frank_ruhl"),
    Mono("mono", "Typewriter", "jetbrains_mono");

    companion object { fun of(id: String?) = entries.firstOrNull { it.id == id } }
}

object FontLoader {
    private val loadedChunks = mutableSetOf<Int>()

    /** Bumped whenever a font is registered: text drawn before and after may differ (exports key on it). */
    var version by androidx.compose.runtime.mutableIntStateOf(0)
        private set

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
        version++
        reportNum("fontsBaseMs", nowMs() - t0)
        AppFonts(inter)
    }

    private val families = mutableMapOf<CardFont, FontFamily>()

    fun loaded(f: CardFont): FontFamily? = families[f]

    /** Loads (once) and returns the family for [f]; null for the base font. */
    suspend fun cardFont(resolver: FontFamily.Resolver, f: CardFont): FontFamily? = coroutineScope {
        val file = f.file ?: return@coroutineScope null
        families[f]?.let { return@coroutineScope it }
        val (r, b) = listOf("regular", "bold").map { w -> async { Res.readBytes("files/fonts/${file}_$w.ttf") } }.awaitAll()
        val fam = FontFamily(Font("${f.id}-400", r, FontWeight.Normal), Font("${f.id}-700", b, FontWeight.Bold))
        resolver.preload(fam)
        families[f] = fam
        version++
        fam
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
     * text is drawn: any glyph still unresolved at draw time makes Compose fetch a font from
     * fonts.gstatic.com on its own. Returns the chunks newly loaded.
     */
    suspend fun ensureGlyphs(resolver: FontFamily.Resolver, text: String): Set<Int> = coroutineScope {
        val wanted = chunksFor(text) + (if (codePoints(text).any { it in 0x1D400..0x1D7FF }) setOf(MATH) else emptySet())
        val need = wanted - loadedChunks
        if (need.isEmpty()) return@coroutineScope emptySet()
        val t0 = nowMs()
        need.map { i -> async { i to Res.readBytes(if (i == MATH) "files/fonts/noto_sans_math_alnum.ttf" else "files/emoji/emoji_$i.ttf") } }.awaitAll().forEach { (i, b) ->
            resolver.preload(FontFamily(Font(if (i == MATH) "noto-math" else "emoji-$i", b)))
            loadedChunks += i
        }
        version++
        reportNum("fontsEmojiMs", nowMs() - t0)
        need
    }
}
