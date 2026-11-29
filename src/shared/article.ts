import type { Article, ArticleBlock, ArticleBlockType, ArticleMedia, ColorSwatch, Segment } from "./types";

/*
 * X Articles arrive (via fxtwitter) as Draft.js content: `content.blocks` + `content.entityMap`,
 * with `media_entities` holding the images/videos referenced by MEDIA entities.
 * Offsets (inlineStyleRanges, entityRanges, data.mentions, data.urls) are Unicode CODE POINT
 * offsets, like tweet facets (verified against emoji-bearing articles).
 */

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export const ratio = (w: number | null, h: number | null): number | null => (w && h ? Math.round((w / h) * 10000) / 10000 : null);

/**
 * Highest-resolution form of a pbs.twimg.com image. `name=orig` is ignored when the path keeps
 * its extension for video thumbnails (amplify_video_thumb serves 1200x675 instead of 1280x720),
 * so always use the `?format=<ext>&name=orig` form. `format` must match the stored extension.
 */
export function bestPbsImage(url: string | null): string | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (u.hostname !== "pbs.twimg.com") return url;
  if (!/^\/(media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\//.test(u.pathname)) return url;
  const ext = u.pathname.match(/\.(jpe?g|png|webp|gif)$/i);
  if (ext) {
    u.pathname = u.pathname.slice(0, -ext[0].length);
    u.searchParams.set("format", ext[1].toLowerCase() === "jpeg" ? "jpg" : ext[1].toLowerCase());
  }
  if (!u.searchParams.has("format")) return url;
  u.searchParams.set("name", "orig");
  return u.toString();
}

function palette(info: Json): ColorSwatch[] {
  const ci = isObj(info.color_info) ? info.color_info : null;
  if (!ci) return [];
  return arr(ci.palette)
    .filter(isObj)
    .map((p) => {
      const rgb = isObj(p.rgb) ? p.rgb : {};
      return { r: num(rgb.red) ?? 0, g: num(rgb.green) ?? 0, b: num(rgb.blue) ?? 0, percentage: num(p.percentage) ?? 0 };
    })
    .sort((a, b) => b.percentage - a.percentage);
}

/** Normalize one X GraphQL media entity (`media_info.__typename` ApiImage / ApiVideo / ApiGif). */
export function articleMedia(m: unknown): ArticleMedia | null {
  if (!isObj(m)) return null;
  const info = isObj(m.media_info) ? m.media_info : null;
  if (!info) return null;
  const kind = str(info.__typename);
  if (kind === "ApiImage") {
    const url = bestPbsImage(str(info.original_img_url));
    if (!url) return null;
    const w = num(info.original_img_width);
    const h = num(info.original_img_height);
    return { type: "photo", url, width: w, height: h, aspectRatio: ratio(w, h), videoUrl: null, durationMs: null, palette: palette(info) };
  }
  if (kind === "ApiVideo" || kind === "ApiGif") {
    const prev = isObj(info.preview_image) ? info.preview_image : {};
    const url = bestPbsImage(str(prev.original_img_url));
    if (!url) return null;
    const w = num(prev.original_img_width);
    const h = num(prev.original_img_height);
    const ar = isObj(info.aspect_ratio) ? info.aspect_ratio : null;
    const mp4 = arr(info.variants)
      .filter(isObj)
      .filter((v) => v.content_type === "video/mp4" && str(v.url))
      .sort((a, b) => (num(b.bit_rate) ?? 0) - (num(a.bit_rate) ?? 0))[0];
    const arNum = ar && num(ar.numerator) && num(ar.denominator) ? ratio(num(ar.numerator), num(ar.denominator)) : null;
    return {
      type: kind === "ApiGif" ? "gif" : "video",
      url,
      width: w,
      height: h,
      aspectRatio: ratio(w, h) ?? arNum,
      videoUrl: mp4 ? str(mp4.url) : null,
      durationMs: kind === "ApiVideo" ? num(info.duration_millis) : null,
      palette: palette(prev),
    };
  }
  return null;
}

const BLOCK_TYPES: Record<string, ArticleBlockType> = {
  unstyled: "paragraph",
  paragraph: "paragraph",
  "header-one": "heading1",
  "header-two": "heading2",
  "header-three": "heading3",
  "header-four": "heading3",
  "header-five": "heading3",
  "header-six": "heading3",
  blockquote: "blockquote",
  "unordered-list-item": "unorderedListItem",
  "ordered-list-item": "orderedListItem",
  "code-block": "codeBlock",
};

/** Build segments for one Draft.js block (code point offsets). */
function blockSegments(block: Json, entities: Map<string, Json>): { segments: Segment[]; text: string } {
  const text = str(block.text) ?? "";
  const cp = [...text];
  const n = cp.length;
  const bold = new Uint8Array(n);
  const italic = new Uint8Array(n);
  const strike = new Uint8Array(n);
  const link: (string | null)[] = new Array(n).fill(null);
  const mention: (string | null)[] = new Array(n).fill(null);
  // Run id so two adjacent links to the same url stay separate segments.
  const runId = new Int32Array(n).fill(-1);
  let run = 0;

  for (const r of arr(block.inlineStyleRanges).filter(isObj)) {
    const o = num(r.offset) ?? 0;
    const l = num(r.length) ?? 0;
    const style = (str(r.style) ?? "").toLowerCase();
    const target = style === "bold" ? bold : style === "italic" ? italic : style === "strikethrough" ? strike : null;
    if (!target) continue;
    for (let i = Math.max(0, o); i < Math.min(n, o + l); i++) target[i] = 1;
  }
  const markLink = (from: number, to: number, href: string, kind: "url" | "mention") => {
    run++;
    for (let i = Math.max(0, from); i < Math.min(n, to); i++) {
      if (link[i] || mention[i]) continue;
      if (kind === "url") link[i] = href;
      else mention[i] = href;
      runId[i] = run;
    }
  };
  for (const r of arr(block.entityRanges).filter(isObj)) {
    const e = entities.get(String(r.key));
    if (!e || e.type !== "LINK") continue;
    const href = isObj(e.data) ? str(e.data.url) : null;
    if (!href) continue;
    const o = num(r.offset) ?? 0;
    markLink(o, o + (num(r.length) ?? 0), href, "url");
  }
  const data = isObj(block.data) ? block.data : {};
  for (const m of arr(data.mentions).filter(isObj)) {
    const handle = (str(m.text) ?? "").replace(/^@/, "");
    if (!handle) continue;
    markLink(num(m.fromIndex) ?? 0, num(m.toIndex) ?? 0, `https://x.com/${handle}`, "mention");
  }
  for (const u of arr(data.urls).filter(isObj)) {
    const t = str(u.text) ?? "";
    if (!t) continue;
    markLink(num(u.fromIndex) ?? 0, num(u.toIndex) ?? 0, /^https?:\/\//i.test(t) ? t : `https://${t}`, "url");
  }

  const segments: Segment[] = [];
  let i = 0;
  while (i < n) {
    let j = i + 1;
    while (j < n && bold[j] === bold[i] && italic[j] === italic[i] && strike[j] === strike[i] && runId[j] === runId[i]) j++;
    const t = cp.slice(i, j).join("");
    const seg: Segment = link[i]
      ? { kind: "url", text: t, href: link[i]! }
      : mention[i]
        ? { kind: "mention", text: t, href: mention[i]! }
        : { kind: "text", text: t };
    if (bold[i]) seg.bold = true;
    if (italic[i]) seg.italic = true;
    if (strike[i]) seg.strikethrough = true;
    const last = segments[segments.length - 1];
    if (seg.kind === "text" && last && last.kind === "text" && !!last.bold === !!seg.bold && !!last.italic === !!seg.italic && !!last.strikethrough === !!seg.strikethrough) {
      last.text += seg.text;
    } else {
      segments.push(seg);
    }
    i = j;
  }
  return { segments, text };
}

const emptyBlock = (type: ArticleBlockType): ArticleBlock => ({ type, segments: [], text: "", depth: 0, media: [], caption: null, postId: null });

/** Convert Draft.js content into normalized blocks. Text is never dropped: unknown block types become paragraphs. */
export function normalizeArticleBlocks(content: unknown, mediaEntities: unknown): ArticleBlock[] {
  if (!isObj(content)) return [];
  const entities = new Map<string, Json>();
  const em = content.entityMap;
  if (Array.isArray(em)) {
    for (const e of em) if (isObj(e) && isObj(e.value)) entities.set(String(e.key), e.value);
  } else if (isObj(em)) {
    for (const [k, v] of Object.entries(em)) if (isObj(v)) entities.set(k, v);
  }
  const mediaById = new Map<string, ArticleMedia>();
  for (const m of arr(mediaEntities)) {
    if (!isObj(m)) continue;
    const norm = articleMedia(m);
    const id = str(m.media_id) ?? (m.media_id != null ? String(m.media_id) : null);
    if (norm && id) mediaById.set(id, norm);
  }

  const out: ArticleBlock[] = [];
  for (const b of arr(content.blocks)) {
    if (!isObj(b)) continue;
    const rawType = str(b.type) ?? "unstyled";
    const depth = Math.max(0, num(b.depth) ?? 0);

    if (rawType === "atomic") {
      let handled = false;
      for (const r of arr(b.entityRanges).filter(isObj)) {
        const e = entities.get(String(r.key));
        if (!e) continue;
        const data = isObj(e.data) ? e.data : {};
        if (e.type === "MEDIA") {
          const block = emptyBlock("media");
          for (const it of arr(data.mediaItems).filter(isObj)) {
            const m = mediaById.get(String(it.mediaId ?? ""));
            if (m) block.media.push(m);
          }
          block.caption = str(data.caption)?.trim() || null;
          if (block.media.length || block.caption) out.push(block);
          handled = true;
        } else if (e.type === "TWEET") {
          const id = str(data.tweetId) ?? (data.tweetId != null ? String(data.tweetId) : null);
          if (id) out.push({ ...emptyBlock("post"), postId: id });
          handled = true;
        } else if (e.type === "DIVIDER") {
          out.push(emptyBlock("divider"));
          handled = true;
        } else if (e.type === "MARKDOWN" || e.type === "CODE") {
          const code = str(data.markdown) ?? str(data.code) ?? "";
          out.push({ ...emptyBlock("codeBlock"), text: code, segments: code ? [{ kind: "text", text: code }] : [] });
          handled = true;
        }
      }
      // Unknown atomic content that still carries text: keep the text.
      if (!handled && (str(b.text) ?? "").trim()) {
        const { segments, text } = blockSegments(b, entities);
        out.push({ ...emptyBlock("paragraph"), segments, text, depth });
      }
      continue;
    }

    const type = BLOCK_TYPES[rawType] ?? "paragraph";
    const { segments, text } = blockSegments(b, entities);
    out.push({ ...emptyBlock(type), segments, text, depth });
  }
  return out;
}

/** Normalize fxtwitter's `article` object. Returns null when the input isn't an article. */
export function normalizeFxArticle(a: unknown): Article | null {
  if (!isObj(a)) return null;
  const id = str(a.id) ?? "";
  const title = str(a.title) ?? "";
  if (!id && !title) return null;
  const blocks = normalizeArticleBlocks(a.content, a.media_entities);
  const time = (v: unknown) => {
    const t = typeof v === "string" ? Date.parse(v) : NaN;
    return Number.isFinite(t) && t > 0 ? t : null;
  };
  return {
    id,
    url: id ? `https://x.com/i/article/${id}` : "",
    title,
    previewText: str(a.preview_text) ?? "",
    coverImage: articleMedia(a.cover_media),
    createdAt: time(a.created_at),
    modifiedAt: time(a.modified_at),
    blocks,
    truncated: blocks.length === 0,
  };
}

/** Article stub from a source without the body (vxtwitter / syndication). */
export function articleStub(opts: { id: string | null; title: string | null; previewText: string | null; cover: ArticleMedia | null }): Article | null {
  if (!opts.title && !opts.previewText) return null;
  return {
    id: opts.id ?? "",
    url: opts.id ? `https://x.com/i/article/${opts.id}` : "",
    title: opts.title ?? "",
    previewText: opts.previewText ?? "",
    coverImage: opts.cover,
    createdAt: null,
    modifiedAt: null,
    blocks: [],
    truncated: true,
  };
}
