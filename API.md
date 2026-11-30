# XPost Studio API

The XPost Studio Worker serves the editor and a small JSON API under `/api/*`.

- Production: https://xpost-studio.pages.dev (Cloudflare Pages; `PUBLIC_ORIGIN` in `wrangler.jsonc`). All paths below are relative to the site origin.
- Local: `npm run dev` (Worker on :8787, after `npm run db:migrate:local`) or `npm run preview` (production-like Pages emulation on :8788)
- TypeScript source of truth for every shape below: `src/shared/types.ts`

## Conventions

- All responses are JSON (`application/json; charset=utf-8`), except `/api/media` (image bytes) and `/api/health` (`ok`).
- Errors always have the shape `TweetError`:
  ```json
  { "ok": false, "error": "Human readable message", "status": 404 }
  ```
  `error` is plain language and safe to show to the user as is. `404`s from `/api/tweet` also carry `reason` (see below).
- Timestamps are Unix epoch milliseconds (`number`).
- Ids of posts are decimal strings (snowflakes do not fit in a double).
- **Nullability:** a field typed `T | null` is always present and may be `null`. A field marked *omitted when false* (only `Segment.href/bold/italic/strikethrough`) can be missing. No other field is ever omitted.
  Some fields are declared optional (`?`) in `types.ts` only because the editor builds posts by hand; the API always sends them. They are listed as non-optional here.
- Kotlin mapping hint: `T | null` -> `T?`, omitted-when-false booleans -> `Boolean = false`, `href` -> `String? = null`, string unions -> enums with `@SerialName`.

## CORS

| Endpoint | Allowed origins | Methods |
|---|---|---|
| `GET /api/tweet/:id`, `/api/media`, `/api/health` | `*` | `GET, HEAD, OPTIONS` |
| `POST /api/exports` | the deployment's own origin (`PUBLIC_ORIGIN`), `http(s)://localhost:<any port>`, `127.0.0.1`, `[::1]` | `POST, OPTIONS` |
| `/api/admin/*` | same as `POST /api/exports` | `GET, POST, DELETE, OPTIONS` (POST / DELETE only where listed below) |

Preflight for the restricted endpoints returns `403` for other origins; a POST carrying a foreign `Origin` header is rejected with `403`. Requests without an `Origin` header (curl, native apps) are allowed. Allowed request headers: `Content-Type, Authorization` (plus `X-XPS-Test` for `POST /api/exports`).

---

## `GET /api/tweet/:id`

Loads one X post and, optionally, its quote chain, reply ancestors and self-thread.

Sources, in order: FxTwitter API v2 (full long-post text, facets, articles), vxtwitter (fallback, may drop text after links in long posts), X syndication (fallback, long posts cut at about 280 characters). Fallbacks never hide truncation: see `truncated` / `possiblyTruncated` at the top level and on every post.

The requested post (not its quotes or ancestors) is also cross-checked against X syndication, in parallel with FxTwitter. This catches long posts from early 2023 that FxTwitter returns as short text (the full text then comes from vxtwitter, flagged `possiblyTruncated`), and edits (`latestVersionId`).

### Path and query parameters

| Param | Type | Default | Range | Meaning |
|---|---|---|---|---|
| `:id` | digits | - | 1 to 2^63-1 | Post id (leading zeros are ignored). Anything else, including ids above 2^63-1 or longer than 19 digits, returns `400`. |
| `quoteDepth` | int | `3` | 1-10 (clamped) | Quote levels to return below the post: `post.quote` is depth 1, `post.quote.quote` depth 2, and so on. |
| `ancestors` | int | `5` | 0-20 (clamped) | Number of posts above a reply to return (nearest ones). `0` turns the lookup off. |
| `thread` | flag | off | `1`, `true`, `yes`, `on` or empty | Also return the author's self-thread. |
| `nocache` | flag | off | - | Skip all caches (still writes fresh results). Admin only (`Authorization: Bearer <ADMIN_TOKEN>`); ignored otherwise. |
| `force` | `vxtwitter` \| `syndication` | none | - | Debug: skip FxTwitter (and vxtwitter) for the main post. Never cached. Admin only (bearer token); ignored otherwise. |

