import { forwardRef, type CSSProperties, type ReactNode } from "react";
import { fontStack } from "../presets/fonts";
import { luminance, withAlpha } from "../lib/color";
import type { Settings } from "../state";
import { GlassLayer } from "./GlassLayer";
import { LockIcon, XLogo } from "./icons";

export function shadowCss(s: Settings["shadow"]): string {
  if (s.style === "none") return "none";
  const k = s.intensity === "low" ? 0.6 : s.intensity === "high" ? 1.6 : 1;
  if (s.style === "hug") {
    return `${s.x * 0.3}px ${s.y * 0.3}px ${Math.round(8 * k)}px rgba(0,0,0,${(0.18 * k).toFixed(3)}), 0 0 0 1px rgba(0,0,0,${(0.04 * k).toFixed(3)})`;
  }
  return `${s.x}px ${s.y}px ${Math.round(48 * k)}px rgba(0,0,0,${(0.28 * k).toFixed(3)}), ${s.x * 0.3}px ${s.y * 0.3}px ${Math.round(14 * k)}px rgba(0,0,0,${(0.12 * k).toFixed(3)})`;
}

function borderCss(b: Settings["border"]): string | undefined {
  return b.width > 0 ? `${b.width}px ${b.style} ${b.color}` : undefined;
}

function TrafficLights() {
  const dot = (c: string): CSSProperties => ({ width: 12, height: 12, borderRadius: 9999, background: c, boxShadow: "inset 0 0 0 0.5px rgba(0,0,0,0.2)" });
  return (
    <div style={{ display: "flex", gap: 8 }}>
      <div style={dot("#ff5f57")} />
      <div style={dot("#febc2e")} />
      <div style={dot("#28c840")} />
    </div>
  );
}

function barColors(s: Settings) {
  const darkCard = luminance(s.colors.background) < 0.5;
  return {
    bg: darkCard ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.035)",
    text: s.colors.secondary,
    line: s.colors.divider,
  };
}

