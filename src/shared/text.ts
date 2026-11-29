import type { Segment } from "./types";

/**
 * A facet in fxtwitter's `raw_text.facets` format. Indices are Unicode CODE POINT
 * offsets into the (HTML-entity-encoded) raw text.
 */
export interface RawFacet {
  type: string;
  indices: [number, number];
  original?: string;
  replacement?: string;
  display?: string;
}

const ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39|#x[0-9a-f]+|#\d+);/gi, (m) => {
    const lower = m.toLowerCase();
    if (ENTITY_MAP[lower]) return ENTITY_MAP[lower];
    if (lower.startsWith("&#x")) return String.fromCodePoint(parseInt(lower.slice(3, -1), 16));
    if (lower.startsWith("&#")) return String.fromCodePoint(parseInt(lower.slice(2, -1), 10));
    return m;
  });
}

const LINK_TYPES = new Set(["mention", "hashtag", "cashtag", "symbol", "url", "media"]);

interface Span {
  start: number;
  end: number;
  facet: RawFacet;
}

/** Find the code point index of `needle` inside the code point array, at or after `from`. */
function cpIndexOf(cp: string[], needle: string, from: number): number {
  const n = [...needle];
  outer: for (let i = Math.max(0, from); i + n.length <= cp.length; i++) {
    for (let j = 0; j < n.length; j++) {
      if (cp[i + j].toLowerCase() !== n[j].toLowerCase()) continue outer;
    }
    return i;
  }
  return -1;
}

function expectedSlice(f: RawFacet): string | null {
  if (!f.original) return null;
  switch (f.type) {
    case "mention":
      return "@" + f.original;
    case "hashtag":
      return "#" + f.original;
    case "cashtag":
    case "symbol":
      return "$" + f.original;
    default:
      return f.original;
  }
}

/**
 * Verify a link facet's indices against the text; relocate by string search if they
 * don't line up (long posts are known to carry wrong indices for some facets).
 */
function locate(cp: string[], f: RawFacet, used: Span[]): Span | null {
  const want = expectedSlice(f);
  const [s, e] = f.indices;
  if (want == null) return { start: s, end: e, facet: f };
  const slice = cp.slice(s, e).join("");
  if (slice.toLowerCase() === want.toLowerCase()) return { start: s, end: e, facet: f };
  // Relocate: first occurrence not already claimed.
  let from = 0;
  for (;;) {
    const i = cpIndexOf(cp, want, from);
    if (i < 0) return null;
    const span = { start: i, end: i + [...want].length, facet: f };
    if (!used.some((u) => u.start < span.end && span.start < u.end)) return span;
    from = i + 1;
  }
}

export function shortenUrlForDisplay(url: string): string {
  let d = url.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  if (d.endsWith("/")) d = d.slice(0, -1);
  return d.length > 30 ? d.slice(0, 29) + "…" : d;
}

export interface BuildTextOptions {
  /** Status id of the quoted post: a trailing link to it is hidden (X does the same). */
  quoteId?: string | null;
  /** Code point offset where display starts (syndication replies prefix @mentions). */
  displayStart?: number;
}

/**
 * Build display segments + full plain text from raw text and facets.
 * - Splits on CODE POINTS.
 * - Media facets and their t.co links are removed from the display.
 * - url facets render with their `display` text.
 * - bold / italic facets are applied per code point.
 */
export function buildText(
  rawText: string,
  facets: RawFacet[],
  opts: BuildTextOptions = {},
): { segments: Segment[]; text: string } {
  let cp = [...rawText];
  let fs = facets.filter((f) => Array.isArray(f.indices) && f.indices.length === 2);

  const start = opts.displayStart ?? 0;
  if (start > 0 && start < cp.length) {
    cp = cp.slice(start);
    fs = fs
      .map((f) => ({ ...f, indices: [f.indices[0] - start, f.indices[1] - start] as [number, number] }))
      .filter((f) => f.indices[0] >= 0);
  }

  const n = cp.length;
  const bold = new Uint8Array(n);
  const italic = new Uint8Array(n);
  for (const f of fs) {
    if (f.type !== "bold" && f.type !== "italic") continue;
    const arr = f.type === "bold" ? bold : italic;
    for (let i = Math.max(0, f.indices[0]); i < Math.min(n, f.indices[1]); i++) arr[i] = 1;
  }

  // Link spans: urls & mentions first (most reliable), media last.
  const order = (t: string) => (t === "media" ? 1 : 0);
  const spans: Span[] = [];
  for (const f of fs.filter((f) => LINK_TYPES.has(f.type)).sort((a, b) => order(a.type) - order(b.type))) {
    const span = locate(cp, f, spans);
    if (!span) continue;
    if (span.start < 0 || span.end > n || span.end <= span.start) continue;
    if (spans.some((u) => u.start < span.end && span.start < u.end)) continue;
    spans.push(span);
  }
  spans.sort((a, b) => a.start - b.start);

  // Strings that should never be displayed: media t.co links.
  const hiddenLinks = new Set(fs.filter((f) => f.type === "media" && f.original).map((f) => f.original!));

  const segments: Segment[] = [];
  let plain = "";
  const pushText = (chars: string[], b: boolean, it: boolean) => {
    if (!chars.length) return;
    let t = decodeEntities(chars.join(""));
    for (const h of hiddenLinks) t = t.split(h).join("");
    plain += t;
    if (!t) return;
    const last = segments[segments.length - 1];
    if (last && last.kind === "text" && !!last.bold === b && !!last.italic === it) last.text += t;
    else segments.push({ kind: "text", text: t, ...(b ? { bold: true } : {}), ...(it ? { italic: true } : {}) });
  };

  let i = 0;
  let si = 0;
  while (i < n) {
    const span = spans[si];
    if (span && span.start === i) {
      const f = span.facet;
      const b = !!bold[i];
      const it = !!italic[i];
      const raw = decodeEntities(cp.slice(span.start, span.end).join(""));
      if (f.type === "media") {
        // hidden
      } else if (f.type === "url") {
        const target = f.replacement || f.original || raw;
        const quoteLink = opts.quoteId && new RegExp(`/status(?:es)?/${opts.quoteId}(?:[/?#]|$)`).test(target);
        if (quoteLink) {
          // hide the trailing quote link (X hides it and renders the quote card instead)
        } else {
          const display = f.display || shortenUrlForDisplay(target);
          segments.push({ kind: "url", text: display, href: target, ...(b ? { bold: true } : {}), ...(it ? { italic: true } : {}) });
          plain += target;
        }
      } else if (f.type === "mention") {
        segments.push({ kind: "mention", text: raw, href: `https://x.com/${f.original ?? raw.slice(1)}`, ...(b ? { bold: true } : {}) });
        plain += raw;
      } else if (f.type === "hashtag") {
        segments.push({ kind: "hashtag", text: raw, href: `https://x.com/hashtag/${encodeURIComponent(f.original ?? raw.slice(1))}`, ...(b ? { bold: true } : {}) });
        plain += raw;
      } else {
        segments.push({ kind: "cashtag", text: raw, href: `https://x.com/search?q=${encodeURIComponent(raw)}`, ...(b ? { bold: true } : {}) });
        plain += raw;
      }
      i = span.end;
      si++;
      continue;
    }
    // accumulate plain run until style change or next span
    const stop = span ? span.start : n;
    let j = i;
    const b = bold[i];
    const it = italic[i];
    while (j < stop && bold[j] === b && italic[j] === it) j++;
    pushText(cp.slice(i, j), !!b, !!it);
    i = j;
  }

  return trimSegments(segments, plain);
}

