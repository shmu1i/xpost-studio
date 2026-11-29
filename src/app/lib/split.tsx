import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { zipSync } from "fflate";
import type { Post } from "../../shared/types";
import { SplitPage, splitCap } from "../components/SplitPage";
import { RATIOS, type Settings } from "../state";
import { collectForbidden, paginate, planScale, renderNode, safeCuts, type ScalePlan } from "./export";

export async function waitForImages(root: HTMLElement): Promise<void> {
  const imgs = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    imgs.map((img) =>
      img.complete && img.naturalWidth > 0
        ? img.decode().catch(() => undefined)
        : new Promise<void>((res) => {
            const done = () => res();
            img.addEventListener("load", done, { once: true });
            img.addEventListener("error", done, { once: true });
            setTimeout(done, 15_000);
          }),
    ),
  );
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

export interface SplitResult {
  pages: { name: string; blob: Blob; width: number; height: number }[];
  plan: ScalePlan;
  forced: boolean;
}

export interface SplitOptions {
  post: Post;
  parent: Post | null;
  settings: Settings;
  baseName: string;
  onProgress?: (msg: string) => void;
}

export async function exportSplit({ post, parent, settings, baseName, onProgress }: SplitOptions): Promise<SplitResult> {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "position:fixed;left:-200000px;top:0;pointer-events:none;z-index:-1;";
  document.body.appendChild(host);
  const root = createRoot(host);
  const s = settings;
  const pad = s.padding;
  try {
    // 1. Render the full card once to measure it and find safe cut lines.
    const measure = { el: null as HTMLDivElement | null, stack: null as HTMLDivElement | null };
    const common = { post, parent, settings: s, first: true, last: true };
    flushSync(() => {
      root.render(
        <SplitPage {...common} ref={(el) => { measure.el = el; }} stackRef={(el) => { measure.stack = el; }} cardW={0} cardH={0} pageW={4000} pageH={20000} slice={null} />,
      );
    });
    await waitForImages(host);
    await document.fonts.ready;
    await nextFrame();
    const stack = measure.stack;
    if (!stack) throw new Error("Split render failed");
    const cardW = stack.offsetWidth;
    const cardH = stack.offsetHeight;
    const cuts = safeCuts(collectForbidden(stack), cardH);

    // 2. Page geometry.
    const pageW = cardW + pad * 2;
    let fixedPageH: number | null = null;
    let maxSlice: number;
    if (s.split.mode === "ratio") {
      const r = RATIOS.find((x) => x.id === s.split.ratio) ?? RATIOS[1];
      fixedPageH = Math.round((pageW * r.h) / r.w);
      maxSlice = fixedPageH - pad * 2;
    } else {
      maxSlice = s.split.maxHeight - pad * 2;
    }
    const cap = splitCap(s);
    maxSlice = Math.max(80, maxSlice - cap * 2);
    const { slices, forced } = paginate(cardH, cuts, maxSlice);

    // 3. One scale for all pages, based on the tallest page.
    const caps = (i: number) => (i > 0 ? cap : 0) + (i < slices.length - 1 ? cap : 0);
    const tallest = fixedPageH ?? Math.max(...slices.map(([a, b], i) => b - a + pad * 2 + caps(i)));
    const plan = planScale(pageW, tallest, s.export.scale);

    const ext = s.export.format === "jpeg" ? "jpg" : s.export.format;
    const pages: SplitResult["pages"] = [];
    const digits = Math.max(2, String(slices.length).length);
    for (let i = 0; i < slices.length; i++) {
      onProgress?.(`Rendering page ${i + 1} of ${slices.length}…`);
      const slice = slices[i];
      const pageH = fixedPageH ?? slice[1] - slice[0] + pad * 2 + caps(i);
      const ref = { el: null as HTMLDivElement | null };
      flushSync(() => {
        root.render(
          <SplitPage
            {...common}
            ref={(el) => { ref.el = el; }}
            cardW={cardW}
            cardH={cardH}
            pageW={pageW}
            pageH={pageH}
            slice={slice}
            first={i === 0}
            last={i === slices.length - 1}
          />,
        );
      });
      await waitForImages(host);
      await nextFrame();
      if (!ref.el) throw new Error("Split page render failed");
      const blob = await renderNode(ref.el, {
        width: pageW,
        height: pageH,
        scale: plan.scale,
        format: s.export.format,
        quality: s.export.quality,
        backgroundColor: s.export.format === "jpeg" && s.backdrop.type === "none" ? "#ffffff" : null,
      });
      pages.push({
        name: `${baseName}-${String(i + 1).padStart(digits, "0")}of${String(slices.length).padStart(digits, "0")}.${ext}`,
        blob,
        width: Math.floor(pageW * plan.scale),
        height: Math.floor(pageH * plan.scale),
      });
    }
    return { pages, plan, forced };
  } finally {
    root.unmount();
    host.remove();
  }
}

export async function zipPages(pages: { name: string; blob: Blob }[]): Promise<Blob> {
  const files: Record<string, Uint8Array> = {};
  for (const p of pages) files[p.name] = new Uint8Array(await p.blob.arrayBuffer());
  // Images are already compressed; store them.
  const zipped = zipSync(files, { level: 0 });
  return new Blob([zipped as BlobPart], { type: "application/zip" });
}
