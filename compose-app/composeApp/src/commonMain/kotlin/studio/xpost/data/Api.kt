package studio.xpost.data

import io.ktor.client.HttpClient
import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import io.ktor.http.encodeURLParameter
import kotlinx.serialization.json.Json
import studio.xpost.model.TweetResponse

/** During the spike the client talks to the live Worker directly (it sends `Access-Control-Allow-Origin: *`). */
const val DEFAULT_API_BASE = "https://xpost-studio.pages.dev"

private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }

class Api(private val base: String = DEFAULT_API_BASE, private val client: HttpClient = HttpClient()) {
    suspend fun tweet(id: String): TweetResponse {
        val body = client.get("$base/api/tweet/$id").bodyAsText()
        return json.decodeFromString(TweetResponse.serializer(), body)
    }

    fun media(url: String?): String? = url?.let { "$base/api/media?url=${it.encodeURLParameter()}" }
}

private val STATUS_ID = Regex("""(?:x|twitter)\.com/[^/]+/status(?:es)?/(\d{5,25})""", RegexOption.IGNORE_CASE)
private val BARE_ID = Regex("""^\d{5,25}$""")

/** Accepts an x.com / twitter.com status URL or a bare numeric id. */
fun parsePostId(input: String): String? {
    val s = input.trim()
    if (BARE_ID.matches(s)) return s
    return STATUS_ID.find(s)?.groupValues?.get(1)
}