Out-of-range numbers are clamped, and invalid numbers fall back to the default. `quoteDepth=0` is treated as `1`.

### Response: `TweetResponse`

| Field | Type | Notes |
|---|---|---|
| `ok` | `true` | |
| `source` | `"fxtwitter" \| "vxtwitter" \| "syndication"` | Source of the main post. |
| `truncated` | `boolean` | The main post's text is definitely incomplete. |
| `possiblyTruncated` | `boolean` | The main post's text may be incomplete. |
| `warnings` | `string[]` | Human-readable notes. These include truncation anywhere in the response, fallbacks, cut chains and missing article bodies. Show them to the user. |
| `fetchedAt` | `number` | epoch ms |
| `post` | `Post` | The post, with its quote chain nested in `post.quote`. |
| `quoteDepth` | `number` | Effective limit after clamping. |
| `quoteDepthReached` | `number` | Levels actually returned (`0` = no quote). |
| `quoteTruncatedAtDepth` | `number \| null` | Set when the chain goes, or may go, deeper than what was returned. It is the depth of the last returned level, whose `quotedId` normally points further. In the rare case that a level could only be taken from its parent's inline copy (upstream error or the per-call limit), `quotedId` may be `null` because the continuation is unknown, and a warning explains this. Offer "show all" by repeating the request with `quoteDepth=10`, or with `/api/tweet/<that quotedId>` for chains deeper than 10. |
| `ancestors` | `ThreadItem[]` | The reply chain above `post`, **oldest first**. Empty when `post` is not a reply or when `ancestors=0`. |
| `ancestorsTruncated` | `boolean` | More ancestors exist above `ancestors[0]`. Raise `ancestors` to get them. |
| `ancestorsRootReached` | `boolean` | `ancestors[0]` is the conversation root (also `true` for non-replies). `false` when the chain is cut by the limit, or stops at an unavailable post whose own parent is unknown. |
| `thread` | `ThreadInfo \| null` | `null` unless `thread=1`. |
| `articleTruncated` | `boolean` | `post.article` exists but its full body is not available (same as `post.article.truncated`). `false` when there is no article. |
| `latestVersionId` | `string \| null` | Set when the link points at an older version of an edited post: the id of the latest version (a warning says so too). Offer "show the latest version". `null` otherwise. |

