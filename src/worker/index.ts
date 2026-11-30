import type { TweetError, TweetResponse, UnavailableReason } from "../shared/types";
import { Expander, POST_CACHE_SECONDS } from "./expand";
import { authorized, handleAdmin, handleCreateExport } from "./exports";
import { handleMedia } from "./media";
import { budgetStore, resolveTweet, UNAVAILABLE_MESSAGES, UpstreamBudget, type ForceSource, type ResolvedTweet } from "./tweet";

const TWEET_CACHE_SECONDS = POST_CACHE_SECONDS;
/**
 * Subrequests (upstream fetches + Cache API calls) allowed for the expansions of one /api/tweet
 * call. The Workers Free plan caps an invocation at 50 and Cache API calls share that quota;
 * the response-level cache match/put below is outside this budget, which keeps the total under 50.
 */
const UPSTREAM_BUDGET = 46;

const QUOTE_DEPTH = { def: 3, min: 1, max: 10 };
const ANCESTORS = { def: 5, min: 0, max: 20 };

/* ------------------------------------------------------------------- CORS */

/** Public origin of the deployment, from the PUBLIC_ORIGIN var in wrangler.jsonc (set per environment). */
let publicOrigin = "";

/** Origins allowed to POST /api/exports and call /api/admin/*: the deployment's own origin plus any localhost port. */
function trustedOrigin(origin: string | null): boolean {
  if (!origin) return false;
  if (publicOrigin && origin === publicOrigin) return true;
  try {
    const u = new URL(origin);
    return (u.protocol === "http:" || u.protocol === "https:") && (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]");
  } catch {
    return false;
  }
}

const isRestricted = (pathname: string) => pathname === "/api/exports" || pathname.startsWith("/api/admin/");

function corsHeaders(request: Request, pathname: string): Record<string, string> {
  if (!isRestricted(pathname)) {
    return { "Access-Control-Allow-Origin": "*" };
  }
  const origin = request.headers.get("Origin");
  return trustedOrigin(origin) ? { "Access-Control-Allow-Origin": origin!, Vary: "Origin" } : { Vary: "Origin" };
}

function preflight(request: Request, pathname: string): Response {
  if (!isRestricted(pathname)) {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "86400",
      },
    });
  }
  const origin = request.headers.get("Origin");
  if (!trustedOrigin(origin)) return new Response(null, { status: 403, headers: { Vary: "Origin" } });
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": origin!,
      "Access-Control-Allow-Methods": pathname === "/api/exports" ? "POST, OPTIONS" : "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": pathname === "/api/exports" ? "Content-Type, Authorization, X-XPS-Test" : "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    },
  });
}

function json(body: TweetResponse | TweetError, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      ...extra,
    },
  });
}

/** JSON for the origin-restricted endpoints: CORS headers come only from `cors`. */
function restrictedJson(body: TweetError, status: number, cors: Record<string, string>, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors, ...extra },
  });
}

/* ------------------------------------------------------------- /api/tweet */

function intParam(url: URL, name: string, spec: { def: number; min: number; max: number }): number {
  const raw = url.searchParams.get(name);
  if (raw == null || raw.trim() === "") return spec.def;
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n)) return spec.def;
  return Math.min(spec.max, Math.max(spec.min, n));
}

const truthy = (v: string | null) => v != null && /^(1|true|yes|on|)$/i.test(v.trim());

/** Largest snowflake X can issue (signed 64-bit). Anything above it can never be a post. */
const MAX_SNOWFLAKE = 9223372036854775807n;

/**
 * Canonical decimal post id, or null when `raw` cannot be one: digits only, leading zeros dropped
 * (so "020" and "20" share one cache entry), 1 to 2^63-1.
 */
export function canonicalPostId(raw: string): string | null {
  if (!/^\d{1,25}$/.test(raw)) return null;
  const id = raw.replace(/^0+/, "");
  if (!id || id.length > 19 || BigInt(id) > MAX_SNOWFLAKE) return null;
  return id;
}

