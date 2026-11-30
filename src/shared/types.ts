// Normalized post shape shared by the Worker (/api/tweet) and the editor UI.
// Every source (fxtwitter, vxtwitter, syndication) is mapped into this shape.
// API.md documents every field, including nullability, for non-TypeScript clients.
//
// Fields marked "optional in TS" below are optional only because the editor builds
// posts by hand (manual mode). The API ALWAYS sends them (never omitted).

export type VerifiedKind = "none" | "blue" | "gold" | "grey";

export type SegmentKind = "text" | "mention" | "hashtag" | "cashtag" | "url";

export interface Segment {
  kind: SegmentKind;
  /** Text as it should be displayed (url segments use the short display form, or the anchor text in articles). */
  text: string;
  /** Link target for mentions / hashtags / urls. Omitted for kind "text". */
  href?: string;
  /** Omitted when false. */
  bold?: boolean;
  /** Omitted when false. */
  italic?: boolean;
  /** Omitted when false. Only produced for X Article text. */
  strikethrough?: boolean;
}

export interface MediaItem {
  type: "photo" | "video" | "gif";
  /**
   * Image to render: the photo itself, or the video/gif thumbnail, at the highest resolution pbs
   * serves (`?format=jpg&name=orig` form). Always a twimg URL; proxy it through /api/media.
   * Swap `name=orig` for `large` / `medium` / `small` for a lighter copy.
   */
  url: string;
  /** Pixel size of the original media (for video: the source video). Null when the source does not say. */
  width: number | null;
  height: number | null;
  /** width / height, rounded to 4 decimals. Null when unknown. Optional in TS; always sent by the API. */
  aspectRatio?: number | null;
  /** Direct video url (mp4) for video/gif, null for photos. Not proxied by /api/media. */
  videoUrl?: string | null;
  /** Video duration in ms. Null for photos, gifs (they loop), and when unknown. */
  durationMs?: number | null;
  /** The author's description of the image (alt text), or null. Optional in TS; always sent. */
  altText?: string | null;
}

export interface PollChoice {
  label: string;
  count: number | null;
  percentage: number;
}

export interface Poll {
  choices: PollChoice[];
  totalVotes: number | null;
  status: string | null;
}

export interface LinkCard {
  url: string | null;
  title: string | null;
  description: string | null;
  domain: string | null;
  image: { url: string; width: number | null; height: number | null } | null;
}

export interface Metrics {
  replies: number | null;
  reposts: number | null;
  quotes: number | null;
  likes: number | null;
  bookmarks: number | null;
  views: number | null;
}

export interface Author {
  name: string;
  handle: string;
  avatar: string | null;
  verified: VerifiedKind;
}

/* ------------------------------------------------------------- X Articles */

export interface ColorSwatch {
  r: number;
  g: number;
  b: number;
  /** Share of the image covered by this color, 0-100. */
  percentage: number;
}

export interface ArticleMedia {
  type: "photo" | "video" | "gif";
  /** Image (or video/gif poster) at original resolution. twimg URL; proxy it through /api/media. */
  url: string;
  width: number | null;
  height: number | null;
  aspectRatio: number | null;
  /** Best mp4 for video/gif, null for photos. */
  videoUrl: string | null;
  durationMs: number | null;
  /** Dominant colors computed by X, largest first. Empty when X does not provide them. */
  palette: ColorSwatch[];
}

export type ArticleBlockType =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "blockquote"
  | "unorderedListItem"
  | "orderedListItem"
  | "codeBlock"
  /** One or more images / videos. See `media` and `caption`. */
  | "media"
  /** An embedded X post. See `postId`; fetch it with /api/tweet/:id. */
  | "post"
  | "divider";

export interface ArticleBlock {
  type: ArticleBlockType;
  /** Rich text for text blocks. Empty array for media / post / divider blocks. */
  segments: Segment[];
  /** Plain text of the block ("" for media / post / divider). */
  text: string;
  /** List nesting depth, 0 = top level. */
  depth: number;
  /** Media for "media" blocks; empty array otherwise. */
  media: ArticleMedia[];
  /** Caption for "media" blocks; null otherwise or when there is none. */
  caption: string | null;
  /** Embedded post id for "post" blocks; null otherwise. */
  postId: string | null;
}

