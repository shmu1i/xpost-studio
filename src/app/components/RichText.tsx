import type { CSSProperties, ReactNode } from "react";
import type { Segment } from "../../shared/types";

interface Piece {
  seg: Segment;
  text: string;
}

/** Split segments into lines on "\n" so each paragraph can get its own direction (dir="auto"). */
export function toParagraphs(segments: Segment[]): Piece[][] {
  const paras: Piece[][] = [[]];
  for (const seg of segments) {
    const parts = seg.text.split("\n");
    parts.forEach((part, i) => {
      if (i > 0) paras.push([]);
      if (part) paras[paras.length - 1].push({ seg, text: part });
    });
  }
  return paras;
}

const RTL_CHAR = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LETTER = /\p{L}/u;

/** Direction of the first strong character, or null if there is none. */
function firstStrong(s: string): "rtl" | "ltr" | null {
  for (const ch of s) {
    if (RTL_CHAR.test(ch)) return "rtl";
    if (LETTER.test(ch)) return "ltr";
  }
  return null;
}

/**
 * Paragraph direction from its plain text only: mentions, hashtags and links are Latin
 * and would otherwise flip a Hebrew line that starts with "@user" (or holds only a link)
 * to left-to-right. Entity-only lines inherit the direction of the whole post.
 */
function paragraphDir(pieces: Piece[], base: "rtl" | "ltr" | null): "rtl" | "ltr" | "auto" {
  return firstStrong(pieces.filter((p) => p.seg.kind === "text").map((p) => p.text).join("")) ?? base ?? "auto";
}

export function RichText({
  segments,
  accent,
  style,
  className,
}: {
  segments: Segment[];
  accent: string;
  style?: CSSProperties;
  className?: string;
}) {
  const paras = toParagraphs(segments);
  const base =
    firstStrong(segments.filter((x) => x.kind === "text").map((x) => x.text).join("")) ?? firstStrong(segments.map((x) => x.text).join(""));
  return (
    <div data-text-block="" className={className} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", wordBreak: "normal", ...style }}>
      {paras.map((pieces, i) => (
        <div key={i} dir={paragraphDir(pieces, base)} data-para="">
          {pieces.length === 0 ? <br /> : pieces.map((p, j) => renderPiece(p, j, accent))}
        </div>
      ))}
    </div>
  );
}

function renderPiece(p: Piece, key: number, accent: string): ReactNode {
  const st: CSSProperties = {};
  if (p.seg.bold) st.fontWeight = 700;
  if (p.seg.italic) st.fontStyle = "italic";
  if (p.seg.kind === "text") {
    return Object.keys(st).length ? (
      <span key={key} style={st}>
        {p.text}
      </span>
    ) : (
      <span key={key}>{p.text}</span>
    );
  }
  // Mentions, hashtags and links are isolated so "@jack" stays "@jack" inside RTL text
  // (otherwise the bidi algorithm renders it as "jack@").
  return (
    <bdi key={key} style={{ ...st, color: accent }}>
      {p.text}
    </bdi>
  );
}