function TitleBar({ s, handle }: { s: Settings; handle: string }) {
  const title = `x.com/${handle || "username"}`;
  const c = barColors(s);
  const base: CSSProperties = { position: "relative", display: "flex", alignItems: "center", borderBottom: `1px solid ${c.line}`, background: c.bg, color: c.text, fontSize: 13, fontWeight: 500 };
  if (s.frame === "macos") {
    return (
      <div data-atomic="" style={{ ...base, height: 40, padding: "0 14px" }}>
        <TrafficLights />
        <div style={{ position: "absolute", left: 80, right: 80, textAlign: "center", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</div>
      </div>
    );
  }
  if (s.frame === "windows") {
    const ctl: CSSProperties = { width: 44, height: 34, display: "flex", alignItems: "center", justifyContent: "center" };
    return (
      <div data-atomic="" style={{ ...base, height: 34, paddingLeft: 12, justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
          <XLogo size={12} color={s.colors.foreground} />
          <span>{title}</span>
        </div>
        <div style={{ display: "flex" }}>
          <div style={ctl}>
            <div style={{ width: 10, height: 1, background: c.text }} />
          </div>
          <div style={ctl}>
            <div style={{ width: 9, height: 9, border: `1px solid ${c.text}` }} />
          </div>
          <div style={{ ...ctl, fontSize: 15, lineHeight: 1 }}>✕</div>
        </div>
      </div>
    );
  }
  if (s.frame === "safari") {
    return (
      <div data-atomic="" style={{ ...base, height: 48, padding: "0 14px", gap: 16 }}>
        <TrafficLights />
        <div style={{ flex: 1, display: "flex", justifyContent: "center", minWidth: 0 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "5px 14px",
              borderRadius: 8,
              background: withAlpha(s.colors.secondary, 0.14),
              color: s.colors.foreground,
              maxWidth: "75%",
              minWidth: 0,
              overflow: "hidden",
              whiteSpace: "nowrap",
              textOverflow: "ellipsis",
            }}
          >
            <LockIcon size={12} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{title}</span>
          </div>
        </div>
        <div style={{ width: 52 }} />
      </div>
    );
  }
  return null;
}

/**
 * The card "object": optional frame + card surface + post content.
 * Its natural (unscaled) size is what the Stage measures.
 */
export const FrameStack = forwardRef<HTMLDivElement, { s: Settings; handle: string; children: ReactNode }>(function FrameStack({ s, handle, children }, ref) {
  const r = s.border.radius;
  // Glass surfaces get a transparent background and a GlassLayer (blurred backdrop copy + tint).
  const glassSurface: CSSProperties = { background: "transparent", isolation: "isolate" };
  const surface: CSSProperties = {
    background: s.colors.background,
    color: s.colors.foreground,
    ...(s.glass ? glassSurface : {}),
  };
  const glass = (tint: string, blur = s.glassBlur) => <GlassLayer backdrop={s.backdrop} blur={blur} tint={tint} />;
  const font: CSSProperties = {
    fontFamily: fontStack(s.font),
    fontSize: s.fontSize,
    lineHeight: 1.4,
    WebkitFontSmoothing: "antialiased",
    textRendering: "optimizeLegibility",
    fontFeatureSettings: '"kern" 1',
  };
  const hasBar = s.frame === "macos" || s.frame === "windows" || s.frame === "safari";

  const cardEl = (over: CSSProperties = {}) => (
    <div
      data-card=""
      style={{
        ...surface,
        width: s.frame === "card" ? s.cardWidth - 24 : s.cardWidth,
        borderRadius: hasBar ? `0 0 ${r}px ${r}px` : r,
        border: hasBar || s.frame === "card" ? undefined : borderCss(s.border),
        boxShadow: hasBar || s.frame === "card" ? undefined : shadowCss(s.shadow),
        position: "relative",
        boxSizing: "border-box",
        ...over,
      }}
    >
      {s.glass && over.background !== "transparent" && glass(s.colors.background)}
      {children}
    </div>
  );
  const card = cardEl();

  let body: ReactNode = card;
  if (hasBar) {
    body = (
      <div
        style={{
          width: s.cardWidth,
          borderRadius: r,
          border: borderCss(s.border),
          boxShadow: shadowCss(s.shadow),
          background: s.colors.background,
          ...(s.glass ? glassSurface : {}),
          position: "relative",
          boxSizing: "border-box",
        }}
      >
        {s.glass && glass(s.colors.background)}
        <div style={{ borderRadius: `${Math.max(0, r - s.border.width)}px ${Math.max(0, r - s.border.width)}px 0 0`, overflow: "hidden" }}>
          <TitleBar s={s} handle={handle} />
        </div>
        {cardEl({ background: "transparent", isolation: undefined, width: "100%" })}
      </div>
    );
  } else if (s.frame === "card") {
    const darkCard = luminance(s.colors.background) < 0.5;
    body = (
      <div
        style={{
          width: s.cardWidth,
          padding: 12,
          boxSizing: "border-box",
          borderRadius: r + 12,
          border: borderCss(s.border) ?? `1px solid ${darkCard ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.6)"}`,
          boxShadow: shadowCss(s.shadow),
          position: "relative",
          ...glassSurface,
        }}
      >
        {glass(darkCard ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.35)", 10)}
        {card}
      </div>
    );
  } else if (s.frame === "stack") {
    const layer = (inset: number, offset: number, opacity: number): CSSProperties => ({
      position: "absolute",
      left: inset,
      right: inset,
      top: offset,
      bottom: -offset,
      borderRadius: r,
      background: s.colors.background,
      opacity,
      boxShadow: shadowCss({ ...s.shadow, intensity: "low" }),
      border: borderCss(s.border),
    });
    body = (
      <div style={{ position: "relative", width: s.cardWidth, paddingBottom: 24 }}>
        <div style={{ position: "relative" }}>
          <div style={layer(36, 24, 0.45)} />
          <div style={layer(18, 12, 0.7)} />
          {card}
        </div>
      </div>
    );
  }

  return (
    <div ref={ref} data-frame-stack="" style={{ ...font, width: "max-content", position: "relative" }}>
      {body}
    </div>
  );
});