Status codes: `200`, `400` (bad id), `404` (the post can't be shown, see `reason`), `502` (every source failed). A missing *quoted* or *ancestor* post never fails the request; it becomes a placeholder (see below).

A `404` body is `{ ok: false, error, status: 404, reason }`, with `error` already worded for people:

| `reason` | Meaning | `error` |
|---|---|---|
| `private` | Protected account | This post is from a private account. X only shows it to people the author approved. |
| `deleted` | X says it was deleted | This post was deleted by its author. |
| `suspended` | The author's account is suspended | This post is from a suspended account, so X no longer shows it. |
| `deactivated` | The author's account no longer exists | This post is from an account that no longer exists. |
| `blocked` | The author limited who can see it | The author has limited who can see this post, so it can't be loaded. |
| `withheld` | Withheld in some countries | This post is withheld in some countries, so X doesn't show it here. |
| `age_restricted` | Hidden from logged-out viewers | X only shows this post to signed-in adults (age-restricted content), so it can't be loaded. |
| `not_found` | No source knows the id | Couldn't find this post. It may have been deleted, or the link may be wrong. |
| `unavailable` | X hides it without saying why | X says this post is unavailable. It may be deleted, private or restricted. |

Quote placeholders (`quoteUnavailableReason`) and reply-chain placeholders (`unavailableReason`) use the same sentences. `404`s may be cached by the browser for 60 seconds.

Headers: `X-Cache: HIT|MISS`, `X-Source`, `Cache-Control: public, max-age=600`. Only complete results are cached, meaning nothing truncated, no transient errors and no missing article body.

### `Post`

| Field | Type | Notes |
|---|---|---|
| `id` | `string` | |
| `url` | `string` | `https://x.com/<handle>/status/<id>` |
| `author` | `Author` | |
| `createdAt` | `number \| null` | epoch ms |
| `text` | `string` | Full plain text, with URLs expanded and media and quote links removed. May be `""` (e.g. a post that only quotes, or an article post). |
| `segments` | `Segment[]` | Rich text for rendering; concatenating `segment.text` gives the display text. |
| `lang` | `string \| null` | |
| `isLong` | `boolean` | X Premium long post. |
| `metrics` | `Metrics` | |
| `media` | `MediaItem[]` | Usually up to 4, but X now allows more (posts with 6, 7, 10 and 11 items exist). Don't assume a maximum. |
| `quote` | `Post \| null` | Quoted post (recursive up to `quoteDepth`). The deepest returned level always has `quote: null`. |
| `quotedId` | `string \| null` | Id of the quoted post, even when `quote` is `null` because of the depth limit or because the quoted post is unavailable. |
| `quoteUnavailableReason` | `string \| null` | Set when this post quotes something that could not be loaded (deleted or private). |
| `poll` | `Poll \| null` | |
| `card` | `LinkCard \| null` | |
| `replyingTo` | `{ handle: string \| null, statusId: string \| null } \| null` | |
| `communityNote` | `string \| null` | |
| `article` | `Article \| null` | X Article (long-form post). |
| `repostedBy` | `Author \| null` | The link was a repost (retweet) id: `post` is the original (a different `id`) and this is who reposted it (`verified` is always `"none"`). Show "<name> reposted" like X. Null otherwise, and always null after a fallback to syndication. |
| `sensitive` | `boolean` | X flags the media as sensitive (X shows it blurred behind a warning). Consider blurring or asking before export. |
| `source` | `"fxtwitter" \| "vxtwitter" \| "syndication"` | Where this post's data came from. |
| `truncated` | `boolean` | This post's text is definitely incomplete. |
| `possiblyTruncated` | `boolean` | This post's text may be incomplete. |

Reading the quote chain on a post: `quote != null` means it is loaded. `quote == null && quotedId != null && quoteUnavailableReason == null` means there are more levels (beyond the depth limit). `quoteUnavailableReason != null` means the quoted post is gone.

### `Author`

`{ name: string, handle: string, avatar: string | null, verified: "none" | "blue" | "gold" | "grey" }`. `avatar` is the 400x400 pbs URL.

### `Segment`

| Field | Type | Notes |
|---|---|---|
| `kind` | `"text" \| "mention" \| "hashtag" \| "cashtag" \| "url"` | |
| `text` | `string` | Display text. `url` segments in posts use X's short display form; in articles they use the link's anchor text. |
| `href` | `string` | Omitted for `text`. |
| `bold`, `italic` | `boolean` | Omitted when false. |
| `strikethrough` | `boolean` | Omitted when false (articles only). |

### `Metrics`

`{ replies, reposts, quotes, likes, bookmarks, views }`, each `number | null` (`null` when the source does not provide it: vxtwitter has no quotes, bookmarks or views; syndication has no reposts, quotes, bookmarks or views).

### `MediaItem`

| Field | Type | Notes |
|---|---|---|
| `type` | `"photo" \| "video" \| "gif"` | |
| `url` | `string` | Photo, or video or gif thumbnail, at the **highest resolution**: `https://pbs.twimg.com/<path>?format=jpg&name=orig`. Use the `format=` form; with a `.jpg` path pbs ignores `name=orig` for video thumbnails and serves 1200x675 instead of 1280x720. Replace `name=orig` with `large` (max 2048), `medium` or `small` for lighter copies (thumbnails of 4K videos are 3840x2160 at `orig`). Load it through `/api/media`. |
| `width`, `height` | `number \| null` | Size of the original media. For videos, this is the source video. The thumbnail has the same aspect ratio but can be smaller (e.g. `ext_tw_video_thumb` tops out at 720x1280 for a 2160x3840 video). |
| `aspectRatio` | `number \| null` | `width / height`, 4 decimals. |
| `videoUrl` | `string \| null` | mp4 for video and gif, `null` for photos. Not served by `/api/media`. |
| `altText` | `string \| null` | The author's image description, when given. |
| `durationMs` | `number \| null` | Videos only. `null` for photos and gifs (gifs loop) or when unknown. Use it for a play badge and duration label. |

### `Poll`, `LinkCard`

```ts
Poll     { choices: { label: string, count: number | null, percentage: number }[], totalVotes: number | null, status: string | null }
LinkCard { url: string | null, title: string | null, description: string | null, domain: string | null,
           image: { url: string, width: number | null, height: number | null } | null }
```

- `Poll.status`: `"Final results"`, or the time left for an open poll (`"3 days left"`, `"5 hours left"`, `"12 minutes left"`, computed when the post was fetched, so up to 10 minutes stale), or `null` when the source doesn't say.
- `LinkCard`: website, YouTube/player, app and broadcast cards. At least one of `title` and `image` is set. A YouTube link in a quoted or reply-chain post may have `title: null` and a YouTube thumbnail (`i.ytimg.com`, proxy it through `/api/media`); on the requested post the title comes from X. Posts with their own photos or videos never get a card (as on X). Ad cards (promoted "convo" cards, message-me cards) are never returned.

### `ThreadItem` (ancestors and thread entries)

| Field | Type | Notes |
|---|---|---|
| `id` | `string` | |
| `url` | `string` | |
| `available` | `boolean` | `false` for deleted, private or failed posts. |
| `post` | `Post \| null` | Non-null exactly when `available`. Its `quote` is the single inline level (chains are expanded only for the main post); `quotedId` tells whether it quotes something. |
| `unavailableReason` | `string \| null` | Non-null exactly when not `available`. |

### `ThreadInfo`

| Field | Type | Notes |
|---|---|---|
| `items` | `ThreadItem[]` | The author's consecutive self-replies, oldest first, **including the requested post** (whose item holds the fully expanded `post`). |
| `focalIndex` | `number` | Index of the requested post in `items`. |
| `complete` | `boolean` | `false` if the thread source failed and only the earlier posts could be walked, or if it was capped at 100 posts. |

Ancestors and thread overlap by design: in a self-thread, the posts above the requested one appear in both `ancestors` (limited by `ancestors=`) and `thread.items` (unlimited).

### `Article` (X Articles)

FxTwitter returns the **full** article body (Draft.js blocks). vxtwitter and syndication only give the title, preview and cover, so after a fallback `blocks` is empty and `truncated` is `true`.

| Field | Type | Notes |
|---|---|---|
| `id` | `string` | Article id, which is not the post id. |
| `url` | `string` | `https://x.com/i/article/<id>` |
| `title` | `string` | |
| `previewText` | `string` | X's teaser (about 200 chars). |
| `coverImage` | `ArticleMedia \| null` | |
| `createdAt`, `modifiedAt` | `number \| null` | epoch ms |
| `blocks` | `ArticleBlock[]` | The body in order. Empty when `truncated`. |
| `truncated` | `boolean` | |

`ArticleBlock`:

| Field | Type | Notes |
|---|---|---|
| `type` | `"paragraph" \| "heading1" \| "heading2" \| "heading3" \| "blockquote" \| "unorderedListItem" \| "orderedListItem" \| "codeBlock" \| "media" \| "post" \| "divider"` | Unknown Draft.js text blocks become `paragraph`; text is never dropped. Ordered list numbers are not sent: count consecutive `orderedListItem` blocks. |
| `segments` | `Segment[]` | Text blocks: bold, italic and strikethrough, links (`url`, with `text` = anchor text) and mentions. `[]` for media, post and divider. |
| `text` | `string` | Plain text; `""` for media, post and divider. |
| `depth` | `number` | List nesting (0 = top level). |
| `media` | `ArticleMedia[]` | `media` blocks only, otherwise `[]`. |
| `caption` | `string \| null` | `media` blocks only. |
| `postId` | `string \| null` | `post` blocks: an embedded X post. Load it with `/api/tweet/<postId>`. |

`ArticleMedia`: `{ type: "photo" | "video" | "gif", url: string, width: number | null, height: number | null, aspectRatio: number | null, videoUrl: string | null, durationMs: number | null, palette: { r, g, b, percentage }[] }`. `palette` holds X's own dominant colors, largest first; it may be `[]`.

The post that carries an article usually has `text: ""`, or a short teaser with the article link removed.

### Examples

A reply with a 2-ancestor limit (the chain has 4):

```
GET /api/tweet/2124983125864489152?ancestors=2
```
```json
{
  "ok": true, "source": "fxtwitter", "truncated": false, "possiblyTruncated": false,
  "warnings": [], "fetchedAt": 1795972389500,
  "post": {
    "id": "2124983125864489152",
    "url": "https://x.com/SearchDataEng/status/2124983125864489152",
    "author": { "name": "Clint J.", "handle": "SearchDataEng", "avatar": "https://pbs.twimg.com/profile_images/1691604757465763841/YcQynoG__400x400.jpg", "verified": "blue" },
    "createdAt": 1795470432000,
    "text": "@shutupwarren @sama I was going to respond until I saw the 🇨🇦 , fr .. fr!",
    "segments": [
      { "kind": "mention", "text": "@shutupwarren", "href": "https://x.com/shutupwarren" },
      { "kind": "text", "text": " " },
      { "kind": "mention", "text": "@sama", "href": "https://x.com/sama" },
      { "kind": "text", "text": " I was going to respond until I saw the 🇨🇦 , fr .. fr!" }
    ],
    "lang": "en", "isLong": false,
    "metrics": { "replies": 1, "reposts": 0, "quotes": 0, "likes": 1, "bookmarks": 0, "views": 12 },
    "media": [], "quote": null, "poll": null, "card": null,
    "replyingTo": { "handle": "shutupwarren", "statusId": "2124964342202569165" },
    "communityNote": null, "quotedId": null, "quoteUnavailableReason": null, "article": null,
    "source": "fxtwitter", "truncated": false, "possiblyTruncated": false
  },
  "quoteDepth": 3, "quoteDepthReached": 0, "quoteTruncatedAtDepth": null,
  "ancestors": [
    { "id": "2124613167016005746", "url": "https://x.com/SearchDataEng/status/2124613167016005746", "available": true, "post": { "...": "Post" }, "unavailableReason": null },
    { "id": "2124964342202569165", "url": "https://x.com/shutupwarren/status/2124964342202569165", "available": true, "post": { "...": "Post" }, "unavailableReason": null }
  ],
  "ancestorsTruncated": true, "ancestorsRootReached": false,
  "thread": null, "articleTruncated": false
}
```

An unavailable ancestor placeholder:

```json
{ "id": "2126958980073480230", "url": "https://x.com/i/status/2126958980073480230", "available": false, "post": null,
  "unavailableReason": "This post is unavailable. It may be deleted, private, or age-restricted." }
```

A quote chain cut by the limit (`GET /api/tweet/2126958980073480231`, default `quoteDepth=3`; the chain has 5 levels):

```json
{
  "post": { "id": "2126958980073480231", "quotedId": "2126957699581751419",
    "quote": { "id": "2126957699581751419", "quotedId": "2125944241042186601",
      "quote": { "id": "2125944241042186601", "quotedId": "2122003192708018240",
        "quote": { "id": "2122003192708018240", "quotedId": "2105276466019672559", "quote": null, "quoteUnavailableReason": null } } } },
  "quoteDepth": 3, "quoteDepthReached": 3, "quoteTruncatedAtDepth": 3
}
```

A thread (`GET /api/tweet/1925927309380321640?thread=1`):

```json
{ "thread": { "items": [ { "id": "1925927289029636536", "available": true, "post": { "...": "Post" } }, "... 14 items ..." ],
              "focalIndex": 5, "complete": true } }
```

An article block (from `GET /api/tweet/2069465879696576844`):

```json
{ "type": "unorderedListItem", "text": "With @NotionHQ, we're building Custom Agents that understand large Notion workspaces.", "depth": 0,
  "segments": [ { "kind": "text", "text": "With " },
                { "kind": "mention", "text": "@NotionHQ", "href": "https://x.com/NotionHQ" },
                { "kind": "text", "text": ", we're building Custom Agents that understand large Notion workspaces." } ],
  "media": [], "caption": null, "postId": null }
```

### How it works and its limits

- **Quotes:** FxTwitter inlines only one quote level, so each level is fetched on its own and cached per post for 10 minutes. vxtwitter is asked in parallel because its nested `qrt.qrtURL` reveals the id two levels down. Ids advance two levels per round trip, and full fetches of the known levels run concurrently. Cycles are cut with a warning.
- **Ancestors and thread:** one call to FxTwitter `/2/thread/:id` gives the whole chain above the post (any author, root first) plus the author's continuation below it. Missing entries (tombstones), failures and chains cut short are filled in by fetching parents one by one.
- **Per-call budget:** a single `/api/tweet` call makes at most 46 subrequests for its expansions (upstream fetches plus per-post Cache API reads and writes, which share the Workers quota of 50 on the Free plan). If an expansion hits the limit, it stops with a warning and a truncation marker (`quoteTruncatedAtDepth`, `ancestorsTruncated`) rather than failing.
- Ancestor and thread posts get one inline quote level; only the main post's chain is expanded.

---

## `GET /api/media?url=<https url>`

Same-origin image proxy so the export canvas never taints. Only `pbs.twimg.com`, `abs.twimg.com`, `video.twimg.com`, `mosaic.fxtwitter.com` and `i.ytimg.com` (YouTube thumbnails in link cards) are allowed, and only `image/*` responses are passed through. Errors are `text/plain`: `400` (missing or invalid url), `403` (host not allowed), `404` or `502` (upstream), `415` (not an image). Cached for 7 days.

## `GET /api/health`

`200 ok` (text).

---

## `POST /api/exports`

Records one exported image and returns a stamp to embed in it.

Request headers: `Content-Type: application/json`. Body (`ExportRequest`, max 4 KB):

| Field | Type | Rules |
|---|---|---|
| `postId` | `string \| null` | Digits, or `null` for a manually written post. |
| `format` | `string` | Required, 1-16 of `[a-z0-9+-]` (`png`, `jpeg`, `webp`, `zip`...). |
| `scale` | `number` | 0.05-20 |
| `width`, `height` | `number` | 1-100000, rounded |
| `theme` | `string \| null` | max 64 chars |
| `client` | `{ lang: string \| null, tz: string \| null, viewport: { width: number, height: number } \| null } \| null` | `viewport` also accepts `"1600x900"`. |

```
POST /api/exports
{"postId":"2126958980073480231","format":"png","scale":2,"width":2160,"height":2700,"theme":"midnight",
 "client":{"lang":"he-IL","tz":"Asia/Jerusalem","viewport":{"width":1600,"height":900}}}
```
`201 Created`:
```json
{ "ok": true, "exportId": "nkK7GGeOg7WR", "stamp": "XS1-nkK7GGeOg7WR-KUpLEn" }
```

- `exportId`: 12 URL-safe random chars (72 bits).
- `stamp`: `XS1-<exportId>-<6 chars>`, 23 ASCII chars. The last part is an HMAC of the id, which lets the admin lookup tell a real stamp from a forged one. Embed it in PNG `tEXt`, JPEG/WebP EXIF/XMP and the invisible watermark.
- The server also stores `CF-Connecting-IP`, `request.cf` country, region, city, ASN and AS organization, `User-Agent`, `Referer`, `Origin` and the time.
- **Test exports.** An export is stored with `is_test = 1` when any of these holds:
  - the request sends `X-XPS-Test: 1` together with a valid `Authorization: Bearer <ADMIN_TOKEN>` (so a headed test browser can opt in, but nobody else can hide their exports);
  - its `User-Agent` does not start with `Mozilla/` (every browser's does; `node`, `curl/…`, `python-requests/…`, an empty or missing UA do not), or contains `HeadlessChrome` (Playwright/Puppeteer headless);
  - its `CF-Connecting-IP` is an internal IP, or falls inside an internal IPv6 /64 (see [`/api/admin/internal-ips`](#apiadmininternal-ips)). The list is cached per Worker isolate for about 60 seconds, so a new entry can take a minute to apply to new exports everywhere (existing rows are flagged at once).

  Test exports get a real `exportId` and `stamp` like any other, but the admin stats and log leave them out unless `includeTests=1`. Only requests with the valid admin token are exempt from the rate limit; the other rules are not.
- **Owner exports.** When the request carries a valid `xps_owner` cookie (set by [`POST /api/admin/owner-device`](#apiadminowner-device)), the export is stored with `is_owner = 1`. The admin stats and log leave these out unless `includeOwner=1`. The Compose app's `fetch` to `/api/exports` is same-origin, so the browser sends the cookie on its own. `is_test` and `is_owner` are independent.

Errors: `400` (validation, with a message naming the field), `403` (origin not allowed), `405`, `413` (body too large), `415` (not JSON), `429` (rate limit: 30 per minute and 1000 per day per IP; has `Retry-After: 60`), `500`.

---

## Admin endpoints

All require `Authorization: Bearer <ADMIN_TOKEN>` (Worker secret). They return `401` with `WWW-Authenticate` for a wrong or missing token, `405` for a method an endpoint does not take, and `503` if the secret is not set. Responses are `Cache-Control: no-store`.

The exports log and the stats leave out test exports unless `includeTests=1`, and the owner's own exports unless `includeOwner=1` (see `POST /api/exports`). A lookup by `stamp` or `exportId` always finds the export, test, owner or not, so test images still verify.

### `GET /api/admin/exports`

| Param | Default | Notes |
|---|---|---|
| `limit` | 50 | 1-200 |
| `cursor` | none | `nextCursor` from the previous page (newest first). |
| `stamp` | none | Look up the export behind a stamp found in an image. Adds `stampValid: boolean` to the response. |
| `exportId`, `postId`, `ip`, `country` | none | Exact-match filters. |
| `includeTests` | off | `1` also lists test exports. |
| `includeOwner` | off | `1` also lists the owner's own exports. |

```json
{ "ok": true,
  "items": [ { "exportId": "LLjqt9Bq8xTi", "stamp": "XS1-LLjqt9Bq8xTi-XZU_P0", "createdAt": 1795972533325,
               "ip": "203.0.113.7", "country": "US", "region": "New Jersey", "city": "Lakewood", "asn": 701,
               "asOrganization": "Verizon Business", "userAgent": "Mozilla/5.0 ...", "referer": null, "origin": null,
               "postId": null, "format": "jpeg", "scale": 1.5, "width": 1080, "height": 1350, "theme": null,
               "clientLang": "en-US", "clientTz": "UTC", "viewportWidth": 390, "viewportHeight": 844, "isTest": false, "isOwner": false } ],
  "nextCursor": "MTc5NTk3MjUzMzEyNDpmSGlEQlhFc3pwelI" }
```
Every `ExportRecord` field except `exportId`, `stamp`, `createdAt`, `format`, `scale`, `width`, `height`, `isTest` and `isOwner` is nullable. `nextCursor` is `string | null`.

### `GET /api/admin/stats`

| Param | Default | Notes |
|---|---|---|
| `days` | 30 | 1-366, the window for everything except `total`. |
| `top` | 20 | 1-100, the length of `topPosts` and `countries`. |
| `includeTests` | off | `1` counts test exports too. The response echoes it as `includeTests: boolean`. |
| `includeOwner` | off | `1` counts the owner's own exports too. Echoed as `includeOwner: boolean`. |

```json
{ "ok": true, "days": 7, "includeTests": false, "includeOwner": false, "total": 30, "totalInRange": 30,
  "perDay": [ { "day": "2026-11-29", "count": 30 } ],
  "topPosts": [ { "postId": "20", "count": 27 } ],
  "countries": [ { "country": "US", "count": 30 } ],
  "formats": [ { "format": "png", "count": 29 }, { "format": "jpeg", "count": 1 } ] }
```
`perDay` days are UTC and newest first; days without exports are missing. In `countries`, `"unknown"` means Cloudflare gave no country.

```
curl -H "Authorization: Bearer $ADMIN_TOKEN" "$BASE_URL/api/admin/stats?days=7"
```

### `/api/admin/internal-ips`

Exports from these addresses are test exports (`is_test = 1`). An entry is an exact IPv4 or IPv6 address, or an IPv6 /64 prefix (home IPv6 addresses rotate inside their /64). Entries are stored in canonical form: IPv6 lowercase and compressed (RFC 5952), a /64 as its network address, e.g. `2600:4040:a33a:a300::/64`; an IPv4-mapped IPv6 address is stored as IPv4. Other prefix lengths, and IPv4 prefixes, are rejected with `400`. Matching compares the parsed addresses, so any textual form of a client IP matches.

- `GET /api/admin/internal-ips` → `{ "ok": true, "items": [ { "ip": "203.0.113.7", "label": "dev machine", "createdAt": 1796040000000 } ] }` (`InternalIp`; `label` and `createdAt` are nullable), newest first.
- `POST /api/admin/internal-ips` with `{"ip": "2600:4040:a33a:a300::/64", "label": "home"}` (`label` optional, max 100 chars) → `201` for a new entry, `200` when it already existed (the label is updated when given):
  ```json
  { "ok": true, "created": true, "item": { "ip": "2600:4040:a33a:a300::/64", "label": "home", "createdAt": 1796040000000 }, "flagged": 12 }
  ```
  `flagged` is how many existing exports from that IP / prefix were changed to `is_test = 1`.
- `DELETE /api/admin/internal-ips/:ip` (URL-encode the `/` of a prefix: `…/internal-ips/2600%3A4040%3Aa33a%3Aa300%3A%3A%2F64`) → `{ "ok": true, "removed": "<ip>" }`, or `404`. Removing an entry does not un-flag exports already marked as tests.

### `GET /api/admin/whoami-ip`

The caller's `CF-Connecting-IP`, for the admin page's "Add my current IP" / "Add my /64" buttons:
```json
{ "ok": true, "ip": "2600:4040:a33a:a300:1c2d:3e4f:5a6b:7c8d", "family": "ipv6",
  "prefix64": "2600:4040:a33a:a300::/64", "internal": null, "ownerDevice": false }
```
`prefix64` is `null` for IPv4. `internal` is the matching `internal_ips` entry, or `null` (read fresh, not from the cache). `ownerDevice` says whether this browser sent a valid `xps_owner` cookie.

### `/api/admin/owner-device`

Marks the calling browser as one of the owner's ("Don't count exports from this browser" on the admin page), so its exports are stored with `is_owner = 1`.

- `GET` → `{ "ok": true, "ownerDevice": boolean }`.
- `POST` → `{ "ok": true, "ownerDevice": true }` and `Set-Cookie: xps_owner=<deviceId>.<mac>; Path=/; Max-Age=34560000; HttpOnly; Secure; SameSite=Lax` (400 days, the browser maximum). `deviceId` is 128 random bits (an existing valid cookie keeps its id); `mac` is an HMAC-SHA256 of it keyed with `ADMIN_TOKEN`, so changing the token unmarks every device.
- `DELETE` → `{ "ok": true, "ownerDevice": false }` and a `Set-Cookie` that clears the cookie.

The cookie is `HttpOnly`, so page scripts cannot read it; use `GET` to see the state.

---

## Setup notes

- D1 database `xpost-studio`, bound as `DB`. The schema is in `migrations/` (`exports`, and `internal_ips` from `0003`):
  `npm run db:migrate:remote` (or `npm run db:migrate:local`).
- Secret: `npx wrangler pages secret put ADMIN_TOKEN --project-name xpost-studio`. Locally, put `ADMIN_TOKEN=...` in `.dev.vars` (gitignored). Optional secret `STAMP_SECRET` keys the stamp HMAC; without it, `ADMIN_TOKEN` is used. Changing the key invalidates `stampValid` for older stamps, but they can still be looked up.
- **Color hints:** "auto color" is computed on the client. The Worker does not decode images (no wasm decoder). The Compose/Skia client already has the decoded avatar and media bitmaps and can sample a downscaled copy cheaply. Article images carry X's own `palette` when available.