export interface Article {
  /** Article id (differs from the post id). */
  id: string;
  url: string;
  title: string;
  /** X's short teaser (first ~200 chars). */
  previewText: string;
  coverImage: ArticleMedia | null;
  /** Unix epoch ms; null when unknown. */
  createdAt: number | null;
  modifiedAt: number | null;
  /** Full body. Empty when `truncated` is true. */
  blocks: ArticleBlock[];
  /** True when the full body could not be obtained (only title / preview / cover are available). */
  truncated: boolean;
}

/* ------------------------------------------------------------------ posts */

export type PostSource = "fxtwitter" | "vxtwitter" | "syndication" | "manual";

export interface Post {
  id: string;
  url: string;
  author: Author;
  /** Unix epoch milliseconds. */
  createdAt: number | null;
  /** Full plain text (urls expanded), used for length checks and copy. */
  text: string;
  /** Rich text segments used for rendering. */
  segments: Segment[];
  lang: string | null;
  /** True for X Premium long posts ("note tweets"). */
  isLong: boolean;
  metrics: Metrics;
  media: MediaItem[];
  /** The quoted post, possibly with its own `quote` (see `quoteDepth` on /api/tweet). */
  quote: Post | null;
  poll: Poll | null;
  card: LinkCard | null;
  replyingTo: { handle: string | null; statusId: string | null } | null;
  communityNote: string | null;
  /**
   * Id of the post this one quotes, or null if it quotes nothing. Set even when `quote` is null
   * because the depth limit was reached or the quoted post is unavailable. Optional in TS; always sent.
   */
  quotedId?: string | null;
  /** Why the quoted post could not be loaded (deleted, private...). Null when it loaded or there is none. Optional in TS; always sent. */
  quoteUnavailableReason?: string | null;
  /** X Article (long-form post) attached to this post, or null. Optional in TS; always sent. */
  article?: Article | null;
  /** The author or X flagged the media as sensitive (X blurs it behind a warning). Optional in TS; always sent. */
  sensitive?: boolean;
  /**
   * Set when the link was a repost (retweet) of this post: who reposted it. `post` is the original
   * (its id differs from the requested one). Null otherwise, and always null from syndication. Optional in TS; always sent.
   */
  repostedBy?: Author | null;
  /** Where this post's data came from. Optional in TS; always sent. */
  source?: PostSource;
  /** This post's text is definitely incomplete. Optional in TS; always sent. */
  truncated?: boolean;
  /** This post's text may be incomplete. Optional in TS; always sent. */
  possiblyTruncated?: boolean;
}

/** An entry in a reply chain or thread: a post, or a placeholder for a missing one. */
export interface ThreadItem {
  id: string;
  url: string;
  /** False when the post is deleted, private, or could not be fetched. */
  available: boolean;
  /** The post when `available`, otherwise null. */
  post: Post | null;
  /** Null when available; otherwise a short human-readable reason. */
  unavailableReason: string | null;
}

export interface ThreadInfo {
  /** The author's self-thread in order, oldest first, INCLUDING the requested post. */
  items: ThreadItem[];
  /** Index of the requested post in `items`. */
  focalIndex: number;
  /** False when the thread could only be partially loaded (e.g. later posts are missing). */
  complete: boolean;
}

export interface TweetResponse {
  ok: true;
  source: PostSource;
  /** Definitely truncated: the full text of the main post could not be obtained. */
  truncated: boolean;
  /** Might be truncated (e.g. a fallback source that is known to drop text). */
  possiblyTruncated: boolean;
  warnings: string[];
  fetchedAt: number;
  post: Post;

  /* The fields below are optional in TS for older cached payloads; the API always sends them. */

  /** The effective quote depth limit used (after clamping). */
  quoteDepth?: number;
  /** How many quote levels were actually returned under `post` (0 = no quote). */
  quoteDepthReached?: number;
  /** When the chain goes deeper than `quoteDepth`: the depth of the last returned level, whose `quotedId` points further. Null otherwise. */
  quoteTruncatedAtDepth?: number | null;
  /** Reply chain above `post`, oldest first (root first when `ancestorsRootReached`). Empty for non-replies or `ancestors=0`. */
  ancestors?: ThreadItem[];
  /** True when more ancestors exist above the first one returned (raise `ancestors` to get them). */
  ancestorsTruncated?: boolean;
  /** True when `ancestors[0]` is the conversation root (or `post` itself is not a reply). */
  ancestorsRootReached?: boolean;
  /** The author's self-thread. Null unless `thread=1` was requested. */
  thread?: ThreadInfo | null;
  /** True when `post.article` exists but its full body is not available. False otherwise. */
  articleTruncated?: boolean;
  /** Set when `post` is an older version of an edited post: the id of the latest version. Null otherwise. */
  latestVersionId?: string | null;
}

