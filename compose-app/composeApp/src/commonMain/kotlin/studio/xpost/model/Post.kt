package studio.xpost.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// Mirrors src/shared/types.ts (see API.md). `T | null` -> `T?`; omitted-when-false booleans default to false.
// Unknown keys are ignored by the Json instance so the Worker can add fields without breaking the client.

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
    val strikethrough: Boolean = false,
)

@Serializable
enum class MediaType {
    @SerialName("photo") Photo,
    @SerialName("video") Video,
    @SerialName("gif") Gif,
}

@Serializable
data class MediaItem(
    val type: MediaType = MediaType.Photo,
    val url: String,
    val width: Int? = null,
    val height: Int? = null,
    val aspectRatio: Double? = null,
    val videoUrl: String? = null,
    val durationMs: Long? = null,
    val altText: String? = null,
) {
    /** width / height, falling back to 16:9. */
    val ratio: Float
        get() = when {
            width != null && height != null && width > 0 && height > 0 -> width.toFloat() / height
            aspectRatio != null && aspectRatio > 0 -> aspectRatio.toFloat()
            else -> 16f / 9f
        }
}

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
data class PollChoice(val label: String, val count: Long? = null, val percentage: Double = 0.0)

@Serializable
data class Poll(val choices: List<PollChoice> = emptyList(), val totalVotes: Long? = null, val status: String? = null)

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
data class ReplyingTo(val handle: String? = null, val statusId: String? = null)

@Serializable
data class ColorSwatch(val r: Int, val g: Int, val b: Int, val percentage: Double = 0.0)

@Serializable
data class ArticleMedia(
    val type: MediaType = MediaType.Photo,
    val url: String,
    val width: Int? = null,
    val height: Int? = null,
    val aspectRatio: Double? = null,
    val videoUrl: String? = null,
    val durationMs: Long? = null,
    val palette: List<ColorSwatch> = emptyList(),
) {
    fun asMedia() = MediaItem(type, url, width, height, aspectRatio, videoUrl, durationMs)
}

@Serializable
enum class ArticleBlockType {
    @SerialName("paragraph") Paragraph,
    @SerialName("heading1") Heading1,
    @SerialName("heading2") Heading2,
    @SerialName("heading3") Heading3,
    @SerialName("blockquote") Blockquote,
    @SerialName("unorderedListItem") UnorderedListItem,
    @SerialName("orderedListItem") OrderedListItem,
    @SerialName("codeBlock") CodeBlock,
    @SerialName("media") Media,
    @SerialName("post") Post,
    @SerialName("divider") Divider,
}

@Serializable
data class ArticleBlock(
    val type: ArticleBlockType = ArticleBlockType.Paragraph,
    val segments: List<Segment> = emptyList(),
    val text: String = "",
    val depth: Int = 0,
    val media: List<ArticleMedia> = emptyList(),
    val caption: String? = null,
    val postId: String? = null,
)

@Serializable
data class Article(
    val id: String,
    val url: String = "",
    val title: String = "",
    val previewText: String = "",
    val coverImage: ArticleMedia? = null,
    val createdAt: Long? = null,
    val modifiedAt: Long? = null,
    val blocks: List<ArticleBlock> = emptyList(),
    val truncated: Boolean = false,
)

@Serializable
data class Post(
    val id: String,
    val url: String,
    val author: Author,
    val createdAt: Long? = null,
    val text: String = "",
    val segments: List<Segment> = emptyList(),
    val lang: String? = null,
    val isLong: Boolean = false,
    val metrics: Metrics = Metrics(),
    val media: List<MediaItem> = emptyList(),
    val quote: Post? = null,
    val quotedId: String? = null,
    val quoteUnavailableReason: String? = null,
    val poll: Poll? = null,
    val card: LinkCard? = null,
    val replyingTo: ReplyingTo? = null,
    val communityNote: String? = null,
    val article: Article? = null,
    /** X flags the media as sensitive. */
    val sensitive: Boolean = false,
    /** The link was a repost of this post by this account. */
    val repostedBy: Author? = null,
    val source: String? = null,
    val truncated: Boolean = false,
    val possiblyTruncated: Boolean = false,
) {
    /** Number of loaded quote levels below this post. */
    val quoteLevels: Int get() = generateSequence(quote) { it.quote }.count()
}

@Serializable
data class ThreadItem(
    val id: String,
    val url: String = "",
    val available: Boolean = false,
    val post: Post? = null,
    val unavailableReason: String? = null,
)

@Serializable
data class ThreadInfo(val items: List<ThreadItem> = emptyList(), val focalIndex: Int = 0, val complete: Boolean = true)

@Serializable
data class TweetResponse(
    val ok: Boolean,
    val source: String? = null,
    val truncated: Boolean = false,
    val possiblyTruncated: Boolean = false,
    val warnings: List<String> = emptyList(),
    val fetchedAt: Long? = null,
    val post: Post? = null,
    val quoteDepth: Int = 3,
    val quoteDepthReached: Int = 0,
    val quoteTruncatedAtDepth: Int? = null,
    val ancestors: List<ThreadItem> = emptyList(),
    val ancestorsTruncated: Boolean = false,
    val ancestorsRootReached: Boolean = true,
    val thread: ThreadInfo? = null,
    val articleTruncated: Boolean = false,
    /** Set when the post is an older version of an edited post. */
    val latestVersionId: String? = null,
    // TweetError
    val error: String? = null,
    val status: Int? = null,
    val reason: String? = null,
)

@Serializable
data class ExportResponse(val ok: Boolean = false, val exportId: String? = null, val stamp: String? = null, val error: String? = null)
