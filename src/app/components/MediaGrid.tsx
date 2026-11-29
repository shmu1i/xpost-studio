import type { CSSProperties } from "react";
import type { MediaItem } from "../../shared/types";
import { proxied } from "../lib/media";
import { PlayBadge } from "./icons";

const GAP = 2;

function Tile({ item, style, compact }: { item: MediaItem; style?: CSSProperties; compact?: boolean }) {
  const src = proxied(item.url, "large");
  return (
    <div style={{ position: "relative", background: "rgba(127,127,127,0.15)", ...style }}>
      {src ? (
        <img
          src={src}
          alt=""
          crossOrigin="anonymous"
          decoding="async"
          draggable={false}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
      ) : null}
      {item.type !== "photo" && (
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <PlayBadge size={compact ? "2.2em" : "3.2em"} />
        </div>
      )}
      {item.type === "gif" && (
        <div
          style={{
            position: "absolute",
            left: "0.5em",
            bottom: "0.5em",
            background: "rgba(0,0,0,0.75)",
            color: "#fff",
            fontSize: "0.65em",
            fontWeight: 700,
            padding: "0.1em 0.4em",
            borderRadius: "0.3em",
            letterSpacing: "0.02em",
          }}
        >
          GIF
        </div>
      )}
    </div>
  );
}

/** X-style media layouts for 1–4 items. Extra items beyond 4 are ignored, as on X. */
export function MediaGrid({ media, divider, radius = "0.8em", compact }: { media: MediaItem[]; divider: string; radius?: string; compact?: boolean }) {
  const items = media.slice(0, 4);
  if (!items.length) return null;
  const outer: CSSProperties = {
    borderRadius: radius,
    overflow: "hidden", // clips images to rounded corners only; contains no text
    border: `1px solid ${divider}`,
    position: "relative",
    width: "100%",
  };

  if (items.length === 1) {
    const m = items[0];
    const ratio = m.width && m.height ? m.height / m.width : 9 / 16;
    // X shows a single item at (close to) its natural aspect, limiting extreme shapes.
    const clamped = Math.min(Math.max(ratio, 0.28), 1.25);
    return (
      <div data-atomic="" style={outer}>
        <Tile item={m} compact={compact} style={{ width: "100%", paddingTop: `${clamped * 100}%` }} />
      </div>
    );
  }

  const grid: CSSProperties = {
    ...outer,
    display: "grid",
    gap: GAP,
    aspectRatio: "16 / 9",
  };

  if (items.length === 2) {
    return (
      <div data-atomic="" style={{ ...grid, gridTemplateColumns: "1fr 1fr" }}>
        {items.map((m, i) => (
          <Tile key={i} item={m} compact />
        ))}
      </div>
    );
  }

  if (items.length === 3) {
    return (
      <div data-atomic="" style={{ ...grid, gridTemplateColumns: "1fr 1fr", gridTemplateRows: "1fr 1fr" }}>
        <Tile item={items[0]} compact style={{ gridRow: "1 / span 2" }} />
        <Tile item={items[1]} compact />
        <Tile item={items[2]} compact />
      </div>
    );
  }

  return (
    <div data-atomic="" style={{ ...grid, gridTemplateColumns: "1fr 1fr", gridTemplateRows: "1fr 1fr" }}>
      {items.map((m, i) => (
        <Tile key={i} item={m} compact />
      ))}
    </div>
  );
}
