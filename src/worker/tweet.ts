import { AsyncLocalStorage } from "node:async_hooks";
import type { Article, LinkCard, MediaItem, Poll, Post, PostSource, TweetResponse, VerifiedKind } from "../shared/types";
import { buildText, segmentPlainText, weightedLength, type RawFacet } from "../shared/text";
import { articleStub, bestPbsImage, normalizeFxArticle, ratio } from "../shared/article";

const UA = "xpost-studio/1.0";
const FETCH_TIMEOUT_MS = 10_000;

/* ------------------------------------------------------------------ helpers */

type Json = Record<string, unknown>;

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function upscaleAvatar(url: string | null): string | null {
  if (!url) return null;
  return url.replace(/_(normal|bigger|mini|200x200)\.(jpe?g|png|webp|gif)/i, "_400x400.$2");
}

/** Defaults for the per-post bookkeeping fields; resolveTweet fills in the real values. */
const POST_DEFAULTS = { source: "fxtwitter" as PostSource, truncated: false, possiblyTruncated: false };

/** Status id from an x.com / twitter.com status url. */
function statusIdFromUrl(u: string | null): string | null {
  const m = u?.match(/\/status(?:es)?\/(\d{1,25})/);
  return m ? m[1] : null;
}

/** Hide t.co links in the raw text that no facet covers (article links, which fx drops from `text`). */
function hideBareTcoLinks(rawText: string, facets: RawFacet[]): RawFacet[] {
  const covered = new Set(facets.map((f) => f.original).filter(Boolean));
  const extra: RawFacet[] = [];
  const cp = [...rawText];
  const joined = cp.join("");
  for (const m of joined.matchAll(/https:\/\/t\.co\/\w+/g)) {
    if (covered.has(m[0])) continue;
    const start = [...joined.slice(0, m.index ?? 0)].length;
    extra.push({ type: "media", indices: [start, start + [...m[0]].length], original: m[0] });
  }
  return extra.length ? [...facets, ...extra] : facets;
}

export class SourceError extends Error {
  constructor(
    message: string,
    readonly notFound = false,
  ) {
    super(message);
  }
}

/**
 * Per-request budget for upstream calls. Expanding quote chains, ancestors and threads can fan out
 * into many fetches; Workers cap subrequests per invocation, so expansions stop (with a marker)
 * before the cap instead of failing the whole request.
 */
export class UpstreamBudget {
  used = 0;
  constructor(readonly limit: number) {}
  get exhausted(): boolean {
    return this.used >= this.limit;
  }
  /** Reserve one subrequest (fetch or Cache API call); false when none are left. */
  take(): boolean {
    if (this.exhausted) return false;
    this.used++;
    return true;
  }
}
export const budgetStore = new AsyncLocalStorage<UpstreamBudget>();
export class BudgetError extends Error {}

