package studio.xpost.data

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import studio.xpost.model.Post
import studio.xpost.model.TweetResponse
import studio.xpost.platform.epochMs
import studio.xpost.platform.storageGet
import studio.xpost.platform.storageSet
import studio.xpost.style.ContentShape
import studio.xpost.style.PaletteInfo
import studio.xpost.style.Show
import studio.xpost.ui.card.RenderDoc
import studio.xpost.ui.card.mediaUrl

@Serializable
data class Recent(val id: String, val name: String, val handle: String, val avatar: String? = null, val snippet: String = "", val at: Long = 0)

object Recents {
    private const val KEY = "xps:recent:v1"
    private val ser = ListSerializer(Recent.serializer())
    fun load(): List<Recent> = storageGet(KEY)?.let { runCatching { json.decodeFromString(ser, it) }.getOrNull() } ?: emptyList()
    fun add(p: Post): List<Recent> {
        val snippet = (p.article?.title ?: p.text).replace('\n', ' ').take(140)
        val list = listOf(Recent(p.id, p.author.name, p.author.handle, p.author.avatar, snippet, epochMs().toLong())) + load().filter { it.id != p.id }
        val out = list.take(12)
        storageSet(KEY, json.encodeToString(ser, out))
        return out
    }
    fun remove(id: String): List<Recent> = load().filter { it.id != id }.also { storageSet(KEY, json.encodeToString(ser, it)) }
    fun clear() = storageSet(KEY, null)
}

/** One loaded post: the API response, its images, palette and article embeds. */
class Session(private val api: Api, val images: ImageStore) {
    var response by mutableStateOf<TweetResponse?>(null)
        private set
    var loading by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
    var palette by mutableStateOf<PaletteInfo?>(null)
        private set
    var loadingMoreQuotes by mutableStateOf(false)
        private set
    val embedded = mutableStateMapOf<String, Post>()
    var currentId by mutableStateOf<String?>(null)
        private set

    val post: Post? get() = response?.post

    /** Loads the font chunks (emoji, symbols) the given text needs; set by the app. */
    var ensureGlyphs: suspend (String) -> Unit = {}

    /** Opens a blank post made by hand (no network). */
    suspend fun openDraft(id: String, avatar: String?) {
        currentId = id
        response = null; palette = null; error = null; embedded.clear(); loading = false
        avatar?.let { images.load(it) }
        palette = avatar?.let { images.palette(it) } ?: PaletteInfo(emptyList())
        response = Drafts.base(id)
    }

    /** Re-derives the palette after the avatar was replaced by the user. */
    fun recomputePalette(p: Post) { palette = computePalette(p) }

    suspend fun open(id: String) {
        if (id == currentId && response != null) return
        currentId = id
        response = null; palette = null; error = null; embedded.clear()
        loading = true
        try {
            val r = api.tweet(id)
            if (currentId != id) return
            prepare(r)
            response = r
        } catch (e: ApiError) {
            if (currentId == id) error = e.message
        } catch (e: Throwable) {
            if (currentId == id) error = "Something went wrong. Please try again."
        } finally {
            if (currentId == id) loading = false
        }
    }

    /** Re-fetches with the deepest quote chain the API allows. */
    suspend fun loadAllQuotes() {
        val id = currentId ?: return
        loadingMoreQuotes = true
        try {
            val r = api.tweet(id, quoteDepth = 10)
            if (currentId == id) { prepare(r); response = r }
        } catch (e: Throwable) {
            error = (e as? ApiError)?.message ?: "Couldn't load more quotes."
        } finally { loadingMoreQuotes = false }
    }

    fun clear() { currentId = null; response = null; palette = null; error = null; loading = false }

    /** Loads every image the card may show (so the first styled frame is complete) and derives the palette. */
    private suspend fun prepare(r: TweetResponse) {
        val post = r.post ?: return
        val urls = imageUrls(r)
        val key = listOfNotNull(post.author.avatar, post.media.firstOrNull()?.let { mediaUrl(it.url) }, post.article?.coverImage?.let { mediaUrl(it.url) })
        // The palette sources first (they decide the look); everything else in parallel, bounded.
        images.loadAll(key, 6_000)
        palette = computePalette(post)
        ensureGlyphs(allText(r))
        coroutineScope {
            val sem = Semaphore(6)
            val imgs = async { urls.map { u -> async { sem.withPermit { images.load(u) } } }.awaitAll() }
            val emb = async { loadEmbeds(post) }
            imgs.await(); emb.await()
        }
    }

