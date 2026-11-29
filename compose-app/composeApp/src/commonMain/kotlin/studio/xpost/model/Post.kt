package studio.xpost.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// Mirrors src/shared/types.ts (the Worker's normalized post shape). Unknown keys are ignored
// by the Json instance in Api.kt so the Worker can add fields without breaking the client.

@Serializable
enum class VerifiedKind {
    @SerialName("none") None,
    @SerialName("blue") Blue,
    @SerialName("gold") Gold,
    @SerialName("grey") Grey,
}

@Serializable
enum class SegmentKind {
    @SerialName("text") Text,
    @SerialName("mention") Mention,
    @SerialName("hashtag") Hashtag,
    @SerialName("cashtag") Cashtag,
    @SerialName("url") Url,
}

@Serializable
data class Segment(
    val kind: SegmentKind,
    val text: String,
    val href: String? = null,
    val bold: Boolean = false,
    val italic: Boolean = false,
)

@Serializable
data class MediaItem(
    val type: String,
    val url: String,
    val width: Int? = null,
    val height: Int? = null,
)

@Serializable
data class Metrics(
    val replies: Long? = null,
    val reposts: Long? = null,
    val quotes: Long? = null,
    val likes: Long? = null,
    val bookmarks: Long? = null,
    val views: Long? = null,
)

@Serializable
data class Author(
    val name: String,
    val handle: String,
    val avatar: String? = null,
    val verified: VerifiedKind = VerifiedKind.None,
)

@Serializable
data class LinkCardImage(val url: String, val width: Int? = null, val height: Int? = null)

@Serializable
data class LinkCard(
    val url: String? = null,
    val title: String? = null,
    val description: String? = null,
    val domain: String? = null,
    val image: LinkCardImage? = null,
)

@Serializable
data class Post(
    val id: String,
    val url: String,
    val author: Author,
    val createdAt: Long? = null,
    val text: String,
    val segments: List<Segment>,
    val lang: String? = null,
    val isLong: Boolean = false,
    val metrics: Metrics = Metrics(),
    val media: List<MediaItem> = emptyList(),
    val card: LinkCard? = null,
)

@Serializable
data class TweetResponse(
    val ok: Boolean,
    val source: String? = null,
    val truncated: Boolean = false,
    val possiblyTruncated: Boolean = false,
    val warnings: List<String> = emptyList(),
    val post: Post? = null,
    val error: String? = null,
)
