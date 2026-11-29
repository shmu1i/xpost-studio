package studio.xpost.data

import kotlinx.serialization.json.Json
import studio.xpost.model.ExportResponse
import studio.xpost.model.TweetResponse
import studio.xpost.platform.fetchText
import studio.xpost.platform.takePrefetched

val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true; encodeDefaults = true }

/** Default request shape. index.html prefetches exactly this URL for `?id=` so the first load is instant. */
object Defaults {
    const val QUOTE_DEPTH = 3
    const val ANCESTORS = 20
}

class ApiError(message: String, val status: Int) : Exception(message)

/** The app is served by the Worker, so the API is same-origin. `?api=<origin>` points a local build elsewhere. */
class Api(private val base: String) {
    fun tweetPath(id: String, quoteDepth: Int = Defaults.QUOTE_DEPTH, ancestors: Int = Defaults.ANCESTORS, thread: Boolean = true) =
        "/api/tweet/$id?quoteDepth=$quoteDepth&ancestors=$ancestors" + if (thread) "&thread=1" else ""

    suspend fun tweet(id: String, quoteDepth: Int = Defaults.QUOTE_DEPTH, ancestors: Int = Defaults.ANCESTORS, thread: Boolean = true): TweetResponse {
        val path = tweetPath(id, quoteDepth, ancestors, thread)
        val pre = takePrefetched(path)
        val body: String
        val status: Int
        if (pre != null) { body = pre; status = 200 } else {
            val r = try { fetchText(base + path) } catch (e: Throwable) {
                throw ApiError("Couldn't reach the server. Check your connection and try again.", 0)
            }
            body = r.body; status = r.status
        }
        val res = try { json.decodeFromString(TweetResponse.serializer(), body) } catch (e: Throwable) {
            throw ApiError("Something went wrong loading that post. Please try again.", status)
        }
        if (!res.ok || res.post == null) {
            val st = res.status ?: status
            // The API words its errors for people (and says why a post is unavailable): show them as is.
            res.error?.takeIf { it.isNotBlank() && st in 400..499 }?.let { throw ApiError(it, st) }
            throw ApiError(
                when (st) {
                    404 -> "Couldn't find that post. It may be deleted or private — check the link."
                    400 -> "That doesn't look like a post link. Copy the link from X and try again."
                    else -> "X didn't answer right now. Please try again in a moment."
                }, st,
            )
        }
        return res
    }

    fun media(url: String): String = "$base/api/media?url=" + encode(url)

    /** Records an export. Returns null when offline / rate limited (the export still happens, with a local id). */
    suspend fun createExport(bodyJson: String): ExportResponse? = try {
        val r = fetchText("$base/api/exports", "POST", bodyJson)
        if (r.status in 200..299) json.decodeFromString(ExportResponse.serializer(), r.body).takeIf { it.ok && it.exportId != null && it.stamp != null } else null
    } catch (e: Throwable) { null }
}

private fun encode(s: String): String = buildString {
    for (b in s.encodeToByteArray()) {
        val c = b.toInt() and 0xFF
        val ch = c.toChar()
        if (ch.isLetterOrDigit() && c < 128 || ch in "-_.~") append(ch) else append('%').append(c.toString(16).uppercase().padStart(2, '0'))
    }
}

// Hosts: x.com, twitter.com (any subdomain), the embed mirrors, xcancel.com and nitter instances (nitter.net, nitter.<any>.<tld>).
// No lookbehind (older Safari): the host starts the text or follows a non-host character. Ids over 25 digits are rejected.
private val STATUS = Regex("""(?:^|[^\w.-])(?:[\w-]+\.)*(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx|xcancel|nitter)(?:\.[\w-]+)+/(?:[^/?#\s]+/){1,3}?status(?:es)?/(\d{1,25})(?!\d)""", RegexOption.IGNORE_CASE)
private val BARE = Regex("""^\s*(\d{1,25})\s*$""")

/** Accepts an X / Twitter status link (any common mirror), text containing one, or a bare id. */
fun parsePostId(input: String): String? {
    BARE.find(input)?.let { return it.groupValues[1] }
    return STATUS.find(input)?.groupValues?.get(1)
}

/** A friendly explanation for links that are not post links (Spaces, broadcasts, t.co…), or null. */
fun whyNotAPost(input: String): String? {
    val t = input.lowercase()
    return when {
        Regex("""\d{26,}""").containsMatchIn(t) -> "That number is too long to be a post id. Copy the link again from X."
        "/spaces/" in t -> "That's a link to a Space (live audio). Only posts can be turned into pictures — share a post instead."
        "/broadcasts/" in t -> "That's a link to a live broadcast. Only posts can be turned into pictures — share the post that links to it."
        "/i/article/" in t || "/i/articles/" in t || Regex("""/\w+/article/\d""").containsMatchIn(t) ->
            "That's a link to an Article. Copy the link of the post that shares it (… → Copy link) and paste that."
        Regex("""(^|[^\w.])t\.co/""").containsMatchIn(t) -> "That's a shortened t.co link. Open it first, then copy the post's own link (x.com/…/status/…)."
        Regex("""(^|[^\w.])(x|twitter)\.com/\w+/?(\?|$|\s)""").containsMatchIn(t) -> "That's a link to a profile, not a post. Open the post and copy its link."
        else -> null
    }
}
