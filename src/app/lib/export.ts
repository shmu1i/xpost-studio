import { domToBlob, domToCanvas } from "modern-screenshot";
import type { ExportFormat } from "../state";

export interface CanvasLimits {
  maxSide: number;
  maxArea: number;
  label: string;
}

/**
 * Conservative per-browser canvas limits.
 *  Chrome/Edge: 16384 px per side (practical), 268,435,456 px area.
 *  Firefox: 32767 px per side, ~472M px area.
 *  iOS / iPadOS Safari: 16,777,216 px area (4096×4096 equivalent).
 *  Desktop Safari: like Chrome.
 */
export function getCanvasLimits(): CanvasLimits {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const iOS = /iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== "undefined" && navigator.maxTouchPoints > 1);
  if (iOS) return { maxSide: 8192, maxArea: 16_777_216, label: "iOS Safari" };
  if (/Firefox\//.test(ua)) return { maxSide: 32_767, maxArea: 472_907_776, label: "Firefox" };
  return { maxSide: 16_384, maxArea: 268_435_456, label: "this browser" };
}

export interface ScalePlan {
  requested: number;
  scale: number;
  width: number;
  height: number;
  reduced: boolean;
  limits: CanvasLimits;
}

/** Compute the export pixel size first; lower the scale if it would exceed the canvas limits. */
export function planScale(cssW: number, cssH: number, requested: number, limits = getCanvasLimits()): ScalePlan {
  const maxBySide = Math.min(limits.maxSide / cssW, limits.maxSide / cssH);
  const maxByArea = Math.sqrt(limits.maxArea / (cssW * cssH));
  const maxScale = Math.floor(Math.min(maxBySide, maxByArea) * 100) / 100;
  const scale = Math.min(requested, maxScale);
  return {
    requested,
    scale,
    width: Math.floor(cssW * scale),
    height: Math.floor(cssH * scale),
    reduced: scale < requested,
    limits,
  };
}

const MIME: Record<ExportFormat, string> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };

export interface RenderOptions {
  width: number;
  height: number;
  scale: number;
  format: ExportFormat;
  quality: number;
  /** Fill colour for formats without alpha (JPEG) when the backdrop is transparent. */
  backgroundColor?: string | null;
}

export async function renderNode(node: HTMLElement, o: RenderOptions): Promise<Blob> {
  const common = {
    width: o.width,
    height: o.height,
    scale: o.scale,
    backgroundColor: o.backgroundColor ?? null,
    timeout: 30_000,
    // The node is often inside a scaled preview wrapper; render it unscaled.
    style: { transform: "none", margin: "0" } as Partial<CSSStyleDeclaration>,
    fetch: { requestInit: { cache: "force-cache" as RequestCache } },
    filter: (n: Node) => !(n instanceof HTMLElement && n.dataset.exportIgnore !== undefined),
  };
  if (o.format === "png") {
    const blob = await domToBlob(node, { ...common, type: MIME.png });
    if (!blob) throw new Error("Export produced no image");
    return blob;
  }
  const canvas = await domToCanvas(node, common);
  return canvasToBlob(canvas, MIME[o.format], o.quality);
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Canvas is too large for this browser to encode"))), type, quality);
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function copyPngToClipboard(make: () => Promise<Blob>): Promise<void> {
  if (!("clipboard" in navigator) || typeof ClipboardItem === "undefined") {
    throw new Error("Clipboard images are not supported in this browser");
  }
  // Pass the promise directly: Safari requires ClipboardItem to be created synchronously in the gesture.
  await navigator.clipboard.write([new ClipboardItem({ "image/png": make() })]);
}

export function safeFilePart(s: string): string {
  return s.replace(/[^a-zA-Z0-9_-]+/g, "").slice(0, 40) || "post";
}

export function baseFilename(handle: string, id: string): string {
  return `${safeFilePart(handle)}-${safeFilePart(id || "manual")}`;
}

/* ------------------------------------------------------------------ split */

/**
 * Collect y-intervals (relative to `root`) that must not be cut: every rendered line of
 * text, and every atomic block (media, avatar rows, poll rows, footer...).
 */
export function collectForbidden(root: HTMLElement): [number, number][] {
  const base = root.getBoundingClientRect().top;
  const out: [number, number][] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent || !n.textContent.trim()) continue;
    const parent = n.parentElement;
    if (parent?.closest("[data-atomic]")) continue; // covered by the atomic block
    range.selectNodeContents(n);
    for (const r of Array.from(range.getClientRects())) {
      if (r.height <= 0) continue;
      out.push([r.top - base, r.bottom - base]);
    }
  }
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-atomic]"))) {
    const r = el.getBoundingClientRect();
    if (r.height > 0) out.push([r.top - base, r.bottom - base]);
  }
  // Paragraph boxes for empty lines (<br>) need no protection.
  return out;
}

/** Merge strictly-overlapping intervals and return safe cut positions (midpoints of gaps). */
export function safeCuts(forbidden: [number, number][], total: number): number[] {
  const iv = forbidden
    .map(([a, b]) => [Math.max(0, a), Math.min(total, b)] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const cur of iv) {
    const last = merged[merged.length - 1];
    if (last && cur[0] < last[1] - 0.5) last[1] = Math.max(last[1], cur[1]);
    else merged.push([...cur]);
  }
  const cuts: number[] = [];
  for (let i = 0; i + 1 < merged.length; i++) {
    const gapStart = merged[i][1];
    const gapEnd = merged[i + 1][0];
    cuts.push(Math.round((gapStart + gapEnd) / 2));
  }
  return cuts;
}

/**
 * Greedy pagination: each page holds as much as fits in `maxSlice`, ending on a safe cut.
 * If a single unbreakable block is taller than a page, it is cut at the page boundary
 * (`forced` is reported so the UI can warn).
 */
export function paginate(total: number, cuts: number[], maxSlice: number): { slices: [number, number][]; forced: boolean } {
  // Greedy fill gives the minimum page count; then search for the smallest page height
  // that still yields that count, so pages come out evenly filled (no near-empty last page).
  const greedy = paginateGreedy(total, cuts, maxSlice);
  const n = greedy.slices.length;
  if (n <= 1) return greedy;
  let lo = Math.ceil(total / n);
  let hi = maxSlice;
  let best = greedy;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const tryIt = paginateGreedy(total, cuts, mid);
    if (tryIt.slices.length <= n && (!tryIt.forced || greedy.forced)) {
      best = tryIt;
      hi = mid;
    } else lo = mid + 1;
  }
  return best;
}

function paginateGreedy(total: number, cuts: number[], maxSlice: number): { slices: [number, number][]; forced: boolean } {
  const slices: [number, number][] = [];
  let start = 0;
  let forced = false;
  const minSlice = Math.min(maxSlice * 0.25, 120);
  while (total - start > maxSlice) {
    const limit = start + maxSlice;
    let best = -1;
    for (const c of cuts) {
      if (c > start + minSlice && c <= limit) best = c;
      if (c > limit) break;
    }
    if (best < 0) {
      best = limit;
      forced = true;
    }
    slices.push([start, best]);
    start = best;
  }
  slices.push([start, total]);
  return { slices, forced };
}
