import { useLayoutEffect, useRef, useState } from "react";
import type { BackdropSettings } from "../state";
import { Backdrop } from "./Backdrop";

interface Geo {
  x: number;
  y: number;
  w: number;
  h: number;
  k: number;
}

/**
 * Frosted-glass fill for a card surface. Instead of CSS `backdrop-filter` (which DOM-to-image
 * export renders wrongly: it blurs the whole canvas, wiping out patterns everywhere), this paints
 * a blurred copy of the backdrop inside the surface, aligned with the real backdrop, plus the
 * surface tint on top. Preview and export therefore render the same thing.
 *
 * The host surface must establish a stacking context (`isolation: isolate`) and have a
 * transparent background; the layer sits behind its content with z-index -1.
 * Alignment accounts for the stage's zoom/fit scale; rotation and 3D tilt are not
 * compensated (the copy is blurred, so the offset is not noticeable).
 */
export function GlassLayer({ backdrop, blur, tint }: { backdrop: BackdropSettings; blur: number; tint: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<Geo | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    const root = host.closest<HTMLElement>("[data-backdrop-root]");
    if (!root) return;
    const wrap = host.closest<HTMLElement>("[data-glass-scale]");
    const k = wrap ? Number(wrap.dataset.glassScale) || 1 : 1;
    // Layout (untransformed) offset of the host's padding box from `stop`.
    const offsetTo = (from: HTMLElement, stop: HTMLElement) => {
      let x = from.clientLeft;
      let y = from.clientTop;
      let n: HTMLElement | null = from;
      while (n && n !== stop) {
        x += n.offsetLeft;
        y += n.offsetTop;
        const p = n.offsetParent as HTMLElement | null;
        if (p && p !== stop) {
          x += p.clientLeft;
          y += p.clientTop;
        }
        n = p;
      }
      return { x, y };
    };
    const base = wrap && root.contains(wrap) ? wrap : root;
    const o = offsetTo(host, base);
    let x: number;
    let y: number;
    if (base === wrap) {
      // wrapper is scaled by k about its centre
      const L = offsetTo(wrap, root);
      const cx = wrap.offsetWidth / 2;
      const cy = wrap.offsetHeight / 2;
      x = cx - o.x - (L.x + cx) / k;
      y = cy - o.y - (L.y + cy) / k;
    } else {
      x = -o.x;
      y = -o.y;
    }
    const next = { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, w: root.offsetWidth, h: root.offsetHeight, k };
    setGeo((g) => (g && g.x === next.x && g.y === next.y && g.w === next.w && g.h === next.h && g.k === next.k ? g : next));
  });

  return (
    <div ref={ref} aria-hidden style={{ position: "absolute", inset: 0, borderRadius: "inherit", overflow: "hidden", zIndex: -1, pointerEvents: "none" }}>
      {geo && backdrop.type !== "none" && (
        <div
          style={{
            position: "absolute",
            left: geo.x,
            top: geo.y,
            width: geo.w,
            height: geo.h,
            transform: geo.k !== 1 ? `scale(${1 / geo.k})` : undefined,
            transformOrigin: "0 0",
            filter: `blur(${blur}px) saturate(140%)`,
          }}
        >
          <Backdrop b={backdrop} />
        </div>
      )}
      <div style={{ position: "absolute", inset: 0, background: tint }} />
    </div>
  );
}