async function fetchJson(url: string, headers: Record<string, string>): Promise<{ status: number; body: unknown }> {
  const budget = budgetStore.getStore();
  if (budget && !budget.take()) throw new BudgetError("upstream request budget for this API call is used up");
  const res = await fetch(url, {
    headers: { Accept: "application/json", ...headers },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("json")) {
    // vxtwitter returns an HTML page for missing posts; syndication sometimes too.
    await res.body?.cancel();
    throw new SourceError(`non-JSON response (${res.status}, ${type || "no content-type"})`, res.status === 404);
  }
  const body: unknown = await res.json();
  return { status: res.status, body };
}

/* --------------------------------------------------------------- fxtwitter */

function fxVerified(author: Json): VerifiedKind {
  const v = isObj(author.verification) ? author.verification : null;
  if (!v || v.verified !== true) return "none";
  if (v.type === "organization" || v.type === "business") return "gold";
  if (v.type === "government") return "grey";
  return "blue";
}

function fxMedia(t: Json): MediaItem[] {
  const media = isObj(t.media) ? t.media : null;
  if (!media) return [];
  const out: MediaItem[] = [];
  for (const m of arr(media.all)) {
    if (!isObj(m)) continue;
    const type = m.type === "video" ? "video" : m.type === "gif" ? "gif" : m.type === "photo" ? "photo" : null;
    if (!type) continue;
    const image = bestPbsImage(type === "photo" ? str(m.url) : str(m.thumbnail_url));
    if (!image) continue;
    const w = num(m.width);
    const h = num(m.height);
    const dur = num(m.duration);
    out.push({
      type,
      url: image,
      width: w,
      height: h,
      aspectRatio: ratio(w, h),
      videoUrl: type === "photo" ? null : str(m.url),
      durationMs: type === "video" && dur != null && dur > 0 ? Math.round(dur * 1000) : null,
    });
  }
  return out;
}

function fxPoll(t: Json): Poll | null {
  const p = isObj(t.poll) ? t.poll : null;
  if (!p) return null;
  const choices = arr(p.choices)
    .filter(isObj)
    .map((c) => ({ label: str(c.label) ?? "", count: num(c.count), percentage: num(c.percentage) ?? 0 }));
  if (!choices.length) return null;
  return { choices, totalVotes: num(p.total_votes), status: str(p.time_left_en) };
}

function fxCard(t: Json): LinkCard | null {
  const c = isObj(t.card) ? t.card : null;
  if (!c) return null;
  const img = isObj(c.image) ? c.image : null;
  const card: LinkCard = {
    url: str(c.url),
    title: str(c.title),
    description: str(c.description),
    domain: str(c.domain),
    image: img && str(img.url) ? { url: str(img.url)!, width: num(img.width), height: num(img.height) } : null,
  };
  return card.title || card.image ? card : null;
}

export const isTombstone = (t: unknown): boolean => isObj(t) && t.type === "tombstone";
export const tombstoneReason = (t: Json): string => str(t.message) ?? (str(t.reason) ? `This post is ${t.reason}` : "This post is unavailable");

/** Map an fxtwitter status object (API v1 `tweet` or v2 `status`; both shapes are handled) into a Post. */
export function fxPost(t: Json, depth = 0): Post {
  const author = isObj(t.author) ? t.author : {};
  const raw = isObj(t.raw_text) ? t.raw_text : null;
  const rawQuote = isObj(t.quote) ? t.quote : null;
  const quoteDead = rawQuote && isTombstone(rawQuote);
  const quote = depth < 2 && rawQuote && !quoteDead ? fxPost(rawQuote, depth + 1) : null;
  const quotedId = rawQuote && rawQuote.id != null ? String(rawQuote.id) : null;
  const isLong = t.is_note_tweet === true;
  const article = normalizeFxArticle(t.article);
  let text: { segments: Post["segments"]; text: string };
  if (raw && typeof raw.text === "string") {
    let facets = arr(raw.facets).filter(isObj) as unknown as RawFacet[];
    if (article) facets = hideBareTcoLinks(raw.text, facets);
    text = buildText(raw.text, facets, { quoteId: quotedId });
  } else {
    text = segmentPlainText(str(t.text) ?? "");
  }
  // v1: replying_to = handle string + replying_to_status; v2: replying_to = { screen_name, status }.
  const rt = t.replying_to;
  const replyHandle = isObj(rt) ? str(rt.screen_name) : str(rt);
  const replyStatus = isObj(rt) ? (rt.status != null ? String(rt.status) : null) : t.replying_to_status != null ? String(t.replying_to_status) : null;
  const cn = isObj(t.community_note) ? str(t.community_note.text) : null;
  const ts = num(t.created_timestamp);
  return {
    id: String(t.id ?? ""),
    url: str(t.url) ?? `https://x.com/i/status/${t.id}`,
    author: {
      name: str(author.name) ?? "",
      handle: str(author.screen_name) ?? "",
      avatar: upscaleAvatar(str(author.avatar_url)),
      verified: fxVerified(author),
    },
    createdAt: ts != null ? ts * 1000 : null,
    text: text.text,
    segments: text.segments,
    lang: str(t.lang),
    isLong,
    metrics: {
      replies: num(t.replies),
      reposts: num(t.retweets) ?? num(t.reposts),
      quotes: num(t.quotes),
      likes: num(t.likes),
      bookmarks: num(t.bookmarks),
      views: num(t.views),
    },
    media: fxMedia(t),
    quote,
    poll: fxPoll(t),
    card: fxCard(t),
    replyingTo: replyHandle || replyStatus ? { handle: replyHandle, statusId: replyStatus } : null,
    communityNote: cn,
    quotedId,
    quoteUnavailableReason: quoteDead ? tombstoneReason(rawQuote) : null,
    article,
    ...POST_DEFAULTS,
  };
}

async function fromFx(id: string): Promise<{ post: Post; rawText: string }> {
  const { status, body } = await fetchJson(`https://api.fxtwitter.com/status/${id}`, { "User-Agent": UA });
  if (!isObj(body) || !isObj(body.tweet)) {
    const code = isObj(body) ? num(body.code) : null;
    const msg = isObj(body) ? str(body.message) : null;
    throw new SourceError(`fxtwitter ${code ?? status}: ${msg ?? "no tweet"}`, code === 404 || status === 404);
  }
  return { post: fxPost(body.tweet), rawText: str(body.tweet.text) ?? "" };
}

/* --------------------------------------------------------------- vxtwitter */

function vxMedia(t: Json): MediaItem[] {
  const out: MediaItem[] = [];
  for (const m of arr(t.media_extended)) {
    if (!isObj(m)) continue;
    const type = m.type === "video" ? "video" : m.type === "gif" ? "gif" : m.type === "image" ? "photo" : null;
    if (!type) continue;
    const rawImage = type === "photo" ? str(m.url) : str(m.thumbnail_url);
    if (!rawImage) continue;
    // vxtwitter surfaces link-card images as media; skip those (they render as a card instead)
    if (/\/card_img\//.test(rawImage)) continue;
    const image = bestPbsImage(rawImage)!;
    const size = isObj(m.size) ? m.size : {};
    const w = num(size.width);
    const h = num(size.height);
    const dur = num(m.duration_millis);
    out.push({
      type,
      url: image,
      width: w,
      height: h,
      aspectRatio: ratio(w, h),
      videoUrl: type === "photo" ? null : str(m.url),
      durationMs: type === "video" && dur ? dur : null,
    });
  }
  return out;
}

function vxArticle(t: Json): Article | null {
  const a = isObj(t.article) ? t.article : null;
  if (!a) return null;
  const img = bestPbsImage(str(a.image));
  return articleStub({
    id: str(t.text)?.match(/x\.com\/i\/article\/(\d+)/)?.[1] ?? null,
    title: str(a.title),
    previewText: str(a.preview_text),
    cover: img ? { type: "photo", url: img, width: null, height: null, aspectRatio: null, videoUrl: null, durationMs: null, palette: [] } : null,
  });
}

function vxPost(t: Json, depth = 0): Post {
  const quote = depth < 2 && isObj(t.qrt) ? vxPost(t.qrt, depth + 1) : null;
  const quotedId = quote?.id ?? statusIdFromUrl(str(t.qrtURL));
  const text = str(t.text) ?? "";
  const hide = (u: string) =>
    (quotedId ? new RegExp(`/status(?:es)?/${quotedId}(?:[/?#]|$)`).test(u) : false) || /^https?:\/\/t\.co\//.test(u) || /^https?:\/\/(x|twitter)\.com\/i\/article\//.test(u);
  const seg = segmentPlainText(text, hide);
  const poll = isObj(t.pollData) ? t.pollData : null;
  const choices = poll
    ? arr(poll.options)
        .filter(isObj)
        .map((o) => ({ label: str(o.name) ?? "", count: num(o.votes), percentage: num(o.percent) ?? 0 }))
    : [];
  const ts = num(t.date_epoch);
  const cn = str(t.communityNote) ?? (isObj(t.communityNote) ? str(t.communityNote.text) : null);
  return {
    id: String(t.tweetID ?? ""),
    url: (str(t.tweetURL) ?? "").replace("https://twitter.com/", "https://x.com/"),
    author: {
      name: str(t.user_name) ?? "",
      handle: str(t.user_screen_name) ?? "",
      avatar: upscaleAvatar(str(t.user_profile_image_url)),
      verified: "none", // vxtwitter does not expose verification
    },
    createdAt: ts != null ? ts * 1000 : null,
    text: seg.text,
    segments: seg.segments,
    lang: str(t.lang),
    isLong: weightedLength(text) > 280,
    metrics: { replies: num(t.replies), reposts: num(t.retweets), quotes: null, likes: num(t.likes), bookmarks: null, views: null },
    media: vxMedia(t),
    quote,
    poll: choices.length ? { choices, totalVotes: choices.reduce((a, c) => a + (c.count ?? 0), 0), status: null } : null,
    card: null,
    replyingTo: t.replyingTo || t.replyingToID ? { handle: str(t.replyingTo), statusId: t.replyingToID != null ? String(t.replyingToID) : null } : null,
    communityNote: cn,
    quotedId,
    quoteUnavailableReason: null,
    article: vxArticle(t),
    ...POST_DEFAULTS,
    source: "vxtwitter",
  };
}

/**
 * vxtwitter's nested `qrt` carries its own `qrtURL`, so one vx call reveals the ids of the next
 * TWO quote levels. Used to fetch deep quote chains with fewer sequential round trips.
 */
export async function vxQuoteIds(id: string): Promise<{ q1: string | null; q2: string | null }> {
  const { body } = await fetchJson(`https://api.vxtwitter.com/Twitter/status/${id}`, { "User-Agent": UA });
  if (!isObj(body) || !body.tweetID) throw new SourceError("vxtwitter: no tweet in response");
  const qrt = isObj(body.qrt) ? body.qrt : null;
  const q1 = qrt?.tweetID != null ? String(qrt.tweetID) : statusIdFromUrl(str(body.qrtURL));
  const q2 = qrt ? statusIdFromUrl(str(qrt.qrtURL)) : null;
  return { q1, q2 };
}

async function fromVx(id: string): Promise<Post> {
  // Non-browser UA: browser UAs get a Cloudflare challenge page.
  const { body } = await fetchJson(`https://api.vxtwitter.com/Twitter/status/${id}`, { "User-Agent": UA });
  if (!isObj(body) || !body.tweetID) throw new SourceError("vxtwitter: no tweet in response");
  return vxPost(body);
}

/* ------------------------------------------------------------- syndication */

function syndToken(id: string): string {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "") || "a";
}

function syndVerified(user: Json): VerifiedKind {
  if (user.verified_type === "Business") return "gold";
  if (user.verified_type === "Government") return "grey";
  return user.is_blue_verified === true || user.verified === true ? "blue" : "none";
}

function syndMedia(t: Json): MediaItem[] {
  const out: MediaItem[] = [];
  for (const m of arr(t.mediaDetails)) {
    if (!isObj(m)) continue;
    const type = m.type === "video" ? "video" : m.type === "animated_gif" ? "gif" : m.type === "photo" ? "photo" : null;
    const image = str(m.media_url_https);
    if (!type || !image) continue;
    const info = isObj(m.original_info) ? m.original_info : {};
    const vi = isObj(m.video_info) ? m.video_info : null;
    const mp4 = vi
      ? arr(vi.variants)
          .filter(isObj)
          .find((v) => v.content_type === "video/mp4")
      : null;
    const w = num(info.width);
    const h = num(info.height);
    const dur = vi ? num(vi.duration_millis) : null;
    out.push({
      type,
      url: bestPbsImage(image)!,
      width: w,
      height: h,
      aspectRatio: ratio(w, h),
      videoUrl: mp4 ? str(mp4.url) : null,
      durationMs: type === "video" && dur ? dur : null,
    });
  }
  return out;
}

function syndFacets(t: Json): RawFacet[] {
  const e = isObj(t.entities) ? t.entities : {};
  const facets: RawFacet[] = [];
  for (const u of arr(e.urls).filter(isObj)) {
    if (/^https?:\/\/(x|twitter)\.com\/i\/article\//.test(str(u.expanded_url) ?? "")) {
      // The article itself is returned as `post.article`; hide its link like X does.
      facets.push({ type: "media", indices: u.indices as [number, number], original: str(u.url) ?? undefined });
      continue;
    }
    facets.push({ type: "url", indices: u.indices as [number, number], original: str(u.url) ?? undefined, replacement: str(u.expanded_url) ?? undefined, display: str(u.display_url) ?? undefined });
  }
  for (const m of arr(e.user_mentions).filter(isObj)) {
    facets.push({ type: "mention", indices: m.indices as [number, number], original: str(m.screen_name) ?? undefined });
  }
  for (const h of arr(e.hashtags).filter(isObj)) {
    facets.push({ type: "hashtag", indices: h.indices as [number, number], original: str(h.text) ?? undefined });
  }
  for (const s of arr(e.symbols).filter(isObj)) {
    facets.push({ type: "cashtag", indices: s.indices as [number, number], original: str(s.text) ?? undefined });
  }
  for (const m of arr(e.media).filter(isObj)) {
    facets.push({ type: "media", indices: m.indices as [number, number], original: str(m.url) ?? undefined });
  }
  return facets;
}

function bindingStr(b: Json, key: string): string | null {
  const v = isObj(b[key]) ? (b[key] as Json) : null;
  return v ? str(v.string_value) : null;
}

function syndCardAndPoll(t: Json): { card: LinkCard | null; poll: Poll | null } {
  const c = isObj(t.card) ? t.card : null;
  if (!c) return { card: null, poll: null };
  const b = isObj(c.binding_values) ? c.binding_values : {};
  const name = str(c.name) ?? "";
  if (/^poll\dchoice/.test(name)) {
    const choices: { label: string; count: number | null; percentage: number }[] = [];
    for (let i = 1; i <= 4; i++) {
      const label = bindingStr(b, `choice${i}_label`);
      if (label == null) continue;
      choices.push({ label, count: num(bindingStr(b, `choice${i}_count`)), percentage: 0 });
    }
    const total = choices.reduce((a, x) => a + (x.count ?? 0), 0);
    for (const ch of choices) ch.percentage = total ? Math.round(((ch.count ?? 0) / total) * 1000) / 10 : 0;
    const final = isObj(b.counts_are_final) && (b.counts_are_final as Json).boolean_value === true;
    return { card: null, poll: choices.length ? { choices, totalVotes: total, status: final ? "Final results" : null } : null };
  }
  const imgKey = ["summary_photo_image_large", "thumbnail_image_large", "photo_image_full_size_large", "summary_photo_image", "thumbnail_image"].find((k) => isObj(b[k]));
  const img = imgKey ? (b[imgKey] as Json & { image_value?: Json }).image_value : null;
  const card: LinkCard = {
    url: bindingStr(b, "card_url") ?? str(c.url),
    title: bindingStr(b, "title"),
    description: bindingStr(b, "description"),
    domain: bindingStr(b, "vanity_url") ?? bindingStr(b, "domain"),
    image: isObj(img) && str(img.url) ? { url: str(img.url)!, width: num(img.width), height: num(img.height) } : null,
  };
  return { card: card.title || card.image ? card : null, poll: null };
}

function syndArticle(t: Json): Article | null {
  const a = isObj(t.article) ? t.article : null;
  if (!a) return null;
  const cm = isObj(a.cover_media) && isObj(a.cover_media.media_info) ? a.cover_media.media_info : null;
  const img = cm ? bestPbsImage(str(cm.original_img_url)) : null;
  const w = cm ? num(cm.original_img_width) : null;
  const h = cm ? num(cm.original_img_height) : null;
  return articleStub({
    id: str(a.rest_id),
    title: str(a.title),
    previewText: str(a.preview_text),
    cover: img ? { type: "photo", url: img, width: w, height: h, aspectRatio: ratio(w, h), videoUrl: null, durationMs: null, palette: [] } : null,
  });
}

function syndPost(t: Json, depth = 0): Post {
  const user = isObj(t.user) ? t.user : {};
  const quote = depth < 2 && isObj(t.quoted_tweet) ? syndPost(t.quoted_tweet, depth + 1) : null;
  const quotedId = quote?.id ?? (t.quoted_tweet_id_str != null ? String(t.quoted_tweet_id_str) : null);
  const dtr = arr(t.display_text_range);
  const text = buildText(str(t.text) ?? "", syndFacets(t), { quoteId: quotedId, displayStart: num(dtr[0]) ?? 0 });
  const { card, poll } = syndCardAndPoll(t);
  const created = str(t.created_at);
  const handle = str(user.screen_name) ?? "";
  const id = String(t.id_str ?? "");
  const cn = isObj(t.birdwatch_pivot) && isObj(t.birdwatch_pivot.subtitle) ? str(t.birdwatch_pivot.subtitle.text) : null;
  return {
    id,
    url: `https://x.com/${handle}/status/${id}`,
    author: { name: str(user.name) ?? "", handle, avatar: upscaleAvatar(str(user.profile_image_url_https)), verified: syndVerified(user) },
    createdAt: created ? Date.parse(created) : null,
    text: text.text,
    segments: text.segments,
    lang: str(t.lang),
    isLong: "note_tweet" in t,
    metrics: { replies: num(t.conversation_count), reposts: null, quotes: null, likes: num(t.favorite_count), bookmarks: null, views: null },
    media: syndMedia(t),
    quote,
    poll,
    card,
    replyingTo: t.in_reply_to_status_id_str ? { handle: str(t.in_reply_to_screen_name), statusId: String(t.in_reply_to_status_id_str) } : null,
    communityNote: cn,
    quotedId,
    quoteUnavailableReason: null,
    article: syndArticle(t),
    ...POST_DEFAULTS,
    source: "syndication",
  };
}

async function fetchSyndRaw(id: string): Promise<Json> {
  const { body } = await fetchJson(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${syndToken(id)}`, { "User-Agent": UA });
  if (!isObj(body) || !body.id_str) throw new SourceError("syndication: no tweet in response", true);
  return body;
}

/* ---------------------------------------------------------------- pipeline */

async function withRetry<T>(fn: () => Promise<T>, attempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (err instanceof SourceError && err.notFound) break; // no point retrying a definite 404
      if (err instanceof BudgetError) break;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 400));
    }
  }
  throw lastErr;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * vxtwitter drops everything after the first link in long posts, and the link itself
 * disappears too, so the remaining text cannot be checked for links. Treat every long
 * vxtwitter post as possibly truncated (verified with 2122233780371083553: 2137 of 4997 chars).
 */
function vxLooksTruncated(p: Post): boolean {
  return p.isLong;
}

export type ForceSource = "vxtwitter" | "syndication" | null;

/** The single-post result: TweetResponse without the chain fields that /api/tweet adds on top. */
export type ResolvedTweet = Pick<TweetResponse, "ok" | "source" | "truncated" | "possiblyTruncated" | "warnings" | "fetchedAt" | "post" | "articleTruncated">;

/** Copy the response-level source/truncation flags onto the post itself and flag article bodies. */
function finish(r: Omit<ResolvedTweet, "articleTruncated">): ResolvedTweet {
  const post: Post = { ...r.post, source: r.source, truncated: r.truncated, possiblyTruncated: r.possiblyTruncated };
  const articleTruncated = !!post.article?.truncated;
  const warnings = [...r.warnings];
  if (articleTruncated) {
    warnings.push(
      r.source === "fxtwitter"
        ? "This post is an X Article but its body was not returned; only the title, preview and cover are available."
        : "This post is an X Article; the fallback source only provides its title, preview and cover, not the full body.",
    );
  }
  return { ...r, post, warnings, articleTruncated };
}

/**
 * Resolve a post through fxtwitter -> vxtwitter -> syndication.
 * `force` skips earlier sources (used to test the fallbacks: /api/tweet/:id?force=vxtwitter).
 */
export async function resolveTweet(id: string, force: ForceSource = null): Promise<ResolvedTweet | { notFound: true; errors: string[] }> {
  const warnings: string[] = [];
  const errors: string[] = [];
  let notFoundVotes = 0;

  // 1. fxtwitter (primary, has full note-tweet text and facets)
  if (!force) try {
    const { post } = await withRetry(() => fromFx(id));
    let source: TweetResponse["source"] = "fxtwitter";
    let finalPost = post;
    let possiblyTruncated = false;

    // Edge case: a long post that fx did not flag as a note tweet. Only worth checking
    // when the text is near the 280 weighted-char limit.
    if (!post.isLong && weightedLength(post.text) >= 200) {
      try {
        const synd = await fetchSyndRaw(id);
        if ("note_tweet" in synd) {
          warnings.push("X reports this as a long post but fxtwitter returned short text; cross-checked with vxtwitter.");
          try {
            const vx = await fromVx(id);
            if (vx.text.length > post.text.length) {
              finalPost = { ...post, text: vx.text, segments: vx.segments, isLong: true };
              source = "vxtwitter";
              possiblyTruncated = vxLooksTruncated(finalPost);
            } else {
              possiblyTruncated = true;
            }
          } catch (e) {
            possiblyTruncated = true;
            warnings.push(`vxtwitter cross-check failed: ${errMsg(e)}`);
          }
        }
      } catch {
        // syndication check is best-effort
      }
    }
    return finish({ ok: true, source, truncated: false, possiblyTruncated, warnings, fetchedAt: Date.now(), post: finalPost });
  } catch (e) {
    errors.push(errMsg(e));
    if (e instanceof SourceError && e.notFound) notFoundVotes++;
  }

  // 2. vxtwitter
  if (force !== "syndication") try {
    const post = await withRetry(() => fromVx(id));
    const possiblyTruncated = vxLooksTruncated(post);
    warnings.push("fxtwitter was unavailable; loaded from vxtwitter (no verification badge, bookmarks or views).");
    if (possiblyTruncated) warnings.push("This is a long post and vxtwitter is known to drop text after links in long posts. The text may be incomplete.");
    return finish({ ok: true, source: "vxtwitter", truncated: false, possiblyTruncated, warnings, fetchedAt: Date.now(), post });
  } catch (e) {
    errors.push(errMsg(e));
    if (e instanceof SourceError && e.notFound) notFoundVotes++;
  }

  // 3. syndication (short text only for long posts)
  try {
    const raw = await withRetry(() => fetchSyndRaw(id));
    const post = syndPost(raw);
    const truncated = "note_tweet" in raw;
    warnings.push("fxtwitter and vxtwitter were unavailable; loaded from X's embed API.");
    if (truncated) warnings.push("This is a long post and X's embed API only returns the first ~280 characters. The text is TRUNCATED.");
    return finish({ ok: true, source: "syndication", truncated, possiblyTruncated: truncated, warnings, fetchedAt: Date.now(), post });
  } catch (e) {
    errors.push(errMsg(e));
    if (e instanceof SourceError && e.notFound) notFoundVotes++;
  }

  if (notFoundVotes > 0) return { notFound: true, errors };
  throw new Error(errors.join("; "));
}

/* ------------------------------------------------------------ fx threads */

export type FxThreadEntry = { kind: "post"; post: Post } | { kind: "tombstone"; id: string; reason: string };

/**
 * GET api.fxtwitter.com/2/thread/:id. Verified behavior (Nov 2026):
 * - `thread` holds the whole reply chain ABOVE the post (any author, root first), the post itself,
 *   and the author's self-replies AFTER it (fx follows the author's continuation downwards).
 * - entries are full v2 status objects (full note-tweet text, facets, media, metrics) or tombstones.
 * - /2/status/:id always returns `thread: null`.
 */
export async function fetchFxThread(id: string): Promise<FxThreadEntry[]> {
  const { status, body } = await fetchJson(`https://api.fxtwitter.com/2/thread/${id}`, { "User-Agent": UA });
  if (!isObj(body) || !Array.isArray(body.thread)) {
    const code = isObj(body) ? num(body.code) : null;
    throw new SourceError(`fxtwitter thread ${code ?? status}`, code === 404 || status === 404);
  }
  const out: FxThreadEntry[] = [];
  for (const t of body.thread) {
    if (!isObj(t) || t.id == null) continue;
    if (isTombstone(t)) out.push({ kind: "tombstone", id: String(t.id), reason: tombstoneReason(t) });
    else out.push({ kind: "post", post: { ...fxPost(t), source: "fxtwitter" } });
  }
  return out;
}
