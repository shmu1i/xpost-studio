import { segmentPlainText } from "../../shared/text";
import type { Segment } from "../../shared/types";

// Editable text format: plain text where **bold** and __italic__ are kept as markers,
// and links are written out in full (they are re-detected when parsed).

export function segmentsToEditable(segments: Segment[]): string {
  return segments
    .map((s) => {
      let t = s.kind === "url" && s.href ? s.href : s.text;
      if (s.italic) t = wrapLines(t, "__");
      if (s.bold) t = wrapLines(t, "**");
      return t;
    })
    .join("");
}

/** Markers must not span line breaks, so wrap each line separately. */
function wrapLines(t: string, m: string): string {
  return t
    .split("\n")
    .map((line) => (line.trim() ? line.replace(/^(\s*)(.*?)(\s*)$/s, `$1${m}$2${m}$3`) : line))
    .join("\n");
}

export function editableToSegments(input: string): { segments: Segment[]; text: string } {
  const out: Segment[] = [];
  let plain = "";
  const re = /\*\*(?!\s)([^\n]+?)\*\*|__(?!\s)([^\n]+?)__/g;
  let last = 0;
  const pushPlain = (t: string, bold?: boolean, italic?: boolean) => {
    if (!t) return;
    const { segments, text } = segmentPlainText(t, () => false, false);
    plain += text;
    for (const s of segments) {
      const seg: Segment = { ...s };
      if (bold) seg.bold = true;
      if (italic) seg.italic = true;
      const prev = out[out.length - 1];
      if (prev && prev.kind === "text" && seg.kind === "text" && !!prev.bold === !!seg.bold && !!prev.italic === !!seg.italic) prev.text += seg.text;
      else out.push(seg);
    }
  };
  for (const m of input.matchAll(re)) {
    pushPlain(input.slice(last, m.index));
    if (m[1] != null) {
      // allow nested italic inside bold: **__x__**
      const inner = m[1].match(/^__(.+)__$/s);
      pushPlain(inner ? inner[1] : m[1], true, !!inner);
    } else pushPlain(m[2], false, true);
    last = (m.index ?? 0) + m[0].length;
  }
  pushPlain(input.slice(last));
  return { segments: out, text: plain };
}
