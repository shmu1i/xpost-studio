import { forwardRef, useLayoutEffect, useRef, useState } from "react";
import type { Post } from "../../shared/types";
import { RATIOS, type Settings } from "../state";
import { Backdrop } from "./Backdrop";
import { FrameStack } from "./FrameStack";
import { PostCard, type EditHandlers } from "./PostCard";

export interface StageLayout {
  canvasW: number;
  canvasH: number;
  /** Natural (unscaled) size of the frame + card. */
  cardW: number;
  cardH: number;
  /** Extra down-scale applied so the content fits a fixed canvas (1 = none). */
  fit: number;
}

export function computeLayout(s: Settings, cardW: number, cardH: number): StageLayout {
  const z = s.transform.zoom;
  const rad = (s.transform.rotate * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const bw = (cardW * cos + cardH * sin) * z;
  const bh = (cardW * sin + cardH * cos) * z;
  const pad = s.padding;
  const contentW = Math.ceil(bw + pad * 2);
  const contentH = Math.ceil(bh + pad * 2);

  if (s.canvas.mode === "auto" || !cardW || !cardH) {
    return { canvasW: contentW, canvasH: contentH, cardW, cardH, fit: 1 };
  }
  let canvasW: number;
  let canvasH: number;
  if (s.canvas.mode === "custom") {
    canvasW = Math.max(100, Math.round(s.canvas.customW));
    canvasH = Math.max(100, Math.round(s.canvas.customH));
  } else {
    const r = RATIOS.find((x) => x.id === s.canvas.ratio) ?? RATIOS[0];
    canvasW = contentW;
    canvasH = Math.round((contentW * r.h) / r.w);
  }
  const availW = Math.max(1, canvasW - pad * 2);
  const availH = Math.max(1, canvasH - pad * 2);
  const fit = Math.min(1, availW / bw, availH / bh);
  return { canvasW, canvasH, cardW, cardH, fit };
}

interface Props {
  post: Post;
  parent: Post | null;
  settings: Settings;
  edit?: EditHandlers | null;
  onLayout?: (l: StageLayout) => void;
}

/** The exportable node: backdrop + positioned, transformed card. */
export const Stage = forwardRef<HTMLDivElement, Props>(function Stage({ post, parent, settings: s, edit, onLayout }, ref) {
  const stackRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = stackRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layout = computeLayout(s, size.w, size.h);
  const onLayoutRef = useRef(onLayout);
  onLayoutRef.current = onLayout;
  useLayoutEffect(() => {
    onLayoutRef.current?.(layout);
  }, [layout.canvasW, layout.canvasH, layout.cardW, layout.cardH, layout.fit]); // eslint-disable-line react-hooks/exhaustive-deps

  const t = s.transform;
  const scale = t.zoom * layout.fit;
  const transforms = [`scale(${scale})`];
  if (t.tiltX || t.tiltY) transforms.push(`perspective(1600px)`, `rotateX(${t.tiltX}deg)`, `rotateY(${t.tiltY}deg)`);
  if (t.rotate) transforms.push(`rotate(${t.rotate}deg)`);

  return (
    <div
      ref={ref}
      data-stage=""
      data-backdrop-root=""
      style={{
        position: "relative",
        width: layout.canvasW,
        height: layout.canvasH,
        overflow: "hidden", // canvas bounds; content is always sized to fit inside
        background: "transparent",
      }}
    >
      <Backdrop b={s.backdrop} />
      <div
        data-glass-scale={scale}
        style={{
          position: "absolute",
          left: (layout.canvasW - size.w) / 2,
          top: (layout.canvasH - size.h) / 2,
          width: size.w || undefined,
          height: size.h || undefined,
          transform: transforms.join(" "),
          transformOrigin: "center center",
        }}
      >
        <FrameStack ref={stackRef} s={s} handle={post.author.handle}>
          <PostCard post={post} parent={parent} settings={s} edit={edit} />
        </FrameStack>
      </div>
    </div>
  );
});
