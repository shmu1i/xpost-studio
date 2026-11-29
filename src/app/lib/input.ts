/**
 * Accepts a full post URL (x.com / twitter.com, incl. mobile./www., with or without a
 * query string or trailing path like /photo/1) or a bare numeric id.
 */
export function parsePostInput(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  if (/^\d{1,25}$/.test(s)) return s;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^(www|mobile|m)\./, "");
  const okHosts = ["x.com", "twitter.com", "fxtwitter.com", "fixupx.com", "vxtwitter.com", "fixvx.com", "nitter.net"];
  if (!okHosts.includes(host)) return null;
  const m = url.pathname.match(/\/status(?:es)?\/(\d{1,25})/);
  return m ? m[1] : null;
}
