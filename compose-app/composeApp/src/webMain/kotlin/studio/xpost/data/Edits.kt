package studio.xpost.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import studio.xpost.model.Author
import studio.xpost.model.Metrics
import studio.xpost.model.Post
import studio.xpost.model.TweetResponse
import studio.xpost.model.VerifiedKind
import studio.xpost.platform.epochMs
import studio.xpost.platform.randomId
import studio.xpost.platform.storageGet
import studio.xpost.platform.storageSet
import studio.xpost.text.segmentsOf
import studio.xpost.ui.card.Ann

/** The user's changes to a post (null = keep the original). Also the whole content of a blank post. */
@Serializable
data class PostEdits(
    val text: String? = null,
    val name: String? = null,
    val handle: String? = null,
    val date: Long? = null,
    val replies: Long? = null,
    val reposts: Long? = null,
    val likes: Long? = null,
    val bookmarks: Long? = null,
    val views: Long? = null,
    /** "local:<key>" of an uploaded avatar (see [LocalImages]). */
    val avatar: String? = null,
    val verified: VerifiedKind? = null,
) {
    val isEmpty: Boolean get() = this == PostEdits()
}

fun Post.edited(e: PostEdits?): Post {
    if (e == null || e.isEmpty) return this
    return copy(
        text = e.text ?: text,
        segments = if (e.text != null) segmentsOf(e.text) else segments,
        truncated = if (e.text != null) false else truncated,
        possiblyTruncated = if (e.text != null) false else possiblyTruncated,
        author = author.copy(
            name = e.name ?: author.name, handle = e.handle ?: author.handle,
            avatar = e.avatar ?: author.avatar, verified = e.verified ?: author.verified,
        ),
        createdAt = e.date ?: createdAt,
        metrics = metrics.copy(
            replies = e.replies ?: metrics.replies, reposts = e.reposts ?: metrics.reposts, likes = e.likes ?: metrics.likes,
            bookmarks = e.bookmarks ?: metrics.bookmarks, views = e.views ?: metrics.views,
        ),
    )
}

/** Small per-post map in localStorage, newest last, capped. */
private class PostMap<T>(private val key: String, private val ser: kotlinx.serialization.KSerializer<T>, private val cap: Int) {
    private val mapSer = MapSerializer(String.serializer(), ser)
    fun all(): Map<String, T> = storageGet(key)?.let { runCatching { json.decodeFromString(mapSer, it) }.getOrNull() } ?: emptyMap()
    fun get(id: String): T? = all()[id]
    fun put(id: String, v: T?) {
        val m = LinkedHashMap(all())
        m.remove(id)
        if (v != null) m[id] = v
        while (m.size > cap) m.remove(m.keys.first())
        storageSet(key, json.encodeToString(mapSer, m))
    }
}

object EditStore {
    private val map = PostMap("xps:edits:v1", PostEdits.serializer(), 40)
    fun get(id: String): PostEdits? = map.get(id)
    fun put(id: String, e: PostEdits?) = map.put(id, e?.takeIf { !it.isEmpty || isDraft(id) })
}

object AnnStore {
    private val map = PostMap("xps:ann:v1", ListSerializer(Ann.serializer()), 15)
    fun get(id: String): List<Ann> = map.get(id) ?: emptyList()
    fun put(id: String, list: List<Ann>) = map.put(id, list.takeIf { it.isNotEmpty() })
}

fun isDraft(id: String) = id.startsWith("draft-")

object Drafts {
    fun newId(): String = "draft-" + randomId(10)

    /** The (empty) base post of a blank draft; everything shown comes from its [PostEdits]. */
    fun base(id: String): TweetResponse = TweetResponse(
        ok = true,
        post = Post(id = id, url = "", author = Author("Your name", "yourhandle"), createdAt = epochMs().toLong(), metrics = Metrics()),
    )

    fun starter(): PostEdits = PostEdits(
        text = "Write your post here. Tap Customize → Edit post to change the text, name, photo, date and numbers.",
        name = "Your name", handle = "yourhandle", date = epochMs().toLong(), replies = 0, reposts = 0, likes = 0, bookmarks = 0, views = 0,
    )
}