async function handleTweet(request: Request, rawId: string, ctx: ExecutionContext, env: Env): Promise<Response> {
  const id = canonicalPostId(rawId);
  if (!id) return json({ ok: false, error: "That is not a valid post id. Post ids are numbers, like the 123… at the end of x.com/name/status/123…", status: 400 }, 400);

  const url = new URL(request.url);
  // `force` and `nocache` skip the caches and cost many upstream calls: admin only (ignored otherwise).
  const debug = (url.searchParams.has("force") || url.searchParams.has("nocache")) && (await authorized(request, env));
  const forceParam = debug ? url.searchParams.get("force") : null;
  const force: ForceSource = forceParam === "vxtwitter" || forceParam === "syndication" ? forceParam : null;
  const quoteDepth = intParam(url, "quoteDepth", QUOTE_DEPTH);
  const ancestors = intParam(url, "ancestors", ANCESTORS);
  const wantThread = truthy(url.searchParams.get("thread"));
  const bypass = (debug && url.searchParams.has("nocache")) || force !== null;

  // Normalize the cache key so unrelated query strings / headers don't fragment the cache.
  const cacheKey = new Request(new URL(`/api/tweet/${id}?q=${quoteDepth}&a=${ancestors}&t=${wantThread ? 1 : 0}`, request.url).toString(), { method: "GET" });
  const cache = caches.default;
  if (!bypass) {
    const hit = await cache.match(cacheKey);
    if (hit) {
      const res = new Response(hit.body, hit);
      res.headers.set("X-Cache", "HIT");
      return res;
    }
  }

  return budgetStore.run(new UpstreamBudget(UPSTREAM_BUDGET), async () => {
    const x = new Expander(url.origin, ctx, bypass);
    try {
      // Main post: forced sources bypass the per-post cache; otherwise share it with chain lookups.
      let base: ResolvedTweet;
      if (force) {
        const r = await resolveTweet(id, force);
        if ("notFound" in r) return notFound(id, r.errors, r.reason);
        base = r;
      } else {
        const r = await x.getPost(id, undefined, true);
        if (r.kind === "missing") return notFound(id, [], r.reason);
        if (r.kind === "error") throw new Error(r.message);
        base = r.res;
      }

      // The thread call is needed by both ancestors and thread=1: start it right away.
      const isReply = !!base.post.replyingTo?.statusId;
      if (wantThread || (isReply && ancestors > 0)) void x.getThread(id);

      const [q, anc, thread] = await Promise.all([
        x.quoteChain(base.post, quoteDepth),
        x.ancestors(base.post, ancestors),
        wantThread ? x.thread(base.post) : Promise.resolve(null),
      ]);
      // The thread's focal item is the fully expanded post.
      if (thread) thread.items[thread.focalIndex] = { ...thread.items[thread.focalIndex], post: q.post };

      const nested = collectNested(q.post);
      const warnings = [...base.warnings, ...x.warnings];
      if (nested.some((p) => p.truncated)) warnings.push("A quoted post's text is TRUNCATED (only a short copy of it could be loaded).");
      else if (nested.some((p) => p.possiblyTruncated)) warnings.push("A quoted post's text may be incomplete (loaded from a backup source).");
      // The thread's focal item is the post itself, which has its own warnings.
      const chainPosts = [...anc.items, ...(thread?.items ?? []).filter((i) => i.id !== base.post.id)].map((i) => i.post).filter((p): p is NonNullable<typeof p> => !!p);
      if (chainPosts.some((p) => p.truncated || p.possiblyTruncated)) warnings.push("Some posts in the conversation may have incomplete text (loaded from a backup source).");

      const body: TweetResponse = {
        ...base,
        warnings,
        post: q.post,
        quoteDepth,
        quoteDepthReached: q.reached,
        quoteTruncatedAtDepth: q.truncatedAt,
        ancestors: anc.items,
        ancestorsTruncated: anc.truncated,
        ancestorsRootReached: anc.rootReached,
        thread,
        articleTruncated: base.articleTruncated ?? false,
        latestVersionId: base.latestVersionId ?? null,
      };
      const res = json(body, 200, {
        "Cache-Control": `public, max-age=${TWEET_CACHE_SECONDS}`,
        "X-Cache": "MISS",
        "X-Source": base.source,
      });
      // Only cache complete results; a degraded result should be retried soon.
      const complete = !base.truncated && !base.possiblyTruncated && !base.articleTruncated && x.cacheable && !nested.some((p) => p.truncated || p.possiblyTruncated);
      if (!force && complete) ctx.waitUntil(cache.put(cacheKey, res.clone()));
      return res;
    } catch (err) {
      console.error(JSON.stringify({ msg: "tweet fetch failed", id, error: err instanceof Error ? err.message : String(err) }));
      return json({ ok: false, error: "Could not load the post from any source. Try again, or use manual mode.", status: 502 }, 502);
    }
  });
}

function notFound(id: string, errors: string[], reason: UnavailableReason): Response {
  console.log(JSON.stringify({ msg: "tweet not found", id, reason, errors }));
  // Short cache: a post can come back (account unprotected, upstream hiccup), but repeated misses should not hammer the sources.
  return json({ ok: false, error: UNAVAILABLE_MESSAGES[reason], status: 404, reason }, 404, { "Cache-Control": "public, max-age=60" });
}

function collectNested(p: TweetResponse["post"]): TweetResponse["post"][] {
  const out = [];
  for (let q = p.quote; q; q = q.quote) out.push(q);
  return out;
}

/* ----------------------------------------------------------------- static */

/**
 * Sub-apps that live in their own folder of the static output, each with its own index.html.
 * The Compose app at the root relies on the platform's SPA fallback (root index.html for unknown
 * paths); these need their own fallback, so only their paths are routed through the Worker
 * (see the _routes.json written by scripts/build.mjs, and run_worker_first in wrangler.dev.jsonc). Their hashed or static
 * files (/classic/assets/*, /admin/wm/*) bypass the Worker entirely.
 */
const SUB_APPS: { prefix: string; headers: Record<string, string> }[] = [
  { prefix: "/classic", headers: { "Cache-Control": "no-cache" } },
  // The admin page must never be cached or framed. Its full CSP is in its <meta> tag;
  // frame-ancestors only works as a header.
  { prefix: "/admin", headers: { "Cache-Control": "no-store", "Content-Security-Policy": "frame-ancestors 'none'", "X-Frame-Options": "DENY" } },
];

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

