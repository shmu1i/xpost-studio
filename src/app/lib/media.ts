const PROXY_HOSTS = new Set(["pbs.twimg.com", "abs.twimg.com", "video.twimg.com", "mosaic.fxtwitter.com"]);

/** Route remote images through the Worker so the export canvas never taints. */
export function proxied(url: string | null | undefined, size: "large" | "medium" | "small" | null = "large"): string {
  if (!url) return "";
  if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("/")) return url;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "";
  }
  if (!PROXY_HOSTS.has(u.hostname)) return "";
  if (size && u.hostname === "pbs.twimg.com" && /^\/(media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\//.test(u.pathname)) {
    // Prefer a sensible size instead of the multi-megabyte original.
    const ext = u.pathname.match(/\.(jpe?g|png|webp)$/i);
    if (ext && !u.searchParams.has("format")) {
      u.pathname = u.pathname.replace(/\.(jpe?g|png|webp)$/i, "");
      u.searchParams.set("format", ext[1].toLowerCase() === "jpeg" ? "jpg" : ext[1].toLowerCase());
    }
    u.searchParams.set("name", size);
  }
  return `/api/media?url=${encodeURIComponent(u.toString())}`;
}
