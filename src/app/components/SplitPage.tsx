import { forwardRef } from "react";
import type { Post } from "../../shared/types";
import type { Settings } from "../state";
import { Backdrop } from "./Backdrop";
import { FrameStack, shadowCss } from "./FrameStack";
import { GlassLayer } from "./GlassLayer";
import { PostCard } from "./PostCard";

/** Height of the blank card margin added at an inner cut. */
export function splitCap(s: Settings): number {
  return Math.round(s.fontSize * 0.9);
}

export interface SplitPageProps {
  post: Post;
  parent: Post | null;
  settings: Settings;
  /** Natural size of the frame stack (measured beforehand). */
  cardW: number;
  cardH: number;
  pageW: number;
  pageH: number;
  /** Slice of the card shown on this page, in card coordinates. */
  slice: [number, number] | null;
  first: boolean;
  last: boolean;
}

/**
 * One page of a split export: full backdrop + padding, and a window onto a vertical
 * slice of the (unrotated, unzoomed) card. With slice=null it renders the whole card
 * (used for measuring line positions).
 */
export const SplitPage = forwardRef<HTMLDivElement, SplitPageProps & { stackRef?: React.Ref<HTMLDivElement> }>(function SplitPage(
  { post, parent, settings: s, cardW, cardH, pageW, pageH, slice, first, last, stackRef },
  ref,
) {
  const left = Math.round((pageW - cardW) / 2);
  const [a, b] = slice ?? [0, cardH];
  const h = b - a;
  const r = s.border.radius;
  // Plain card-coloured margins above / below an inner cut, so text never touches the cut edge.
  const capTop = slice && !first ? splitCap(s) : 0;
  const capBottom = slice && !last ? splitCap(s) : 0;
  const visual = capTop + h + capBottom;
  const top0 = Math.round((pageH - visual) / 2); // vertically centred on the page
  const winTop = top0 + capTop;
  // The card itself is rendered without a shadow and clipped to its slice; a separate
  // box draws the shadow around just the visible piece, so cuts leave no shadow seams.
  const noShadow: Settings = { ...s, shadow: { ...s.shadow, style: "none" } };
  const tl = first ? r : 0;
  const bl = last ? r : 0;
  const border = s.border.width > 0 ? `${s.border.width}px ${s.border.style} ${s.border.color}` : undefined;
  const cap = (top: number, height: number) => (
    <div
      style={{
        position: "absolute",
        left,
        top,
        width: cardW,
        height,
        background: s.glass ? "transparent" : s.colors.background,
        isolation: s.glass ? "isolate" : undefined,
        borderLeft: border,
        borderRight: border,
        boxSizing: "border-box",
      }}
    >
      {s.glass && <GlassLayer backdrop={s.backdrop} blur={s.glassBlur} tint={s.colors.background} />}
    </div>
  );
  return (
    <div ref={ref} data-backdrop-root="" style={{ position: "relative", width: pageW, height: pageH, overflow: "hidden" }}>
      <Backdrop b={s.backdrop} />
      {slice && s.shadow.style !== "none" && (
        <div
          style={{
            position: "absolute",
            left,
            top: top0,
            width: cardW,
            height: visual - (last && s.frame === "stack" ? 24 : 0),
            borderRadius: `${tl}px ${tl}px ${bl}px ${bl}px`,
            boxShadow: shadowCss(s.shadow),
          }}
        />
      )}
      {/* caps overlap the window by 1px so no anti-aliased hairline shows at the join */}
      {capTop > 0 && cap(top0, capTop + 1)}
      {capBottom > 0 && cap(winTop + h - 1, capBottom + 1)}
      <div style={{ position: "absolute", left: 0, top: slice ? winTop : s.padding, width: pageW, height: h, overflow: "hidden" }}>
        <div style={{ position: "absolute", left, top: -a }}>
          <FrameStack ref={stackRef} s={slice ? noShadow : s} handle={post.author.handle}>
            <PostCard post={post} parent={parent} settings={s} />
          </FrameStack>
        </div>
      </div>
    </div>
  );
});