function withHeaders(res: Response, headers: Record<string, string>): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
  return out;
}

/**
 * Compose Wasm files (content-hashed names): served from their max-brotli `.br` copy made at build
 * time, which is ~20% smaller than the CDN's own compression. Falls back to the plain file.
 */
async function serveWasm(request: Request, env: Env, url: URL): Promise<Response | null> {
  if (!/^\/(?:[0-9a-f]{16,}|skiko\.[0-9a-f]{8,})\.wasm$/.test(url.pathname)) return null;
  if (!/\bbr\b/.test(request.headers.get("Accept-Encoding") ?? "")) return null;
  const br = await env.ASSETS.fetch(new Request(new URL(url.pathname + ".br", url).toString(), { method: "GET" }));
  if (!br.ok || !br.body) return null;
  return new Response(request.method === "HEAD" ? null : br.body, {
    headers: {
      "Content-Type": "application/wasm",
      "Content-Encoding": "br",
      "Cache-Control": "public, max-age=31536000, immutable",
      Vary: "Accept-Encoding",
      ...SECURITY_HEADERS,
    },
    encodeBody: "manual",
  });
}

async function serveStatic(request: Request, env: Env, url: URL): Promise<Response> {
  const { pathname } = url;
  const wasm = await serveWasm(request, env, url);
  if (wasm) return wasm;
  const app = SUB_APPS.find((a) => pathname === a.prefix || pathname.startsWith(a.prefix + "/"));
  if (!app) return env.ASSETS.fetch(request); // Compose app: SPA fallback is handled by the platform.

  // "/classic" -> "/classic/" so relative URLs inside the sub-app resolve against its folder.
  if (pathname === app.prefix) {
    return new Response(null, { status: 308, headers: { Location: app.prefix + "/" + url.search, ...SECURITY_HEADERS } });
  }
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  const isFile = /\.[a-z0-9]+$/i.test(last);
  const headers = { ...SECURITY_HEADERS, ...app.headers };
  if (isFile) return withHeaders(await env.ASSETS.fetch(request), headers);
  // Any other path inside the sub-app is a client-side route: serve its index.html.
  const index = new Request(new URL(app.prefix + "/", url).toString(), { method: request.method, headers: request.headers });
  const res = await env.ASSETS.fetch(index);
  return withHeaders(res, headers);
}

/* ------------------------------------------------------------------ fetch */

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    publicOrigin = (env.PUBLIC_ORIGIN ?? "").replace(/\/$/, "");

    if (!pathname.startsWith("/api/")) return serveStatic(request, env, url);

    if (request.method === "OPTIONS") return preflight(request, pathname);
    const cors = corsHeaders(request, pathname);

    if (pathname === "/api/exports") {
      if (request.method !== "POST") return restrictedJson({ ok: false, error: "Method not allowed", status: 405 }, 405, cors, { Allow: "POST, OPTIONS" });
      // Browsers always send Origin on cross-origin POSTs; refuse untrusted ones outright.
      const origin = request.headers.get("Origin");
      if (origin && !trustedOrigin(origin) && origin !== url.origin) return restrictedJson({ ok: false, error: "Origin not allowed", status: 403 }, 403, cors);
      try {
        return await handleCreateExport(request, env, cors);
      } catch (e) {
        console.error(JSON.stringify({ msg: "export log failed", error: e instanceof Error ? e.message : String(e) }));
        return restrictedJson({ ok: false, error: "Could not record the export", status: 500 }, 500, cors);
      }
    }

    if (pathname.startsWith("/api/admin/")) {
      // GET reads; POST / DELETE only on internal-ips and owner-device (handleAdmin checks per endpoint).
      if (!["GET", "POST", "DELETE"].includes(request.method)) return restrictedJson({ ok: false, error: "Method not allowed", status: 405 }, 405, cors, { Allow: "GET, POST, DELETE, OPTIONS" });
      try {
        return await handleAdmin(request, env, pathname, cors);
      } catch (e) {
        console.error(JSON.stringify({ msg: "admin query failed", error: e instanceof Error ? e.message : String(e) }));
        return restrictedJson({ ok: false, error: "Admin query failed", status: 500 }, 500, cors);
      }
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return json({ ok: false, error: "Method not allowed", status: 405 }, 405);
    }
    const m = pathname.match(/^\/api\/tweet\/([^/]+)\/?$/);
    if (m) {
      let rawId: string;
      try {
        rawId = decodeURIComponent(m[1]);
      } catch {
        rawId = ""; // malformed %-escape: not an id
      }
      return handleTweet(request, rawId, ctx, env);
    }
    if (pathname === "/api/media") return handleMedia(request, ctx);
    if (pathname === "/api/health") return new Response("ok", { headers: { "Access-Control-Allow-Origin": "*" } });
    return json({ ok: false, error: "Not found", status: 404 }, 404);
  },
} satisfies ExportedHandler<Env>;
