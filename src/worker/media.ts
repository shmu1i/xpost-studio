// i.ytimg.com: YouTube thumbnails for link cards of YouTube links (fxtwitter has no card image for them).
const ALLOWED_HOSTS = new Set(["pbs.twimg.com", "abs.twimg.com", "video.twimg.com", "mosaic.fxtwitter.com", "i.ytimg.com"]);
const MEDIA_CACHE_SECONDS = 60 * 60 * 24 * 7;
const MAX_REDIRECTS = 3;

function err(message: string, status: number): Response {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Access-Control-Allow-Origin": "*" },
  });
}

function allowed(u: URL): boolean {
  return u.protocol === "https:" && ALLOWED_HOSTS.has(u.hostname) && !u.username && !u.password && !u.port;
}

/** Only raster/vector images are proxied: the app never needs anything else, and serving scripts or video from our origin would make this an open proxy. */
function isImage(type: string | null): boolean {
  return !!type && /^image\//i.test(type.trim());
}

/**
 * GET /api/media?url=<https url on an allowlisted host>
 * Same-origin image proxy so DOM-to-canvas export never taints the canvas.
 * Streams the upstream body straight through. Redirects are followed manually so every
 * hop is checked against the allowlist before it is requested.
 */
export async function handleMedia(request: Request, ctx: ExecutionContext): Promise<Response> {
  const raw = new URL(request.url).searchParams.get("url");
  if (!raw) return err("Missing url parameter", 400);

  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return err("Invalid url", 400);
  }
  if (!allowed(target)) return err("Host not allowed", 403);

  const cache = caches.default;
  const cacheKey = new Request(new URL(`/api/media?url=${encodeURIComponent(target.toString())}`, request.url).toString());
  const hit = await cache.match(cacheKey);
  if (hit && isImage(hit.headers.get("Content-Type"))) return hit;

  let upstream: Response | null = null;
  try {
    let url = target;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await fetch(url.toString(), {
        headers: { "User-Agent": "xpost-studio/1.0", Accept: "image/avif,image/webp,image/*;q=0.9" },
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
        cf: { cacheEverything: true, cacheTtl: MEDIA_CACHE_SECONDS },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get("Location")) {
        await res.body?.cancel();
        const next = new URL(res.headers.get("Location")!, url);
        if (!allowed(next)) return err("Redirected to a host that is not allowed", 403);
        url = next;
        continue;
      }
      upstream = res;
      break;
    }
  } catch (e) {
    return err(`Upstream fetch failed: ${e instanceof Error ? e.message : String(e)}`, 502);
  }
  if (!upstream) return err("Too many redirects", 502);

  if (!upstream.ok) {
    await upstream.body?.cancel();
    return err(`Upstream returned ${upstream.status}`, upstream.status === 404 ? 404 : 502);
  }
  const type = upstream.headers.get("Content-Type");
  if (!isImage(type)) {
    await upstream.body?.cancel();
    return err("Only images can be proxied", 415);
  }

  const headers = new Headers();
  headers.set("Content-Type", type!);
  const len = upstream.headers.get("Content-Length");
  if (len) headers.set("Content-Length", len);
  headers.set("Cache-Control", `public, max-age=${MEDIA_CACHE_SECONDS}, immutable`);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Cross-Origin-Resource-Policy", "cross-origin");
  headers.set("X-Content-Type-Options", "nosniff");
  // An SVG opened directly must not be able to run script on our origin.
  headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");

  const res = new Response(upstream.body, { status: 200, headers });
  if (request.method === "GET") ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