    private fun computePalette(post: Post): PaletteInfo {
        val cover = post.article?.coverImage
        val coverPal = cover?.palette?.takeIf { it.isNotEmpty() }?.let { PaletteInfo.fromSwatches(it) } ?: cover?.let { images.palette(mediaUrl(it.url)) }
        val avatar = post.author.avatar?.let { images.palette(it) }
        val media = post.media.firstOrNull()?.let { images.palette(mediaUrl(it.url)) }
        return PaletteInfo.merge(avatar to 0.45f, media to 1f, coverPal to 1f)
    }

    private suspend fun loadEmbeds(post: Post) {
        val ids = post.article?.blocks?.mapNotNull { it.postId }?.distinct().orEmpty()
        if (ids.isEmpty()) return
        val sem = Semaphore(4)
        coroutineScope {
            ids.map { id ->
                async {
                    sem.withPermit {
                        runCatching { api.tweet(id, quoteDepth = 1, ancestors = 0, thread = false) }.getOrNull()?.post?.let { p ->
                            embedded[id] = p
                            listOfNotNull(p.author.avatar) + p.media.map { mediaUrl(it.url) }
                        }
                    }
                }
            }.awaitAll().filterNotNull().flatten().let { images.loadAll(it) }
            ensureGlyphs(embedded.values.joinToString("\n") { textOf(it) })
        }
    }

    companion object {
        fun textOf(p: Post): String = buildString {
            append(p.author.name).append('\n').append(p.text).append('\n')
            p.poll?.choices?.forEach { append(it.label).append('\n') }
            p.card?.let { append(it.title.orEmpty()).append(it.description.orEmpty()).append('\n') }
            p.communityNote?.let { append(it).append('\n') }
            p.article?.let { a -> append(a.title).append(a.previewText); a.blocks.forEach { append(it.text).append(it.caption.orEmpty()).append('\n') } }
            p.quote?.let { append(textOf(it)) }
        }

        fun allText(r: TweetResponse): String = buildString {
            r.post?.let { append(textOf(it)) }
            r.ancestors.forEach { it.post?.let { p -> append(textOf(p)) } }
            r.thread?.items?.forEach { it.post?.let { p -> append(textOf(p)) } }
        }

        fun imageUrls(r: TweetResponse): List<String> {
            val out = LinkedHashSet<String>()
            fun add(p: Post?) {
                if (p == null) return
                p.author.avatar?.let(out::add)
                p.media.forEach { out += mediaUrl(it.url) }
                p.card?.image?.url?.let(out::add)
                p.article?.coverImage?.let { out += mediaUrl(it.url) }
                p.article?.blocks?.forEach { b -> b.media.forEach { out += mediaUrl(it.url) } }
                add(p.quote)
            }
            add(r.post)
            r.ancestors.forEach { add(it.post) }
            r.thread?.items?.forEach { add(it.post) }
            return out.toList()
        }
    }
}

/** What the card draws for these settings. */
fun buildDoc(r: TweetResponse, show: Show, embedded: Map<String, Post>, edits: PostEdits? = null, annotations: List<studio.xpost.ui.card.Ann> = emptyList()): RenderDoc {
    val post = r.post!!.edited(edits)
    val thread = r.thread?.takeIf { show.thread && it.items.size > 1 }?.items?.filter { it.id == post.id || it.id !in show.threadExcluded }
        ?.map { if (it.id == post.id) it.copy(post = post) else it }
    val ancestors = if (thread == null && show.ancestors) r.ancestors.takeLast(show.ancestorCount.coerceAtLeast(0)) else emptyList()
    return RenderDoc(post, ancestors, thread, embedded, annotations)
}

fun shapeOf(doc: RenderDoc): ContentShape = ContentShape.of(doc.post, (doc.thread?.size ?: 0) + doc.ancestors.size)