/**
 * Why a post cannot be shown (404 responses, unavailable quotes and reply-chain entries).
 * - `private`: protected account, only approved followers can see it
 * - `deleted`: X says the post was deleted
 * - `suspended`: the author's account is suspended
 * - `deactivated`: the author's account no longer exists
 * - `blocked`: the author blocked the viewer X's data comes from
 * - `withheld`: withheld in some countries (legal request)
 * - `age_restricted`: X hides it from logged-out viewers (sensitive / adult content)
 * - `not_found`: no source knows this id (deleted, or the link is wrong)
 * - `unavailable`: X hides it without saying why
 */
export type UnavailableReason = "private" | "deleted" | "suspended" | "deactivated" | "blocked" | "withheld" | "age_restricted" | "not_found" | "unavailable";

export interface TweetError {
  ok: false;
  /** Plain-language message, safe to show to the user as is. */
  error: string;
  status: number;
  /** Only on 404 from /api/tweet: why the post cannot be shown. */
  reason?: UnavailableReason;
}

/* ------------------------------------------------------------ export log */

export interface ExportClientInfo {
  /** BCP-47 language of the browser, e.g. "en-US". */
  lang: string | null;
  /** IANA time zone, e.g. "Asia/Jerusalem". */
  tz: string | null;
  viewport: { width: number; height: number } | null;
}

/** Body of POST /api/exports. */
export interface ExportRequest {
  /** Exported post id, or null for a manually written post. */
  postId: string | null;
  /** e.g. "png", "jpeg", "webp", "zip". */
  format: string;
  scale: number;
  /** Final image size in px. */
  width: number;
  height: number;
  /** Theme name / id, or null. */
  theme: string | null;
  client: ExportClientInfo | null;
}

export interface ExportResponse {
  ok: true;
  exportId: string;
  /** Short string to embed in image metadata and the invisible watermark. */
  stamp: string;
}

export interface ExportRecord {
  exportId: string;
  stamp: string;
  createdAt: number;
  ip: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
  asn: number | null;
  asOrganization: string | null;
  userAgent: string | null;
  referer: string | null;
  origin: string | null;
  postId: string | null;
  format: string;
  scale: number;
  width: number;
  height: number;
  theme: string | null;
  clientLang: string | null;
  clientTz: string | null;
  viewportWidth: number | null;
  viewportHeight: number | null;
  /**
   * Made by an automated test: X-XPS-Test with the admin token, a non-browser or headless User-Agent,
   * or an internal IP (see /api/admin/internal-ips).
   */
  isTest: boolean;
  /** Made from a browser the owner marked with the xps_owner cookie (/api/admin/owner-device). */
  isOwner: boolean;
}

export interface ExportListResponse {
  ok: true;
  items: ExportRecord[];
  /** Pass as `cursor` to get the next (older) page; null when there are no more rows. */
  nextCursor: string | null;
}

export interface ExportStatsResponse {
  ok: true;
  days: number;
  /** Whether test exports are counted (`includeTests=1`); they are left out by default. */
  includeTests: boolean;
  /** Whether the owner's own exports are counted (`includeOwner=1`); they are left out by default. */
  includeOwner: boolean;
  total: number;
  totalInRange: number;
  perDay: { day: string; count: number }[];
  topPosts: { postId: string; count: number }[];
  countries: { country: string; count: number }[];
  formats: { format: string; count: number }[];
}

/** An entry of /api/admin/internal-ips: exports from it are tests. */
export interface InternalIp {
  /** Canonical IPv4 / IPv6 address, or an IPv6 /64 prefix like "2600:4040:a33a:a300::/64". */
  ip: string;
  label: string | null;
  createdAt: number | null;
}