/** Trim trailing/leading whitespace left behind by removed media / quote links. */
function trimSegments(segments: Segment[], plain: string): { segments: Segment[]; text: string } {
  while (segments.length) {
    const last = segments[segments.length - 1];
    if (last.kind !== "text") break;
    last.text = last.text.replace(/\s+$/u, "");
    if (last.text) break;
    segments.pop();
  }
  while (segments.length) {
    const first = segments[0];
    if (first.kind !== "text") break;
    first.text = first.text.replace(/^[ \t]+/u, "");
    if (first.text) break;
    segments.shift();
  }
  return { segments, text: plain.trim() };
}

const URL_RE = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'"]/giu;
const TOKEN_RE = new RegExp(
  `(${URL_RE.source})|(^|[^\\p{L}\\p{N}_])([@＠][A-Za-z0-9_]{1,15})|(^|[^\\p{L}\\p{N}_&])(#[\\p{L}\\p{N}_]*\\p{L}[\\p{L}\\p{N}_]*)|(^|[^\\p{L}\\p{N}_])(\\$[A-Za-z]{1,6}(?:_[A-Za-z]{1,2})?)(?![\\p{L}\\p{N}_])`,
  "giu",
);

/**
 * Tokenize plain text (no facets available, e.g. vxtwitter) into display segments.
 * `hideUrls` removes specific urls entirely (media links, quote links).
 */
export function segmentPlainText(
  text: string,
  hide: (url: string) => boolean = () => false,
  trim = true,
): { segments: Segment[]; text: string } {
  const segments: Segment[] = [];
  let plain = "";
  let last = 0;
  const pushText = (t: string) => {
    if (!t) return;
    plain += t;
    const prev = segments[segments.length - 1];
    if (prev && prev.kind === "text") prev.text += t;
    else segments.push({ kind: "text", text: t });
  };
  const src = decodeEntities(text);
  for (const m of src.matchAll(TOKEN_RE)) {
    const idx = m.index ?? 0;
    if (m[1]) {
      pushText(src.slice(last, idx));
      const url = m[1];
      if (!hide(url)) {
        segments.push({ kind: "url", text: shortenUrlForDisplay(url), href: url });
        plain += url;
      }
      last = idx + m[0].length;
    } else if (m[3]) {
      pushText(src.slice(last, idx) + m[2]);
      segments.push({ kind: "mention", text: m[3], href: `https://x.com/${m[3].slice(1)}` });
      plain += m[3];
      last = idx + m[0].length;
    } else if (m[5]) {
      pushText(src.slice(last, idx) + m[4]);
      segments.push({ kind: "hashtag", text: m[5], href: `https://x.com/hashtag/${encodeURIComponent(m[5].slice(1))}` });
      plain += m[5];
      last = idx + m[0].length;
    } else if (m[7]) {
      pushText(src.slice(last, idx) + m[6]);
      segments.push({ kind: "cashtag", text: m[7], href: `https://x.com/search?q=${encodeURIComponent(m[7])}` });
      plain += m[7];
      last = idx + m[0].length;
    }
  }
  pushText(src.slice(last));
  return trim ? trimSegments(segments, plain) : { segments, text: plain };
}

/**
 * X's weighted character count (twitter-text v3 config): most Latin/Hebrew/Arabic
 * code points weigh 1, everything else (CJK, emoji) weighs 2, URLs weigh 23.
 */
export function weightedLength(text: string): number {
  let len = 0;
  const withoutUrls = text.replace(URL_RE, () => {
    len += 23;
    return "";
  });
  for (const ch of withoutUrls) {
    const c = ch.codePointAt(0)!;
    const light = (c >= 0 && c <= 4351) || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247);
    len += light ? 1 : 2;
  }
  return len;
}
